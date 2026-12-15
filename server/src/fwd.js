// Chuyển tiếp: bắt các tin (chữ có định dạng, ảnh, file) trong "nhóm nguồn" rồi gửi sang nhóm khác như một bài đăng.
// Tin được lưu lại để chọn trong trang web; khi chuyển tiếp thì đi qua hàng đợi đăng bài (nghỉ giữa các nhóm, giới hạn mỗi ngày).
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, IMG_DIR, D, save, event } from './store.js';
import { cleanStyles, cleanMentions, uid, log } from './util.js';

export const FWD_DIR = path.join(DATA_DIR, 'fwd');
fs.mkdirSync(FWD_DIR, { recursive: true });
const MAX_ITEMS = 80, KEEP_MS = 4 * 864e5, MAX_BYTES = 20 * 1024 * 1024, ALBUM_MS = 25e3;
const okId = id => /^[a-z0-9]{6,24}$/i.test(String(id));

// ---- đọc định dạng chữ từ tin gốc (Zalo gửi kèm dưới dạng JSON, tên trường có thể khác nhau nên dò tìm) ----
const COLORS = new Set(['c_db342e', 'c_f27806', 'c_f7b503', 'c_15a85f']);
function scan(v, d = 0) {
  if (v == null || d > 5) return null;
  if (typeof v === 'string') {
    if (v.length < 30000 && /^\s*[[{]/.test(v)) { try { return scan(JSON.parse(v), d + 1); } catch { /* không phải JSON */ } }
    return null;
  }
  if (Array.isArray(v)) {
    if (v.length && v.every(x => x && typeof x === 'object' && 'st' in x && ('start' in x || 'len' in x))) return v;
    for (const x of v) { const r = scan(x, d + 1); if (r) return r; }
    return null;
  }
  if (typeof v === 'object') {
    if (Array.isArray(v.styles)) { const r = scan(v.styles, d + 1); if (r) return r; }
    for (const k of Object.keys(v)) { if (k === 'content' || k === 'mentions') continue; const r = scan(v[k], d + 1); if (r) return r; }
  }
  return null;
}
export function readStyles(data, text) {
  const raw = scan(data); if (!raw) return [];
  const mapped = raw.map(x => ({ start: +x.start, len: +x.len, st: String(x.st) })).filter(x => !x.st.startsWith('c_') || COLORS.has(x.st));
  return cleanStyles(mapped, text);
}
// Tag cả nhóm (@All): Zalo ghi uid -1 hoặc type 1
export function readMentions(data, text) {
  const ms = (data.mentions || []).filter(m => String(m.uid) === '-1' || m.type === 1).map(m => ({ pos: +m.pos, len: +m.len, uid: '-1' }));
  return cleanMentions(ms, text);
}

// ---- kích thước ảnh (Zalo cần width/height khi gửi ảnh) ----
export function imgSize(b) {
  try {
    if (b[0] === 0x89 && b[1] === 0x50) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
    if (b[0] === 0xff && b[1] === 0xd8) {
      let i = 2;
      while (i + 9 < b.length) {
        if (b[i] !== 0xff) { i++; continue; }
        const m = b[i + 1];
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
        i += 2 + b.readUInt16BE(i + 2);
      }
    }
  } catch { /* hỏng */ }
  return null;
}
const isJpg = b => b[0] === 0xff && b[1] === 0xd8, isPng = b => b[0] === 0x89 && b[1] === 0x50;

async function download(url) {
  if (!/^https:\/\//i.test(url)) throw new Error('đường dẫn không an toàn');
  const r = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error('tải lỗi ' + r.status);
  const len = +r.headers.get('content-length') || 0;
  if (len > MAX_BYTES) throw new Error('file quá lớn (>20MB)');
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > MAX_BYTES) throw new Error('file quá lớn (>20MB)');
  return buf;
}
const jparse = s => { try { return typeof s === 'string' ? JSON.parse(s) : (s || {}); } catch { return {}; } };

// ---- bắt tin trong nhóm nguồn ----
export async function capture(msg) {
  const d = D(), data = msg.data, gid = msg.threadId, g = d.groups[gid];
  const c = data.content, type = String(data.msgType || '');
  const item = { id: 'f' + uid(), gid, gname: g?.name || gid, from: String(data.uidFrom), name: data.dName || '', at: Date.now(), text: '', styles: [], mentions: [], images: [], files: [], kind: 'text' };
  if (typeof c === 'string') {
    item.text = c.trim();
    if (item.text.length < 15) return; // bỏ tin ngắn kiểu "ok", "dạ"
    const lead = c.length - c.trimStart().length;
    if (!lead) { item.styles = readStyles(data, item.text); item.mentions = readMentions(data, item.text); }
  } else if (c && typeof c === 'object') {
    const p = jparse(c.params);
    const url = String(p.hd || c.href || c.normalUrl || '');
    if (/photo/i.test(type)) {
      item.kind = 'photo'; item.text = String(c.title || '').trim();
      const buf = await download(url);
      if (!isJpg(buf) && !isPng(buf)) throw new Error('ảnh không phải JPG/PNG');
      const sz = imgSize(buf) || { w: +p.width || 0, h: +p.height || 0 }, id = 'i' + uid();
      fs.writeFileSync(path.join(IMG_DIR, id + '.jpg'), buf);
      item.images.push({ id, w: sz.w, h: sz.h });
      // Nhiều ảnh gửi liền một lúc = một album: gộp vào cùng một mục
      const prev = Object.values(d.fwd).sort((a, b) => b.at - a.at)[0];
      if (prev && prev.gid === gid && prev.from === item.from && prev.kind === 'photo' && !item.text && item.at - prev.at < ALBUM_MS && prev.images.length < 9) { prev.images.push(item.images[0]); prev.at = item.at; save(); return; }
    } else if (/file/i.test(type)) {
      item.kind = 'file';
      const name = String(c.title || p.fileName || 'tep').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 120);
      if (!/\.[A-Za-z0-9]{1,8}$/.test(name)) throw new Error('file không có đuôi tên');
      const buf = await download(url), id = 'x' + uid();
      fs.writeFileSync(path.join(FWD_DIR, id), buf);
      item.files.push({ id, name, size: buf.length });
    } else {
      if (type) log('Chuyển tiếp: bỏ qua loại tin', type);
      return;
    }
  } else return;
  d.fwd[item.id] = item;
  prune(); save();
  log('Chuyển tiếp: đã lưu tin', item.kind, 'từ', item.gname, item.styles.length ? `(giữ ${item.styles.length} kiểu chữ)` : '');
}

const used = (kind, id) => Object.values(D().posts).some(p => (p[kind] || []).some(x => x.id === id));
export function dropItem(id) {
  const it = D().fwd[id]; if (!it) return;
  for (const im of it.images) if (okId(im.id) && !used('images', im.id)) try { fs.unlinkSync(path.join(IMG_DIR, im.id + '.jpg')); } catch {}
  for (const f of it.files) if (okId(f.id) && !used('files', f.id)) try { fs.unlinkSync(path.join(FWD_DIR, f.id)); } catch {}
  delete D().fwd[id];
}
export function prune() {
  const all = Object.values(D().fwd).sort((a, b) => b.at - a.at), now = Date.now();
  all.forEach((it, i) => { if (i >= MAX_ITEMS || now - it.at > KEEP_MS) dropItem(it.id); });
}
export const readFile = id => okId(id) && fs.existsSync(path.join(FWD_DIR, id)) ? fs.readFileSync(path.join(FWD_DIR, id)) : null;
export const loadFiles = list => (list || []).map(f => { const data = readFile(f.id); return data ? { data, name: f.name } : null; }).filter(Boolean);

// ---- ghép các tin đã chọn thành một bài đăng (đúng thứ tự thời gian: ảnh rồi chữ) ----
export function toPost(ids, gids) {
  const d = D(), items = ids.map(i => d.fwd[i]).filter(Boolean).sort((a, b) => a.at - b.at);
  if (!items.length) throw Object.assign(new Error('Chưa chọn tin nào để chuyển tiếp'), { status: 400 });
  let text = '', styles = [], mentions = [];
  const images = [], files = [];
  for (const it of items) {
    if (it.text) {
      const off = text ? text.length + 2 : 0;
      text += (text ? '\n\n' : '') + it.text;
      styles.push(...it.styles.map(s => ({ ...s, start: s.start + off })));
      mentions.push(...it.mentions.map(m => ({ ...m, pos: m.pos + off })));
    }
    images.push(...it.images); files.push(...it.files);
  }
  if (images.length > 9) throw Object.assign(new Error('Tối đa 9 ảnh mỗi lần chuyển tiếp'), { status: 400 });
  const id = 'p' + uid(), now = Date.now(), from = items[0];
  const targets = gids.map(g => ({ gid: g, name: d.groups[g].name, status: 'pending' }));
  d.posts[id] = { id, title: ('Chuyển tiếp: ' + (text || from.files[0]?.name || 'ảnh từ ' + from.gname)).replace(/\s+/g, ' ').slice(0, 80), text, styles, mentions, images, files, imgFirst: true, gids, targets, when: now, status: 'scheduled', fromFwd: true, createdAt: now, updatedAt: now };
  event('post', `Chuyển tiếp tin từ "${from.gname}" sang ${gids.length} nhóm`);
  save();
  return d.posts[id];
}
