const CACHE_PREFIX = "virustotal:sha256:";
const FRESH_TTL_MS = 24 * 60 * 60 * 1000;
const STALE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const HASH_RE = /^[a-f0-9]{64}$/i;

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

function extractAttribute(svg, name) {
  const escaped = name.replace(/[.*+?^\u0024{}()|[\]\\]/g, "\\$&");
  const match = svg.match(new RegExp("\\b" + escaped + '="([^"]*)"', "i"));
  return match ? decodeXml(match[1]) : "";
}

export function parseVirusTotalSvg(svg) {
  if (typeof svg !== "string" || !svg.includes("<svg")) {
    throw new Error("Upstream response is not an SVG document");
  }

  const ariaLabel = extractAttribute(svg, "aria-label");
  const titleMatch = svg.match(/<title(?:\\s[^>]*)?>([\\s\\S]*?)<\\/title>/i);
  const title = titleMatch ? decodeXml(titleMatch[1].replace(/<[^>]+>/g, "").trim()) : "";
  const label = ariaLabel || title;
  const counts = label.match(/^(\\d+)\\s*\\/\\s*(\\d+)\\s*\\/\\s*(\\d+)$/);
  if (!counts) {
    throw new Error(label ? "Upstream returned a non-result badge: " + label : "SVG has no VirusTotal result label");
  }

  const malicious = Number(counts[1]);
  const suspicious = Number(counts[2]);
  const undetected = Number(counts[3]);
  if (![malicious, suspicious, undetected].every(Number.isSafeInteger)) {
    throw new Error("VirusTotal result contains an invalid count");
  }

  const rects = [...svg.matchAll(/<rect\\b[^>]*>/gi)].map(match => match[0]);
  const fills = rects.map(rect => extractAttribute(rect, "fill")).filter(value => /^#[\\da-f]{3}(?:[\\da-f]{3})?$/i.test(value));
  const color = fills.length
    ? fills[fills.length - 1]
    : malicious > 0 ? "#e05d44" : suspicious > 0 ? "#dfb317" : "#44cc11";

  return {
    malicious,
    suspicious,
    undetected,
    label: counts.slice(1).join("/"),
    color,
  };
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

async function refresh(store, hash, previous) {
  const upstream = "https://badges.cssnr.com/vt/id/sha256:" + hash +
    "?style=flat-square&icon=virustotal&label=";
  const response = await fetch(upstream, {
    headers: { accept: "image/svg+xml" },
  });
  if (!response.ok) throw new Error("CSSNR returned HTTP " + response.status);

  const result = parseVirusTotalSvg(await response.text());
  const fetchedAt = new Date().toISOString();
  const cached = {
    schemaVersion: 1,
    sha256: hash,
    source: "CSSNR / VirusTotal",
    ...result,
    fetchedAt,
  };
  await store.put(CACHE_PREFIX + hash, JSON.stringify(cached));
  return cached;
}

export async function handleVirusTotalRequest(request, store) {
  const url = new URL(request.url);
  const match = url.pathname.match(/^\\/vt\\/([a-f\\d]{64})\\.json$/i);
  if (!match) return null;
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
  }

  const hash = match[1].toLowerCase();
  const key = CACHE_PREFIX + hash;
  let cached;
  try {
    cached = await readCache(store, key);
    const now = Date.now();
    const fetchedAt = cached ? Date.parse(cached.fetchedAt) : NaN;
    if (cached && Number.isFinite(fetchedAt) && now - fetchedAt < FRESH_TTL_MS) {
      return json(toEndpoint(cached, false), 200, request.method);
    }

    try {
      const updated = await refresh(store, hash, cached);
      return json(toEndpoint(updated, false), 200, request.method);
    } catch (error) {
      console.error("VirusTotal badge refresh failed", error);
      if (cached && Number.isFinite(fetchedAt) && now - fetchedAt <= STALE_TTL_MS) {
        return json(toEndpoint(cached, true), 200, request.method);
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
