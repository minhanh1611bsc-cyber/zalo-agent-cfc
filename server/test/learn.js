// Kiểm thử nạp kiến thức (chữ + ảnh + file), xóa hàng loạt, file đính kèm gửi khách.
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zl-')), PORT = 3918, K = 'test-password-123';
const p = spawn('node', ['server.js'], { env: { ...process.env, DATA_DIR: dir, PORT, APP_PASSWORD: K, AI_MOCK: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
let out = ''; p.stdout.on('data', d => out += d); p.stderr.on('data', d => out += d);
const call = async (m, u, b) => { const r = await fetch(`http://127.0.0.1:${PORT}${u}`, { method: m, headers: { 'content-type': 'application/json', 'x-app-key': K }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
let fail = 0; const ok = (c, n) => { console.log(c ? 'OK  ' : 'FAIL', n); if (!c) fail++; };
const b64 = s => Buffer.from(s).toString('base64');
const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 1)]), pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(300, 65)]);
await new Promise(r => setTimeout(r, 1500));
try {
  const base = (await call('GET', '/api/data')).j.kb.length;
  // 1. Một file txt có nhiều dấu phẩy/chấm phẩy: KHÔNG bị cắt vụn theo dấu, chỉ tách theo chủ đề (đoạn)
  const txt = 'Học phí khóa A\nHọc phí 5.000.000đ; giảm 10%, nếu đóng sớm, trước ngày 1/1.\nCó trả góp 2 đợt, mỗi đợt một nửa.\n\nLịch học offline Hà Nội\nThứ 5 và Thứ 6, 18h30 – 21h30; địa chỉ: 12 Phố A, Hà Nội.';
  const L = await call('POST', '/api/learn', { text: 'Mình nạp tài liệu', files: [{ name: 'tai-lieu.txt', data: b64(txt) }] });
  ok(L.s === 200 && L.j.items.length === 3 && L.j.items.every(x => x.answer.length > 10), 'file txt nhiều dấu phẩy → gom theo chủ đề, không cắt vụn: ' + L.j.items?.length + ' mục');
  ok(L.j.items.some(x => x.answer.includes('5.000.000đ; giảm 10%, nếu đóng sớm') && x.answer.includes('trả góp 2 đợt')), 'một chủ đề giữ nguyên cả đoạn');
  ok(L.j.files[0].readable && !L.j.files[0].image, 'báo file đã đọc được');
  const S = await call('POST', '/api/learn/save', { token: L.j.token, items: L.j.items });
  ok(S.j.created === 3 && S.j.kb.length === base + 3 && S.j.kb.filter(x => x.src?.startsWith('Nạp')).every(x => x.status === 'on'), 'lưu xong là bật luôn cho bot (không còn Nháp)');
  ok((await call('POST', '/api/learn/save', { token: L.j.token, items: [{ action: 'new', question: 'a', answer: 'b', files: [0] }] })).s === 400, 'phiên đã dùng thì không lưu lại file');
  // 2. Đính kèm ảnh và PDF vào mục để bot gửi cho khách
  const L2 = await call('POST', '/api/learn', { text: 'Bảng giá khóa B: 7 triệu', files: [{ name: 'bang-gia.jpg', data: jpg.toString('base64') }, { name: 'brochure.pdf', data: pdf.toString('base64') }] });
  ok(L2.s === 200 && L2.j.files[0].image && !L2.j.files[1].image, 'phân biệt ảnh và file');
  const S2 = await call('POST', '/api/learn/save', { token: L2.j.token, items: [{ action: 'new', kind: 'info', category: 'Giá', question: 'Bảng giá khóa B', answer: 'Khóa B giá 7 triệu', files: [0, 1] }] });
  const it = S2.j.kb.find(x => x.question === 'Bảng giá khóa B');
  ok(it?.images?.length === 1 && it.files?.length === 1 && it.files[0].name === 'brochure.pdf' && it.status === 'on', 'mục có 1 ảnh + 1 file đính kèm');
  const g = await fetch(`http://127.0.0.1:${PORT}/api/img?id=${it.images[0].id}`, { headers: { 'x-app-key': K } }); ok(g.status === 200, 'ảnh đính kèm đọc lại được');
  ok(fs.existsSync(path.join(dir, 'kbf', it.files[0].id)), 'file đính kèm nằm trên đĩa');
  // 3. Cập nhật mục cũ: giữ bản cũ để đối chiếu
  const old = S.j.kb.find(x => x.answer.includes('5.000.000đ'));
  const S3 = await call('POST', '/api/learn/save', { token: 'x', items: [{ action: 'update', id: old.id, question: old.question, answer: 'Học phí 6.000.000đ', kind: 'faq', category: 'Học phí' }] });
  const nu = S3.j.kb.find(x => x.id === old.id); ok(S3.j.updated === 1 && nu.answer === 'Học phí 6.000.000đ' && nu.oldAnswer.includes('5.000.000đ') && S3.j.kb.length === S2.j.kb.length, 'cập nhật mục cũ tại chỗ, giữ bản cũ');
  // 4. Xóa hàng loạt + dọn file
  await call('POST', '/api/data', { op: 'put', col: 'kb', item: { id: 'dr1', kind: 'faq', question: 'nháp 1', answer: 'x', status: 'draft' } });
  await call('POST', '/api/data', { op: 'put', col: 'kb', item: { id: 'dr2', kind: 'faq', question: 'nháp 2', answer: 'y', status: 'draft' } });
  const st = await call('POST', '/api/data', { op: 'kbStatus', ids: ['dr1'], status: 'on' }); ok(st.j.kb.find(x => x.id === 'dr1').status === 'on', 'bật nhiều mục');
  const dm = await call('POST', '/api/data', { op: 'delMany', col: 'kb', ids: ['dr1', 'dr2', it.id] });
  ok(!dm.j.kb.some(x => ['dr1', 'dr2', it.id].includes(x.id)), 'xóa nhiều mục một lúc');
  const fileOnDisk = path.join(dir, 'kbf', it.files[0].id), imgOnDisk = path.join(dir, 'img', it.images[0].id + '.jpg');
  ok(dm.j.trash.length === 3 && fs.existsSync(fileOnDisk) && fs.existsSync(imgOnDisk), 'xóa là vào thùng rác, ảnh/file đính kèm vẫn giữ');
  const rs = await call('POST', '/api/data', { op: 'trashRestore', ids: [it.id] });
  const back = rs.j.kb.find(x => x.id === it.id); ok(back && back.images.length === 1 && back.files.length === 1 && rs.j.trash.length === 2 && !back.deletedAt, 'khôi phục lại đủ cả ảnh/file đính kèm');
  await call('POST', '/api/data', { op: 'del', col: 'kb', id: it.id });
  const pg = await call('POST', '/api/data', { op: 'trashPurge', ids: [it.id] });
  ok(!pg.j.trash.some(x => x.id === it.id) && !fs.existsSync(fileOnDisk) && !fs.existsSync(imgOnDisk), 'xóa hẳn khỏi thùng rác thì mới dọn ảnh/file');
  const em = await call('POST', '/api/data', { op: 'trashPurge', all: true }); ok(em.j.trash.length === 0, 'dọn sạch thùng rác');
  const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42'), Buffer.alloc(500, 3)]);
  const LV = await call('POST', '/api/learn', { text: 'Video giới thiệu giảng viên khóa A, gửi cho khách khi hỏi giảng viên.', files: [{ name: 'giang-vien.mp4', data: mp4.toString('base64') }] });
  ok(LV.s === 200 && LV.j.files[0].name === 'giang-vien.mp4' && !LV.j.files[0].image, 'nạp kèm video mp4');
  const SV = await call('POST', '/api/learn/save', { token: LV.j.token, items: [{ action: 'new', question: 'Giảng viên khóa A', answer: 'Giảng viên có 20 năm kinh nghiệm', files: [0] }] });
  const gv = SV.j.kb.find(x => x.question === 'Giảng viên khóa A'); ok(gv?.files?.[0]?.name === 'giang-vien.mp4', 'video lưu kèm mục để bot gửi cho khách');
  // 5. Đính kèm tay
  const kf = await call('POST', '/api/kbfile', { name: 'mau-don.pdf', data: pdf.toString('base64') }); ok(kf.j.kind === 'file' && kf.j.ref.name === 'mau-don.pdf', 'đính kèm file bằng tay');
  ok((await call('POST', '/api/learn', {})).s === 400, 'gửi trống bị từ chối');
  ok((await call('POST', '/api/learn', { text: 'ok', files: [{ name: 'x.zip', data: b64('PK..') }] })).s === 200, 'file không đọc được vẫn nạp được phần chữ');
  // Số dư Claude: nhập số dư, app trả về ước tính còn lại
  const st0 = (await call('GET', '/api/status')).j.ai; ok(st0 && st0.rem === null && st0.today === 0, 'chưa nhập số dư → rem null');
  ok((await call('POST', '/api/data', { op: 'balance', usd: -1 })).s === 400, 'số dư âm bị từ chối');
  ok((await call('POST', '/api/data', { op: 'balance', usd: 12.5 })).s === 200, 'nhập số dư 12.5');
  const st1 = (await call('GET', '/api/status')).j.ai; ok(st1.rem === 12.5 && st1.balUsd === 12.5 && !st1.low && !st1.empty, 'ước tính còn lại = số dư vừa nhập');
} catch (e) { console.log('LỖI TEST', e); fail++; }
p.kill();
// 6. Bot gửi kèm file/ảnh: dấu [[FILE]] và gửi đúng loại cuộc trò chuyện
const { parseReply } = await import('../src/prompt.js');
const pr = parseReply('Dạ em gửi chị bảng giá ạ\n[[FILE]] k1, k2\n[[ANH]] a1'); ok(pr.files.join() === 'k1,k2' && pr.images.join() === 'a1' && !/\[\[/.test(pr.text), 'đọc dấu [[FILE]] và [[ANH]]');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zl2-')); process.env.AI_MOCK = '1';
const { Z, sendPost, ThreadType } = await import('../src/zalo.js'); const sent = []; Z.api = { sendMessage: async (m, id, t) => { sent.push({ m, id, t }); return {}; } }; Z.status = 'online';
await sendPost('u1', '', [], { files: [{ data: pdf, name: 'a.pdf' }], type: ThreadType.User }); ok(sent[0].t === ThreadType.User && sent[0].m.attachments[0].filename === 'a.pdf', 'gửi file cho khách nhắn riêng đúng kiểu cuộc trò chuyện');
console.log(fail ? fail + ' LỖI' : 'TẤT CẢ ĐẠT'); if (fail) console.log(out.slice(-1500)); process.exit(fail ? 1 : 0);
