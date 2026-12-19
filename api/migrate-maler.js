import { createHmac, timingSafeEqual } from 'node:crypto';
import { put } from '@vercel/blob';
import { json } from './_lib/common.js';

// Engangsflytting av skjermmaler til bildebanken. Fjernes etter bruk.
const FILES = ['tonsberg-mal-1920x1080.jpg', 'tonsberg-mal-1080x1920.jpg', 'turne-mal-1920x1080.jpg', 'turne-mal-1080x1920.jpg'];
const NAMES = { 'tonsberg-mal-1920x1080.jpg': 'skjerm-artister-Tonsberg-mal-1920x1080.jpg', 'tonsberg-mal-1080x1920.jpg': 'skjerm-artister-Tonsberg-mal-1080x1920.jpg', 'turne-mal-1920x1080.jpg': 'skjerm-artister-hele-turneen-mal-1920x1080.jpg', 'turne-mal-1080x1920.jpg': 'skjerm-artister-hele-turneen-mal-1080x1920.jpg' };

export async function GET(request) {
  const key = new URL(request.url).searchParams.get('key') || '';
  const want = createHmac('sha256', process.env.SESSION_SECRET || 'x').update('migrate-maler-2026-12-19').digest('hex');
  const a = Buffer.from(key), b = Buffer.from(want);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return json({ error: 'nei' }, { status: 403 });
  const origin = new URL(request.url).origin;
  const done = [];
  let i = 0;
  for (const f of FILES) {
    const r = await fetch(`${origin}/img/maler/${f}`);
    if (!r.ok) { done.push({ f, status: r.status }); continue; }
    const buf = Buffer.from(await r.arrayBuffer());
    const path = `media/${Date.now() + i++}-${NAMES[f]}`;
    await put(path, buf, { access: 'private', addRandomSuffix: false, contentType: 'image/jpeg' });
    done.push({ f, path, size: buf.length });
  }
  return json({ done });
}
