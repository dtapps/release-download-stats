import { describe, expect, it } from "vitest";
import { renderHomePage } from "../src/homepage";

const baseOptions = {
  baseUrl: "https://stats.example.com",
  storageOk: true,
  totalDownloads: 0,
};

describe("homepage navigation", () => {
  it("uses the bottom dock on mobile without a redundant hamburger button", () => {
    const html = renderHomePage({
      ...baseOptions,
      platform: "Cloudflare Workers + D1",
    });

    expect(html).toContain('<nav class="mobile-dock" aria-label="快捷导航">');
    expect(html).not.toContain('id="menu-toggle"');
    expect(html).not.toContain('class="menu-toggle"');
  });

  it("keeps the clicked item active until smooth navigation finishes", () => {
    const html = renderHomePage({
      ...baseOptions,
      platform: "Cloudflare Workers + D1",
    });

    expect(html).toContain('document.querySelectorAll("#main-nav a, .mobile-dock a")');
    expect(html).toContain('link.classList.toggle("active", active)');
    expect(html).toContain('link.setAttribute("aria-current", "page")');
    expect(html).toContain('navigationInProgress = true;');
    expect(html).toContain('setActiveNavigation(link.hash);');
    expect(html).toContain('if (navigationInProgress) {');
    expect(html).toContain('document.addEventListener("scrollend", finishNavigation)');
    expect(html).toContain('window.setTimeout(finishNavigation, 300)');
    expect(html).toContain('if (!navigationInProgress) updateActiveNavigation();');
  });

  it("does not let scroll and hash changes overwrite the active item during navigation", () => {
    const html = renderHomePage({
      ...baseOptions,
      platform: "Cloudflare Workers + D1",
    });
    const navigationScript = html.slice(html.indexOf("function initHomepageTools"), html.indexOf("const repositoryCount"));

    expect(navigationScript).toContain('function handleNavigationScroll()');
    expect(navigationScript).toContain('if (navigationInProgress) {');
    expect(navigationScript).toContain('if (!navigationInProgress) updateActiveNavigation();');
    expect(navigationScript).toContain('function finishNavigation()');
    expect(navigationScript).toContain('updateActiveNavigation();');
  });
});

describe("homepage branding and request history", () => {
  it("uses the first-party logo and keeps recent request history collapsed by default", () => {
    const html = renderHomePage({
      ...baseOptions,
      platform: "Cloudflare Workers + D1",
      requestExplorer: true,
    });

    expect(html).toContain('<link rel="icon" type="image/svg+xml" href="/assets/stats-logo.svg">');
    expect(html).toContain('<a class="brand" href="#top"><img class="brand-icon" src="/assets/stats-logo.svg"');
    expect(html).toContain('<details class="history-details" id="history-details">');
    expect(html).not.toContain('<details class="history-details" id="history-details" open');
    expect(html).toContain('if (history && history.open) tasks.push(loadHistory());');
    expect(html).toContain('history.addEventListener("toggle", function () { if (history.open) loadHistory(); });');
  });
});

describe("homepage visitor IP information", () => {
  it("does not render visitor information or configure a fetch when no endpoint is set", () => {
    const html = renderHomePage({
      ...baseOptions,
      platform: "Cloudflare Workers + D1",
    });

    expect(html).toContain("<title>Stats</title>");
    expect(html).toContain('<img class="brand-icon" src="/assets/stats-logo.svg"');
    expect(html).toContain('href="/assets/stats-logo.svg"');
    expect(html).not.toContain('id="visitor-info"');
    expect(html).toContain('const visitorIpEndpoint = "";');
  });

  it.each([
    ["Cloudflare Workers + D1", "https://cf-ip.dtapp.net/", "cf.asOrganization", "cf.country"],
    ["EdgeOne Pages + Blob", "https://eo-ip.dtapp.net/", "geo.cisp", "geo.countryName"],
    ["Alibaba Cloud ESA + EdgeKV", "https://esa-ip.dtapp.net/", "esa.ip_isp_en", "esa.ip_country_en"],
  ] as const)("renders the configured endpoint and parser for %s", (platform, endpoint, ispField, countryField) => {
    const html = renderHomePage({
      ...baseOptions,
      platform,
      visitorIpUrl: endpoint,
    });

    expect(html).toContain('id="visitor-info"');
    expect(html).toContain('const visitorIpEndpoint = "' + endpoint + '?debug=true";');
    expect(html).toContain(ispField);
    expect(html).toContain(countryField);
  });

  it("escapes a closing script sequence in the configured endpoint", () => {
    const html = renderHomePage({
      ...baseOptions,
      platform: "Cloudflare Workers + D1",
      visitorIpUrl: 'https://example.com/</script><script>alert(1)</script>',
    });

    expect(html).not.toContain('const visitorIpEndpoint = "https://example.com/</script>');
    expect(html).toContain('%3C/script%3E');
    expect(html).not.toContain('<script>alert(1)</script>');
  });

  it.each([
    ["Cloudflare Workers + D1", undefined],
    ["Cloudflare Workers + D1", "https://cf-ip.dtapp.net/"],
    ["EdgeOne Pages + Blob", "https://eo-ip.dtapp.net/"],
    ["Alibaba Cloud ESA + EdgeKV", "https://esa-ip.dtapp.net/"],
  ] as const)("renders syntactically valid inline JavaScript for %s", (platform, visitorIpUrl) => {
    const html = renderHomePage({
      ...baseOptions,
      platform,
      visitorIpUrl,
    });
    const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)]
      .map((match) => match[1])
      .filter((script) => script.trim().length > 0);

    expect(scripts.length).toBeGreaterThan(0);
    for (const script of scripts) {
      expect(() => new Function(script)).not.toThrow();
    }
  });

});