import { json, isAdmin } from './_lib/common.js';
import { mlConfig, readSettings, writeSettings, ml, ensureGroup } from './_lib/mailerlite.js';

const hint = (k) => (k ? '…' + k.slice(-6) : '');

async function status() {
  const c = await mlConfig();
  return { mailerlite: { connected: !!c.key, keyHint: hint(c.key), groupName: c.groupName, fromEnv: c.fromEnv } };
}

export async function GET(request) {
  if (!isAdmin(request)) return json({ error: 'Ikke innlogget' }, { status: 401 });
  return json(await status(), { headers: { 'cache-control': 'no-store' } });
}

export async function PUT(request) {
  if (!isAdmin(request)) return json({ error: 'Ikke innlogget' }, { status: 401 });
  let body = {};
  try { body = await request.json(); } catch {}
  const key = typeof body.mailerliteKey === 'string' ? body.mailerliteKey.trim() : '';
  if (key.length < 20) return json({ error: 'Lim inn hele API-nøkkelen fra MailerLite.' }, { status: 400 });
  try {
    await ml(key, '/groups?limit=1');
  } catch (e) {
    return json({ error: e.status === 401 ? 'MailerLite godtok ikke nøkkelen. Sjekk at du har kopiert hele.' : 'Fikk ikke kontakt med MailerLite: ' + e.message }, { status: 400 });
  }
  const g = await ensureGroup(key);
  const s = await readSettings();
  await writeSettings({ ...s, mailerliteKey: key, mailerliteGroupId: g.id, mailerliteGroupName: g.name });
  console.log('MailerLite koblet til, gruppe', g.name, g.id);
  return json(await status(), { headers: { 'cache-control': 'no-store' } });
}

export async function DELETE(request) {
  if (!isAdmin(request)) return json({ error: 'Ikke innlogget' }, { status: 401 });
  const s = await readSettings();
  delete s.mailerliteKey; delete s.mailerliteGroupId; delete s.mailerliteGroupName;
  await writeSettings(s);
  return json(await status(), { headers: { 'cache-control': 'no-store' } });
}
