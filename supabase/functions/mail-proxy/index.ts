// Temp Mail mail proxy: Mail.tm/Mail.gw do not send CORS headers, so the
// web version routes those calls through this Edge Function. Only the two
// provider APIs are allowed; everything else is rejected.
const ALLOWED = ['https://api.mail.tm/', 'https://api.mail.gw/'];
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'authorization,apikey,content-type,accept',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  const url = new URL(req.url).searchParams.get('url') || '';
  if (!ALLOWED.some((prefix) => url.startsWith(prefix))) {
    return new Response(JSON.stringify({ error: 'target not allowed' }), {
      status: 400,
      headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }
  const headers = new Headers();
  for (const name of ['authorization', 'content-type', 'accept']) {
    const value = req.headers.get(name);
    if (value) headers.set(name, value);
  }
  const body = ['GET', 'HEAD'].includes(req.method) ? undefined : await req.text();
  const upstream = await fetch(url, { method: req.method, headers, body });
  const responseHeaders = new Headers(CORS);
  const contentType = upstream.headers.get('content-type');
  if (contentType) responseHeaders.set('Content-Type', contentType);
  return new Response(await upstream.arrayBuffer(), {
    status: upstream.status,
    headers: responseHeaders,
  });
});
