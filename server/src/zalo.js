// Kết nối Zalo (zca-js): đăng nhập bằng QR hiển thị trên web, tự nối lại, đồng bộ nhóm, gửi tin.
import { Zalo, ThreadType, LoginQRCallbackEventType } from 'zca-js';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, D, save, event } from './store.js';
import { log, sleep, buildChunks } from './util.js';

const SESSION = path.join(DATA_DIR, 'session.json');
export { ThreadType };
// status: off (chưa đăng nhập) | qr (đang chờ quét) | connecting | online | reconnecting
export const Z = { status: 'off', qr: '', scanned: '', me: '', ownId: '', api: null, since: 0, error: '' };
let handlers = { message: () => {}, group_event: () => {}, online: () => {} };
export const onZalo = h => { handlers = { ...handlers, ...h }; };
let connecting = false, retry = 0, stopQr = false;

const saveSession = d => fs.writeFileSync(SESSION, JSON.stringify(d), { mode: 0o600 });
export const hasSession = () => fs.existsSync(SESSION);

async function attach(api) {
  Z.api = api; Z.ownId = String(api.getOwnId()); Z.qr = ''; Z.scanned = ''; Z.error = ''; Z.status = 'online'; Z.since = Date.now(); retry = 0;
  Z.me = await api.fetchAccountInfo().then(r => r?.profile?.displayName || r?.displayName || '').catch(() => '');
  D().state.zaloMe = Z.me; save();
  api.listener.on('message', m => { try { Promise.resolve(handlers.message(m)).catch(e => log('Lỗi xử lý tin:', e.message)); } catch (e) { log('Lỗi xử lý tin:', e.message); } });
  api.listener.on('group_event', g => { try { Promise.resolve(handlers.group_event(g)).catch(() => {}); } catch {} });
  api.listener.on('error', e => log('Lỗi kết nối Zalo:', e?.message || e));
  api.listener.on('closed', (code, reason) => {
    log('Kết nối Zalo đóng:', code, reason || '');
    if (Z.api !== api) return;
    Z.api = null; Z.status = 'reconnecting'; event('zalo', `Mất kết nối Zalo (mã ${code}), đang nối lại`);
    setTimeout(() => connect(), Math.min(30e3 * ++retry, 5 * 60e3));
  });
  api.listener.start({ retryOnClose: true });
  event('zalo', 'Đã đăng nhập Zalo: ' + (Z.me || Z.ownId));
  log('Đã đăng nhập Zalo:', Z.me || Z.ownId);
  Promise.resolve(handlers.online(api)).catch(e => log('Lỗi sau đăng nhập:', e.message));
}

const mk = () => new Zalo({ selfListen: true, logging: false, checkUpdate: false });

// Đăng nhập lại bằng phiên đã lưu
export async function connect() {
  if (connecting || Z.status === 'online' || !hasSession()) return;
  connecting = true; Z.status = Z.status === 'reconnecting' ? 'reconnecting' : 'connecting';
  try { await attach(await mk().login(JSON.parse(fs.readFileSync(SESSION, 'utf8')))); }
  catch (e) {
    Z.error = e.message; log('Đăng nhập bằng phiên cũ lỗi:', e.message);
    if (/cookie|session|login|đăng nhập|expired|invalid/i.test(e.message) && retry >= 2) { Z.status = 'off'; event('zalo', 'Phiên Zalo hết hạn, cần quét QR lại'); }
    else { Z.status = 'reconnecting'; setTimeout(() => connect(), Math.min(30e3 * ++retry, 5 * 60e3)); }
  } finally { connecting = false; }
}

// Đăng nhập bằng QR (mã hiện trên web, quét bằng Zalo của số hotline)
export async function loginQR() {
  if (Z.status === 'qr' || Z.status === 'online') return;
  stopQr = false; Z.status = 'qr'; Z.qr = ''; Z.error = '';
  const prev = Z.api; if (prev) { try { prev.listener.stop(); } catch {} Z.api = null; }
  try {
    const api = await mk().loginQR({}, ev => {
      if (stopQr) return;
      const T = LoginQRCallbackEventType;
      if (ev.type === T.QRCodeGenerated) { Z.qr = String(ev.data.image || '').replace(/^data:image\/png;base64,/, ''); Z.scanned = ''; log('Đã tạo mã QR mới'); }
      else if (ev.type === T.QRCodeExpired) { log('QR hết hạn, tạo lại'); ev.actions.retry(); }
      else if (ev.type === T.QRCodeScanned) { Z.scanned = ev.data.display_name || 'người dùng'; log('QR đã được quét bởi', Z.scanned); }
      else if (ev.type === T.QRCodeDeclined) { Z.scanned = ''; ev.actions.retry(); }
      else if (ev.type === T.GotLoginInfo) saveSession({ cookie: ev.data.cookie, imei: ev.data.imei, userAgent: ev.data.userAgent });
    });
    await attach(api);
  } catch (e) { Z.status = 'off'; Z.qr = ''; Z.error = e.message; log('Đăng nhập QR lỗi:', e.message); }
}
export function cancelQr() { stopQr = true; if (Z.status === 'qr') { Z.status = 'off'; Z.qr = ''; } }
export function logout() {
  try { Z.api?.listener.stop(); } catch {}
  Z.api = null; Z.status = 'off'; Z.qr = ''; Z.me = '';
  try { fs.unlinkSync(SESSION); } catch {}
  event('zalo', 'Đã đăng xuất Zalo khỏi máy chủ');
}

export const online = () => Z.status === 'online' && Z.api;

// ---- gửi tin ----
export async function sendText(threadId, text, type = ThreadType.Group, { quote, mentions } = {}) {
  if (!online()) throw new Error('Zalo chưa đăng nhập');
  const chunks = []; for (let i = 0; i < text.length; i += 1900) chunks.push(text.slice(i, i + 1900));
  let res;
  for (let i = 0; i < chunks.length; i++) {
    const msg = chunks[i], o = { msg };
    if (i === 0 && quote) o.quote = quote;
    if (i === 0 && mentions?.length) o.mentions = mentions;
    res = await Z.api.sendMessage(o.quote || o.mentions ? o : msg, threadId, type);
  }
  return res;
}
// bài đăng: chữ + ảnh (ảnh là Buffer)
// styles: [{start,len,st}] (đậm, nghiêng, màu…); mentions: [{pos,len,uid:'-1'}] (uid -1 = tag cả nhóm @All)
// Chữ và ảnh luôn là 2 tin riêng (Zalo bỏ định dạng nếu chữ đi chung ảnh). imgFirst: ảnh trước, chữ sau (kiểu bài đăng chuẩn). files: [{data,name}]
export async function sendPost(threadId, text, images = [], { styles = [], mentions = [], imgFirst = true, files = [] } = {}) {
  if (!online()) throw new Error('Zalo chưa đăng nhập');
  const parts = text ? buildChunks(text, styles, mentions) : [];
  const withFmt = c => ({ msg: c.msg, ...(c.styles.length ? { styles: c.styles } : {}), ...(c.mentions.length ? { mentions: c.mentions } : {}) });
  let res;
  const sendTexts = async () => { for (const c of parts) res = await Z.api.sendMessage(withFmt(c), threadId, ThreadType.Group); };
  const sendImgs = async () => {
    if (!images.length) return;
    const attachments = images.map((b, i) => ({ data: b.data, filename: `anh${i + 1}.jpg`, metadata: { totalSize: b.data.length, width: b.w, height: b.h } }));
    res = await Z.api.sendMessage({ msg: '', attachments }, threadId, ThreadType.Group);
  };
  if (imgFirst) { await sendImgs(); await sendTexts(); } else { await sendTexts(); await sendImgs(); }
  for (const f of files) res = await Z.api.sendMessage({ msg: '', attachments: [{ data: f.data, filename: f.name, metadata: { totalSize: f.data.length } }] }, threadId, ThreadType.Group);
  return res;
}

// ---- đồng bộ danh sách nhóm + thành viên ----
export async function syncGroups() {
  if (!online()) throw new Error('Zalo chưa đăng nhập');
  const d = D(), api = Z.api;
  const ids = Object.keys((await api.getAllGroups()).gridVerMap || {});
  let added = 0; const seen = new Set();
  for (let i = 0; i < ids.length; i += 40) {
    const m = (await api.getGroupInfo(ids.slice(i, i + 40))).gridInfoMap || {};
    for (const id of Object.keys(m)) {
      const g = m[id], old = d.groups[id], mems = g.currentMems || [];
      seen.add(id);
      if (!old) added++;
      d.groups[id] = { replyTag: 'on', allowPost: 'off', vibe: 'off', kind: 'khach', note: '', ...old, id, name: g.name || id, total: g.totalMember || (g.memberIds || []).length, missing: false, syncedAt: Date.now() };
      d.groups[id].memberIds = (g.memberIds || []).slice(0, 2000);
      for (const mm of mems) { const k = id + ':' + mm.id; d.members[k] = { gid: id, uid: String(mm.id), name: mm.dName || mm.zaloName || d.members[k]?.name || '' }; }
    }
    await sleep(400);
  }
  for (const id of Object.keys(d.groups)) if (!seen.has(id)) d.groups[id].missing = true;
  d.state.groupsAt = Date.now(); save();
  event('zalo', `Đồng bộ nhóm: ${seen.size} nhóm${added ? `, mới ${added}` : ''}`);
  return { total: seen.size, added };
}
// Lấy tên đầy đủ của các thành viên nhóm (khi currentMems chưa đủ)
export async function fillMemberNames(gid) {
  if (!online()) return;
  const d = D(), g = d.groups[gid]; if (!g?.memberIds?.length) return;
  const need = g.memberIds.filter(u => !d.members[gid + ':' + u]?.name).slice(0, 100);
  for (let i = 0; i < need.length; i += 50) {
    try {
      const pr = (await Z.api.getGroupMembersInfo(need.slice(i, i + 50))).profiles || {};
      for (const u of Object.keys(pr)) d.members[gid + ':' + u] = { gid, uid: u, name: pr[u].displayName || pr[u].zaloName || '' };
    } catch (e) { log('Không lấy được tên thành viên:', e.message); break; }
    await sleep(500);
  }
  save();
}
export const nameOf = (gid, uid) => D().members[gid + ':' + uid]?.name || '';
