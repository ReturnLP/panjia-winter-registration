const WORKER_ORIGIN = 'https://panjia-winter-registration.panjia-winter-2026.workers.dev';

export async function onRequest(context) {
  const incomingUrl = new URL(context.request.url);
  if (!incomingUrl.pathname.startsWith('/api/')) {
    return context.next();
  }

  const target = new URL(incomingUrl.pathname + incomingUrl.search, WORKER_ORIGIN);
  const headers = new Headers(context.request.headers);
  headers.delete('host');
  headers.delete('origin');
  headers.delete('referer');

  const init = {
    method: context.request.method,
    headers,
    redirect: 'manual'
  };
  if (context.request.method !== 'GET' && context.request.method !== 'HEAD') {
    init.body = context.request.body;
  }

  try {
    const upstream = await fetch(new Request(target, init));
    const responseHeaders = new Headers(upstream.headers);
    responseHeaders.delete('content-length');
    responseHeaders.delete('content-encoding');
    return new Response(upstream.body, {
      status: upstream.status,
      headers: responseHeaders
    });
  } catch {
    return Response.json({
      error: '云端报名服务暂时无法连接，请稍后重试',
      code: 'UPSTREAM_UNAVAILABLE'
    }, {
      status: 502,
      headers: { 'Cache-Control': 'no-store' }
    });
  }
}
