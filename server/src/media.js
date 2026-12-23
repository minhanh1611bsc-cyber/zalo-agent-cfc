// Đọc ảnh và file khách gửi để bot hiểu nội dung.
// Ảnh và PDF được đưa thẳng cho Claude xem; Word, Excel, PowerPoint, văn bản thì trích chữ ra rồi đưa dạng chữ.
import zlib from 'node:zlib';
import { log } from './util.js';

const MAX_DL = 12 * 1024 * 1024, MAX_IMG = 5 * 1024 * 1024, MAX_PDF = 10 * 1024 * 1024, MAX_TEXT = 12000, MAX_UNZIP = 25 * 1024 * 1024;
const jparse = s => { try { return typeof s === 'string' ? JSON.parse(s) : (s || {}); } catch { return {}; } };

// Tin này có phải ảnh/file không? Trả về {kind, url, name, caption} hoặc null.
export function mediaRef(data) {
  const c = data?.content, type = String(data?.msgType || '');
  if (!c || typeof c !== 'object') return null;
  const p = jparse(c.params);
  // Ảnh/file: theo loại tin, hoặc (phòng khi Zalo đổi tên loại, nhất là ảnh có chú thích) theo hình dạng dữ liệu
  let kind = /photo|image/i.test(type) ? 'image' : /file/i.test(type) ? 'file' : '';
  if (!kind && !/link|recommend|sticker|gif|video|voice|card|todo|poll|note/i.test(type)) {
    if (p.hd || p.rawUrl || (p.width && p.height) || /^image\//i.test(String(c.type || ''))) kind = 'image';
    else if (p.fileName || p.fileSize || /^https?:\/\/[^ ]*(\/file|download)/i.test(String(c.href || '')) && p.fileSize) kind = 'file';
  }
  if (!kind) return null;
  let url = String(p.hd || p.rawUrl || c.href || c.normalUrl || '');
  if (/^http:\/\//i.test(url)) url = 'https://' + url.slice(7);
  if (!/^https:\/\//i.test(url)) { log('Tin', type || '?', 'trông như ảnh/file nhưng không có đường dẫn tải; các trường:', Object.keys(c).join(','), '| params:', Object.keys(p).join(',')); return null; }
  const name = String(c.title || p.fileName || '').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 120);
  return { kind, url, name: kind === 'file' ? (name || 'tep') : '', caption: kind === 'image' ? String(c.title || '').trim() : '' };
}

async function download(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error('tải lỗi ' + r.status);
  if ((+r.headers.get('content-length') || 0) > MAX_DL) throw new Error('file quá lớn');
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > MAX_DL) throw new Error('file quá lớn');
  return buf;
}

function imageType(b) {
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e) return 'image/png';
  if (b.toString('latin1', 0, 4) === 'GIF8') return 'image/gif';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return '';
}

// ---- đọc file zip (docx, xlsx, pptx) bằng zlib có sẵn của Node, không cần thư viện ngoài ----
export function unzip(buf) {
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('không phải file zip');
  const n = buf.readUInt16LE(e + 10); let p = buf.readUInt32LE(e + 16);
  const ent = new Map();
  for (let i = 0; i < n && p + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const nl = buf.readUInt16LE(p + 28), el = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32);
    ent.set(buf.toString('utf8', p + 46, p + 46 + nl), { method: buf.readUInt16LE(p + 10), csize: buf.readUInt32LE(p + 20), usize: buf.readUInt32LE(p + 24), lho: buf.readUInt32LE(p + 42) });
    p += 46 + nl + el + cl;
  }
  const read = name => {
    const x = ent.get(name); if (!x) return null;
    if (x.usize > MAX_UNZIP) throw new Error('bên trong file quá lớn');
    const s = x.lho + 30 + buf.readUInt16LE(x.lho + 26) + buf.readUInt16LE(x.lho + 28), raw = buf.subarray(s, s + x.csize);
    return (x.method === 0 ? raw : zlib.inflateRawSync(raw, { maxOutputLength: MAX_UNZIP })).toString('utf8');
  };
  return { names: [...ent.keys()], read };
}
const unesc = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, '&');
const strip = s => unesc(s.replace(/<[^>]+>/g, ''));

export function docxText(z) {
  const x = z.read('word/document.xml'); if (!x) throw new Error('thiếu nội dung Word');
  return unesc(x.replace(/<w:tab\/>/g, '\t').replace(/<w:br[^>]*\/>/g, '\n').replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '')).replace(/\n{3,}/g, '\n\n').trim();
}
export function xlsxText(z) {
  const ss = (z.read('xl/sharedStrings.xml') || '').match(/<si>[\s\S]*?<\/si>/g) || [];
  const strings = ss.map(s => (s.match(/<t[^>]*>[\s\S]*?<\/t>/g) || []).map(strip).join(''));
  const wb = z.read('xl/workbook.xml') || '', sheetNames = [...wb.matchAll(/<sheet [^>]*name="([^"]*)"/g)].map(m => unesc(m[1]));
  const files = z.names.filter(n => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((a, b) => parseInt(a.match(/\d+/)[0]) - parseInt(b.match(/\d+/)[0])).slice(0, 4);
  const out = [];
  files.forEach((f, i) => {
    const rows = [];
    for (const r of (z.read(f) || '').matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
      const cells = [];
      for (const c of r[1].matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const t = /t="(\w+)"/.exec(c[1])?.[1], body = c[2] || '', v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
        let val = t === 's' ? strings[+v] : t === 'inlineStr' ? strip(body) : v != null ? unesc(v) : '';
        if (val) cells.push(String(val).trim());
      }
      if (cells.length) rows.push(cells.join(' | '));
      if (rows.length >= 300) break;
    }
    if (rows.length) out.push(`[Trang tính: ${sheetNames[i] || i + 1}]\n` + rows.join('\n'));
  });
  return out.join('\n\n');
}
export function pptxText(z) {
  const slides = z.names.filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => parseInt(a.match(/\d+/)[0]) - parseInt(b.match(/\d+/)[0])).slice(0, 60);
  return slides.map((n, i) => `[Slide ${i + 1}]\n` + (z.read(n).match(/<a:t>[\s\S]*?<\/a:t>/g) || []).map(strip).join('\n')).join('\n\n');
}

const clip = s => (s.length > MAX_TEXT ? s.slice(0, MAX_TEXT) + '\n… (còn tiếp, bot chỉ đọc phần đầu)' : s);

// Đọc nội dung một file đã có sẵn trong bộ nhớ (ảnh, PDF, Word, Excel, PowerPoint, văn bản).
// Trả về { blocks, text, note, error }: error có chữ nghĩa là không đọc được.
export function readBuffer(name, buf, kind = 'file') {
  const label = kind === 'image' ? 'ảnh' : `file "${name}"`;
  const fail = why => ({ blocks: [], text: '', note: `[Người nhắn gửi ${label} nhưng bot không đọc được (${why})]`, error: why });
  try {
    if (kind === 'image') {
      const mt = imageType(buf); if (!mt) return fail('định dạng ảnh lạ');
      if (buf.length > MAX_IMG) return fail('ảnh quá nặng');
      return { blocks: [{ type: 'image', source: { type: 'base64', media_type: mt, data: buf.toString('base64') } }], text: '', note: '[Người nhắn gửi kèm một ảnh]' };
    }
    const ext = (name.match(/\.([A-Za-z0-9]{1,8})$/)?.[1] || '').toLowerCase(), head = buf.toString('latin1', 0, 5);
    const note = `[Người nhắn gửi file "${name}"]`;
    const img = imageType(buf);
    if (img && buf.length <= MAX_IMG) return { blocks: [{ type: 'image', source: { type: 'base64', media_type: img, data: buf.toString('base64') } }], text: '', note };
    if (ext === 'pdf' || head.startsWith('%PDF')) {
      if (buf.length > MAX_PDF) return fail('PDF quá nặng, tối đa 10MB');
      return { blocks: [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: buf.toString('base64') } }], text: '', note };
    }
    let text = '';
    if (['docx', 'xlsx', 'pptx'].includes(ext)) { const z = unzip(buf); text = ext === 'docx' ? docxText(z) : ext === 'xlsx' ? xlsxText(z) : pptxText(z); }
    else if (['txt', 'csv', 'md', 'json', 'tsv', 'log'].includes(ext)) text = buf.toString('utf8');
    else return fail(`chưa hỗ trợ loại .${ext || 'không rõ'}`);
    text = text.trim();
    if (!text) return fail('file không có chữ đọc được');
    return { blocks: [], text: kind === 'full' ? text : clip(text), note };
  } catch (e) { return fail(e.message); }
}
export { imageType };
// Kích thước ảnh JPEG/PNG (để gửi Zalo đúng khung)
export function imageSize(b) {
  try {
    if (b[0] === 0x89 && b[1] === 0x50) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
    if (b[0] === 0xff && b[1] === 0xd8) { let p = 2; while (p < b.length - 9) { if (b[p] !== 0xff) { p++; continue; } const m = b[p + 1]; if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { h: b.readUInt16BE(p + 5), w: b.readUInt16BE(p + 7) }; p += 2 + b.readUInt16BE(p + 2); } }
  } catch {}
  return { w: 0, h: 0 };
}

// Tải và đọc. Không bao giờ ném lỗi: nếu không đọc được thì trả ghi chú để bot nói thật với khách.
// Trả về { blocks: [khối ảnh/PDF cho Claude], text: chữ trích từ file, note: dòng mô tả }
export async function loadMedia(ref) {
  const label = ref.kind === 'image' ? 'ảnh' : `file "${ref.name}"`;
  let buf;
  try { buf = await download(ref.url); } catch (e) { log('Không đọc được', label, '-', e.message); return { blocks: [], text: '', note: `[Người nhắn gửi ${label} nhưng bot không đọc được (${e.message})]` }; }
  const r = readBuffer(ref.name || '', buf, ref.kind);
  if (r.error) log('Không đọc được', label, '-', r.error);
  return r;
}
