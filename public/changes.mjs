// An edit is a sequence of source spans [UTF-16 offset, length] and new text.
// Distant corrections must never turn their intervening paragraphs into literals.
export function delta(source, text) {
  const parts = [];
  let left = 0, right = 0;
  while (left < Math.min(source.length, text.length) && source[left] === text[left]) left++;
  while (right < Math.min(source.length, text.length) - left &&
         source.at(-1-right) === text.at(-1-right)) right++;
  if (left) parts.push([0, left]);
  const end = text.length - right;
  // Index short runs. Even moved passages are copied by reference. Limit the
  // number of candidate positions per run for pages with repetitive content.
  const positions = new Map();
  if (end > left) {
    for (let i=0; i+3<=source.length; i++) {
      const run = source.slice(i, i+3);
      if (!positions.has(run)) positions.set(run, []);
      const offsets = positions.get(run);
      if (offsets.length < 8) offsets.push(i);
    }
  }
  let literal = left;
  for (let i=left; i<end;) {
    let at = -1, count = 0;
    for (const offset of positions.get(text.slice(i,i+3)) || []) {
      let n = 0;
      while (i+n < end && source[offset+n] === text[i+n]) n++;
      if (n > count) { at = offset; count = n; }
    }
    if (!count) { i++; continue; }
    if (i > literal) parts.push(text.slice(literal,i));
    parts.push([at,count]);
    i += count;
    literal = i;
  }
  if (literal < end) parts.push(text.slice(literal,end));
  if (right) parts.push([source.length-right,right]);
  return parts;
}

export class SyncError extends Error {}
export function check(value, message = 'Invalid reading data. Sync paused.') {
  if (!value) throw new SyncError(message);
}

export function expand(source, parts) {
  check(Array.isArray(parts));
  const output = [];
  let size = 0;
  for (const part of parts) {
    if (typeof part === 'string') output.push(part);
    else {
      check(Array.isArray(part) && part.length === 2 && part.every(Number.isSafeInteger));
      const [start, length] = part;
      check(start >= 0 && length > 0 && start+length <= source.length);
      output.push(source.slice(start, start+length));
    }
    size += output.at(-1).length;
    check(size <= source.length + 5000000, 'Edit too large to apply safely.');
  }
  return output.join('');
}

// Keep extraction-dependent data in memory. Locally detached quotes remain
// readable for their owner. The cloud serializer below never reads their text.
export function pack(state, pages) {
  const patches = {};
  for (const [page,text] of Object.entries(state.edits)) patches[page] = delta(pages[page],text);
  const anchors = state.marks.map(({id,page,start,quote,color,memo}) => ({
    id,page,start,color,memo,length:quote.length, detached:start < 0 ? quote : undefined
  }));
  return {patches,anchors,pins:state.pins,sync:state.sync};
}

export function unpack(data, pages) {
  if (!data.patches) return data; // Earlier local records migrate at the next save.
  const edits = {};
  for (const [page,parts] of Object.entries(data.patches)) edits[page] = expand(pages[page],parts);
  const marks = data.anchors.map(({length,detached,...m}) => {
    check(Number.isSafeInteger(length) && length>=0);
    const quote = m.start < 0 ? detached : (edits[m.page] ?? pages[m.page]).slice(m.start,m.start+length);
    check(quote.length===length);
    return {...m,quote};
  });
  return {edits, marks, pins:data.pins, sync:data.sync};
}

// Validate before allowing any writes. A different extraction can turn valid
// offsets into silently wrong text even when every offset is still in bounds.
export function restoreReading(data, pages, layout) {
  if (data === null) return {edits:{}, marks:[], pins:[]};
  check(data && typeof data==='object');
  check(!data.layout || data.layout===layout);
  const state = unpack(data,pages);
  check(Array.isArray(state.pins) && state.pins.every(page=>pageOK(page,pages)));
  check(Array.isArray(state.marks) && state.edits && typeof state.edits==='object');
  for (const [key,value] of Object.entries(state.edits)) {
    check(String(Number(key))===key && pageOK(Number(key),pages) && typeof value==='string');
  }
  for (const m of state.marks) {
    check(pageOK(m.page,pages) && Number.isSafeInteger(m.start) && m.start>=-1 &&
      typeof m.memo==='string' && typeof m.quote==='string' && ['sun','leaf','rose','sky'].includes(m.color));
    if (m.start>=0) {
      const text = state.edits[m.page] ?? pages[m.page];
      check(m.quote.length>0 && text.slice(m.start,m.start+m.quote.length)===m.quote);
    }
  }
  if (state.sync) check(typeof state.sync.enabled==='boolean');
  return state;
}

export function restorePlace(place, pageCount) {
  if (!Number.isSafeInteger(place?.page) || place.page<0 || place.page>=pageCount ||
      !Number.isFinite(place.fraction) || place.fraction<0 || place.fraction>1) {
    return {page:0,fraction:0};
  }
  return {page:place.page,fraction:place.fraction};
}

const encoder = new TextEncoder();
export async function digest(text) {
  const bytes = await crypto.subtle.digest('SHA-256',encoder.encode(text));
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2,'0')).join('');
}

const idPattern = /^note:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const pageOK = (page,pages) => Number.isSafeInteger(page) && page>=0 && page<pages.length;
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);

function validate(key, value, pages) {
  check(value && typeof value === 'object');
  if (key.startsWith('edit:')) {
    const page = Number(key.slice(5));
    check(pageOK(page,pages) && key === 'edit:'+page);
    const text = expand(pages[page],value);
    check(same(delta(pages[page],text),value), 'Unrecognized page delta. Sync paused.');
    return;
  }
  check(pageOK(value.page,pages));
  if (key === 'place') {
    const {page,fraction} = value;
    check(Number.isFinite(fraction) && fraction>=0 && fraction<=1 && same(value,{page,fraction}));
    return;
  }
  const {page,start,length,hash,color,memo} = value;
  check(idPattern.test(key) && same(value,{page,start,length,hash,color,memo}));
  check(Number.isSafeInteger(start) && Number.isSafeInteger(length));
  check((start===-1 && length===0 && hash===null) ||
        (start>=0 && length>0 && typeof hash==='string' && /^[a-f0-9]{64}$/.test(hash)));
  check(['sun','leaf','rose','sky'].includes(color) && typeof memo==='string');
}

// Strict projection. Never spread a local record, PDF, file name, quote, or
// user-supplied object into a wire message.
export async function project(state, place, pages) {
  const records = {place:{page:place.page,fraction:place.fraction}};
  for (const [page,text] of Object.entries(state.edits)) {
    check(typeof text === 'string');
    records['edit:'+page] = delta(pages[page],text);
  }
  for (const {id,page,start,quote,color,memo} of state.marks) {
    check(typeof id === 'string' && typeof quote === 'string' && !records['note:'+id]);
    if (start >= 0) check((state.edits[page] ?? pages[page]).slice(start,start+quote.length) === quote);
    const length = start < 0 ? 0 : quote.length;
    const hash = start < 0 ? null : await digest(quote);
    records['note:'+id] = {page,start,length,hash,color,memo};
  }
  for (const [key,value] of Object.entries(records)) validate(key,value,pages);
  // Catch accidental whole-page pastes in notes or across different pages.
  // This is a backstop for verbatim copies, not a classifier for user prose.
  const literals = Object.entries(records).flatMap(([key,value]) =>
    key.startsWith('edit:') ? value.filter(v=>typeof v==='string') :
      key.startsWith('note:') ? [value.memo] : []);
  const authored = literals.join('\u0000');
  const exact = new Set(literals);
  for (const source of pages) {
    if (!source) continue;
    check(!exact.has(source) && !(source.length>=24 && authored.includes(source)),
      'An entry contains a complete PDF page. Remove the pasted page to resume sync.');
  }
  return records;
}

export async function hashes(records) {
  const entries = await Promise.all(Object.entries(records).map(async ([key,value]) =>
    [key, await digest(JSON.stringify(value))]));
  return Object.fromEntries(entries);
}

function pageText(records, pages, page) {
  const edit = records['edit:'+page];
  return edit ? expand(pages[page],edit) : pages[page];
}

// Rebuild quotes only from the local extraction, after applying the chosen edits.
async function quotes(records,pages) {
  const found = new Map(), cache = new Map();
  for (const [key, value] of Object.entries(records)) {
    if (!key.startsWith('note:') || value.start < 0) continue;
    const {page,start,length,hash} = value;
    if (!cache.has(page)) cache.set(page,pageText(records,pages,page));
    const quote = cache.get(page).slice(start,start+length);
    check(quote.length === length && await digest(quote) === hash,
      'Highlight anchor mismatch. Check that both devices use the same reader version.');
    found.set(key,quote);
  }
  return found;
}

// Local base stores only per-record digests. Absence after a known base is
// a deletion. With no history, union records and prefer cloud progress on a
// freshly opened copy. All other divergent changes require a per-key decision.
export async function merge({base, local, remote, pages, choices = {}, previous = []}) {
  check(remote && typeof remote === 'object' && !Array.isArray(remote));
  for (const [key,value] of Object.entries(remote)) validate(key,value,pages);
  const theirs = await quotes(remote,pages);
  const mine = await quotes(local,pages);
  const lh = await hashes(local), rh = await hashes(remote);
  const keys = new Set([...Object.keys(base || {}),...Object.keys(local),...Object.keys(remote)]);
  const next = {}, selected = new Map(), conflicts = [];
  for (const key of keys) {
    const was = base?.[key];
    const a = local[key], b = remote[key];
    let side = 'local';
    if (lh[key] === was || (!base && key==='place' && b && a.page===0 && a.fraction===0)) {
      side = 'cloud';
    } else if (rh[key] !== was && lh[key] !== rh[key]) {
      side = choices[key];
      if (!['local','cloud'].includes(side)) {
        conflicts.push({key,local:a,cloud:b});
        continue;
      }
    }
    const value = side==='local' ? a : b;
    if (value !== undefined) {
      next[key] = structuredClone(value);
      selected.set(key,side==='local' ? mine.get(key) : theirs.get(key));
    }
  }
  if (conflicts.length) return {conflicts};
  check(next.place);
  const edits = {}, marks = [];
  for (const key of Object.keys(next)) {
    if (key.startsWith('edit:')) {
      const page = Number(key.slice(5));
      edits[page] = pageText(next,pages,page);
    }
  }
  for (const [key,m] of Object.entries(next)) {
    if (!key.startsWith('note:')) continue;
    const id = key.slice(5);
    const text = edits[m.page] ?? pages[m.page];
    const quote = selected.get(key) || previous.find(x=>x.id===id && x.start<0)?.quote || '';
    if (m.start>=0 && text.slice(m.start,m.start+m.length)!==quote) {
      const first = text.indexOf(quote);
      if (first<0 || text.indexOf(quote,first+1)>=0) {
        // Preserve the memo and local quote instead of highlighting unrelated text.
        Object.assign(m,{start:-1,length:0,hash:null});
      } else m.start = first;
    }
    marks.push({id,page:m.page,start:m.start,color:m.color,memo:m.memo,quote});
  }
  const fingerprints = await hashes(next);
  const changed = [...keys].some(key=>fingerprints[key] !== rh[key]);
  return {next,changed,fingerprints,edits,marks,place:next.place};
}
