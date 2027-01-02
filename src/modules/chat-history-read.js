// Service-interface batch 5: chat history read-only queries extracted
// verbatim from src/index.js (initial page, paging, reconnect catch-up).
// Behavior frozen: same SQL labels/order/limits, cursor + resync rules,
// batch reactions/polls/mentions. Batch5-fix (P1): recalled/deleted rows
// are placeholders only — batch lookups collect visible rows only and the
// output clears text/image/reply/poll/mentions/reactions even if the
// stored row still carries residual fields (e.g. a live poll_id left by
// an older recall/delete write). Writes stay in the room.
import { uidOf } from "../core/identity.js";
import { reactionCounts } from "./chat-reactions.js";
import { outboundMentions, parseStoredMentions } from "../core/mentions.js";

const COLS = "id, name, client_id, text, ts, kind, image_id, reply_name, reply_text, reply_uid, recalled, deleted_by, member, poll_id, mentions";

// deps: { pollSnapshots(ids, clientId), identityDirectory() } injected by
// the room so ended-poll cache and identity directory stay room-owned.
export function historyRows(db, deps, rows) {
  // Visible rows only feed every batch lookup: a recalled/deleted row
  // must not pull its residual poll/reactions/mentions into the payload
  // (nor into the ended-poll cache) via poll_id / msg id.
  const live = rows.filter((r) => !r.recalled && !r.deleted_by);
  const byMsg = reactionCounts(db, live.map(r => r.id));
  const polls = deps.pollSnapshots(live.map((r) => r.poll_id), null);
  // @ display names: batch-resolve the whole page (cache first, misses
  // in IN<=90 indexed chunks; never per-row).
  const storedById = new Map(live.map((r) => [r.id, parseStoredMentions(r.mentions)]));
  const dir = deps.identityDirectory();
  const byClient = dir.clients([...storedById.values()].flat().map((m) => m.clientId));
  const byUid = dir.uids([...storedById.values()].flat()
    .filter((m) => !m.clientId).map((m) => m.uid));
  const nameByClientId = new Map([...byClient].map(([k, v]) => [k, v?.name || null]));
  const nameByUid = new Map([...byUid].map(([k, v]) => [k, v?.name || null]));
  return rows.map((r) => {
    if (r.recalled || r.deleted_by) {
      // Placeholder metadata only; every content field cleared here
      // regardless of what the stored row still holds.
      return {
        id: r.id, name: r.name, uid: uidOf(r.client_id), text: "", ts: r.ts,
        kind: r.deleted_by ? "deleted" : "recalled",
        imageId: null, reply: null, reactions: {}, member: r.member || 0,
        poll: null,
      };
    }
    const mentions = outboundMentions(storedById.get(r.id) || [], nameByClientId, nameByUid);
    return {
    id: r.id, name: r.name, uid: uidOf(r.client_id), text: r.text, ts: r.ts,
    kind: r.kind || "text",
    imageId: r.image_id || null,
    reply: r.reply_name ? { name: r.reply_name, text: r.reply_text, uid: r.reply_uid || null } : null,
    reactions: byMsg[r.id] || {},
    member: r.member || 0,
    poll: r.poll_id ? (polls.get(r.poll_id) || null) : null,
    ...(mentions.length ? { mentions } : {}),
    };
  });
}

export function historyPage(db, deps, limit = 40, beforeId = 0) {
  const rows = (beforeId
    ? db.queryAll("chat", "history_page",
        "SELECT " + COLS + " FROM messages WHERE id < ? ORDER BY id DESC LIMIT ?",
        beforeId, limit)
    : db.queryAll("chat", "history_latest",
        "SELECT " + COLS + " FROM messages ORDER BY id DESC LIMIT ?",
        limit)).reverse();
  return historyRows(db, deps, rows);
}

// Reconnect catch-up: only id > lastId (bounded page). Invalid cursor
// (pruned gap or future id after a reset) falls back to latest 40 + resync.
export function historyAfter(db, deps, lastId, limit = 50) {
  const cap = Math.min(Math.max(Number(limit) || 50, 1), 50);
  // Two PK-edge lookups (1 row each); MIN+MAX aggregate scans in SQLite.
  const loRow = db.queryOne("chat", "history_bounds_lo",
    "SELECT id FROM messages ORDER BY id ASC LIMIT 1");
  const hiRow = db.queryOne("chat", "history_bounds_hi",
    "SELECT id FROM messages ORDER BY id DESC LIMIT 1");
  const lo = loRow && loRow.id, hi = hiRow && hiRow.id;
  if (!hi || lastId > hi || (lo && lastId < lo - 1)) {
    const messages = historyPage(db, deps, 40);
    return { messages, mode: "full", resync: true, hasMore: false,
      lastId: messages.length ? messages[messages.length - 1].id : 0 };
  }
  const rows = db.queryAll("chat", "history_after",
    "SELECT " + COLS + " FROM messages WHERE id > ? ORDER BY id ASC LIMIT ?",
    lastId, cap + 1);
  const hasMore = rows.length > cap;
  const page = hasMore ? rows.slice(0, cap) : rows;
  return { messages: historyRows(db, deps, page), mode: "after", resync: false, hasMore,
    lastId: page.length ? page[page.length - 1].id : lastId };
}
