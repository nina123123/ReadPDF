// Local, read-only asset server. Never expose a directory or accept uploads.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

let pdf;
try {
  pdf = path.dirname(require.resolve('pdfjs-dist/package.json'));
} catch {
  console.error('Missing pdfjs-dist. See the dependency instructions in README.md.');
  process.exit(1);
}

const assets = new Map();
for (const name of ['index.html', 'style.css', 'app.mjs', 'model.mjs', 'pdf.mjs', 'art.mjs',
  'changes.mjs', 'firebase.mjs', 'sync.mjs', 'cloud-ui.mjs']) {
  assets.set('/' + name, path.join(__dirname, 'public', name));
}
assets.set('/', assets.get('/index.html'));
for (const name of ['pdf.min.mjs', 'pdf.worker.min.mjs']) {
  assets.set('/lib/' + name, path.join(pdf, 'legacy/build', name));
}
for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  for (const name of fs.readdirSync(path.join(pdf, dir))) {
    if (/^[\w.-]+\.(bcmap|pfb|ttf|wasm|js|icc)$/.test(name)) {
      assets.set('/lib/' + dir + '/' + name, path.join(pdf, dir, name));
    }
  }
}
const types = {html:'text/html', css:'text/css', js:'text/javascript',
  mjs:'text/javascript', wasm:'application/wasm'};
const policy = [
  "default-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
  "script-src 'self' 'wasm-unsafe-eval'", "worker-src 'self'", "connect-src 'self'",
  "img-src data: blob:", "font-src 'self' blob: data:", "style-src 'self' 'unsafe-inline'"
].join('; ');

function createServer({project,webKey}={}) {
  const configured = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project || '') &&
    /^[a-zA-Z0-9_-]{10,128}$/.test(webKey || '');
  const config = configured ? {project,webKey} : null;
  const cloudPolicy = configured ? policy.replace("connect-src 'self'",
    "connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firestore.googleapis.com") : policy;
  return http.createServer((req, res) => {
    const runtime = req.url === '/cloud-config.mjs';
    const file = runtime ? 'cloud-config.mjs' : assets.get(req.url);
    const host = req.headers.host;
    const port = req.socket.localPort;
    if (!['127.0.0.1:' + port, 'localhost:' + port].includes(host) ||
        !['GET', 'HEAD'].includes(req.method) || !file) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, {
      'Content-Type': types[path.extname(file).slice(1)] || 'application/octet-stream',
      'Content-Security-Policy': file === assets.get('/') ? cloudPolicy : policy,
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store'
    });
    if (runtime) return res.end('export default ' + JSON.stringify(config) + ';');
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  });
}

module.exports = {createServer};
if (require.main === module) {
  // Never combine a partial configuration with a different legacy project.
  const prefix = 'READPDF_FIREBASE_PROJECT' in process.env || 'READPDF_FIREBASE_WEB_KEY' in process.env
    ? 'READPDF_FIREBASE_' : 'LEAF_FIREBASE_';
  const server = createServer({
    project:process.env[prefix+'PROJECT'], webKey:process.env[prefix+'WEB_KEY']
  });
  server.listen(Number(process.env.PORT || 4783), '127.0.0.1', () => {
    console.log('Open ReadPDF at http://127.0.0.1:' + server.address().port + '/ in your browser.');
  });
}
