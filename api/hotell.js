import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { list, del } from '@vercel/blob';
import { json, isAdmin, readJsonBlob, writeJsonBlob, hotelEmail, makeHotelCookie, clearHotelCookie } from './_lib/common.js';
import { readSettings, writeSettings } from './_lib/mailerlite.js';

// Hotelltilgang til skjermgeneratoren: e-post på tillatt domene, innloggingslenke på e-post, personlig 4-sifret kode
const DOMAINS = (process.env.HOTEL_DOMAINS || 'strawberry.no').split(',').map((d) => d.trim().toLowerCase()).filter(Boolean);
const SITE = 'https://winemakerstour.no';
const h = (s) => createHash('sha256').update(s).digest('hex').slice(0, 40);
const userPath = (email) => 'hotelusers/' + h(email) + '.json';
const tokenPath = (t) => 'hoteltokens/' + h(t) + '.json';
const normEmail = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : '');
const allowed = (e) => /^[^@\s]+@[^@\s]+$/.test(e) && DOMAINS.includes(e.split('@')[1]);
const readUser = async (email) => { try { return await readJsonBlob(userPath(email)); } catch { return null; } };
const hashPin = (pin, salt) => scryptSync(pin, salt, 32).toString('hex');
const nostore = { 'cache-control': 'no-store' };

export async function msConfig() {
  const s = await readSettings();
  const envKey = process.env.MAILERSEND_API_KEY || '';
  return { key: envKey || s.mailersendKey || '', fromEnv: !!envKey, from: process.env.MAILERSEND_FROM || s.mailersendFrom || 'post@winemakerstour.no', settings: s };
}

async function sendLink(email, token) {
  const cfg = await msConfig();
  if (!cfg.key) throw new Error('Innloggingsmail er ikke satt opp ennå. Kontakt Winemakers Tour.');
  const link = `${SITE}/hotell/?t=${token}`;
  const text = `Hei!\n\nDu har bedt om tilgang til skjermgeneratoren til Winemakers Tour.\n\nÅpne lenken under og lag din egen 4-sifrede kode. Etterpå logger du inn med e-postadressen og koden.\n\n${link}\n\nLenken virker i 24 timer og kan bare brukes én gang. Har du ikke bedt om dette, kan du se bort fra e-posten.\n\nHilsen Winemakers Tour`;
  const html = `<div style="font-family:Georgia,serif;font-size:16px;line-height:1.5;color:#222"><p>Hei!</p><p>Du har bedt om tilgang til skjermgeneratoren til Winemakers Tour.</p><p>Trykk på knappen og lag din egen 4-sifrede kode. Etterpå logger du inn med e-postadressen og koden.</p><p><a href="${link}" style="display:inline-block;background:#0D0B0A;color:#D3BF9B;padding:12px 22px;text-decoration:none;letter-spacing:.1em">LAG KODE</a></p><p style="font-size:13px;color:#666">Lenken virker i 24 timer og kan bare brukes én gang. Har du ikke bedt om dette, kan du se bort fra e-posten.</p><p>Hilsen Winemakers Tour</p></div>`;
  const r = await fetch('https://api.mailersend.com/v1/email', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + cfg.key, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ from: { email: cfg.from, name: 'Winemakers Tour' }, to: [{ email }], subject: 'Lag din kode til skjermgeneratoren', text, html })
  });
  if (!r.ok) { console.error('MailerSend', r.status, await r.text()); throw new Error('Klarte ikke å sende e-posten. Prøv igjen litt senere.'); }
}

export async function GET(request) {
  const u = new URL(request.url);
  if (u.searchParams.has('list')) {
    if (!isAdmin(request)) return json({ error: 'Ikke innlogget' }, { status: 401 });
    const users = [];
    const { blobs } = await list({ prefix: 'hotelusers/', limit: 1000 });
    for (const b of blobs) { try { const x = await readJsonBlob(b.pathname); if (x) users.push({ email: x.email, createdAt: x.createdAt, lastLogin: x.lastLogin || '', pending: !x.pin }); } catch {} }
    users.sort((a, b) => a.email.localeCompare(b.email));
    const cfg = await msConfig();
    return json({ users, domains: DOMAINS, mail: { connected: !!cfg.key, fromEnv: cfg.fromEnv, from: cfg.from } }, { headers: nostore });
  }
  const email = hotelEmail(request);
  return json({ loggedIn: !!email, email: email || '' }, { headers: nostore });
}

export async function POST(request) {
  let body = {};
  try { body = await request.json(); } catch {}
  const action = body.action;

  if (action === 'mailkey') {
    if (!isAdmin(request)) return json({ error: 'Ikke innlogget' }, { status: 401 });
    const key = typeof body.key === 'string' ? body.key.trim() : '';
    const s = await readSettings();
    if (!key) { delete s.mailersendKey; await writeSettings(s); return json({ ok: true }); }
    if (key.length < 20) return json({ error: 'Lim inn hele API-nøkkelen fra MailerSend.' }, { status: 400 });
    await writeSettings({ ...s, mailersendKey: key });
    return json({ ok: true });
  }

  if (action === 'link') {
    const email = normEmail(body.email);
    if (!allowed(email)) return json({ error: 'Bruk e-postadressen din på ' + DOMAINS.map((d) => '@' + d).join(' eller ') + '.' }, { status: 400 });
    const user = await readUser(email);
    if (user && user.lastLink && Date.now() - user.lastLink < 60e3) return json({ error: 'Vent litt før du ber om en ny lenke.' }, { status: 429 });
    const token = randomBytes(24).toString('base64url');
    await writeJsonBlob(tokenPath(token), { email, exp: Date.now() + 24 * 3600e3 });
    try { await sendLink(email, token); } catch (e) { return json({ error: e.message }, { status: 503 }); }
    if (user) await writeJsonBlob(userPath(email), { ...user, lastLink: Date.now() });
    else await writeJsonBlob(userPath(email), { email, pending: true, createdAt: new Date().toISOString(), lastLink: Date.now() });
    return json({ ok: true });
  }

  if (action === 'setpin') {
    const token = typeof body.token === 'string' ? body.token : '';
    const pin = typeof body.pin === 'string' ? body.pin : '';
    if (!/^\d{4}$/.test(pin)) return json({ error: 'Koden må være fire siffer.' }, { status: 400 });
    let t = null;
    try { t = token && (await readJsonBlob(tokenPath(token))); } catch {}
    if (!t || t.exp < Date.now()) return json({ error: 'Lenken er brukt eller har gått ut. Be om en ny.' }, { status: 400 });
    const { blobs } = await list({ prefix: tokenPath(token) });
    if (blobs.length) await del(blobs.map((b) => b.url));
    const user = (await readUser(t.email)) || { email: t.email, createdAt: new Date().toISOString() };
    const salt = randomBytes(16).toString('hex');
    await writeJsonBlob(userPath(t.email), { ...user, pending: false, salt, pin: hashPin(pin, salt), fails: 0, lockUntil: 0, lastLogin: new Date().toISOString() });
    return json({ loggedIn: true, email: t.email }, { headers: { 'set-cookie': makeHotelCookie(t.email), ...nostore } });
  }

  if (action === 'login') {
    const email = normEmail(body.email);
    const pin = typeof body.pin === 'string' ? body.pin : '';
    const user = allowed(email) ? await readUser(email) : null;
    const fail = async (msg) => { await new Promise((r) => setTimeout(r, 700)); return json({ error: msg }, { status: 401 }); };
    if (!user || !user.pin) return fail('Fant ingen kode for denne e-posten. Be om en innloggingslenke først.');
    if (user.lockUntil && user.lockUntil > Date.now()) return fail('For mange feil forsøk. Prøv igjen om et kvarter, eller be om en ny lenke.');
    const ok = /^\d{4}$/.test(pin) && timingSafeEqual(Buffer.from(hashPin(pin, user.salt), 'hex'), Buffer.from(user.pin, 'hex'));
    if (!ok) {
      const fails = (user.fails || 0) + 1;
      await writeJsonBlob(userPath(email), { ...user, fails: fails >= 5 ? 0 : fails, lockUntil: fails >= 5 ? Date.now() + 15 * 60e3 : 0 });
      return fail(fails >= 5 ? 'For mange feil forsøk. Prøv igjen om et kvarter, eller be om en ny lenke.' : 'Feil kode.');
    }
    await writeJsonBlob(userPath(email), { ...user, fails: 0, lockUntil: 0, lastLogin: new Date().toISOString() });
    return json({ loggedIn: true, email }, { headers: { 'set-cookie': makeHotelCookie(email), ...nostore } });
  }

  return json({ error: 'Ukjent handling' }, { status: 400 });
}

export async function DELETE(request) {
  const u = new URL(request.url);
  const email = normEmail(u.searchParams.get('email'));
  if (email) {
    if (!isAdmin(request)) return json({ error: 'Ikke innlogget' }, { status: 401 });
    const { blobs } = await list({ prefix: userPath(email) });
    if (blobs.length) await del(blobs.map((b) => b.url));
    return json({ ok: true });
  }
  return json({ loggedIn: false }, { headers: { 'set-cookie': clearHotelCookie(), ...nostore } });
}
