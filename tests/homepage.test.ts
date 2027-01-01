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
    const desktopNav = html.match(/<nav class="nav" id="main-nav"[^>]*>([\s\S]*?)<\/nav>/)?.[1] ?? "";
    const mobileNav = html.match(/<nav class="mobile-dock"[^>]*>([\s\S]*?)<\/nav>/)?.[1] ?? "";
    const getNavigationHrefs = (markup: string) => Array.from(markup.matchAll(/href="([^"]+)"/g), (match) => match[1]);
    expect(getNavigationHrefs(desktopNav)).toEqual(getNavigationHrefs(mobileNav));
    expect(desktopNav).toContain('href="#badge-generator"');
    expect(desktopNav).toContain('href="#badge-generator-npm"');
    expect(desktopNav).toContain('href="#badge-generator-virustotal"');
    expect(html).toContain('<strong>下载徽章</strong>');
    expect(html).toContain('<strong>NPM 徽章</strong>');
    expect(html).toContain('<strong>VT 徽章</strong>');
    expect(html).not.toContain('href="#badge-generator">徽章生成</a>');
    expect(html).not.toContain('href="#badge-generator">徽章</a>');
    expect(html).not.toContain('id="menu-toggle"');
    expect(html).not.toContain('class="menu-toggle"');
  });

  it("updates the active navigation item when a section is clicked or scrolled into view", () => {
    const html = renderHomePage({
      ...baseOptions,
      platform: "Cloudflare Workers + D1",
    });

    expect(html).toContain('document.querySelectorAll("#main-nav a, .mobile-dock a")');
    expect(html).toContain('link.classList.toggle("active", active)');
    expect(html).toContain('link.setAttribute("aria-current", "page")');
    expect(html).toContain("let pendingNavigationHref = null;");
    expect(html).toContain("if (pendingNavigationHref) return;");
    expect(html).toContain("pendingNavigationHref = link.hash;");
    expect(html).toContain('window.addEventListener("scrollend", finishNavigation)');
    expect(html).toContain("scrollEndTimer = window.setTimeout(finishNavigation, 250);");
    const finishHandler = html.slice(html.indexOf("function finishNavigation()"), html.indexOf("if (navigationLinks.length"));
    expect(finishHandler).toContain("pendingNavigationHref = null;");
    expect(finishHandler).not.toContain("updateActiveNavigation();");
    expect(html).toContain('window.addEventListener("hashchange", updateActiveNavigation)');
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
    expect(html).toContain("<th>日期时间</th><th>服务</th><th>地址</th>");
    expect(html).toContain('id="recent-requests"');
    expect(html).toContain('if (history && history.open) tasks.push(loadHistory());');
    expect(html).toContain('history.addEventListener("toggle", function () { if (history.open) loadHistory(); });');
  });
});

describe("homepage NPM package list", () => {
  it("renders a time-range selector and links to the dynamic package JSON endpoint", () => {
    const html = renderHomePage({
      ...baseOptions,
      platform: "Cloudflare Workers + D1",
    });

    expect(html).toContain('id="npm-package-count"');
    expect(html).toContain('id="npm-period"');
    expect(html).toContain('<option value="total">累计</option>');
    expect(html).toContain('<option value="1d">近 1 天</option>');
    expect(html).toContain('<option value="7d">近 7 天</option>');
    expect(html).toContain('<option value="30d">近 30 天</option>');
    expect(html).toContain('<option value="1y">近 1 年</option>');
    expect(html).toContain('<option value="18m">近 18 个月</option>');
    expect(html).toContain('href="https://stats.example.com/npm-packages.json"');
    expect(html).toContain('fetch("/npm-packages.json"');
    expect(html).toContain('typeof item === "string" ? item : String(item?.package || "")');
    expect(html).toContain('.slice(0, 15)');
    expect(html).toContain('fetch("/leaderboard?period=" + encodeURIComponent(period)');
    expect(html).toContain("页面展示下载量前 15 名");
    expect(html).toContain('fetch("/npm/" + path + "?format=json&range="');
    expect(html).not.toContain('Promise.all(["@dtapp/ci-templates", "@dtapp/dsh-git-guard"]');
  });
});

describe("VirusTotal display list", () => {
  it("renders a VT display list with official VirusTotal links and keeps the NPM download list intact", () => {
    const html = renderHomePage({
      ...baseOptions,
      platform: "Cloudflare Workers + D1",
      requestExplorer: true,
    });

    expect(html).toContain("NPM 包下载量");
    expect(html).toContain('id="npm-package-list"');
    expect(html).toContain('<h2 id="virustotal">VirusTotal 文件展示量</h2>');
    expect(html).not.toContain("通过 CSSNR 的 VirusTotal SVG 徽章服务");
    expect(html).not.toContain("JSON 接口：</p>");
    expect(html).not.toContain("1. 接入下载中转");
    expect(html).not.toContain("2. 在 README 中显示徽章");
    expect(html).not.toContain("3. 本服务原生徽章预览");
    expect(html).not.toContain("4. 使用 Shields.io 徽章");
    expect(html).not.toContain("4. 查看单仓库数据");
    expect(html).toContain('fetch("/virustotal-display.json", {cache:"no-store"})');
    expect(html).toContain('toLocaleString("zh-CN"');
    expect(html).toContain('id="virustotal-display-list"');
    expect(html).toContain("https://www.virustotal.com/gui/file/");
    expect(html).toContain("NPM 和 VirusTotal 请求");
    expect(html).toContain('id="download-leaderboard"');
    expect(html).toContain("排行榜只统计下载中转");
  });
});

describe("homepage statistics row presentation", () => {
  it("renders VirusTotal and download leaderboard rows with local logos and the NPM row layout", () => {
    const html = renderHomePage({
      ...baseOptions,
      platform: "Cloudflare Workers + D1",
      requestExplorer: true,
    });

    expect(html).toContain('id="leaderboard-list"');
    expect(html).toContain('/assets/virustotal.svg');
    expect(html).toContain("'/assets/platform-' + platformNames[platform].toLowerCase() + '.svg'");
    expect(html).toContain("hash.slice(0, 12)");
    expect(html).toContain("https://docs.cnb.build/images/logo/svg/Symbol-Color.svg");
    expect(html).toContain("title=\"' + escapeCell(hash) + '\"");
    expect(html).not.toContain('id="leaderboard-body"');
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

describe("README badge generator", () => {
  it("pairs each statistics panel with its own README badge generator", () => {
    const html = renderHomePage({
      ...baseOptions,
      platform: "Cloudflare Workers + D1",
    });

    expect(html).not.toContain('id="download-stats"');
    expect(html).not.toContain("下载统计概览");
    expect(html).toContain('id="download-leaderboard"');
    expect(html).toContain('id="npm-stats"');
    expect(html).toContain('id="virustotal-card"');
    expect(html).toContain('id="badge-generator"');
    expect(html).toContain('id="badge-generator-npm"');
    expect(html).toContain('id="badge-generator-virustotal"');
    expect(html).toContain('data-badge-type="downloads"');
    expect(html).toContain('data-badge-type="npm"');
    expect(html).toContain('data-badge-type="virustotal"');
    expect(html).toContain('data-badge-output="native"');
    expect(html).toContain('data-badge-output="shields"');
    expect(html).toContain('data-preview-image="native"');
    expect(html).toContain('data-preview-image="shields"');
    expect(html).toContain('id="badge-native-image-url"');
    expect(html).toContain('id="badge-native-code"');
    expect(html).toContain('id="badge-shields-image-url"');
    expect(html).toContain('id="badge-shields-code"');
    expect(html).toContain('data-copy="badge-native-image-url"');
    expect(html).toContain('data-copy="badge-native-code"');
    expect(html).toContain('data-copy="badge-shields-image-url"');
    expect(html).toContain('data-copy="badge-shields-code"');
    expect(html).toContain('<option value="markdown">Markdown</option>');
    expect(html).toContain('<option value="html">HTML</option>');
    expect(html).toContain('<option value="rst">reStructuredText</option>');
    expect(html).toContain('<option value="asciidoc">AsciiDoc</option>');
    expect(html).toContain('href="' + baseOptions.baseUrl + '/health"');
    expect(html).toContain('href="' + baseOptions.baseUrl + '/total"');
    expect(html).toContain("统计规则与 API 文档");
  });

  it("generates badge URLs from the existing download, NPM, and VirusTotal endpoints", () => {
    const html = renderHomePage({
      ...baseOptions,
      platform: "Cloudflare Workers + D1",
    });

    expect(html).toContain('origin + "/badge/" + host + "/" + encodedRepo');
    expect(html).not.toContain('https://img.shields.io/npm/');
    expect(html).toContain('const npmJsonUrl = origin + "/npm/" + packagePath + "?format=json&range=" + encodeURIComponent(range)');
    expect(html).toContain('https://img.shields.io/badge/dynamic/json?url=" + encodeURIComponent(npmJsonUrl) + "&query=" + encodeURIComponent("$.downloads")');
    expect(html).toContain("Shields.io 通过本站 NPM JSON 接口读取下载量");
    expect(html).toContain('origin + "/shields.json?platform="');
    expect(html).toContain('generatedBadges = {native:nativeBadge,shields:shieldsBadge}');
    expect(html).toContain('setBadgeOutput("native", nativeBadge)');
    expect(html).toContain('setBadgeOutput("shields", shieldsBadge)');
    expect(html).toContain('origin + "/npm/" + packagePath + "?range="');
    expect(html).toContain('origin + "/vt/" + hash + ".svg"');
    expect(html).toContain('origin + "/vt/" + hash + ".json"');
    expect(html).toContain('nativeBadge = {image:origin + "/vt/" + hash + ".svg",target,alt}');
    expect(html).not.toContain('document.getElementById("badge-native-output").hidden = true');
    expect(html).not.toContain("VirusTotal 目前通过 Shields.io endpoint 生成徽章。");
    expect(html).toContain("https://img.shields.io/endpoint?url=");
    expect(html).toContain("https://www.virustotal.com/gui/file/");
    expect(html).toContain("SHA256 必须是 64 位十六进制字符串。");
    expect(html).toContain('type === "virustotal"');
    expect(html).toContain('new URL(value)');
    expect(html).toContain('new Set(["github.com", "cnb.cool", "gitea.com", "gitlab.com", "gitee.com", "gitcode.com"])');
    expect(html).toContain("请输入完整的 HTTPS 仓库地址。");
    expect(html).not.toContain("GitHub 仓库请使用 owner/repo 格式。");
  });
});
