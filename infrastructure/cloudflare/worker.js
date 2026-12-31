// Cloudflare Worker: same-origin front door for the SPA and the Go API.
//
// Routes on zone termly.co.ke (all five must exist on the apex):
//   termly.co.ke/api/*
//   termly.co.ke/webhooks/*
//   termly.co.ke/v/*
//   termly.co.ke/health
//   termly.co.ke/health/ready
// Plus the wildcard route for school subdomains:
//   *.termly.co.ke/*
//
// What it does:
//   - API paths on any host go to the Go API (https://api.termly.co.ke). The
//     original public host is sent as X-Forwarded-Host, so the API can still
//     tell which school subdomain the browser is on. Set-Cookie headers pass
//     through unchanged, so auth and CSRF cookies stay host-only on the host
//     the browser visited (same origin, readable csrf_token).
//   - Every other path is served by Cloudflare Pages (https://termly.co.ke).
//     Pages falls back to index.html, and the SPA reads the school from
//     window.location.hostname.
//   - api.termly.co.ke itself is passed straight to Render; the wildcard route
//     also matches "api", so it must not be proxied again.

const API_ORIGIN = "https://api.termly.co.ke";
const PAGES_ORIGIN = "https://termly.co.ke";
const API_HOST = new URL(API_ORIGIN).hostname;

const API_PREFIXES = ["/api/", "/webhooks/", "/v/"];
const API_EXACT = new Set(["/health", "/health/ready"]);

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const host = url.hostname.toLowerCase();

    if (host === API_HOST) {
      return fetch(request);
    }

    const isApi =
      API_PREFIXES.some((prefix) => url.pathname.startsWith(prefix)) ||
      API_EXACT.has(url.pathname);

    // Browsers fetch the manifest link before the SPA can rewrite it. On a
    // school or admin subdomain, ask the API for that host's branded manifest
    // and fall back to the static Termly manifest when the host has none.
    const isSubdomain = host.endsWith(".termly.co.ke");
    if (!isApi && isSubdomain && url.pathname === "/manifest.webmanifest") {
      try {
        const manifestURL = new URL("/api/v1/auth/school-host/manifest", API_ORIGIN);
        const manifestHeaders = new Headers();
        manifestHeaders.set("X-Forwarded-Host", url.host);
        manifestHeaders.set("X-Forwarded-Proto", url.protocol.replace(":", ""));
        const manifestResponse = await fetch(manifestURL.toString(), { headers: manifestHeaders });
        if (manifestResponse.ok) {
          const responseHeaders = new Headers(manifestResponse.headers);
          responseHeaders.set("Cache-Control", "public, max-age=300");
          return new Response(manifestResponse.body, {
            status: 200,
            headers: responseHeaders,
          });
        }
      } catch (err) {
        // Fall through to the static Termly manifest below.
      }
    }

    const origin = isApi ? API_ORIGIN : PAGES_ORIGIN;
    const target = new URL(url.pathname + url.search, origin);

    const headers = new Headers(request.headers);
    headers.delete("host");
    if (isApi) {
      headers.set("X-Forwarded-Host", url.host);
      headers.set("X-Forwarded-Proto", url.protocol.replace(":", ""));
    }

    const method = request.method.toUpperCase();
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
      upstream = await fetch(target.toString(), init);
    } catch (err) {
      return new Response(
        JSON.stringify({ error: isApi ? "upstream_unreachable" : "pages_unreachable" }),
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
