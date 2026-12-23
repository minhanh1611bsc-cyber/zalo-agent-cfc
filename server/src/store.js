// Kho dữ liệu: một file JSON trên đĩa, ghi nguyên tử (ghi file tạm rồi đổi tên), có bản .bak và sao lưu mỗi ngày.
import fs from 'node:fs';
import path from 'node:path';
import { DEF, OPS } from './defaults.js';

export const DATA_DIR = path.resolve(process.env.DATA_DIR || 'data');
export const IMG_DIR = path.join(DATA_DIR, 'img');
const BAK_DIR = path.join(DATA_DIR, 'backup');
const FILE = path.join(DATA_DIR, 'db.json');
for (const d of [DATA_DIR, IMG_DIR, BAK_DIR]) fs.mkdirSync(d, { recursive: true });

export const EMPTY = () => ({ trash: {}, kb: {}, gaps: {}, leads: {}, groups: {}, posts: {}, members: {}, bdays: {}, occ: {}, fwd: {}, events: {}, state: {}, cfg: {} });
const read = f => ({ ...EMPTY(), ...JSON.parse(fs.readFileSync(f, 'utf8')) });
let db;
try { db = read(FILE); }
catch (e) {
  if (e.code === 'ENOENT') db = EMPTY();
  else { try { db = read(FILE + '.bak'); console.error('db.json bị lỗi, đã dùng bản .bak'); } catch { throw e; } }
}

export const D = () => db;
export const cfg = () => ({ ...DEF, ...OPS, ...db.cfg });
export const num = (k, d) => { const v = parseFloat(cfg()[k]); return Number.isFinite(v) ? v : d; };

let timer = null;
export function save() { if (!timer) timer = setTimeout(flush, 400); }
export function flush() {
  clearTimeout(timer); timer = null;
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db));
  if (fs.existsSync(FILE)) fs.copyFileSync(FILE, FILE + '.bak');
  fs.renameSync(tmp, FILE);
}
export function replaceAll(obj) { db = { ...EMPTY(), ...obj }; flush(); }

// Nhật ký hoạt động (giữ tối đa ~300 dòng mới nhất)
export function event(type, text, gid = '') {
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  db.events[id] = { id, type, text: String(text).slice(0, 600), gid, at: Date.now() };
  const ids = Object.keys(db.events);
  if (ids.length > 400) ids.sort((a, b) => db.events[a].at - db.events[b].at).slice(0, ids.length - 300).forEach(k => delete db.events[k]);
  save();
}

export function dailyBackup() {
  const name = `db-${new Date().toISOString().slice(0, 10)}.json`, f = path.join(BAK_DIR, name);
  try {
    if (!fs.existsSync(f)) { flush(); fs.copyFileSync(FILE, f); }
    const all = fs.readdirSync(BAK_DIR).filter(x => /^db-.*\.json$/.test(x)).sort();
    all.slice(0, Math.max(0, all.length - 14)).forEach(x => fs.unlinkSync(path.join(BAK_DIR, x)));
  } catch (e) { console.error('Sao lưu hằng ngày lỗi:', e.message); }
}
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { try { flush(); } catch {} process.exit(0); });
process.on('exit', () => { try { if (timer) flush(); } catch {} });
