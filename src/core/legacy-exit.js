// Legacy exit PREPARATION (2027-01-01; GPT fix4 + fix3): switches +
// bounded, batched, value-level reconciliation only. Nothing here stops
// dual-write, stops reads, or drops a table — that requires observation
// evidence + owner approval per table (资料→战绩→处罚 order). Dry-run
// switches are parsed/reported so a future exit batch flips a reviewed
// flag.
//
// Reconciliation rules (explicit):
// - A legacy row is keyed by nickname. It maps only if exactly ONE users
//   row currently holds that name. Rename consequence: after a rename the
//   old-name legacy row becomes orphan (canonical value lives on users /
//   by_client under client_id; the stale row is NOT evidence of loss, but
//   it blocks exitReady until dispositioned — never auto-claimed).
// - Value check (unique mapping only): canonical must EQUAL legacy value.
//   Empty canonical (NULL/'') with non-empty legacy = canonicalMissing.
//   Both empty cannot occur for legacy (columns NOT NULL) except '' text:
//   legacy '' vs canonical NULL/'' counts as valueMatch (no content lost).
// - users(name IN ...) hard cap (GPT fix3 #1): each page of <=90 names
//   queries LIMIT 2*names+1 (max 181) with NO ORDER BY (GPT orderby
//   revision: ORDER BY name, client_id forced USE TEMP B-TREE FOR LAST
//   TERM because idx_users_name only covers name; row order is irrelevant
//   to classification — overflow stays conservative, unique ownership is
//   only claimed on a complete non-overflow page). The
//   +1 row is an overflow probe: if it returns, the page is OVERFLOW —
//   some name has >2 owners or the result was truncated, so a name seen
//   0/1 times in that page is NOT proven orphan/unique. Such rows count
//   as `unverified`, the table is `incomplete`, exitReady=false. Only a
//   name seen >=2 times is definitively ambiguous. Truncated results are
//   never treated as unique ownership, and by_client value lookups run
//   ONLY for proven-unique owners (never for overflow/ambiguous rows).
// - exitReady only when: scan complete (not truncated, no overflow page,
//   zero unverified), zero ambiguous, zero orphan, zero
//   canonicalMissing, zero valueMismatch. Anything unverified => false.
// Cost: keyset pages of PAGE rows (PK name > ? ORDER BY name), one capped
// users(name IN ...) lookup per page (<=90 params, <=181 rows returned).
// Admin-triggered, low frequency; row-write 0. Metering: returnedRows
// counts rows handed back to JS (page+users+by_client); engine rowsRead
// is the DO cursor count (index entries scanned) — distinct calibers,
// local sqlite adapter reports returned rows only, never engine reads.
export const PROFILE_LEGACY = [
  { table: "avatars", legacyCol: "image_id", canonical: "avatar_image_id" },
  { table: "signatures", legacyCol: "sig", canonical: "sig" },
  { table: "poke_texts", legacyCol: "txt", canonical: "poke_txt" },
];
// 战绩类: profile_stats(name) vs profile_stats_by_client(client_id).
export const STATS_LEGACY = { table: "profile_stats", byClient: "profile_stats_by_client" };
// 处罚类 (last in exit order): mutes/bot_strikes vs *_by_client.
// Value = until (mutes) / (cnt, ts) (bot_strikes), exact match required.
// Expired legacy mute with missing canonical still counts
// canonicalMissing (conservative: disposition expired rows explicitly,
// never auto-release a punishment by reconciliation).
export const PUNISHMENT_LEGACY = [
  { table: "mutes", byClient: "mutes_by_client", cols: ["until"] },
  { table: "bot_strikes", byClient: "bot_strikes_by_client", cols: ["cnt", "ts"] },
];

const PAGE = 90; // IN(...) param bound
export const USERS_LOOKUP_CAP = (names) => names * 2 + 1; // overflow probe

export function legacyExitSwitches(env) {
  const raw = String(env?.LEGACY_EXIT_PROFILE || "");
  const wanted = new Set(raw.split(",").map((x) => x.trim()).filter(Boolean));
  const known = [...PROFILE_LEGACY.map((x) => x.table), STATS_LEGACY.table,
    ...PUNISHMENT_LEGACY.map((x) => x.table)];
  return {
    dryRun: true,
    proposed: known.filter((t) => wanted.has(t)),
    active: [], // exit never active until a reviewed batch wires it
  };
}

const isEmpty = (v) => v == null || v === "";
function valuesMatch(legacy, canonical) {
  if (isEmpty(legacy) && isEmpty(canonical)) return true;
  if (isEmpty(legacy) || isEmpty(canonical)) return false;
  return String(legacy) === String(canonical);
}

// Capped owners lookup for one page of names. Returns byName map plus
// overflow flag; on overflow, 0/1 sightings prove nothing.
function lookupOwners(db, names, canonicalCol) {
  const ph = names.map(() => "?").join(",");
  const cap = USERS_LOOKUP_CAP(names.length);
  const cols = canonicalCol ? `client_id, name, ${canonicalCol} AS v` : "client_id, name";
  const users = db.queryAll("identity", "legacy_reconcile_users",
    `SELECT ${cols} FROM users WHERE name IN (${ph}) LIMIT ?`,
    ...names, cap);
  const byName = new Map();
  for (const u of users) {
    if (!byName.has(u.name)) byName.set(u.name, []);
    byName.get(u.name).push(u);
  }
  return { byName, overflow: users.length >= cap, returned: users.length };
}

// Generic bounded reconcile. spec: {table, selectCols, compare(row, owner,
// canonicalRow) -> "match"|"mismatch"|"missing", canonicalFor(uniqueOwners)
// -> Map client_id->row|null}. canonicalFor is called ONLY with proven
// unique owners; profile tables read the value off the users row itself.
function reconcile(db, spec, cap) {
  let rows = 0, unique = 0, ambiguous = 0, orphan = 0, unverified = 0;
  let canonicalPresent = 0, canonicalMissing = 0, valueMatch = 0, valueMismatch = 0;
  const missingClasses = {}; // read-only classification, never backfills
  let last = "", truncated = false, pages = 0, overflowPages = 0, returnedRows = 0;
  for (;;) {
    const want = Math.min(PAGE, cap - rows + 1); // +1 probes truncation
    if (want <= 0) { truncated = true; break; }
    const page = db.queryAll("identity", spec.pageAction,
      `SELECT name, ${spec.selectCols} FROM ${spec.table} WHERE name > ? ORDER BY name LIMIT ?`,
      last, want);
    pages++; returnedRows += page.length;
    if (!page.length) break;
    let batch = page;
    if (rows + page.length > cap) { batch = page.slice(0, cap - rows); truncated = true; }
    if (batch.length) {
      const names = batch.map((r) => r.name);
      const { byName, overflow, returned } = lookupOwners(db, names, spec.canonicalCol);
      returnedRows += returned;
      if (overflow) overflowPages++;
      // Classify first; only proven-unique owners get value lookups.
      const classified = batch.map((r) => {
        const owners = byName.get(r.name) || [];
        if (owners.length >= 2) return { r, kind: "ambiguous" };
        if (overflow) return { r, kind: "unverified" }; // 0/1 sighting unproven
        if (!owners.length) return { r, kind: "orphan" };
        return { r, kind: "unique", owner: owners[0] };
      });
      const uniqueOwners = classified.filter((c) => c.kind === "unique").map((c) => c.owner);
      const canonical = spec.canonicalFor ? spec.canonicalFor(uniqueOwners) : null;
      if (canonical) returnedRows += canonical.size; // PK map: size == rows returned
      for (const c of classified) {
        rows++;
        if (c.kind === "ambiguous") ambiguous++;
        else if (c.kind === "orphan") orphan++;
        else if (c.kind === "unverified") unverified++;
        else {
          unique++;
          const raw = spec.compare(c.r, c.owner, canonical?.get(c.owner.client_id));
          const verdict = typeof raw === "string" ? raw : raw.verdict;
          if (verdict === "missing") { canonicalMissing++;
            const cls = (typeof raw === "object" && raw.missingClass) || "unclassified";
            missingClasses[cls] = (missingClasses[cls] || 0) + 1; }
          else {
            if (verdict === "match" || verdict === "mismatch") canonicalPresent++;
            if (verdict === "match") valueMatch++; else valueMismatch++;
          }
        }
      }
      last = batch[batch.length - 1].name;
    }
    if (truncated || page.length < want) break;
  }
  const incomplete = truncated || overflowPages > 0 || unverified > 0;
  return { rows, pages, truncated, overflowPages, unverified, incomplete, returnedRows,
    unique, ambiguous, orphan, canonicalPresent, canonicalMissing, missingClasses,
    valueMatch, valueMismatch,
    exitReady: !incomplete && ambiguous === 0 && orphan === 0 &&
      canonicalMissing === 0 && valueMismatch === 0 };
}

export function reconcileProfileLegacy(db, cap = 5000) {
  const out = {};
  for (const spec of PROFILE_LEGACY) {
    out[spec.table] = reconcile(db, {
      table: spec.table, pageAction: "legacy_reconcile_page",
      selectCols: `${spec.legacyCol} AS v`, canonicalCol: spec.canonical,
      compare: (r, owner) => isEmpty(owner.v) && !isEmpty(r.v)
        ? { verdict: "missing", missingClass: "profile_value_only_in_legacy" }
        : valuesMatch(r.v, owner.v) ? "match" : "mismatch",
    }, cap);
  }
  return out;
}

// by_client value lookup for proven-unique owners only, IN<=90 chunks.
function byClientLookup(db, byClient, cols, action) {
  return (uniqueOwners) => {
    const out = new Map();
    const cids = [...new Set(uniqueOwners.map((u) => u.client_id))];
    for (let i = 0; i < cids.length; i += PAGE) {
      const chunk = cids.slice(i, i + PAGE);
      const ph = chunk.map(() => "?").join(",");
      for (const s of db.queryAll("identity", action,
        `SELECT client_id, ${cols.join(", ")} FROM ${byClient} WHERE client_id IN (${ph})`,
        ...chunk)) out.set(s.client_id, s);
    }
    return out;
  };
}

export function reconcileStatsLegacy(db, cap = 5000) {
  const { table, byClient } = STATS_LEGACY;
  return { [table]: reconcile(db, {
    table, pageAction: "legacy_stats_page", selectCols: "wins, losses",
    canonicalFor: byClientLookup(db, byClient, ["wins", "losses"], "legacy_stats_by_client"),
    compare: (r, owner, s) => !s ? { verdict: "missing", missingClass: "stats_no_canonical_row" }
      : Number(s.wins) === Number(r.wins) && Number(s.losses) === Number(r.losses)
        ? "match" : "mismatch",
  }, cap) };
}

export function reconcilePunishmentLegacy(db, cap = 5000) {
  const out = {};
  for (const spec of PUNISHMENT_LEGACY) {
    const r = reconcile(db, {
      table: spec.table, pageAction: "legacy_punishment_page",
      selectCols: spec.cols.join(", "),
      canonicalFor: byClientLookup(db, spec.byClient, spec.cols, "legacy_punishment_by_client"),
      compare: (r, owner, s) => !s ? { verdict: "missing", missingClass:
          spec.table === "mutes" ? (Number(r.until) <= Date.now() ? "expired_mute_no_canonical" : "active_mute_no_canonical")
          : (Date.now() - Number(r.ts) >= 86400000 ? "stale_strike_no_canonical" : "recent_strike_no_canonical") }
        : spec.cols.every((c) => Number(s[c]) === Number(r[c])) ? "match" : "mismatch",
    }, cap);
    // Quarantined unattributed rows (punishment.js) block exitReady.
    // Pending-count failure (missing table pre-migration, any query
    // error, malformed count) must NEVER default to 0: mark count
    // unavailable + incomplete and block exitReady (GPT 2027-01-02).
    let quarantinedPending = null, pendingUnavailable = false;
    try {
      const row = db.queryOne("identity", "quarantine_pending_count",
        "SELECT COUNT(*) AS n FROM legacy_punishment_quarantine " +
        "WHERE state = 'pending' AND source_table = ?", spec.table);
      // Strict: only a legal non-negative integer count is evidence.
      // null/undefined/''/false/true/'0'/1.5/NaN/Infinity/negative or a
      // missing row are UNKNOWN (Number() would coerce several to 0/1),
      // never zero: unavailable + incomplete + exitReady=false.
      const n = row?.n;
      const legal = (typeof n === "number" && Number.isSafeInteger(n) && n >= 0) ||
        (typeof n === "bigint" && n >= 0n && n <= BigInt(Number.MAX_SAFE_INTEGER));
      if (!legal) throw new Error("bad pending count");
      quarantinedPending = Number(n);
    } catch (e) { pendingUnavailable = true; }
    r.quarantinedPending = quarantinedPending;
    r.quarantinedPendingUnavailable = pendingUnavailable;
    if (pendingUnavailable) { r.incomplete = true; r.exitReady = false; }
    else if (quarantinedPending > 0) r.exitReady = false;
    out[spec.table] = r;
  }
  return out;
}

// Read-only canonicalMissing classification across all six tables.
// Counts only; no backfill, no disposition, exitReady semantics unchanged.
export function classifyCanonicalMissing(groups) {
  // Takes already-computed reconcile groups (no extra SQL).
  const out = {};
  for (const [group, tables] of Object.entries(groups))
    for (const [table, r] of Object.entries(tables))
      out[table] = { group, canonicalMissing: r.canonicalMissing,
        missingClasses: r.missingClasses, incomplete: r.incomplete };
  return out;
}
