// Hoạt náo viên cho các nhóm bật "Hoạt náo" (ví dụ FCER Relax): chào sáng/tối, sinh nhật, chào thành viên mới,
// chúc mừng khi có tin vui, và (tùy chọn) góp vui. Có giờ yên tĩnh, giới hạn số tin/ngày, giãn cách tối thiểu.
import { D, cfg, num, save, event } from './store.js';
import { Z, online, sendText, ThreadType, nameOf, fillMemberNames } from './zalo.js';
import { genVibe } from './ai.js';
import { log, vn, hm, hash, rand, sleep } from './util.js';

const WIN = 90; // phút: quá hẹn quá xa thì bỏ (tránh chúc "chào buổi sáng" lúc trưa)
const ctx = new Map(); // gid -> [{from,uid,text,at}] vài tin gần nhất để hiểu ngữ cảnh

const V = () => { const s = D().state; if (!s.vibe || s.vibe.date !== vn().date) s.vibe = { date: vn().date, sent: {}, count: {}, last: s.vibe?.last || {}, who: {}, recent: s.vibe?.recent || {} }; return s.vibe; };
const on = k => cfg()[k] !== 'off';
const groups = () => Object.values(D().groups).filter(g => g.vibe === 'on' && !g.missing);
const quiet = t => { const a = hm(cfg().vibeQuietFrom), b = hm(cfg().vibeQuietTo); if (a == null || b == null) return false; return a <= b ? t.min >= a && t.min < b : t.min >= a || t.min < b; };
const gapOk = gid => Date.now() - (V().last[gid] || 0) >= num('vibeMinGapMin', 20) * 60e3;
const chatGapOk = gid => Date.now() - (V().last[gid] || 0) >= num('vibeChatGapMin', 4) * 60e3;
// Sự kiện chung đang diễn ra (từ ngày … đến ngày …), áp cho mọi nhóm hoạt náo hoặc một nhóm cụ thể
export function eventsFor(gid, t = vn()) {
  return Object.values(D().occ || {}).filter(e => e.title && e.from && e.to && e.from <= t.date && t.date <= e.to && (!e.gid || e.gid === gid))
    .map(e => ({ title: e.title, info: e.info || '', from: e.from, to: e.to, daysLeft: Math.round((Date.UTC(...e.to.split('-').map((n, i) => i === 1 ? +n - 1 : +n)) - Date.UTC(t.y, t.m - 1, t.d)) / 864e5) }));
}
const capOk = gid => (V().count[gid] || 0) < num('vibeMaxPerDay', 8);

// "Chúc mừng {1} nhé" + people[{uid,name}] -> {msg, mentions}
export function withMentions(text, people) {
  let msg = '', mentions = [], i = 0; const re = /\{(\d+)\}/g; let m;
  while ((m = re.exec(text))) {
    msg += text.slice(i, m.index); i = m.index + m[0].length;
    const p = people[+m[1] - 1];
    if (!p) continue;
    const tag = '@' + (p.name || 'bạn');
    if (p.uid) mentions.push({ uid: p.uid, pos: msg.length, len: tag.length });
    msg += tag;
  }
  return { msg: msg + text.slice(i), mentions };
}

async function say(gid, text, people = [], kind = 'vibe', quote) {
  const { msg, mentions } = withMentions(text, people);
  await sendText(gid, msg, ThreadType.Group, { mentions, quote });
  const v = V(); v.last[gid] = Date.now(); v.count[gid] = (v.count[gid] || 0) + 1;
  (v.recent[gid] ||= []).push(msg.slice(0, 160)); if (v.recent[gid].length > 6) v.recent[gid].shift();
  event('vibe', `${kind}: ${msg.slice(0, 120)}`, gid); save();
  log('Hoạt náo', D().groups[gid]?.name, '|', kind, msg.slice(0, 60).replace(/\n/g, ' '));
}

// ---- theo giờ: chào sáng, chúc tối, sinh nhật ----
export async function tick() {
  if (!online() || !on('vibeOn')) return;
  const t = vn(), v = V();
  if (quiet(t)) return;
  const weekend = t.dow === 0 || t.dow === 6;
  for (const g of groups()) {
    const jit = hash(g.id + v.date) % 21 - 10; // lệch ±10 phút giữa các nhóm
    const slots = [
      ['morning', on('vibeMorning') && (!weekend || on('vibeWeekend')) && hm(cfg().vibeMorningTime)],
      ['evening', on('vibeEvening') && (!weekend || on('vibeWeekend')) && hm(cfg().vibeEveningTime)],
      ['birthday', on('vibeBirthday') && hm(cfg().vibeBirthdayTime)],
    ];
    const evs = eventsFor(g.id, t);
    if (evs.length) slots.push(['evtAm', hm(cfg().vibeEvtAmTime)], ['evtPm', hm(cfg().vibeEvtPmTime)]);
    for (const [kind, base] of slots) {
      if (base == null || base === false) continue;
      const at = base + jit, key = `${kind}|${g.id}`;
      if (v.sent[key] || t.min < at || t.min > at + WIN) continue;
      if (!gapOk(g.id) || !capOk(g.id)) continue;
      v.sent[key] = Date.now(); save(); // đánh dấu trước để không gửi lặp nếu lỗi
      try {
        if (kind === 'birthday') {
          const people = Object.values(D().bdays).filter(b => +b.day === t.d && +b.month === t.m && (!b.gid || b.gid === g.id))
            .map(b => ({ uid: b.uid || '', name: b.name })).slice(0, 5);
          if (!people.length) continue;
          const r = await genVibe('birthday', { group: g.name, people, recent: V().recent[g.id] });
          if (!r.skip) await say(g.id, r.text, people, 'sinh nhật');
        } else if (kind === 'evtAm' || kind === 'evtPm') {
          const r = await genVibe('event', { group: g.name, events: evs, part: kind === 'evtAm' ? 'sáng' : 'chiều', recent: V().recent[g.id] });
          if (!r.skip) await say(g.id, r.text, [], kind === 'evtAm' ? 'nhắc sự kiện (sáng)' : 'nhắc sự kiện (chiều)');
        } else {
          const r = await genVibe(kind, { group: g.name, recent: V().recent[g.id] });
          if (!r.skip) await say(g.id, r.text, [], kind === 'morning' ? 'chào sáng' : 'chúc tối');
        }
      } catch (e) { event('vibe', `LỖI hoạt náo ${kind} ở ${g.name}: ${e.message}`, g.id); log('Hoạt náo lỗi:', e.message); }
      await sleep(rand(20, 60) * 1000); // nhóm kế tiếp cách vài chục giây
    }
  }
}

// ---- khi có tin trong nhóm ----
const GOOD = /(chốt|chot|ký được|ky duoc|hợp đồng|hop dong|\bhđ\b|doanh số|doanh so|\bdeal\b|đạt|vượt|vuot|kpi|thăng chức|thang chuc|top \d|mới ký|moi ky|đơn hàng|don hang|thành công|thanh cong|triệu|\btr\b|tỷ|\d+\s?%)/i;
const JOKE = /(ha ?ha|hihi|kkk|=\)\)|😂|🤣|😆|trêu|siu|siêu|vãi|đỉnh|xịn|ghê|nhạt|lầy|bựa|chất|quá đi|thề|mlem|xỉu)/i;
export function remember(gid, from, uid, text) {
  const a = ctx.get(gid) || []; a.push({ from, uid, text: String(text).slice(0, 300), at: Date.now() }); while (a.length > 8) a.shift(); ctx.set(gid, a);
}
export const groupContext = gid => contextOf(gid);
const contextOf = gid => (ctx.get(gid) || []).slice(0, -1).map(x => `${x.from}: ${x.text}`).join('\n');

export async function onGroupMessage(gid, from, uid, text, taggedBot) {
  if (!online() || !on('vibeOn')) return;
  const g = D().groups[gid]; if (!g || g.vibe !== 'on') return;
  remember(gid, from, uid, text);
  if (taggedBot || uid === Z.ownId || text.length < 10 || quiet(vn())) return;
  const v = V();
  const wantCongrats = on('vibeCongrats') && GOOD.test(text) && !/\?\s*$/.test(text);
  const evs = eventsFor(gid);
  let pct = num('vibeChatPct', 0);
  if (pct > 0 && evs.length) pct = Math.max(pct, num('vibeEvtChatPct', 60)); // có sự kiện chung: nhiệt tình hơn
  if (pct > 0 && JOKE.test(text)) pct = Math.min(90, pct * 2); // đang đùa/trêu: dễ hùa theo hơn
  const wantChat = !wantCongrats && Math.random() * 100 < pct && text.length >= 8;
  if (!wantCongrats && !wantChat) return;
  if (!capOk(gid) || (!wantCongrats && !chatGapOk(gid))) return;
  if (Date.now() - (v.who[uid] || 0) < (wantCongrats ? 10 : 2) * 60e3) return; // không chúc/chen lời một người liên tục
  v.who[uid] = Date.now();
  try {
    const people = [{ uid, name: from }];
    const r = await genVibe(wantCongrats ? 'congrats' : 'chat', { group: g.name, people, message: text, context: contextOf(gid), events: evs, recent: v.recent[gid] });
    if (r.skip) return;
    await sleep(rand(wantCongrats ? 12 : 6, wantCongrats ? 45 : 22) * 1000); // chờ một chút như người thật
    if (!online()) return;
    await say(gid, r.text, people, wantCongrats ? 'chúc mừng' : 'góp vui');
  } catch (e) { event('vibe', `LỖI hoạt náo ở ${g.name}: ${e.message}`, gid); log('Hoạt náo lỗi:', e.message); }
}

// ---- thành viên mới vào nhóm ----
export async function onGroupEvent(ev) {
  if (!online() || !on('vibeOn') || !on('vibeWelcome') || ev.type !== 'join' || ev.isSelf) return;
  const gid = ev.threadId, g = D().groups[gid]; if (!g || g.vibe !== 'on' || quiet(vn()) || !capOk(gid)) return;
  const people = (ev.data?.updateMembers || []).slice(0, 4).map(m => ({ uid: String(m.id), name: m.dName || 'bạn mới' }));
  if (!people.length || people.some(p => p.uid === Z.ownId)) return;
  for (const p of people) D().members[gid + ':' + p.uid] = { gid, uid: p.uid, name: p.name };
  try {
    const r = await genVibe('welcome', { group: g.name, people, recent: V().recent[gid] });
    if (r.skip) return;
    await sleep(rand(20, 60) * 1000);
    await say(gid, r.text, people, 'chào thành viên mới');
  } catch (e) { log('Chào thành viên mới lỗi:', e.message); }
}
export { fillMemberNames, nameOf };
export const startVibe = () => {
  const s = D().state;
  if (!s.mig2) { // một lần: nâng mặc định góp vui cho bản cấu hình đã lưu từ trước
    const c = D().cfg;
    if (Object.keys(c).length) { if (!c.vibeChatPct || c.vibeChatPct === '0') c.vibeChatPct = '30'; if (c.vibeMaxPerDay === '8') c.vibeMaxPerDay = '14'; }
    s.mig2 = 1; save();
  }
  return startTimer();
};
const startTimer = () => setInterval(() => tick().catch(e => log('Vibe lỗi:', e.message)), 60e3);
