import { D, cfg, save, event, replaceAll, EMPTY } from './store.js';
import { Z, loginQR, cancelQr, logout, syncGroups, online, hasSession, connect, fillMemberNames } from './zalo.js';
import { aiReply, genPost, genVibe } from './ai.js';
import { saveImage, readImage, deleteImage, saveImageBuf, saveKbFile, gcKbFiles } from './images.js';
import { imageType, imageSize } from './media.js';
import { startLearn, saveLearn } from './learn.js';
import { usageInfo, setBalance } from './usage.js';
import { uid, cleanStyles, cleanMentions } from './util.js';
import { toPost, dropItem } from './fwd.js';

const COLS = ['kb', 'gaps', 'leads', 'bdays', 'occ'];
const bad = (m, status = 400) => Object.assign(new Error(m), { status });
const GFIELDS = { replyTag: ['on', 'off'], allowPost: ['on', 'off'], vibe: ['on', 'off'], fwdSource: ['on', 'off'], kind: ['khach', 'noibo'] };

const TRASH_DAYS = 30;
const allKb = () => [...Object.values(D().kb), ...Object.values(D().trash || {})]; // ảnh/file còn được dùng nếu mục nằm trong thùng rác
function sweepTrash() { const d = D(), t = d.trash || {}, gone = []; for (const [id, x] of Object.entries(t)) if (Date.now() - (x.deletedAt || 0) > TRASH_DAYS * 864e5) { gone.push(x); delete t[id]; } if (gone.length) { gcKbFiles(gone, allKb(), others()); save(); } }
const others = () => [...Object.values(D().posts), ...Object.values(D().fwd || {})];
const idOf = x => (x && x.id) || x;
function view() {
  const d = D(); sweepTrash();
  const groups = Object.values(d.groups).map(({ memberIds, ...g }) => g);
  const posts = Object.values(d.posts).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 400);
  return { trash: Object.values(d.trash || {}), kb: Object.values(d.kb), gaps: Object.values(d.gaps), leads: Object.values(d.leads), bdays: Object.values(d.bdays), occ: Object.values(d.occ || {}), fwd: Object.values(d.fwd || {}).sort((a, b) => b.at - a.at), groups, posts, cfg: d.cfg, adminReq: Object.values(d.state.adminReq || {}) };
}
const statusInfo = () => {
  const d = D(), gs = Object.values(d.groups).filter(g => !g.missing);
  return { zalo: { status: Z.status, me: Z.me, qr: Z.qr, scanned: Z.scanned, error: Z.error, since: Z.since, hasSession: hasSession() },
    groups: { total: gs.length, post: gs.filter(g => g.allowPost === 'on').length, vibe: gs.filter(g => g.vibe === 'on').length, noReply: gs.filter(g => g.replyTag === 'off').length, syncedAt: d.state.groupsAt || 0 },
    queue: Object.values(d.posts).filter(p => p.status === 'scheduled' || p.status === 'sending').length,
    botOn: cfg().botOn !== 'off', ai: usageInfo(), now: Date.now(), uptime: Math.round(process.uptime()) };
};

export const routes = {
  'GET /api/data': () => view(),
  'GET /api/status': () => statusInfo(),
  'GET /api/events': () => Object.values(D().events).sort((a, b) => b.at - a.at).slice(0, 200),
  'GET /api/export': () => { const { events, state, ...rest } = D(); return rest; },

  'POST /api/data': ({ body: b }) => {
    const d = D();
    switch (b.op) {
      case 'put': {
        if (!COLS.includes(b.col) || !b.item?.id) throw bad('Dữ liệu không hợp lệ'); if (b.col === 'leads' && d.leads[b.item.id]?.chat) b.item.chat = d.leads[b.item.id].chat; /* bot đang ghi thêm tin nhắn: không để bản cũ trên web ghi đè */
        const prev = b.col === 'kb' ? d.kb[b.item.id] : null; d[b.col][b.item.id] = b.item;
        if (prev) { const ni = new Set((b.item.images || []).map(idOf)), nf = new Set((b.item.files || []).map(idOf)); gcKbFiles([{ images: (prev.images || []).filter(i => !ni.has(idOf(i))), files: (prev.files || []).filter(f => !nf.has(idOf(f))) }], allKb(), others()); }
        break;
      }
      case 'bulk': { if (!COLS.includes(b.col) || !Array.isArray(b.items)) throw bad('Dữ liệu không hợp lệ'); for (const it of b.items) if (it?.id) d[b.col][it.id] = it; break; }
      case 'del': { if (!COLS.includes(b.col)) throw bad('Dữ liệu không hợp lệ'); const gone = d[b.col][b.id]; delete d[b.col][b.id]; if (b.col === 'kb' && gone) (d.trash ||= {})[gone.id] = { ...gone, deletedAt: Date.now() }; break; }
      case 'delMany': { // xóa nhiều mục một lúc (ví dụ cả đống bản nháp)
        if (!COLS.includes(b.col) || !Array.isArray(b.ids)) throw bad('Dữ liệu không hợp lệ');
        for (const id of b.ids.slice(0, 2000)) { const x = d[b.col][id]; if (x) { delete d[b.col][id]; if (b.col === 'kb') (d.trash ||= {})[id] = { ...x, deletedAt: Date.now() }; } }
        break;
      }
      case 'trashRestore': { // khôi phục từ thùng rác (giữ trạng thái cũ; nếu mã bị trùng thì tạo mã mới)
        for (const id of (Array.isArray(b.ids) ? b.ids : []).slice(0, 2000)) { const x = d.trash?.[id]; if (!x) continue; const { deletedAt, ...item } = x; delete d.trash[id]; if (d.kb[id]) item.id = uid(); item.updatedAt = Date.now(); d.kb[item.id] = item; }
        break;
      }
      case 'trashPurge': { // xóa hẳn (b.all = dọn sạch thùng rác); lúc này mới xóa ảnh/file đính kèm
        const ids = b.all ? Object.keys(d.trash || {}) : (Array.isArray(b.ids) ? b.ids : []).slice(0, 2000), gone = [];
        for (const id of ids) if (d.trash?.[id]) { gone.push(d.trash[id]); delete d.trash[id]; }
        gcKbFiles(gone, allKb(), others()); break;
      }
      case 'balance': { const v = Number(b.usd); if (!Number.isFinite(v) || v < 0 || v > 100000) throw bad('Số dư không hợp lệ'); setBalance(v); break; }
      case 'kbStatus': { // bật / chuyển nháp nhiều mục
        if (!Array.isArray(b.ids) || !['on', 'draft'].includes(b.status)) throw bad('Dữ liệu không hợp lệ');
        for (const id of b.ids.slice(0, 2000)) if (d.kb[id]) { d.kb[id].status = b.status; d.kb[id].updatedAt = Date.now(); } break;
      }
      case 'cfg': { d.cfg = { ...(b.cfg || {}), adminIds: d.cfg.adminIds || [] }; break; }
      case 'admin': { const u = String(b.uid || '').trim(); if (!/^\d{5,25}$/.test(u)) throw bad('uid không hợp lệ'); const s = new Set(d.cfg.adminIds || []); b.remove ? s.delete(u) : s.add(u); d.cfg.adminIds = [...s]; delete (d.state.adminReq ||= {})[u]; break; }
      case 'adminDismiss': { delete (d.state.adminReq ||= {})[String(b.uid)]; break; }
      case 'group': {
        const g = d.groups[b.id]; if (!g) throw bad('Không thấy nhóm', 404);
        for (const [k, v] of Object.entries(b.patch || {})) { if (GFIELDS[k]?.includes(v)) g[k] = v; else if (k === 'note') g.note = String(v).slice(0, 200); }
        break;
      }
      case 'groupBulk': {
        const ids = Array.isArray(b.ids) ? b.ids : []; const patch = {};
        for (const [k, v] of Object.entries(b.patch || {})) if (GFIELDS[k]?.includes(v)) patch[k] = v;
        for (const id of ids) if (d.groups[id]) Object.assign(d.groups[id], patch);
        break;
      }
      case 'import': { // nhập dữ liệu từ bản xuất của app cũ hoặc bản sao lưu
        const s = b.data || {}; const keep = { ...d };
        for (const c of ['kb', 'gaps', 'leads']) { const src = Array.isArray(s[c]) ? s[c] : Object.values(s[c] || {}); for (const it of src) if (it?.id) keep[c][it.id] = it; }
        if (s.cfg) keep.cfg = { ...s.cfg, adminIds: d.cfg.adminIds?.length ? d.cfg.adminIds : (s.cfg.adminIds || []) };
        replaceAll(keep); return view();
      }
      default: throw bad('Thao tác không hợp lệ');
    }
    save(); return view();
  },

  // ---- bài đăng ----
  'POST /api/post': ({ body: b }) => {
    const d = D(), now = Date.now();
    if (b.op === 'delete') { const p = d.posts[b.id]; if (p) { if (p.status === 'sending') throw bad('Bài đang được gửi, chờ xong rồi xóa'); delete d.posts[b.id]; } save(); return view(); }
    if (b.op === 'cancel') { const p = d.posts[b.id]; if (p && (p.status === 'scheduled' || p.status === 'sending')) { p.status = 'draft'; save(); } return view(); }
    if (b.op === 'retry') { const p = d.posts[b.id]; if (!p) throw bad('Không thấy bài', 404); for (const t of p.targets) if (t.status === 'error') { t.status = 'pending'; t.error = ''; } p.status = 'scheduled'; p.when = now; save(); return view(); }
    if (b.op === 'copy') { const p = d.posts[b.id]; if (!p) throw bad('Không thấy bài', 404); const id = 'p' + uid(); d.posts[id] = { ...p, id, title: p.title + ' (bản sao)', status: 'draft', targets: [], gids: p.gids || p.targets.map(t => t.gid), createdAt: now, when: 0, doneAt: 0 }; save(); return view(); }
    if (b.op !== 'save') throw bad('Thao tác không hợp lệ');
    const text = String(b.text || '').trim().slice(0, 6000), images = (b.images || []).slice(0, 9).map(x => ({ id: String(x.id), w: +x.w || 0, h: +x.h || 0 }));
    if (!text && !images.length) throw bad('Bài cần có chữ hoặc ảnh');
    const gids = [...new Set((b.gids || []).map(String))].filter(g => d.groups[g]);
    const old = b.id && d.posts[b.id];
    if (old && (old.status === 'sending' || old.status === 'done')) throw bad('Bài này đã gửi, hãy dùng "Nhân bản" để đăng lại');
    const id = old?.id || 'p' + uid(), schedule = b.action === 'schedule';
    if (schedule && !gids.length) throw bad('Chọn ít nhất một nhóm để đăng');
    const targets = gids.map(g => (old?.targets || []).find(t => t.gid === g && t.status === 'sent') || { gid: g, name: d.groups[g].name, status: 'pending' });
    const styles = cleanStyles(b.styles, text), mentions = Array.isArray(b.mentions) ? cleanMentions(b.mentions, text) : undefined;
    d.posts[id] = { id, title: String(b.title || '').trim().slice(0, 120) || text.slice(0, 40) || 'Bài đăng', text, styles, mentions, images, gids, targets, imgFirst: b.imgFirst !== false, files: old?.files || [],
      when: schedule ? Math.max(+b.when || now, schedule && !b.when ? now : 0) : 0, status: schedule ? 'scheduled' : 'draft', createdAt: old?.createdAt || now, updatedAt: now };
    if (schedule) event('post', `Lên lịch "${d.posts[id].title}" cho ${gids.length} nhóm`);
    save(); return view();
  },
  // ---- chuyển tiếp ----
  'POST /api/fwd': ({ body: b }) => {
    const d = D();
    if (b.op === 'del') { for (const id of [].concat(b.ids || b.id || [])) dropItem(String(id)); save(); return view(); }
    if (b.op === 'send') {
      const gids = [...new Set((b.gids || []).map(String))].filter(g => d.groups[g] && !d.groups[g].missing);
      if (!gids.length) throw bad('Chọn ít nhất một nhóm để chuyển tiếp');
      toPost((b.ids || []).map(String), gids); return view();
    }
    throw bad('Thao tác không hợp lệ');
  },
  'POST /api/gen': async ({ body: b }) => {
    if (b.kind === 'post') return { text: await genPost(b.brief || '') };
    if (b.kind === 'vibe') { const people = [{ name: 'Lan', uid: '' }]; return genVibe(String(b.sub), { group: 'FCER Relax', people, message: b.message || '' }); }
    throw bad('Loại không hợp lệ');
  },
  'POST /api/upload': ({ body: b }) => ({ id: saveImage(b.data) }),
  'POST /api/imgdel': ({ body: b }) => { const used = Object.values(D().posts).some(p => p.images?.some(i => i.id === b.id)) || Object.values(D().fwd || {}).some(f => f.images?.some(i => i.id === b.id)) || allKb().some(k => (k.images || []).some(i => idOf(i) === b.id)); if (!used) deleteImage(b.id); return {}; },
  // ---- nạp kiến thức: chữ + ảnh + file ----
  'POST /api/learn': async ({ body: b }) => startLearn(b),
  'POST /api/learn/save': ({ body: b }) => { const r = saveLearn(b); return { ...r, ...view() }; },
  'POST /api/kbfile': ({ body: b }) => { // đính kèm tay vào một mục kiến thức
    const buf = Buffer.from(String(b.data || '').replace(/^data:[^,]*,/, ''), 'base64'); if (!buf.length || buf.length > 25 * 1024 * 1024) throw bad('File rỗng hoặc quá lớn (tối đa 25MB)');
    const name = String(b.name || 'tep').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 120), t = imageType(buf);
    return t === 'image/jpeg' || t === 'image/png' ? { kind: 'image', ref: { id: saveImageBuf(buf), ...imageSize(buf) } } : { kind: 'file', ref: { id: saveKbFile(buf), name, size: buf.length } };
  },
  'GET /api/img': ({ url }) => { const buf = readImage(url.searchParams.get('id')); if (!buf) throw bad('Không thấy ảnh', 404); return { raw: buf, type: 'image/jpeg' }; },

  // ---- trả lời thử ----
  'POST /api/reply': async ({ body: b }) => {
    if (!Array.isArray(b.messages) || !b.messages.length) throw bad('Thiếu tin nhắn');
    return aiReply({ messages: b.messages, test: true, customer: b.customer || null });
  },

  // ---- Zalo ----
  'POST /api/zalo': async ({ body: b }) => {
    switch (b.action) {
      case 'login': if (Z.status !== 'online') loginQR(); return statusInfo();
      case 'cancel': cancelQr(); return statusInfo();
      case 'logout': logout(); return statusInfo();
      case 'reconnect': if (hasSession()) connect(); return statusInfo();
      case 'sync': { if (!online()) throw bad('Zalo chưa đăng nhập'); const r = await syncGroups(); return { ...statusInfo(), result: r, ...view() }; }
      case 'names': { if (!online()) throw bad('Zalo chưa đăng nhập'); const gs = Object.values(D().groups).filter(g => g.vibe === 'on'); for (const g of gs) await fillMemberNames(g.id); return { ok: true, members: Object.values(D().members).filter(m => gs.some(g => g.id === m.gid)).map(m => ({ gid: m.gid, uid: m.uid, name: m.name })) }; }
      default: throw bad('Thao tác không hợp lệ');
    }
  },
  'GET /api/members': ({ url }) => Object.values(D().members).filter(m => m.gid === url.searchParams.get('gid') && m.name).sort((a, b) => a.name.localeCompare(b.name, 'vi')),
};
