import { get, head, put, BlobNotFoundError } from '@vercel/blob';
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

// The etag comes from head() (store metadata), read BEFORE the body: a write landing in between makes
// the later put fail its ifMatch and retry, instead of silently overwriting. (The etag on the
// downloaded body can differ from the store's when the response is compressed.)
export async function load(withEtag = false) {
  let etag = null;
  if (withEtag) { try { etag = (await head(PATH)).etag; } catch (e) { if (!(e instanceof BlobNotFoundError)) throw e; } }
  const r = await get(PATH, { access: 'private', useCache: false, headers: { 'accept-encoding': 'identity' } });
  if (!r) return { data: EMPTY(), etag: null };
  const text = await new Response(r.stream).text();
  return { data: { ...EMPTY(), ...JSON.parse(text) }, etag };
}

// read-modify-write with optimistic concurrency (retries if someone else wrote in between)
export async function update(fn) {
  for (let i = 0; i < 5; i++) {
    const { data, etag } = await load(true);
    fn(data);
    try {
      await put(PATH, JSON.stringify(data), {
        access: 'private', contentType: 'application/json', addRandomSuffix: false,
        allowOverwrite: true, cacheControlMaxAge: 60, ...(etag ? { ifMatch: etag } : {}),
      });
      return data;
    } catch (e) {
      if (i < 4 && /precondition|412|etag|match/i.test(String(e?.message))) { await new Promise(r => setTimeout(r, 150 * (i + 1))); continue; }
      throw e;
    }
  }
}

export const view = d => ({
  kb: Object.values(d.kb), gaps: Object.values(d.gaps), leads: Object.values(d.leads), cfg: d.cfg,
});
