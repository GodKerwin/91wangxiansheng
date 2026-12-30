// v268 P2 split: pure music-queue logic (no SQL / no broadcast).
// fairQueue: round-robin by requester, stable within a round.
// advanceQueue: pure state transition for the next song; the caller
// persists + broadcasts (saveMusic) exactly as before.
export function fairQueue(queue) {
  const seen = {};
  return queue
    .map((song, i) => {
      const round = seen[song.by] || 0;
      seen[song.by] = round + 1;
      return { song, round, i };
    })
    .sort((a, b) => a.round - b.round || a.i - b.i)
    .map((x) => x.song);
}

export function advanceQueue(m, now = Date.now()) {
  const next = { ...m, queue: [...(m.queue || [])] };
  next.current = next.queue.shift() || null;
  next.startedAt = now;
  next.pausedAt = 0;
  next.playing = !!next.current;
  next.skipVotes = [];
  return next;
}
