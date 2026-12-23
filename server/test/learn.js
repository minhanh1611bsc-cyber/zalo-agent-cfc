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
  ok(!fs.existsSync(path.join(dir, 'kbf', it.files[0].id)) && !fs.existsSync(path.join(dir, 'img', it.images[0].id + '.jpg')), 'xóa mục thì dọn luôn ảnh/file đính kèm');
  // 5. Đính kèm tay
  const kf = await call('POST', '/api/kbfile', { name: 'mau-don.pdf', data: pdf.toString('base64') }); ok(kf.j.kind === 'file' && kf.j.ref.name === 'mau-don.pdf', 'đính kèm file bằng tay');
  ok((await call('POST', '/api/learn', {})).s === 400, 'gửi trống bị từ chối');
  ok((await call('POST', '/api/learn', { text: 'ok', files: [{ name: 'x.zip', data: b64('PK..') }] })).s === 200, 'file không đọc được vẫn nạp được phần chữ');
} catch (e) { console.log('LỖI TEST', e); fail++; }
p.kill();
// 6. Bot gửi kèm file/ảnh: dấu [[FILE]] và gửi đúng loại cuộc trò chuyện
const { parseReply } = await import('../src/prompt.js');
const pr = parseReply('Dạ em gửi chị bảng giá ạ\n[[FILE]] k1, k2\n[[ANH]] a1'); ok(pr.files.join() === 'k1,k2' && pr.images.join() === 'a1' && !/\[\[/.test(pr.text), 'đọc dấu [[FILE]] và [[ANH]]');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zl2-')); process.env.AI_MOCK = '1';
const { Z, sendPost, ThreadType } = await import('../src/zalo.js'); const sent = []; Z.api = { sendMessage: async (m, id, t) => { sent.push({ m, id, t }); return {}; } }; Z.status = 'online';
await sendPost('u1', '', [], { files: [{ data: pdf, name: 'a.pdf' }], type: ThreadType.User }); ok(sent[0].t === ThreadType.User && sent[0].m.attachments[0].filename === 'a.pdf', 'gửi file cho khách nhắn riêng đúng kiểu cuộc trò chuyện');
console.log(fail ? fail + ' LỖI' : 'TẤT CẢ ĐẠT'); if (fail) console.log(out.slice(-1500)); process.exit(fail ? 1 : 0);
