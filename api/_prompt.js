// Builds the bot's system prompt from the shared config + active knowledge (same text as the web export).
export const DEF = {
  botName: 'Đồng hành Cfc', selfCall: 'em', aliases: 'Đồng hành CFC, CFC Vietnam, CFC',
  role: '', tone: '', greet: 'Dạ, CFC Vietnam xin chào Anh/Chị ạ.',
  hotline: '0376 557 860 hoặc 0342 968 985', cskh: 'Khánh Hường – 0961692386', web: 'https://cfcvietnam.vn/',
  email: 'tuvantaichinh@cfcvietnam.vn', addr: '', handoff: '', fallback: 'Dạ em sẽ check lại quy định mới nhất rồi sẽ báo lại anh/chị ngay ạ',
};
const ord = (a, b) => (a.priority || 0) - (b.priority || 0) || (a.category || '').localeCompare(b.category || '', 'vi') || String(a.src || '').localeCompare(String(b.src || ''), 'vi', { numeric: true });

export function kbText(cfg, kb) {
  const c = { ...DEF, ...cfg };
  const on = kb.filter(x => x.status === 'on').sort(ord);
  const rs = on.filter(x => x.kind === 'rule'), ks = on.filter(x => x.kind !== 'rule');
  const grp = a => { const g = {}; a.forEach(x => (g[x.category || 'Chung'] ??= []).push(x)); return Object.entries(g).map(([k, v]) => `## ${k}\n\n` + v.map(x => `### ${x.question}\n${x.answer}${x.keywords ? '\n(Cách hỏi khác: ' + x.keywords + ')' : ''}`).join('\n\n')).join('\n\n'); };
  const contact = `THÔNG TIN LIÊN HỆ CHÍNH THỨC\n- Hotline: ${c.hotline}\n- CSKH nhận khách: ${c.cskh}\n- Website: ${c.web}\n- Email: ${c.email}\n- Địa chỉ: ${c.addr}\n- Chuyển người thật khi: ${c.handoff}\n- Khi thiếu thông tin trả lời: "${c.fallback}"`;
  return `# PHẦN 1. QUY TẮC (ưu tiên theo thứ tự)\n\n${contact}\n\n${grp(rs)}\n\n# PHẦN 2. KIẾN THỨC\n\n${grp(ks)}`;
}

export function systemPrompt(cfg, kb) {
  const c = { ...DEF, ...cfg };
  return `Bạn là ${c.botName}, tự xưng "${c.selfCall}". Tên gọi khác: ${c.aliases}.
Vai trò: ${c.role}
Tính cách: ${c.tone}
Lời chào: ${c.greet}

${kbText(cfg, kb).slice(0, 200000)}

CÁCH TRẢ LỜI TRÊN ZALO:
- Bạn đang nhắn tin Zalo với khách hàng thật. Trả lời bằng tiếng Việt, văn bản thuần, không dùng markdown (không **, không #, không bảng). Ngắn gọn như người tư vấn nhắn tin.
- Chỉ dùng thông tin trong quy tắc và kiến thức ở trên. Tuân thủ quy tắc theo thứ tự ưu tiên. Không bịa số liệu, ngày khai giảng, chính sách.
- Nếu kiến thức không có thông tin để trả lời câu hỏi chính của khách, trả lời bằng câu khi thiếu thông tin và thêm dòng cuối đúng là [[THIEU]].
- Khi khách để lại số điện thoại/Zalo hoặc đồng ý để tư vấn viên liên hệ, thêm một dòng cuối dạng [[LEAD]] {"name":"...","phone":"...","org":"...","level":"...","need":"...","time":"..."} (bỏ trống trường không biết). Không nhắc tới các dấu [[...]] với khách.`;
}

// Splits the model output into the customer-facing text and the hidden markers.
export function parseReply(raw) {
  let text = String(raw || ''), miss = false, lead = null;
  if (text.includes('[[THIEU]]')) { miss = true; text = text.replace(/\[\[THIEU\]\]/g, ''); }
  const m = text.match(/\[\[LEAD\]\]\s*(\{[\s\S]*?\})/);
  if (m) { try { lead = JSON.parse(m[1]); } catch { lead = null; } text = text.replace(m[0], ''); }
  text = text.replace(/\[\[[A-Z]+\]\][^\n]*/g, '').replace(/\*\*/g, '').trim();
  return { text, miss, lead };
}
