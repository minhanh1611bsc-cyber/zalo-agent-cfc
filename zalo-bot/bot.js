// Bot Zalo hotline CFC Vietnam.
// Đăng nhập số Zalo hotline bằng mã QR, nghe tin nhắn khách, hỏi app trên Vercel (/api/reply) để trả lời.
// Người quản trị dạy bot bằng lệnh bắt đầu bằng "/" nhắn từ Zalo cá nhân (gõ /huongdan để xem).
import { Zalo, ThreadType, LoginQRCallbackEventType } from 'zca-js';
import fs from 'node:fs';
import { execFile } from 'node:child_process';

// ---------- cấu hình ----------
for (const line of (fs.existsSync('.env') ? fs.readFileSync('.env', 'utf8') : '').split('\n')) {
  const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}
const APP_URL = (process.env.APP_URL || 'https://zalo-agent-cfc.vercel.app').replace(/\/$/, '');
const KEY = process.env.APP_PASSWORD;
if (!KEY) { console.error('Thiếu APP_PASSWORD trong file .env'); process.exit(1); }
const DEBOUNCE_MS = 5000;          // gom các tin khách nhắn liên tiếp
const HISTORY_TTL = 12 * 3600e3;   // quên hội thoại sau 12 giờ im lặng
const log = (...a) => console.log(new Date().toLocaleString('vi-VN'), ...a);

// ---------- gọi app ----------
async function app(path, body) {
  const r = await fetch(APP_URL + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', 'x-app-key': KEY },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
  return j;
}
let DATA = { kb: [], cfg: {} };
async function refresh() { try { DATA = await app('/api/data'); } catch (e) { log('Không tải được dữ liệu app:', e.message); } }
const cfg = () => DATA.cfg || {};
const isAdmin = id => (cfg().adminIds || []).includes(id);

// ---------- đăng nhập ----------
const zalo = new Zalo({ selfListen: true, logging: false });
async function login() {
  if (fs.existsSync('session.json')) {
    try { const api = await zalo.login(JSON.parse(fs.readFileSync('session.json', 'utf8'))); log('Đăng nhập lại bằng phiên đã lưu.'); return api; }
    catch (e) { log('Phiên cũ hết hạn, cần quét QR lại:', e.message); }
  }
  return zalo.loginQR({ qrPath: 'qr.png' }, ev => {
    if (ev.type === LoginQRCallbackEventType.QRCodeGenerated) {
      ev.actions.saveToFile('qr.png').then(() => {
        log('Đã tạo mã QR: mở file qr.png và quét bằng Zalo của SỐ HOTLINE (Zalo > Quét QR).');
        if (process.platform === 'darwin') execFile('open', ['qr.png']);
      });
    } else if (ev.type === LoginQRCallbackEventType.QRCodeExpired) { log('Mã QR hết hạn, tạo mã mới…'); ev.actions.retry(); }
    else if (ev.type === LoginQRCallbackEventType.QRCodeScanned) log('Đã quét bởi', ev.data.display_name, '– bấm Xác nhận đăng nhập trên điện thoại.');
    else if (ev.type === LoginQRCallbackEventType.QRCodeDeclined) { log('Đăng nhập bị từ chối, tạo mã mới…'); ev.actions.retry(); }
    else if (ev.type === LoginQRCallbackEventType.GotLoginInfo) {
      fs.writeFileSync('session.json', JSON.stringify({ cookie: ev.data.cookie, imei: ev.data.imei, userAgent: ev.data.userAgent }), { mode: 0o600 });
      try { fs.unlinkSync('qr.png'); } catch {}
    }
  });
}

// ---------- hội thoại ----------
const threads = new Map(); // threadId -> {hist:[{role,content}], at, timer, pauseUntil, name, pending:[]}
const T = id => { let t = threads.get(id); if (!t) threads.set(id, t = { hist: [], at: 0, pauseUntil: 0, pending: [], sent: [] }); return t; };
setInterval(() => { const now = Date.now(); for (const [k, t] of threads) if (now - t.at > HISTORY_TTL) threads.delete(k); }, 3600e3);

async function send(api, threadId, text) {
  const t = T(threadId);
  t.sent.push(text.trim()); if (t.sent.length > 10) t.sent.shift();
  for (let i = 0; i < text.length; i += 1900) await api.sendMessage(text.slice(i, i + 1900), threadId, ThreadType.User);
}

async function answer(api, threadId) {
  const t = T(threadId);
  if (!t.pending.length) return;
  t.hist.push({ role: 'user', content: t.pending.join('\n') }); t.pending = [];
  if (Date.now() < t.pauseUntil || cfg().botOn === 'off') return; // nhân viên đang tự trả lời / bot tắt
  try {
    api.sendTypingEvent(threadId, ThreadType.User).catch(() => {});
    const r = await app('/api/reply', { messages: t.hist.slice(-20), customer: { id: threadId, name: t.name, owner: isAdmin(threadId) } });
    if (r.off || !r.text) return;
    t.hist.push({ role: 'assistant', content: r.text });
    await send(api, threadId, r.text);
    log('→', t.name || threadId, r.miss ? '(thiếu thông tin)' : '', r.text.slice(0, 80).replace(/\n/g, ' '));
  } catch (e) { log('Lỗi trả lời', threadId, e.message); }
}

// ---------- lệnh dạy bot ----------
const HELP = `Lệnh dạy bot (gõ trong khung chat với số hotline):
/day câu hỏi | câu trả lời  – thêm kiến thức mới
/quytac nội dung  – thêm một quy tắc cho bot
/tim từ khóa  – tìm mục kiến thức
/xem mã  – xem đầy đủ một mục
/sua mã | câu trả lời mới  – sửa câu trả lời
/tat mã  hoặc  /bat mã  – ngừng dùng / dùng lại một mục
/xoa mã  – xóa một mục
/thu câu hỏi  – xem bot sẽ trả lời thế nào
/botoff  hoặc  /boton  – tắt / bật bot trả lời khách
Mọi thay đổi cũng thấy trên ${APP_URL}`;
const newId = () => 'z' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
const short = s => String(s || '').replace(/\s+/g, ' ').slice(0, 90);
async function putKb(it) { DATA = await app('/api/data', { op: 'put', col: 'kb', item: { ...it, updatedAt: Date.now() } }); }
const find = id => DATA.kb.find(x => x.id === id.trim());

async function command(text, who) {
  const [, cmd, rest = ''] = text.match(/^\/(\S+)\s*([\s\S]*)$/) || [];
  const arg = rest.trim(), [a, ...b] = arg.split('|'), bArg = b.join('|').trim();
  switch ((cmd || '').toLowerCase()) {
    case 'huongdan': case 'help': return HELP;
    case 'day': {
      if (!a.trim() || !bArg) return 'Cú pháp: /day câu hỏi | câu trả lời';
      const id = newId();
      await putKb({ id, kind: 'faq', category: 'Dạy qua Zalo', question: a.trim(), answer: bArg, keywords: '', status: 'on', priority: 0, src: 'Zalo – ' + who, createdAt: Date.now() });
      return `Đã thêm (mã ${id}). Bot dùng ngay từ tin nhắn tiếp theo.`;
    }
    case 'quytac': {
      if (!arg) return 'Cú pháp: /quytac nội dung quy tắc';
      const id = newId();
      await putKb({ id, kind: 'rule', category: 'Quy tắc dạy qua Zalo', question: short(arg).slice(0, 60), answer: arg, status: 'on', priority: 0, src: 'Zalo – ' + who, createdAt: Date.now() });
      return `Đã thêm quy tắc (mã ${id}).`;
    }
    case 'tim': {
      await refresh();
      const q = arg.toLowerCase(); if (!q) return 'Cú pháp: /tim từ khóa';
      const hits = DATA.kb.filter(x => (x.question + ' ' + x.answer + ' ' + (x.keywords || '')).toLowerCase().includes(q)).slice(0, 8);
      return hits.length ? hits.map(x => `[${x.id}]${x.status === 'on' ? '' : ' (đang tắt)'} ${short(x.question)}`).join('\n') + '\nGõ /xem mã để xem đầy đủ.' : 'Không thấy mục nào.';
    }
    case 'xem': { const x = find(arg); return x ? `[${x.id}] ${x.status === 'on' ? 'Đang dùng' : 'Đang tắt'} · ${x.category || ''}\nHỏi: ${x.question}\nĐáp: ${x.answer}` : 'Không thấy mã này.'; }
    case 'sua': { const x = find(a); if (!x || !bArg) return 'Cú pháp: /sua mã | câu trả lời mới'; await putKb({ ...x, answer: bArg, status: 'on', note: 'Sửa qua Zalo bởi ' + who }); return `Đã sửa ${x.id}.`; }
    case 'tat': case 'bat': { const x = find(arg); if (!x) return 'Không thấy mã này.'; await putKb({ ...x, status: cmd === 'bat' ? 'on' : 'draft' }); return `${x.id}: ${cmd === 'bat' ? 'đã bật' : 'đã tắt'}.`; }
    case 'xoa': { const x = find(arg); if (!x) return 'Không thấy mã này.'; DATA = await app('/api/data', { op: 'del', col: 'kb', id: x.id }); return `Đã xóa ${x.id}.`; }
    case 'thu': { if (!arg) return 'Cú pháp: /thu câu hỏi'; const r = await app('/api/reply', { messages: [{ role: 'user', content: arg }], test: true }); return 'Bot sẽ trả lời:\n' + (r.text || '(không có)') + (r.miss ? '\n(⚠ thiếu thông tin – đã ghi vào Cần xử lý)' : ''); }
    case 'botoff': case 'boton': { await refresh(); DATA = await app('/api/data', { op: 'cfg', cfg: { ...cfg(), botOn: cmd === 'boton' ? 'on' : 'off', updatedAt: Date.now() } }); return cmd === 'boton' ? 'Bot đã BẬT trả lời khách.' : 'Bot đã TẮT, khách sẽ do người trả lời.'; }
    default: return 'Không hiểu lệnh. Gõ /huongdan để xem danh sách lệnh.';
  }
}

// ---------- chạy ----------
async function main() {
  await refresh();
  const api = await login();
  const ownId = String(api.getOwnId());
  const me = await api.fetchAccountInfo().then(r => r?.profile?.displayName || r?.displayName).catch(() => '');
  log('Đã đăng nhập Zalo:', me || ownId);
  const started = Date.now();
  const beat = () => app('/api/data', { op: 'beat', name: me }).catch(e => log('Heartbeat lỗi:', e.message));
  beat(); setInterval(beat, 5 * 60e3); setInterval(refresh, 60e3);

  api.listener.on('message', async msg => {
    try {
      if (msg.type !== ThreadType.User) return;                         // bỏ qua nhóm
      if (Number(msg.data.ts) < started - 5000) return;                // bỏ qua tin cũ
      const text = typeof msg.data.content === 'string' ? msg.data.content.trim() : '';
      const threadId = msg.threadId, from = String(msg.data.uidFrom), name = msg.data.dName || '';
      const reply = t => send(api, threadId, t);

      // tin do chính số hotline gửi
      if (msg.isSelf) {
        if (threadId === ownId) { if (text.startsWith('/')) await reply(await command(text, me || 'Hotline')); return; } // "Cloud của tôi"
        const t = T(threadId);
        if (text && t.sent.includes(text)) return;                      // tin bot vừa gửi
        const h = Number(cfg().pauseH ?? 2);
        if (h > 0) { t.pauseUntil = Date.now() + h * 3600e3; log('Nhân viên nhắn tay với', threadId, '– bot tạm im', h, 'giờ'); }
        if (text) t.hist.push({ role: 'assistant', content: text });
        return;
      }
      if (!text) return;                                                // ảnh, sticker… để người xem
      if (/^\/dangky\b/i.test(text)) {
        const code = text.split(/\s+/)[1];
        if (isAdmin(from)) await reply('Bạn đã là người dạy bot. Gõ /huongdan để xem lệnh.');
        else if (code === KEY) { DATA = await app('/api/data', { op: 'admin', uid: from }); await reply('Đã đăng ký bạn là người dạy bot. Gõ /huongdan để xem lệnh.'); log('Thêm người dạy bot:', name, from); }
        else if (!code) { await reply('Đã gửi yêu cầu làm người dạy bot. Chờ quản trị viên duyệt rồi gõ /huongdan.'); log('YÊU CẦU DẠY BOT:', name, 'uid=' + from); fs.appendFileSync('admin-requests.txt', `${new Date().toISOString()}\t${from}\t${name}\n`); }
        else await reply('Mã không đúng.');
        return;
      }
      if (text.startsWith('/') && isAdmin(from)) { await reply(await command(text, name)); return; }

      const t = T(threadId); t.name = name; t.at = Date.now(); t.pending.push(text);
      clearTimeout(t.timer); t.timer = setTimeout(() => answer(api, threadId), DEBOUNCE_MS);
      log('←', name || threadId, text.slice(0, 80));
    } catch (e) { log('Lỗi xử lý tin nhắn:', e.message); }
  });
  api.listener.on('closed', (code, reason) => { log('Kết nối Zalo đóng:', code, reason, '– thoát để tự khởi động lại.'); process.exit(2); });
  api.listener.on('error', e => log('Lỗi kết nối Zalo:', e?.message || e));
  api.listener.start({ retryOnClose: true });
  log('Bot đang nghe tin nhắn. Giữ cửa sổ này mở.');
}
main().catch(e => { console.error('Không khởi động được bot:', e); process.exit(1); });
