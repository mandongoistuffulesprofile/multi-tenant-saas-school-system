// Cloudflare Worker: same-origin proxy from https://termly.co.ke to the API.
//
// The SPA is served from termly.co.ke (Cloudflare Pages) and calls the API on
// the same origin. This Worker forwards only the API paths to the Go API, so
// the host-only auth and CSRF cookies set by the API stay on termly.co.ke and
// the browser can read csrf_token for the double-submit check.
//
// Forwarded paths:
//   /api/*            REST API (the SPA uses /api/v1)
//   /webhooks/*       M-Pesa callbacks, if they are routed through the apex
//   /v/*              public report verification (root level on the API)
//   /health           liveness probe
//   /health/ready     readiness probe
//
// Everything else is left to Cloudflare Pages. Do not attach this Worker to a
// catch-all route (*); attach only the routes for the paths above.

const API_ORIGIN = "https://api.termly.co.ke";

const API_PREFIXES = ["/api/", "/webhooks/", "/v/"];
const API_EXACT = new Set(["/health", "/health/ready"]);

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const isApi =
      API_PREFIXES.some((prefix) => url.pathname.startsWith(prefix)) ||
      API_EXACT.has(url.pathname);

    if (!isApi) {
      return new Response("Not found", { status: 404 });
    }

    const upstreamUrl = new URL(url.pathname + url.search, API_ORIGIN);
    const method = request.method.toUpperCase();
    const headers = new Headers(request.headers);
    headers.delete("host");

    const init = {
      method,
      headers,
      redirect: "manual",
    };
    if (method !== "GET" && method !== "HEAD" && request.body !== null) {
      init.body = request.body;
    }

    let upstream;
    try {
      upstream = await fetch(upstreamUrl.toString(), init);
    } catch (err) {
      return new Response(
        JSON.stringify({ error: "upstream_unreachable" }),
        {
          status: 502,
          headers: { "content-type": "application/json" },
        }
      );
    }

    // Return the upstream response unchanged. Cloning the Headers keeps every
    // Set-Cookie header (login, refresh rotation, logout) intact.
    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: new Headers(upstream.headers),
    });
  },
};
