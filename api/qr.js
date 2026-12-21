import QRCode from 'qrcode';
import { json, isStaff } from './_lib/common.js';

// QR-matrise til skjermgeneratoren i admin
export async function GET(request) {
  if (!isStaff(request)) return json({ error: 'Ikke innlogget' }, { status: 401 });
  let url = (new URL(request.url).searchParams.get('url') || '').trim();
  if (!url) return json({ error: 'Mangler lenke' }, { status: 400 });
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  try { url = new URL(url).href; } catch { return json({ error: 'Ugyldig lenke' }, { status: 400 }); }
  if (url.length > 400) return json({ error: 'Lenken er for lang' }, { status: 400 });
  const ec = ['L', 'M', 'Q', 'H'].includes(new URL(request.url).searchParams.get('ec')) ? new URL(request.url).searchParams.get('ec') : 'M';
  const q = QRCode.create(url, { errorCorrectionLevel: ec });
  const size = q.modules.size;
  let data = '';
  for (let i = 0; i < size * size; i++) data += q.modules.data[i] ? '1' : '0';
  return json({ url, size, data }, { headers: { 'cache-control': 'private, max-age=3600' } });
}
