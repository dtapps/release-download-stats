import { describe, expect, it } from "vitest";
import {
  getServiceUsageStats,
  handleServiceUsageRequest,
  trackServiceResponse,
  npmIdentifierFromPath,
} from "../src/service-usage.js";

function createStore() {
  const values = new Map();
  return {
    values,
    async get(key) { return values.has(key) ? values.get(key) : null; },
    async put(key, value) { values.set(key, value); },
  };
}

describe("NPM and VirusTotal usage statistics", () => {
  it("normalizes URL-encoded scoped NPM package names", () => {
    expect(npmIdentifierFromPath("/npm/%40dtapp/ci-templates")).toBe("@dtapp/ci-templates");
    expect(npmIdentifierFromPath("/npm/%40dtapp/dsh-git-guard.json")).toBe("@dtapp/dsh-git-guard");
  });

  it("counts NPM requests and distinct package identifiers separately", async () => {
    const store = createStore();
    const response = new Response(JSON.stringify({ downloads: 42 }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });

    await trackServiceResponse(store, "npm", "@dtapp/ci-templates", "GET", response.clone());
    await trackServiceResponse(store, "npm", "@dtapp/ci-templates", "GET", response.clone());
    await trackServiceResponse(store, "npm", "another-package", "GET", new Response("failed", { status: 502 }));

    const stats = await getServiceUsageStats(store);
    expect(stats.npm).toMatchObject({
      requests: 3,
      successful: 2,
      failed: 1,
      uniqueItems: 1,
    });
    expect(stats.npm.packages[0]).toMatchObject({
      package: "@dtapp/ci-templates",
      requests: 2,
      successful: 2,
      failed: 0,
    });
  });

  it("counts VT cache hits as queries and aggregates the latest result per SHA256", async () => {
    const store = createStore();
    const hash = "a".repeat(64);
    const first = new Response(JSON.stringify({ malicious: 2, suspicious: 1, undetected: 60 }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
    const refreshed = new Response(JSON.stringify({ malicious: 3, suspicious: 0, undetected: 61 }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });

    await trackServiceResponse(store, "virustotal", hash, "GET", first);
    await trackServiceResponse(store, "virustotal", hash, "GET", first.clone());
    await trackServiceResponse(store, "virustotal", hash, "GET", refreshed);

    const stats = await getServiceUsageStats(store);
    expect(stats.virustotal).toMatchObject({
      requests: 3,
      successful: 3,
      failed: 0,
      uniqueItems: 1,
      malicious: 3,
      suspicious: 0,
      undetected: 61,
    });
  });

  it("serves a read-only JSON endpoint and supports HEAD", async () => {
    const store = createStore();
    const get = await handleServiceUsageRequest(
      new Request("https://stats.example.com/service-stats.json"),
      store,
    );
    expect(get.status).toBe(200);
    expect((await get.json()).schemaVersion).toBe(1);

    const head = await handleServiceUsageRequest(
      new Request("https://stats.example.com/service-stats.json", { method: "HEAD" }),
      store,
    );
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
  });
});
