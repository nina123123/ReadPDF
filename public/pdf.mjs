import {reflow,openingHeading} from './model.mjs';

let library;
async function getLibrary() {
  if (!library) {
    library = await import('/lib/pdf.min.mjs');
    library.GlobalWorkerOptions.workerSrc = '/lib/pdf.worker.min.mjs';
  }
  return library;
}

async function readOutline(pdf, signal) {
  const links = [];
  const pending = (await pdf.getOutline() || []).reverse();
  while (pending.length && links.length < 2000) {
    signal.throwIfAborted();
    const entry = pending.pop();
    if (entry.items?.length) pending.push(...entry.items.reverse());
    if (!entry.title || !entry.dest) continue;
    try {
      const dest = typeof entry.dest === 'string' ? await pdf.getDestination(entry.dest) : entry.dest;
      if (!dest) continue;
      const page = Number.isInteger(dest[0]) ? dest[0] : await pdf.getPageIndex(dest[0]);
      if (page >= 0 && page < pdf.numPages) links.push({page, title: entry.title});
    } catch { /* A broken destination should not hide the remaining entries. */ }
  }
  return links;
}

export async function openPDF(file, signal, report) {
  const lib = await getLibrary();
  const data = new Uint8Array(await file.arrayBuffer());
  const digest = await crypto.subtle.digest('SHA-256', data);
  const id = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
  signal.throwIfAborted();

  const asset = dir => new URL('/lib/' + dir + '/', location.origin).href;
  const task = lib.getDocument({
    data, isEvalSupported: false, enableXfa: false,
    cMapUrl: asset('cmaps'), cMapPacked: true,
    standardFontDataUrl: asset('standard_fonts'),
    wasmUrl: asset('wasm'), iccUrl: asset('iccs'),
    maxImageSize: 20000000
  });
  const destroy = () => task.destroy().catch(() => {});
  signal.addEventListener('abort', destroy, {once: true});
  try {
    const pdf = await task.promise;
    const pages = [], headings = [];
    const failed = new Set();
    for (let number = 1; number <= pdf.numPages; number++) {
      signal.throwIfAborted();
      report(number, pdf.numPages);
      let page;
      try {
        page = await pdf.getPage(number);
        const content = await page.getTextContent();
        const text = reflow(content.items);
        headings[number-1] = openingHeading(content.items,text);
        pages.push(text);
      } catch {
        failed.add(number - 1);
        pages.push('');
      } finally {
        page?.cleanup();
      }
    }
    const links = await readOutline(pdf, signal).catch(() => []);
    signal.throwIfAborted();
    return {pdf, id, pages, headings, links, failed, destroy};
  } catch (error) {
    await destroy();
    throw error;
  } finally {
    signal.removeEventListener('abort', destroy);
  }
}

// Rasterize only the current page. No PDF actions, links or forms are executed.
export async function renderOriginal(pdf, index, box, signal) {
  const page = await pdf.getPage(index + 1);
  signal.throwIfAborted();
  const {width, height} = page.getViewport({scale: 1});
  const scale = Math.min(1700 / width, 2600 / height, Math.sqrt(3500000 / (width * height)));
  const viewport = page.getViewport({scale});
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  canvas.setAttribute('aria-label', 'Original PDF page ' + (index + 1));
  canvas.setAttribute('role', 'img');
  const task = page.render({canvasContext: canvas.getContext('2d'), viewport});
  signal.addEventListener('abort', () => task.cancel(), {once: true});
  try {
    await task.promise;
    signal.throwIfAborted();
    box.replaceChildren(canvas);
  } finally {
    page.cleanup();
  }
}
