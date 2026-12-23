// Theo dõi chi phí Claude: cộng dồn token mỗi lần gọi, ước tính số dư còn lại theo số dư chủ nhập, cảnh báo qua Zalo khi sắp hết.
// (Anthropic không cho khóa API thường tra số dư, nên số dư là ước tính: chủ nhập số dư hiện tại, app trừ dần phần đã dùng.)
import { D, save, cfg, event } from './store.js';
import { Z, sendText, online, ThreadType } from './zalo.js';
import { vn, log } from './util.js';

// USD / triệu token, Claude Sonnet 5.5 (bảng giá chính thức): nhập 2, xuất 10, ghi cache 2.5, đọc cache 0.1
export const PRICE = { in: 2, out: 10, cw: 2.5, cr: 0.1 };
export const VND = 25500;
const U = () => (D().state.usage ||= { days: {}, total: 0, calls: 0, bal: null, emptyAt: 0, warnAt: 0 });
export const cost = u => ((u.input_tokens || 0) * PRICE.in + (u.output_tokens || 0) * PRICE.out + (u.cache_creation_input_tokens || 0) * PRICE.cw + (u.cache_read_input_tokens || 0) * PRICE.cr) / 1e6;
const remaining = u => (u.bal ? u.bal.usd - (u.total - u.bal.spent0) : null);
const lowLine = u => Math.max(1.5, (u.bal?.usd || 0) * 0.15);

export function track(usage) {
  if (!usage) return 0;
  const u = U(), c = cost(usage), k = vn().date, d = (u.days[k] ||= { usd: 0, calls: 0, in: 0, out: 0 });
  d.usd += c; d.calls++; d.in += (usage.input_tokens || 0) + (usage.cache_creation_input_tokens || 0) + (usage.cache_read_input_tokens || 0); d.out += usage.output_tokens || 0;
  u.total += c; u.calls++; u.emptyAt = 0;
  const keys = Object.keys(u.days).sort(); for (const old of keys.slice(0, -60)) delete u.days[old];
  save(); checkLow(); return c;
}
export function markEmpty() { const u = U(); const first = !u.emptyAt || Date.now() - u.emptyAt > 6 * 3600e3; u.emptyAt = Date.now(); save(); if (first) { event('loi', 'Tài khoản Claude hết tiền: bot tạm không trả lời được. Hãy nạp thêm ở console.anthropic.com'); alertOwner('⚠️ Tài khoản Claude của bot đã HẾT TIỀN nên bot tạm không trả lời được khách. Anh/chị nạp thêm ở console.anthropic.com (mục Billing) giúp em nhé.'); } }
export function setBalance(usd) { const u = U(); u.bal = { usd, at: Date.now(), spent0: u.total }; u.warnAt = 0; u.emptyAt = 0; save(); }

async function alertOwner(text) {
  try { const id = (cfg().adminIds || [])[0]; if (id && online()) await sendText(String(id), text, ThreadType.User); } catch (e) { log('Không nhắn được cảnh báo cho chủ:', e.message); }
}
function checkLow() {
  const u = U(), r = remaining(u); if (r == null || r > lowLine(u) || Date.now() - u.warnAt < 20 * 3600e3) return;
  u.warnAt = Date.now(); save();
  const msg = `Số dư Claude còn khoảng $${Math.max(r, 0).toFixed(2)} (~${Math.round(Math.max(r, 0) * VND / 1000) * 1000}đ, ước tính). Anh/chị nạp thêm ở console.anthropic.com (mục Billing) để bot không bị gián đoạn nhé.`;
  event('loi', msg); alertOwner('⚠️ ' + msg);
}

export function usageInfo() {
  const u = U(), t = vn(), today = u.days[t.date]?.usd || 0, mk = t.date.slice(0, 7);
  const month = Object.entries(u.days).filter(([k]) => k.startsWith(mk)).reduce((s, [, v]) => s + v.usd, 0);
  const last7 = Object.entries(u.days).sort().slice(-7), avg = last7.length ? last7.reduce((s, [, v]) => s + v.usd, 0) / Math.max(last7.length, 1) : 0;
  const rem = remaining(u);
  return { today, month, total: u.total, calls: u.calls, avgDay: avg, rem, balUsd: u.bal?.usd ?? null, balAt: u.bal?.at || 0, daysLeft: rem != null && avg > 0 ? Math.floor(Math.max(rem, 0) / avg) : null,
    low: rem != null && rem <= lowLine(u), empty: !!u.emptyAt, vnd: VND, days: Object.entries(u.days).sort().slice(-14).map(([k, v]) => ({ d: k, usd: v.usd })) };
}
