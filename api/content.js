import { json, readContent, writeJsonBlob, CONTENT_PATH, cleanContent, isAdmin } from './_lib/common.js';

export async function GET(request) {
  const content = await readContent();
  const fresh = new URL(request.url).searchParams.has('fresh');
  return json(content, {
    headers: {
      'cache-control': fresh ? 'no-store' : 'public, max-age=0, s-maxage=15, stale-while-revalidate=60'
    }
  });
}

export async function PUT(request) {
  if (!isAdmin(request)) return json({ error: 'Ikke innlogget' }, { status: 401 });
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Ugyldig data' }, { status: 400 });
  }
  const content = cleanContent(body);
  await writeJsonBlob(CONTENT_PATH, content);
  return json(content, { headers: { 'cache-control': 'no-store' } });
}
