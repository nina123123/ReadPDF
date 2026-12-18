// Preserve the PDF's content order. Geometry is only a hint about whitespace.
export function reflow(items) {
  const lines = [];
  let line;
  let last;
  for (const item of items) {
    if (typeof item.str !== 'string') continue;
    const [, , , , x, y] = item.transform;
    const size = item.height || Math.hypot(...item.transform.slice(0, 2)) || 10;
    if (item.str.trim()) {
      if (!line || Math.abs(line.y - y) > size * 0.55) {
        line = {x, y, size, text: ''};
        lines.push(line);
      }
      if (line.text && last && x - last > size * 0.18) line.text += ' ';
      line.text += item.str;
      last = x + item.width;
    } else if (line && item.str) {
      line.text += ' ';
    }
    if (item.hasEOL) line = null;
  }

  let text = '';
  for (const [i, row] of lines.entries()) {
    const prev = lines[i - 1];
    const value = row.text.trim().replace(/\s+/gu, ' ');
    if (prev) {
      const gap = Math.abs(row.y - prev.y);
      const paragraph = gap > row.size * 1.65 || row.x - prev.x > row.size * 0.85 ||
        Math.abs(prev.size - row.size) > row.size * 0.15 || /^[•‣▪]/u.test(value);
      if (paragraph) text += '\n\n';
      else if (text.endsWith('\u00ad')) text = text.slice(0, -1);
      else if (!/[-\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]$/u.test(text)) text += ' ';
    }
    text += value;
  }
  return text.replaceAll('\0', '').trim();
}

// Offsets always refer to UTF-16 positions in the exact string shown in the DOM.
// Keep the quote and memo even when an edit removes the original passage.
export function relocate(marks, page, before, after) {
  let prefix = 0;
  while (prefix < Math.min(before.length, after.length) && before[prefix] === after[prefix]) prefix++;
  let suffix = 0;
  while (suffix < Math.min(before.length, after.length) - prefix &&
         before.at(-1 - suffix) === after.at(-1 - suffix)) suffix++;

  return marks.map(mark => {
    if (mark.page !== page) return mark;
    const {start, quote} = mark;
    if (!quote) return mark;
    let next = -1;
    if (start >= 0 && start + quote.length <= prefix) next = start;
    else if (start >= 0 && start >= before.length - suffix) next = start + after.length - before.length;
    else {
      const at = after.indexOf(quote);
      if (at >= 0 && after.indexOf(quote, at + 1) < 0) next = at;
    }
    return {...mark, start: next};
  });
}

// Keep a lazy cursor. Common words in a long book can have tens of
// thousands of hits, but the drawer only needs one batch at a time.
export function* matches(pages, query) {
  if (!query.trim()) return;
  const escaped = query.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  const pattern = new RegExp(escaped, 'giu');
  for (const [page, text] of pages.entries()) {
    for (const match of text.matchAll(pattern)) {
      yield {page, start: match.index, quote: match[0]};
    }
  }
}

export function search(pages, query, limit = 200) {
  const results = [];
  for (const match of matches(pages, query)) {
    if (results.length === limit) break;
    results.push(match);
  }
  return results;
}

// Use a size contrast and an isolated opening paragraph, not the filename
// or a language-specific list of chapter names. Leave text offsets unchanged.
export function openingHeading(items, text) {
  const end = text.indexOf('\n\n');
  if (end <= 0 || end > 100) return '';
  const sizes = items.filter(item=>item.str?.trim() && item.height>0).map(item=>item.height);
  if (sizes.length<2) return '';
  const first = sizes[0];
  const rest = sizes.slice(1).sort((a,b)=>a-b);
  return first >= 1.25 * rest[Math.floor(rest.length/2)] ? text.slice(0,end) : '';
}
