import { describe, expect, it } from "vitest";
import { renderHomePage } from "../src/homepage";

const baseOptions = {
  baseUrl: "https://stats.example.com",
  storageOk: true,
  totalDownloads: 0,
};

describe("homepage visitor IP information", () => {
  it("does not render visitor information or configure a fetch when no endpoint is set", () => {
    const html = renderHomePage({
      ...baseOptions,
      platform: "Cloudflare Workers + D1",
    });

    expect(html).toContain("<title>Stats</title>");
    expect(html).toContain("⬡ Stats");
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
});
