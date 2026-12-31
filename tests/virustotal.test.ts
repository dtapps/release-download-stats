import { describe, expect, it, vi, afterEach } from "vitest";
import { handleVirusTotalRequest, parseVirusTotalSvg, type VirusTotalStore } from "../src/virustotal.js";

const successSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="71" height="20" role="img" aria-label="0/0/63"><title>0/0/63</title><g><rect width="24" height="20" fill="#555"/><rect x="24" width="47" height="20" fill="#44cc11"/></g><text>0/0/63</text></svg>`;
const errorSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="63" height="20" role="img" aria-label="Error 404"><title>Error 404</title><rect width="63" height="20" fill="#e05d44"/><text>Error 404</text></svg>`;
const hash = "ae972176bb8c233d63f63815b9472bb45789b0342a415a9387becfe761948eef";

afterEach(() => vi.unstubAllGlobals());

describe("VirusTotal SVG parser", () => {
  it("extracts counts and the result color from a CSSNR SVG badge", () => {
    expect(parseVirusTotalSvg(successSvg)).toEqual({
      malicious: 0,
      suspicious: 0,
      undetected: 63,
      label: "0/0/63",
      color: "#44cc11",
    });
  });

  it("rejects CSSNR error badges instead of treating them as zero detections", () => {
    expect(() => parseVirusTotalSvg(errorSvg)).toThrow(/non-result badge/);
  });
});

describe("VirusTotal JSON endpoint", () => {
  it("fetches, parses, caches and returns Shields.io endpoint JSON", async () => {
    const values = new Map<string, string>();
    const store: VirusTotalStore = {
      get: async (key: string) => values.get(key) ?? null,
      put: async (key: string, value: string) => { values.set(key, value); },
    };
    const fetchMock = vi.fn(async () => new Response(successSvg, {
      status: 200,
      headers: { "content-type": "image/svg+xml" },
    }));
    vi.stubGlobal("fetch", fetchMock);

    const request = new Request("https://stats.example.com/vt/" + hash + ".json");
    const first = await handleVirusTotalRequest(request, store);
    if (!first) throw new Error("Expected VirusTotal route to match");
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
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const second = await handleVirusTotalRequest(request, store);
    if (!second) throw new Error("Expected VirusTotal route to match");
    expect(second.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not overwrite good cache with an upstream error and serves stale data", async () => {
    const values = new Map();
    const staleFetchedAt = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
    values.set("virustotal:sha256:" + hash, JSON.stringify({
      schemaVersion: 1,
      sha256: hash,
      source: "CSSNR / VirusTotal",
      malicious: 0,
      suspicious: 0,
      undetected: 63,
      label: "0/0/63",
      color: "#44cc11",
      fetchedAt: staleFetchedAt,
    }));
    const store: VirusTotalStore = {
      get: async (key: string) => values.get(key) ?? null,
      put: async (key: string, value: string) => { values.set(key, value); },
    };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(errorSvg, { status: 200 })));

    const response = await handleVirusTotalRequest(
      new Request("https://stats.example.com/vt/" + hash + ".json"),
      store,
    );
    if (!response) throw new Error("Expected VirusTotal route to match");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ message: "0/0/63", stale: true });
    expect(JSON.parse(values.get("virustotal:sha256:" + hash)).fetchedAt)
      .toBe(staleFetchedAt);
  });

  it("uses configurable fresh and additional stale windows in hours", async () => {
    const values = new Map<string, string>();
    const fetchedAt = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    values.set("virustotal:sha256:" + hash, JSON.stringify({
      schemaVersion: 1, sha256: hash, source: "CSSNR / VirusTotal",
      malicious: 0, suspicious: 0, undetected: 63, label: "0/0/63",
      color: "#44cc11", fetchedAt,
    }));
    const store: VirusTotalStore = {
      get: async (key: string) => values.get(key) ?? null,
      put: async (key: string, value: string) => { values.set(key, value); },
    };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(errorSvg, { status: 200 })));

    const response = await handleVirusTotalRequest(
      new Request("https://stats.example.com/vt/" + hash + ".json"),
      store,
      { cacheTtlHours: "1", staleTtlHours: "2" },
    );
    if (!response) throw new Error("Expected VirusTotal route to match");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ message: "0/0/63", stale: true });
  });

  it("rejects invalid hashes without requesting the upstream service", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await handleVirusTotalRequest(
      new Request("https://stats.example.com/vt/not-a-hash.json"),
      { get: async () => null, put: async () => {} },
    );
    expect(response).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});


describe("VirusTotal native SVG endpoint", () => {
  it("renders a first-party badge from the shared cached result", async () => {
    const values = new Map<string, string>();
    const store: VirusTotalStore = {
      get: async key => values.get(key) ?? null,
      put: async (key, value) => { values.set(key, value); },
    };
    const fetchMock = vi.fn(async () => new Response(successSvg, { status: 200, headers: { "content-type": "image/svg+xml" } }));
    vi.stubGlobal("fetch", fetchMock);
    const request = new Request("https://stats.example.com/vt/" + hash + ".svg");
    const first = await handleVirusTotalRequest(request, store);
    if (!first) throw new Error("Expected VirusTotal route to match");
    expect(first.status).toBe(200);
    expect(first.headers.get("content-type")).toContain("image/svg+xml");
    expect(await first.text()).toContain('aria-label="VirusTotal: 0/0/63"');
    const second = await handleVirusTotalRequest(request, store);
    expect(second?.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("supports HEAD without returning an SVG body", async () => {
    const values = new Map<string, string>();
    values.set("virustotal:sha256:" + hash, JSON.stringify({
      schemaVersion: 1, sha256: hash, source: "CSSNR / VirusTotal",
      malicious: 0, suspicious: 0, undetected: 63, label: "0/0/63",
      color: "#44cc11", fetchedAt: new Date().toISOString(),
    }));
    const response = await handleVirusTotalRequest(
      new Request("https://stats.example.com/vt/" + hash + ".svg", { method: "HEAD" }),
      { get: async key => values.get(key) ?? null, put: async () => {} },
    );
    expect(response?.status).toBe(200);
    expect(response?.headers.get("content-type")).toContain("image/svg+xml");
    expect(await response?.text()).toBe("");
  });
});
