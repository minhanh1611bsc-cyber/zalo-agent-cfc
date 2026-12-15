export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const rand = (a, b) => a + Math.random() * (b - a);
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
export const log = (...a) => console.log(new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }), ...a);

// Giờ Việt Nam (máy chủ có thể đặt múi giờ UTC)
export function vn(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23',
  }).formatToParts(d).map(x => [x.type, x.value]));
  const dow = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[p.weekday];
  const hh = +p.hour, mm = +p.minute;
  return { y: +p.year, m: +p.month, d: +p.day, hh, mm, min: hh * 60 + mm, dow, date: `${p.year}-${p.month}-${p.day}` };
}
// "07:50" -> 470 phút; sai định dạng -> null
export const hm = s => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '').trim()); return m ? Math.min(+m[1], 23) * 60 + Math.min(+m[2], 59) : null; };
export const hash = s => { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
export const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/\s+/g, ' ').trim();
export const DOW = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];

// Ngày lễ/dịp đặc biệt (dương lịch cố định + mùng 1 Tết âm lịch các năm tới)
const FIXED = { '1-1': 'Tết Dương lịch', '14-2': 'Valentine', '8-3': 'Quốc tế Phụ nữ 8/3', '30-4': 'Giải phóng miền Nam 30/4', '1-5': 'Quốc tế Lao động 1/5', '1-6': 'Quốc tế Thiếu nhi 1/6', '2-9': 'Quốc khánh 2/9', '20-10': 'Phụ nữ Việt Nam 20/10', '20-11': 'Nhà giáo Việt Nam 20/11', '24-12': 'đêm Giáng sinh', '25-12': 'Giáng sinh', '31-12': 'đêm giao thừa dương lịch' };
const TET = { 2027: '2027-02-06', 2028: '2028-01-26', 2029: '2029-02-13', 2030: '2030-02-03' }; // mùng 1 Tết
export function special(t = vn()) {
  const out = [];
  if (FIXED[`${t.d}-${t.m}`]) out.push(FIXED[`${t.d}-${t.m}`]);
  const tet = TET[t.y] || TET[t.y + 1];
  if (tet) {
    const diff = Math.round((Date.UTC(...tet.split('-').map((n, i) => i === 1 ? +n - 1 : +n)) - Date.UTC(t.y, t.m - 1, t.d)) / 864e5);
    if (diff === 0) out.push('mùng 1 Tết Nguyên đán'); else if (diff === 1) out.push('giao thừa Tết Nguyên đán');
    else if (diff < 0 && diff >= -3) out.push(`mùng ${1 - diff} Tết`); else if (diff > 1 && diff <= 10) out.push(`còn ${diff} ngày nữa là Tết`);
  }
  return out.join(', ');
}

// ---- Bài đăng có định dạng (đậm, nghiêng, màu…) và tag @All thật ----
// Các kiểu Zalo hỗ trợ (zca-js TextStyle): b i u s, 4 màu, chữ nhỏ/lớn
export const ST_OK = new Set(['b', 'i', 'u', 's', 'c_db342e', 'c_f27806', 'c_f7b503', 'c_15a85f', 'f_13', 'f_18']);
export function cleanStyles(arr, text) {
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const x of arr.slice(0, 600)) {
    const start = Math.floor(+x?.start), len = Math.floor(+x?.len);
    if (!ST_OK.has(x?.st) || !(start >= 0) || !(len > 0) || start >= text.length) continue;
    out.push({ start, len: Math.min(len, text.length - start), st: x.st });
  }
  return out;
}
// Chỉ nhận tag @All (uid "-1"); chữ tại vị trí đó phải đúng là @All
export function cleanMentions(arr, text) {
  if (!Array.isArray(arr)) return [];
  return arr.slice(0, 20).map(m => ({ pos: Math.floor(+m?.pos), len: Math.floor(+m?.len), uid: String(m?.uid) }))
    .filter(m => m.uid === '-1' && m.pos >= 0 && /^@all$/i.test(text.slice(m.pos, m.pos + m.len)));
}
// Bài cũ chỉ có chữ "@All" thường: tự nhận ra để vẫn tag thật được
export function detectAll(text) {
  const out = [], re = /(^|[\s(])(@all)(?![\p{L}\p{N}_])/giu; let m;
  while ((m = re.exec(String(text || '')))) out.push({ pos: m.index + m[1].length, len: 4, uid: '-1' });
  return out;
}
// Zalo nhận tối đa ~2000 ký tự/tin: cắt (ưu tiên ở xuống dòng), giữ đúng vị trí định dạng và tag
export function buildChunks(text, styles = [], mentions = [], max = 1900) {
  const out = []; let s = 0;
  while (s < text.length) {
    let e = Math.min(s + max, text.length);
    if (e < text.length) { const nl = text.lastIndexOf('\n', e - 1); if (nl > s + 800) e = nl + 1; }
    out.push({
      msg: text.slice(s, e),
      styles: styles.map(x => { const a = Math.max(x.start, s), b = Math.min(x.start + x.len, e); return { ...x, start: a - s, len: b - a }; }).filter(x => x.len > 0),
      mentions: mentions.filter(m => m.pos >= s && m.pos + m.len <= e).map(m => ({ ...m, pos: m.pos - s })),
    });
    s = e;
  }
  return out;
}
