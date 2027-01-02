// Additive migration: new verified reactions have a real client-ID key.
// Legacy rows remain visible and drain with the normal message retention.
// No table rewrite, nickname inference, or cold-start bulk backfill.
const CANONICAL = "reactions_by_client";
const LEGACY = "reactions";

export function migrateChatIdentity(db) {
  db.transaction("schema", "chat_identity_v12", () => {
    db.execute("schema", "create", "CREATE TABLE IF NOT EXISTS reactions_by_client (msg_id INTEGER NOT NULL, client_id TEXT NOT NULL, emoji TEXT NOT NULL, PRIMARY KEY (msg_id, client_id, emoji))");
    const cols = db.queryAll("schema", "pragma", "PRAGMA table_info(feedback)");
    if (!cols.some(r => r.name === "client_id"))
      db.execute("schema", "alter", "ALTER TABLE feedback ADD COLUMN client_id TEXT");
    db.execute("schema", "chat_identity_version", "INSERT OR REPLACE INTO schema_meta (key,value) VALUES ('version','20270112')");
  });
}

export function verifiedClient(att) {
  return att.clientId && att.verifiedClientId === att.clientId ? att.clientId : null;
}

// Only internally fixed table names. No per-message loop or per-user lookup.
export function reactionCounts(db, ids) {
  const grouped = {};
  if (!ids.length) return grouped;
  if (ids.length > 90) throw Error("reaction history limit");
  for (const table of [CANONICAL, LEGACY]) {
    const rows = db.queryAll("chat", "history_reactions",
      "SELECT msg_id, emoji, COUNT(*) AS n FROM " + table + " WHERE msg_id IN (" +
      ids.map(() => "?").join(",") + ") GROUP BY msg_id, emoji", ...ids);
    if (table === LEGACY && db.legacyObs)
      db.legacyObs.count("reactions", "read_dual",
        rows.reduce((n, r) => n + (r.n || 0), 0));
    for (const r of rows) {
      // Null prototype avoids special keys from imported legacy data.
      const bucket = grouped[r.msg_id] ||= Object.create(null);
      bucket[r.emoji] = (bucket[r.emoji] || 0) + r.n;
    }
  }
  return grouped;
}

export function toggleReaction(db, att, msgId, emoji) {
  const cid = verifiedClient(att);
  // Guest compatibility is isolated in the old table. Never use a claimed,
  // unverified physical client id for history ownership.
  if (att.clientId && !cid) return null;
  return db.transaction("chat", "toggle_reaction", () => {
    const message = db.queryOne("chat", "react_message",
      "SELECT recalled FROM messages WHERE id = ?", msgId);
    if (!message || message.recalled) return null;
    const oldKey = cid || ("legacy:" + att.name);
    const current = cid && db.queryOne("chat", "react_exists",
      "SELECT 1 AS x FROM reactions_by_client WHERE msg_id = ? AND client_id = ? AND emoji = ?", msgId, cid, emoji);
    // legacy: identifiers in the old schema were synthetic, not proof of
    // ownership even if a real client id happened to have that prefix.
    const oldChecked = !cid || !cid.startsWith("legacy:");
    const old = oldChecked && db.queryOne("chat", "react_exists_legacy",
      "SELECT 1 AS x FROM reactions WHERE msg_id = ? AND client_id = ? AND emoji = ?", msgId, oldKey, emoji);
    if (oldChecked && db.legacyObs)
      db.legacyObs.count("reactions", cid ? "read_fallback" : "read_dual", old ? 1 : 0);
    if (current || old) {
      if (current) db.execute("chat", "delete_reactions",
        "DELETE FROM reactions_by_client WHERE msg_id = ? AND client_id = ? AND emoji = ?", msgId, cid, emoji);
      if (old) {
        db.execute("chat", "delete_reactions_legacy",
          "DELETE FROM reactions WHERE msg_id = ? AND client_id = ? AND emoji = ?", msgId, oldKey, emoji);
        if (db.legacyObs) db.legacyObs.count("reactions", cid ? "delete_dual" : "delete_guest", 1);
      }
    } else if (cid) {
      db.execute("chat", "insert_reactions",
        "INSERT INTO reactions_by_client (msg_id,client_id,emoji) VALUES (?,?,?)", msgId, cid, emoji);
    } else {
      // RETURNING verifies the row actually landed: INSERT OR IGNORE can
      // silently conflict (unique msg_id/client_id/emoji), and counting a
      // fixed hit=1 would fabricate evidence. Statement-execution caliber:
      // counted inside the transaction, not proof of commit.
      const inserted = db.queryOne("chat", "insert_reactions_legacy",
        "INSERT OR IGNORE INTO reactions (msg_id,name,client_id,emoji) VALUES (?,?,?,?) RETURNING msg_id",
        msgId, att.name, oldKey, emoji);
      if (db.legacyObs) db.legacyObs.count("reactions", "write_guest", inserted ? 1 : 0);
    }
    return reactionCounts(db, [msgId])[msgId] || {};
  });
}

// Caller wraps message mutation + this cleanup in one transaction.
export function deleteReactions(db, id, through = false) {
  const op = through ? "<=" : "=";
  for (const table of [CANONICAL, LEGACY]) {
    db.execute("chat", "delete_reactions", "DELETE FROM " + table + " WHERE msg_id " + op + " ?", id);
    if (table === LEGACY && db.legacyObs)
      db.legacyObs.count("reactions", "delete_cleanup", null);
  }
}

// Rare explicit admin maintenance, not a hot path or automatic job.
// Limit destructive work to 90 messages (and at most 90 bind parameters).
// The pre-existing duplicate search may scan system-message history.
export function cleanupSystemDuplicates(db) {
  return db.transaction("chat", "cleanup_system_messages", () => {
    const rows = db.queryAll("chat", "find_system_duplicates",
      "SELECT id FROM messages WHERE name = '系统' AND id NOT IN (SELECT MIN(id) FROM messages WHERE name = '系统' GROUP BY text) ORDER BY id LIMIT 91");
    const ids = rows.slice(0, 90).map(r => r.id);
    if (ids.length) {
      const placeholders = ids.map(() => "?").join(",");
      for (const table of [CANONICAL, LEGACY]) {
        db.execute("chat", "delete_reactions", "DELETE FROM " + table + " WHERE msg_id IN (" + placeholders + ")", ...ids);
        if (table === LEGACY && db.legacyObs)
          db.legacyObs.count("reactions", "delete_cleanup", null);
      }
      db.execute("chat", "delete_messages", "DELETE FROM messages WHERE id IN (" + placeholders + ")", ...ids);
    }
    return { removed: ids.length, hasMore: rows.length > ids.length };
  });
}

// Service-interface layer batch 1: react handler extracted verbatim from
// src/index.js. Rate-limit first (serialize on rejection), then serialize,
// validate, toggle in its existing transaction, broadcast only on success.
export function handleReact(ctx, att, msg, allowed) {
  if (!ctx.rateOk("reactAt", 10, 10000)) { ctx.serialize(); return; }
  ctx.serialize();
  const emoji = String(msg.emoji || "");
  const msgId = Number(msg.msgId);
  if (!allowed.has(emoji) || !Number.isInteger(msgId)) return;
  const reactions = toggleReaction(ctx.db, att, msgId, emoji);
  if (reactions === null) return;
  ctx.broadcast({ type: "reactions", msgId, reactions });
}
