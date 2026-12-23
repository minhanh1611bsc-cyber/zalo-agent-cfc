// Nạp kiến thức bằng cách "nhắn cho bot như nhắn người thật": chữ + ảnh + file → bot đọc, gom theo chủ đề, đối chiếu cái cũ, chủ xem lại rồi mới lưu.
import { D, save } from './store.js';
import { readBuffer, imageSize, imageType } from './media.js';
import { aiLearn } from './ai.js';
import { saveImageBuf, saveKbFile, gcKbFiles } from './images.js';
import { uid, vn } from './util.js';

const bad = (m, status = 400) => Object.assign(new Error(m), { status });
const STAGE = new Map(); // token -> { at, files: [{ name, buf, img }] }
const MAX_FILES = 10, MAX_FILE = 12 * 1024 * 1024, CHUNK = 14000, MAX_CHUNKS = 8;
const clean = () => { for (const [k, v] of STAGE) if (Date.now() - v.at > 40 * 60e3) STAGE.delete(k); };

const decode = f => { const b = Buffer.from(String(f?.data || '').replace(/^data:[^,]*,/, ''), 'base64'); if (!b.length) throw bad(`File "${f?.name || '?'}" bị rỗng`); if (b.length > MAX_FILE) throw bad(`File "${f.name}" quá lớn (tối đa 12MB)`); return b; };
const isSendImg = buf => { const t = imageType(buf); return t === 'image/jpeg' || t === 'image/png'; };

function chunks(text) {
  const out = []; let cur = '';
  for (const para of text.split(/\n{2,}/)) {
    for (let p = para; p.length; ) { // đoạn quá dài thì cắt theo dòng/độ dài
      const take = p.length > CHUNK ? (p.lastIndexOf('\n', CHUNK) > CHUNK / 2 ? p.lastIndexOf('\n', CHUNK) : CHUNK) : p.length;
      const piece = p.slice(0, take); p = p.slice(take).replace(/^\n/, '');
      if (cur && cur.length + piece.length + 2 > CHUNK) { out.push(cur); cur = ''; }
      cur += (cur ? '\n\n' : '') + piece;
    }
  }
  if (cur.trim()) out.push(cur); return out;
}

export async function startLearn(b) {
  clean();
  const text = String(b.text || '').trim().slice(0, 300000), raw = Array.isArray(b.files) ? b.files.slice(0, MAX_FILES) : [];
  if (!text && !raw.length) throw bad('Bạn chưa gõ gì hoặc chưa đính kèm gì');
  const files = [], blocks = [], skipped = []; let body = text;
  for (const f of raw) {
    const name = String(f.name || 'tep').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 120), buf = decode(f), img = !!imageType(buf);
    const r = readBuffer(name, buf, img ? 'image' : 'full');
    files.push({ name, buf, img: isSendImg(buf), size: buf.length, readable: !r.error });
    if (r.error) skipped.push({ name, why: r.error });
    if (r.text) body += `\n\n=== Nội dung file "${name}" ===\n${r.text}`;
    if (r.blocks.length && blocks.length < 6) blocks.push(...r.blocks.map(x => x));
  }
  if (!body.trim() && !blocks.length) throw bad('Không đọc được nội dung nào: ' + skipped.map(s => `${s.name} (${s.why})`).join('; '));
  const parts = chunks(body.trim() || '(xem ảnh/file đính kèm)');
  if (parts.length > MAX_CHUNKS) throw bad('Tài liệu quá dài (hơn khoảng 100 nghìn chữ). Bạn chia thành vài phần rồi nạp từng phần nhé');
  const fileNames = files.map(f => f.name), all = []; let note = '';
  for (let i = 0; i < parts.length; i++) {
    const r = await aiLearn({ blocks: i === 0 ? blocks : [], text: parts[i], fileNames, part: parts.length > 1 ? `Phần ${i + 1}/${parts.length} của tài liệu` : '' });
    all.push(...r.items); if (r.note) note = r.note;
  }
  const merged = []; // hai phần cùng cập nhật một mục → ghép lại
  for (const it of all) { const same = it.action === 'update' && merged.find(m => m.action === 'update' && m.id === it.id); if (same) { same.answer += '\n' + it.answer; same.files = [...new Set([...same.files, ...it.files])]; } else merged.push(it); }
  const kb = D().kb, items = merged.map(it => ({ ...it, old: it.action === 'update' ? { question: kb[it.id].question, answer: kb[it.id].answer } : null }));
  const token = uid(); STAGE.set(token, { at: Date.now(), files });
  return { token, items, note, files: files.map(f => ({ name: f.name, size: f.size, image: f.img, readable: f.readable })), skipped };
}

const s = (v, n) => String(v ?? '').trim().slice(0, n);
export function saveLearn(b) {
  const d = D(), stage = STAGE.get(String(b.token || '')), list = Array.isArray(b.items) ? b.items.slice(0, 200) : [];
  if (!list.length) throw bad('Không có mục nào để lưu');
  if (list.some(x => x.files?.length) && !stage) throw bad('Phiên nạp này đã hết hạn (quá 40 phút), bạn nạp lại giúp mình nhé');
  const cache = new Map(), now = Date.now(); let nNew = 0, nUpd = 0;
  const persist = i => {
    if (cache.has(i)) return cache.get(i);
    const f = stage.files[i]; if (!f) return null;
    const r = f.img ? { kind: 'image', ref: { id: saveImageBuf(f.buf), ...imageSize(f.buf) } } : { kind: 'file', ref: { id: saveKbFile(f.buf), name: f.name, size: f.size } };
    cache.set(i, r); return r;
  };
  for (const x of list) {
    const q = s(x.question, 200), a = s(x.answer, 12000); if (!q || !a) continue;
    const old = x.action === 'update' ? d.kb[String(x.id)] : null;
    const item = { ...(old || { id: uid(), createdAt: now, priority: 0, src: 'Nạp ngày ' + (v => `${v.d}/${v.m}/${v.y}`)(vn()) }), kind: ['faq', 'info', 'script', 'rule'].includes(x.kind) ? x.kind : (old?.kind || 'faq'), category: s(x.category, 60), question: q, answer: a, keywords: s(x.keywords, 300), status: 'on', updatedAt: now };
    if (old && old.answer !== a) item.oldAnswer = old.answer;
    for (const i of [...new Set((x.files || []).map(Number))]) { const r = persist(i); if (!r) continue; const key = r.kind === 'image' ? 'images' : 'files'; item[key] = [...(item[key] || []), r.ref]; }
    d.kb[item.id] = item; old ? nUpd++ : nNew++;
  }
  save(); STAGE.delete(String(b.token || ''));
  return { created: nNew, updated: nUpd };
}
export { gcKbFiles };
