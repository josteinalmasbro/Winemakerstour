import { put } from '@vercel/blob';
import { json, isAdmin, writeJsonBlob } from './_lib/common.js';

// Søk etter fritt lisensierte bilder på Wikimedia Commons og hent dem inn i bildebanken (kun admin)
const API = 'https://commons.wikimedia.org/w/api.php';
const UA = { 'user-agent': 'WinemakersTourAdmin/1.0 (https://winemakerstour.no; post@winemakerstour.no)' };
const strip = (h) => String(h || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

function mapPage(p) {
  const ii = (p.imageinfo || [])[0] || {};
  const m = ii.extmetadata || {};
  return {
    title: p.title, w: ii.width, h: ii.height, thumb: ii.thumburl || ii.url, url: ii.url, page: ii.descriptionurl,
    artist: strip(m.Artist && m.Artist.value), license: strip(m.LicenseShortName && m.LicenseShortName.value),
    licenseUrl: strip(m.LicenseUrl && m.LicenseUrl.value), desc: strip(m.ImageDescription && m.ImageDescription.value).slice(0, 300)
  };
}

async function GET_(request) {
  if (!isAdmin(request)) return json({ error: 'Ikke innlogget' }, { status: 401 });
  const q = (new URL(request.url).searchParams.get('q') || '').trim();
  if (!q) return json({ error: 'Skriv et søkeord' }, { status: 400 });
  const u = `${API}?action=query&format=json&generator=search&gsrnamespace=6&gsrlimit=40&gsrsearch=${encodeURIComponent(q)}&prop=imageinfo&iiprop=url|size|extmetadata&iiurlwidth=500`;
  const r = await fetch(u, { headers: UA });
  if (!r.ok) return json({ error: 'Commons svarte ' + r.status }, { status: 502 });
  const d = await r.json();
  const items = Object.values((d.query && d.query.pages) || {}).sort((a, b) => (a.index || 0) - (b.index || 0)).map(mapPage).filter((x) => /\.(jpe?g|png|webp)$/i.test(x.title));
  return json({ items }, { headers: { 'cache-control': 'no-store' } });
}

async function POST_(request) {
  if (!isAdmin(request)) return json({ error: 'Ikke innlogget' }, { status: 401 });
  let body = {};
  try { body = await request.json(); } catch {}
  const title = String(body.title || '');
  if (!/^File:/.test(title)) return json({ error: 'Ugyldig fil' }, { status: 400 });
  const u = `${API}?action=query&format=json&titles=${encodeURIComponent(title)}&prop=imageinfo&iiprop=url|size|extmetadata&iiurlwidth=2400`;
  const d = await (await fetch(u, { headers: UA })).json();
  const page = Object.values((d.query && d.query.pages) || {})[0];
  if (!page || !page.imageinfo) return json({ error: 'Fant ikke bildet' }, { status: 404 });
  const info = mapPage(page);
  const src = (info.w || 0) > 2400 ? info.thumb : info.url;
  const img = await fetch(src, { headers: UA });
  if (!img.ok) return json({ error: 'Kunne ikke laste ned bildet (' + img.status + ')' }, { status: 502 });
  const buf = Buffer.from(await img.arrayBuffer());
  const ext = ((src.split('?')[0].split('.').pop()) || 'jpg').toLowerCase();
  const base = title.slice(5).replace(/\.[^.]+$/, '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 60);
  const path = `media/${Date.now()}-${base}.${ext === 'jpeg' ? 'jpg' : ext}`;
  await put(path, buf, { access: 'private', addRandomSuffix: false, contentType: ext === 'png' ? 'image/png' : 'image/jpeg' });
  const credit = `Foto: ${info.artist || 'ukjent'}${info.license ? ' (' + info.license + ')' : ''}`;
  await writeJsonBlob('mediameta/' + path.slice(6) + '.json', { credit, source: info.page, license: info.license, artist: info.artist, title });
  return json({ ok: true, path, credit });
}

const safe = (fn) => async (request) => { try { return await fn(request); } catch (e) { return json({ error: 'Fikk ikke kontakt med Wikimedia Commons (' + (e.message || e) + ')' }, { status: 502 }); } };
export const GET = safe(GET_);
export const POST = safe(POST_);
