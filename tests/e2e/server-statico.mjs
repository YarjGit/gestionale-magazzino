// Server delle pagine del prototipo per le prove Playwright: http://localhost:8090 (porta che fa usare al prototipo il Supabase LOCALE,
// vedi prototipo/js/supabase-config.js). Non serve js/dati-articoli-reali.js (articoli veri del PC di lavoro): nelle prove solo dati finti.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const radice = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../prototipo');
const TIPI = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.json': 'application/json', '.ico': 'image/x-icon' };
http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'login.html';
  const file = path.resolve(radice, p);
  if (!file.startsWith(radice) || /dati-articoli-reali\.js$/.test(file) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TIPI[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}).listen(8090, 'localhost', () => console.log('Prototipo per le prove su http://localhost:8090'));
