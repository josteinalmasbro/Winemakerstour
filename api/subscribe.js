import { createHash } from 'node:crypto';
import { put } from '@vercel/blob';
import { json } from './_lib/common.js';
import { mlConfig, addToMailerLite } from './_lib/mailerlite.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export async function POST(request) {
  let body = {};
  try { body = await request.json(); } catch {}
  // honningkrukke mot roboter
  if (body.website) return json({ ok: true });
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase().slice(0, 200) : '';
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) : '';
  if (!EMAIL.test(email)) return json({ error: 'Skriv inn en gyldig e-postadresse.' }, { status: 400 });
  if (body.consent !== true) return json({ error: 'Du må godta at vi lagrer e-postadressen din.' }, { status: 400 });

  let mailerlite = false;
  try {
    mailerlite = await addToMailerLite(await mlConfig(), email, name);
  } catch (e) {
    console.error('MailerLite', e.status, e.message);
  }
  const key = createHash('sha256').update(email).digest('hex').slice(0, 32);
  await put(`subscribers/${key}.json`, JSON.stringify({ email, name, createdAt: new Date().toISOString(), source: 'winemakerstour.no', mailerlite }), {
    access: 'private',
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: 'application/json'
  });
  return json({ ok: true });
}
