import { afterEach, describe, expect, it, vi } from "vitest";
import { handleFaviconRequest } from "../src/favicon.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("favicon endpoint", () => {
  it("returns a cached image response for a valid public hostname", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(new Uint8Array([1, 2, 3]), {
      status: 200,
      headers: { "content-type": "image/png" },
    }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await handleFaviconRequest(new Request("https://example.test/favicon/github.com?size=64"));

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("cache-control")).toContain("s-maxage=604800");
    expect(fetchMock).toHaveBeenCalledOnce();
    const upstream = new URL(fetchMock.mock.calls[0][0]);
    expect(upstream.hostname).toBe("www.google.com");
    expect(upstream.searchParams.get("domain")).toBe("github.com");
    expect(upstream.searchParams.get("sz")).toBe("64");
  });

  it("rejects invalid hostnames without making an upstream request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const response = await handleFaviconRequest(new Request("https://example.test/favicon/localhost"));

    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses the default size when the requested size is unsupported", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(new Uint8Array([1]), {
      status: 200,
      headers: { "content-type": "image/png" },
    }));
    vi.stubGlobal("fetch", fetchMock);

    await handleFaviconRequest(new Request("https://example.test/favicon/example.com?size=999"));

    const upstream = new URL(fetchMock.mock.calls[0][0]);
    expect(upstream.searchParams.get("sz")).toBe("128");
  });

  it("supports HEAD without returning an image body", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(new Uint8Array([1]), {
      status: 200,
      headers: { "content-type": "image/png" },
    }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await handleFaviconRequest(new Request("https://example.test/favicon/example.com", { method: "HEAD" }));

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("");
  });

  
  it.each([
    ["/favicon.svg", "#4388ff"],
    ["/assets/npm.svg", "#cb3837"],
  ])("serves the first-party static asset %s without an upstream request", async (path, expectedColor) => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const response = await handleFaviconRequest(new Request("https://example.test" + path));

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("image/svg+xml");
    expect(response.headers.get("cache-control")).toContain("s-maxage=604800");
    expect(await response.text()).toContain(expectedColor);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("supports HEAD for first-party static assets", async () => {
    const response = await handleFaviconRequest(new Request("https://example.test/assets/npm.svg", { method: "HEAD" }));

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("image/svg+xml");
    expect(await response.text()).toBe("");
  });

  it("does not handle unrelated routes", async () => {
    const response = await handleFaviconRequest(new Request("https://example.test/health"));
    expect(response).toBeNull();
  });
});
