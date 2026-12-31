const API_BASE = "https://api.npmjs.org/downloads";
const REGISTRY_BASE = "https://registry.npmjs.org";
const HISTORY_START = "2015-01-10";
const CHUNK_MONTHS = 18;
const RANGE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const HISTORICAL_CACHE_TTL_MS = 365 * 24 * 60 * 60 * 1000;
const STALE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const COLORS = new Set(["blue", "brightgreen", "green", "yellow", "orange", "red", "grey"]);

function json(data, status = 200, method = "GET") {
  return new Response(method === "HEAD" ? null : JSON.stringify(data, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
    },
  });
}

function badge(svg, method) {
  return new Response(method === "HEAD" ? null : svg, {
    headers: {
      "content-type": "image/svg+xml; charset=utf-8",
      "cache-control": "public, max-age=300, s-maxage=300",
      "access-control-allow-origin": "*",
    },
  });
}

function parsePackagePath(pathname) {
  const segments = pathname.split("/").filter(Boolean);
  if (segments[0] !== "npm") return null;

  let parts;
  try {
    parts = segments.slice(1).map(decodeURIComponent);
  } catch {
    return { error: "Invalid package path" };
  }

  let isJson = false;
  if (parts.length && parts[parts.length - 1].endsWith(".json")) {
    parts[parts.length - 1] = parts[parts.length - 1].slice(0, -5);
    isJson = true;
  }

  let packageName;
  if (parts.length === 1 && !parts[0].startsWith("@")) {
    packageName = parts[0];
  } else if (parts.length === 2 && /^@[a-z0-9][a-z0-9._~-]*$/i.test(parts[0])) {
    packageName = parts[0] + "/" + parts[1];
  } else {
    return { error: "Invalid package path" };
  }

  const valid = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/i.test(packageName);
  if (!valid || packageName.length > 214 || packageName.includes("..")) {
    return { error: "Invalid npm package name" };
  }
  return { packageName, isJson };
}

async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function readCache(store, key) {
  const raw = await store.get(key);
  if (typeof raw !== "string") return null;
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

async function writeCache(store, key, value) {
  await store.put(key, JSON.stringify(value));
}

async function fetchJson(url) {
  const response = await fetch(url, { headers: { accept: "application/json" } });
  if (response.status === 404) return { notFound: true };
  if (!response.ok) throw new Error("NPM API returned HTTP " + response.status);
  return { data: await response.json() };
}

async function packageExists(store, packageName, packageHash) {
  const key = "npm:package:" + packageHash;
  const cached = await readCache(store, key);
  const now = Date.now();
  if (cached && typeof cached.exists === "boolean" &&
      Number.isFinite(Date.parse(cached.fetchedAt)) &&
      now - Date.parse(cached.fetchedAt) < RANGE_CACHE_TTL_MS) {
    return cached.exists;
  }

  const response = await fetch(REGISTRY_BASE + "/" + encodeURIComponent(packageName), {
    headers: { accept: "application/vnd.npm.install-v1+json" },
  });
  if (response.status === 404) {
    await response.body?.cancel();
    await writeCache(store, key, { exists: false, fetchedAt: new Date(now).toISOString() });
    return false;
  }
  if (!response.ok) throw new Error("NPM registry returned HTTP " + response.status);
  await response.body?.cancel();
  await writeCache(store, key, { exists: true, fetchedAt: new Date(now).toISOString() });
  return true;
}

function validPoint(value) {
  return value && Number.isSafeInteger(value.downloads) && value.downloads >= 0 &&
    typeof value.start === "string" && typeof value.end === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value.start) &&
    /^\d{4}-\d{2}-\d{2}$/.test(value.end);
}

async function fetchPoint(period, packageName) {
  const url = API_BASE + "/point/" + period + "/" + encodeURIComponent(packageName);
  const result = await fetchJson(url);
  if (result.notFound) return null;
  if (!validPoint(result.data)) throw new Error("NPM API returned an invalid download-count response");
  return result.data;
}

function parseDate(value) {
  return new Date(value + "T00:00:00.000Z");
}

function formatDate(value) {
  return value.toISOString().slice(0, 10);
}

function addDays(value, days) {
  const date = parseDate(value);
  date.setUTCDate(date.getUTCDate() + days);
  return formatDate(date);
}

function shiftMonths(value, months) {
  const date = parseDate(value);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return formatDate(date);
}

async function latestAvailableDay(store, packageName, packageHash) {
  const key = "npm:latest:" + packageHash;
  const cached = await readCache(store, key);
  const now = Date.now();
  if (cached && /^\d{4}-\d{2}-\d{2}$/.test(cached.day) &&
      Number.isFinite(Date.parse(cached.fetchedAt)) &&
      now - Date.parse(cached.fetchedAt) < RANGE_CACHE_TTL_MS) {
    return cached.day;
  }

  const point = await fetchPoint("last-day", packageName);
  const day = point?.end || addDays(formatDate(new Date(now)), -1);
  await writeCache(store, key, { day, fetchedAt: new Date(now).toISOString() });
  return day;
}

async function mapLimit(items, limit, mapper) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await mapper(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

function makeChunks(endDate) {
  const chunks = [];
  let start = HISTORY_START;
  while (start <= endDate) {
    // npm's API accepts at most 18 calendar months per request.
    // Calendar-month boundaries keep the full history within the ESA fetch quota.
    const fixedEnd = addDays(shiftMonths(start, CHUNK_MONTHS), -1);
    const end = fixedEnd < endDate ? fixedEnd : endDate;
    chunks.push({ start, end, complete: end === fixedEnd });
    start = addDays(end, 1);
  }
  return chunks;
}

async function cachedLatestAvailableDay(store, packageHash) {
  const cached = await readCache(store, "npm:latest:" + packageHash);
  const now = Date.now();
  if (cached && /^\\d{4}-\\d{2}-\\d{2}$/.test(cached.day) &&
      Number.isFinite(Date.parse(cached.fetchedAt)) &&
      now - Date.parse(cached.fetchedAt) < RANGE_CACHE_TTL_MS) {
    return cached.day;
  }
  // Avoid an extra upstream fetch on a cold all-time request. npm's daily
  // aggregation is normally available by the following UTC day.
  return addDays(formatDate(new Date(now)), -1);
}

async function getHistoricalTotal(store, packageName, packageHash) {
  const latestDay = await cachedLatestAvailableDay(store, packageHash);
  const chunks = makeChunks(latestDay);
  let stale = false;

  const values = await mapLimit(chunks, 3, async chunk => {
    const key = "npm:chunk:" + packageHash + ":" + chunk.start;
    const cached = await readCache(store, key);
    const now = Date.now();
    const cacheAge = cached ? now - Date.parse(cached.fetchedAt) : Infinity;
    const isCurrentChunk = chunk.end === latestDay && !chunk.complete;

    const cacheTtl = isCurrentChunk ? RANGE_CACHE_TTL_MS : HISTORICAL_CACHE_TTL_MS;
    if (cached && cached.start === chunk.start && cached.end === chunk.end && cacheAge < cacheTtl) {
      return cached;
    }

    try {
      const point = await fetchPoint(chunk.start + ":" + chunk.end, packageName);
      if (!point) return null;
      const value = {
        start: chunk.start,
        end: chunk.end,
        downloads: point.downloads,
        fetchedAt: new Date(now).toISOString(),
      };
      await writeCache(store, key, value);
      return value;
    } catch (error) {
      if (cached && cached.start === chunk.start &&
          Number.isFinite(Date.parse(cached.fetchedAt)) &&
          now - Date.parse(cached.fetchedAt) <= STALE_CACHE_TTL_MS) {
        stale = true;
        return cached;
      }
      throw error;
    }
  });

  if (values.every(value => value === null)) return { notFound: true };
  const availableValues = values.filter(Boolean);
  const downloads = availableValues.reduce((sum, value) => sum + value.downloads, 0);
  if (!Number.isSafeInteger(downloads)) throw new Error("NPM download total exceeds the safe integer range");
  const fetchedAt = availableValues.reduce((latest, value) =>
    !latest || value.fetchedAt > latest ? value.fetchedAt : latest, "");
  return {
    package: packageName,
    range: "total",
    downloads,
    start: HISTORY_START,
    end: latestDay,
    source: "npm Downloads API",
    fetchedAt,
    stale,
  };
}

function rangePeriod(range) {
  return ({ "1d": "last-day", "7d": "last-week", "30d": "last-month", "1y": "last-year" })[range];
}

async function getRangeStats(store, packageName, packageHash, range) {
  const key = "npm:range:" + packageHash + ":" + range;
  const cached = await readCache(store, key);
  const now = Date.now();
  const fetchedAt = cached ? Date.parse(cached.fetchedAt) : NaN;
  if (cached && Number.isSafeInteger(cached.downloads) &&
      Number.isFinite(fetchedAt) && now - fetchedAt < RANGE_CACHE_TTL_MS) {
    return { ...cached, stale: false };
  }

  try {
    let point;
    if (range === "18m") {
      const end = await latestAvailableDay(store, packageName, packageHash);
      const start = shiftMonths(end, -18);
      point = await fetchPoint(start + ":" + end, packageName);
      point = point || { downloads: 0, start, end };
    } else {
      point = await fetchPoint(rangePeriod(range), packageName);
      if (!point) {
        const end = await latestAvailableDay(store, packageName, packageHash);
        const dayCount = ({ "1d": 1, "7d": 7, "30d": 30, "1y": 365 })[range];
        point = { downloads: 0, start: addDays(end, 1 - dayCount), end };
      }
    }

    const value = {
      package: packageName,
      range,
      downloads: point.downloads,
      start: point.start,
      end: point.end,
      source: "npm Downloads API",
      fetchedAt: new Date(now).toISOString(),
    };
    await writeCache(store, key, value);
    return { ...value, stale: false };
  } catch (error) {
    if (cached && Number.isSafeInteger(cached.downloads) &&
        Number.isFinite(fetchedAt) && now - fetchedAt <= STALE_CACHE_TTL_MS) {
      return { ...cached, stale: true };
    }
    throw error;
  }
}

async function getStats(store, packageName, range) {
  const packageHash = await sha256(packageName.toLowerCase());
  // All-time history uses the bounded historical requests themselves to
  // identify a missing package; a separate registry lookup would exceed ESA's
  // eight-fetch budget on a cold cache.
  if (range === "total") return getHistoricalTotal(store, packageName, packageHash);
  if (!await packageExists(store, packageName, packageHash)) {
    return { notFound: true };
  }
  return getRangeStats(store, packageName, packageHash, range);
}

export async function handleNpmRequest(request, store, renderer) {
  const parsed = parsePackagePath(new URL(request.url).pathname);
  if (!parsed) return null;
  if (parsed.error) return json({ error: parsed.error }, 400, request.method);
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
  }

  const url = new URL(request.url);
  const range = (url.searchParams.get("range") || "total").trim().toLowerCase();
  if (!["1d", "7d", "30d", "1y", "18m", "total"].includes(range)) {
    return json({ error: "Invalid range; use 1d, 7d, 30d, 1y, 18m, or total" }, 400, request.method);
  }

  try {
    const stats = await getStats(store, parsed.packageName, range);
    if (stats.notFound) return json({ error: "NPM package not found", package: parsed.packageName }, 404, request.method);

    const format = parsed.isJson || url.searchParams.get("format") === "json";
    if (format) return json(stats, 200, request.method);

    const label = (url.searchParams.get("label") ||
      (range === "total" ? "npm total downloads" : "npm downloads")).trim().slice(0, 80);
    const requestedColor = (url.searchParams.get("color") || "green").trim();
    const color = COLORS.has(requestedColor) ? requestedColor : "green";
    const formatCount = renderer?.formatCount || (value => new Intl.NumberFormat("en-US").format(value));
    const renderBadge = renderer?.renderBadge;
    if (typeof renderBadge !== "function") {
      return json({ error: "Badge renderer is unavailable" }, 500, request.method);
    }
    return badge(renderBadge(label || "npm downloads", formatCount(stats.downloads), color), request.method);
  } catch (error) {
    console.error("NPM downloads request failed", error);
    return json({
      error: "NPM download statistics unavailable",
      detail: error instanceof Error ? error.message : String(error),
    }, 502, request.method);
  }
}
