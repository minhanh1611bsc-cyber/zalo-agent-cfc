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
