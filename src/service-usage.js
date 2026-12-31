const SHARDS = 16;
const PREFIX = "service-usage:v1:";

function json(data, method = "GET") {
  return new Response(method === "HEAD" ? null : JSON.stringify(data, null, 2), {
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "access-control-allow-origin": "*" },
  });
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
    target[field] += Number.isSafeInteger(source?.[field]) ? source[field] : 0;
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
  const index = shard();
  const delta = emptyCounter();
  delta.requests = 1;
  if (status >= 200 && status < 400) delta.successful = 1;
  else delta.failed = 1;

  if (identifier && (service === "virustotal" || (status >= 200 && status < 400))) {
    const idKey = PREFIX + "unique:" + service + ":" + identifier;
    const created = store.putIfAbsent
      ? await store.putIfAbsent(idKey, now.toISOString())
      : (await store.get(idKey)) == null && (await store.put(idKey, now.toISOString()), true);
    if (created) delta.uniqueItems = 1;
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

  if (service === "npm" && identifier) {
    const packageKey = PREFIX + "package:" + identifier + ":" + index;
    const packageDelta = { requests: delta.requests, successful: delta.successful, failed: delta.failed };
    if (store.increment) {
      await store.increment(packageKey, packageDelta);
    } else {
      const packageCounter = (await read(store, packageKey)) || { requests: 0, successful: 0, failed: 0 };
      packageCounter.requests += packageDelta.requests;
      packageCounter.successful += packageDelta.successful;
      packageCounter.failed += packageDelta.failed;
      await write(store, packageKey, packageCounter);
    }
  }

  const totalKey = PREFIX + "total:" + service + ":" + index;
  if (store.increment) {
    await store.increment(totalKey, delta);
    return;
  }
  const total = (await read(store, totalKey)) || emptyCounter();
  for (const field of Object.keys(delta)) {
    total[field] = (total[field] || 0) + delta[field];
  }
  await write(store, totalKey, total);
}

async function aggregate(store, service) {
  const result = emptyCounter();
  const keys = Array.from({ length: SHARDS }, (_, index) =>
    PREFIX + "total:" + service + ":" + index);
  const values = await Promise.all(keys.map(key => read(store, key)));
  for (const value of values) if (value) add(result, value);
  return result;
}

async function aggregatePackage(store, packageName) {
  const result = { package: packageName, requests: 0, successful: 0, failed: 0 };
  const keys = Array.from({ length: SHARDS }, (_, index) =>
    PREFIX + "package:" + packageName + ":" + index);
  const values = await Promise.all(keys.map(key => read(store, key)));
  for (const value of values) {
    if (!value) continue;
    result.requests += Number.isSafeInteger(value.requests) ? value.requests : 0;
    result.successful += Number.isSafeInteger(value.successful) ? value.successful : 0;
    result.failed += Number.isSafeInteger(value.failed) ? value.failed : 0;
  }
  return result;
}

export async function getServiceUsageStats(store) {
  const [npm, virustotal, npmPackages] = await Promise.all([
    aggregate(store, "npm"),
    aggregate(store, "virustotal"),
    Promise.all(["@dtapp/ci-templates", "@dtapp/dsh-git-guard"].map(name => aggregatePackage(store, name))),
  ]);
  npm.packages = npmPackages;
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    trackingStartedAt: "When this version is first deployed; previous requests cannot be reconstructed.",
    note: "D1 uses atomic increments. EdgeOne Blob and ESA EdgeKV use sharded read/write counters because their storage APIs do not provide atomic increments; totals may be approximate during concurrent bursts.",
    npm,
    virustotal,
  };
}



export async function trackServiceResponse(store, service, identifier, method, response) {
  if (!response || !["GET", "HEAD"].includes(method)) return response;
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
    return new Response(JSON.stringify({ error: "Service usage statistics unavailable" }), {
      status: 503,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
    });
  }
}

export function npmIdentifierFromPath(pathname) {
  const raw = pathname.slice("/npm/".length).replace(/\\.json$/i, "");
  try {
    return raw.split("/").map(segment => decodeURIComponent(segment)).join("/").toLowerCase();
  } catch {
    return raw.toLowerCase();
  }
}
