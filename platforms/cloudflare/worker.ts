import { handleAssetRequest } from "../../src/assets";
import { formatCount, renderBadge } from "../../src/badge";
import { renderHomePage } from "../../src/homepage";
import { ensureStatsSchema, ensureVirusTotalSchema, ensureNpmSchema, ensureServiceUsageSchema } from "../../src/cloudflare-schema";
import downloadProxy from "./download-proxy/worker";
import { handleVirusTotalRequest } from "../../src/virustotal.js";
import { handleNpmRequest } from "../../src/npm-downloads.js";
import { handleServiceUsageRequest, trackServiceResponse, npmIdentifierFromPath } from "../../src/service-usage.js";

interface Env {
  DB: D1Database;
  STATS_TOKEN?: string;
  VT_CACHE_TTL_HOURS?: string;
  VT_STALE_TTL_HOURS?: string;
  VISITOR_IP_API_URL?: string;
}

const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data, null, 2), { status, headers: JSON_HEADERS });
}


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

function badge(svg: string, method: string): Response {
  return new Response(method === "HEAD" ? null : svg, {
    headers: {
      "content-type": "image/svg+xml; charset=utf-8",
      "cache-control": "public, max-age=60, s-maxage=60",
      "access-control-allow-origin": "*",
    },
  });
}

async function serviceUsageStore(db: D1Database) {
  await ensureServiceUsageSchema(db);
  return {
    async get(key: string) {
      const row = await db.prepare("SELECT value FROM service_usage_store WHERE usage_key = ?")
        .bind(key).first<{ value: string }>();
      return row?.value ?? null;
    },
    async put(key: string, value: string) {
      await db.prepare(
        "INSERT INTO service_usage_store (usage_key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(usage_key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
      ).bind(key, value, new Date().toISOString()).run();
    },
    async putIfAbsent(key: string, value: string) {
      const result = await db.prepare(
        "INSERT OR IGNORE INTO service_usage_store (usage_key, value, updated_at) VALUES (?, ?, ?)",
      ).bind(key, value, new Date().toISOString()).run();
      return Number(result.meta?.changes ?? 0) > 0;
    },
    async incrementItem(key: string, identifier: string) {
      const now = new Date().toISOString();
      await db.prepare(
        "INSERT OR IGNORE INTO service_usage_store (usage_key, value, updated_at) VALUES (?, '{}', ?)",
      ).bind(key, now).run();
      await db.prepare(
        "UPDATE service_usage_store SET value = json_set(value, '$.' || ?, COALESCE(json_extract(value, '$.' || ?), 0) + 1), updated_at = ? WHERE usage_key = ?",
      ).bind(identifier, identifier, now, key).run();
    },
    async increment(key: string, delta: Record<string, number>) {
      const now = new Date().toISOString();
      await db.prepare(
        "INSERT OR IGNORE INTO service_usage_store (usage_key, value, updated_at) VALUES (?, '{}', ?)",
      ).bind(key, now).run();
      await db.prepare(
        "UPDATE service_usage_store SET value = json_set(value, '$.requests', COALESCE(json_extract(value, '$.requests'), 0) + ?, '$.successful', COALESCE(json_extract(value, '$.successful'), 0) + ?, '$.failed', COALESCE(json_extract(value, '$.failed'), 0) + ?, '$.uniqueItems', COALESCE(json_extract(value, '$.uniqueItems'), 0) + ?, '$.malicious', COALESCE(json_extract(value, '$.malicious'), 0) + ?, '$.suspicious', COALESCE(json_extract(value, '$.suspicious'), 0) + ?, '$.undetected', COALESCE(json_extract(value, '$.undetected'), 0) + ?), updated_at = ? WHERE usage_key = ?",
      ).bind(
        delta.requests ?? 0, delta.successful ?? 0, delta.failed ?? 0,
        delta.uniqueItems ?? 0, delta.malicious ?? 0, delta.suspicious ?? 0,
        delta.undetected ?? 0, now, key,
      ).run();
    },
  };
}

function safelyTrackUsage(db: D1Database, ctx: ExecutionContext, service: "npm" | "virustotal", identifier: string, method: string, response: Response, requestPath: string): Response {
  const task = (async () => {
    try {
      await trackServiceResponse(await serviceUsageStore(db), service, identifier, method, response, requestPath);
    } catch (error) {
      console.error("Service usage tracking unavailable", error);
    }
    if (["GET", "HEAD"].includes(method)) {
      try {
        await ensureStatsSchema(db);
        await db.prepare(`
          INSERT INTO request_history
            (requested_at, platform, repository, resource_path, method, status_code)
          VALUES (?, ?, ?, ?, ?, ?)
        `).bind(new Date().toISOString(), service, identifier, requestPath, method, response.status).run();
      } catch (error) {
        console.error("Service request history write failed", error);
      }
    }
  })();
  ctx.waitUntil(task);
  return response;
}

function parseRepositoryBadge(pathname: string): { platform: string; repository: string; json: boolean } | null {
  const match = pathname.match(/^\/(?:badge|stats)\/(github\.com|cnb\.cool|gitea\.com|gitlab\.com|gitee\.com|gitcode\.com)\/([^/]+)\/([^/]+?)(\.json)?\/?$/);
  if (!match) return null;
  const platform = match[1].toLowerCase();
  let owner: string;
  let name: string;
  try {
    owner = decodeURIComponent(match[2]);
    name = decodeURIComponent(match[3]);
  } catch {
    return null;
  }
  if (!owner || !name || owner === "." || owner === ".." || name === "." || name === "..") return null;
  return { platform, repository: `/${owner}/${name}`, json: pathname.startsWith("/stats/") || Boolean(match[4]) };
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const assetResponse = handleAssetRequest(request);
    if (assetResponse) return assetResponse;
    if (url.pathname === "/service-stats.json" || url.pathname === "/virustotal-display.json" || url.pathname === "/npm-packages.json") {
      try {
        const response = await handleServiceUsageRequest(request, await serviceUsageStore(env.DB));
        if (response) return response;
      } catch (error) {
        console.error("Service usage statistics endpoint failed", error);
        return json({ error: "Service usage statistics unavailable" }, 503);
      }
    }
    if (url.pathname.startsWith("/npm/")) {
      try {
        await ensureNpmSchema(env.DB);
        const response = await handleNpmRequest(request, {
          async get(key: string) {
            const row = await env.DB.prepare("SELECT payload FROM npm_download_cache WHERE cache_key = ?")
              .bind(key).first<{ payload: string }>();
            return row?.payload ?? null;
          },
          async put(key: string, value: string) {
            await env.DB.prepare(
              "INSERT INTO npm_download_cache (cache_key, payload, updated_at) VALUES (?, ?, ?) ON CONFLICT(cache_key) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at",
            ).bind(key, value, new Date().toISOString()).run();
          },
        }, { renderBadge, formatCount });
        if (response) return safelyTrackUsage(env.DB, ctx, "npm", npmIdentifierFromPath(url.pathname), request.method, response, url.pathname);
      } catch (error) {
        console.error("NPM downloads endpoint failed", error);
        return json({ error: "NPM statistics storage unavailable" }, 503);
      }
    }
    if (url.pathname.startsWith("/vt/")) {
      try {
        await ensureVirusTotalSchema(env.DB);
        const response = await handleVirusTotalRequest(request, {
          async get(key: string) {
            const row = await env.DB.prepare("SELECT payload FROM virustotal_cache WHERE sha256 = ?")
              .bind(key.slice("virustotal:sha256:".length)).first<{ payload: string }>();
            return row?.payload ?? null;
          },
          async put(key: string, value: string) {
            const sha256 = key.slice("virustotal:sha256:".length);
            const parsed = JSON.parse(value) as { fetchedAt: string };
            await env.DB.prepare(
              "INSERT INTO virustotal_cache (sha256, payload, fetched_at) VALUES (?, ?, ?) ON CONFLICT(sha256) DO UPDATE SET payload = excluded.payload, fetched_at = excluded.fetched_at",
            ).bind(sha256, value, parsed.fetchedAt).run();
          },
        }, {
          cacheTtlHours: env.VT_CACHE_TTL_HOURS,
          staleTtlHours: env.VT_STALE_TTL_HOURS,
        });
        if (response) return safelyTrackUsage(env.DB, ctx, "virustotal", url.pathname.match(/^\/vt\/([a-f\d]{64})\.(?:json|svg)$/i)?.[1]?.toLowerCase() ?? "", request.method, response, url.pathname);
      } catch (error) {
        console.error("VirusTotal endpoint failed", error);
        return json({ error: "VirusTotal storage unavailable" }, 503);
      }
    }
    const isProxyRequest = url.pathname.startsWith("/https://");
    const isStatsRequest = url.pathname.startsWith("/_stats/") || url.pathname === "/leaderboard" || url.pathname === "/history";

    if (isProxyRequest || isStatsRequest) {
      return downloadProxy.fetch(request, env);
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
    }

    if (url.pathname === "/health") {
      try {
        await ensureStatsSchema(env.DB);
        await env.DB.prepare("SELECT 1 AS ok").first();
        return json({ ok: true, storage: "D1", status: "healthy" });
      } catch (error) {
        console.error("Health check failed", error);
        return json({ ok: false, storage: "D1", status: "unavailable" }, 503);
      }
    }

    if (url.pathname === "/") {
      logRuntimeConfig("Cloudflare Workers", env as unknown as Record<string, unknown>);
      try {
        await ensureStatsSchema(env.DB);
        const result = await env.DB.prepare(
          "SELECT COALESCE(SUM(request_count), 0) AS total_downloads FROM repository_stats",
        ).first<{ total_downloads: number }>();
        return new Response(renderHomePage({
          baseUrl: url.origin,
          platform: "Cloudflare Workers + D1",
          storageOk: true,
          totalDownloads: Number(result?.total_downloads ?? 0),
          requestExplorer: true,
          visitorIpUrl: env.VISITOR_IP_API_URL,
        }), {
          headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
        });
      } catch (error) {
        console.error("Homepage stats query failed", error);
        return new Response(renderHomePage({
          baseUrl: url.origin,
          platform: "Cloudflare Workers + D1",
          storageOk: false,
          totalDownloads: 0,
          visitorIpUrl: env.VISITOR_IP_API_URL,
        }), {
          status: 503,
          headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
        });
      }
    }

    if (url.pathname === "/shields.json") {
      try {
        await ensureStatsSchema(env.DB);
        const platformParam = (url.searchParams.get("platform") ?? "").trim().toLowerCase();
        const repositoryParam = (url.searchParams.get("repository") ?? "").trim();
        let downloads: number;
        if (platformParam || repositoryParam) {
          const allowedPlatforms = new Set(["github.com", "cnb.cool", "gitea.com", "gitlab.com", "gitee.com", "gitcode.com"]);
          const match = repositoryParam.match(/^\/?([^/]+)\/([^/]+)\/?$/);
          if (!allowedPlatforms.has(platformParam) || !match || [match[1], match[2]].some(part => part === "." || part === "..")) {
            return json({ error: "Invalid repository; provide platform and repository, e.g. platform=github.com&repository=/owner/repo" }, 400);
          }
          const result = await env.DB.prepare(
            "SELECT request_count FROM repository_stats WHERE platform = ? AND repository = ?",
          ).bind(platformParam, `/${match[1]}/${match[2]}`).first<{ request_count: number }>();
          downloads = Number(result?.request_count ?? 0);
        } else {
          const result = await env.DB.prepare(
            "SELECT COALESCE(SUM(request_count), 0) AS total_downloads FROM repository_stats",
          ).first<{ total_downloads: number }>();
          downloads = Number(result?.total_downloads ?? 0);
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

    if (url.pathname === "/total") {
      try {
        await ensureStatsSchema(env.DB);
        const result = await env.DB.prepare(
          "SELECT COALESCE(SUM(request_count), 0) AS total_downloads FROM repository_stats",
        ).first<{ total_downloads: number }>();
        const total = Number(result?.total_downloads ?? 0);
        return badge(renderBadge("total downloads", formatCount(total), "blue"), request.method);
      } catch (error) {
        console.error("Total badge query failed", error);
        return json({ error: "Stats query failed" }, 500);
      }
    }

    const target = parseRepositoryBadge(url.pathname);
    if (target) {
      try {
        await ensureStatsSchema(env.DB);
        const result = await env.DB.prepare(
          "SELECT request_count, first_requested_at, last_requested_at FROM repository_stats WHERE platform = ? AND repository = ?",
        ).bind(target.platform, target.repository).first<{
          request_count: number;
          first_requested_at: string;
          last_requested_at: string;
        }>();
        const downloads = Number(result?.request_count ?? 0);
        const snapshot = {
          platform: target.platform,
          repository: target.repository,
          downloads,
          source: "First-party download proxy (D1)",
          firstRequestedAt: result?.first_requested_at ?? null,
          lastRequestedAt: result?.last_requested_at ?? null,
        };
        if (target.json) return json(snapshot);
        const color = target.platform === "cnb.cool" ? "green" : "blue";
        return badge(renderBadge("proxy downloads", formatCount(downloads), color), request.method);
      } catch (error) {
        console.error("Repository badge query failed", error);
        return json({ error: "Stats query failed" }, 500);
      }
    }

    return new Response(
      "Not found. Use /badge/<platform>/<owner>/<repo>, /stats/<platform>/<owner>/<repo>.json, /leaderboard, /history, /total, /health, or /_stats/*.",
      { status: 404 },
    );
  },
};
