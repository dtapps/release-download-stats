import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleNpmRequest } from "../src/npm-downloads.js";

const cache = new Map();
const packageName = "@dtapps/kai-swiftbridge";
const latestDay = "2026-12-30";

function pointResponse(url) {
  const path = new URL(url).pathname;
  const period = path.split("/")[3];
  if (period === "last-day") {
    return { downloads: 11, start: latestDay, end: latestDay, package: packageName };
  }
  const [start, end] = period.split(":");
  return { downloads: 5, start, end, package: packageName };
}

afterEach(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  cache.clear();
  vi.restoreAllMocks();
  vi.stubGlobal("fetch", vi.fn(async input => {
    const url = String(input);
    if (url.startsWith("https://registry.npmjs.org/")) {
      return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify(pointResponse(url)), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }));
});

const store = {
  async get(key) { return cache.has(key) ? cache.get(key) : null; },
  async put(key, value) { cache.set(key, value); },
};

const renderer = {
  formatCount: value => String(value),
  renderBadge: (label, value, color) => "<svg>" + label + ":" + value + ":" + color + "</svg>",
};

describe("NPM download statistics", () => {
  it("renders a scoped package total badge and caches historical chunks", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-31T12:00:00.000Z"));
    const request = new Request("https://stats.example.com/npm/@dtapps/kai-swiftbridge");
    const first = await handleNpmRequest(request, store, renderer);
    expect(first.status).toBe(200);
    expect(await first.text()).toContain("npm total downloads:");
    expect(fetch).toHaveBeenCalledTimes(8);
    expect(fetch.mock.calls.every(([input]) => String(input).startsWith("https://api.npmjs.org/downloads/point/"))).toBe(true);

    const callsAfterFirst = fetch.mock.calls.length;
    const second = await handleNpmRequest(request, store, renderer);
    expect(second.status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(callsAfterFirst);
  });

  it("returns JSON for a requested 18-month range using a custom date range", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-31T12:00:00.000Z"));
    const response = await handleNpmRequest(
      new Request("https://stats.example.com/npm/@dtapps/kai-swiftbridge?range=18m&format=json"),
      store,
      renderer,
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({
      package: packageName,
      range: "18m",
      downloads: 5,
      source: "npm Downloads API",
    });
    expect(body.start).toBe("2025-06-30");
  });

  it("rejects unsupported ranges", async () => {
    const response = await handleNpmRequest(
      new Request("https://stats.example.com/npm/express?range=all"),
      store,
      renderer,
    );
    expect(response.status).toBe(400);
  });

  it("returns 404 for a package absent from the registry", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
    const response = await handleNpmRequest(
      new Request("https://stats.example.com/npm/not-a-real-package-xyz?range=7d"),
      store,
      renderer,
    );
    expect(response.status).toBe(404);
  });
});
