import { createHmac, timingSafeEqual } from 'node:crypto';
import { get, put } from '@vercel/blob';

export const CONTENT_PATH = 'content.json';
const COOKIE = 'wmt_admin';
const DAYS = 30;

export const DEFAULT_CONTENT = {
  news: [
    {
      id: 'tonsberg-billetter',
      date: '2026-12-19',
      title: 'Billettene til Tønsberg er ute',
      text: 'Billettsalget til kvelden på Quality Hotel Tønsberg onsdag 7. april er i gang. Billettene selges via Tickster.',
      linkUrl: 'https://www.tickster.com/no/nb/events/db8ltz0e4j3lba6',
      linkLabel: 'Kjøp billetter'
    }
  ],
  dates: [
    { id: 'trondheim', date: '2027-03-04', city: 'Trondheim', venue: 'Sted kommer', ticketUrl: '', status: '' },
    { id: 'bodo', date: '2027-03-17', city: 'Bodø', venue: 'Lokasjon og billetter kommer i januar 2027', ticketUrl: '', status: '' },
    { id: 'tromso', date: '2027-03-18', city: 'Tromsø', venue: 'Clarion Hotel The Edge', ticketUrl: '', status: '' },
    { id: 'tonsberg', date: '2027-04-07', city: 'Tønsberg', venue: 'Quality Hotel Tønsberg', ticketUrl: 'https://www.tickster.com/no/nb/events/db8ltz0e4j3lba6', status: '' },
    { id: 'drammen', date: '2027-04-08', city: 'Drammen', venue: 'Quality Hotel River Station', ticketUrl: '', status: '' }
  ],
  updatedAt: null
};

export function json(data, init = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { 'content-type': 'application/json; charset=utf-8', ...(init.headers || {}) }
  });
}

export async function readJsonBlob(pathname) {
  const res = await get(pathname, { access: 'private', useCache: false });
  if (!res || res.statusCode !== 200) return null;
  const text = await new Response(res.stream).text();
  return JSON.parse(text);
}

export async function writeJsonBlob(pathname, data) {
  await put(pathname, JSON.stringify(data, null, 2), {
    access: 'private',
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: 'application/json',
    cacheControlMaxAge: 60
  });
}

export async function readContent() {
  try {
    const c = await readJsonBlob(CONTENT_PATH);
    if (c && Array.isArray(c.news) && Array.isArray(c.dates)) return c;
  } catch (e) {
    console.error('readContent', e);
  }
  return DEFAULT_CONTENT;
}

function sign(value) {
  const secret = process.env.SESSION_SECRET || '';
  return createHmac('sha256', secret).update(value).digest('base64url');
}

export function makeSessionCookie() {
  const exp = String(Date.now() + DAYS * 864e5);
  const token = exp + '.' + sign(exp);
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${DAYS * 86400}`;
}

export function clearSessionCookie() {
  return `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
}

export function isAdmin(request) {
  if (!process.env.SESSION_SECRET || !process.env.ADMIN_PASSWORD) return false;
  const cookie = request.headers.get('cookie') || '';
  const m = cookie.match(new RegExp('(?:^|;\\s*)' + COOKIE + '=([^;]+)'));
  if (!m) return false;
  const [exp, sig] = m[1].split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const a = Buffer.from(sig);
  const b = Buffer.from(sign(exp));
  return a.length === b.length && timingSafeEqual(a, b);
}

// Hotellansatte (skjermgeneratoren): egen informasjonskapsel med e-post
const HCOOKIE = 'wmt_hotel';
const HDAYS = 14;
export function makeHotelCookie(email) {
  const v = Buffer.from(email).toString('base64url') + '.' + String(Date.now() + HDAYS * 864e5);
  return `${HCOOKIE}=${v}.${sign('hotel:' + v)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${HDAYS * 86400}`;
}
export function clearHotelCookie() {
  return `${HCOOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}
export function hotelEmail(request) {
  if (!process.env.SESSION_SECRET) return '';
  const cookie = request.headers.get('cookie') || '';
  const m = cookie.match(new RegExp('(?:^|;\\s*)' + HCOOKIE + '=([^;]+)'));
  if (!m) return '';
  const parts = m[1].split('.');
  if (parts.length !== 3) return '';
  const v = parts[0] + '.' + parts[1];
  if (Number(parts[1]) < Date.now()) return '';
  const a = Buffer.from(parts[2]);
  const b = Buffer.from(sign('hotel:' + v));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return '';
  try { return Buffer.from(parts[0], 'base64url').toString(); } catch { return ''; }
}
export function isStaff(request) {
  return isAdmin(request) || !!hotelEmail(request);
}

export function passwordMatches(input) {
  const pw = process.env.ADMIN_PASSWORD || '';
  if (!pw || typeof input !== 'string') return false;
  const a = createHmac('sha256', 'cmp').update(input).digest();
  const b = createHmac('sha256', 'cmp').update(pw).digest();
  return timingSafeEqual(a, b);
}

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const url = (v) => {
  const s = str(v, 500);
  if (!s) return '';
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : '';
  } catch {
    return '';
  }
};
const isoDate = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : '');
const slug = (v, i) => (str(v, 60).replace(/[^a-z0-9-]/gi, '') || 'id' + Date.now().toString(36) + i);

export function cleanContent(input) {
  const news = (Array.isArray(input?.news) ? input.news : []).slice(0, 50).map((n, i) => ({
    id: slug(n.id, i),
    date: isoDate(n.date),
    title: str(n.title, 160),
    text: str(n.text, 4000),
    linkUrl: url(n.linkUrl),
    linkLabel: str(n.linkLabel, 60)
  })).filter((n) => n.title);
  const dates = (Array.isArray(input?.dates) ? input.dates : []).slice(0, 40).map((d, i) => ({
    id: slug(d.id, i),
    date: isoDate(d.date),
    city: str(d.city, 60),
    venue: str(d.venue, 140),
    ticketUrl: url(d.ticketUrl),
    hotelAddress: str(d.hotelAddress,240),
    hotelUrl: (()=>{const v=url(d.hotelUrl);try{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password?v:'';}catch{return '';}})(),
    status: ['', 'utsolgt', 'fa-billetter'].includes(d.status) ? d.status : '',
    chain: ['', 'none', 'strawberry', 'scandic', 'thon', 'radisson-blu', 'radisson', 'best-western', 'first', 'classic-norway', 'de-historiske', 'marriott', 'hilton', 'norlandia'].includes(d.chain) ? d.chain : ''
  })).filter((d) => d.date && d.city);
  dates.sort((a, b) => a.date.localeCompare(b.date));
  return { news, dates, updatedAt: new Date().toISOString() };
}
