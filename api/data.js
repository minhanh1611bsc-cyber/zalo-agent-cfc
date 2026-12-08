import { authed, load, update, view } from './_lib.js';

const COLS = ['kb', 'gaps', 'leads'];
const okId = id => typeof id === 'string' && id.length > 0 && id.length < 100;

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!authed(req, res)) return;
  try {
    if (req.method === 'GET') return res.json(view((await load()).data));
    if (req.method !== 'POST') return res.status(405).end();
    const b = req.body || {};
    if (!['cfg', 'admin', 'beat'].includes(b.op) && !COLS.includes(b.col)) return res.status(400).json({ error: 'col không hợp lệ' });
    const d = await update(d => {
      if (b.op === 'put' && b.item && okId(b.item.id)) d[b.col][b.item.id] = b.item;
      else if (b.op === 'bulk' && Array.isArray(b.items)) b.items.forEach(x => { if (x && okId(x.id)) d[b.col][x.id] = x; });
      else if (b.op === 'del' && okId(b.id)) delete d[b.col][b.id];
      else if (b.op === 'cfg' && b.cfg && typeof b.cfg === 'object') d.cfg = { ...b.cfg, adminIds: d.cfg.adminIds || [], botBeat: d.cfg.botBeat };
      else if (b.op === 'admin' && okId(b.uid)) { const a = new Set(d.cfg.adminIds || []); b.remove ? a.delete(b.uid) : a.add(b.uid); d.cfg.adminIds = [...a]; }
      else if (b.op === 'beat') d.cfg.botBeat = { at: Date.now(), name: String(b.name || '').slice(0, 80) };
      else throw Object.assign(new Error('Yêu cầu không hợp lệ'), { status: 400 });
    });
    res.json(view(d));
  } catch (e) {
    console.error(e);
    res.status(e.status || 500).json({ error: e.message || 'Lỗi máy chủ' });
  }
}
