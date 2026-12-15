// Hàng đợi đăng bài vào nhóm: đúng giờ hẹn, từng nhóm một, cách nhau ngẫu nhiên để giống người dùng thật.
import { D, cfg, num, save, event } from './store.js';
import { online, sendPost } from './zalo.js';
import { loadImages } from './images.js';
import { loadFiles } from './fwd.js';
import { log, rand, vn, detectAll } from './util.js';

let nextAt = 0, busy = false;

export async function tick() {
  if (busy || !online() || Date.now() < nextAt) return;
  const d = D(), now = Date.now();
  const posts = Object.values(d.posts).filter(p => (p.status === 'scheduled' || p.status === 'sending') && (p.when || 0) <= now).sort((a, b) => a.when - b.when);
  for (const p of posts) {
    const t = p.targets.find(x => x.status === 'pending');
    if (!t) { finish(p); continue; }
    const today = vn().date;
    d.state.postDay = d.state.postDay?.date === today ? d.state.postDay : { date: today, n: 0 };
    if (d.state.postDay.n >= num('postMaxPerDay', 300)) return;
    busy = true; p.status = 'sending';
    const g = d.groups[t.gid];
    try {
      if (!g || g.missing) throw new Error('Số hotline không còn trong nhóm này');
      if (g.allowPost !== 'on') throw new Error('Nhóm chưa được bật "cho phép đăng bài"');
      await sendPost(t.gid, p.text, loadImages(p.images), { styles: p.styles || [], mentions: p.mentions ?? detectAll(p.text), imgFirst: p.imgFirst !== false, files: loadFiles(p.files) });
      t.status = 'sent'; t.at = Date.now(); t.error = ''; d.state.postDay.n++;
      event('post', `Đã đăng "${p.title || 'bài'}" vào ${t.name}`, t.gid);
      log('Đã đăng bài', p.title, '→', t.name);
    } catch (e) {
      t.status = 'error'; t.at = Date.now(); t.error = String(e.message || e).slice(0, 200);
      event('post', `LỖI đăng "${p.title || 'bài'}" vào ${t.name}: ${t.error}`, t.gid);
      log('Lỗi đăng bài', t.name, t.error);
    } finally {
      busy = false;
      if (!p.targets.some(x => x.status === 'pending')) finish(p);
      save();
      nextAt = Date.now() + rand(num('postGapMin', 25), Math.max(num('postGapMin', 25), num('postGapMax', 60))) * 1000;
    }
    return; // mỗi lượt chỉ gửi một nhóm
  }
}
function finish(p) {
  const bad = p.targets.filter(x => x.status === 'error').length, ok = p.targets.filter(x => x.status === 'sent').length;
  p.status = bad ? (ok ? 'partial' : 'failed') : 'done'; p.doneAt = Date.now();
  event('post', `Bài "${p.title || ''}" xong: ${ok} nhóm thành công${bad ? ', ' + bad + ' lỗi' : ''}`);
  save();
}
export const startPoster = () => setInterval(() => tick().catch(e => { busy = false; log('Poster lỗi:', e.message); }), 5000);
