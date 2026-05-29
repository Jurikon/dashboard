// Vercel Edge Middleware — HTTP Basic Auth gate.
// Password lives in the DASH_PASSWORD env var (set via `vercel env`), never in code.
// Username is "admin". If the env var is unset, the site stays open (fail-open) so a
// missing var can't lock you out — set the var to actually enable the gate.
export const config = { matcher: '/:path*' };

export default function middleware(req) {
  const PASS = process.env.DASH_PASSWORD;
  if (!PASS) return; // gate disabled until the env var is set

  const expected = 'Basic ' + btoa('admin:' + PASS);
  const got = req.headers.get('authorization') || '';

  // constant-time-ish compare
  if (got.length === expected.length && got === expected) return;

  return new Response('Authentication required.', {
    status: 401,
    headers: { 'WWW-Authenticate': 'Basic realm="RTB Pattern Explorer", charset="UTF-8"' },
  });
}
