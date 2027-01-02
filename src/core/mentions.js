// @ UID 化 (2027-01-01 user design; GPT fix5 2027-01-01): a mention is a
// SERVER-VERIFIED identity binding, never a nickname guess.
// - Client picker sends {uid, name, pos}: pos = index of "@name" in text.
// - Server verifies: uid resolves to exactly one users row, that row's
//   CURRENT name === snapshot, and text at pos is exactly "@snapshot"
//   with token boundaries. Any mismatch/unknown/ambiguity keeps the text
//   only — the mention is dropped, never transferred to someone else.
//   (Rename race: target renamed between pick and send => snapshot no
//   longer matches the uid's current name => dropped, text preserved.
//   Indistinguishable from binding an arbitrary uid to a wrong name, so
//   rejecting is the only safe answer.)
// - Persisted JSON stores the verified clientId association
//   [{clientId, uid, snapshot, pos}]; outbound (broadcast/history) strips
//   clientId, exposing only public uid + display name + snapshot + pos.
// - No nickname-text fallback anywhere: historical/rejected mentions are
//   plain text, no identity reminder/highlight.

export const MAX_MENTIONS = 5;
// Input bounds checked BEFORE any parsing/resolution (GPT fix4): an
// oversized candidate list degrades the whole group to plain text, and
// identity resolution is budgeted so the cold path costs at most
// MAX_MENTIONS point lookups per message regardless of duplicates.
export const MAX_MENTION_CANDIDATES = 20;
const UID_RE = /^[0-9a-f]{16}$/;

// Additive migration, schema 20270113. No index: mentions is only read with
// its message row (PK/history page), never queried by uid.
export function migrateMentions(db) {
  db.transaction("schema", "mentions_v13", () => {
    const cols = db.queryAll("schema", "pragma", "PRAGMA table_info(messages)");
    if (!cols.some((r) => r.name === "mentions"))
      db.execute("schema", "alter", "ALTER TABLE messages ADD COLUMN mentions TEXT");
    db.execute("schema", "mentions_version",
      "INSERT OR REPLACE INTO schema_meta (key,value) VALUES ('version','20270113')");
  });
}

// Token boundary: char before "@" must not be a word char (a@小明 is not a
// mention token); char after snapshot must not continue a name (so
// "@小王子" never binds snapshot "小王"). CJK counts as name-continuing.
const WORD_RE = /[0-9A-Za-z_\u3400-\u9fff\uf900-\ufaff]/;
export function mentionTokenAt(text, pos, snapshot) {
  if (!Number.isInteger(pos) || pos < 0 || !snapshot) return false;
  if (text.slice(pos, pos + 1 + snapshot.length) !== "@" + snapshot) return false;
  if (pos > 0 && WORD_RE.test(text[pos - 1])) return false;
  const after = text[pos + 1 + snapshot.length];
  if (after !== undefined && WORD_RE.test(after)) return false;
  return true;
}

// Validate client-supplied mentions. resolveUid(uid) -> {client_id, uid,
// name} | null (unique row only; collision/unknown => null).
// Returns persisted [{clientId, uid, snapshot, pos}].
export function verifyMentions(raw, text, selfUid, resolveUid) {
  if (!Array.isArray(raw) || typeof text !== "string") return [];
  if (raw.length > MAX_MENTION_CANDIDATES) return []; // whole group plain
  const cand = [], seenCand = new Set();
  for (const m of raw) {
    const uid = m && typeof m.uid === "string" && m.uid.length === 16 ? m.uid : "";
    const snapshot = m && typeof m.name === "string" && m.name.length <= 64
      ? m.name.replace(/\s+/g, " ").trim().slice(0, 24) : "";
    const pos = m && Number.isInteger(m.pos) ? m.pos : -1;
    if (!UID_RE.test(uid) || !snapshot || uid === selfUid) continue;
    if (!mentionTokenAt(text, pos, snapshot)) continue;
    const key = uid + "@" + pos;
    if (seenCand.has(key)) continue;
    seenCand.add(key);
    cand.push({ uid, snapshot, pos });
  }
  // Same position claimed by different uids = ambiguous, reject all there.
  // Overlapping spans likewise. Same uid+pos duplicates dedupe.
  const byPos = new Map();
  for (const c of cand) {
    if (!byPos.has(c.pos)) byPos.set(c.pos, new Set());
    byPos.get(c.pos).add(c.uid);
  }
  const out = [], seenUid = new Set(), spans = [];
  const resolveCache = new Map(); // dedupe incl. misses within this call
  let resolveBudget = MAX_MENTIONS;
  for (const c of cand.sort((a, b) => a.pos - b.pos)) {
    if (out.length >= MAX_MENTIONS) break;
    if (byPos.get(c.pos).size > 1) continue;
    if (seenUid.has(c.uid)) continue;
    const end = c.pos + 1 + c.snapshot.length;
    if (spans.some(([s, e]) => c.pos < e && s < end)) continue;
    let row;
    if (resolveCache.has(c.uid)) row = resolveCache.get(c.uid);
    else {
      if (resolveBudget <= 0) continue; // cold path <=5 point lookups
      resolveBudget--;
      try { row = resolveUid(c.uid); } catch { row = null; }
      resolveCache.set(c.uid, row);
    }
    if (!row || !row.client_id || row.name !== c.snapshot) continue;
    seenUid.add(c.uid);
    spans.push([c.pos, end]);
    out.push({ clientId: row.client_id, uid: c.uid, snapshot: c.snapshot, pos: c.pos });
  }
  return out;
}

// Outbound view of persisted mentions: strip clientId, resolve CURRENT
// name via nameByClientId/nameByUid maps (batch-resolved by caller).
// Legacy candidate rows without clientId resolve by uid; unknown keeps
// snapshot so text still renders.
export function outboundMentions(stored, nameByClientId, nameByUid) {
  if (!Array.isArray(stored)) return [];
  const out = [];
  for (const m of stored.slice(0, MAX_MENTIONS)) {
    if (!m || !UID_RE.test(m.uid || "")) continue;
    const snapshot = typeof m.snapshot === "string" ? m.snapshot : "";
    const current = (m.clientId && nameByClientId?.get(m.clientId)) ||
      nameByUid?.get(m.uid) || null;
    out.push({ uid: m.uid, name: current || snapshot, snapshot,
      ...(Number.isInteger(m.pos) ? { pos: m.pos } : {}) });
  }
  return out;
}

export function parseStoredMentions(json) {
  if (!json || typeof json !== "string") return [];
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v : [];
  } catch { return []; }
}

// Display text: rewrite "@snapshot" -> "@currentName" AT the recorded
// position only (descending pos so earlier offsets stay valid). Mentions
// without a valid pos are not rewritten — never sequential replace, which
// can hit a different occurrence.
export function displayMentionText(text, mentions) {
  let out = String(text ?? "");
  const list = [...(mentions || [])]
    .filter((m) => Number.isInteger(m.pos) && m.snapshot && m.name && m.snapshot !== m.name)
    .sort((a, b) => b.pos - a.pos);
  for (const m of list) {
    if (out.slice(m.pos, m.pos + 1 + m.snapshot.length) === "@" + m.snapshot)
      out = out.slice(0, m.pos) + "@" + m.name + out.slice(m.pos + 1 + m.snapshot.length);
  }
  return out;
}
