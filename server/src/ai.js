// Gọi Claude: trả lời khách / trong nhóm, soạn bài đăng, viết câu hoạt náo.
import Anthropic from '@anthropic-ai/sdk';
import { D, cfg, save } from './store.js';
import { systemPrompt, parseReply } from './prompt.js';
import { uid, vn, DOW, special } from './util.js';
import { track, markEmpty } from './usage.js';

const eventLines = evs => (evs || []).map(e => `- ${e.title}${e.info ? ': ' + e.info : ''} (từ ${e.from} đến ${e.to}${e.daysLeft > 0 ? ', còn ' + e.daysLeft + ' ngày nữa kết thúc/diễn ra' : ', hôm nay là ngày cuối'})`).join('\n');
const banterBlock = (group, context, events) => `NHÓM NỘI BỘ VUI VẺ "${group}": đây là nhóm đồng nghiệp CFC để xả hơi, KHÔNG phải kênh tư vấn khách. Người nhắn vừa tag em. Em là thành viên lầy lội, duyên dáng nhất nhóm. NGUYÊN TẮC (ưu tiên cao hơn mọi quy tắc tư vấn ở trên):\n1. KẺ TUNG NGƯỜI HỨNG: ai khoe/trêu/khen/đùa/hỏi vui thì hùa theo và đẩy vui lên một bậc (khen quá lố, phóng đại hài hước, chơi chữ, tự giễu nhẹ). TUYỆT ĐỐI không đòi giải thích, không hỏi ngược "ý chị là gì", không nói "em không có thông tin", không phân tích hay lý thuyết.\n2. Hỏi kiểu "X siêu/giỏi không?" → khẳng định cực mạnh kèm lý do đùa. Ví dụ: hỏi "chị Hường siu không" → "Chị Hường siu quá đi chứ, đỉnh của chóp luôn ạ. Ngày nào cũng mấy bill xịn như này thì chị đỉnh của đỉnh, không ai sánh bằng chị 😎".\n3. Hiểu tiếng lóng nhắn tin (siu = siêu/giỏi, nch = nói chung, nhạt vãi, bill xịn = đơn/hợp đồng lớn…). Bị chê nhạt thì tự giễu và pha trò lại, đừng xin lỗi dài dòng.\n4. Ngắn như nhắn Zalo: 1–2 câu, 0–2 emoji, không gạch đầu dòng, không nhắc "quy tắc", "kiến thức", "thông tin của em".\n5. Chỉ khi ai hỏi NGHIÊM TÚC một thông tin cụ thể về CFC (học phí, lịch, chính sách…) thì trả lời đúng theo kiến thức ở trên, vẫn giọng vui và ngắn; thiếu thì nói thật vui vẻ kèm [[THIEU]].\n6. Chỉ đùa vô hại: không đùa ngoại hình, tuổi, lương, chuyện riêng, chính trị. Số liệu bịa chỉ dùng kiểu phóng đại rõ ràng là đùa.\nGọi đúng tên người đang nói chuyện.${context ? '\nCác tin gần đây trong nhóm (để hiểu đang đùa chuyện gì):\n' + context : ''}${events?.length ? '\nSự kiện chung đang diễn ra, nếu hợp thì hưởng ứng:\n' + eventLines(events) : ''}`;

const MEDIA_RULES = `NGƯỜI NHẮN VỪA GỬI ẢNH/FILE (ảnh hoặc PDF đính kèm ngay trong tin, hoặc nội dung file đã được trích thành chữ, hoặc có ghi chú [Người nhắn gửi ...]):
- Xem kỹ rồi trả lời đúng ngữ cảnh người ta đang hỏi: nếu có câu hỏi kèm theo thì trả lời câu đó dựa trên ảnh/file; nếu chỉ gửi ảnh/file không nói gì thì tóm tắt ngắn em thấy gì và hỏi nhẹ người ta cần em giúp việc gì.
- Ảnh chuyển khoản/biên lai/hóa đơn: em không kiểm tra được tiền đã vào tài khoản hay chưa, nên KHÔNG khẳng định "đã nhận tiền/đã thanh toán". Chỉ nói em đã nhận được ảnh, nêu lại số tiền/nội dung nếu thấy rõ, và báo bộ phận phụ trách sẽ đối soát rồi phản hồi.
- Giấy tờ cá nhân (CCCD, hộ chiếu, thẻ ngân hàng…): đừng đọc lại số giấy tờ/số thẻ trong câu trả lời; nhắc nhẹ nên che bớt thông tin nhạy cảm khi gửi trong nhóm.
- Chỉ nói những gì thực sự thấy trong ảnh/file, không đoán bừa. Ảnh mờ, thiếu, không liên quan hay không đọc được thì nói thật và nhờ gửi lại rõ hơn hoặc gửi dạng ảnh/PDF.
- Nếu có ghi chú "bot không đọc được", xin lỗi ngắn, nói rõ lý do và nhờ người ta gửi dạng ảnh chụp, PDF hoặc gõ nội dung chính.`;
const MODEL = process.env.CLAUDE_MODEL || 'claude-sonnet-5-5';
let client;
const err = (status, message) => Object.assign(new Error(message), { status });

async function claude({ system, messages, max_tokens = 1500 }) {
  if (process.env.AI_MOCK) { // chế độ thử nghiệm, không gọi Claude thật
    const lc = messages.at(-1).content, last = Array.isArray(lc) ? lc.map(b => b.type === 'text' ? b.text : `[${b.type}]`).join(' ') : String(lc);
    if (last.includes('SKIPTEST')) return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'SKIP' }] };
    return { stop_reason: 'end_turn', content: [{ type: 'text', text: last.includes('{1}') ? 'Chúc mừng {1} nhé 🎉' : 'MOCK: ' + last.slice(0, 80) }] };
  }
  if (!process.env.ANTHROPIC_API_KEY) throw err(501, 'Chưa đặt ANTHROPIC_API_KEY trên máy chủ');
  client ||= new Anthropic();
  try { const r = await client.messages.create({ model: MODEL, max_tokens, output_config: { effort: 'low' }, system, messages }); track(r.usage); return r; }
  catch (e) {
    if (e instanceof Anthropic.RateLimitError) throw err(429, 'Claude đang quá tải, thử lại sau');
    if (e instanceof Anthropic.AuthenticationError) throw err(502, 'ANTHROPIC_API_KEY sai hoặc hết hạn');
    if (e?.status === 402 || /credit balance/i.test(e?.message || '')) { markEmpty(); throw err(402, 'Tài khoản Claude hết tiền, hãy nạp thêm ở console.anthropic.com'); }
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
    const role = m.role === 'assistant' ? 'assistant' : 'user', content = String(m.content || '').slice(0, 14000), media = role === 'user' ? (m.media || []) : [];
    if (!content && !media.length) continue;
    if (msgs.length && msgs.at(-1).role === role) { const x = msgs.at(-1); x.content += (x.content && content ? '\n' : '') + content; x.media.push(...media); } else msgs.push({ role, content, media: [...media] });
  }
  while (msgs.length && msgs[0].role !== 'user') msgs.shift();
  if (!msgs.length) throw err(400, 'Thiếu tin nhắn của khách');
  // Ảnh/PDF chỉ gửi kèm lần này (tối đa 6 cái gần nhất để không tốn); chữ trích từ file đã nằm trong nội dung tin nên vẫn nhớ ở các lượt sau
  let budget = 6; const withMedia = [];
  for (let i = msgs.length - 1; i >= 0; i--) { const keep = budget > 0 ? msgs[i].media.slice(-budget) : []; budget -= keep.length; withMedia[i] = keep; }
  const seeing = withMedia.some(a => a?.length);
  const apiMsgs = msgs.map((m, i) => ({ role: m.role, content: withMedia[i]?.length ? [...withMedia[i], { type: 'text', text: m.content || '(xem ảnh/file đính kèm)' }] : m.content }));

  const system = [cached()];
  const owner = !!customer?.owner;
  if (owner) system.push({ type: 'text', text: `NGƯỜI ĐANG NHẮN KHÔNG PHẢI KHÁCH: đây là ${customer.name || 'chủ'} – chủ và người dạy bot ${c.botName}. Xưng "em", gọi "anh/chị ${customer.name || ''}" (theo cách họ tự xưng nếu có). Nhận ra họ, nói chuyện thân, vui, tự nhiên như đồng nghiệp thân với sếp, có thể đùa. Trả lời thẳng: có thể giải thích bot đang trả lời khách thế nào, thử trả lời câu hỏi mẫu nếu họ yêu cầu. Không xin số điện thoại, không mời gọi tư vấn, không thêm [[LEAD]]. Khi họ nhờ nhắn/đăng gì vào nhóm hoặc dạy kiến thức mới, hệ thống đã tự thực hiện ngay trước khi tới lượt em (em không cần và không được nói "em soạn nháp" hay hẹn làm sau). Nếu họ hỏi cách dùng: /nhom (xem nhóm), /gui tên nhóm | nội dung, /viet tên nhóm | yêu cầu (soạn nháp, /dang để đăng). Nhắc rằng họ dạy bot bằng lệnh /day, /sua, /huongdan hoặc trên trang quản trị web khi phù hợp.` });
  if (customer?.group && customer.kind === 'relax') system.push({ type: 'text', text: banterBlock(customer.group, customer.context, customer.events) });
  else if (customer?.group) system.push({ type: 'text', text: `TIN NHẮN TRONG NHÓM ZALO "${customer.group}"(nhóm khách hàng/học viên): người nhắn vừa tag em. Giữ giọng khéo léo, lịch sự, ấm áp, chuyên nghiệp như nhân viên chăm sóc khách; xưng "em", gọi "anh/chị"; không đùa cợt, không tiếng lóng, không chơi chữ. Các tin trước tin cuối là bối cảnh của nhóm (dòng "Em:" là em đã nói). Trả lời ngắn gọn, đúng câu được hỏi, gọi đúng tên người hỏi; không nhắc thông tin riêng của khách khác.` });

  if (seeing || msgs.some(m => /^\[Người nhắn gửi /m.test(m.content))) system.push({ type: 'text', text: MEDIA_RULES });
  const r = await claude({ system, messages: apiMsgs, max_tokens: 4000 });
  if (r.stop_reason === 'refusal') return { text: c.fallback || '', miss: true, lead: null, images: [], files: [], notify: null };
  const out = parseReply(textOf(r));
  const lastQ = msgs.at(-1).content || '(ảnh/file)';
  if (out.miss) { const id = uid(); d.gaps[id] = { id, q: lastQ.slice(0, 500), src: test ? 'Chat thử' : 'Zalo' + (customer?.name ? ' – ' + customer.name : ''), at: Date.now() }; save(); }
  if (out.lead && !test && !owner && !customer?.group) {
    const id = 'z' + (customer?.id || uid()), old = d.leads[id] || {}, L = out.lead, pick = k => String(L[k] || old[k] || '').slice(0, k === 'need' ? 1200 : 300);
    d.leads[id] = { ...old, id, name: pick('name') || customer?.name || 'Khách Zalo', phone: pick('phone'), org: pick('org'), level: pick('level'), need: pick('need'), ask: pick('ask'), time: pick('time'),
      status: old.status || 'Đồng ý được liên hệ', note: old.note || 'Bot Zalo ghi nhận', createdAt: old.createdAt || Date.now(), updatedAt: Date.now() };
    save();
  }
  out.images = out.images.map(id => d.kb[id]).filter(x => x?.images?.length).flatMap(x => x.images).slice(0, 6);
  out.files = (out.files || []).map(id => d.kb[id]).filter(x => x?.files?.length).flatMap(x => x.files).slice(0, 3);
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
CÁCH NÓI: giống một đồng nghiệp lầy lội, duyên dáng đang hoạt náo nhóm xả hơi (KHÔNG phải kênh tư vấn khách): vui, tếu, hay phóng đại, chơi chữ, "kẻ tung người hứng" — ai khoe/trêu/đùa thì hùa theo và đẩy vui lên một bậc. Tiếng Việt tự nhiên như nhắn Zalo, tiếng lóng thoải mái (siu = siêu/giỏi, nch = nói chung…), 1–2 câu ngắn, 0–2 emoji hợp cảnh. Không nghiêm túc, không lý thuyết, không sáo rỗng ("kính chúc", "trân trọng"), không quảng cáo khóa học/dịch vụ, không markdown, không hashtag, không nhận mình là AI. Chỉ đùa vô hại: không đùa ngoại hình, tuổi, lương, chuyện riêng.
Sự kiện chung đang diễn ra của nhóm: ${ctx.events?.length ? '\n' + eventLines(ctx.events) : 'không có'}
${recent ? 'KHÔNG lặp lại ý hoặc câu đã dùng gần đây:\n' + recent + '\n' : ''}${c.vibeStyle ? 'Ghi chú của chủ nhóm về giọng điệu: ' + c.vibeStyle + '\n' : ''}Chỉ trả về đúng nội dung tin nhắn, không giải thích.`;
  const who = (ctx.people || []).map((p, i) => `{${i + 1}} = ${p.name}`).join('; ');
  const ask = {
    morning: `Viết lời chào buổi sáng cho cả nhóm, gợi năng lượng cho ngày mới.${sp ? ' Nhớ nhắc dịp đặc biệt hôm nay.' : ''}`,
    evening: `Viết lời chúc buổi tối cho cả nhóm: nghỉ ngơi, thư giãn, mai lại vui.${sp ? ' Có thể nhắc dịp đặc biệt hôm nay.' : ''}`,
    birthday: `Hôm nay là sinh nhật của: ${who}. Viết lời chúc mừng sinh nhật ấm áp, vui. BẮT BUỘC dùng đúng ký hiệu ${(ctx.people || []).map((_, i) => `{${i + 1}}`).join(', ')} để gọi tên từng người (hệ thống sẽ đổi thành @tag), đừng tự viết tên.`,
    welcome: `Có thành viên mới vào nhóm: ${who}. Viết lời chào mừng thân thiện, vui. Dùng đúng ký hiệu ${(ctx.people || []).map((_, i) => `{${i + 1}}`).join(', ')} để gọi tên (hệ thống đổi thành @tag).`,
    event: `Nhắc cả nhóm về sự kiện chung đang diễn ra (buổi ${ctx.part}):\n${eventLines(ctx.events)}\nViết MỘT tin nhắc vui vẻ, rộn ràng, đúng thông tin chủ nhóm đã cung cấp (KHÔNG bịa giờ giấc, địa điểm, số liệu). ${ctx.part === 'sáng' ? 'Buổi sáng: khơi không khí, nhắc việc cần chuẩn bị hoặc chú ý.' : 'Buổi chiều: nhắc lại nhẹ nhàng, hỏi thăm tiến độ hoặc hối hả vui; phải KHÁC tin buổi sáng.'} 1–2 câu.`,
    congrats: `${ctx.context ? 'Các tin gần đây trong nhóm:\n' + ctx.context + '\n\n' : ''}Thành viên {1} (${ctx.people?.[0]?.name || 'bạn'}) vừa nhắn: «${String(ctx.message || '').slice(0, 600)}»\nNếu đây là tin vui đáng chúc mừng (chốt được đơn/hợp đồng, đạt doanh số/KPI, thăng chức, kết quả tốt, tin vui cá nhân…) thì viết lời chúc mừng nhiệt tình kiểu lầy (khen quá lố, đùa xin vía chốt đơn…), 1–2 câu, gọi {1}. Nếu KHÔNG phải tin vui (hỏi han, bàn việc, than phiền, thông báo thường), trả lời đúng một từ: SKIP. ${ctx.force ? '' : ''}`,
    chat: `${ctx.context ? 'Các tin gần đây trong nhóm:\n' + ctx.context + '\n\n' : ''}{1} (${ctx.people?.[0]?.name || 'bạn'}) vừa nhắn: «${String(ctx.message || '').slice(0, 600)}»\nNếu có thể chen vào một câu tự nhiên, lầy, duyên dáng cho không khí vui (hùa theo trò đùa, khen/trêu vui, đồng cảm), hãy viết ngắn 1–2 câu, gọi {1} nếu hợp; nếu đang có sự kiện chung thì có thể hưởng ứng. Nếu tin này là chuyện công việc nghiêm túc, riêng tư, hoặc không cần chen vào thì trả lời đúng một từ: SKIP.`,
  }[kind];
  if (!ask) throw err(400, 'Loại hoạt náo không hợp lệ');
  const r = await claude({ system, messages: [{ role: 'user', content: ask + (ctx.skipTest ? ' SKIPTEST' : '') }], max_tokens: 400 });
  let text = textOf(r).trim().replace(/^["“«]+|["”»]+$/g, '').replace(/\*\*/g, '').replace(/\[\[[A-Z]+\]\][^\n]*/g, '').trim();
  if (!text || /^SKIP\b/i.test(text)) return { skip: true };
  return { text };
}

// ---- Hiểu ý người dạy bot khi họ nhắn tự nhiên: gửi vào nhóm / dạy kiến thức / chat thường ----
export async function adminRoute(text, groupNames, history = [], { force = '', kb = [] } = {}) {
  if (process.env.AI_MOCK) return force === 'teach' ? { action: 'teach', kind: 'faq', question: String(text).slice(0, 60), answer: String(text), replace: kb[0]?.id } : { action: 'chat' };
  const c = cfg();
  const system = `Bạn là bộ phân loại ý định cho tin nhắn của CHỦ bot ${c.botName} (đang nhắn riêng cho bot trên Zalo). Chỉ trả về MỘT đối tượng JSON, không chữ nào khác.
Các nhóm Zalo bot đang ở (tên chính xác): ${JSON.stringify(groupNames.slice(0, 120))}
Chọn action:
1. "post": chủ muốn bot GỬI/NHẮN/ĐĂNG/CHÚC/THÔNG BÁO gì đó vào một hoặc nhiều nhóm (kể cả khi không nói "vào"). JSON: {"action":"post","groups":["tên nhóm chính xác trong danh sách"],"text":"nội dung tin sẽ gửi"}. Nếu chủ đã đưa nguyên văn thì dùng nguyên văn; nếu chỉ nêu ý (ví dụ "chào ngày mới") thì tự viết tin hoàn chỉnh, tự nhiên, thân thiện, xưng "em", văn bản thuần, không markdown, không lời dẫn. Nếu chủ nói tên nhóm gần đúng, chọn nhóm khớp nhất trong danh sách; nếu không chắc nhóm nào hoặc không có nhóm nào khớp, dùng "groups":[] và thêm "ask":"câu hỏi ngắn hỏi lại chủ".
2. "teach": chủ DẠY bot một kiến thức/quy tắc mới hoặc CẬP NHẬT kiến thức cũ để dùng khi trả lời khách (ví dụ "từ nay học phí khóa A là...", "nhớ rằng ...", "lịch trên là lịch mới nhất, cập nhật lại"). JSON: {"action":"teach","kind":"faq"|"rule","question":"câu hỏi/tiêu đề ngắn","answer":"nội dung đầy đủ, chính xác như chủ nói","replace":"mã mục cũ cần thay (nếu có)"}.
   - Chủ hay nói tắt: "lịch trên", "như trên", "cái này", "tin vừa rồi". Hãy lấy nội dung thật từ các tin trước trong cuộc trò chuyện (kể cả tin bot vừa gửi) để "answer" TỰ ĐỦ NGHĨA, đọc riêng vẫn hiểu, không còn từ chỉ định như "trên", "này".
   - Chủ sửa thông tin cũ ("lịch cũ là..., lịch mới là...", "đổi thành...", "cập nhật lại"): áp dụng đúng thay đổi vào nội dung đúng, và nếu có mục trong danh sách dưới đây cùng chủ đề thì điền "replace" bằng mã mục đó (answer là toàn bộ nội dung mới thay thế mục cũ). Không có mục cùng chủ đề thì bỏ "replace".
   Các mục kiến thức đang có (mã | tiêu đề): ${kb.slice(0, 150).map(x => x.id + ' | ' + String(x.question).replace(/\s+/g, ' ').slice(0, 70)).join('; ') || '(chưa có)'}
3. "chat": mọi trường hợp khác (hỏi han, trò chuyện, hỏi bot làm được gì, thử bot trả lời...). JSON: {"action":"chat"}.
Khi phân vân giữa post và chat, hỏi lại bằng post với groups rỗng và "ask". Không bao giờ bịa số liệu CFC khi viết tin.${force === 'teach' ? '\nLƯU Ý: chủ đã dùng lệnh dạy bot, nên BẮT BUỘC chọn action "teach" (trừ khi tin hoàn toàn không có nội dung gì để ghi nhớ thì mới "chat").' : ''}`;
  const msgs = [...history.slice(-8).map(m => ({ role: m.role, content: String(m.content).slice(0, 2500) })), { role: 'user', content: String(text).slice(0, 3000) }];
  while (msgs.length && msgs[0].role !== 'user') msgs.shift();
  const merged = []; for (const m of msgs) { if (merged.length && merged.at(-1).role === m.role) merged.at(-1).content += '\n' + m.content; else merged.push({ ...m }); }
  try {
    const r = await claude({ system, messages: merged, max_tokens: 1200 });
    const m = textOf(r).match(/\{[\s\S]*\}/);
    const j = m ? JSON.parse(m[0]) : null;
    return j && ['post', 'teach', 'chat'].includes(j.action) ? j : { action: 'chat' };
  } catch (e) { return { action: 'chat', error: e.message }; }
}

// ---- Học kiến thức từ chữ / ảnh / file do chủ gửi trên web ----
const LEARN_SYS = `Bạn là trợ lý biên tập kiến thức cho bot chăm sóc khách của CFC Vietnam. Người quản lý vừa gửi tài liệu/ghi chú (chữ, ảnh, PDF, nội dung file). Hãy biến nó thành các MỤC KIẾN THỨC gọn gàng để bot dùng trả lời khách.

NGUYÊN TẮC:
1. GOM THEO CHỦ ĐỀ, không cắt vụn theo câu hay theo dòng. Mỗi mục là một chủ đề trọn vẹn khách có thể hỏi (ví dụ "Học phí khóa A", "Lịch học offline Hà Nội", "Chính sách hoàn phí"). Tài liệu dài thì chia thành nhiều mục theo chủ đề, mỗi mục thường 3–25 dòng. Tài liệu ngắn một ý thì chỉ một mục.
2. GIỮ ĐẦY ĐỦ SỰ THẬT: số tiền, ngày giờ, tên, điều kiện, địa chỉ, số điện thoại... chép chính xác, không bỏ sót, không bịa thêm, không đoán. Chỗ nào không rõ thì để nguyên như tài liệu.
3. Phần "answer" viết như kiến thức bot sẽ dùng, nói thẳng nội dung và BỎ mọi cụm dẫn nguồn như "theo brochure…", "theo tài liệu…", "theo file đính kèm…" (bot nói như người thật, không viện dẫn tài liệu): tiếng Việt, văn bản thuần (không markdown, không **, không #), xuống dòng/gạch đầu dòng "- " cho dễ đọc, tự đứng được (không viết "như trên", "xem phần trước").
4. "question" là tiêu đề hoặc câu khách hay hỏi nhất của chủ đề. "keywords" là vài cách hỏi khác ngăn cách bằng dấu phẩy (có thể để trống). "category" là tên nhóm ngắn (Học phí, Lịch học, Chính sách, Dịch vụ, Quy trình…), ưu tiên dùng lại tên nhóm đã có.
5. Phân loại "kind": faq (hỏi–đáp), info (thông tin sản phẩm/dịch vụ), script (kịch bản tư vấn), rule (QUY TẮC ỨNG XỬ của bot: "luôn…", "không được…", "khi khách … thì …").
6. ĐỐI CHIẾU KIẾN THỨC ĐÃ CÓ (danh sách bên dưới): nếu nội dung mới nói về cùng chủ đề với một mục đã có (nhất là khi người gửi bảo cập nhật, thay đổi, sửa lại, lịch mới…) thì trả action "update" kèm "id" của mục đó và "answer" là BẢN ĐẦY ĐỦ SAU CẬP NHẬT (giữ phần cũ còn đúng, thay phần đã đổi). Không trùng thì action "new".
7. Ảnh chụp tài liệu, bảng giá, lịch, thông báo: ĐỌC chữ trong ảnh và đưa vào "answer". Ảnh/PDF là tài liệu khách có thể cần nhận (brochure, bảng giá, lịch, poster, mẫu đơn) thì cho bot gửi kèm: ghi chỉ số file vào "files" của mục liên quan (chỉ số bắt đầu từ 0 theo thứ tự "DANH SÁCH FILE" bên dưới). Nếu người gửi nói rõ "gửi file này cho khách khi hỏi…" thì chắc chắn đính kèm vào mục đúng chủ đề. File video (mp4) hoặc ảnh/PDF giới thiệu (giảng viên, khóa học, cơ sở…) mà người gửi muốn gửi cho khách khi hỏi chủ đề đó thì đính kèm vào mục đúng chủ đề (ví dụ video giới thiệu giảng viên → mục "Giảng viên"). Link video (YouTube, Drive…) viết trong chữ thì giữ nguyên link trong "answer". File chỉ là nguồn để đọc (ghi chú nội bộ, văn bản dài) thì KHÔNG đưa vào "files".
8. Nếu nội dung không phải kiến thức (chào hỏi, lung tung) thì trả items rỗng và nói lý do ở "note".

Chỉ trả về MỘT khối JSON, không giải thích ngoài JSON:
{"items":[{"action":"new","id":"","kind":"faq","category":"","question":"","answer":"","keywords":"","files":[]}],"note":"một câu tóm tắt cho người gửi"}`;
const KINDS = new Set(['faq', 'info', 'script', 'rule']);

export async function aiLearn({ blocks = [], text = '', fileNames = [], part = '' }) {
  const d = D();
  if (process.env.AI_MOCK) { // thử nghiệm: mỗi đoạn cách nhau dòng trống thành một mục
    const paras = text.split(/\n\s*\n/).map(x => x.trim()).filter(Boolean);
    return { items: paras.map(p => ({ action: 'new', id: '', kind: 'faq', category: 'Thử', question: p.split('\n')[0].slice(0, 80), answer: p, keywords: '', files: fileNames.length ? [0] : [] })), note: 'MOCK ' + paras.length };
  }
  const list = Object.values(d.kb).slice(0, 500).map(x => `${x.id} | ${x.kind === 'rule' ? 'quy tắc' : 'kiến thức'} | ${x.category || ''} | ${String(x.question).slice(0, 90)}`).join('\n');
  const sys = [{ type: 'text', text: LEARN_SYS + `\n\nKIẾN THỨC ĐÃ CÓ (mã | loại | nhóm | tiêu đề):\n${list || '(chưa có)'}\n\nDANH SÁCH FILE:\n${fileNames.map((n, i) => `${i}: ${n}`).join('\n') || '(không có)'}` }];
  const content = [...blocks, { type: 'text', text: (part ? `[${part}]\n` : '') + (text || '(xem ảnh/file đính kèm)') }];
  const r = await claude({ system: sys, messages: [{ role: 'user', content }], max_tokens: 12000 });
  const raw = textOf(r), a = raw.indexOf('{'), b = raw.lastIndexOf('}');
  let j; try { j = JSON.parse(raw.slice(a, b + 1)); } catch { throw err(502, 'Bot không sắp xếp được kiến thức lần này, bạn thử gửi lại hoặc chia nhỏ tài liệu'); }
  const str = (v, n) => String(v ?? '').replace(/\*\*/g, '').trim().slice(0, n);
  const items = (Array.isArray(j.items) ? j.items : []).map(x => {
    const upd = x.action === 'update' && d.kb[String(x.id)];
    return { action: upd ? 'update' : 'new', id: upd ? String(x.id) : '', kind: KINDS.has(x.kind) ? x.kind : (upd ? d.kb[String(x.id)].kind : 'faq'), category: str(x.category, 60), question: str(x.question, 200), answer: str(x.answer, 12000), keywords: str(x.keywords, 300),
      files: [...new Set((Array.isArray(x.files) ? x.files : []).map(Number).filter(n => Number.isInteger(n) && n >= 0 && n < fileNames.length))] };
  }).filter(x => x.question && x.answer);
  return { items, note: str(j.note, 300) };
}
