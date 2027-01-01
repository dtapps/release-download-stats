const SHARDS = 16;
const SERVICE_HISTORY_SHARDS = 3;
const PREFIX = "service-usage:v1:";

const NPM_PACKAGE_INDEX_SHARDS = 4;
const NPM_PACKAGE_INDEX_LIMIT = 200;
const DEFAULT_NPM_PACKAGES = ["@dtapp/ci-templates", "@dtapp/dsh-git-guard"];

function npmPackageIndexShard(name) {
  let hash = 2166136261;
  for (let index = 0; index < name.length; index++) {
    hash ^= name.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % NPM_PACKAGE_INDEX_SHARDS;
}

async function registerNpmPackage(store, packageName, firstSeenAt, downloadStats = null) {
  const key = PREFIX + "npm-packages:" + npmPackageIndexShard(packageName);
  const packages = (await read(store, key)) || {};
  const previous = packages[packageName];
  if (previous && !downloadStats) return false;
  const entry = typeof previous === "string"
    ? { firstSeenAt: previous, downloads: {} }
    : previous && typeof previous === "object"
      ? { ...previous, downloads: { ...(previous.downloads || {}) } }
      : { firstSeenAt, downloads: {} };
  if (!entry.firstSeenAt) entry.firstSeenAt = firstSeenAt;
  if (downloadStats && ["1d", "7d", "30d", "1y", "18m", "total"].includes(downloadStats.range) &&
      Number.isSafeInteger(downloadStats.downloads) && downloadStats.downloads >= 0) {
    entry.downloads[downloadStats.range] = {
      downloads: downloadStats.downloads,
      start: downloadStats.start || null,
      end: downloadStats.end || null,
      fetchedAt: downloadStats.fetchedAt || firstSeenAt,
      stale: Boolean(downloadStats.stale),
    };
  }
  packages[packageName] = entry;
  const retained = Object.entries(packages)
    .sort((a, b) => {
      const aSeen = typeof a[1] === "string" ? a[1] : a[1]?.firstSeenAt || "";
      const bSeen = typeof b[1] === "string" ? b[1] : b[1]?.firstSeenAt || "";
      return String(bSeen).localeCompare(String(aSeen));
    })
    .slice(0, NPM_PACKAGE_INDEX_LIMIT);
  await write(store, key, Object.fromEntries(retained));
  return !previous;
}

async function readNpmPackageIndex(store) {
  const keys = Array.from({ length: NPM_PACKAGE_INDEX_SHARDS }, (_, index) =>
    PREFIX + "npm-packages:" + index);
  const values = await Promise.all(keys.map(key => read(store, key)));
  const discovered = new Map();
  for (const value of values) {
    for (const [name, rawEntry] of Object.entries(value || {})) {
      if (typeof name !== "string" || !name) continue;
      const entry = typeof rawEntry === "string"
        ? { firstSeenAt: rawEntry, downloads: {} }
        : rawEntry && typeof rawEntry === "object"
          ? rawEntry
          : null;
      if (entry) discovered.set(name, entry);
    }
  }
  return discovered;
}

async function getNpmPackageNames(store) {
  const discovered = await readNpmPackageIndex(store);
  const names = [...DEFAULT_NPM_PACKAGES];
  const defaults = new Set(names);
  const dynamic = [...discovered.entries()]
    .filter(([name]) => !defaults.has(name))
    .sort((a, b) =>
      String(b[1].firstSeenAt || "").localeCompare(String(a[1].firstSeenAt || "")) ||
      a[0].localeCompare(b[0]))
    .map(([name]) => name);
  return names.concat(dynamic);
}

export async function getNpmPackageList(store, range = "total") {
  if (!["1d", "7d", "30d", "1y", "18m", "total"].includes(range)) {
    throw new Error("Invalid NPM package ranking range");
  }
  const discovered = await readNpmPackageIndex(store);
  const names = [...DEFAULT_NPM_PACKAGES];
  const defaults = new Set(names);
  const dynamic = [...discovered.entries()]
    .filter(([name]) => !defaults.has(name))
    .sort((a, b) =>
      String(b[1].firstSeenAt || "").localeCompare(String(a[1].firstSeenAt || "")) ||
      a[0].localeCompare(b[0]))
    .map(([name]) => name);
  const packages = names.concat(dynamic).map(name => {
    const snapshot = discovered.get(name)?.downloads?.[range];
    return {
      package: name,
      downloads: Number.isSafeInteger(snapshot?.downloads) ? snapshot.downloads : 0,
      range,
      start: snapshot?.start || null,
      end: snapshot?.end || null,
      fetchedAt: snapshot?.fetchedAt || null,
      stale: Boolean(snapshot?.stale),
    };
  }).sort((a, b) => b.downloads - a.downloads || a.package.localeCompare(b.package));

  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    range,
    total: packages.length,
    limit: packages.length,
    packages,
    note: "按所选时间范围的 NPM 下载量降序排列；下载量为本站最近一次成功获取的缓存结果，尚未获取的包暂按 0 计。",
  };
}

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

async function incrementVirusTotalDisplay(store, identifier) {
  const key = PREFIX + "virustotal-display";
  if (store.incrementItem) {
    await store.incrementItem(key, identifier);
    return;
  }
  const items = (await read(store, key)) || {};
  items[identifier] = (Number.isSafeInteger(items[identifier]) ? items[identifier] : 0) + 1;
  await write(store, key, items);
}

async function aggregateVirusTotalDisplay(store) {
  const values = store.incrementItem
    ? [await read(store, PREFIX + "virustotal-display")]
    : await Promise.all(Array.from({ length: SERVICE_HISTORY_SHARDS }, (_, index) =>
      read(store, PREFIX + "total:virustotal:" + index)));
  const counts = new Map();
  for (const value of values) {
    for (const [hash, count] of Object.entries(store.incrementItem ? value || {} : value?.displayCounts || {})) {
      if (!Number.isSafeInteger(count) || count < 1) continue;
      counts.set(hash, (counts.get(hash) || 0) + count);
    }
  }
  return Array.from(counts, ([sha256, displays]) => ({ sha256, displays }))
    .sort((a, b) => b.displays - a.displays || a.sha256.localeCompare(b.sha256))
    .slice(0, 50);
}

/**
 * Records NPM/VT endpoint usage separately from the upstream download/scan data.
 * Sharded counters reduce last-write-wins collisions on KV platforms that do not
 * expose atomic increment operations. D1 uses the same interface for portability.
 */
export async function recordServiceUsage(store, service, identifier, status, scan = null, requestEvent = null, npmDownloadStats = null) {
  if (!["npm", "virustotal"].includes(service)) return;
  const now = new Date();
  const index = shard();
  const delta = emptyCounter();
  delta.requests = 1;
  if (status >= 200 && status < 400) delta.successful = 1;
  else delta.failed = 1;

  if (identifier && service === "npm" && status >= 200 && status < 400) {
    try {
      if (await registerNpmPackage(store, identifier, now.toISOString(), npmDownloadStats)) delta.uniqueItems = 1;
    } catch (error) {
      console.error("NPM package index update failed", error);
    }
  } else if (identifier && service === "virustotal") {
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

  const totalShard = requestEvent || service === "virustotal"
    ? Math.floor(Math.random() * SERVICE_HISTORY_SHARDS)
    : index;
  const totalKey = PREFIX + "total:" + service + ":" + totalShard;
  if (store.increment) {
    if (service === "virustotal" && identifier) {
      try {
        await incrementVirusTotalDisplay(store, identifier);
      } catch (error) {
        console.error("VirusTotal display count update failed", error);
      }
    }
    await store.increment(totalKey, delta);
    return;
  }
  const total = (await read(store, totalKey)) || emptyCounter();
  for (const field of Object.keys(delta)) {
    total[field] = (total[field] || 0) + delta[field];
  }
  if (service === "virustotal" && identifier) {
    const displayCounts = total.displayCounts && typeof total.displayCounts === "object" ? total.displayCounts : {};
    displayCounts[identifier] = (Number.isSafeInteger(displayCounts[identifier]) ? displayCounts[identifier] : 0) + 1;
    total.displayCounts = displayCounts;
  }
  if (requestEvent) {
    const history = Array.isArray(total.history) ? total.history : [];
    history.unshift(requestEvent);
    total.history = history.slice(0, 500);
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
  const packageNames = await getNpmPackageNames(store);
  const [npm, virustotal, npmPackages, virustotalItems] = await Promise.all([
    aggregate(store, "npm"),
    aggregate(store, "virustotal"),
    Promise.all(packageNames.slice(0, 50).map(name => aggregatePackage(store, name))),
    aggregateVirusTotalDisplay(store),
  ]);
  npm.packages = npmPackages;
  npm.totalPackages = packageNames.length;
  virustotal.items = virustotalItems;
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    trackingStartedAt: "When this version is first deployed; previous requests cannot be reconstructed.",
    note: "D1 uses atomic increments. EdgeOne Blob and ESA EdgeKV use sharded read/write counters because their storage APIs do not provide atomic increments; totals may be approximate during concurrent bursts.",
    npm,
    virustotal,
  };
}



export async function trackServiceResponse(store, service, identifier, method, response, requestPath = null) {
  if (!response || !["GET", "HEAD"].includes(method)) return response;
  let scan = null;
  let npmDownloadStats = null;
  if (response.status >= 200 && response.status < 300 &&
      (service === "virustotal" || (service === "npm" && method === "GET"))) {
    try {
      const body = await response.clone().json();
      if (service === "virustotal" && body &&
          Number.isSafeInteger(body.malicious) &&
          Number.isSafeInteger(body.suspicious) && Number.isSafeInteger(body.undetected)) {
        scan = body;
      }
      if (service === "npm" && body && Number.isSafeInteger(body.downloads) &&
          ["1d", "7d", "30d", "1y", "18m", "total"].includes(body.range)) {
        npmDownloadStats = {
          range: body.range,
          downloads: body.downloads,
          start: body.start,
          end: body.end,
          fetchedAt: body.fetchedAt,
          stale: body.stale,
        };
      }
    } catch {
      // Non-JSON badge responses and invalid payloads are counted without a ranking snapshot.
    }
  }
  try {
    const requestEvent = requestPath ? {
      time: new Date().toISOString(),
      service,
      platform: service,
      repository: identifier,
      file: requestPath,
      path: requestPath,
      method,
      status: response.status,
    } : null;
    await recordServiceUsage(store, service, identifier, response.status, scan, requestEvent, npmDownloadStats);
  } catch (error) {
    // Usage metrics must never make an otherwise successful badge/API request fail.
    console.error("Service usage tracking failed", error);
  }
  return response;
}

export async function getRecentServiceRequests(store) {
  const keys = ["npm", "virustotal"].flatMap(service =>
    Array.from({ length: SERVICE_HISTORY_SHARDS }, (_, index) =>
      PREFIX + "total:" + service + ":" + index)
  );
  const values = await Promise.all(keys.map(key => read(store, key)));
  return values.flatMap(value => Array.isArray(value?.history) ? value.history : [])
    .sort((a, b) => b.time.localeCompare(a.time))
    .slice(0, 500);
}

export async function getVirusTotalDisplayStats(store) {
  return {
    schemaVersion: 1,
    items: await aggregateVirusTotalDisplay(store),
  };
}

export async function handleServiceUsageRequest(request, store) {
  const url = new URL(request.url);
  if (url.pathname !== "/service-stats.json" && url.pathname !== "/virustotal-display.json" && url.pathname !== "/npm-packages.json") return null;
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
  }
  const npmRange = (url.searchParams.get("range") || "total").trim().toLowerCase();
  if (url.pathname === "/npm-packages.json" &&
      !["1d", "7d", "30d", "1y", "18m", "total"].includes(npmRange)) {
    return json({ error: "Invalid range; use 1d, 7d, 30d, 1y, 18m, or total" }, request.method);
  }
  try {
    const data = url.pathname === "/virustotal-display.json"
      ? await getVirusTotalDisplayStats(store)
      : url.pathname === "/npm-packages.json"
        ? await getNpmPackageList(store, npmRange)
        : await getServiceUsageStats(store);
    return json(data, request.method);
  } catch (error) {
    console.error("Service usage statistics query failed", error);
    return new Response(JSON.stringify({ error: "Service usage statistics unavailable" }), {
      status: 503,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
    });
  }
}

export function npmIdentifierFromPath(pathname) {
  const raw = pathname.slice("/npm/".length).replace(/\.json$/i, "");
  try {
    return raw.split("/").map(segment => decodeURIComponent(segment)).join("/").toLowerCase();
  } catch {
    return raw.toLowerCase();
  }
}
