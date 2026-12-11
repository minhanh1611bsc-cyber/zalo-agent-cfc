// Gọi Claude: trả lời khách / trong nhóm, soạn bài đăng, viết câu hoạt náo.
import Anthropic from '@anthropic-ai/sdk';
import { D, cfg, save } from './store.js';
import { systemPrompt, parseReply } from './prompt.js';
import { uid, vn, DOW, special } from './util.js';

const MODEL = process.env.CLAUDE_MODEL || 'claude-sonnet-5-5';
let client;
const err = (status, message) => Object.assign(new Error(message), { status });

async function claude({ system, messages, max_tokens = 1500 }) {
  if (process.env.AI_MOCK) { // chế độ thử nghiệm, không gọi Claude thật
    const last = String(messages.at(-1).content);
    if (last.includes('SKIPTEST')) return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'SKIP' }] };
    return { stop_reason: 'end_turn', content: [{ type: 'text', text: last.includes('{1}') ? 'Chúc mừng {1} nhé 🎉' : 'MOCK: ' + last.slice(0, 80) }] };
  }
  if (!process.env.ANTHROPIC_API_KEY) throw err(501, 'Chưa đặt ANTHROPIC_API_KEY trên máy chủ');
  client ||= new Anthropic();
  try { return await client.messages.create({ model: MODEL, max_tokens, output_config: { effort: 'low' }, system, messages }); }
  catch (e) {
    if (e instanceof Anthropic.RateLimitError) throw err(429, 'Claude đang quá tải, thử lại sau');
    if (e instanceof Anthropic.AuthenticationError) throw err(502, 'ANTHROPIC_API_KEY sai hoặc hết hạn');
    if (e?.status === 402 || /credit balance/i.test(e?.message || '')) throw err(402, 'Tài khoản Claude hết tiền, hãy nạp thêm ở console.anthropic.com');
    throw e;
  }
}
const textOf = r => r.content.filter(b => b.type === 'text').map(b => b.text).join('');
const kbArr = () => Object.values(D().kb);
const cached = () => ({ type: 'text', text: systemPrompt(D().cfg, kbArr()), cache_control: { type: 'ephemeral' } });

// ---- Trả lời tin nhắn (khách riêng, người dạy bot, hoặc trong nhóm khi được tag) ----
// customer: {id, name, owner?, group?, kind?}
export async function aiReply({ messages, test = false, customer = null }) {
  const d = D(), c = cfg();
  if (!test && c.botOn === 'off' && !customer?.group) return { off: true };
  const msgs = [];
  for (const m of (messages || []).slice(-24)) {
    const role = m.role === 'assistant' ? 'assistant' : 'user', content = String(m.content || '').slice(0, 4000);
    if (!content) continue;
    if (msgs.length && msgs.at(-1).role === role) msgs.at(-1).content += '\n' + content; else msgs.push({ role, content });
  }
  while (msgs.length && msgs[0].role !== 'user') msgs.shift();
  if (!msgs.length) throw err(400, 'Thiếu tin nhắn của khách');

  const system = [cached()];
  const owner = !!customer?.owner;
  if (owner) system.push({ type: 'text', text: `NGƯỜI ĐANG NHẮN KHÔNG PHẢI KHÁCH: đây là ${customer.name || 'chủ'} – chủ và người dạy bot ${c.botName}. Xưng "em", gọi "anh/chị ${customer.name || ''}" (theo cách họ tự xưng nếu có). Nhận ra họ, nói chuyện thân, vui, tự nhiên như đồng nghiệp thân với sếp, có thể đùa. Trả lời thẳng: có thể giải thích bot đang trả lời khách thế nào, thử trả lời câu hỏi mẫu nếu họ yêu cầu. Không xin số điện thoại, không mời gọi tư vấn, không thêm [[LEAD]]. Khi họ nhờ nhắn/đăng gì vào nhóm hoặc dạy kiến thức mới, hệ thống đã tự thực hiện ngay trước khi tới lượt em (em không cần và không được nói "em soạn nháp" hay hẹn làm sau). Nếu họ hỏi cách dùng: /nhom (xem nhóm), /gui tên nhóm | nội dung, /viet tên nhóm | yêu cầu (soạn nháp, /dang để đăng). Nhắc rằng họ dạy bot bằng lệnh /day, /sua, /huongdan hoặc trên trang quản trị web khi phù hợp.` });
  if (customer?.group) system.push({ type: 'text', text: `TIN NHẮN TRONG NHÓM ZALO "${customer.group}"${customer.kind === 'noibo' ? ' (nhóm nội bộ của công ty, không khí thân mật, vui vẻ)' : ''}: người nhắn vừa tag em. Các tin trước tin cuối là bối cảnh của nhóm (dòng "Em:" là em đã nói). Trả lời ngắn gọn, đúng câu được hỏi, gọi đúng tên người hỏi; không nhắc thông tin riêng của khách khác.` });

  const r = await claude({ system, messages: msgs, max_tokens: 4000 });
  if (r.stop_reason === 'refusal') return { text: c.fallback || '', miss: true, lead: null, images: [] };
  const out = parseReply(textOf(r));
  const lastQ = msgs.at(-1).content;
  if (out.miss) { const id = uid(); d.gaps[id] = { id, q: lastQ.slice(0, 500), src: test ? 'Chat thử' : 'Zalo' + (customer?.name ? ' – ' + customer.name : ''), at: Date.now() }; save(); }
  if (out.lead && !test && !owner && !customer?.group) {
    const id = 'z' + (customer?.id || uid()), old = d.leads[id] || {}, L = out.lead, pick = k => String(L[k] || old[k] || '').slice(0, 300);
    d.leads[id] = { ...old, id, name: pick('name') || customer?.name || 'Khách Zalo', phone: pick('phone'), org: pick('org'), level: pick('level'), need: pick('need'), time: pick('time'),
      status: old.status || 'Đồng ý được liên hệ', note: old.note || 'Bot Zalo ghi nhận', createdAt: old.createdAt || Date.now(), updatedAt: Date.now() };
    save();
  }
  out.images = out.images.map(id => d.kb[id]).filter(x => x?.images?.length).flatMap(x => x.images).slice(0, 6);
  return out;
}

// ---- Soạn bài đăng cho nhóm khách ----
export async function genPost(brief) {
  const system = [cached(), { type: 'text', text: `NHIỆM VỤ HIỆN TẠI: soạn MỘT bài đăng để gửi vào các nhóm Zalo của khách hàng/học viên CFC Vietnam. Văn bản thuần (không markdown), xuống dòng cho dễ đọc, emoji vừa phải, độ dài vừa phải (khoảng 80–220 từ), mở bằng dòng thu hút. Nội dung chính xác theo kiến thức ở trên; KHÔNG bịa số liệu, ngày giờ, giá, tên người; thiếu thông tin nào thì viết chỗ trống dạng [ghi rõ ...] để người đăng bổ sung. Kết bằng lời mời liên hệ/hotline nếu hợp. Chỉ trả về nội dung bài, không lời dẫn, không dấu [[...]].` }];
  const r = await claude({ system, messages: [{ role: 'user', content: 'Yêu cầu của người đăng: ' + String(brief).slice(0, 3000) }], max_tokens: 1500 });
  return parseReply(textOf(r)).text;
}

// ---- Hoạt náo viên ----
export async function genVibe(kind, ctx = {}) {
  const c = cfg(), t = vn(), sp = special(t);
  const recent = (ctx.recent || []).slice(-6).map(s => '- ' + String(s).replace(/\s+/g, ' ').slice(0, 160)).join('\n');
  const dayHint = ['cuối tuần, nghỉ ngơi', 'đầu tuần, tiếp thêm năng lượng', 'giữa tuần', 'giữa tuần', 'giữa tuần', 'sắp cuối tuần', 'cuối tuần, nghỉ ngơi'][t.dow];
  const system = `Bạn là ${c.botName}, một thành viên vui tính, "hoạt náo viên" của nhóm Zalo nội bộ${ctx.group ? ' "' + ctx.group + '"' : ''} của CFC Vietnam. Xưng "${c.selfCall}".
Hôm nay: ${DOW[t.dow]}, ${t.d}/${t.m}/${t.y} (${dayHint}).${sp ? ' Dịp đặc biệt: ' + sp + '.' : ''}
CÁCH NÓI: giống một người đồng nghiệp thật đang hoạt náo nhóm: ấm áp, vui, dí dỏm vừa phải, tiếng Việt tự nhiên như nhắn Zalo, 1–3 câu ngắn (được xuống dòng), 0–2 emoji hợp cảnh. Không sáo rỗng, không "kính chúc quý vị", không quảng cáo khóa học/dịch vụ, không markdown, không hashtag, không giới thiệu mình là AI.
${recent ? 'KHÔNG lặp lại ý hoặc câu đã dùng gần đây:\n' + recent + '\n' : ''}${c.vibeStyle ? 'Ghi chú của chủ nhóm về giọng điệu: ' + c.vibeStyle + '\n' : ''}Chỉ trả về đúng nội dung tin nhắn, không giải thích.`;
  const who = (ctx.people || []).map((p, i) => `{${i + 1}} = ${p.name}`).join('; ');
  const ask = {
    morning: `Viết lời chào buổi sáng cho cả nhóm, gợi năng lượng cho ngày mới.${sp ? ' Nhớ nhắc dịp đặc biệt hôm nay.' : ''}`,
    evening: `Viết lời chúc buổi tối cho cả nhóm: nghỉ ngơi, thư giãn, mai lại vui.${sp ? ' Có thể nhắc dịp đặc biệt hôm nay.' : ''}`,
    birthday: `Hôm nay là sinh nhật của: ${who}. Viết lời chúc mừng sinh nhật ấm áp, vui. BẮT BUỘC dùng đúng ký hiệu ${(ctx.people || []).map((_, i) => `{${i + 1}}`).join(', ')} để gọi tên từng người (hệ thống sẽ đổi thành @tag), đừng tự viết tên.`,
    welcome: `Có thành viên mới vào nhóm: ${who}. Viết lời chào mừng thân thiện, vui. Dùng đúng ký hiệu ${(ctx.people || []).map((_, i) => `{${i + 1}}`).join(', ')} để gọi tên (hệ thống đổi thành @tag).`,
    congrats: `${ctx.context ? 'Các tin gần đây trong nhóm:\n' + ctx.context + '\n\n' : ''}Thành viên {1} (${ctx.people?.[0]?.name || 'bạn'}) vừa nhắn: «${String(ctx.message || '').slice(0, 600)}»\nNếu đây là tin vui đáng chúc mừng (chốt được đơn/hợp đồng, đạt doanh số/KPI, thăng chức, kết quả tốt, tin vui cá nhân…) thì viết lời chúc mừng nhiệt tình, gọi {1}. Nếu KHÔNG phải tin vui (hỏi han, bàn việc, than phiền, thông báo thường), trả lời đúng một từ: SKIP. ${ctx.force ? '' : ''}`,
    chat: `${ctx.context ? 'Các tin gần đây trong nhóm:\n' + ctx.context + '\n\n' : ''}{1} (${ctx.people?.[0]?.name || 'bạn'}) vừa nhắn: «${String(ctx.message || '').slice(0, 600)}»\nNếu có thể chen vào một câu tự nhiên, duyên dáng cho không khí vui (đùa nhẹ, đồng cảm, hưởng ứng), hãy viết, gọi {1} nếu hợp. Nếu tin này là chuyện công việc nghiêm túc, riêng tư, hoặc không cần chen vào thì trả lời đúng một từ: SKIP.`,
  }[kind];
  if (!ask) throw err(400, 'Loại hoạt náo không hợp lệ');
  const r = await claude({ system, messages: [{ role: 'user', content: ask + (ctx.skipTest ? ' SKIPTEST' : '') }], max_tokens: 400 });
  let text = textOf(r).trim().replace(/^["“«]+|["”»]+$/g, '').replace(/\*\*/g, '').replace(/\[\[[A-Z]+\]\][^\n]*/g, '').trim();
  if (!text || /^SKIP\b/i.test(text)) return { skip: true };
  return { text };
}

// ---- Hiểu ý người dạy bot khi họ nhắn tự nhiên: gửi vào nhóm / dạy kiến thức / chat thường ----
export async function adminRoute(text, groupNames, history = []) {
  if (process.env.AI_MOCK) return { action: 'chat' };
  const c = cfg();
  const system = `Bạn là bộ phân loại ý định cho tin nhắn của CHỦ bot ${c.botName} (đang nhắn riêng cho bot trên Zalo). Chỉ trả về MỘT đối tượng JSON, không chữ nào khác.
Các nhóm Zalo bot đang ở (tên chính xác): ${JSON.stringify(groupNames.slice(0, 120))}
Chọn action:
1. "post": chủ muốn bot GỬI/NHẮN/ĐĂNG/CHÚC/THÔNG BÁO gì đó vào một hoặc nhiều nhóm (kể cả khi không nói "vào"). JSON: {"action":"post","groups":["tên nhóm chính xác trong danh sách"],"text":"nội dung tin sẽ gửi"}. Nếu chủ đã đưa nguyên văn thì dùng nguyên văn; nếu chỉ nêu ý (ví dụ "chào ngày mới") thì tự viết tin hoàn chỉnh, tự nhiên, thân thiện, xưng "em", văn bản thuần, không markdown, không lời dẫn. Nếu chủ nói tên nhóm gần đúng, chọn nhóm khớp nhất trong danh sách; nếu không chắc nhóm nào hoặc không có nhóm nào khớp, dùng "groups":[] và thêm "ask":"câu hỏi ngắn hỏi lại chủ".
2. "teach": chủ DẠY bot một kiến thức/quy tắc mới để dùng khi trả lời khách (ví dụ "từ nay học phí khóa A là...", "nhớ rằng ...", "khi khách hỏi X thì trả lời Y"). JSON: {"action":"teach","kind":"faq"|"rule","question":"câu hỏi/tiêu đề ngắn","answer":"nội dung đầy đủ, chính xác như chủ nói"}.
3. "chat": mọi trường hợp khác (hỏi han, trò chuyện, hỏi bot làm được gì, thử bot trả lời...). JSON: {"action":"chat"}.
Khi phân vân giữa post và chat, hỏi lại bằng post với groups rỗng và "ask". Không bao giờ bịa số liệu CFC khi viết tin.`;
  const msgs = [...history.slice(-6).map(m => ({ role: m.role, content: String(m.content).slice(0, 800) })), { role: 'user', content: String(text).slice(0, 3000) }];
  while (msgs.length && msgs[0].role !== 'user') msgs.shift();
  const merged = []; for (const m of msgs) { if (merged.length && merged.at(-1).role === m.role) merged.at(-1).content += '\n' + m.content; else merged.push({ ...m }); }
  try {
    const r = await claude({ system, messages: merged, max_tokens: 1200 });
    const m = textOf(r).match(/\{[\s\S]*\}/);
    const j = m ? JSON.parse(m[0]) : null;
    return j && ['post', 'teach', 'chat'].includes(j.action) ? j : { action: 'chat' };
  } catch (e) { return { action: 'chat', error: e.message }; }
}
