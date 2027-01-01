import { handleAssetRequest } from "../src/assets";
import { getStore } from "@edgeone/pages-blob";
import { formatCount, renderBadge } from "../src/badge";
import { renderHomePage } from "../src/homepage";
import { handleVirusTotalRequest } from "../src/virustotal.js";
import { handleNpmRequest } from "../src/npm-downloads.js";
import { handleServiceUsageRequest, trackServiceResponse, npmIdentifierFromPath, getRecentServiceRequests } from "../src/service-usage.js";

const blob = getStore("release-download-stats");
const usageStore = {
  async get(key: string) {
    const value = await blob.get(key, { type: "text", consistency: "strong" });
    return typeof value === "string" ? value : null;
  },
  async put(key: string, value: string) {
    await blob.set(key, value);
  },
};


function logRuntimeConfig(platform: string, env: Record<string, unknown> | undefined): void {
  const sensitiveName = /(secret|token|password|passwd|credential|private|api[_-]?key|access[_-]?key|auth|cookie|session|signing|salt)/i;
  const variables = Object.fromEntries(
    Object.entries(env ?? {}).map(([name, value]) => {
      if (sensitiveName.test(name)) {
        return [name, value === undefined || value === null || value === "" ? "[REDACTED; configured=false]" : "[REDACTED; configured=true]"];
      }
      if (value === null || value === undefined) return [name, value];
      if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return [name, value];
      return [name, `[binding: ${Array.isArray(value) ? "Array" : "Object"}]`];
    }),
  );
  console.log("[Runtime Environment]", { platform, variables });
}

function safelyTrackUsage(context: { waitUntil?: (promise: Promise<unknown>) => void }, service: "npm" | "virustotal", identifier: string, method: string, response: Response, requestPath: string): Response {
  const task = trackServiceResponse(usageStore, service, identifier, method, response, requestPath)
    .catch(error => console.error("Service usage tracking unavailable", error));
  if (context.waitUntil) context.waitUntil(task);
  else void task;
  return response;
}

const ALLOWED_HOSTS = new Set([
  "cnb.cool",
  "github.com",
  "gitea.com",
  "gitlab.com",
  "gitee.com",
  "gitcode.com",
]);


type RequestEvent = { time: string; platform: string; repository: string; file: string; path?: string; service?: string; method: string; status: number };
async function readJson<T>(key: string, fallback: T): Promise<T> { const v = await blob.get(key, { type: "text", consistency: "strong" }); if (typeof v !== "string") return fallback; try { return JSON.parse(v) as T; } catch { return fallback; } }
async function appendRequestEvent(event: RequestEvent): Promise<void> {
 const history = await readJson<RequestEvent[]>("requests:history", []);
 history.unshift(event);
 await blob.set("requests:history", JSON.stringify(history.slice(0, 500)));
}
async function recordRequest(platform: string, repository: string, file: string): Promise<void> {
 const event: RequestEvent = { time: new Date().toISOString(), platform, repository, file, path: "/https://" + platform + file, service: "download", method: "GET", status: 302 };
 await appendRequestEvent(event);
 const all = await readJson<Record<string, any>>("requests:leaderboard", {}); const key = platform + "\n" + repository; const old = all[key];
 all[key] = { platform, repository, request_count: (old?.request_count ?? 0) + 1, last_requested_at: event.time };
 await blob.set("requests:leaderboard", JSON.stringify(Object.fromEntries(Object.entries(all).sort((a,b) => b[1].request_count-a[1].request_count).slice(0,500))));
}
function cutoffFor(period: string): number | null | undefined { if (period==="all") return null; if(period==="today") return Date.now()-86400000; if(period==="7d") return Date.now()-604800000; if(period==="30d") return Date.now()-2592000000; return undefined; }
async function requestApi(url: URL): Promise<Response> {
  if (url.pathname === "/history") {
    const limit = Math.max(1, Math.min(100, Number.parseInt(url.searchParams.get("limit") ?? "50", 10) || 50));
    const platform = (url.searchParams.get("platform") ?? "").trim().toLowerCase();
    const repository = (url.searchParams.get("repository") ?? "").trim();
    const downloads = await readJson<RequestEvent[]>("requests:history", []);
    const services = await getRecentServiceRequests(usageStore);
    const all = [...downloads, ...services].sort((a, b) => b.time.localeCompare(a.time));
    const items = all
      .filter(item => (!platform || item.platform === platform) && (!repository || item.repository === repository))
      .map(item => ({
        ...item,
        service: item.service === "npm" ? "NPM" : item.service === "virustotal" ? "VT" : "下载",
        path: item.path || (item.service ? item.file : "/https://" + item.platform + item.file),
      }));
    return json({ limit, offset: 0, total: items.length, items: items.slice(0, limit) });
  }
  const period = (url.searchParams.get("period") ?? "all").toLowerCase();
  const cutoff = cutoffFor(period);
  if (cutoff === undefined) return json({ error: "Invalid period; use all, today, 7d, or 30d" }, 400);
  if (cutoff === null) {
    const all = await readJson<Record<string, any>>("requests:leaderboard", {});
    const items = Object.values(all).sort((a, b) => b.request_count - a.request_count || String(a.platform + a.repository).localeCompare(String(b.platform + b.repository)));
    return json({ period, limit: items.length, items });
  }
  const history = await readJson<RequestEvent[]>("requests:history", []);
  const map = new Map<string, any>();
  for (const item of history) {
    if (Date.parse(item.time) < cutoff || item.method !== "GET" || (item.service && item.service !== "download")) continue;
    const key = item.platform + "\n" + item.repository;
    const value = map.get(key) ?? { platform: item.platform, repository: item.repository, request_count: 0, last_requested_at: item.time };
    value.request_count++;
    if (item.time > value.last_requested_at) value.last_requested_at = item.time;
    map.set(key, value);
  }
  const items = [...map.values()].sort((a, b) => b.request_count - a.request_count || String(a.platform + a.repository).localeCompare(String(b.platform + b.repository)));
  return json({ period, limit: items.length, items });
}

type Counter = {
  platform: string;
  repository: string;
  downloads: number;
  firstRequestedAt: string;
  lastRequestedAt: string;
};

async function readCounter(key: string): Promise<Counter | null> {
  const value = await blob.get(key, { type: "text", consistency: "strong" });
  if (typeof value !== "string") return null;
  try {
    const parsed = JSON.parse(value) as Counter;
    return typeof parsed.downloads === "number" ? parsed : null;
  } catch {
    return null;
  }
}

async function increment(key: string, platform: string, repository: string): Promise<void> {
  const now = new Date().toISOString();
  const previous = await readCounter(key);
  const next: Counter = {
    platform,
    repository,
    downloads: (previous?.downloads ?? 0) + 1,
    firstRequestedAt: previous?.firstRequestedAt ?? now,
    lastRequestedAt: now,
  };
  await blob.set(key, JSON.stringify(next));
}

function parseTarget(url: URL): URL | null {
  if (!url.pathname.startsWith("/https://")) return null;
  let target: URL;
  try {
    target = new URL(url.pathname.slice(1) + url.search);
  } catch {
    return null;
  }
  if (target.protocol !== "https:" || !ALLOWED_HOSTS.has(target.hostname.toLowerCase())) return null;
  if (target.username || target.password || target.port || target.pathname === "/") return null;
  return target;
}

function repositoryPath(pathname: string): string | null {
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length < 2) return null;
  try {
    return "/" + segments.slice(0, 2).map(decodeURIComponent).join("/");
  } catch {
    return null;
  }
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function badge(svg: string, method: string): Response {
  return new Response(method === "HEAD" ? null : svg, {
    headers: {
      "content-type": "image/svg+xml; charset=utf-8",
      "cache-control": "public, max-age=60, s-maxage=60",
      "access-control-allow-origin": "*",
    },
  });
}

function parseBadgePath(pathname: string): { platform: string; repository: string; isJson: boolean } | null {
  const match = pathname.match(/^\/(badge|stats)\/(github\.com|cnb\.cool|gitea\.com|gitlab\.com|gitee\.com|gitcode\.com)\/([^/]+)\/([^/]+?)(\.json)?\/?$/);
  if (!match) return null;
  try {
    const owner = decodeURIComponent(match[3]);
    const name = decodeURIComponent(match[4]);
    if (!owner || !name || owner === "." || owner === ".." || name === "." || name === "..") return null;
    return {
      platform: match[2].toLowerCase(),
      repository: `/${owner}/${name}`,
      isJson: match[1] === "stats" || Boolean(match[5]),
    };
  } catch {
    return null;
  }
}

export async function onRequest(context: { request: Request; env?: Record<string, string | undefined>; waitUntil?: (promise: Promise<unknown>) => void }): Promise<Response> {
  const request = context.request;
  const url = new URL(request.url);
  const assetResponse = handleAssetRequest(request);
  if (assetResponse) return assetResponse;
  if (url.pathname === "/service-stats.json" || url.pathname === "/virustotal-display.json" || url.pathname === "/npm-packages.json") {
    const response = await handleServiceUsageRequest(request, usageStore);
    if (response) return response;
  }
  if (url.pathname.startsWith("/npm/")) {
    try {
      const response = await handleNpmRequest(request, {
        get: async (key: string) => {
          const value = await blob.get(key, { type: "text", consistency: "strong" });
          return typeof value === "string" ? value : null;
        },
        put: async (key: string, value: string) => { await blob.set(key, value); },
      }, { renderBadge, formatCount });
      if (response) return safelyTrackUsage(context, "npm", npmIdentifierFromPath(url.pathname), request.method, response, url.pathname);
    } catch (error) {
      console.error("NPM downloads endpoint failed", error);
      return json({ error: "NPM statistics storage unavailable" }, 503);
    }
  }
  if (url.pathname.startsWith("/vt/")) {
    const response = await handleVirusTotalRequest(request, {
      get: async (key: string) => {
        const value = await blob.get(key, { type: "text", consistency: "strong" });
        return typeof value === "string" ? value : null;
      },
      put: async (key: string, value: string) => { await blob.set(key, value); },
    }, {
      cacheTtlHours: context.env?.VT_CACHE_TTL_HOURS,
      staleTtlHours: context.env?.VT_STALE_TTL_HOURS,
    });
    if (response) return safelyTrackUsage(context, "virustotal", url.pathname.match(/^\/vt\/([a-f\d]{64})\.(?:json|svg)$/i)?.[1]?.toLowerCase() ?? "", request.method, response, url.pathname);
  }

  if (url.pathname === "/leaderboard" || url.pathname === "/history") {
    try { return await requestApi(url); } catch (error) { console.error("Request explorer query failed", error); return json({ error: "Stats query failed" }, 500); }
  }
  if (url.pathname === "/health") {
    try {
      await blob.get("stats:total", { type: "text", consistency: "strong" });
      return json({ ok: true, storage: "EdgeOne Blob", status: "healthy" });
    } catch (error) {
      console.error("Health check failed", error);
      return json({ ok: false, storage: "EdgeOne Blob", status: "unavailable" }, 503);
    }
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
  }

  if (url.pathname === "/shields.json") {
    try {
      const platform = (url.searchParams.get("platform") ?? "").trim().toLowerCase();
      const repositoryParam = (url.searchParams.get("repository") ?? "").trim();
      let downloads: number;
      if (platform || repositoryParam) {
        const match = repositoryParam.match(/^\/?([^/]+)\/([^/]+)\/?$/);
        if (!ALLOWED_HOSTS.has(platform) || !match || [match[1], match[2]].some(part => part === "." || part === "..")) {
          return json({ error: "Invalid repository; provide platform and repository, e.g. platform=github.com&repository=/owner/repo" }, 400);
        }
        const repository = `/${match[1]}/${match[2]}`;
        const value = await readCounter(`stats:repo:${platform}:${repository}`);
        downloads = value?.downloads ?? 0;
      } else {
        const total = await readCounter("stats:total");
        downloads = total?.downloads ?? 0;
      }
      const label = (url.searchParams.get("label") ?? "下载请求数").trim().slice(0, 80) || "下载请求数";
      const requestedColor = (url.searchParams.get("color") ?? "blue").trim();
      const color = /^(#[0-9a-fA-F]{3}|#[0-9a-fA-F]{6}|[a-zA-Z][a-zA-Z0-9-]{0,31})$/.test(requestedColor)
        ? requestedColor
        : "blue";
      return json({ schemaVersion: 1, label, message: formatCount(downloads), color });
    } catch (error) {
      console.error("Shields JSON query failed", error);
      return json({ error: "Stats query failed" }, 500);
    }
  }

  if (url.pathname === "/" || url.pathname === "/total") {
    if (url.pathname === "/") {
      logRuntimeConfig("EdgeOne Pages", context.env as Record<string, unknown> | undefined);
    }
    // The total is updated alongside each successful GET proxy request.
    let totalDownloads = 0;
    let storageOk = true;
    try {
      const total = await readCounter("stats:total");
      totalDownloads = total?.downloads ?? 0;
    } catch (error) {
      storageOk = false;
      console.error("Homepage stats query failed", error);
    }
    if (url.pathname === "/total") {
      if (!storageOk) return json({ error: "Stats storage unavailable" }, 503);
      return badge(renderBadge("proxy downloads", formatCount(totalDownloads), "blue"), request.method);
    }
    return new Response(renderHomePage({
      baseUrl: url.origin,
      platform: "EdgeOne Pages + Blob",
      storageOk,
      totalDownloads,
      requestExplorer: true,
      visitorIpUrl: context.env?.VISITOR_IP_API_URL,
    }), {
      status: storageOk ? 200 : 503,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
    });
  }

  const badgeTarget = parseBadgePath(url.pathname);
  if (badgeTarget) {
    const key = `stats:repo:${badgeTarget.platform}:${badgeTarget.repository}`;
    const value = await readCounter(key);
    const snapshot = {
      platform: badgeTarget.platform,
      repository: badgeTarget.repository,
      downloads: value?.downloads ?? 0,
      source: "First-party download proxy (EdgeOne Blob)",
      firstRequestedAt: value?.firstRequestedAt ?? null,
      lastRequestedAt: value?.lastRequestedAt ?? null,
    };
    if (badgeTarget.isJson) return json(snapshot);
    return badge(renderBadge("proxy downloads", formatCount(snapshot.downloads), badgeTarget.platform === "cnb.cool" ? "green" : "blue"), request.method);
  }

  const target = parseTarget(url);
  if (!target) return json({ error: "Not found or invalid target URL", allowed_hosts: [...ALLOWED_HOSTS] }, 404);
  const repository = repositoryPath(target.pathname);
  if (!repository) return json({ error: "Invalid repository path" }, 400);

  if (request.method === "GET") {
    try {
      await increment(`stats:repo:${target.hostname.toLowerCase()}:${repository}`, target.hostname.toLowerCase(), repository);
      await increment("stats:total", "all", "/");
      await increment(`stats:file:${target.hostname.toLowerCase()}:${target.pathname}`, target.hostname.toLowerCase(), target.pathname);
      await recordRequest(target.hostname.toLowerCase(), repository, target.pathname);
    } catch (error) {
      console.error("Download stats write failed", error);
    }
  } else {
    try {
      await appendRequestEvent({
        time: new Date().toISOString(), platform: target.hostname.toLowerCase(), repository,
        file: target.pathname, path: "/https://" + target.hostname.toLowerCase() + target.pathname,
        service: "download", method: "HEAD", status: 302,
      });
    } catch (error) {
      console.error("Download HEAD history write failed", error);
    }
  }
  return Response.redirect(target.toString(), 302);
}
