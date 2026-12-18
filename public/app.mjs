import {attach,detach} from './cloud-ui.mjs';
import {digest,pack,restoreReading,restorePlace,SyncError} from './changes.mjs';
import {deviceLink} from './firebase.mjs';
import {icon, landscape} from './art.mjs';
import {openPDF, renderOriginal} from './pdf.mjs';
import {relocate, matches} from './model.mjs';

const $ = selector => document.querySelector(selector);
const all = selector => document.querySelectorAll(selector);
const narrow = matchMedia('(max-width:900px)');
const root = document.documentElement;
const drawer = $('#drawer');
const view = $('#scroll');
const prose = $('#prose');
const slider = $('#progress');
const colors = {sun:'Yellow', leaf:'Green', rose:'Pink', sky:'Blue'};
// Stable across product renames so existing reading data remains available.
const namespace = 'leaf-reader:v1:';
let book, state, preview, selection, editing, hit;
let current = 0;
let cloud, position;
let comparing = false;
let cursor, upcoming, returnPlace;
const results = [];
let resultIndex = -1;
let panel = 'toc';
let toastTimer;
let placeTimer;
let storageOk = true, readOnly = false, lastRecord;
let prefs = {size: narrow.matches ? 19 : 21, font:'serif', spacing:'1.7', theme:'paper'};

function make(tag, text, cls = '') {
  const el = document.createElement(tag);
  el.className = cls;
  el.textContent = text;
  return el;
}

function button(label, click, cls) {
  const el = make('button', label, cls);
  el.onclick = click;
  return el;
}

function notify(message) {
  clearTimeout(toastTimer);
  $('#toast').textContent = message;
  $('#toast').hidden = false;
  toastTimer = setTimeout(() => $('#toast').hidden = true, 2800);
}

function saveStatus(ok, reason = '') {
  storageOk = ok;
  $('#saveProblem').hidden = ok;
  $('#retrySave').hidden = readOnly;
  $('#saveMessage').textContent = reason || 'Changes may be lost. Check available storage and retry before closing.';
  $('#status').classList.toggle('failed',!ok);
  $('#status').replaceChildren(...(ok ? [icon('saved'),'Saved on this device'] :
    [readOnly ? 'Read only' : 'Storage unavailable or full']));
  for (const control of all('#editPage,#bookmark,#cloudButton,#highlight,#annotate,#save,#remove,#apply')) {
    control.disabled = readOnly;
  }
}

function protect(reason) {
  readOnly = true;
  cloud?.close();
  saveStatus(false,reason);
  $('#cloudBadge').textContent = 'Paused';
}

function write(key, value) {
  if (readOnly) return;
  try {
    // Another tab may have saved edits or disabled sync since this tab opened.
    if (key===book.id && localStorage.getItem(namespace+key)!==lastRecord) {
      protect('This PDF changed in another tab. Copy any unsaved work, then reopen the file.');
      return;
    }
    const encoded = JSON.stringify(value);
    localStorage.setItem(namespace + key, encoded);
    if (key===book.id) lastRecord = encoded;
  } catch {
    saveStatus(false);
  }
}

window.addEventListener('storage',event=>{
  if (book && !readOnly && (event.key===null ||
      (event.key===namespace+book.id && event.newValue!==lastRecord))) {
    protect('This PDF changed in another tab. Copy any unsaved work, then reopen the file.');
  }
});

$('#retrySave').onclick = () => {
  if (readOnly || !book) return;
  saveStatus(true);
  persist();
  write(book.id+':place', position);
  if (storageOk) {
    notify('Saved on this device');
    cloud?.changed();
  }
};

function pageFraction() {
  const distance = view.scrollHeight - view.clientHeight;
  if (distance <= 0) return position?.page === current ? position.fraction : 0;
  return Math.max(0, Math.min(1, view.scrollTop / distance));
}

function savePlace() {
  clearTimeout(placeTimer);
  placeTimer = null;
  // Comparing a diagram should not move the reading bookmark.
  if (!book || comparing) return;
  const fraction = pageFraction();
  if (position?.page===current && Math.abs(position.fraction-fraction)<0.001) return;
  position = {page:current,fraction};
  write(book.id + ':place', position);
  cloud?.changed();
}
view.addEventListener('scroll', () => {
  clearTimeout(placeTimer);
  placeTimer = setTimeout(savePlace, 160);
});
window.addEventListener('pagehide', savePlace);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) savePlace();
  else cloud?.visible();
});

function persist(value = state) {
  write(book.id,{...pack(value,book.pages),layout:book.layout});
}

function save() {
  persist();
  cloud?.changed();
  renderNotebook();
}

function textAt(page) {
  return state.edits[page] ?? book.pages[page];
}

function showPrefs() {
  root.dataset.theme = prefs.theme;
  root.style.setProperty('--size', prefs.size + 'px');
  root.style.setProperty('--leading', prefs.spacing);
  root.style.setProperty('--face', 'var(--' + prefs.font + ')');
  $('#size').textContent = prefs.size;
  $('#smaller').disabled = prefs.size <= 14;
  $('#bigger').disabled = prefs.size >= 34;
  $('#font').value = prefs.font;
  $('#spacing').value = prefs.spacing;
  for (const el of all('button[data-theme]')) {
    el.setAttribute('aria-pressed', el.dataset.theme === prefs.theme);
  }
}

function configure(changes) {
  const height = view.scrollHeight - view.clientHeight;
  const fraction = height ? view.scrollTop / height : 0;
  Object.assign(prefs, changes);
  showPrefs();
  try { localStorage.setItem(namespace+'appearance',JSON.stringify(prefs)); }
  catch { notify('Reading settings could not be saved'); }
  view.scrollTop = fraction * (view.scrollHeight - view.clientHeight);
}

function settings(visible) {
  $('#settings').hidden = !visible;
  $('#type').setAttribute('aria-expanded', visible);
}
$('#type').onclick = () => settings($('#settings').hidden);
$('#closeSettings').onclick = () => settings(false);
$('#smaller').onclick = () => configure({size: prefs.size - 1});
$('#bigger').onclick = () => configure({size: prefs.size + 1});
$('#font').onchange = e => configure({font: e.target.value});
$('#spacing').onchange = e => configure({spacing: e.target.value});
for (const el of all('button[data-theme]')) el.onclick = () => configure({theme: el.dataset.theme});
document.addEventListener('pointerdown', e => {
  if (!e.target.closest('#settings,#type')) settings(false);
});

// The mobile drawer blocks the reading pane until an entry is chosen.
function sidebar(visible) {
  drawer.hidden = !visible;
  $('#shade').hidden = !visible || !narrow.matches;
  $('main').inert = !$('#shade').hidden;
  document.body.classList.toggle('split', visible && !narrow.matches);
  $('#menu').setAttribute('aria-expanded', visible);
  if (visible && narrow.matches) $('#closeDrawer').focus();
}

function showPanel(name) {
  panel = name;
  for (const el of all('.panel')) el.hidden = el.id !== name;
  $('#contents').setAttribute('aria-pressed', name === 'toc');
  $('#notebook').setAttribute('aria-pressed', name === 'notes');
  sidebar(true);
  if (name === 'toc') updateLocation();
  if (name === 'find') {
    $('#query').focus();
    $('#query').select();
  }
}

function focusMode(on) {
  document.body.classList.toggle('focus', on);
  $('#focus').replaceChildren(icon(on ? 'shrink' : 'expand'));
  $('#focus').setAttribute('aria-pressed', on);
  sidebar(!on && !narrow.matches);
}

$('#menu').onclick = () => drawer.hidden ? showPanel(panel) : sidebar(false);
$('#shade').onclick = $('#closeDrawer').onclick = () => sidebar(false);
$('#contents').onclick = $('#where').onclick = $('#exitFind').onclick = () => showPanel('toc');
$('#notebook').onclick = () => showPanel('notes');
$('#search').onclick = () => showPanel('find');
$('#focus').onclick = () => focusMode(!document.body.classList.contains('focus'));
narrow.onchange = () => { if (book) focusMode(false); };

function renderContents() {
  const entries = document.createDocumentFragment();
  if (book.links.length) {
    entries.append(make('div', 'Outline', 'group'));
    for (const {title, page} of book.links) {
      const item = button('', () => go(page), 'entry outline');
      item.append(make('span', title), make('small', page + 1));
      entries.append(item);
    }
  }
  entries.append(make('div', 'Pages', 'group'));
  book.pages.forEach((_, page) => {
    const item = button('', () => go(page), 'entry');
    item.id = 'page-' + page;
    const snippet = textAt(page).trim().slice(0, 84) || 'No text';
    item.append(make('span', page + 1, 'index'), make('span', snippet));
    if (page in state.edits) item.append(make('small', 'Edited'));
    entries.append(item);
  });
  $('#toc').replaceChildren(entries);
}

function updateLocation() {
  const total = book.pages.length;
  const pct = total === 1 ? 100 : Math.round(current * 100 / (total - 1));
  const heading = book.sections.findLast(section => section.page <= current);
  $('#where').textContent = heading?.title || book.name;
  $('#where').title = 'Show in contents · ' + book.name;
  $('#where').setAttribute('aria-label', 'Show in contents · ' + $('#where').textContent);
  $('#location').textContent = (current + 1) + ' / ' + total;
  $('#percent').textContent = pct + '%';
  slider.value = current + 1;
  slider.style.setProperty('--value', pct + '%');
  $('#prev').disabled = $('#back').disabled = !current;
  $('#next').disabled = $('#forward').disabled = current === total - 1;
  $('#forward').hidden = current === total - 1;
  $('#back').hidden = current === 0;
  $('#endLabel').hidden = current !== total - 1;
  $('#bookmark').setAttribute('aria-pressed', state.pins.includes(current));
  $('#toc [aria-current]')?.removeAttribute('aria-current');
  const active = $('#page-' + current);
  active.setAttribute('aria-current', 'page');
  if (!drawer.hidden && panel === 'toc') {
    if (current === 0) $('#toc').scrollTop = 0;
    else active.scrollIntoView({block:'nearest'});
  }
}

function renderNotebook() {
  const box = $('#notes');
  box.replaceChildren();
  if (!state.pins.length && !state.marks.length) {
    box.append(make('p', 'Bookmark a page or select a passage to highlight it and add a note.', 'hint'));
  }
  if (state.pins.length) box.append(make('div', 'Bookmarks', 'group'));
  for (const page of [...state.pins].sort((a,b) => a-b)) {
    const pin = button('', () => go(page), 'item');
    const label = make('small', 'Page ' + (page + 1));
    label.prepend(icon('bookmark'));
    pin.append(label, make('span', textAt(page).slice(0, 80)));
    box.append(pin);
  }
  if (state.marks.length) box.append(make('div', 'Highlights & notes', 'group'));
  for (const mark of [...state.marks].sort((a,b) => a.page-b.page || a.start-b.start)) {
    const item = button('', () => {
      go(mark.page, mark.start < 0 ? null : mark);
      if (mark.start < 0) editMark(mark);
    }, 'item');
    const dot = make('i', '', 'dot');
    dot.style.setProperty('--tint', 'var(--' + mark.color + ')');
    const label = make('small', 'Page ' + (mark.page + 1) + (mark.start < 0 ? ' · Unlinked' : ''));
    label.prepend(dot);
    item.append(label, make('span', mark.quote || 'Unlinked highlight'));
    if (mark.memo) item.append(make('strong', mark.memo));
    box.append(item);
  }
}

function readingPlace() {
  return comparing ? position : {page:current, fraction:pageFraction()};
}

function endResults() {
  returnPlace = null;
  resultIndex = -1;
  $('#resultTools').hidden = true;
  $('#matches [aria-current]')?.removeAttribute('aria-current');
}

function renderSearch() {
  if (resultIndex >= 0) {
    endResults();
    hit = null;
    renderText();
  }
  const query = $('#query').value;
  cursor = matches(book.pages.map((_, i) => textAt(i)), query);
  upcoming = cursor.next();
  results.length = 0;
  $('#matches').replaceChildren();
  moreResults();
  $('#find').scrollTop = 0;
}

function moreResults() {
  const fragment = document.createDocumentFragment();
  for (let n = 0; n < 50 && !upcoming.done; n++) {
    const result = upcoming.value;
    const index = results.push(result) - 1;
    const {page, start, quote} = result;
    const text = textAt(page);
    const end = start + quote.length;
    const item = button('', () => visitResult(index), 'item');
    const excerpt = make('span', '');
    excerpt.append(text.slice(Math.max(0, start-36), start), make('b', quote), text.slice(end, end+50));
    item.append(make('small', 'Page ' + (page+1)), excerpt);
    fragment.append(item);
    upcoming = cursor.next();
  }
  $('#matches').append(fragment);
  $('#moreResults').hidden = upcoming.done;
  $('#count').textContent = !$('#query').value.trim() ? 'Search across all pages, including edits.' :
    !results.length ? 'No matches. Try a shorter phrase.' :
    results.length + (upcoming.done ? '' : '+') + (results.length === 1 ? ' match' : ' matches');
  if (resultIndex >= 0) matchControls();
}

function matchControls() {
  $('#resultTools').hidden = false;
  $('#matchNumber').textContent = (resultIndex+1) + ' of ' + results.length + (upcoming.done ? '' : '+');
  $('#prevMatch').disabled = resultIndex === 0;
  $('#nextMatch').disabled = upcoming.done && resultIndex === results.length-1;
}

function visitResult(index) {
  if (index === results.length && !upcoming.done) moreResults();
  const found = results[index];
  if (!found) return;
  returnPlace ??= readingPlace();
  resultIndex = index;
  matchControls();
  $('#matches [aria-current]')?.removeAttribute('aria-current');
  const entry = $('#matches').children[index];
  entry.setAttribute('aria-current','true');
  go(found.page,found);
  if (!drawer.hidden) entry.scrollIntoView({block:'nearest'});
}

$('#query').oninput = renderSearch;
$('#query').onkeydown = event => {
  if (event.key==='Enter' && !event.isComposing) visitResult(resultIndex+1);
};
$('#moreResults').onclick = moreResults;
$('#nextMatch').onclick = () => visitResult(resultIndex+1);
$('#prevMatch').onclick = () => visitResult(resultIndex-1);
$('#returnPlace').onclick = () => go(returnPlace.page, null, returnPlace.fraction);
$('#endMatches').onclick = () => {
  const fraction = pageFraction();
  endResults();
  hit = null;
  renderText();
  view.scrollTop = fraction * Math.max(0,view.scrollHeight-view.clientHeight);
  view.focus({preventScroll:true});
};

function renderText() {
  // Split at every boundary so overlapping notes and the search result can coexist.
  const text = textAt(current);
  const marks = state.marks.filter(m => m.page === current && m.start >= 0);
  const boundaries = new Set([0, text.length]);
  for (const m of hit ? [...marks, hit] : marks) {
    boundaries.add(m.start);
    boundaries.add(m.start + m.quote.length);
  }
  const covers = (m, offset) => m && offset >= m.start && offset < m.start + m.quote.length;
  const title = book.headings[current];
  const heading = title && text.startsWith(title+'\n\n') ? make('span','','chapterTitle') : null;
  prose.replaceChildren();
  if (heading) {
    boundaries.add(title.length);
    heading.setAttribute('role','heading');
    heading.setAttribute('aria-level','2');
    prose.append(heading);
  }
  const cuts = [...boundaries].sort((a,b) => a-b);
  for (let i = 1; i < cuts.length; i++) {
    const start = cuts[i-1];
    const value = text.slice(start, cuts[i]);
    const parent = heading && start<title.length ? heading : prose;
    const mark = marks.includes(hit) && covers(hit, start) ? hit :
      marks.findLast(m => covers(m, start));
    const found = covers(hit, start);
    if (!mark && !found) {
      parent.append(value);
      continue;
    }
    const el = make(mark ? 'mark' : 'span', value);
    if (found) el.classList.add('hit');
    if (mark) {
      el.style.setProperty('--tint', 'var(--' + mark.color + ')');
      el.classList.toggle('written', !!mark.memo);
      el.tabIndex = 0;
      el.onclick = () => { if (getSelection().isCollapsed) editMark(mark); };
      el.onkeydown = e => { if (e.key === 'Enter') editMark(mark); };
    }
    parent.append(el);
  }
}

function go(page, target = null, fraction = 0, original) {
  if (page < 0 || page >= book.pages.length) return;
  if (!target || results[resultIndex] !== target) endResults();
  original ??= !textAt(page).trim();
  comparing = original && !!textAt(page).trim();
  clearSelection();
  preview?.abort();
  settings(false);
  if (narrow.matches) sidebar(false);
  current = page;
  hit = target;
  updateLocation();
  $('#kicker').textContent = 'Page ' + (page+1) + (page in state.edits ? ' · Edited' : '');
  $('#original').textContent = original ? 'Reading text' : 'View original';
  $('#compare').textContent = original ? 'Return to reading text' : 'View original page';
  $('#preview').hidden = !original;
  $('#preview').replaceChildren();
  $('#toast').hidden = true;
  prose.hidden = original;
  renderText();
  const empty = page in state.edits ? 'This reading page is empty.' : book.failed.has(page) ? 'Could not extract this page.' :
    'No readable text here. This may be a scan or a blank page.';
  $('#notice').textContent = !textAt(page).trim() ? empty + ' Use the pencil to add text manually. No OCR is included.' :
    original ? 'Original PDF · Switch to reading text to highlight or add notes.' : '';
  const restore = () => {
    view.scrollTop = fraction * Math.max(0, view.scrollHeight - view.clientHeight);
    prose.querySelector('.hit')?.scrollIntoView({block:'center'});
    savePlace();
  };
  if (original) {
    preview = new AbortController();
    const {signal} = preview;
    $('#preview').textContent = 'Rendering page…';
    renderOriginal(book.pdf, page, $('#preview'), signal).then(() => {
      if (!signal.aborted) restore();
    }).catch(() => {
      if (!signal.aborted) $('#preview').textContent = 'This page could not be displayed. Try a desktop PDF viewer.';
    });
  }
  restore();
}

$('#compare').onclick = $('#original').onclick = () => {
  if (!comparing) savePlace();
  go(current, null, comparing ? position.fraction : 0, $('#preview').hidden);
};

// Screen turns overlap by one line. PDF arrows and the slider always skip to
// a page boundary. A sideways gesture must not hijack selection or zoom.
function turnScreen(direction) {
  const remaining = direction > 0 ? view.scrollHeight-view.clientHeight-view.scrollTop : view.scrollTop;
  if (remaining > 2) {
    const overlap = Math.ceil(prefs.size * Number(prefs.spacing));
    view.scrollTop += direction * Math.max(1, view.clientHeight - overlap);
  } else {
    go(current + direction, null, direction < 0 ? 1 : 0);
  }
}

let swipe;
view.addEventListener('touchstart', event => {
  swipe = !event.target.closest('button,input,mark') && event.touches.length === 1 &&
    getSelection().isCollapsed && (window.visualViewport?.scale ?? 1) === 1 ?
      event.touches[0] : null;
}, {passive:true});
view.addEventListener('touchcancel', () => { swipe = null; });
view.addEventListener('touchend', event => {
  const start = swipe;
  swipe = null;
  if (!start || event.touches.length || !getSelection().isCollapsed) return;
  const dx = event.changedTouches[0].clientX-start.clientX;
  const dy = event.changedTouches[0].clientY-start.clientY;
  if (Math.abs(dx) >= 60 && Math.abs(dx)>2.5*Math.abs(dy)) turnScreen(dx<0 ? 1 : -1);
}, {passive:true});
$('#prev').onclick = $('#back').onclick = () => go(current-1);
$('#next').onclick = $('#forward').onclick = () => go(current+1);
slider.oninput = () => go(Number(slider.value)-1);
$('#location').onclick = () => {
  $('#number').value = current + 1;
  $('#jump').showModal();
  $('#number').select();
};
$('#pageForm').onsubmit = e => {
  e.preventDefault();
  $('#jump').close();
  go(Number($('#number').value)-1);
};
$('#bookmark').onclick = () => {
  const pinned = state.pins.includes(current);
  if (pinned) state.pins = state.pins.filter(page => page !== current);
  else state.pins.push(current);
  save();
  updateLocation();
  if (storageOk) notify(pinned ? 'Bookmark removed' : 'Page bookmarked');
};

function clearSelection() {
  getSelection().removeAllRanges();
  selection = null;
  $('#selection').hidden = true;
}

document.addEventListener('selectionchange', () => {
  const sel = getSelection();
  if (!sel.rangeCount || sel.isCollapsed || !prose.contains(sel.anchorNode) ||
      !prose.contains(sel.focusNode) || prose.hidden) {
    $('#selection').hidden = true;
    return;
  }
  const range = sel.getRangeAt(0);
  const prefix = document.createRange();
  prefix.selectNodeContents(prose);
  prefix.setEnd(range.startContainer, range.startOffset);
  const value = range.toString();
  const quote = value.trim();
  const start = prefix.toString().length + value.length - value.trimStart().length;
  selection = {id: crypto.randomUUID(), page: current, start, quote, memo: '', color: 'sun'};
  $('#selection').hidden = !quote;
});
$('#selection').onpointerdown = e => e.preventDefault();
$('#cancel').onclick = clearSelection;
$('#highlight').onclick = () => {
  if (!selection) return;
  state.marks.push(selection);
  clearSelection();
  hit = null;
  save();
  renderText();
};
$('#annotate').onclick = () => { if (selection) editMark(selection); };

function editMark(mark) {
  clearSelection();
  editing = mark;
  $('#remove').hidden = !state.marks.includes(mark);
  $('#editTitle').textContent = $('#remove').hidden ? 'Add note' : 'Edit highlight';
  $('#editor blockquote').textContent = mark.quote;
  $('#memo').value = mark.memo;
  $('#colors').replaceChildren();
  for (const [color, name] of Object.entries(colors)) {
    const choice = button('', () => {
      for (const el of all('#colors button')) el.setAttribute('aria-pressed', el === choice);
    });
    choice.dataset.color = color;
    choice.style.setProperty('--tint', 'var(--' + color + ')');
    choice.setAttribute('aria-label', name);
    choice.setAttribute('aria-pressed', color === mark.color);
    $('#colors').append(choice);
  }
  $('#editor').showModal();
  if ($('#remove').hidden) $('#memo').focus();
}

function finishMark(remove) {
  if (remove) state.marks = state.marks.filter(m => m !== editing);
  else {
    editing.memo = $('#memo').value.trim();
    editing.color = $('#colors [aria-pressed=true]').dataset.color;
    if (!state.marks.includes(editing)) state.marks.push(editing);
  }
  hit = null;
  $('#editor').close();
  save();
  renderText();
}
$('#save').onclick = () => finishMark(false);
$('#remove').onclick = () => finishMark(true);

$('#editPage').onclick = () => {
  clearSelection();
  $('#changeTitle').textContent = 'Edit page ' + (current + 1);
  $('#draft').value = textAt(current);
  $('#change').showModal();
  const draft = $('#draft');
  draft.scrollTop = readingPlace().fraction * Math.max(0,draft.scrollHeight-draft.clientHeight);
};
$('#reset').onclick = () => { $('#draft').value = book.pages[current]; };
$('#apply').onclick = () => {
  const {fraction} = readingPlace();
  const text = $('#draft').value;
  state.marks = relocate(state.marks, current, textAt(current), text);
  if (text === book.pages[current]) delete state.edits[current];
  else state.edits[current] = text;
  $('#change').close();
  save();
  renderContents();
  renderSearch();
  go(current,null,fraction);
};

function closeBook() {
  endResults();
  results.length = 0;
  cursor = upcoming = swipe = null;
  comparing = false;
  detach();
  cloud = position = lastRecord = null;
  clearTimeout(placeTimer);
  preview?.abort();
  book.destroy();
  book = state = hit = editing = null;
  clearSelection();
  focusMode(false);
  sidebar(false);
  settings(false);
  $('main').hidden = true;
  $('#home').hidden = false;
  for (const el of all('#prose,#preview,#toc,#notes,#matches,#title,#where,blockquote')) el.replaceChildren();
  for (const el of all('#memo,#draft,#query')) el.value = '';
  $('#error').textContent = '';
  $('#toast').hidden = true;
  $('#choose').focus();
}

$('#open').onclick = () => {
  savePlace();
  if (!storageOk && !readOnly && !confirm('Unsaved changes may be lost. Close this PDF anyway?')) return;
  closeBook();
};
$('#help').onclick = () => $('#guide').showModal();
$('#forget').onclick = () => $('#confirmClear').showModal();
$('#clear').onclick = async () => {
  $('#confirmClear').close();
  $('#guide').close();
  try {
    const fileId = book.id;
    if (state.sync?.enabled && cloud) await cloud.disconnect();
    else if (state.sync || readOnly) await deviceLink(fileId,null);
    if (fileId!==book?.id) return;
    localStorage.removeItem(namespace + book.id);
    localStorage.removeItem(namespace + book.id + ':place');
    closeBook();
    notify('Saved data cleared for this PDF');
  } catch {
    saveStatus(false,'Could not clear local data. Check your browser settings.');
  }
};

async function openFile(file) {
  if (!file || book || $('#busy').open) return;
  $('#error').textContent = '';
  const controller = new AbortController();
  const cancel = () => {
    controller.abort();
    $('#stop').disabled = true;
    $('#loading').textContent = 'Cancelling…';
  };
  $('#stop').disabled = false;
  $('#busy').oncancel = event => { event.preventDefault(); cancel(); };
  $('#stop').onclick = cancel;
  $('#loading').textContent = 'Reading on this device…';
  $('progress').removeAttribute('value');
  $('#busy').showModal();
  try {
    const result = await openPDF(file, controller.signal, (number, total) => {
      $('progress').max = total;
      $('progress').value = number;
      $('#loading').textContent = 'Reading page ' + number + ' of ' + total;
    });
    if (controller.signal.aborted) {
      result.destroy();
      return;
    }
    book = {...result, sections:[...result.links].sort((a,b)=>a.page-b.page), name: file.name.replace(/\.pdf$/i, '') || 'Untitled PDF'};
    readOnly = false;
    saveStatus(true);
    book.layout = await digest(JSON.stringify(book.pages));
    if (controller.signal.aborted) { closeBook(); return; }
    let place = {page:0,fraction:0};
    try {
      lastRecord = localStorage.getItem(namespace+book.id);
      if (lastRecord!==null && book.failed.size) throw new Error('Incomplete extraction');
      state = restoreReading(lastRecord===null ? null : JSON.parse(lastRecord),book.pages,book.layout);
      // A malformed position should not block otherwise intact notes.
      const rawPlace = localStorage.getItem(namespace+book.id+':place');
      try { place = restorePlace(JSON.parse(rawPlace),book.pages.length); }
      catch { /* Start at page one. */ }
    } catch {
      state = {edits:{},marks:[],pins:[]};
      protect('Read only. Saved data could not be loaded safely. Nothing was overwritten. Check storage or retry the same reader version.');
    }
    const total = book.pages.length;
    $('#title').textContent = book.name;
    $('#info').textContent = total + (total === 1 ? ' page' : ' pages');
    const missing = book.pages.filter(text => !text.trim()).length;
    if (missing) $('#info').textContent += ' · ' + missing + ' without extracted text';
    slider.max = $('#number').max = total;
    slider.disabled = total === 1;
    $('#total').textContent = 'of ' + total;
    $('#home').hidden = true;
    $('main').hidden = false;
    panel = 'toc';
    for (const el of all('.panel')) el.hidden = el.id !== panel;
    $('#contents').setAttribute('aria-pressed', true);
    $('#notebook').setAttribute('aria-pressed', false);
    sidebar(!narrow.matches);
    renderContents();
    renderNotebook();
    renderSearch();
    position = place;
    go(Math.min(place.page, total - 1), null, place.fraction);
    if (readOnly) return;
    cloud = attach({
      id:book.id, pages:book.pages, layout:book.layout,
      local:()=>({state,place:position,saved:storageOk,incomplete:book.failed.size>0}),
      busy:()=>!!placeTimer || !!$('dialog[open]:not(#cloud)') || !$('#selection').hidden,
      metadata(sync) {
        state.sync = sync;
        persist();
        if (!storageOk) throw new SyncError('Browser storage unavailable. Sync paused.');
      },
      apply(result,sync) {
        const contentChanged = JSON.stringify([state.edits,state.marks]) !==
          JSON.stringify([result.edits,result.marks]);
        const proposed = {edits:result.edits,marks:result.marks,pins:state.pins,sync};
        persist(proposed);
        if (!storageOk) throw new SyncError('Local storage is full. Free space before retrying.');
        state = proposed;
        const moved = position.page!==result.place.page ||
          Math.abs(position.fraction-result.place.fraction)>=0.001;
        if (contentChanged || moved) {
          position = result.place;
          write(book.id+':place',position);
          renderContents();
          renderNotebook();
          renderSearch();
          go(position.page,null,position.fraction);
        }
        if (!storageOk) throw new SyncError('Could not save locally. Check storage before closing.');
      }
    });
  } catch (error) {
    if (book) closeBook();
    if (!controller.signal.aborted) {
      $('#error').textContent = error.name === 'PasswordException' ?
        'This PDF requires a password. Choose an unlocked copy.' :
        'Could not open this file. Choose a valid, unlocked PDF and check that the local server is running.';
    }
  } finally {
    $('#busy').close();
  }
}

$('#choose').onclick = () => $('#file').click();
$('#file').onchange = e => {
  const file = e.target.files[0];
  e.target.value = '';
  openFile(file);
};
window.addEventListener('dragover', e => {
  e.preventDefault();
  if (!book) $('#home').classList.add('drag');
});
window.addEventListener('dragleave', () => $('#home').classList.remove('drag'));
window.addEventListener('drop', e => {
  e.preventDefault();
  $('#home').classList.remove('drag');
  if (!book) openFile(e.dataTransfer.files[0]);
});

for (const el of all('[data-icon]')) {
  el.prepend(icon(el.dataset.icon));
  if (el.ariaLabel) el.title = el.ariaLabel;
}
for (const el of all('[data-dismiss]')) el.onclick = () => el.closest('dialog').close();

document.addEventListener('keydown', e => {
  if (!book || $('dialog[open]') || e.ctrlKey || e.altKey || e.metaKey) return;
  if (e.key === 'Escape') {
    if (!$('#settings').hidden) settings(false);
    else if (!$('#selection').hidden) clearSelection();
    else if (narrow.matches && !drawer.hidden) sidebar(false);
    else if (resultIndex>=0) $('#endMatches').click();
    else if (panel === 'find') showPanel('toc');
    else focusMode(false);
    return;
  }
  if (e.target.matches('input,select,textarea')) return;
  if (e.key === '/') {
    e.preventDefault();
    if (document.body.classList.contains('focus')) focusMode(false);
    showPanel('find');
  }
  if ((e.key==='PageUp' || e.key==='PageDown') && !drawer.contains(e.target) && !e.target.closest('#settings')) {
    e.preventDefault();
    turnScreen(e.key==='PageDown' ? 1 : -1);
  }
  if (e.key === 'ArrowLeft') $('#prev').click();
  if (e.key === 'ArrowRight') $('#next').click();
});

window.addEventListener('beforeunload', event => {
  if (book && ((!storageOk && !readOnly) || hasDraft())) {
    event.preventDefault();
    event.returnValue = true;
  }
});

function hasDraft() {
  if ($('#change').open) return $('#draft').value!==textAt(current);
  if ($('#editor').open) return $('#memo').value!==editing.memo ||
    $('#colors [aria-pressed=true]')?.dataset.color!==editing.color;
  return false;
}

for (const modal of all('#editor,#change')) {
  modal.addEventListener('cancel', event=>{
    if (hasDraft() && !confirm('Discard unsaved changes?')) event.preventDefault();
  });
  modal.querySelector('[data-dismiss]').onclick = ()=>{
    if (!hasDraft() || confirm('Discard unsaved changes?')) modal.close();
  };
}

landscape($('#peaks'));
try {
  const saved = JSON.parse(localStorage.getItem(namespace+'appearance'));
  if (saved && ['paper','night','white'].includes(saved.theme) && ['serif','sans'].includes(saved.font) &&
      ['1.45','1.7','1.95'].includes(saved.spacing) && Number.isInteger(saved.size) &&
      saved.size>=14 && saved.size<=34) prefs = saved;
} catch { /* The document-specific storage check runs when opening a PDF. */ }
showPrefs();
$('#error').textContent = '';
$('#choose').disabled = false;
