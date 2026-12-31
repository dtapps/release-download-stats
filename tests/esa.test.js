import { beforeEach, describe, expect, it, vi } from "vitest";
import handler from "../esa/handler.js";

const values = new Map();
let kvCalls = 0;
let kvCallLimit = Infinity;

class MockEdgeKV {
  constructor(options) {
    expect(options).toEqual({ namespace: "release-download-stats" });
  }

  async get(key) {
    kvCalls += 1;
    if (kvCalls > kvCallLimit) throw new Error("The \"kv\" fetch call limit is exceeded");
    return values.has(key) ? values.get(key) : undefined;
  }

  async put(key, value) {
    kvCalls += 1;
    if (kvCalls > kvCallLimit) throw new Error("The \"kv\" fetch call limit is exceeded");
    values.set(key, value);
  }
}

beforeEach(() => {
  values.clear();
  kvCalls = 0;
  kvCallLimit = Infinity;
  vi.stubGlobal("EdgeKV", MockEdgeKV);
});

describe("ESA download proxy", () => {
  it("serves the homepage and health endpoint", async () => {
    const home = await handler.fetch(new Request("https://stats.example.com/"));
    expect(home.status).toBe(200);
    expect(home.headers.get("content-type")).toContain("text/html");
    expect(await home.text()).toContain("下载数据与文件安全");

    const health = await handler.fetch(new Request("https://stats.example.com/health"));
    expect(health.status).toBe(200);
    expect(await health.json()).toMatchObject({ ok: true, storage: "ESA EdgeKV" });
  });

  it("accepts CAPTCHA verification POST on the homepage URI", async () => {
    const response = await handler.fetch(new Request(
      "https://stats.example.com/?captcha_verify_param=test-token",
      { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
    ));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });

  it("counts GET requests by host and path while ignoring query strings", async () => {
    const first = await handler.fetch(new Request(
      "https://stats.example.com/https://github.com/owner/repo/releases/download/v1/file.zip?token=one",
    ));
    expect(first.status).toBe(302);
    expect(first.headers.get("location")).toBe(
      "https://github.com/owner/repo/releases/download/v1/file.zip?token=one",
    );

    const second = await handler.fetch(new Request(
      "https://stats.example.com/https://github.com/owner/repo/releases/download/v1/file.zip?token=two",
    ));
    expect(second.status).toBe(302);

    const stats = await handler.fetch(new Request(
      "https://stats.example.com/stats/github.com/owner/repo.json",
    ));
    expect(await stats.json()).toMatchObject({
      platform: "github.com",
      repository: "/owner/repo",
      downloads: 2,
      source: "First-party download proxy (ESA EdgeKV)",
    });

    const total = await handler.fetch(new Request("https://stats.example.com/total"));
    expect(total.headers.get("content-type")).toContain("image/svg+xml");
    expect(values.get("total")).toContain('"downloads":2');

    const head = await handler.fetch(new Request(
      "https://stats.example.com/https://github.com/owner/repo/releases/download/v1/file.zip",
      { method: "HEAD" },
    ));
    expect(head.status).toBe(302);
    expect(values.get("total")).toContain('"downloads":2');
  });

  it("keeps HEAD requests in history without counting them in the download leaderboard", async () => {
    await handler.fetch(new Request("https://stats.example.com/https://github.com/owner/repo/file.zip"));
    await handler.fetch(new Request("https://stats.example.com/https://github.com/owner/repo/file.zip", { method: "HEAD" }));
    const response = await handler.fetch(new Request("https://stats.example.com/leaderboard?period=today"));
    const data = await response.json();
    expect(data.items).toMatchObject([{ platform: "github.com", repository: "/owner/repo", request_count: 1 }]);
  });

  it("formats ESA download counts with the same compact units as other platforms", async () => {
    values.set("total", JSON.stringify({ downloads: 2731 }));

    const shields = await handler.fetch(new Request("https://stats.example.com/shields.json"));
    expect(shields.status).toBe(200);
    expect(await shields.json()).toMatchObject({ message: "2.7K" });

    const badge = await handler.fetch(new Request("https://stats.example.com/total"));
    expect(badge.status).toBe(200);
    expect(await badge.text()).toContain("2.7K");
  });

  it("serves a Shields.io Dynamic JSON Badge with customizable label and color", async () => {
    const response = await handler.fetch(new Request(
      "https://stats.example.com/shields.json?label=%E4%B8%8B%E8%BD%BD%E8%AF%B7%E6%B1%82%E6%95%B0&color=%23409EFF",
    ));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(await response.json()).toEqual({
      schemaVersion: 1,
      label: "下载请求数",
      message: "0",
      color: "#409EFF",
    });
  });

  it("serves cached VirusTotal scan JSON through the ESA EdgeKV adapter", async () => {
    const hash = "ae972176bb8c233d63f63815b9472bb45789b0342a415a9387becfe761948eef";
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="0/0/63"><title>0/0/63</title><rect fill="#555"/><rect fill="#44cc11"/></svg>';
    const fetchMock = vi.fn(async () => new Response(svg, {
      status: 200,
      headers: { "content-type": "image/svg+xml" },
    }));
    vi.stubGlobal("fetch", fetchMock);

    const backgroundTasks = [];
    const context = { waitUntil(task) { backgroundTasks.push(task); } };
    const first = await handler.fetch(new Request("https://stats.example.com/vt/" + hash + ".json"), context);
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({
      schemaVersion: 1,
      label: "VirusTotal",
      message: "0/0/63",
      color: "#44cc11",
      malicious: 0,
      suspicious: 0,
      undetected: 63,
      sha256: hash,
      stale: false,
    });
    expect(values.has("vt_" + hash)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const second = await handler.fetch(new Request("https://stats.example.com/vt/" + hash + ".json"), context);
    expect(second.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await Promise.all(backgroundTasks);
  });

  it("records VirusTotal queries and exposes aggregate service statistics", async () => {
    const hash = "bf".repeat(32);
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="1/2/60"><title>1/2/60</title><rect fill="#555"/><rect fill="#44cc11"/></svg>';
    vi.stubGlobal("fetch", vi.fn(async () => new Response(svg, {
      status: 200,
      headers: { "content-type": "image/svg+xml" },
    })));

    const url = "https://stats.example.com/vt/" + hash + ".json";
    const backgroundTasks = [];
    const context = { waitUntil(task) { backgroundTasks.push(task); } };

    // Complete the first request's tracking before issuing the cache-hit request.
    // This validates that repeated reads do not add the same scan result twice.
    expect((await handler.fetch(new Request(url), context)).status).toBe(200);
    await Promise.all(backgroundTasks.splice(0));

    expect((await handler.fetch(new Request(url), context)).status).toBe(200);
    await Promise.all(backgroundTasks.splice(0));

    const statsResponse = await handler.fetch(new Request("https://stats.example.com/service-stats.json"));
    expect(statsResponse.status).toBe(200);
    const stats = await statsResponse.json();
    expect(stats.virustotal).toMatchObject({
      requests: 2,
      successful: 2,
      uniqueItems: 1,
      malicious: 1,
      suspicious: 2,
      undetected: 60,
    });
    expect(stats.npm.requests).toBe(0);
    expect(stats.virustotal.items).toEqual([{ sha256: hash, displays: 2 }]);

    const displayResponse = await handler.fetch(new Request("https://stats.example.com/virustotal-display.json"));
    expect(displayResponse.status).toBe(200);
    expect(await displayResponse.json()).toEqual({
      schemaVersion: 1,
      items: [{ sha256: hash, displays: 2 }],
    });

    const historyResponse = await handler.fetch(new Request("https://stats.example.com/history?limit=50"));
    const history = await historyResponse.json();
    expect(history.items[0]).toMatchObject({
      service: "VT",
      path: "/vt/" + hash + ".json",
    });
    expect(history.items.some(item => item.service === "VT" && item.path === "/vt/" + hash + ".json")).toBe(true);
  });

  it("keeps a cold NPM total request within ESA's eight KV-call limit", async () => {
    kvCallLimit = 8;
    vi.stubGlobal("fetch", vi.fn(async input => {
      const url = new URL(String(input));
      if (url.hostname === "registry.npmjs.org") {
        return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
      }
      const period = url.pathname.split("/")[3];
      const start = period === "last-day" ? "2026-12-30" : period.split(":")[0];
      const end = period === "last-day" ? "2026-12-30" : period.split(":")[1];
      return new Response(JSON.stringify({ downloads: 10, start, end, package: "@dtapp/ci-templates" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }));

    const backgroundTasks = [];
    const context = { waitUntil(task) { backgroundTasks.push(task); } };
    const response = await handler.fetch(
      new Request("https://stats.example.com/npm/@dtapp/ci-templates"),
      context,
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("<svg ");
    await Promise.all(backgroundTasks);
    expect(kvCalls).toBeLessThanOrEqual(8);
    kvCallLimit = Infinity;
    const historyResponse = await handler.fetch(new Request("https://stats.example.com/history?limit=50"));
    const history = await historyResponse.json();
    expect(history.items[0]).toMatchObject({
      service: "NPM",
      path: "/npm/@dtapp/ci-templates",
    });
  });

  it("rejects unsupported source hosts", async () => {
    const response = await handler.fetch(new Request(
      "https://stats.example.com/https://example.com/owner/repo/file.zip",
    ));
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: "Not found or invalid target URL" });
  });
});
