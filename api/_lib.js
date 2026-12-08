import { get, put } from '@vercel/blob';
import { timingSafeEqual } from 'node:crypto';

const PATH = 'data/db.json';
export const EMPTY = () => ({ kb: {}, gaps: {}, leads: {}, cfg: {} });

export function authed(req, res) {
  const want = process.env.APP_PASSWORD || '';
  const got = String(req.headers['x-app-key'] || '');
  if (!want) { res.status(503).json({ error: 'Chưa đặt APP_PASSWORD trên Vercel' }); return false; }
  const a = Buffer.from(got), b = Buffer.from(want);
  if (a.length !== b.length || !timingSafeEqual(a, b)) { res.status(401).json({ error: 'Sai mật khẩu' }); return false; }
  return true;
}

export async function load() {
  const r = await get(PATH, { access: 'private', useCache: false });
  if (!r) return { data: EMPTY(), etag: null };
  const text = await new Response(r.stream).text();
  const etag = r.headers.get('etag') || r.blob?.etag || null;
  return { data: { ...EMPTY(), ...JSON.parse(text) }, etag };
}

// read-modify-write with optimistic concurrency (retries if someone else wrote in between)
export async function update(fn) {
  for (let i = 0; i < 5; i++) {
    const { data, etag } = await load();
    fn(data);
    try {
      await put(PATH, JSON.stringify(data), {
        access: 'private', contentType: 'application/json', addRandomSuffix: false,
        allowOverwrite: true, cacheControlMaxAge: 60, ...(etag ? { ifMatch: etag } : {}),
      });
      return data;
    } catch (e) {
      if (i < 4 && /precondition|412|etag|match/i.test(String(e?.message))) continue;
      throw e;
    }
  }
}

export const view = d => ({
  kb: Object.values(d.kb), gaps: Object.values(d.gaps), leads: Object.values(d.leads), cfg: d.cfg,
});
