import { handleAssetRequest } from "../src/assets.js";
import { renderHomePage } from "../src/homepage.js";
import { handleVirusTotalRequest } from "../src/virustotal.js";
import { handleNpmRequest } from "../src/npm-downloads.js";
import { handleServiceUsageRequest, trackServiceResponse, npmIdentifierFromPath, getRecentServiceRequests } from "../src/service-usage.js";

const NAMESPACE = "release-download-stats";
const ALLOWED_HOSTS = new Set([
  "github.com",
  "cnb.cool",
  "gitea.com",
  "gitlab.com",
  "gitee.com",
  "gitcode.com",
]);

function store() {
  // Create this namespace in ESA Console > Edge Computing and AI > KV Storage.
  return new EdgeKV({ namespace: NAMESPACE });
}

function json(data, status, method) {
  return new Response(method === "HEAD" ? null : JSON.stringify(data, null, 2), {
    status: status || 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatCount(value) {
  return new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

function badgeResponse(svg, method) {
  return new Response(method === "HEAD" ? null : svg, {
    headers: {
      "content-type": "image/svg+xml; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
    },
  });
}

function parseTarget(url) {
  if (!url.pathname.startsWith("/https://")) return null;
  let target;
  try {
    target = new URL(url.pathname.slice(1) + url.search);
  } catch {
    return null;
  }
  if (target.protocol !== "https:" ||
      !ALLOWED_HOSTS.has(target.hostname.toLowerCase()) ||
      target.username || target.password || target.port ||
      target.pathname === "/" || target.pathname.length < 2) {
    return null;
  }
  return target;
}

function decodedRepository(pathname) {
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length < 2) return null;
  try {
    const owner = decodeURIComponent(segments[0]);
    const name = decodeURIComponent(segments[1]);
    if (!owner || !name || owner === "." || owner === ".." ||
        name === "." || name === ".." || /[\/\\\\]/.test(owner + name)) {
      return null;
    }
    return "/" + owner + "/" + name;
  } catch {
    return null;
  }
}

async function hashKey(prefix, value) {
  // ESA EdgeKV keys only allow letters, digits, "-" and "_".
  // Hashing also keeps long source paths under the 512-byte key limit.
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  const hex = Array.from(new Uint8Array(digest), function (byte) {
    return byte.toString(16).padStart(2, "0");
  }).join("");
  return prefix + "-" + hex;
}

async function readCounter(kv, key) {
  const value = await kv.get(key, { type: "text" });
  if (typeof value !== "string") return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed.downloads === "number" ? parsed : null;
  } catch {
    return null;
  }
}

async function increment(kv, key, platform, repository) {
  const now = new Date().toISOString();
  const previous = await readCounter(kv, key);
  const next = {
    platform: platform,
    repository: repository,
    downloads: (previous ? previous.downloads : 0) + 1,
    firstRequestedAt: previous && previous.firstRequestedAt ? previous.firstRequestedAt : now,
    lastRequestedAt: now,
  };
  await kv.put(key, JSON.stringify(next));
}



async function readJson(kv,key,fallback){const v=await kv.get(key,{type:"text"});if(typeof v!=="string")return fallback;try{return JSON.parse(v)}catch{return fallback}}
async function recordRequest(kv,platform,repository,file){const event={time:new Date().toISOString(),platform,repository,file,path:"/https://"+platform+file,service:"download",method:"GET",status:302};await appendRequestEvent(kv,event);const all=await readJson(kv,"requests_leaderboard",{});const key=(await hashKey("repo",platform+"\n"+repository)).replace(/-/g,"_");const old=all[key];all[key]={platform,repository,request_count:(old?old.request_count:0)+1,last_requested_at:event.time};await kv.put("requests_leaderboard",JSON.stringify(Object.fromEntries(Object.entries(all).sort((a,b)=>b[1].request_count-a[1].request_count).slice(0,500))))}
function cutoffFor(period){if(period==="all")return null;if(period==="today")return Date.now()-86400000;if(period==="7d")return Date.now()-604800000;if(period==="30d")return Date.now()-2592000000;return undefined}
async function requestApi(kv, url, method) {
  if (url.pathname === "/history") {
    const limit = Math.max(1, Math.min(100, Number.parseInt(url.searchParams.get("limit") || "50", 10) || 50));
    const platform = (url.searchParams.get("platform") || "").trim().toLowerCase();
    const repository = (url.searchParams.get("repository") || "").trim();
    const downloads = await readJson(kv, "requests_history", []);
    const services = await getRecentServiceRequests(await usageStore(kv));
    const all = [...downloads, ...services].sort((a, b) => b.time.localeCompare(a.time));
    const items = all
      .filter(item => (!platform || item.platform === platform) && (!repository || item.repository === repository))
      .map(item => ({
        ...item,
        service: item.service === "npm" ? "NPM" : item.service === "virustotal" ? "VT" : "下载",
        path: item.path || (item.service ? item.file : "/https://" + item.platform + item.file),
      }));
    return json({ limit, offset: 0, total: items.length, items: items.slice(0, limit) }, 200, method);
  }
  const period = (url.searchParams.get("period") || "all").toLowerCase();
  const cutoff = cutoffFor(period);
  if (cutoff === undefined) return json({ error: "Invalid period; use all, today, 7d, or 30d" }, 400, method);
  if (cutoff === null) {
    const all = await readJson(kv, "requests_leaderboard", {});
    const items = Object.values(all).sort((a, b) => b.request_count - a.request_count || String(a.platform + a.repository).localeCompare(String(b.platform + b.repository)));
    return json({ period, limit: items.length, items }, 200, method);
  }
  const history = await readJson(kv, "requests_history", []);
  const map = new Map();
  for (const item of history) {
    if (Date.parse(item.time) < cutoff || item.method !== "GET" || (item.service && item.service !== "download")) continue;
    const key = item.platform + "\n" + item.repository;
    const value = map.get(key) || { platform: item.platform, repository: item.repository, request_count: 0, last_requested_at: item.time };
    value.request_count++;
    if (item.time > value.last_requested_at) value.last_requested_at = item.time;
    map.set(key, value);
  }
  const items = Array.from(map.values()).sort((a, b) => b.request_count - a.request_count || String(a.platform + a.repository).localeCompare(String(b.platform + b.repository)));
  return json({ period, limit: items.length, items }, 200, method);
}

function logRuntimeConfig(platform, env) {
  const sensitiveName = /(secret|token|password|passwd|credential|private|api[_-]?key|access[_-]?key|auth|cookie|session|signing|salt)/i;
  const variables = Object.fromEntries(
    Object.entries(env || {}).map(function ([name, value]) {
      if (sensitiveName.test(name)) {
        return [name, value === undefined || value === null || value === "" ? "[REDACTED; configured=false]" : "[REDACTED; configured=true]"];
      }
      if (value === null || value === undefined) return [name, value];
      if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return [name, value];
      return [name, "[binding: " + (Array.isArray(value) ? "Array" : "Object") + "]"];
    }),
  );
  console.log("[Runtime Environment]", { platform: platform, variables: variables });
}

function homepageCaptcha(env) {
  const ruleId = String(env?.ESA_CAPTCHA_RULE_ID || "").trim();
  const sceneId = String(env?.ESA_CAPTCHA_SCENE_ID || "").trim();
  const identity = String(env?.ESA_CAPTCHA_IDENTITY || "").trim();
  if (!ruleId || !sceneId || !identity) return undefined;
  return {
    ruleId,
    sceneId,
    identity,
    region: String(env?.ESA_CAPTCHA_REGION || "cn").trim().toLowerCase() === "sgp" ? "sgp" : "cn",
  };
}

// Keep all logical NPM cache entries for one package in a single EdgeKV value.
// ESA limits the number of KV fetch calls per function invocation, so reading
// each historical chunk independently can exhaust the quota on cold requests.
function npmPackageStore(kv, packageName) {
  let loaded;
  let dirty = false;
  let entries = {};
  const storageKeyPromise = hashKey("npm", "package-cache:" + packageName.toLowerCase())
    .then(key => key.replace(/-/g, "_"));

  async function load() {
    if (!loaded) {
      loaded = (async () => {
        const storageKey = await storageKeyPromise;
        const raw = await kv.get(storageKey, { type: "text" });
        if (typeof raw !== "string") return;
        try {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) entries = parsed;
        } catch {
          // Treat malformed cache data as an empty package cache.
        }
      })();
    }
    await loaded;
  }

  return {
    async get(key) {
      await load();
      return typeof entries[key] === "string" ? entries[key] : null;
    },
    async put(key, value) {
      await load();
      entries[key] = value;
      dirty = true;
    },
    async flush() {
      if (!dirty) return;
      const storageKey = await storageKeyPromise;
      await kv.put(storageKey, JSON.stringify(entries));
      dirty = false;
    },
  };
}

async function usageStore(kv) {
  return {
    async get(key) {
      const storageKey = (await hashKey("usage", key)).replace("-", "_");
      const value = await kv.get(storageKey, { type: "text" });
      return typeof value === "string" ? value : null;
    },
    async put(key, value) {
      const storageKey = (await hashKey("usage", key)).replace("-", "_");
      await kv.put(storageKey, value);
    },
  };
}

async function appendRequestEvent(kv, event) {
  const history = await readJson(kv, "requests_history", []);
  history.unshift(event);
  await kv.put("requests_history", JSON.stringify(history.slice(0, 500)));
}

function safelyTrackUsage(kv, context, service, identifier, method, response, requestPath) {
  const task = usageStore(kv).then(store =>
    trackServiceResponse(store, service, identifier, method, response, requestPath)
  ).catch(error => console.error("Service usage tracking unavailable", error));
  if (context && typeof context.waitUntil === "function") context.waitUntil(task);
  else void task;
  return response;
}

async function handleRequest(request, env, context) {
  const url = new URL(request.url);
  const method = request.method;
  const assetResponse = handleAssetRequest(request);
  if (assetResponse) return assetResponse;
  // Keep the CAPTCHA verification request on the homepage URI so it matches an ESA rule protecting "/".
  // ESA evaluates captcha_verify_param and adds X-Captcha-Verify-Code when the configured rule matches.
  if (url.pathname === "/" && method === "POST") {
    return json({ ok: true }, 200, method);
  }
  // Retain the dedicated endpoint for deployments whose ESA rule explicitly targets /captcha-verify.
  if (url.pathname === "/captcha-verify") {
    if (method !== "POST") {
      return new Response("Method not allowed", { status: 405, headers: { allow: "POST" } });
    }
    return json({ ok: true }, 200, method);
  }

  if (method !== "GET" && method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
  }

  const kv = store();
  const metricsStore = await usageStore(kv);
  if (url.pathname === "/service-stats.json" || url.pathname === "/virustotal-display.json" || url.pathname === "/npm-packages.json") {
    const response = await handleServiceUsageRequest(request, metricsStore);
    if (response) return response;
  }
  if (url.pathname.startsWith("/npm/")) {
    try {
      const npmStore = npmPackageStore(kv, npmIdentifierFromPath(url.pathname));
      const response = await handleNpmRequest(request, npmStore, {
        renderBadge: renderBadgeSvg,
        formatCount: formatCount,
      });
      await npmStore.flush();
      if (response) return safelyTrackUsage(kv, context, "npm", npmIdentifierFromPath(url.pathname), method, response, url.pathname);
    } catch (error) {
      console.error("NPM downloads endpoint failed", error);
      return json({ error: "NPM statistics storage unavailable" }, 503, method);
    }
  }
  if (url.pathname.startsWith("/vt/")) {
    const response = await handleVirusTotalRequest(request, {
      get: async function (key) {
        const hash = key.slice("virustotal:sha256:".length);
        const value = await kv.get("vt_" + hash, { type: "text" });
        return typeof value === "string" ? value : null;
      },
      put: async function (key, value) {
        const hash = key.slice("virustotal:sha256:".length);
        await kv.put("vt_" + hash, value);
      },
    }, {
      cacheTtlHours: env && env.VT_CACHE_TTL_HOURS,
      staleTtlHours: env && env.VT_STALE_TTL_HOURS,
    });
    if (response) return safelyTrackUsage(kv, context, "virustotal", url.pathname.match(/^\/vt\/([a-f\d]{64})\.(?:json|svg)$/i)?.[1]?.toLowerCase() || "", method, response, url.pathname);
  }
  if (url.pathname === "/leaderboard" || url.pathname === "/history") {
    try { return await requestApi(kv, url, method); } catch (error) { console.error("ESA request explorer query failed", error); return json({ error: "Stats query failed" }, 500, method); }
  }

  if (url.pathname === "/health") {
    try {
      await kv.get("total", { type: "text" });
      return json({ ok: true, storage: "ESA EdgeKV", status: "healthy" }, 200, method);
    } catch (error) {
      console.error("ESA EdgeKV health check failed", error);
      return json({ ok: false, storage: "ESA EdgeKV", status: "unavailable" }, 503, method);
    }
  }

  if (url.pathname === "/shields.json") {
    try {
      const platform = (url.searchParams.get("platform") || "").trim().toLowerCase();
      const repositoryParam = (url.searchParams.get("repository") || "").trim();
      let downloads;
      if (platform || repositoryParam) {
        const match = repositoryParam.match(/^\/?([^/]+)\/([^/]+)\/?$/);
        if (!ALLOWED_HOSTS.has(platform) || !match || [match[1], match[2]].some(function (part) { return part === "." || part === ".."; })) {
          return json({ error: "Invalid repository; provide platform and repository, e.g. platform=github.com&repository=/owner/repo" }, 400, method);
        }
        const repository = "/" + match[1] + "/" + match[2];
        const key = await hashKey("repo", platform + "\n" + repository);
        const value = await readCounter(kv, key);
        downloads = value ? value.downloads : 0;
      } else {
        const value = await readCounter(kv, "total");
        downloads = value ? value.downloads : 0;
      }
      const label = (url.searchParams.get("label") || "下载请求数").trim().slice(0, 80) || "下载请求数";
      const requestedColor = (url.searchParams.get("color") || "blue").trim();
      const color = /^(#[0-9a-fA-F]{3}|#[0-9a-fA-F]{6}|[a-zA-Z][a-zA-Z0-9-]{0,31})$/.test(requestedColor)
        ? requestedColor
        : "blue";
      return json({ schemaVersion: 1, label: label, message: formatCount(downloads), color: color }, 200, method);
    } catch (error) {
      console.error("ESA Shields JSON query failed", error);
      return json({ error: "Stats storage unavailable" }, 503, method);
    }
  }

  if (url.pathname === "/" || url.pathname === "/total") {
    let total = 0;
    let storageOk = true;
    try {
      const value = await readCounter(kv, "total");
      total = value ? value.downloads : 0;
    } catch (error) {
      storageOk = false;
      console.error("ESA EdgeKV total query failed", error);
    }
    if (url.pathname === "/total") {
      if (!storageOk) return json({ error: "Stats storage unavailable" }, 503, method);
      return badgeResponse(renderBadge("proxy requests", formatCount(total), "#1d4ed8"), method);
    }
    logRuntimeConfig("Alibaba Cloud ESA", env);
    return new Response(method === "HEAD" ? null : renderHomePage({ baseUrl: url.origin, platform: "Alibaba Cloud ESA + EdgeKV", storageOk, totalDownloads: total, requestExplorer: true, captcha: homepageCaptcha(env), visitorIpUrl: env?.VISITOR_IP_API_URL }), {
      status: storageOk ? 200 : 503,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
    });
  }

  const badgeMatch = url.pathname.match(/^\/(badge|stats)\/(github\.com|cnb\.cool|gitea\.com|gitlab\.com|gitee\.com|gitcode\.com)\/([^/]+)\/([^/]+?)(\.json)?\/?$/);
  if (badgeMatch) {
    const kind = badgeMatch[1];
    const platform = badgeMatch[2].toLowerCase();
    const owner = decodeURIComponent(badgeMatch[3]);
    const name = decodeURIComponent(badgeMatch[4]);
    const isJson = kind === "stats" && Boolean(badgeMatch[5]);
    const isBadge = kind === "badge" && !badgeMatch[5];
    if (!owner || !name || owner === "." || owner === ".." || name === "." || name === ".." || (!isJson && !isBadge)) {
      return json({ error: "Invalid stats path" }, 400, method);
    }
    const repository = "/" + owner + "/" + name;
    const key = await hashKey("repo", platform + "\n" + repository);
    let counter;
    try {
      counter = await readCounter(kv, key);
    } catch (error) {
      console.error("ESA EdgeKV repository query failed", error);
      return json({ error: "Stats storage unavailable" }, 503, method);
    }
    const snapshot = {
      platform: platform,
      repository: repository,
      downloads: counter ? counter.downloads : 0,
      source: "First-party download proxy (ESA EdgeKV)",
      firstRequestedAt: counter ? counter.firstRequestedAt : null,
      lastRequestedAt: counter ? counter.lastRequestedAt : null,
    };
    if (isJson) return json(snapshot, 200, method);
    return badgeResponse(renderBadge("proxy requests", formatCount(snapshot.downloads), platform === "cnb.cool" ? "#16a34a" : "#1d4ed8"), method);
  }

  const target = parseTarget(url);
  if (!target) {
    return json({ error: "Not found or invalid target URL", allowed_hosts: Array.from(ALLOWED_HOSTS) }, 404, method);
  }
  const repository = decodedRepository(target.pathname);
  if (!repository) return json({ error: "Invalid repository path" }, 400, method);

  if (method === "GET") {
    const platform = target.hostname.toLowerCase();
    try {
      const repoKey = await hashKey("repo", platform + "\n" + repository);
      const fileKey = await hashKey("file", platform + "\n" + target.pathname);
      await increment(kv, repoKey, platform, repository);
      await increment(kv, fileKey, platform, target.pathname);
      await increment(kv, "total", "all", "/");
      await recordRequest(kv, platform, repository, target.pathname);
    } catch (error) {
      console.error("ESA EdgeKV download stats write failed", error);
    }
  } else {
    try {
      await appendRequestEvent(kv, {
        time: new Date().toISOString(), platform: target.hostname.toLowerCase(), repository,
        file: target.pathname, path: "/https://" + target.hostname.toLowerCase() + target.pathname,
        service: "download", method: "HEAD", status: 302,
      });
    } catch (error) {
      console.error("ESA EdgeKV download HEAD history write failed", error);
    }
  }
  return Response.redirect(target.toString(), 302);
}

function renderBadge(label, value, color) {
  return renderBadgeSvg(label, value, color);
}

function renderBadgeSvg(label, value, color) {
  const safeLabel = escapeHtml(label);
  const safeValue = escapeHtml(value);
  const labelWidth = Math.max(70, safeLabel.length * 6.7 + 12);
  const valueWidth = Math.max(32, safeValue.length * 6.7 + 12);
  const valueX = labelWidth;
  const width = labelWidth + valueWidth;
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + width +
    '" height="20" role="img" aria-label="' + safeLabel + ': ' + safeValue + '">' +
    '<title>' + safeLabel + ': ' + safeValue + '</title>' +
    '<clipPath id="r"><rect width="' + width + '" height="20" rx="3"/></clipPath>' +
    '<g clip-path="url(#r)"><rect width="' + labelWidth + '" height="20" fill="#555"/>' +
    '<rect x="' + valueX + '" width="' + valueWidth + '" height="20" fill="' + color + '"/></g>' +
    '<g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,sans-serif" font-size="11">' +
    '<text x="' + (labelWidth / 2) + '" y="14">' + safeLabel + '</text>' +
    '<text x="' + (valueX + valueWidth / 2) + '" y="14">' + safeValue + '</text></g></svg>';
}

export default {
  fetch(request, context, env) {
    return handleRequest(request, env, context);
  },
};
