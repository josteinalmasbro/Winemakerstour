import { json, passwordMatches, makeSessionCookie, clearSessionCookie, isAdmin } from './_lib/common.js';

export async function GET(request) {
  return json({ loggedIn: isAdmin(request) }, { headers: { 'cache-control': 'no-store' } });
}

export async function POST(request) {
  let body = {};
  try { body = await request.json(); } catch {}
  if (!passwordMatches(body.password)) {
    await new Promise((r) => setTimeout(r, 800));
    return json({ error: 'Feil passord' }, { status: 401 });
  }
  return json({ loggedIn: true }, { headers: { 'set-cookie': makeSessionCookie(), 'cache-control': 'no-store' } });
}

export async function DELETE() {
  return json({ loggedIn: false }, { headers: { 'set-cookie': clearSessionCookie(), 'cache-control': 'no-store' } });
}
