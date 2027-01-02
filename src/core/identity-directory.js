// Only stable, public-display identity attributes. SQLite owns the mapping;
// this cache never stores credentials, membership, balance or authorizes a join.
export class IdentityDirectory {
  constructor(db, metrics, max = 1000) {
    this.db = db; this.metrics = metrics; this.max = max;
    this.byClient = new Map(); this.byUid = new Map();
  }
  hit(key, value) { this.metrics?.cacheHit("identity", key, value); }
  forget(clientId) {
    const old = this.byClient.get(clientId);
    if (old && this.byUid.get(old.uid) === clientId) this.byUid.delete(old.uid);
    this.byClient.delete(clientId);
  }
  remember(row, verifiedUid = false) {
    if (!row?.client_id) return null;
    const old = this.byClient.get(row.client_id);
    if (old && old.uid !== row.uid) this.forget(row.client_id);
    const item = Object.freeze({client_id:row.client_id, uid:row.uid, name:row.name});
    this.byClient.delete(item.client_id);
    this.byClient.set(item.client_id,item);
    if (verifiedUid && item.uid) this.byUid.set(item.uid,item.client_id);
    while (this.byClient.size > this.max) this.forget(this.byClient.keys().next().value);
    return item;
  }
  // Call only after a successful identity write. A newly inserted UID could
  // collide with an existing non-unique legacy index: invalidate its reverse lookup.
  changed(row) {
    if (!row?.client_id) return;
    this.forget(row.client_id);
    if (row.uid) this.byUid.delete(row.uid);
    this.remember(row);
  }
  client(clientId) {
    if (!clientId) return null;
    const row = this.byClient.get(clientId);
    this.hit("directory_client", !!row);
    if (row) return this.remember(row);
    return this.remember(this.db.queryOne("identity","directory_client",
      "SELECT client_id,uid,name FROM users WHERE client_id=?",clientId));
  }
  uid(uid) {
    if (typeof uid !== "string" || !/^[0-9a-f]{16}$/.test(uid)) return null;
    const row = this.byClient.get(this.byUid.get(uid));
    this.hit("directory_uid", !!row);
    if (row) return this.remember(row,true);
    const rows = this.db.queryAll("identity","directory_uid",
      "SELECT client_id,uid,name FROM users WHERE uid=? LIMIT 2",uid);
    // The existing index is not UNIQUE. Do not silently select one collision.
    return rows.length === 1 ? this.remember(rows[0],true) : null;
  }
  // Batch resolve for a history page: cache first, misses in IN chunks
  // of <=90 (one indexed query per chunk, never per-row). Returns
  // Map key -> row|null; uid collisions resolve null (never guess).
  clients(clientIds) {
    const out = new Map(), miss = [];
    for (const id of new Set(clientIds || [])) {
      if (!id) continue;
      const row = this.byClient.get(id);
      this.hit("directory_client", !!row);
      if (row) out.set(id, this.remember(row)); else miss.push(id);
    }
    for (let i = 0; i < miss.length; i += 90) {
      const chunk = miss.slice(i, i + 90);
      const rows = this.db.queryAll("identity", "directory_clients",
        "SELECT client_id,uid,name FROM users WHERE client_id IN (" +
        chunk.map(() => "?").join(",") + ")", ...chunk);
      const found = new Map(rows.map((r) => [r.client_id, r]));
      for (const id of chunk)
        out.set(id, found.has(id) ? this.remember(found.get(id)) : null);
    }
    return out;
  }
  uids(uidList) {
    const out = new Map(), miss = [];
    for (const uid of new Set(uidList || [])) {
      if (typeof uid !== "string" || !/^[0-9a-f]{16}$/.test(uid)) continue;
      const row = this.byClient.get(this.byUid.get(uid));
      this.hit("directory_uid", !!row);
      if (row) out.set(uid, this.remember(row, true)); else miss.push(uid);
    }
    for (let i = 0; i < miss.length; i += 90) {
      const chunk = miss.slice(i, i + 90);
      const rows = this.db.queryAll("identity", "directory_uids",
        "SELECT client_id,uid,name FROM users WHERE uid IN (" +
        chunk.map(() => "?").join(",") + ")", ...chunk);
      const byUid = new Map();
      for (const r of rows) {
        if (!byUid.has(r.uid)) byUid.set(r.uid, []);
        byUid.get(r.uid).push(r);
      }
      for (const uid of chunk) {
        const list = byUid.get(uid) || [];
        // Non-unique legacy index: collision => null, invalidate reverse.
        if (list.length !== 1) { this.byUid.delete(uid); out.set(uid, null); }
        else out.set(uid, this.remember(list[0], true));
      }
    }
    return out;
  }
  // Names are mutable and historical duplicates exist. A cached positive
  // client record alone cannot prove exclusive ownership of a name.
  name(name) {
    if (!name) return {row:null,ambiguous:false};
    const rows = this.db.queryAll("identity","directory_name",
      "SELECT client_id,uid,name FROM users WHERE name=? LIMIT 2",name);
    return {row:rows.length===1?this.remember(rows[0]):null,ambiguous:rows.length>1};
  }
}

// All five current-name projections belong to the same identity. Caller
// MUST wrap together with users write in a synchronous SQLite transaction.
// Historical event names are deliberately untouched.
export function renameDisplayProjections(db,clientId,name) {
  for (const table of ["points","members","fishers","cosmetics","fish_board_agg"])
    db.execute("identity","rename_"+table,
      "UPDATE "+table+" SET name=? WHERE client_id=? AND name IS NOT ?",name,clientId,name);
}
