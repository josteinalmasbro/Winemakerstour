import { createHmac, timingSafeEqual } from 'node:crypto';
import { json, readContent, writeJsonBlob, CONTENT_PATH, cleanContent } from './_lib/common.js';

// Engangsoppdatering: Tickster-lenke for Tønsberg. Fjernes igjen etter bruk.
const URL_T = 'https://www.tickster.com/no/nb/events/db8ltz0e4j3lba6';

export async function GET(request) {
  const key = new URL(request.url).searchParams.get('key') || '';
  const want = createHmac('sha256', process.env.SESSION_SECRET || 'x').update('migrate-tonsberg-2026-12-19').digest('hex');
  const a = Buffer.from(key), b = Buffer.from(want);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return json({ error: 'nei' }, { status: 403 });
  const c = await readContent();
  c.dates = (c.dates || []).map((d) => (d.city === 'Tønsberg' ? { ...d, ticketUrl: URL_T } : d));
  const n = (c.news || []).find((x) => x.id === 'tonsberg-billetter');
  if (n) {
    n.title = 'Billettene til Tønsberg er ute';
    n.text = 'Billettsalget til kvelden på Quality Hotel Tønsberg onsdag 7. april er i gang. Billettene selges via Tickster.';
    n.linkUrl = URL_T;
    n.linkLabel = 'Kjøp billetter';
  }
  const out = cleanContent(c);
  await writeJsonBlob(CONTENT_PATH, out);
  return json({ ok: true, tonsberg: out.dates.find((d) => d.city === 'Tønsberg'), news: out.news[0] });
}
