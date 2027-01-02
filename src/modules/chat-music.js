// Service-interface batch 3: music public read paths extracted verbatim
// from src/index.js (state load + public snapshot) and chat-profile.js
// (song history). Behavior frozen: same SQL labels/order/limits, same
// payload fields. Writes stay in the room (saveMusic: persist + alarm
// scheduling + broadcast), as do skip-vote/pause/resume/ended/remove
// handlers and the token-gated music proxy (auth/rate limits unchanged).
// The public snapshot never carries skipVotes (voter identities), any
// music token, or a raw clientId: only skipVoteCount is exposed.
export function loadMusicState(db) {
  const rows = db.queryAll("music", "select_music_state", "SELECT data FROM music_state WHERE id = 1");
  if (!rows.length) return { current: null, queue: [], startedAt: 0, pausedAt: 0, playing: false };
  return JSON.parse(rows[0].data);
}

export function publicMusicSnapshot(m) {
  const { skipVotes, musicToken, token, clientId, client_id, ...display } = m;
  return { ...display, skipVoteCount: Array.isArray(skipVotes) ? skipVotes.length : 0 };
}

// Song history for profile: canonical client_id first, historical NULL
// rows by nickname merged after, capped at limit (profile passes 5).
// SQL labels unchanged so metrics/legacy observation stay comparable.
export function songHistory(db, legacyObs, { clientId, name, limit = 5 }) {
  const cap = Math.min(Math.max(Number(limit) || 5, 1), 5);
  let songs = clientId ? db.queryAll("profile", "songs_client",
    "SELECT title FROM song_log WHERE client_id = ? ORDER BY id DESC LIMIT 5", clientId).map((r) => r.title) : [];
  if (songs.length < cap) {
    const legacy = db.queryAll("profile", "songs_legacy",
      "SELECT title FROM song_log WHERE name = ? AND client_id IS NULL ORDER BY id DESC LIMIT 5", name).map((r) => r.title);
    legacyObs.count("song_log", "read_fallback", legacy.length);
    songs = [...songs, ...legacy];
  }
  return songs.slice(0, cap);
}
