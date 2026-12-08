import Anthropic from '@anthropic-ai/sdk';
import { authed } from './_lib.js';

export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  if (!authed(req, res)) return;
  if (req.method !== 'POST') return res.status(405).end();
  if (!process.env.ANTHROPIC_API_KEY) return res.status(501).json({ error: 'no_key' });
  const { system, messages } = req.body || {};
  if (typeof system !== 'string' || !Array.isArray(messages) || !messages.length) return res.status(400).json({ error: 'Thiếu dữ liệu' });
  try {
    const client = new Anthropic();
    const r = await client.beta.messages.create({
      model: 'claude-opus-5-5',
      max_tokens: 4000,
      output_config: { effort: 'low' },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system,
      messages: messages.slice(-20).map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content) })),
    });
    if (r.stop_reason === 'refusal') return res.json({ text: '(Bot từ chối trả lời câu này)' });
    const text = r.content.filter(b => b.type === 'text').map(b => b.text).join('').trim();
    res.json({ text });
  } catch (e) {
    console.error(e);
    const code = e instanceof Anthropic.RateLimitError ? 429 : e instanceof Anthropic.AuthenticationError ? 502 : 500;
    res.status(code).json({ error: e.message || 'Lỗi gọi Claude' });
  }
}
