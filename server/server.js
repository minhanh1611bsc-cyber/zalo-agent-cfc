import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
// đọc .env (không ghi đè biến môi trường đã có)
for (const line of (fs.existsSync(path.join(root, '.env')) ? fs.readFileSync(path.join(root, '.env'), 'utf8') : '').split('\n')) {
  const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}
const { D, save, dailyBackup, flush } = await import('./src/store.js');
const { createApp } = await import('./src/http.js');
const { routes } = await import('./src/routes.js');
const { connect, onZalo, hasSession, syncGroups, online } = await import('./src/zalo.js');
const { onMessage } = await import('./src/chat.js');
const { onGroupEvent, startVibe } = await import('./src/vibe.js');
const { startPoster } = await import('./src/poster.js');
const { log } = await import('./src/util.js');

if (!process.env.APP_PASSWORD || process.env.APP_PASSWORD.length < 8) { console.error('Thiếu APP_PASSWORD (ít nhất 8 ký tự) trong file .env'); process.exit(1); }

// lần chạy đầu: nạp sẵn kho kiến thức mẫu
if (!Object.keys(D().kb).length) {
  const seed = path.join(root, 'public', 'seed.json');
  if (fs.existsSync(seed)) { try { const s = JSON.parse(fs.readFileSync(seed, 'utf8')); for (const it of (s.kb || s)) if (it?.id) D().kb[it.id] = it; save(); log('Đã nạp', Object.keys(D().kb).length, 'mục kiến thức mẫu'); } catch {} }
}

onZalo({ message: onMessage, group_event: onGroupEvent, online: async () => { await new Promise(r => setTimeout(r, 4000)); await syncGroups().catch(e => log('Đồng bộ nhóm lỗi:', e.message)); } });
const server = createApp({ publicDir: path.join(root, 'public'), routes, password: process.env.APP_PASSWORD });
const port = +process.env.PORT || 3000, host = process.env.HOST || '127.0.0.1';
server.listen(port, host, () => log(`Trang quản trị: http://${host}:${port}`));

dailyBackup(); setInterval(dailyBackup, 6 * 3600e3);
setInterval(() => { if (online()) syncGroups().catch(() => {}); }, 6 * 3600e3);
startPoster(); startVibe();
if (hasSession()) connect(); else log('Chưa đăng nhập Zalo: mở trang quản trị > Kết nối Zalo để quét mã QR.');
process.on('unhandledRejection', e => log('Lỗi chưa xử lý:', e?.message || e));
process.on('uncaughtException', e => { log('Lỗi nghiêm trọng:', e?.stack || e); try { flush(); } catch {} });
