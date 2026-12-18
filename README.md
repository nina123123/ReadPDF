# ReadPDF

Turn a PDF into a reading copy with adjustable type, searchable text and a notebook. Correct a paragraph, highlight a passage, bookmark a page and return to the same place later. The original PDF stays unchanged.

ReadPDF extracts text in the browser with [Mozilla PDF.js](https://github.com/mozilla/pdf.js). The default server runs on this computer and serves only app assets. No account is needed. [Encrypted sync](SYNC.md) is optional and **off by default**.

## Quick start

Use Node.js 22.13 or newer with npm and a recent browser with Web Crypto, JavaScript modules, workers and local storage. Clone the project, install the runtime dependency once and start the server.

```sh
git clone https://github.com/nina123123/ReadPDF.git
cd ReadPDF
npm install --omit=dev
npm start
```

Open [http://127.0.0.1:4783/](http://127.0.0.1:4783/) and choose a PDF. On desktop you can also drop a file onto the welcome screen. Leave the server running. Press Ctrl+C in the terminal to stop it.

- **Already have the dependencies?** Skip installation if Node can resolve `pdfjs-dist` 5.6.205. For a shared installation, set `NODE_PATH` to the directory containing the package before starting the server.
- **Port in use?** Set the `PORT` environment variable and use the address printed by the server. Your existing reading data is tied to the original browser profile, hostname and port.
- **Opening the HTML file directly?** Use the server URL instead. The module worker, runtime configuration and PDF.js resources need the server.
- **Reading on a phone?** The layout supports narrow screens and touch. A laptop’s loopback URL cannot be opened from a different device. A physical phone needs a local server on that device or a separately arranged trusted HTTPS origin serving the same paths and policies. This project includes no hosted site, LAN sharing or remote access.

**Upgrading from an earlier build?** Keep the same browser profile, hostname and port. ReadPDF keeps the existing browser storage keys and encrypted sync format, so no data migration is needed.

## Reading and editing

| Goal | Controls |
| --- | --- |
| Read a screen at a time | Scroll vertically. Swipe left to advance or right to go back across unmarked text. Page Down and Page Up do the same, overlapping a line on long pages and turning the page at an edge. |
| Jump to a PDF page | Use the bottom arrows, left/right arrow keys or slider. Tap the page number for a direct jump. Open the sidebar for page snippets and any supported internal outline destinations. |
| Find a passage | Use the magnifier or `/`. Select a result, then use the search strip arrows to move between hits. **Return** takes you back to your previous place. Close the strip to stay at the current hit. **Show more results** loads another batch of 50. |
| Compare and correct text | Choose **View original** at the page top or in **Aa**. Return to reading text, then use the pencil. **Use extracted text** restores the draft from the PDF. **Save changes** applies the draft to the reading copy. |
| Annotate | Select text with a mouse or touch and hold. Choose **Highlight** or **Add note**. Tap a highlight to change its color, update the note or delete it. Use **Notebook** to revisit saved passages and bookmarks. |
| Change typography | Open **Aa** for font, size, line spacing and paper, white or night themes. Desktop also has a focus mode. |
| Resume | Choose the same PDF again in the same browser. Its contents identify the reading copy, so a renamed file still works. A revised file with different bytes gets a separate record. |

### Where data goes

- The browser reads the file into memory. Local storage holds a SHA-256 file identifier, compact edit instructions, highlight anchors, detached quotations, notes, bookmarks and progress. A digest of the extracted layout helps detect incompatible changes. The app does not keep a library of source PDFs.
- **Local reading data is unencrypted.** Anyone with access to the browser profile or trusted origin may be able to read it. Private browsing, clearing site data and storage limits can cause loss. Use one editing tab per file.
- With sync off, the content security policy restricts connections to the same origin. The local server has no upload endpoint. Once dependencies are available, reading needs no internet connection. Keep the local server available for reloads, opening PDFs and loading support files.
- To erase a file’s local state, open it, then choose **Reader help → Clear this PDF’s saved data**. This does not erase any remote copy. Clearing the entire origin also removes preferences and trusted browser keys.

### If a save fails

**Storage unavailable or full** means the current tab may hold the only copy of recent changes. Keep it open. Free space without clearing ReadPDF data, then use **Retry save**. Copy important draft text somewhere safe before switching files or closing the browser.

**Read only** means ReadPDF could not safely apply your saved data or another tab changed it. Copy any unsaved work, close the stale tab and reopen the same PDF. If extraction failed or the layout changed, retry with the original reader version. Avoid clearing the record while trying to recover it. Earlier local saves without a layout digest gain one on their next save.

## Optional sync

[Setup, privacy and recovery instructions](SYNC.md) cover the private Firebase Spark configuration, rules template, encryption phrase, trusted-browser access and removal. The reader requires both server configuration and explicit consent for each PDF on each browser. There is no Firebase SDK dependency.

Both devices must have the same PDF. The reader encrypts notes, highlight anchors, edit deltas and progress before sending them. Filenames, PDF bytes, full extracted pages, highlight quotations and bookmarks stay local. Text you type or paste into a note or edit may be included. Review conflicts before choosing a version.

An opted-in browser checks on open, after changes, after reconnecting and when returning to the tab. It can keep working locally during outages. An idle device checks again on its next trigger or **Sync now**. The cloud adapter has been tested with mocks only. Live authentication, rules and quota behavior need separate verification.

## Limits

- **Scans and illustrations** appear in the original page preview. Image-only pages have no searchable text until you add it manually or supply a PDF with a text layer. There is no OCR.
- **Complex layouts** can produce out-of-order text, broken words or missing content. Columns, tables, equations, rotated text, headers, footnotes and unusual fonts are especially prone to errors. Opening headings are inferred from type size. Compare with the original for accuracy.
- **Reading copy** is plain text organized by physical PDF page. Search ignores case and tolerates whitespace within a page. Highlights and searches do not span page boundaries. Repeated or removed phrases can leave an unlinked note. Saved position is approximate when the layout changes. There is no PDF editing or export.
- **Large or protected PDFs** may be slow or fail. Opening hashes the entire file and extracts all pages before reading. Preview resolution is limited and very large embedded images can be skipped. Password prompts, forms, external links and PDF actions are unsupported.

## Development and tests

Pure Node tests require no npm packages. Browser tests require the development dependencies in [package.json](package.json) and an existing Google Chrome installation. The following commands are for a development checkout.

```sh
npm test
npm install
npm run test:browser
```

Run `npm run test:cloud` for the mocked sync browser test alone. The suites generate synthetic PDFs in memory, use disposable profiles and start temporary loopback servers. Cloud requests are intercepted with local fakes and outside network requests are blocked in that suite. No Firebase project, credentials or personal samples are needed. Use an existing empty directory outside the project for `CAPTURE_DIR` if you want local diagnostic screenshots.

The browser suite covers desktop and touch-emulated phone layouts, input gestures, search, annotations, edits, storage recovery and offline conflicts. Selection ranges are created programmatically. Real mobile keyboards, selection handles and Safari still require device testing.

See the [release checklist](RELEASE.md) before publishing. There is no project license yet. PDF.js and its supporting assets are separate dependencies with their own notices and licenses.
