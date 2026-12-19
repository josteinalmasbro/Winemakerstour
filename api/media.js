import { get, put, list, del } from '@vercel/blob';
import { json, isAdmin } from './_lib/common.js';

// Bildebank: filer i Blob under media/
const TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', svg: 'image/svg+xml', gif: 'image/gif', pdf: 'application/pdf' };
const safe = (n) => String(n || 'bilde').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/æ/gi, 'ae').replace(/ø/gi, 'o').replace(/å/gi, 'a')
  .replace(/[^a-z0-9._-]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'bilde';

export async function GET(request) {
  if (!isAdmin(request)) return json({ error: 'Ikke innlogget' }, { status: 401 });
  const u = new URL(request.url);
  const path = u.searchParams.get('path');
  if (path) {
    if (!/^media\/[^/]+$/.test(path)) return json({ error: 'Ugyldig fil' }, { status: 400 });
    const r = await get(path, { access: 'private' });
    if (!r || r.statusCode !== 200) return json({ error: 'Fant ikke filen' }, { status: 404 });
    const ext = path.split('.').pop().toLowerCase();
    const headers = { 'content-type': TYPES[ext] || 'application/octet-stream', 'cache-control': 'private, max-age=86400' };
    if (u.searchParams.has('download')) headers['content-disposition'] = `attachment; filename="${path.slice(6).replace(/^\d+-/, '')}"`;
    return new Response(r.stream, { headers });
  }
  const items = [];
  let cursor;
  do {
    const page = await list({ prefix: 'media/', cursor, limit: 1000 });
    for (const b of page.blobs) items.push({ path: b.pathname, name: b.pathname.slice(6).replace(/^\d+-/, ''), size: b.size, uploadedAt: b.uploadedAt });
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  items.sort((a, b) => String(b.uploadedAt).localeCompare(String(a.uploadedAt)));
  return json({ items }, { headers: { 'cache-control': 'no-store' } });
}

export async function POST(request) {
  if (!isAdmin(request)) return json({ error: 'Ikke innlogget' }, { status: 401 });
  const name = safe(decodeURIComponent(request.headers.get('x-filename') || 'bilde.jpg'));
  const ext = name.split('.').pop().toLowerCase();
  if (!TYPES[ext]) return json({ error: 'Bare bilder (jpg, png, webp, svg, gif) og pdf.' }, { status: 400 });
  const buf = Buffer.from(await request.arrayBuffer());
  if (!buf.length) return json({ error: 'Tom fil' }, { status: 400 });
  const path = `media/${Date.now()}-${name}`;
  await put(path, buf, { access: 'private', addRandomSuffix: false, contentType: TYPES[ext] });
  return json({ ok: true, path });
}

export async function DELETE(request) {
  if (!isAdmin(request)) return json({ error: 'Ikke innlogget' }, { status: 401 });
  const path = new URL(request.url).searchParams.get('path') || '';
  if (!/^media\/[^/]+$/.test(path)) return json({ error: 'Ugyldig fil' }, { status: 400 });
  const { blobs } = await list({ prefix: path });
  const hit = blobs.find((b) => b.pathname === path);
  if (hit) await del(hit.url);
  return json({ ok: true });
}
