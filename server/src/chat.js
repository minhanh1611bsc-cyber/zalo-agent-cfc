// Xử lý tin nhắn Zalo: khách nhắn riêng, người dạy bot (lệnh /...), nhóm khi được tag.
import { D, cfg, save, event } from './store.js';
import { Z, ThreadType, sendText, sendPost, online, syncGroups } from './zalo.js';
import { aiReply, adminRoute } from './ai.js';
import { loadImages, readKbFile } from './images.js';
import { onGroupMessage, remember, groupContext, eventsFor } from './vibe.js';
import { log, norm, uid } from './util.js';
import { capture } from './fwd.js';
import { mediaRef, loadMedia } from './media.js';

const DEBOUNCE_MS = 5000, HISTORY_TTL = 12 * 3600e3;
const threads = new Map();
const T = id => { let t = threads.get(id); if (!t) threads.set(id, t = { hist: [], at: 0, pauseUntil: 0, pending: [], media: [], sent: [] }); return t; };
setInterval(() => { const n = Date.now(); for (const [k, t] of threads) if (n - t.at > HISTORY_TTL) threads.delete(k); }, 3600e3).unref();
const started = Date.now();
const isAdmin = id => (D().cfg.adminIds || []).includes(String(id));
const groupList = () => Object.values(D().groups).filter(g => !g.missing).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
const groupName = id => D().groups[id]?.name || '';

// Tin có link được Zalo gửi dạng thẻ xem trước (content là object): lấy chữ từ title/href thay vì bỏ qua.
function contentText(d) {
  const c = d?.content;
  if (typeof c === 'string') return c;
  if (c && typeof c === 'object') {
    const parts = [c.title, c.description].filter(x => typeof x === 'string' && x.trim());
    let t = parts[0] || '';
    if (typeof c.href === 'string' && c.href && !t.includes(c.href)) t += (t ? '\n' : '') + c.href;
    if (!t) log('Tin dạng', d.msgType || '?', 'không đọc được, các trường:', Object.keys(c).join(','));
    return t;
  }
  return '';
}

// Đọc ảnh/file → { text: ghi chú + chữ trích từ file, media: khối ảnh/PDF cho Claude }
async function readRefs(refs) {
  const out = { text: '', media: [] };
  for (const ref of refs.slice(0, 4)) {
    const m = await loadMedia(ref);
    out.text += (out.text ? '\n' : '') + m.note + (ref.caption ? '\n' + ref.caption : '') + (m.text ? '\n--- Nội dung file ---\n' + m.text + '\n--- hết file ---' : '');
    out.media.push(...m.blocks);
  }
  return out;
}
// Trong nhóm: ảnh/file gửi trước rồi mới tag bot ("em xem giúp ảnh này") → nhớ tạm 5 phút, chỉ tải khi có người tag
const recentMedia = new Map();
function keepRecent(gid, from, ref) { const l = (recentMedia.get(gid) || []).filter(x => Date.now() - x.at < 300e3); l.push({ from, ref, at: Date.now() }); recentMedia.set(gid, l.slice(-5)); }
function takeRecent(gid, from) {
  const l = (recentMedia.get(gid) || []).filter(x => Date.now() - x.at < 300e3), mine = l.filter(x => x.from === from);
  const pick = mine.length ? mine : l.filter(x => Date.now() - x.at < 120e3).slice(-1);
  recentMedia.set(gid, l.filter(x => !pick.includes(x))); return pick.map(x => x.ref);
}
const dropMedia = hist => { for (const h of hist) if (h.media) delete h.media; };

async function send(threadId, text, type = ThreadType.User, quote) {
  const t = T(threadId); t.sent.push(text.trim()); if (t.sent.length > 10) t.sent.shift();
  await sendText(threadId, text, type, { quote });
}
async function sendKbImages(threadId, type, imgs) {
  const list = loadImages(imgs.map(i => (typeof i === 'string' ? { id: i } : i)));
  if (!list.length) return;
  try { await sendPost(threadId, '', list, { type }); } catch (e) { log('Gửi ảnh kèm lỗi:', e.message); }
}
async function sendKbFiles(threadId, type, fs) {
  const files = (fs || []).map(f => { const data = readKbFile(f.id); return data ? { data, name: f.name || 'tai-lieu' } : null; }).filter(Boolean);
  if (!files.length) return;
  try { await sendPost(threadId, '', [], { files, type }); } catch (e) { log('Gửi file kèm lỗi:', e.message); }
}

// ---- tìm nhóm theo tên ----
function findGroups(q) {
  const n = norm(q); if (!n) return [];
  const all = groupList(), exact = all.filter(g => norm(g.name) === n);
  return exact.length ? exact : all.filter(g => norm(g.name).includes(n));
}
const groupInText = text => { const n = norm(text); return groupList().filter(g => norm(g.name).length >= 3 && n.includes(norm(g.name))).sort((a, b) => b.name.length - a.name.length)[0]; };

const DRAFTS = new Map();
async function draftFor(g, request, who, uidFrom) {
  const r = await aiReply({ test: true, customer: { id: uidFrom, name: who, owner: true },
    messages: [{ role: 'user', content: `Soạn MỘT tin nhắn để đăng vào nhóm Zalo "${g.name}". Yêu cầu: ${request}\nChỉ trả về đúng nội dung tin nhắn sẽ đăng, không lời dẫn, không giải thích, không chữ ký.` }] });
  const text = (r.text || '').trim();
  if (!text) return 'Chưa soạn được, thử lại sau.';
  DRAFTS.set(uidFrom, { groupId: g.id, name: g.name, text, at: Date.now() });
  const th = T(uidFrom); th.hist.push({ role: 'user', content: request }, { role: 'assistant', content: 'Bản nháp cho nhóm "' + g.name + '":\n' + text }); th.at = Date.now();
  return `Bản nháp cho nhóm "${g.name}":\n\n${text}\n\n— Gõ /dang để đăng, hoặc nhắn yêu cầu khác để soạn lại.`;
}

// ---- lệnh dạy bot ----
const HELP = () => `Lệnh dạy bot (gõ trong khung chat với số hotline):
/day nội dung  – dạy bot (nhắn tự nhiên, không cần dấu |; có thể nói "lịch trên", "cập nhật lại"). Dạng cũ "/day câu hỏi | câu trả lời" vẫn dùng được
/quytac nội dung  – thêm một quy tắc cho bot
/tim từ khóa  – tìm mục kiến thức
/xem mã  – xem đầy đủ một mục
/sua mã | câu trả lời mới  – sửa câu trả lời
/tat mã  hoặc  /bat mã  – ngừng dùng / dùng lại một mục
/xoa mã  – xóa một mục
/thu câu hỏi  – xem bot sẽ trả lời thế nào
/botoff  hoặc  /boton  – tắt / bật bot trả lời khách
/nhom  – xem các nhóm Zalo số hotline đang ở
/gui tên nhóm | nội dung  – đăng đúng nội dung vào nhóm
/viet tên nhóm | yêu cầu  – bot soạn tin cho nhóm, gõ /dang để đăng
/trangthai  – xem tình trạng bot
(hoặc nhắn tự nhiên: "nhắn vào nhóm ABC chúc mừng sinh nhật anh X")
Quản lý đầy đủ (nhóm, đăng bài kèm ảnh, hoạt náo…) trên trang quản trị web.`;
const short = s => String(s || '').replace(/\s+/g, ' ').slice(0, 90);
const kbList = () => Object.values(D().kb);
const putKb = it => { D().kb[it.id] = { ...it, updatedAt: Date.now() }; save(); };

async function command(text, who, uidFrom) {
  const d = D(), [, cmd, rest = ''] = text.match(/^\/(\S+)\s*([\s\S]*)$/) || [];
  const arg = rest.trim(), [a, ...b] = arg.split('|'), bArg = b.join('|').trim(), c = (cmd || '').toLowerCase();
  const find = id => d.kb[id.trim()];
  switch (c) {
    case 'huongdan': case 'help': return HELP();
    case 'day': { if (!a.trim() || !bArg) return 'Cú pháp: /day câu hỏi | câu trả lời'; const id = 'z' + uid(); putKb({ id, kind: 'faq', category: 'Dạy qua Zalo', question: a.trim(), answer: bArg, keywords: '', status: 'on', priority: 0, src: 'Zalo – ' + who, createdAt: Date.now() }); return `Đã thêm (mã ${id}). Bot dùng ngay từ tin nhắn tiếp theo.`; }
    case 'quytac': { if (!arg) return 'Cú pháp: /quytac nội dung quy tắc'; const id = 'z' + uid(); putKb({ id, kind: 'rule', category: 'Quy tắc dạy qua Zalo', question: short(arg).slice(0, 60), answer: arg, status: 'on', priority: 0, src: 'Zalo – ' + who, createdAt: Date.now() }); return `Đã thêm quy tắc (mã ${id}).`; }
    case 'tim': { const q = arg.toLowerCase(); if (!q) return 'Cú pháp: /tim từ khóa'; const hits = kbList().filter(x => (x.question + ' ' + x.answer + ' ' + (x.keywords || '')).toLowerCase().includes(q)).slice(0, 8); return hits.length ? hits.map(x => `[${x.id}]${x.status === 'on' ? '' : ' (đang tắt)'} ${short(x.question)}`).join('\n') + '\nGõ /xem mã để xem đầy đủ.' : 'Không thấy mục nào.'; }
    case 'xem': { const x = find(arg); return x ? `[${x.id}] ${x.status === 'on' ? 'Đang dùng' : 'Đang tắt'} · ${x.category || ''}\nHỏi: ${x.question}\nĐáp: ${x.answer}` : 'Không thấy mã này.'; }
    case 'sua': { const x = find(a); if (!x || !bArg) return 'Cú pháp: /sua mã | câu trả lời mới'; putKb({ ...x, answer: bArg, status: 'on', note: 'Sửa qua Zalo bởi ' + who }); return `Đã sửa ${x.id}.`; }
    case 'tat': case 'bat': { const x = find(arg); if (!x) return 'Không thấy mã này.'; putKb({ ...x, status: c === 'bat' ? 'on' : 'draft' }); return `${x.id}: ${c === 'bat' ? 'đã bật' : 'đã tắt'}.`; }
    case 'xoa': { const x = find(arg); if (!x) return 'Không thấy mã này.'; delete d.kb[x.id]; save(); return `Đã xóa ${x.id}.`; }
    case 'thu': { if (!arg) return 'Cú pháp: /thu câu hỏi'; const r = await aiReply({ messages: [{ role: 'user', content: arg }], test: true }); return 'Bot sẽ trả lời:\n' + (r.text || '(không có)') + (r.miss ? '\n(⚠ thiếu thông tin – đã ghi vào Cần xử lý)' : ''); }
    case 'botoff': case 'boton': d.cfg.botOn = c === 'boton' ? 'on' : 'off'; save(); return c === 'boton' ? 'Bot đã BẬT trả lời khách.' : 'Bot đã TẮT, khách sẽ do người trả lời.';
    case 'trangthai': { const gs = groupList(); return `Zalo: ${Z.status === 'online' ? 'đang kết nối' : Z.status}\nBot trả lời khách: ${d.cfg.botOn === 'off' ? 'TẮT' : 'BẬT'}\nNhóm: ${gs.length} (cho đăng bài ${gs.filter(g => g.allowPost === 'on').length}, hoạt náo ${gs.filter(g => g.vibe === 'on').length})\nBài chờ đăng: ${Object.values(d.posts).filter(p => p.status === 'scheduled' || p.status === 'sending').length}`; }
    case 'nhom': { if (!groupList().length) await syncGroups().catch(() => {}); const gs = groupList(); return gs.length ? `Số hotline đang ở ${gs.length} nhóm:\n` + gs.slice(0, 80).map(g => '• ' + g.name).join('\n') + (gs.length > 80 ? `\n… và ${gs.length - 80} nhóm nữa (xem trên web)` : '') : 'Số hotline chưa ở nhóm nào.'; }
    case 'gui': case 'viet': {
      if (!a.trim() || !bArg) return `Cú pháp: /${c} tên nhóm | ${c === 'gui' ? 'nội dung' : 'yêu cầu'}`;
      const gs = findGroups(a);
      if (!gs.length) return `Không thấy nhóm "${a.trim()}". Gõ /nhom để xem tên các nhóm.`;
      if (gs.length > 1) return 'Có nhiều nhóm khớp, gõ rõ hơn:\n' + gs.slice(0, 10).map(g => '• ' + g.name).join('\n');
      if (c === 'viet') return draftFor(gs[0], bArg, who, uidFrom);
      await send(gs[0].id, bArg, ThreadType.Group); event('post', `${who} nhờ gửi vào ${gs[0].name} qua Zalo`, gs[0].id);
      return `Đã đăng vào nhóm "${gs[0].name}".`;
    }
    case 'dang': { const dr = DRAFTS.get(uidFrom); if (!dr) return 'Chưa có bản nháp nào. Dùng /viet tên nhóm | yêu cầu.'; await send(dr.groupId, dr.text, ThreadType.Group); DRAFTS.delete(uidFrom); event('post', `${who} đăng bản nháp vào ${dr.name}`, dr.groupId); return `Đã đăng vào nhóm "${dr.name}".`; }
    default: return 'Không hiểu lệnh. Gõ /huongdan để xem danh sách lệnh.';
  }
}

// Ghi lại những gì khách đã nhắn (và bot trả lời) vào hồ sơ khách, để tư vấn viên đọc là biết khách cần gì
function logLead(id, t, said, bot) {
  const L = D().leads['z' + id]; if (!L) return;
  const cut = s => String(s || '').replace(/--- Nội dung file ---[\s\S]*?--- hết file ---/g, '[nội dung file đã bỏ bớt]').slice(0, 800);
  const at = Date.now();
  if (!L.chat) L.chat = t.hist.slice(0, -2).slice(-20).map(h => ({ r: h.role === 'user' ? 'k' : 'b', t: cut(h.content) })).filter(x => x.t);
  L.chat.push({ r: 'k', t: cut(said), at }, { r: 'b', t: cut(bot), at });
  L.chat = L.chat.slice(-80); save();
}
// Báo cho sếp (người đầu tiên trong danh sách admin) qua Zalo khi có khách quan tâm; mỗi khách tối đa 1 tin / 20 phút, trừ khi vừa có thêm số điện thoại.
const NOTIFIED = new Map();
async function notifyOwner(threadId, t, said, r) {
  const c = cfg(); if (c.notifyOwner === 'off' || isAdmin(threadId)) return;
  const boss = String((c.adminIds || [])[0] || ''); if (!boss || boss === String(threadId)) return;
  const L = D().leads['z' + threadId], phone = L?.phone || r.lead?.phone || '';
  if (!r.notify && !r.lead && !r.miss) return;
  const prev = NOTIFIED.get(threadId) || { at: 0, phone: '' };
  const newPhone = phone && phone !== prev.phone;
  if (Date.now() - prev.at < 20 * 60e3 && !newPhone) return;
  NOTIFIED.set(threadId, { at: Date.now(), phone: phone || prev.phone });
  const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s; };
  const who = t.name || L?.name || 'Khách Zalo';
  const lines = [`🔔 Khách quan tâm CFC: ${who}${phone ? ' · ' + phone : ''}`, `💬 Khách nhắn: "${clip(said, 220)}"`];
  const need = r.notify?.sum || clip(L?.need, 200);
  if (need) lines.push(`🎯 Khách muốn: ${need}`);
  const todo = r.notify?.todo || (r.miss ? 'Em chưa có thông tin để trả lời, sếp trả lời giúp em' : phone ? 'Gọi/nhắn tư vấn cho khách' : '');
  if (todo) lines.push(`✅ Cần sếp: ${todo}`);
  lines.push(`🤖 Em đã trả lời: "${clip(r.text, 160)}"`, '(Chi tiết ở mục Khách hàng tiềm năng trong app)');
  try { await sendText(boss, lines.join('\n'), ThreadType.User); log('Đã báo sếp về khách', who); }
  catch (e) { log('Không báo được cho sếp:', e.message); event('loi', 'Không nhắn báo khách cho sếp được: ' + e.message); }
}
async function answer(threadId) {
  const t = T(threadId); if (!t.pending.length) return;
  const said = t.pending.join('\n');
  t.hist.push({ role: 'user', content: said, media: t.media }); t.pending = []; t.media = [];
  if (Date.now() < t.pauseUntil || cfg().botOn === 'off') { dropMedia(t.hist); return; }
  try {
    Z.api?.sendTypingEvent(threadId, ThreadType.User).catch(() => {});
    const r = await aiReply({ messages: t.hist.slice(-20), customer: { id: threadId, name: t.name, owner: isAdmin(threadId) } });
    if (r.off || !r.text) return;
    t.hist.push({ role: 'assistant', content: r.text });
    logLead(threadId, t, said, r.text);
    await send(threadId, r.text);
    notifyOwner(threadId, t, said, r).catch(() => {});
    if (r.images?.length) await sendKbImages(threadId, ThreadType.User, r.images);
    if (r.files?.length) await sendKbFiles(threadId, ThreadType.User, r.files);
    log('→', t.name || threadId, r.miss ? '(thiếu thông tin)' : '', r.text.slice(0, 80).replace(/\n/g, ' '));
    if (!isAdmin(threadId)) event('khach', `Đã trả lời ${t.name || threadId}${r.miss ? ' (thiếu thông tin)' : ''}${r.lead ? ' · có thông tin liên hệ' : ''}`);
  } catch (e) { log('Lỗi trả lời', threadId, e.message); event('loi', `Lỗi trả lời ${t.name || threadId}: ${e.message}`); }
  finally { dropMedia(t.hist); }
}

// ---- nhóm: chỉ trả lời khi có người tag số hotline (và nhóm đó được bật) ----
async function onGroup(msg) {
  const ownId = Z.ownId, gid = msg.threadId, from = String(msg.data.uidFrom), name = msg.data.dName || '';
  const ms = msg.data.mentions || [], tagged = ms.some(m => String(m.uid) === ownId);
  const ref = mediaRef(msg.data);
  if (!ref && msg.data.content && typeof msg.data.content === 'object') log('Tin nhóm dạng', msg.data.msgType || '?', 'không phải ảnh/file; các trường:', Object.keys(msg.data.content).join(','));
  let text = ref ? ref.caption : contentText(msg.data);
  if (!msg.isSelf && text) { remember(gid, name || 'Ai đó', from, text); }
  if (msg.isSelf) return;
  if (D().groups[gid]?.fwdSource === 'on') capture(msg).catch(e => log('Chuyển tiếp: không lưu được tin:', e.message));
  if (D().groups[gid] && D().groups[gid].name !== msg.data.groupName && msg.data.groupName) { /* tên nhóm đổi: sẽ cập nhật khi đồng bộ */ }
  const g = D().groups[gid];
  if (!tagged) { if (ref) keepRecent(gid, from, ref); else if (text) onGroupMessage(gid, name || 'bạn', from, text, false).catch(() => {}); return; }
  if (g?.replyTag === 'off' || cfg().groupReply === 'off' || cfg().botOn === 'off') { event('nhom', `Bị tag ở "${g?.name || gid}" nhưng nhóm này đang TẮT trả lời`, gid); return; }
  for (const m of [...ms].sort((x, y) => y.pos - x.pos)) text = text.slice(0, m.pos) + text.slice(m.pos + m.len);
  const refs = ref ? [ref] : takeRecent(gid, from);
  text = text.trim() || (refs.length ? '(tag em và gửi kèm ảnh/file)' : '(tag em nhưng không nói gì)');
  const t = T(gid); t.at = Date.now();
  let seen = { text: '', media: [] };
  if (refs.length) { Z.api?.sendTypingEvent(gid, ThreadType.Group).catch(() => {}); seen = await readRefs(refs.map(r => ({ ...r, caption: '' }))); }
  t.hist.push({ role: 'user', content: (name ? name + ': ' : '') + text + (seen.text ? '\n' + seen.text : ''), media: seen.media });
  log('← nhóm', g?.name || gid, '|', name, text.slice(0, 80), refs.length ? `(+${refs.length} ảnh/file)` : '');
  try {
    const r = await aiReply({ messages: t.hist.slice(-20), customer: { id: from, name, owner: isAdmin(from), group: g?.name || 'nhóm Zalo', kind: g?.vibe === 'on' ? 'relax' : 'khach', context: groupContext(gid), events: eventsFor(gid) } });
    if (r.off || !r.text) return;
    t.hist.push({ role: 'assistant', content: r.text });
    await send(gid, r.text, ThreadType.Group, msg.data);
    if (r.images?.length) await sendKbImages(gid, ThreadType.Group, r.images);
    if (r.files?.length) await sendKbFiles(gid, ThreadType.Group, r.files);
    event('nhom', `Đã trả lời ${name || 'ai đó'} ở "${g?.name || gid}"`, gid);
    log('→ nhóm', g?.name || gid, r.text.slice(0, 80).replace(/\n/g, ' '));
  } catch (e) { log('Lỗi trả lời nhóm', gid, e.message); event('loi', `Lỗi trả lời ở nhóm ${g?.name || gid}: ${e.message}`, gid); }
  finally { dropMedia(t.hist); }
}

export async function onMessage(msg) {
  if (Number(msg.data.ts) < started - 5000) return;
  if (msg.type === ThreadType.Group) return onGroup(msg);
  const ref = mediaRef(msg.data); let text = (ref ? ref.caption : contentText(msg.data)).trim();
  const threadId = msg.threadId, from = String(msg.data.uidFrom), name = msg.data.dName || '';
  const reply = t => send(threadId, t);
  if (msg.isSelf) {
    if (threadId === Z.ownId) { if (text.startsWith('/')) await reply(await command(text, Z.me || 'Hotline', Z.ownId)); return; }
    const t = T(threadId);
    if (text && t.sent.includes(text)) return;
    const h = Number(cfg().pauseH ?? 2);
    if (h > 0) { t.pauseUntil = Date.now() + h * 3600e3; log('Nhân viên nhắn tay với', threadId, '– bot tạm im', h, 'giờ'); }
    if (text) t.hist.push({ role: 'assistant', content: text });
    return;
  }
  if (ref) { // khách gửi ảnh/file: tải về, đọc, gộp với tin chữ gửi liền sau (chờ vài giây) rồi trả lời một lần
    const t = T(threadId); t.name = name; t.at = Date.now();
    const seen = await readRefs([ref]); t.pending.push(seen.text); t.media.push(...seen.media);
    clearTimeout(t.timer); t.timer = setTimeout(() => answer(threadId), DEBOUNCE_MS);
    log('←', name || threadId, ref.kind === 'image' ? '[ảnh]' : `[file ${ref.name}]`); return;
  }
  if (!text) return;
  if (/^\/dangky\b/i.test(text)) {
    const code = text.split(/\s+/)[1];
    if (isAdmin(from)) await reply('Bạn đã là người dạy bot. Gõ /huongdan để xem lệnh.');
    else if (!code) {
      const reqs = (D().state.adminReq ||= {}); reqs[from] = { uid: from, name, at: Date.now() }; save();
      await reply('Đã gửi yêu cầu làm người dạy bot. Chờ quản trị viên duyệt (trên trang quản trị, mục Kết nối Zalo) rồi gõ /huongdan.');
      event('khach', `YÊU CẦU làm người dạy bot: ${name} (${from})`);
    } else await reply('Hãy gửi yêu cầu bằng "/dangky" (không kèm mã); quản trị viên sẽ duyệt trên trang web.');
    return;
  }
  // "/day ..." không có dấu | : không bắt đúng cú pháp nữa, để bot tự hiểu chủ muốn dạy gì (kể cả "lịch trên", "cập nhật lại")
  let force = '';
  if (isAdmin(from) && /^\/day\b/i.test(text) && !text.includes('|')) {
    text = text.replace(/^\/day\s*/i, '').trim(); force = 'teach';
    if (!text) { await reply('Anh/chị cứ nhắn nội dung cần em ghi nhớ sau chữ /day, ví dụ: /day lịch học offline Hà Nội là Thứ 5 và Thứ 6. Hoặc nhắn thẳng không cần lệnh cũng được ạ.'); return; }
  }
  if (!force && text.startsWith('/') && isAdmin(from)) { await reply(await command(text, name, from)); return; }
  const dr = !force && isAdmin(from) && DRAFTS.get(from);
  if (dr && Date.now() - dr.at < 15 * 60e3 && !/(nhóm|group)/i.test(text)) {
    if (/^(thôi|huỷ|hủy|bỏ|không đăng)/i.test(text)) { DRAFTS.delete(from); await reply('Dạ em bỏ bản nháp rồi ạ.'); return; }
    await reply(await draftFor({ id: dr.groupId, name: dr.name }, `Bản nháp hiện tại:\n${dr.text}\nNgười dạy bot nhận xét/yêu cầu chỉnh: ${text}\nSoạn lại bản mới theo nhận xét.`, name, from)); return;
  }
  if (isAdmin(from)) {
    const th = T(threadId); th.name = name; th.at = Date.now();
    const route = await adminRoute(text, groupList().map(g => g.name), th.hist, { force, kb: kbList().filter(x => x.status === 'on') });
    if (force && route.action !== 'teach') { await reply('Em chưa hiểu cần ghi nhớ gì ạ. Anh/chị nói rõ giúp em, ví dụ: /day học phí khóa A là 5 triệu.'); return; }
    if (route.action === 'post') {
      const gs = (route.groups || []).map(n => findGroups(n)[0] || groupList().find(g => norm(g.name) === norm(n))).filter(Boolean);
      const body = String(route.text || '').trim();
      if (!gs.length || !body) { const ask = route.ask || 'Em chưa rõ nhóm nào hoặc nội dung gì. Anh/chị nói rõ tên nhóm giúp em, hoặc gõ /nhom để xem danh sách.'; th.hist.push({ role: 'user', content: text }, { role: 'assistant', content: ask }); await reply(ask); return; }
      if (gs.length > 10) { await reply('Nhiều quá (' + gs.length + ' nhóm). Đăng hàng loạt hãy dùng mục Bài đăng trên trang quản trị để có nhịp gửi an toàn ạ.'); return; }
      const done = [];
      for (const g of gs) { await send(g.id, body, ThreadType.Group); done.push(g.name); event('post', `${name} nhờ gửi vào ${g.name} qua Zalo`, g.id); if (gs.length > 1) await new Promise(r => setTimeout(r, 4000 + Math.random() * 4000)); }
      const msg = `Đã gửi vào ${done.map(n => '"' + n + '"').join(', ')}:\n\n${body}`;
      th.hist.push({ role: 'user', content: text }, { role: 'assistant', content: msg });
      await reply(msg); return;
    }
    if (route.action === 'teach' && route.answer) {
      const q = String(route.question || short(route.answer)).slice(0, 200), old = route.replace && D().kb[String(route.replace).trim()];
      const id = old ? old.id : 'z' + uid();
      putKb({ ...(old || {}), id, kind: route.kind === 'rule' ? 'rule' : (old?.kind || 'faq'), category: old?.category || (route.kind === 'rule' ? 'Quy tắc dạy qua Zalo' : 'Dạy qua Zalo'), question: old ? old.question : q, answer: String(route.answer), keywords: old?.keywords || '', status: 'on', priority: old?.priority || 0, src: old?.src || 'Zalo – ' + name, note: old ? 'Cập nhật qua Zalo bởi ' + name : undefined, prevAnswer: old ? old.answer : undefined, createdAt: old?.createdAt || Date.now() });
      const msg = `${old ? 'Đã CẬP NHẬT mục' : 'Đã ghi nhớ và dùng ngay, mã'} ${id}:\n"${old ? old.question : q}" → ${route.answer}\n\n${old ? 'Nội dung cũ đã được thay bằng nội dung mới.' : 'Thêm mới.'} Sai chỗ nào anh/chị cứ nhắn lại cách sửa, hoặc "/sua ${id} | nội dung đúng".`;
      th.hist.push({ role: 'user', content: text }, { role: 'assistant', content: msg });
      await reply(msg); return;
    }
  }
  const t = T(threadId); t.name = name; t.at = Date.now(); t.pending.push(text);
  clearTimeout(t.timer); t.timer = setTimeout(() => answer(threadId), DEBOUNCE_MS);
  log('←', name || threadId, text.slice(0, 80));
}
export { groupList, findGroups, draftFor };
