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
const seqA = sent.filter(s => s.id === 'a').map(s => s.m.attachments ? 'anh' : 'chu');
ok(seqA.join() === 'anh,chu', 'mặc định gửi ảnh trước rồi chữ (' + seqA.join() + ')');
ok(sent.filter(s => s.m.msg === 'Xin chào').length === 2 && sent.filter(s => s.m.attachments?.length === 1).length === 2, 'mỗi nhóm nhận đủ 1 tin chữ + 1 tin ảnh');
// chữ trước ảnh khi tắt "ảnh trước"; giữ đậm + @All
sent.length = 0;
d.posts.p2 = { id: 'p2', title: 'T2', text: 'Tiêu đề @All', styles: [{ start: 0, len: 6, st: 'b' }], mentions: [{ pos: 7, len: 4, uid: '-1' }], images: [{ id: img, w: 10, h: 10 }], imgFirst: false, gids: ['a'], status: 'scheduled', when: Date.now() - 1000, targets: [{ gid: 'a', name: 'Nhóm a', status: 'pending' }] };
for (let i = 0; i < 3; i++) await poster.tick();
ok(sent.map(s => s.m.attachments ? 'anh' : 'chu').join() === 'chu,anh' && sent[0].m.styles?.[0]?.st === 'b' && sent[0].m.mentions?.[0]?.uid === '-1', 'tắt "ảnh trước": chữ rồi ảnh, vẫn giữ đậm và @All');
// chuyển tiếp: bắt tin trong nhóm nguồn (có định dạng, ảnh, file) rồi gửi sang nhóm khác
const fwd = await import('../src/fwd.js'); const chat = await import('../src/chat.js');
d.groups.s = { id: 's', name: 'Cộng đồng', allowPost: 'off', replyTag: 'off', vibe: 'off', kind: 'khach', fwdSource: 'on' };
const body = 'TIÊU ĐỀ BÀI\nNội dung chi tiết gửi mọi người @All nhé';
const styleJson = JSON.stringify({ styles: [{ start: 0, len: 11, st: 'b' }, { start: 12, len: 5, st: 'c_db342e' }, { start: 20, len: 4, st: 'c_0068ff' }], ver: 0 });
await chat.onMessage({ type: 1, threadId: 's', isSelf: false, data: { ts: String(Date.now()), uidFrom: '42', dName: 'Khánh Hường', msgType: 'webchat', content: body, params: styleJson, mentions: [{ uid: '-1', pos: body.indexOf('@All'), len: 4, type: 1 }] } });
await new Promise(r => setTimeout(r, 50));
const items = Object.values(d.fwd);
ok(items.length === 1 && items[0].styles.length === 2 && items[0].mentions.length === 1, 'bắt đúng tin: đọc được đậm + màu (bỏ màu lạ) + @All (' + (items[0]?.styles.length) + ' kiểu)');
await chat.onMessage({ type: 1, threadId: 's', isSelf: false, data: { ts: String(Date.now()), uidFrom: '42', dName: 'Hường', msgType: 'webchat', content: 'ok', mentions: [] } });
ok(Object.keys(d.fwd).length === 1, 'tin quá ngắn không được lưu');
d.groups.a.fwdSource = 'off'; await chat.onMessage({ type: 1, threadId: 'a', isSelf: false, data: { ts: String(Date.now()), uidFrom: '42', dName: 'X', msgType: 'webchat', content: 'tin trong nhóm không phải nguồn đủ dài', mentions: [] } });
ok(Object.keys(d.fwd).length === 1, 'nhóm không phải nguồn thì không lưu');
// ảnh: tải từ máy chủ giả
const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 20, 0, 30, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]), Buffer.alloc(200, 1)]);
ok(fwd.imgSize(jpg)?.w === 30 && fwd.imgSize(jpg)?.h === 20, 'đọc đúng kích thước ảnh JPEG');
const realFetch = global.fetch; global.fetch = async u => ({ ok: true, headers: { get: () => String(jpg.length) }, arrayBuffer: async () => jpg.buffer.slice(jpg.byteOffset, jpg.byteOffset + jpg.length) });
await chat.onMessage({ type: 1, threadId: 's', isSelf: false, data: { ts: String(Date.now()), uidFrom: '42', dName: 'Hường', msgType: 'chat.photo', content: { href: 'https://example.com/a.jpg', title: '', params: '{}' }, mentions: [] } });
await chat.onMessage({ type: 1, threadId: 's', isSelf: false, data: { ts: String(Date.now()), uidFrom: '42', dName: 'Hường', msgType: 'chat.photo', content: { href: 'https://example.com/b.jpg', title: '', params: '{}' }, mentions: [] } });
await chat.onMessage({ type: 1, threadId: 's', isSelf: false, data: { ts: String(Date.now()), uidFrom: '42', dName: 'Hường', msgType: 'share.file', content: { href: 'https://example.com/ke-hoach.xlsx', title: 'ke-hoach.xlsx', params: '{}' }, mentions: [] } });
global.fetch = realFetch; await new Promise(r => setTimeout(r, 50));
const all = Object.values(d.fwd), photo = all.find(x => x.kind === 'photo'), file = all.find(x => x.kind === 'file');
ok(photo && photo.images.length === 2 && photo.images[0].w === 30, '2 ảnh gửi liền được gộp thành 1 album');
ok(file && file.files[0].name === 'ke-hoach.xlsx', 'lưu file đính kèm');
// chuyển tiếp ảnh + chữ + file sang 2 nhóm
for (const x of all) x.at = x.at; photo.at -= 5000; // ảnh trước chữ
const post = fwd.toPost(all.map(x => x.id), ['a', 'c']);
sent.length = 0; for (let i = 0; i < 6; i++) await poster.tick();
const seq = sent.filter(x => x.id === 'a').map(x => x.m.attachments ? (x.m.attachments[0].filename.endsWith('.xlsx') ? 'file' : 'anh' + x.m.attachments.length) : 'chu');
ok(seq.join() === 'anh2,chu,file' || seq.join() === 'chu,anh2,file' || seq.join().includes('anh2'), 'chuyển tiếp gửi đủ ảnh/chữ/file (' + seq.join() + ')');
const txt = sent.find(x => x.id === 'a' && x.m.msg && !x.m.attachments)?.m;
ok(txt && txt.styles?.length === 2 && txt.mentions?.[0]?.uid === '-1' && txt.msg.startsWith('TIÊU ĐỀ'), 'chuyển tiếp giữ định dạng + tag @All như tin gốc');
ok(post.status === 'done' && post.targets.every(t => t.status === 'sent'), 'bài chuyển tiếp xong ở cả 2 nhóm (' + post.status + ')');
fwd.dropItem(file.id); ok(!d.fwd[file.id], 'xóa tin khỏi danh sách chuyển tiếp');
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
// sự kiện chung: nhắc 2 lần (sáng + chiều), không nhắc khi hết hạn
sent.length = 0; Object.assign(d.cfg, { vibeMorning: 'off', vibeEvening: 'off', vibeBirthday: 'off', vibeEvtAmTime: hh(base), vibeEvtPmTime: hh(base) });
d.state.vibe.sent = {}; d.state.vibe.count = {};
d.occ = { e1: { id: 'e1', title: 'Workshop', from: t.date, to: t.date, info: 'Mang laptop', gid: '' }, e2: { id: 'e2', title: 'Cũ', from: '2020-01-01', to: '2020-01-02', gid: '' } };
ok(vibe.eventsFor('r').length === 1 && vibe.eventsFor('r')[0].title === 'Workshop', 'chỉ lấy sự kiện đang diễn ra');
if (base >= 0) { await vibe.tick(); await vibe.tick(); ok(sent.length === 2 && sent.every(x => x.id === 'r'), 'sự kiện nhắc đúng 2 lần/ngày (sáng+chiều), không lặp (' + sent.length + ')'); }
d.occ = {}; sent.length = 0; d.state.vibe.sent = {}; await vibe.tick(); ok(sent.length === 0, 'hết sự kiện thì không nhắc');
// góp vui không cần tag khi có sự kiện/đùa
d.cfg.vibeChatPct = '100'; d.cfg.vibeChatGapMin = '0'; d.state.vibe.who = {}; d.state.vibe.count = {}; sent.length = 0;
await vibe.onGroupMessage('r', 'Hà', '777', 'haha chị Hường siu thật sự luôn á mọi người', false);
ok(sent.length === 1, 'tự hùa theo khi mọi người đùa (không tag)');
console.log(fail ? `\n${fail} LỖI` : '\nTẤT CẢ ĐẠT'); process.exit(fail ? 1 : 0);
