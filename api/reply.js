import Anthropic from '@anthropic-ai/sdk';
import { getVercelOidcToken } from '@vercel/oidc';
import { authed, load, update } from './_lib.js';
import { systemPrompt, parseReply } from './_prompt.js';

export const config = { maxDuration: 60 };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// POST {messages:[{role,content}], test?:bool, customer?:{id,name}} -> {text, miss, off}
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!authed(req, res)) return;
  if (req.method !== 'POST') return res.status(405).end();
  const { messages, test, customer } = req.body || {};
  if (!Array.isArray(messages) || !messages.length) return res.status(400).json({ error: 'Thiếu tin nhắn' });
  try {
    const { data } = await load();
    if (!test && data.cfg.botOn === 'off') return res.json({ off: true });
    const msgs = [];
    for (const m of messages.slice(-24)) {
      const role = m.role === 'assistant' ? 'assistant' : 'user', content = String(m.content || '').slice(0, 4000);
      if (!content) continue;
      if (msgs.length && msgs[msgs.length - 1].role === role) msgs[msgs.length - 1].content += '\n' + content;
      else msgs.push({ role, content });
    }
    while (msgs.length && msgs[0].role !== 'user') msgs.shift();
    if (!msgs.length) return res.status(400).json({ error: 'Thiếu tin nhắn của khách' });
    // Cached system prompt: the knowledge text is identical across customers, so repeat calls read it from cache.
    const system = [{ type: 'text', text: systemPrompt(data.cfg, Object.values(data.kb)), cache_control: { type: 'ephemeral' } }];
    // The owner / bot trainers chat with the hotline too: tell the model who they are (after the cached block, so the cache still hits).
    const owner = !!customer?.owner;
    if (owner) system.push({ type: 'text', text: `NGƯỜI ĐANG NHẮN KHÔNG PHẢI KHÁCH: đây là ${customer.name || 'chủ'} – chủ và người dạy bot Đồng hành CFC. Xưng "em", gọi "anh/chị ${customer.name || ''}" (theo cách họ tự xưng nếu có). Nhận ra họ, nói chuyện thân, vui, tự nhiên như đồng nghiệp thân với sếp, có thể đùa. Trả lời thẳng: có thể giải thích bot đang trả lời khách thế nào, thử trả lời câu hỏi mẫu nếu họ yêu cầu. Không xin số điện thoại, không mời gọi tư vấn, không thêm [[LEAD]]. Em đăng được tin vào nhóm Zalo số hotline đang ở: họ nhắn "nhắn vào nhóm <tên nhóm> ..." hoặc /viet tên nhóm | yêu cầu (em soạn nháp, họ gõ /dang để đăng), /gui tên nhóm | nội dung (đăng nguyên văn), /nhom (xem danh sách nhóm). Nhắc rằng họ dạy bot bằng lệnh /day, /sua, /huongdan khi phù hợp.` });
    if (customer?.group) system.push({ type: 'text', text: `TIN NHẮN TRONG NHÓM ZALO "${customer.group}": người nhắn vừa tag em. Mỗi tin của người dùng có dạng "Tên: nội dung". Trả lời ngắn gọn, đúng câu được hỏi, gọi đúng tên người hỏi; không nhắc thông tin riêng của khách khác.` });
    let r;
    if (process.env.ANTHROPIC_API_KEY) {
      // Direct Claude API (used only if someone sets their own key)
      r = await new Anthropic().messages.create({
        model: 'claude-sonnet-5-5', max_tokens: 4000, output_config: { effort: 'low' }, system, messages: msgs,
      });
    } else {
      // Vercel AI Gateway, authenticated by this project's OIDC token: no API key to manage
      const client = new Anthropic({ apiKey: await getVercelOidcToken(), baseURL: 'https://ai-gateway.vercel.sh' });
      r = await client.messages.create({ model: 'anthropic/claude-sonnet-5.5', max_tokens: 4000, output_config: { effort: 'low' }, system, messages: msgs });
    }
    if (r.stop_reason === 'refusal') return res.json({ text: data.cfg.fallback || '', miss: true });
    const out = parseReply(r.content.filter(b => b.type === 'text').map(b => b.text).join(''));
    const lastQ = msgs[msgs.length - 1].content;
    if (out.miss || (out.lead && !test && !owner)) {
      await update(d => {
        if (out.miss) { const id = uid(); d.gaps[id] = { id, q: lastQ.slice(0, 500), src: test ? 'Chat thử' : 'Zalo' + (customer?.name ? ' – ' + customer.name : ''), at: Date.now() }; }
        if (out.lead && !test && !owner) {
          const id = 'z' + (customer?.id || uid()), old = d.leads[id] || {};
          const L = out.lead, pick = k => String(L[k] || old[k] || '').slice(0, 300);
          d.leads[id] = { ...old, id, name: pick('name') || customer?.name || 'Khách Zalo', phone: pick('phone'), org: pick('org'), level: pick('level'), need: pick('need'), time: pick('time'),
            status: old.status || 'Đồng ý được liên hệ', note: old.note || 'Bot Zalo ghi nhận', createdAt: old.createdAt || Date.now(), updatedAt: Date.now() };
        }
      });
    }
    res.json(out);
  } catch (e) {
    console.error(e);
    const code = e instanceof Anthropic.RateLimitError ? 429 : e instanceof Anthropic.AuthenticationError ? 502 : e?.status === 402 ? 402 : (e.status || 500);
    res.status(code).json({ error: e.message || 'Lỗi gọi Claude' });
  }
}
