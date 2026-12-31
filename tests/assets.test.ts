import { describe, expect, it } from "vitest";
import { handleAssetRequest } from "../src/assets";

describe("first-party SVG assets", () => {
  it.each([
    ["/assets/stats-logo.svg", "Stats logo"],
    ["/assets/npm.svg", "NPM logo"],
    ["/assets/virustotal.svg", "VirusTotal mark"],
    ["/assets/platform-github.svg", "GitHub mark"],
    ["/assets/platform-gitea.svg", "Gitea mark"],
    ["/assets/platform-gitlab.svg", "GitLab mark"],
    ["/assets/platform-gitee.svg", "Gitee mark"],
    ["/assets/platform-gitcode.svg", "GitCode mark"],
  ])("serves %s from the site without an upstream request", async (path, label) => {
    const response = handleAssetRequest(new Request("https://stats.example.com" + path));

    expect(response).not.toBeNull();
    expect(response?.status).toBe(200);
    expect(response?.headers.get("content-type")).toBe("image/svg+xml; charset=utf-8");
    expect(response?.headers.get("cache-control")).toContain("s-maxage=604800");
    const svg = await response?.text();
    expect(svg).toContain("<svg");
    expect(svg).not.toContain("google.com");
  });

  it("serves the official VirusTotal brand mark instead of a text placeholder", async () => {
    const response = handleAssetRequest(new Request("https://stats.example.com/assets/virustotal.svg"));
    const svg = await response?.text();

    expect(svg).toContain('viewBox="0 0 24 24"');
    expect(svg).toContain('fill="#394EFF"');
    expect(svg).toContain('aria-labelledby="virustotal-title"');
    expect(svg).not.toContain(">VT<");
  });


  it.each([
    ["/assets/platform-github.svg", "GitHub", "#181717"],
    ["/assets/platform-gitea.svg", "Gitea", "#609926"],
    ["/assets/platform-gitlab.svg", "GitLab", "#FC6D26"],
    ["/assets/platform-gitee.svg", "Gitee", "#C71D23"],
    ["/assets/platform-gitcode.svg", "GitCode", "#DA203E"],
  ])("serves the %s brand glyph instead of an initials placeholder", async (path, brand, color) => {
    const response = handleAssetRequest(new Request("https://stats.example.com" + path));
    const svg = await response?.text();

    expect(svg).toContain('<svg role="img" viewBox="0 0 24 24"');
    expect(svg).toContain("<title>" + brand + "</title>");
    expect(svg).toContain('fill="' + color + '"');
    expect(svg).not.toMatch(/<text\\b/);
  });

  it("supports HEAD without returning an SVG body", async () => {
    const response = handleAssetRequest(new Request("https://stats.example.com/assets/npm.svg", { method: "HEAD" }));

    expect(response?.status).toBe(200);
    expect(await response?.text()).toBe("");
  });

  it("does not handle unknown assets", () => {
    expect(handleAssetRequest(new Request("https://stats.example.com/assets/unknown.svg"))).toBeNull();
  });
});
