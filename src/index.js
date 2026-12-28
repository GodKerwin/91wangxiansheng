const MAX_NAME = 20;
const MAX_TEXT = 500;
const HISTORY_LIMIT = 200;
const KEEP_MESSAGES = 500;

function clean(value, max) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

export class ChatRoom {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.sql = state.storage.sql;
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, text TEXT NOT NULL, ts INTEGER NOT NULL)"
    );
  }

  async fetch(request) {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.state.acceptWebSocket(server);
    server.serializeAttachment({ name: "", sentAt: [] });

    const rows = this.sql
      .exec("SELECT name, text, ts FROM messages ORDER BY id DESC LIMIT ?", HISTORY_LIMIT)
      .toArray()
      .reverse();
    server.send(JSON.stringify({ type: "history", messages: rows }));
    this.broadcastPresence();
    return new Response(null, { status: 101, webSocket: client });
  }

  broadcast(payload) {
    const data = JSON.stringify(payload);
    for (const ws of this.state.getWebSockets()) {
      try {
        ws.send(data);
      } catch {
        // Dead sockets are cleaned up by the runtime.
      }
    }
  }

  broadcastPresence() {
    const names = this.state
      .getWebSockets()
      .map((ws) => ws.deserializeAttachment()?.name)
      .filter(Boolean);
    this.broadcast({ type: "presence", count: this.state.getWebSockets().length, names });
  }

  async webSocketMessage(ws, raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    const att = ws.deserializeAttachment() || { name: "", sentAt: [] };

    if (msg.type === "join") {
      att.name = clean(msg.name, MAX_NAME) || "访客";
      ws.serializeAttachment(att);
      this.broadcastPresence();
      return;
    }

    if (msg.type !== "msg") return;
    const text = clean(msg.text, MAX_TEXT);
    if (!text) return;
    if (!att.name) att.name = clean(msg.name, MAX_NAME) || "访客";

    const now = Date.now();
    att.sentAt = (att.sentAt || []).filter((t) => now - t < 10000);
    if (att.sentAt.length >= 8) {
      ws.send(JSON.stringify({ type: "error", text: "发太快了，歇几秒再发" }));
      ws.serializeAttachment(att);
      return;
    }
    att.sentAt.push(now);
    ws.serializeAttachment(att);

    this.sql.exec("INSERT INTO messages (name, text, ts) VALUES (?, ?, ?)", att.name, text, now);
    this.sql.exec(
      "DELETE FROM messages WHERE id NOT IN (SELECT id FROM messages ORDER BY id DESC LIMIT ?)",
      KEEP_MESSAGES
    );
    this.broadcast({ type: "msg", name: att.name, text, ts: now });
  }

  async webSocketClose() {
    this.broadcastPresence();
  }

  async webSocketError() {
    this.broadcastPresence();
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const isChat = url.hostname.startsWith("chat.");

    if ((isChat && url.pathname === "/ws") || url.pathname === "/chat/ws") {
      const id = env.CHAT_ROOM.idFromName("main");
      return env.CHAT_ROOM.get(id).fetch(request);
    }
    if (isChat && (url.pathname === "/" || url.pathname === "/index.html")) {
      url.pathname = "/chat/";
      return env.ASSETS.fetch(new Request(url, request));
    }
    if (url.hostname.startsWith("wxq.")) {
      if (url.pathname === "/" || url.pathname === "/index.html") {
        url.pathname = "/wxq/";
        return env.ASSETS.fetch(new Request(url, request));
      }
    }
    return env.ASSETS.fetch(request);
  },
};
