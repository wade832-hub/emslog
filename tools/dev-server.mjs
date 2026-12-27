// 本機開發伺服器：提供靜態檔案，並在 /mock-gas 模擬 Apps Script 後端（資料存在記憶體）。
// 用法：node tools/dev-server.mjs [port]     設定頁網址填 http://localhost:PORT/mock-gas，密鑰填 dev-secret
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.argv[2]) || 8787;
const SECRET = 'dev-secret';
const TYPES = ['shifts', 'runs', 'ceCycles', 'ceCourses'];
const db = Object.fromEntries(TYPES.map((t) => [t, new Map()]));
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png' };

function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': `${type}; charset=utf-8`, 'Access-Control-Allow-Origin': '*' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

http
  .createServer((req, res) => {
    const url = new URL(req.url, `http://localhost:${port}`);
    if (url.pathname === '/mock-gas' && req.method === 'POST') {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        let body;
        try { body = JSON.parse(raw); } catch { return send(res, 200, { ok: false, error: 'bad_json' }); }
        if (body.secret !== SECRET) return send(res, 200, { ok: false, error: 'unauthorized' });
        if (body.action === 'ping') return send(res, 200, { ok: true, data: { schema: Number(process.env.MOCK_SCHEMA || 2) } });
        for (const { type, record } of body.records || []) {
          if (!db[type] || !record?.id) continue;
          const cur = db[type].get(record.id);
          if (!cur || Date.parse(record.updatedAt) >= Date.parse(cur.updatedAt)) db[type].set(record.id, record);
        }
        send(res, 200, { ok: true, data: { schema: Number(process.env.MOCK_SCHEMA || 2), ...Object.fromEntries(TYPES.map((t) => [t, [...db[t].values()]])) } });
      });
      return;
    }
    let file = path.join(root, decodeURIComponent(url.pathname));
    if (!file.startsWith(root)) return send(res, 403, 'forbidden', 'text/plain');
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file)) return send(res, 404, 'not found', 'text/plain');
    send(res, 200, fs.readFileSync(file), MIME[path.extname(file)] || 'application/octet-stream');
  })
  .listen(port, () => console.log(`dev server http://localhost:${port}/  (mock GAS: /mock-gas, secret: ${SECRET})`));
