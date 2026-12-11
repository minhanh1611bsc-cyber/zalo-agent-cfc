// Kiểm thử bộ đăng bài + hoạt náo với Zalo giả.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ze-')); process.env.AI_MOCK = '1';
const { D, cfg } = await import('../src/store.js');
const { Z } = await import('../src/zalo.js');
const poster = await import('../src/poster.js'); const vibe = await import('../src/vibe.js');
const { saveImage } = await import('../src/images.js'); const { vn, hm, hash } = await import('../src/util.js');
const sent = []; Z.api = { sendMessage: async (m, id, type) => { sent.push({ m, id, type }); return {}; } }; Z.status = 'online'; Z.ownId = '999';
let fail = 0; const ok = (c, n) => { console.log(c ? 'OK  ' : 'FAIL', n); if (!c) fail++; };
const d = D();
d.cfg = { postGapMin: '0', postGapMax: '0', vibeQuietFrom: '00:00', vibeQuietTo: '00:00', vibeWeekend: 'on', vibeMinGapMin: '0' };
for (const [i, ap] of [['a', 'on'], ['b', 'off'], ['c', 'on']]) d.groups[i] = { id: i, name: 'Nhóm ' + i, allowPost: ap, replyTag: 'on', vibe: 'off', kind: 'khach' };
d.groups.r = { id: 'r', name: 'Relax', allowPost: 'off', replyTag: 'on', vibe: 'on', kind: 'noibo' };
const img = saveImage(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(300, 2)]).toString('base64'));
d.posts.p1 = { id: 'p1', title: 'T', text: 'Xin chào', images: [{ id: img, w: 10, h: 10 }], gids: ['a', 'b', 'c'], status: 'scheduled', when: Date.now() - 1000,
  targets: ['a', 'b', 'c'].map(g => ({ gid: g, name: 'Nhóm ' + g, status: 'pending' })) };
for (let i = 0; i < 5; i++) await poster.tick();
const p = d.posts.p1;
ok(p.targets[0].status === 'sent' && p.targets[2].status === 'sent', 'đăng vào nhóm cho phép');
ok(p.targets[1].status === 'error' && /cho phép/.test(p.targets[1].error), 'nhóm không cho đăng bị chặn');
ok(p.status === 'partial', 'trạng thái bài = một phần lỗi (' + p.status + ')');
const withImg = sent.filter(s => s.m.attachments?.length === 1 && s.m.msg === 'Xin chào');
ok(withImg.length === 2, 'gửi kèm ảnh + chữ (2 nhóm)');
// hoạt náo: chào sáng đúng giờ
sent.length = 0; const t = vn(), jit = hash('r' + t.date) % 21 - 10;
const base = t.min - jit; // đang trong cửa sổ [at, at+90]
const hh = m => String(Math.floor(((m % 1440) + 1440) % 1440 / 60)).padStart(2, '0') + ':' + String(((m % 1440) + 1440) % 1440 % 60).padStart(2, '0');
if (base >= 0) {
  d.cfg.vibeMorningTime = hh(base); d.cfg.vibeEvening = 'off'; d.cfg.vibeBirthday = 'off';
  await vibe.tick(); await vibe.tick();
  ok(sent.length === 1 && sent[0].id === 'r', 'chào sáng gửi đúng 1 lần vào nhóm hoạt náo');
  // sinh nhật hôm nay
  d.bdays.b1 = { id: 'b1', name: 'Lan', uid: '123', day: t.d, month: t.m, gid: '' }; d.cfg.vibeBirthday = 'on'; d.cfg.vibeMorning = 'off'; d.cfg.vibeBirthdayTime = hh(base);
  sent.length = 0; await vibe.tick();
  const b = sent[0]?.m; ok(b && b.mentions?.[0]?.uid === '123' && b.msg.includes('@Lan'), 'chúc sinh nhật có tag đúng người');
} else console.log('(bỏ qua kiểm thử chào sáng vì giờ quá sớm)');
// chúc mừng doanh số (bỏ trễ 12–45s bằng cách thay setTimeout)
const st = global.setTimeout; global.setTimeout = (f, ms, ...a) => st(f, 0, ...a);
sent.length = 0; d.cfg.vibeCongrats = 'on'; d.state.vibe.count = {}; 
await vibe.onGroupMessage('r', 'Hùng', '555', 'Em vừa chốt được hợp đồng 300 triệu ạ', false);
ok(sent.length === 1 && sent[0].m.mentions?.[0]?.uid === '555', 'chúc mừng doanh số, tag người đó');
sent.length = 0; d.state.vibe.who = {};
await vibe.onGroupMessage('r', 'Hùng', '555', 'Mai mấy giờ họp vậy mọi người ơi?', false); ok(sent.length === 0, 'tin thường không bị chúc mừng');
await vibe.onGroupMessage('r', 'Hùng', '555', 'Em vừa chốt được hợp đồng', true); ok(sent.length === 0, 'tin tag bot để phần trả lời tag xử lý');
console.log(fail ? `\n${fail} LỖI` : '\nTẤT CẢ ĐẠT'); process.exit(fail ? 1 : 0);
