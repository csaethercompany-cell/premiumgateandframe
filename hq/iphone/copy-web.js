// Copies the phone app (hq/public) into www/ for the iPhone app. The service worker and the web-only
// files stay out: inside the app the files are already on the phone.
const fs = require('fs'), path = require('path');
const src = path.join(__dirname, '..', 'public'), out = path.join(__dirname, 'www');
const skip = new Set(['sw.js', '_headers', 'manifest.webmanifest', 'privacy.html']);
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out);
for (const f of fs.readdirSync(src)) if (!skip.has(f) && fs.statSync(path.join(src, f)).isFile()) fs.copyFileSync(path.join(src, f), path.join(out, f));
console.log('Copied', fs.readdirSync(out).length, 'files to www/');
