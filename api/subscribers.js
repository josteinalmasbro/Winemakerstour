import { list, del } from '@vercel/blob';
import { createHash } from 'node:crypto';
import { json, isAdmin, readJsonBlob } from './_lib/common.js';

async function all() {
  const out = [];
  let cursor;
  do {
    const page = await list({ prefix: 'subscribers/', cursor, limit: 1000 });
    for (const b of page.blobs) {
      try {
        const s = await readJsonBlob(b.pathname);
        if (s && s.email) out.push(s);
      } catch (e) { console.error('subscriber', b.pathname, e); }
    }
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  out.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  return out;
}

const csvCell = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';

export async function GET(request) {
  if (!isAdmin(request)) return json({ error: 'Ikke innlogget' }, { status: 401 });
  const subs = await all();
  if (new URL(request.url).searchParams.get('format') === 'csv') {
    const rows = [['E-post', 'Navn', 'Påmeldt'], ...subs.map((s) => [s.email, s.name, s.createdAt])];
    const csv = '\ufeff' + rows.map((r) => r.map(csvCell).join(';')).join('\r\n');
    return new Response(csv, {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="nyhetsbrev-winemakerstour.csv"',
        'cache-control': 'no-store'
      }
    });
  }
  return json({ subscribers: subs }, { headers: { 'cache-control': 'no-store' } });
}

export async function DELETE(request) {
  if (!isAdmin(request)) return json({ error: 'Ikke innlogget' }, { status: 401 });
  const email = (new URL(request.url).searchParams.get('email') || '').trim().toLowerCase();
  if (!email) return json({ error: 'Mangler e-post' }, { status: 400 });
  const key = createHash('sha256').update(email).digest('hex').slice(0, 32);
  const { blobs } = await list({ prefix: `subscribers/${key}` });
  if (blobs.length) await del(blobs.map((b) => b.url));
  return json({ ok: true });
}
