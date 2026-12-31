const ASSETS: Record<string, string> = {
  "/assets/stats-logo.svg": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <defs><linearGradient id="g" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse"><stop stop-color="#4b8cff"/><stop offset="1" stop-color="#1748b9"/></linearGradient></defs>
  <rect width="64" height="64" rx="18" fill="url(#g)"/>
  <path d="M16 43h7V31h-7zm12 0h7V23h-7zm12 0h7V15h-7z" fill="#fff" opacity=".96"/>
  <path d="m17 22 12-7 10 3 11-8" fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round" stroke-width="3.5"/>
  <path d="M43 10h7v7" fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round" stroke-width="3.5"/>
</svg>`,
  "/assets/npm.svg": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="12" fill="#cb3837"/>
  <path fill="#fff" d="M8 19h48v26H32v5H20v-5H8zm12 7v12h5V31h5v7h5V26zm18 0v12h5V31h5v7h5V26z"/>
</svg>`,
  "/assets/virustotal.svg": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="13" fill="#3949ab"/><text x="32" y="41" text-anchor="middle" font-family="Arial,sans-serif" font-size="18" font-weight="700" fill="#fff">virustotal</text></svg>`,
  "/assets/platform-github.svg": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="13" fill="#24292f"/><text x="32" y="41" text-anchor="middle" font-family="Arial,sans-serif" font-size="18" font-weight="700" fill="#fff">platform-github</text></svg>`,
  "/assets/platform-cnb.svg": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="13" fill="#1478e8"/><text x="32" y="41" text-anchor="middle" font-family="Arial,sans-serif" font-size="18" font-weight="700" fill="#fff">platform-cnb</text></svg>`,
  "/assets/platform-gitea.svg": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="13" fill="#609926"/><text x="32" y="41" text-anchor="middle" font-family="Arial,sans-serif" font-size="18" font-weight="700" fill="#fff">platform-gitea</text></svg>`,
  "/assets/platform-gitlab.svg": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="13" fill="#fc6d26"/><text x="32" y="41" text-anchor="middle" font-family="Arial,sans-serif" font-size="18" font-weight="700" fill="#fff">platform-gitlab</text></svg>`,
  "/assets/platform-gitee.svg": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="13" fill="#c71d23"/><text x="32" y="41" text-anchor="middle" font-family="Arial,sans-serif" font-size="18" font-weight="700" fill="#fff">platform-gitee</text></svg>`,
  "/assets/platform-gitcode.svg": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="13" fill="#202a44"/><text x="32" y="41" text-anchor="middle" font-family="Arial,sans-serif" font-size="18" font-weight="700" fill="#fff">platform-gitcode</text></svg>`,
};

export function handleAssetRequest(request: Request): Response | null {
  const url = new URL(request.url);
  const asset = ASSETS[url.pathname];
  if (!asset) return null;
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
  }
  return new Response(request.method === "HEAD" ? null : asset, {
    headers: {
      "content-type": "image/svg+xml; charset=utf-8",
      "cache-control": "public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400",
      "x-content-type-options": "nosniff",
    },
  });
}
