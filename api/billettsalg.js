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
const parseCapacity = (value) => {
  if (value == null || value === '') return null;
  if ((typeof value !== 'string' && typeof value !== 'number') || !/^\d+$/.test(String(value).trim())) throw new Error('Antall billetter må være et heltall fra 0.');
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error('Antall billetter må være et heltall fra 0.');
  return n;
};
const capacityList = (k) => Array.isArray(k.capacities) ? k.capacities : [];
const getManualCapacity = (k, id) => capacityList(k).find(x => x.id === String(id))?.capacity ?? null;
const setCapacity = (k, id, capacity) => ({
  ...k, capacities: [...capacityList(k).filter(x => x.id !== String(id)), ...(capacity === null ? [] : [{ id: String(id), capacity }])]
});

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
    try { for (const e of await fetchKey(k.key)) {
      const data = shape(e, k.key);
      const manualCapacity = getManualCapacity(k, data.id);
      events.push({ ...data, ticksterCapacity: data.capacity, manualCapacity, capacity: manualCapacity ?? data.capacity, label: k.label || '', price: k.price || 1950 });
    } }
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
    let capacity, ev;
    try { capacity = parseCapacity(body.capacity); }
    catch (e) { return json({ error: e.message }, { status: 400 }); }
    try { ev = await fetchKey(key); if (!ev.length) return json({ error: 'Fant ingen arrangementer på denne nøkkelen.' }, { status: 400 }); }
    catch (e) { return json({ error: 'Tickster godtok ikke nøkkelen: ' + e.message }, { status: 400 }); }
    if (keys.some((k) => k.key === key)) return json({ error: 'Nøkkelen finnes allerede. Endre antallet på arrangementskortet.' }, { status: 400 });
    if (capacity !== null && (ev.length !== 1 || ev[0].erc == null)) return json({ error: 'Nøkkelen har flere arrangementer. Legg den til uten antall, og sett antallet på hvert arrangementskort.' }, { status: 400 });
    let k = { key, label: String(body.label || '').trim().slice(0, 80), price: Math.max(0, Math.round(Number(body.price) || 1950)) };
    if (capacity !== null) k = setCapacity(k, ev[0].erc, capacity);
    keys.push(k);
  } else if (body.action === 'updateCapacity') {
    const key = cleanKey(body.key);
    const id = String(body.id ?? '');
    const k = keys.find(x => x.key === key);
    if (!k || !id) return json({ error: 'Fant ikke arrangementet.' }, { status: 404 });
    let capacity;
    try { capacity = parseCapacity(body.capacity); }
    catch (e) { return json({ error: e.message }, { status: 400 }); }
    try {
      const ev = await fetchKey(key);
      if (!ev.some(e => String(e.erc) === id)) return json({ error: 'Fant ikke arrangementet hos Tickster.' }, { status: 404 });
    } catch (e) { return json({ error: 'Fikk ikke bekreftet arrangementet hos Tickster: ' + e.message }, { status: 502 }); }
    keys = keys.map(x => x.key === key ? setCapacity(x, id, capacity) : x);
  } else if (body.action === 'remove') {
    keys = keys.filter((k) => k.key !== cleanKey(body.key));
  } else return json({ error: 'Ukjent handling' }, { status: 400 });
  await writeSettings({ ...s, ticksterKeys: keys });
  return json({ ok: true, keys }, { headers: nostore });
}
