// Ảnh lưu trên đĩa (data/img/<id>.jpg); trang web đã nén ảnh trước khi tải lên.
import fs from 'node:fs';
import path from 'node:path';
import { IMG_DIR } from './store.js';
import { uid } from './util.js';

const okId = id => /^[a-z0-9]{6,24}$/i.test(String(id));
export function saveImage(b64) {
  const buf = Buffer.from(String(b64).replace(/^data:image\/\w+;base64,/, ''), 'base64');
  if (buf.length < 100 || buf.length > 8 * 1024 * 1024) throw Object.assign(new Error('Ảnh không hợp lệ hoặc quá lớn (tối đa 8MB)'), { status: 400 });
  const isJpg = buf[0] === 0xff && buf[1] === 0xd8, isPng = buf[0] === 0x89 && buf[1] === 0x50;
  if (!isJpg && !isPng) throw Object.assign(new Error('Chỉ nhận ảnh JPG hoặc PNG'), { status: 400 });
  const id = 'i' + uid();
  fs.writeFileSync(path.join(IMG_DIR, id + '.jpg'), buf);
  return id;
}
export const readImage = id => okId(id) && fs.existsSync(path.join(IMG_DIR, id + '.jpg')) ? fs.readFileSync(path.join(IMG_DIR, id + '.jpg')) : null;
export function deleteImage(id) { if (okId(id)) try { fs.unlinkSync(path.join(IMG_DIR, id + '.jpg')); } catch {} }
// [{id,w,h}] -> [{data,w,h}] (bỏ ảnh đã mất)
export const loadImages = list => (list || []).map(x => { const data = readImage(x.id || x); return data ? { data, w: x.w, h: x.h } : null; }).filter(Boolean);

// ---- File đính kèm của kiến thức (PDF, Word, Excel…): data/kbf/<id> ----
import { DATA_DIR } from './store.js';
const KBF_DIR = path.join(DATA_DIR, 'kbf');
fs.mkdirSync(KBF_DIR, { recursive: true });
export function saveKbFile(buf) { const id = 'k' + uid(); fs.writeFileSync(path.join(KBF_DIR, id), buf); return id; }
export const readKbFile = id => okId(id) && fs.existsSync(path.join(KBF_DIR, id)) ? fs.readFileSync(path.join(KBF_DIR, id)) : null;
export function deleteKbFile(id) { if (okId(id)) try { fs.unlinkSync(path.join(KBF_DIR, id)); } catch {} }
// Ảnh và file của một mục kiến thức không còn mục nào dùng thì xóa khỏi đĩa
export function gcKbFiles(removed, kbAll, others = []) {
  const idOf = x => (x && x.id) || x;
  const keepImg = new Set([...kbAll.flatMap(k => (k.images || []).map(idOf)), ...others.flatMap(o => (o.images || []).map(idOf))]);
  const keepFile = new Set(kbAll.flatMap(k => (k.files || []).map(idOf)));
  for (const k of removed) { for (const i of k.images || []) if (!keepImg.has(idOf(i))) deleteImage(idOf(i)); for (const f of k.files || []) if (!keepFile.has(idOf(f))) deleteKbFile(idOf(f)); }
}
// Lưu ảnh JPG/PNG đã ở trong bộ nhớ (không qua base64)
export function saveImageBuf(buf) { const id = 'i' + uid(); fs.writeFileSync(path.join(IMG_DIR, id + '.jpg'), buf); return id; }
