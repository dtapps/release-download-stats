const CACHE_PREFIX = "virustotal:sha256:";
const DEFAULT_CACHE_TTL_HOURS = 168;
const DEFAULT_STALE_TTL_HOURS = 168;

function hoursToMilliseconds(value, fallback) {
  const hours = Number(value);
  return Number.isFinite(hours) && hours > 0 && hours <= 87600
    ? hours * 60 * 60 * 1000
    : fallback * 60 * 60 * 1000;
}

function cacheTtls(options = {}) {
  return {
    fresh: hoursToMilliseconds(options.cacheTtlHours, DEFAULT_CACHE_TTL_HOURS),
    stale: hoursToMilliseconds(options.staleTtlHours, DEFAULT_STALE_TTL_HOURS),
  };
}

function decodeXml(value) {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)));
}

function extractAttribute(source, name) {
  const match = source.match(new RegExp("\\b" + name + '="([^"]*)"', "i"));
  return match ? decodeXml(match[1]) : "";
}

export function parseVirusTotalSvg(svg) {
  if (typeof svg !== "string" || !svg.includes("<svg")) {
    throw new Error("Upstream response is not an SVG document");
  }

  const ariaLabel = extractAttribute(svg, "aria-label");
  const titleMatch = svg.match(/<title(?:\s[^>]*)?>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeXml(titleMatch[1].replace(/<[^>]+>/g, "").trim()) : "";
  const label = ariaLabel || title;
  const counts = label.match(/^(\d+)\s*\/\s*(\d+)\s*\/\s*(\d+)$/);
  if (!counts) {
    throw new Error(label ? "Upstream returned a non-result badge: " + label : "SVG has no VirusTotal result label");
  }

  const malicious = Number(counts[1]);
  const suspicious = Number(counts[2]);
  const undetected = Number(counts[3]);
  if (![malicious, suspicious, undetected].every(Number.isSafeInteger)) {
    throw new Error("VirusTotal result contains an invalid count");
  }

  const rects = [...svg.matchAll(/<rect\b[^>]*>/gi)].map(match => match[0]);
  const fills = rects.map(rect => extractAttribute(rect, "fill")).filter(value => /^#[\da-f]{3}(?:[\da-f]{3})?$/i.test(value));
  const color = fills.length
    ? fills[fills.length - 1]
    : malicious > 0 ? "#e05d44" : suspicious > 0 ? "#dfb317" : "#44cc11";

  return { malicious, suspicious, undetected, label: counts.slice(1).join("/"), color };
}

function svgBadge(value, status, method) {
  const message = value.label;
  const color = value.malicious > 0 ? "#e05d44" : value.suspicious > 0 ? "#dfb317" : "#4c1";
  const leftWidth = 70;
  const rightWidth = Math.max(42, message.length * 7 + 12);
  const width = leftWidth + rightWidth;
  const escape = text => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
  const label = escape("VirusTotal");
  const safeMessage = escape(message);
  const body = '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="20" role="img" aria-label="' + label + ': ' + safeMessage + '"><title>' + label + ': ' + safeMessage + '</title><clipPath id="r"><rect width="' + width + '" height="20" rx="3"/></clipPath><g clip-path="url(#r)"><rect width="' + leftWidth + '" height="20" fill="#555"/><rect x="' + leftWidth + '" width="' + rightWidth + '" height="20" fill="' + color + '"/></g><g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,sans-serif" font-size="11"><text x="' + leftWidth / 2 + '" y="14">' + label + '</text><text x="' + (leftWidth + rightWidth / 2) + '" y="14">' + safeMessage + '</text></g></svg>';
  return new Response(method === "HEAD" ? null : body, { status, headers: { "content-type": "image/svg+xml; charset=utf-8", "cache-control": "public, max-age=300, s-maxage=300", "access-control-allow-origin": "*" } });
}

function respond(value, stale, isSvg, method) {
  return isSvg ? svgBadge(value, 200, method) : json(toEndpoint(value, stale), 200, method);
}

function json(data, status, method) {
  return new Response(method === "HEAD" ? null : JSON.stringify(data, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, max-age=300, s-maxage=300",
      "access-control-allow-origin": "*",
    },
  });
}

async function readCache(store, key) {
  const raw = await store.get(key);
  if (typeof raw !== "string") return null;
  try {
    const value = JSON.parse(raw);
    if (
      value && value.schemaVersion === 1 &&
      Number.isSafeInteger(value.malicious) &&
      Number.isSafeInteger(value.suspicious) &&
      Number.isSafeInteger(value.undetected) &&
      typeof value.fetchedAt === "string"
    ) return value;
  } catch {
    // Ignore malformed cache entries and refresh from the upstream badge.
  }
  return null;
}

async function refresh(store, hash) {
  const upstream = "https://badges.cssnr.com/vt/id/sha256:" + hash +
    "?style=flat-square&icon=virustotal&label=";
  const response = await fetch(upstream, { headers: { accept: "image/svg+xml" } });
  if (!response.ok) throw new Error("CSSNR returned HTTP " + response.status);

  const result = parseVirusTotalSvg(await response.text());
  const cached = {
    schemaVersion: 1,
    sha256: hash,
    source: "CSSNR / VirusTotal",
    ...result,
    fetchedAt: new Date().toISOString(),
  };
  await store.put(CACHE_PREFIX + hash, JSON.stringify(cached));
  return cached;
}

export async function handleVirusTotalRequest(request, store, options = {}) {
  const url = new URL(request.url);
  const match = url.pathname.match(/^\/vt\/([a-f\d]{64})\.(json|svg)$/i);
  if (!match) return null;
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
  }

  const hash = match[1].toLowerCase();
  const isSvg = match[2].toLowerCase() === "svg";
  const key = CACHE_PREFIX + hash;
  const ttls = cacheTtls(options);
  try {
    const cached = await readCache(store, key);
    const now = Date.now();
    const fetchedAt = cached ? Date.parse(cached.fetchedAt) : NaN;
    if (cached && Number.isFinite(fetchedAt) && now - fetchedAt < ttls.fresh) {
      return respond(cached, false, isSvg, request.method);
    }

    try {
      const updated = await refresh(store, hash);
      return respond(updated, false, isSvg, request.method);
    } catch (error) {
      console.error("VirusTotal badge refresh failed", error);
      if (cached && Number.isFinite(fetchedAt) && now - fetchedAt <= ttls.fresh + ttls.stale) {
        return respond(cached, true, isSvg, request.method);
      }
      return json({ error: "VirusTotal data unavailable", detail: error instanceof Error ? error.message : String(error) }, 502, request.method);
    }
  } catch (error) {
    console.error("VirusTotal cache access failed", error);
    return json({ error: "VirusTotal cache unavailable" }, 503, request.method);
  }
}

function toEndpoint(value, stale) {
  return {
    schemaVersion: 1,
    label: "VirusTotal",
    message: value.label,
    color: value.color,
    malicious: value.malicious,
    suspicious: value.suspicious,
    undetected: value.undetected,
    sha256: value.sha256,
    source: value.source,
    fetchedAt: value.fetchedAt,
    stale,
  };
}
