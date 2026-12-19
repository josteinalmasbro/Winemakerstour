import { json, isAdmin } from './_lib/common.js';
import { mlConfig, ml, ensureGroup, writeSettings } from './_lib/mailerlite.js';

const FROM = { name: 'Winemakers Tour', email: 'post@winemakerstour.no' };

async function group(cfg) {
  if (cfg.groupId) {
    try { return (await ml(cfg.key, '/groups/' + cfg.groupId)).data; } catch (e) { if (e.status !== 404) throw e; }
  }
  const g = await ensureGroup(cfg.key);
  await writeSettings({ ...cfg.settings, mailerliteGroupId: g.id, mailerliteGroupName: g.name });
  return (await ml(cfg.key, '/groups/' + g.id)).data;
}

// Abonnenter i gruppen, hentet direkte fra MailerLite
export async function GET(request) {
  if (!isAdmin(request)) return json({ error: 'Ikke innlogget' }, { status: 401 });
  const cfg = await mlConfig();
  if (!cfg.key) return json({ configured: false }, { headers: { 'cache-control': 'no-store' } });
  try {
    const g = await group(cfg);
    const subs = [];
    let cursor = '';
    for (let i = 0; i < 20; i++) {
      const r = await ml(cfg.key, `/groups/${g.id}/subscribers?limit=100${cursor ? '&cursor=' + encodeURIComponent(cursor) : ''}`);
      for (const s of r.data || []) subs.push({ email: s.email, name: (s.fields && s.fields.name) || '', status: s.status, subscribed: s.subscribed_at || s.created_at });
      cursor = r.meta && r.meta.next_cursor;
      if (!cursor) break;
    }
    subs.sort((a, b) => String(b.subscribed).localeCompare(String(a.subscribed)));
    return json({ configured: true, group: { name: g.name, active: g.active_count, total: g.total ?? subs.length }, subscribers: subs }, { headers: { 'cache-control': 'no-store' } });
  } catch (e) {
    return json({ error: e.message }, { status: 502 });
  }
}

// Lag kampanje i MailerLite: utkast, eller send med en gang
export async function POST(request) {
  if (!isAdmin(request)) return json({ error: 'Ikke innlogget' }, { status: 401 });
  const cfg = await mlConfig();
  if (!cfg.key) return json({ error: 'MailerLite er ikke koblet til.' }, { status: 400 });
  let body = {};
  try { body = await request.json(); } catch {}
  const subject = String(body.subject || '').trim().slice(0, 200);
  const html = String(body.html || '');
  if (!subject || !html) return json({ error: 'Emne og innhold må fylles ut.' }, { status: 400 });
  try {
    const g = await group(cfg);
    const camp = await ml(cfg.key, '/campaigns', {
      method: 'POST',
      body: JSON.stringify({
        name: `${subject} (${new Date().toISOString().slice(0, 10)})`,
        type: 'regular',
        groups: [g.id],
        emails: [{ subject, from_name: FROM.name, from: FROM.email, reply_to: FROM.email, content: html }]
      })
    });
    const id = camp.data && camp.data.id;
    if (body.send === true) {
      await ml(cfg.key, `/campaigns/${id}/schedule`, { method: 'POST', body: JSON.stringify({ delivery: 'instant' }) });
      console.log('nyhetsbrev sendt', id, 'gruppe', g.name, 'aktive', g.active_count);
      return json({ id, status: 'sent', recipients: g.active_count });
    }
    console.log('nyhetsbrev utkast', id);
    return json({ id, status: 'draft' });
  } catch (e) {
    console.error('nyhetsbrev feilet', e.status, e.message);
    return json({ error: e.message }, { status: 400 });
  }
}
