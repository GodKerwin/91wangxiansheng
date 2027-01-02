// Skip-song votes keyed by stable identity (GPT fix5 #5).
// New entries: {uid} for verified identities, {guest:name} only when the
// voter has no clientId/uid. Legacy string entries from the transition
// period are interpreted, never trusted as nickname identity:
// - 16-hex string  = old uid vote, matches that uid only
// - raw clientId   = matches via uidOf(clientId) === voter uid
// - plain nickname = unattributable; it counts toward the total for the
//   CURRENT song only (array clears on advance) but never blocks a
//   verified voter — same-name users must not be hurt by it. The legacy
//   voter may therefore vote once more during transition; bounded by
//   song change, after which all entries are new-format.
const UID_RE = /^[0-9a-f]{16}$/;

export function skipVoteKey({ uid, name }) {
  return uid ? { uid } : { guest: name || "" };
}

export function hasSkipVoted(votes, voter, uidOf) {
  for (const v of votes || []) {
    if (v && typeof v === "object") {
      if (v.uid && voter.uid && v.uid === voter.uid) return true;
      if (!voter.uid && v.guest && v.guest === voter.name) return true;
    } else if (typeof v === "string" && voter.uid) {
      if (UID_RE.test(v) && v === voter.uid) return true;
      if (!UID_RE.test(v) && uidOf && uidOf(v) === voter.uid) return true;
      // plain nickname legacy entry: unattributable, does not block
    } else if (typeof v === "string" && !voter.uid) {
      if (v === voter.name) return true; // guest legacy, current song only
    }
  }
  return false;
}

export function addSkipVote(votes, voter) {
  const list = Array.isArray(votes) ? votes : [];
  list.push(skipVoteKey(voter));
  return list;
}
