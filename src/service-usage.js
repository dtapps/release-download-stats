const SHARDS = 32;
const PREFIX = "service-usage:v1:";

function json(data, method = "GET") {
  return new Response(method === "HEAD" ? null : JSON.stringify(data, null, 2), {
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "access-control-allow-origin": "*" },
  });
}

function dayKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function emptyCounter() {
  return { requests: 0, successful: 0, failed: 0, uniqueItems: 0, malicious: 0, suspicious: 0, undetected: 0 };
}

async function read(store, key) {
  const raw = await store.get(key);
  if (typeof raw !== "string") return null;
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

async function write(store, key, value) {
  await store.put(key, JSON.stringify(value));
}

function add(target, source) {
  for (const field of Object.keys(emptyCounter())) {
    target[field] += Number.isSafeInteger(source?.[field]) && source[field] >= 0 ? source[field] : 0;
  }
}

function shard() {
  return Math.floor(Math.random() * SHARDS);
}

/**
 * Records NPM/VT endpoint usage separately from the upstream download/scan data.
 * Sharded counters reduce last-write-wins collisions on KV platforms that do not
 * expose atomic increment operations. D1 uses the same interface for portability.
 */
export async function recordServiceUsage(store, service, identifier, status, scan = null) {
  if (!["npm", "virustotal"].includes(service)) return;
  const now = new Date();
  const day = dayKey(now);
  const index = shard();
  const delta = emptyCounter();
  delta.requests = 1;
  if (status >= 200 && status < 400) delta.successful = 1;
  else delta.failed = 1;

  if (identifier) {
    const idKey = PREFIX + "unique:" + service + ":" + identifier;
    const seen = await store.get(idKey);
    if (seen == null) {
      await store.put(idKey, now.toISOString());
      delta.uniqueItems = 1;
    }
  }

  if (service === "virustotal" && scan) {
    const resultKey = PREFIX + "scan:" + identifier;
    const previous = await read(store, resultKey);
    const next = {
      malicious: Number.isSafeInteger(scan.malicious) ? scan.malicious : 0,
      suspicious: Number.isSafeInteger(scan.suspicious) ? scan.suspicious : 0,
      undetected: Number.isSafeInteger(scan.undetected) ? scan.undetected : 0,
    };
    if (!previous) {
      delta.malicious += next.malicious;
      delta.suspicious += next.suspicious;
      delta.undetected += next.undetected;
    } else {
      delta.malicious += next.malicious - (previous.malicious || 0);
      delta.suspicious += next.suspicious - (previous.suspicious || 0);
      delta.undetected += next.undetected - (previous.undetected || 0);
    }
    await write(store, resultKey, next);
  }

  const totalKey = PREFIX + "total:" + service + ":" + index;
  const dailyKey = PREFIX + "day:" + service + ":" + day + ":" + index;
  const total = (await read(store, totalKey)) || emptyCounter();
  const daily = (await read(store, dailyKey)) || emptyCounter();
  for (const field of Object.keys(delta)) {
    total[field] = (total[field] || 0) + delta[field];
    daily[field] = (daily[field] || 0) + delta[field];
  }
  await Promise.all([write(store, totalKey, total), write(store, dailyKey, daily)]);
}

async function aggregate(store, service, date = null) {
  const result = emptyCounter();
  const keys = Array.from({ length: SHARDS }, (_, index) =>
    date === null
      ? PREFIX + "total:" + service + ":" + index
      : PREFIX + "day:" + service + ":" + date + ":" + index);
  const values = await Promise.all(keys.map(key => read(store, key)));
  for (const value of values) if (value) add(result, value);
  return result;
}

export async function getServiceUsageStats(store) {
  const [npm, virustotal] = await Promise.all([
    aggregate(store, "npm"),
    aggregate(store, "virustotal"),
  ]);
  const daily = [];
  for (let offset = 29; offset >= 0; offset--) {
    const date = new Date();
    date.setUTCHours(0, 0, 0, 0);
    date.setUTCDate(date.getUTCDate() - offset);
    const key = dayKey(date);
    const [npmDay, vtDay] = await Promise.all([
      aggregate(store, "npm", key),
      aggregate(store, "virustotal", key),
    ]);
    daily.push({ date: key, npm: npmDay, virustotal: vtDay });
  }
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    note: "Counters begin when usage tracking is deployed. KV-backed platforms use sharded read/write counters because their storage APIs do not provide atomic increments.",
    npm,
    virustotal,
    daily,
  };
}

export async function trackServiceResponse(store, service, identifier, response) {
  if (!response || !["GET", "HEAD"].includes(response.headers.get("x-request-method") || "GET")) return response;
  let scan = null;
  if (service === "virustotal" && response.status >= 200 && response.status < 300) {
    try {
      const body = await response.clone().json();
      if (body && Number.isSafeInteger(body.malicious) &&
          Number.isSafeInteger(body.suspicious) && Number.isSafeInteger(body.undetected)) {
        scan = body;
      }
    } catch {
      // Error or non-JSON response: count the request without scan totals.
    }
  }
  try {
    await recordServiceUsage(store, service, identifier, response.status, scan);
  } catch (error) {
    // Usage metrics must never make an otherwise successful badge/API request fail.
    console.error("Service usage tracking failed", error);
  }
  return response;
}

export async function handleServiceUsageRequest(request, store) {
  const url = new URL(request.url);
  if (url.pathname !== "/service-stats.json") return null;
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
  }
  try {
    return json(await getServiceUsageStats(store), request.method);
  } catch (error) {
    console.error("Service usage statistics query failed", error);
    return json({ error: "Service usage statistics unavailable" }, request.method).withStatus?.(503) ||
      new Response(JSON.stringify({ error: "Service usage statistics unavailable" }), {
        status: 503, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
      });
  }
}
