// Máy chủ HTTP nhỏ: phục vụ trang web (public/) và các đường /api/* có mật khẩu.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { timingSafeEqual } from 'node:crypto';

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webp': 'image/webp' };
const MAX_BODY = 12 * 1024 * 1024;
const fails = new Map(); // ip -> {n, until}

const clientIp = req => {
  const r = req.socket.remoteAddress || '';
  const loop = /^(::1|127\.|::ffff:127\.)/.test(r); // chỉ tin X-Forwarded-For khi đi qua Caddy ở cùng máy
  return loop && req.headers['x-forwarded-for'] ? String(req.headers['x-forwarded-for']).split(',')[0].trim() : r;
};
const json = (res, status, obj) => { const b = JSON.stringify(obj); res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(b) }); res.end(b); };
const readBody = req => new Promise((resolve, reject) => {
  const chunks = []; let n = 0;
  req.on('data', c => { n += c.length; if (n > MAX_BODY) { reject(Object.assign(new Error('Dữ liệu quá lớn'), { status: 413 })); req.destroy(); } else chunks.push(c); });
  req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(Object.assign(new Error('JSON không hợp lệ'), { status: 400 })); } });
  req.on('error', reject);
});

export function createApp({ publicDir, routes, password }) {
  const checkAuth = (req, res) => {
    const ip = clientIp(req), f = fails.get(ip);
    if (f && f.until > Date.now()) { json(res, 429, { error: 'Nhập sai nhiều lần, thử lại sau ít phút' }); return false; }
    const got = Buffer.from(String(req.headers['x-app-key'] || '')), want = Buffer.from(password || '');
    const ok = password && got.length === want.length && timingSafeEqual(got, want);
    if (ok) { fails.delete(ip); return true; }
    if (req.headers['x-app-key']) { const n = (f?.n || 0) + 1; fails.set(ip, { n, until: n >= 8 ? Date.now() + 10 * 60e3 : 0 }); }
    json(res, 401, { error: password ? 'Sai mật khẩu' : 'Máy chủ chưa đặt APP_PASSWORD' });
    return false;
  };

  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('X-Frame-Options', 'DENY'); res.setHeader('Referrer-Policy', 'no-referrer');
    try {
      const url = new URL(req.url, 'http://x');
      if (url.pathname.startsWith('/api/')) {
        res.setHeader('Cache-Control', 'no-store');
        if (url.pathname === '/api/health') return json(res, 200, { ok: true });
        const fn = routes[`${req.method} ${url.pathname}`];
        if (!fn) return json(res, 404, { error: 'Không tìm thấy' });
        if (!checkAuth(req, res)) return;
        const body = req.method === 'POST' ? await readBody(req) : null;
        const out = await fn({ req, url, body });
        if (out && out.raw) { res.writeHead(200, { 'content-type': out.type, 'cache-control': 'private, max-age=3600' }); return res.end(out.raw); }
        return json(res, 200, out ?? {});
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'Không hỗ trợ' });
      let p = decodeURIComponent(url.pathname); if (p === '/') p = '/index.html';
      const f = path.normalize(path.join(publicDir, p));
      if (!f.startsWith(publicDir + path.sep) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('Không tìm thấy trang'); }
      const ext = path.extname(f).toLowerCase();
      res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream', 'cache-control': ext === '.html' || ext === '.json' ? 'no-cache' : 'public, max-age=3600' });
      fs.createReadStream(f).pipe(res);
    } catch (e) {
      if (e.status >= 500 || !e.status) console.error(e);
      if (!res.headersSent) json(res, e.status || 500, { error: e.message || 'Lỗi máy chủ' });
    }
  });
  return server;
}
