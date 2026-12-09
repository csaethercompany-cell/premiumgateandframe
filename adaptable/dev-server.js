'use strict';
/* Runs Adaptable in an ordinary browser for development and screenshots:
 *   node dev-server.js [port] [database file]
 * The screens are the same; printing opens the browser's print preview. Not for shop use. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { openDb } = require('./core/db');
const { createApi } = require('./core/api');

const port = +process.argv[2] || 5177;
const file = process.argv[3] || path.join(__dirname, 'dev-data', 'adaptable.sqlite');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };

openDb(file).then(db => {
  const api = createApi(db, { autoSync: true, onEvents: ev => ev.forEach(e => console.log('[sync] ' + e.title + ': ' + e.body)) });
  http.createServer((req, res) => {
    if (req.method === 'POST' && req.url.startsWith('/api/')) {
      let body = '';
      req.on('data', c => { body += c; if (body.length > 25e6) req.destroy(); });
      req.on('end', async () => {
        const out = await api.call(decodeURIComponent(req.url.slice(5)), body ? JSON.parse(body) : {});
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(out));
      });
      return;
    }
    const rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html';
    const p = path.normalize(path.join(__dirname, 'ui', rel));
    if (!p.startsWith(path.join(__dirname, 'ui')) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'application/octet-stream' });
    fs.createReadStream(p).pipe(res);
  }).listen(port, '127.0.0.1', () => console.log('Adaptable dev server on http://127.0.0.1:' + port + ' using ' + file));
});
