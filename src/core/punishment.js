// Punishment dual-write (mutes / bot_strikes): canonical *_by_client is
// authoritative; legacy name table is rollback compatibility only.
//
// Provenance rule (2027-01-02 GPT provable revision): a legacy name row
// may be overwritten / deleted / moved ONLY when a reliable same-subject
// write link (legacy_punishment_link, written in the SAME transaction as
// every verified dual-write) ties it to this client_id AND link value,
// legacy value and canonical value all exactly agree. Value equality
// alone proves nothing (a different subject can share until / cnt+ts);
// historical rows without a link are conservatively quarantined.
// Current nickname uniqueness alone proves NOTHING: the row may be
// unattributed stock (same-name peer renamed away, renamed into the
// name, guest history, pre-canonical punishment with no main record).
// An unattributed row is never claimed, overwritten, or silently
// deleted: before any write that would replace/remove/move it, the row
// is copied verbatim into legacy_punishment_quarantine (state='pending',
// original name/cnt/ts/until + reason) and removed from the name table,
// all inside the SAME transaction as the canonical+legacy write — so
// the record stays traceable, blocks exitReady until dispositioned
// (legacy-exit.js), and cannot act on the new name holder. Provable
// rows keep the previous transaction dual-write behavior unchanged.
//
// Quarantine table: PK id; ONE index (state, source_table, name) serves
// pending-count reconcile + per-name lookup. Cost only on an
// unattributed collision (low frequency): +2 PK point reads (legacy +
// canonical), quarantine insert = 1 row + 1 index entry, legacy delete
// = 1 row; measured in qa/mute-dual-write-test.mjs. No alarm/flush.
// Schema 20270116 (additive; old code ignores both tables). Link table:
// PK (source_table,name) only, no secondary index. Metering wording:
// no-archive legacy leg = +4 statements / +2 LOCAL ADAPTER rowsWritten
// (legacy+link PK reads, legacy+link writes); provable-archive path adds
// quarantine insert (+1 statement, adapter +1 changed row; its index
// entry is not in adapter changes()). Neither is Cloudflare billing:
// CF rowsWritten also counts index maintenance, verify in production
// metrics, never equate adapter numbers with CF quota.
export function migratePunishmentQuarantine(db) {
  db.transaction("schema", "punishment_quarantine_v16", () => {
    db.execute("schema", "create",
      "CREATE TABLE IF NOT EXISTS legacy_punishment_quarantine " +
      "(id INTEGER PRIMARY KEY AUTOINCREMENT, source_table TEXT NOT NULL, " +
      "name TEXT NOT NULL, cnt INTEGER, ts INTEGER, until INTEGER, " +
      "reason TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending', " +
      "created INTEGER NOT NULL, owner_client_id TEXT)");
    // Validate owner_client_id BEFORE bumping schema version. Only a
    // duplicate-column error is tolerated, and only if re-validation
    // then proves the column exists with TEXT type; every other ALTER
    // error propagates and rolls the whole migration back (no version
    // bump on a half-migrated schema).
    const ownerCol = () => db.queryAll("schema", "quarantine_owner_pragma",
      "PRAGMA table_info(legacy_punishment_quarantine)")
      .find((c) => c.name === "owner_client_id");
    if (!ownerCol()) {
      try { db.execute("schema", "quarantine_owner_col",
        "ALTER TABLE legacy_punishment_quarantine ADD COLUMN owner_client_id TEXT"); }
      catch (e) {
        if (!/duplicate column/i.test(String(e && e.message || e))) throw e;
      }
    }
    const col = ownerCol();
    if (!col || String(col.type || "").toUpperCase() !== "TEXT")
      throw new Error("legacy_punishment_quarantine.owner_client_id missing or not TEXT");
    db.execute("schema", "create",
      "CREATE INDEX IF NOT EXISTS idx_quarantine_pending " +
      "ON legacy_punishment_quarantine(state, source_table, name)");
    db.execute("schema", "create_link",
      "CREATE TABLE IF NOT EXISTS legacy_punishment_link " +
      "(source_table TEXT NOT NULL, name TEXT NOT NULL, client_id TEXT NOT NULL, " +
      "cnt INTEGER, ts INTEGER, until INTEGER, updated INTEGER NOT NULL, " +
      "PRIMARY KEY (source_table, name))");
    db.execute("schema", "quarantine_version",
      "INSERT OR REPLACE INTO schema_meta (key,value) VALUES ('version','20270116')");
  });
}

const SPEC = {
  mutes: { byClient: "mutes_by_client", cols: ["until"] },
  bot_strikes: { byClient: "bot_strikes_by_client", cols: ["cnt", "ts"] },
};

function legacyRow(db, table, name) {
  return db.queryOne("admin", "legacy_punishment_row",
    `SELECT name, ${SPEC[table].cols.join(", ")} FROM ${table} WHERE name = ?`, name);
}
function canonicalRow(db, table, clientId) {
  if (!clientId) return null;
  return db.queryOne("admin", "canonical_punishment_row",
    `SELECT ${SPEC[table].cols.join(", ")} FROM ${SPEC[table].byClient} WHERE client_id = ?`,
    clientId);
}
// No catch-and-continue anywhere in this module: a link read/write
// failure (missing table pre-migration, conflict, I/O) propagates so
// the caller's transaction rolls back instead of silently treating
// the row as unattributed / leaving one-sided state.
function linkRow(db, table, name) {
  return db.queryOne("admin", "legacy_punishment_link_row",
    "SELECT source_table, name, client_id, cnt, ts, until " +
    "FROM legacy_punishment_link WHERE source_table = ? AND name = ?", table, name);
}
function recordLink(db, table, name, clientId, vals, now) {
  db.execute("admin", "legacy_link_upsert",
    "INSERT OR REPLACE INTO legacy_punishment_link " +
    "(source_table, name, client_id, cnt, ts, until, updated) VALUES (?, ?, ?, ?, ?, ?, ?)",
    table, name, clientId,
    table === "bot_strikes" ? vals.cnt : null,
    table === "bot_strikes" ? vals.ts : null,
    table === "mutes" ? vals.until : null, now ?? Date.now());
}
function deleteLink(db, table, name) {
  return db.execute("admin", "legacy_link_delete",
    "DELETE FROM legacy_punishment_link WHERE source_table = ? AND name = ? " +
    "RETURNING source_table", table, name).length;
}
const valsEq = (table, a, b) => !!a && !!b &&
  SPEC[table].cols.every((c) => Number(a[c]) === Number(b[c]));
export function isProvableLegacy(table, legacy, canonical, link, clientId) {
  return !!clientId && !!link && link.client_id === clientId &&
    valsEq(table, legacy, link) && valsEq(table, legacy, canonical);
}
// Archive a provable row displaced by overwrite/delete/clash so the
// original stays traceable (state='archived', owner recorded; does not
// block exitReady — disposition is known).
function archiveProvable(db, { table, name, legacy, ownerClientId, reason, now }) {
  db.execute("admin", "quarantine_archive",
    "INSERT INTO legacy_punishment_quarantine " +
    "(source_table, name, cnt, ts, until, reason, state, created, owner_client_id) " +
    "VALUES (?, ?, ?, ?, ?, ?, 'archived', ?, ?)",
    table, name,
    table === "bot_strikes" ? legacy.cnt : null,
    table === "bot_strikes" ? legacy.ts : null,
    table === "mutes" ? legacy.until : null,
    reason, now ?? Date.now(), ownerClientId);
}

// Inside caller's transaction. If a legacy row exists at `name` and is
// NOT provably `clientId`'s dual-write row, quarantine it verbatim and
// remove it from the name table. Returns "none" | "provable" |
// "quarantined". Guest (clientId null): nothing is provable, so an
// existing row is quarantined before a guest write replaces it.
export function quarantineUnattributed(db, { table, name, clientId, reason, now = Date.now() }) {
  const legacy = legacyRow(db, table, name);
  if (!legacy) { deleteLink(db, table, name); return "none"; }
  const link = linkRow(db, table, name);
  if (isProvableLegacy(table, legacy, canonicalRow(db, table, clientId), link, clientId))
    return "provable";
  db.execute("admin", "quarantine_insert",
    "INSERT INTO legacy_punishment_quarantine " +
    "(source_table, name, cnt, ts, until, reason, state, created, owner_client_id) " +
    "VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)",
    table, name,
    table === "bot_strikes" ? legacy.cnt : null,
    table === "bot_strikes" ? legacy.ts : null,
    table === "mutes" ? legacy.until : null,
    reason, now, link?.client_id ?? null);
  db.execute("admin", "quarantine_delete_legacy",
    `DELETE FROM ${table} WHERE name = ?`, name);
  deleteLink(db, table, name);
  return "quarantined";
}
// Before overwriting a provable row with a new value, archive original.
function archiveIfProvableOverwrite(db, { table, name, clientId, reason, now }) {
  const legacy = legacyRow(db, table, name);
  if (!legacy) return 0;
  const link = linkRow(db, table, name);
  if (!isProvableLegacy(table, legacy, canonicalRow(db, table, clientId), link, clientId))
    return 0;
  archiveProvable(db, { table, name, legacy, ownerClientId: clientId, reason, now });
  return 1;
}

export function writeMuteDual(db, { clientId, name, until, nameUnique, now }) {
  let legacyWritten = false, quarantined = 0;
  db.transaction("admin", "mute_dual", () => {
    // Preserve unattributed stock BEFORE replacing the name row.
    if (!clientId || nameUnique) {
      const q = quarantineUnattributed(db, { table: "mutes", name, clientId,
        reason: "admin_mute_overwrite", now });
      if (q === "quarantined") quarantined++;
      else if (q === "provable") archiveIfProvableOverwrite(db,
        { table: "mutes", name, clientId, reason: "admin_mute_overwrite_provable", now });
    }
    if (clientId) {
      db.execute("admin", "insert_mutes_by_client",
        "INSERT OR REPLACE INTO mutes_by_client (client_id, name, until) VALUES (?, ?, ?)",
        clientId, name, until);
      if (nameUnique) {
        db.execute("admin", "insert_mutes",
          "INSERT OR REPLACE INTO mutes (name, until) VALUES (?, ?)", name, until);
        recordLink(db, "mutes", name, clientId, { until }, now);
        legacyWritten = true;
      }
    } else {
      db.execute("admin", "insert_mutes",
        "INSERT OR REPLACE INTO mutes (name, until) VALUES (?, ?)", name, until);
      deleteLink(db, "mutes", name); // guest row: no subject link
      legacyWritten = true;
    }
  });
  return { legacyWritten, quarantined };
}

export function deleteMuteDual(db, { clientId, name, nameUnique, now }) {
  let legacyDeleted = false, quarantined = 0;
  db.transaction("admin", "unmute_dual", () => {
    if (!clientId || nameUnique) {
      // Provable row: deleted below with canonical. Unattributed row:
      // quarantined verbatim (preserved, traceable), never just deleted.
      const q = quarantineUnattributed(db, { table: "mutes", name, clientId,
        reason: "admin_unmute_delete", now });
      if (q === "quarantined") quarantined++;
      else if (q === "provable") {
        archiveProvable(db, { table: "mutes", name, legacy: legacyRow(db, "mutes", name),
          ownerClientId: clientId, reason: "admin_unmute_provable", now });
        db.execute("admin", "delete_mutes", "DELETE FROM mutes WHERE name = ?", name);
        deleteLink(db, "mutes", name);
        legacyDeleted = true;
      }
    }
    if (clientId)
      db.execute("admin", "delete_mutes_by_client",
        "DELETE FROM mutes_by_client WHERE client_id = ?", clientId);
  });
  return { legacyDeleted, quarantined };
}

// Bot strike ladder: strike counters (both tables) and, at cnt===2, the
// mute (both tables) commit in one transaction. Legacy legs only when
// nameUnique; guest (no clientId) writes legacy only. A verified user's
// first violation must NOT overwrite an unattributed legacy strike/mute
// row (old cnt/ts/until preserved in quarantine; new count is the
// canonical independent count).
export function writeBotStrikeDual(db, { clientId, name, cnt, ts, muteUntil, nameUnique, now }) {
  let legacyStrike = false, legacyMute = false, quarantined = 0;
  db.transaction("bot", "strike_dual", () => {
    if (!clientId || nameUnique) {
      const qs = quarantineUnattributed(db, { table: "bot_strikes", name, clientId,
        reason: "bot_strike_overwrite", now: now ?? ts });
      if (qs === "quarantined") quarantined++;
      else if (qs === "provable") archiveIfProvableOverwrite(db,
        { table: "bot_strikes", name, clientId, reason: "bot_strike_overwrite_provable", now: now ?? ts });
      if (muteUntil) {
        const qm = quarantineUnattributed(db, { table: "mutes", name, clientId,
          reason: "bot_mute_overwrite", now: now ?? ts });
        if (qm === "quarantined") quarantined++;
        else if (qm === "provable") archiveIfProvableOverwrite(db,
          { table: "mutes", name, clientId, reason: "bot_mute_overwrite_provable", now: now ?? ts });
      }
    }
    if (clientId)
      db.execute("bot", "insert_bot_strikes_by_client",
        "INSERT OR REPLACE INTO bot_strikes_by_client (client_id, cnt, ts) VALUES (?, ?, ?)",
        clientId, cnt, ts);
    if (!clientId || nameUnique) {
      db.execute("bot", "insert_bot_strikes",
        "INSERT OR REPLACE INTO bot_strikes (name, cnt, ts) VALUES (?, ?, ?)", name, cnt, ts);
      if (clientId) recordLink(db, "bot_strikes", name, clientId, { cnt, ts }, now ?? ts);
      else deleteLink(db, "bot_strikes", name);
      legacyStrike = true;
    }
    if (muteUntil) {
      if (clientId) {
        db.execute("admin", "insert_mutes_by_client",
          "INSERT OR REPLACE INTO mutes_by_client (client_id, name, until) VALUES (?, ?, ?)",
          clientId, name, muteUntil);
        if (nameUnique) {
          db.execute("admin", "insert_mutes",
            "INSERT OR REPLACE INTO mutes (name, until) VALUES (?, ?)", name, muteUntil);
          recordLink(db, "mutes", name, clientId, { until: muteUntil }, now ?? ts);
          legacyMute = true;
        }
      } else {
        db.execute("admin", "insert_mutes",
          "INSERT OR REPLACE INTO mutes (name, until) VALUES (?, ?)", name, muteUntil);
        deleteLink(db, "mutes", name);
        legacyMute = true;
      }
    }
  });
  return { legacyStrike, legacyMute, quarantined };
}

// Rename: legacy punishment rows follow ONLY when provably this
// client's dual-write row (value == canonical). Unattributed old-name
// row: quarantined verbatim (traceable, freed name cannot inherit, not
// claimed under the new name). Ambiguous old name: untouched in place
// (may be the same-name peer's; reconcile blocks exitReady).
// Provable row + new-name clash: clash row preserved in place; the
// provable old copy is deleted (canonical remains authoritative).
// Runs inside caller's rename transaction.
export function moveLegacyPunishmentOnRename(db,
  { clientId, oldName, newName, oldNameUnique, now }) {
  if (!oldNameUnique || !oldName || oldName === newName)
    return { moved: 0, quarantined: 0, deletedProvable: 0 };
  let moved = 0, quarantined = 0, deletedProvable = 0;
  for (const table of ["mutes", "bot_strikes"]) {
    const legacy = legacyRow(db, table, oldName);
    if (!legacy) {
      // Explicit residual-link cleanup: link without a legacy row is
      // stale provenance for a freed name; delete it in this txn.
      deleteLink(db, table, oldName);
      continue;
    }
    if (!isProvableLegacy(table, legacy, canonicalRow(db, table, clientId),
        linkRow(db, table, oldName), clientId)) {
      if (quarantineUnattributed(db, { table, name: oldName, clientId,
        reason: "rename_unattributed", now }) === "quarantined") quarantined++;
      continue;
    }
    const clash = legacyRow(db, table, newName);
    if (clash) {
      archiveProvable(db, { table, name: oldName, legacy,
        ownerClientId: clientId, reason: "rename_clash_provable", now });
      const del = db.execute("identity", "legacy_rename_delete_old",
        `DELETE FROM ${table} WHERE name = ? RETURNING name`, oldName);
      if (del.length !== 1) throw new Error(`rename delete ${table} affected ${del.length}`);
      if (deleteLink(db, table, oldName) !== 1)
        throw new Error(`rename link delete ${table} affected != 1`);
      deletedProvable++;
    } else {
      // Residual link at the target name with no legacy row there is
      // stale; remove explicitly or the link move would PK-conflict.
      // (A target link WITH a legacy row is the clash branch above.)
      deleteLink(db, table, newName);
      const mv = db.execute("identity", "legacy_rename_move",
        `UPDATE ${table} SET name = ? WHERE name = ? RETURNING name`, newName, oldName);
      if (mv.length !== 1) throw new Error(`rename move ${table} affected ${mv.length}`);
      const lm = db.execute("identity", "legacy_link_rename",
        "UPDATE legacy_punishment_link SET name = ? WHERE source_table = ? AND name = ? " +
        "RETURNING source_table", newName, table, oldName);
      if (lm.length !== 1) throw new Error(`rename link move ${table} affected ${lm.length}`);
      moved++;
    }
  }
  return { moved, quarantined, deletedProvable };
}
