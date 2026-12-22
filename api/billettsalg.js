import { json, isAdmin } from './_lib/common.js';
import { readSettings, writeSettings } from './_lib/mailerlite.js';

// Billettsalg fra Tickster SalesTracker (kun admin). En nøkkel per kveld/hotell, hentet fra lenken mobile.tickster.com/?keys=XXXX
const API = 'https://manager.tickster.com/Statistics/SalesTracker/Api.ashx?keys=';
const cleanKey = (v) => {
  const s = String(v || '').trim();
  const m = s.match(/keys=([A-Za-z0-9]+)/);
  return (m ? m[1] : s).replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 20);
};
const nostore = { 'cache-control': 'no-store' };

async function fetchKey(key) {
  const r = await fetch(API + encodeURIComponent(key), { headers: { accept: 'application/json' } });
  const text = (await r.text()).trim();
  if (!r.ok) throw new Error('Tickster svarte ' + r.status);
  const body = text.replace(/^[^([]*\(/, '').replace(/\);?\s*$/, '');
  const data = JSON.parse(body);
  return Array.isArray(data) ? data : [];
}

function shape(e, key) {
  const s = e.sales || {};
  return {
    key,
    id: e.erc,
    name: e.name || '',
    start: e.startLocal || '',
    venue: (e.ven && e.ven.name) || '',
    city: (e.ven && e.ven.city) || '',
    sold: s.soldQtyNet || 0,
    issued: s.issuedQtyNet || 0,
    free: s.freeTktQtyNet || 0,
    booked: s.bookQty || 0,
    capacity: s.totCapacity || 0,
    remaining: s.remQtyIncH ?? null,
    amount: s.salesAmtNet || 0,
    today: (e.rate && e.rate.today) || 0,
    sevenDays: (e.rate && e.rate.sevenDays) || [],
    types: (e.gfs || []).map((g) => ({ name: g.name, price: g.pIncVatHi || g.pIncVatLo || 0, sold: g.soldQtyNet || 0, free: g.freeTktQtyNet || 0 }))
  };
}

export async function GET(request) {
  if (!isAdmin(request)) return json({ error: 'Ikke innlogget' }, { status: 401 });
  const s = await readSettings();
  const keys = Array.isArray(s.ticksterKeys) ? s.ticksterKeys : [];
  const events = [];
  const errors = [];
  await Promise.all(keys.map(async (k) => {
    try { for (const e of await fetchKey(k.key)) events.push({ ...shape(e, k.key), label: k.label || '', price: k.price || 1950 }); }
    catch (e) { errors.push({ key: k.key, label: k.label || '', error: e.message }); }
  }));
  const seen = new Set();
  const list = events.filter((e) => (seen.has(e.id) ? false : seen.add(e.id))).sort((a, b) => a.start.localeCompare(b.start));
  return json({ keys, events: list, errors, fetchedAt: new Date().toISOString() }, { headers: nostore });
}

export async function POST(request) {
  if (!isAdmin(request)) return json({ error: 'Ikke innlogget' }, { status: 401 });
  let body = {};
  try { body = await request.json(); } catch {}
  const s = await readSettings();
  let keys = Array.isArray(s.ticksterKeys) ? s.ticksterKeys : [];
  if (body.action === 'add') {
    const key = cleanKey(body.key);
    if (key.length < 4) return json({ error: 'Lim inn lenken fra Tickster SalesTracker (mobile.tickster.com/?keys=…) eller selve nøkkelen.' }, { status: 400 });
    try { const ev = await fetchKey(key); if (!ev.length) return json({ error: 'Fant ingen arrangementer på denne nøkkelen.' }, { status: 400 }); }
    catch (e) { return json({ error: 'Tickster godtok ikke nøkkelen: ' + e.message }, { status: 400 }); }
    if (!keys.some((k) => k.key === key)) keys.push({ key, label: String(body.label || '').trim().slice(0, 80), price: Math.max(0, Math.round(Number(body.price) || 1950)) });
  } else if (body.action === 'remove') {
    keys = keys.filter((k) => k.key !== cleanKey(body.key));
  } else return json({ error: 'Ukjent handling' }, { status: 400 });
  await writeSettings({ ...s, ticksterKeys: keys });
  return json({ ok: true, keys }, { headers: nostore });
}
