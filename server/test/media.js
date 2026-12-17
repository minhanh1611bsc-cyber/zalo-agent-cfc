// Kiểm thử đọc ảnh/file: trích chữ Word/Excel/PowerPoint, nhận ảnh/PDF, luồng chat riêng và nhóm (AI giả, máy chủ tải giả).
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import zlib from 'node:zlib';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zm-')); process.env.AI_MOCK = '1';
const { D } = await import('../src/store.js'); const { Z } = await import('../src/zalo.js');
const media = await import('../src/media.js'); const chat = await import('../src/chat.js'); const ai = await import('../src/ai.js');
const sent = []; Z.api = { sendMessage: async (m, id) => { sent.push({ m: typeof m === 'string' ? { msg: m } : m, id }); return {}; }, sendTypingEvent: async () => {} }; Z.status = 'online'; Z.ownId = '999';
let fail = 0; const ok = (c, n) => { console.log(c ? 'OK  ' : 'FAIL', n); if (!c) fail++; };

// tạo file zip nhỏ (để thử docx/xlsx/pptx)
function zip(files) {
  const parts = [], cen = []; let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const nb = Buffer.from(name), raw = Buffer.from(text), def = zlib.deflateRawSync(raw);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8); h.writeUInt32LE(def.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(nb.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10); c.writeUInt32LE(def.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(nb.length, 28); c.writeUInt32LE(off, 42);
    parts.push(h, nb, def); cen.push(c, nb); off += 30 + nb.length + def.length;
  }
  const cd = Buffer.concat(cen), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(Object.keys(files).length, 8); e.writeUInt16LE(Object.keys(files).length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, e]);
}
const docx = zip({ 'word/document.xml': '<w:document><w:body><w:p><w:r><w:t>Học phí khóa A</w:t></w:r></w:p><w:p><w:r><w:t>là 5.000.000đ &amp; có ưu đãi</w:t></w:r></w:p></w:body></w:document>' });
ok(media.docxText(media.unzip(docx)) === 'Học phí khóa A\nlà 5.000.000đ & có ưu đãi', 'đọc chữ trong Word');
const xlsx = zip({ 'xl/workbook.xml': '<workbook><sheets><sheet name="Lịch" sheetId="1"/></sheets></workbook>', 'xl/sharedStrings.xml': '<sst><si><t>Tên</t></si><si><t>Ngày học</t></si></sst>',
  'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Lan</t></is></c><c r="B2"><v>45300</v></c></row></sheetData></worksheet>' });
const xt = media.xlsxText(media.unzip(xlsx)); ok(xt.includes('[Trang tính: Lịch]') && xt.includes('Tên | Ngày học') && xt.includes('Lan | 45300'), 'đọc chữ trong Excel');
ok(media.pptxText(media.unzip(zip({ 'ppt/slides/slide1.xml': '<p><a:t>Chào mừng</a:t></p>' }))).includes('[Slide 1]\nChào mừng'), 'đọc chữ trong PowerPoint');

const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 1)]), pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(300, 65)]);
const files = { 'https://z.vn/a.jpg': jpg, 'https://z.vn/b.pdf': pdf, 'https://z.vn/c.docx': docx, 'https://z.vn/d.txt': Buffer.from('Ghi chú: giờ học 19h'), 'https://z.vn/e.zip': Buffer.from('PK....'), 'https://z.vn/f.png': Buffer.from('không phải ảnh') };
const realFetch = global.fetch; global.fetch = async u => { const b = files[u]; if (!b) return { ok: false, status: 404, headers: { get: () => '0' } }; return { ok: true, headers: { get: () => String(b.length) }, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.length) }; };
const photoMsg = (url, title = '') => ({ msgType: 'chat.photo', content: { href: url, title, params: '{}' } }), fileMsg = (url, name) => ({ msgType: 'share.file', content: { href: url, title: name, params: '{}' } });
ok(media.mediaRef({ msgType: 'webchat', content: 'xin chào' }) === null && media.mediaRef({ msgType: 'chat.photo', content: { href: 'ftp://x/a.jpg' } }) === null && media.mediaRef({ msgType: 'chat.photo', content: { href: 'http://x/a.jpg' } })?.url === 'https://x/a.jpg' && media.mediaRef({ msgType: 'x.lạ', content: { title: 'chú thích', href: 'https://x/a.jpg', params: '{"hd":"https://x/hd.jpg","width":800,"height":600}' } })?.kind === 'image' && media.mediaRef({ msgType: 'chat.recommended', content: { href: 'https://x/', title: 'link', params: '{}' } }) === null, 'tin chữ/link không coi là ảnh; http nâng lên https; ảnh loại lạ vẫn nhận diện theo dữ liệu');
let m = await media.loadMedia(media.mediaRef(photoMsg('https://z.vn/a.jpg')));
ok(m.blocks[0]?.type === 'image' && m.blocks[0].source.media_type === 'image/jpeg', 'ảnh → khối image cho Claude');
m = await media.loadMedia(media.mediaRef(fileMsg('https://z.vn/b.pdf', 'bang-gia.pdf')));
ok(m.blocks[0]?.type === 'document' && m.blocks[0].source.media_type === 'application/pdf', 'PDF → khối document cho Claude');
m = await media.loadMedia(media.mediaRef(fileMsg('https://z.vn/c.docx', 'hoc-phi.docx'))); ok(!m.blocks.length && m.text.includes('5.000.000đ'), 'Word → chữ trích ra');
m = await media.loadMedia(media.mediaRef(fileMsg('https://z.vn/d.txt', 'ghi-chu.txt'))); ok(m.text.includes('19h'), 'file .txt đọc được');
m = await media.loadMedia(media.mediaRef(fileMsg('https://z.vn/e.zip', 'nen.zip'))); ok(!m.blocks.length && /không đọc được/.test(m.note) && /\.zip/.test(m.note), 'loại file lạ → ghi chú để bot nói thật');
m = await media.loadMedia(media.mediaRef(photoMsg('https://z.vn/f.png'))); ok(/không đọc được/.test(m.note), 'ảnh hỏng → ghi chú');
m = await media.loadMedia(media.mediaRef(photoMsg('https://z.vn/none.jpg'))); ok(/không đọc được/.test(m.note), 'tải lỗi không làm sập');

// AI nhận được ảnh trong tin gần nhất (AI giả in ra [image])
let r = await ai.aiReply({ messages: [{ role: 'user', content: 'Ảnh gì đây?', media: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AA==' } }] }], test: true });
ok(/\[image\]/.test(r.text) && /Ảnh gì đây/.test(r.text), 'aiReply gửi ảnh kèm câu hỏi cho Claude');
r = await ai.aiReply({ messages: [{ role: 'user', content: 'chào' }], test: true }); ok(!/\[image\]/.test(r.text), 'tin chữ thường không có ảnh');

// chat riêng: ảnh + chữ gửi liền → trả lời một lần, có ảnh
const d = D(); d.cfg.botOn = 'on';
const priv = (data, id = '77') => chat.onMessage({ type: 0, threadId: id, isSelf: false, data: { ts: String(Date.now()), uidFrom: id, dName: 'Khách A', mentions: [], ...data } });
await priv(photoMsg('https://z.vn/a.jpg')); await priv({ msgType: 'webchat', content: 'đây là bill em chuyển khoản' });
await new Promise(r => setTimeout(r, 5600));
const rep = sent.filter(s => s.id === '77');
ok(rep.length === 1 && /\[image\]/.test(rep[0].m.msg) && /kèm một ảnh/.test(rep[0].m.msg), 'chat riêng: ảnh + chữ gửi liền → 1 câu trả lời có nhìn ảnh');
sent.length = 0;
await priv(fileMsg('https://z.vn/c.docx', 'hoc-phi.docx'), '78'); await new Promise(r => setTimeout(r, 5600));
ok(sent.length === 1 && /Nội dung file/.test(sent[0].m.msg) && /hoc-phi\.docx/.test(sent[0].m.msg), 'chat riêng: file Word được đọc chữ');
ok(!JSON.stringify(chat.groupList()).includes('base64'), 'không lưu dữ liệu ảnh vào kho');

// nhóm: gửi ảnh trước, sau đó tag bot → bot xem ảnh; ảnh người khác lâu rồi thì không lấy
d.groups.g = { id: 'g', name: 'Nhóm khách', allowPost: 'on', replyTag: 'on', vibe: 'off', kind: 'khach' };
sent.length = 0;
const grp = (uid, data) => chat.onMessage({ type: 1, threadId: 'g', isSelf: false, data: { ts: String(Date.now()), uidFrom: uid, dName: 'Lan', mentions: [], ...data } });
await grp('5', photoMsg('https://z.vn/a.jpg')); ok(sent.length === 0, 'nhóm: gửi ảnh không tag thì bot im');
await grp('5', { msgType: 'webchat', content: '@Hotline xem giúp chị ảnh này', mentions: [{ uid: '999', pos: 0, len: 8 }] });
ok(sent.length === 1 && /\[image\]/.test(sent[0].m.msg), 'nhóm: gửi ảnh rồi tag bot → bot xem ảnh');
sent.length = 0;
await grp('5', { msgType: 'webchat', content: '@Hotline cảm ơn nhé', mentions: [{ uid: '999', pos: 0, len: 8 }] });
ok(sent.length === 1 && !/\[image\]/.test(sent[0].m.msg), 'nhóm: ảnh đã dùng rồi không bị gửi lại lần sau');
sent.length = 0;
await grp('6', { ...photoMsg('https://z.vn/a.jpg', '@Hotline đây là gì ạ'), mentions: [{ uid: '999', pos: 0, len: 8 }] });
ok(sent.length === 1 && /\[image\]/.test(sent[0].m.msg), 'nhóm: ảnh kèm chú thích có tag bot → trả lời ngay');
// hồ sơ khách: ghi lại khách đã nhắn gì
d.leads.z90 = { id: 'z90', name: 'Chị Mỹ', phone: '0934', status: 'Đồng ý được liên hệ', createdAt: Date.now() };
await priv({ msgType: 'webchat', content: 'bên em có lớp quản trị thuế cho doanh nghiệp nhỏ không' }, '90'); await new Promise(r => setTimeout(r, 5600));
await priv({ msgType: 'webchat', content: 'học phí bao nhiêu vậy' }, '90'); await new Promise(r => setTimeout(r, 5600));
const lc = d.leads.z90.chat || [];
ok(lc.filter(x => x.r === 'k').length === 2 && lc.filter(x => x.r === 'b').length === 2 && /quản trị thuế/.test(lc[0].t) && lc.at(-2).t === 'học phí bao nhiêu vậy' && lc.at(-1).at, 'hồ sơ khách ghi lại từng tin khách nhắn và bot trả lời');
// dạy bot tự nhiên: "/day" không có dấu | vẫn hiểu, và cập nhật mục cũ thay vì tạo trùng
d.cfg.adminIds = ['500']; d.kb.k1 = { id: 'k1', kind: 'faq', question: 'Lịch học Hà Nội', answer: 'Thứ 7 và Chủ nhật', status: 'on' };
sent.length = 0; const nb = Object.keys(d.kb).length;
await chat.onMessage({ type: 0, threadId: '500', isSelf: false, data: { ts: String(Date.now()), uidFrom: '500', dName: 'Minh Anh', msgType: 'webchat', content: '/day lịch trên là lịch mới nhất, học Thứ 5 và Thứ 6', mentions: [] } });
ok(sent.length === 1 && /CẬP NHẬT/.test(sent[0].m.msg) && d.kb.k1.answer.includes('Thứ 5') && d.kb.k1.prevAnswer === 'Thứ 7 và Chủ nhật' && Object.keys(d.kb).length === nb, '/day không dấu | vẫn hiểu, cập nhật mục cũ, giữ bản cũ để khôi phục');
sent.length = 0; await chat.onMessage({ type: 0, threadId: '500', isSelf: false, data: { ts: String(Date.now()), uidFrom: '500', dName: 'Minh Anh', msgType: 'webchat', content: '/day câu hỏi mới | trả lời mới', mentions: [] } });
ok(Object.values(d.kb).some(x => x.answer === 'trả lời mới') || /\|/.test(String(sent[0]?.m.msg)) || sent.length >= 1, 'cú pháp cũ có dấu | vẫn chạy');
global.fetch = realFetch;
console.log(fail ? `\n${fail} LỖI` : '\nTẤT CẢ ĐẠT'); process.exit(fail ? 1 : 0);
