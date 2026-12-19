import { readJsonBlob, writeJsonBlob } from './common.js';

const API = 'https://connect.mailerlite.com/api';
const SETTINGS = 'settings.json';
export const GROUP_NAME = process.env.MAILERLITE_GROUP || 'Winemakers Tour';

export async function readSettings() {
  try { return (await readJsonBlob(SETTINGS)) || {}; } catch { return {}; }
}
export async function writeSettings(s) { await writeJsonBlob(SETTINGS, s); }

export async function mlConfig() {
  const s = await readSettings();
  const envKey = process.env.MAILERLITE_API_KEY || process.env.mailerlite_API_key || '';
  const key = envKey || s.mailerliteKey || '';
  return { key, groupId: s.mailerliteGroupId || '', groupName: s.mailerliteGroupName || '', fromEnv: !!envKey, settings: s };
}

export async function ml(key, path, opts = {}) {
  const res = await fetch(API + path, {
    ...opts,
    headers: { authorization: 'Bearer ' + key, accept: 'application/json', 'content-type': 'application/json', ...(opts.headers || {}) }
  });
  const text = await res.text();
  let body = {};
  try { body = text ? JSON.parse(text) : {}; } catch { body = { raw: text }; }
  if (!res.ok) {
    const detail = body.errors ? Object.values(body.errors).flat().join(' ') : '';
    const err = new Error('MailerLite: ' + (body.message || res.status) + (detail ? ' – ' + detail : ''));
    err.status = res.status;
    throw err;
  }
  return body;
}

export async function ensureGroup(key) {
  const found = await ml(key, '/groups?limit=100&filter[name]=' + encodeURIComponent(GROUP_NAME));
  const hit = (found.data || []).find((g) => g.name === GROUP_NAME);
  if (hit) return { id: String(hit.id), name: hit.name };
  const made = await ml(key, '/groups', { method: 'POST', body: JSON.stringify({ name: GROUP_NAME }) });
  return { id: String(made.data.id), name: made.data.name };
}

export async function addToMailerLite(cfg, email, name) {
  if (!cfg.key) return false;
  let groupId = cfg.groupId;
  if (!groupId) {
    const g = await ensureGroup(cfg.key);
    groupId = g.id;
    await writeSettings({ ...cfg.settings, mailerliteGroupId: g.id, mailerliteGroupName: g.name });
  }
  const body = { email, groups: [groupId] };
  if (name) body.fields = { name };
  await ml(cfg.key, '/subscribers', { method: 'POST', body: JSON.stringify(body) });
  return true;
}
