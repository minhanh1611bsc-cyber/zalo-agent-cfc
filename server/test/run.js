// Kiểm thử tự động: chạy máy chủ với dữ liệu tạm + AI giả, gọi các API chính.
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zt-')), PORT = 3917, K = 'test-password-123';
const p = spawn('node', ['server.js'], { env: { ...process.env, DATA_DIR: dir, PORT, APP_PASSWORD: K, AI_MOCK: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
let out = ''; p.stdout.on('data', d => out += d); p.stderr.on('data', d => out += d);
const call = async (m, u, b, key = K) => { const r = await fetch(`http://127.0.0.1:${PORT}${u}`, { method: m, headers: { 'content-type': 'application/json', 'x-app-key': key }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => null), r }; };
let fail = 0; const ok = (c, n) => { console.log(c ? 'OK  ' : 'FAIL', n); if (!c) fail++; };
await new Promise(r => setTimeout(r, 1500));
try {
  ok((await call('GET', '/api/data', null, 'sai')).s === 401, 'sai mật khẩu bị chặn');
  const d = (await call('GET', '/api/data')).j; ok(d.kb.length > 100, 'nạp kiến thức mẫu: ' + d.kb.length);
  ok((await call('GET', '/api/status')).j.zalo.status === 'off', 'trạng thái Zalo off');
  const r = await call('POST', '/api/reply', { messages: [{ role: 'user', content: 'xin chào' }] }); ok(/MOCK/.test(r.j.text || ''), 'chat thử');
  // nhóm giả
  const fs2 = await import('node:fs');
  // thêm nhóm qua import trực tiếp vào db thông qua group op không có -> mô phỏng bằng đồng bộ không thể; kiểm tra lỗi hợp lý
  ok((await call('POST', '/api/zalo', { action: 'sync' })).s === 400, 'sync khi chưa đăng nhập báo lỗi');
  const img = await call('POST', '/api/upload', { data: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(300, 1)]).toString('base64') }); ok(!!img.j.id, 'tải ảnh lên');
  const g = await fetch(`http://127.0.0.1:${PORT}/api/img?id=${img.j.id}`, { headers: { 'x-app-key': K } }); ok(g.status === 200 && g.headers.get('content-type') === 'image/jpeg', 'đọc ảnh');
  ok((await call('POST', '/api/upload', { data: 'AAAA' })).s === 400, 'ảnh sai bị từ chối');
  ok((await call('POST', '/api/post', { op: 'save', text: '', images: [] })).s === 400, 'bài rỗng bị từ chối');
  const sv = await call('POST', '/api/post', { op: 'save', title: 'Thử', text: 'Nội dung', images: [{ id: img.j.id, w: 10, h: 10 }], gids: [], action: 'draft' }); ok(sv.j.posts.length === 1, 'lưu nháp bài');
  ok((await call('POST', '/api/post', { op: 'save', text: 'x', gids: [], action: 'schedule' })).s === 400, 'lên lịch cần chọn nhóm');
  ok((await call('POST', '/api/gen', { kind: 'post', brief: 'thông báo workshop' })).j.text?.includes('MOCK'), 'AI soạn bài');
  const bd = await call('POST', '/api/data', { op: 'put', col: 'bdays', item: { id: 'b1', name: 'An', day: 1, month: 1 } }); ok(bd.j.bdays.length === 1, 'thêm sinh nhật');
  const ad = await call('POST', '/api/data', { op: 'admin', uid: '1867535157405882968' }); ok(ad.j.cfg.adminIds.length === 1, 'thêm admin');
  const cf = await call('POST', '/api/data', { op: 'cfg', cfg: { botOn: 'on', tone: 'x' } }); ok(cf.j.cfg.adminIds.length === 1 && cf.j.cfg.tone === 'x', 'lưu cấu hình giữ admin');
  const { withMentions } = await import('../src/vibe.js'); const w = withMentions('Chúc mừng {1} và {2}!', [{ uid: '1', name: 'An' }, { uid: '2', name: 'Bình' }]);
  ok(w.msg === 'Chúc mừng @An và @Bình!' && w.mentions[1].pos === w.msg.indexOf('@Bình') && w.mentions[1].len === 5, 'mention đúng vị trí');
  const { vn, special } = await import('../src/util.js'); ok(vn().y >= 2026 && typeof special() === 'string', 'giờ VN + ngày lễ');
  ok((await fetch(`http://127.0.0.1:${PORT}/`)).status === 200, 'trang chủ phục vụ được');
  ok((await fetch(`http://127.0.0.1:${PORT}/..%2f..%2fetc/passwd`)).status === 404, 'chặn đường dẫn thoát thư mục');
} catch (e) { console.error(e); fail++; }
p.kill(); console.log(fail ? `\n${fail} LỖI\n` + out.slice(-1500) : '\nTẤT CẢ ĐẠT'); process.exit(fail ? 1 : 0);
