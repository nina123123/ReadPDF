// Experimental in-memory replica for ONE document. No network or browser storage.
// Supply a separate mock per document. This file is outside the web server's allowlist.
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const integer = n => Number.isSafeInteger(n) && n >= 0;

// Deliberately project individual primitive fields. Never spread local records.
// Only explicitly typed notes can carry free text. They may themselves be sensitive.
export function projectReading(marks, place) {
  const records = new Map();
  for (const {id, page, start, quote, color, memo} of marks) {
    if (typeof id !== 'string' || !uuid.test(id) || !integer(page) ||
        !(integer(start) || start === -1) || typeof quote !== 'string' ||
        !['sun', 'leaf', 'rose', 'sky'].includes(color) || typeof memo !== 'string') {
      throw new TypeError('Invalid annotation');
    }
    records.set(id, {page, start, length: quote.length, color, memo});
  }
  if (!integer(place.page) || !Number.isFinite(place.fraction) ||
      place.fraction < 0 || place.fraction > 1) throw new TypeError('Invalid place');
  records.set('place', {page:place.page, fraction:place.fraction});
  return records;
}

const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function createMock() {
  let revision = 0;
  let records = new Map();
  return {
    read() {
      return {revision, records:structuredClone(records)};
    },
    commit(expected, next) {
      if (expected !== revision) return false;
      records = structuredClone(next);
      revision++;
      return true;
    }
  };
}

// The caller holds the last common snapshot and the current local annotations.
// When offline, keep editing locally. Retry with the same base after reconnecting.
// Missing IDs denote deletions. Conflicts block the entire commit until resolved.
export function reconcile({enabled = false, online = false, mock, base = new Map(),
                           marks, place, choices = new Map()}) {
  if (!enabled) return {status:'disabled'};
  if (!online) return {status:'offline'};
  const local = projectReading(marks, place);
  const remote = mock.read();
  const keys = new Set([...base.keys(), ...local.keys(), ...remote.records.keys()]);
  const next = new Map();
  const conflicts = [];
  for (const key of keys) {
    const was = base.get(key);
    const mine = local.get(key);
    const theirs = remote.records.get(key);
    let winner = mine;
    if (equal(mine, was)) winner = theirs;
    else if (!equal(theirs, was) && !equal(mine, theirs)) {
      const choice = choices.get(key);
      if (choice?.revision !== remote.revision || !['local','remote'].includes(choice.side)) {
        conflicts.push({key, mine, theirs});
        continue;
      }
      if (choice.side === 'remote') winner = theirs;
    }
    if (winner !== undefined) next.set(key, winner);
  }
  if (conflicts.length) return {status:'conflict', revision:remote.revision, conflicts};
  if (!mock.commit(remote.revision, next)) return {status:'retry'};
  return {status:'ok', records:next};
}
