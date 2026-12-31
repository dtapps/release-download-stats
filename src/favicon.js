const DOMAIN_PATTERN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
const ALLOWED_SIZES = new Set([16, 32, 64, 128, 256]);

const STATIC_ASSETS = new Map([
  ["/favicon.svg", `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#4388ff"/><stop offset="1" stop-color="#1748b9"/></linearGradient></defs>
  <rect width="64" height="64" rx="16" fill="url(#bg)"/>
  <path d="M32 11v29m-11-11 11 11 11-11M17 49h30" fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round" stroke-width="5"/>
</svg>`],
  ["/assets/npm.svg", `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="12" fill="#cb3837"/>
  <text x="32" y="43" fill="#fff" font-family="Arial,Helvetica,sans-serif" font-size="30" font-weight="700" letter-spacing="-2.5" text-anchor="middle">npm</text>
</svg>`],
]);

function json(data, status, method) {
  return new Response(method === "HEAD" ? null : JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

export async function handleFaviconRequest(request) {
  const url = new URL(request.url);
  const staticAsset = STATIC_ASSETS.get(url.pathname);
  if (staticAsset) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
    }
    return new Response(request.method === "HEAD" ? null : staticAsset, {
      headers: {
        "content-type": "image/svg+xml; charset=utf-8",
        "cache-control": "public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400",
        "x-content-type-options": "nosniff",
      },
    });
  }
  if (!url.pathname.startsWith("/favicon/")) return null;
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
  }

  let domain;
  try {
    domain = decodeURIComponent(url.pathname.slice("/favicon/".length)).trim().toLowerCase().replace(/\.$/, "");
  } catch {
    return json({ error: "Invalid domain" }, 400, request.method);
  }
  if (!DOMAIN_PATTERN.test(domain) || domain === "localhost" || domain.endsWith(".localhost") ||
      domain.endsWith(".local") || domain.endsWith(".internal")) {
    return json({ error: "Invalid domain; provide a public hostname such as github.com" }, 400, request.method);
  }

  const requestedSize = Number.parseInt(url.searchParams.get("size") || "128", 10);
  const size = ALLOWED_SIZES.has(requestedSize) ? requestedSize : 128;
  const upstream = new URL("https://www.google.com/s2/favicons");
  upstream.searchParams.set("domain", domain);
  upstream.searchParams.set("sz", String(size));

  try {
    const response = await fetch(upstream, {
      method: "GET",
      headers: { accept: "image/avif,image/webp,image/png,image/*;q=0.8,*/*;q=0.5" },
      redirect: "error",
    });
    if (!response.ok) return json({ error: "Favicon provider unavailable" }, 502, request.method);
    const contentType = response.headers.get("content-type") || "image/png";
    if (!contentType.startsWith("image/")) return json({ error: "Invalid favicon response" }, 502, request.method);
    return new Response(request.method === "HEAD" ? null : response.body, {
      status: 200,
      headers: {
        "content-type": contentType,
        "cache-control": "public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400",
        "access-control-allow-origin": "*",
        "x-content-type-options": "nosniff",
      },
    });
  } catch (error) {
    console.error("Favicon provider request failed", error);
    return json({ error: "Favicon provider request failed" }, 502, request.method);
  }
}
