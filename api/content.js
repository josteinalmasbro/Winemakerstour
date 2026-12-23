import { json, readContent, writeJsonBlob, CONTENT_PATH, cleanContent, isAdmin } from './_lib/common.js';

export async function GET(request) {
  const content = await readContent();
  return json(content, {
    headers: {
      'cache-control': 'no-store, max-age=0'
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
