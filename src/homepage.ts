export interface HomePageOptions {
  baseUrl: string;
  platform: "Cloudflare Workers + D1" | "EdgeOne Pages + Blob" | "Alibaba Cloud ESA + EdgeKV";
  storageOk: boolean;
  totalDownloads: number;
  requestExplorer?: boolean;
  captcha?: { ruleId: string; sceneId: string; identity: string; region: "cn" | "sgp" };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderHomePage(options: HomePageOptions): string {
  const rawBase = options.baseUrl.replace(/\/$/, "");
  const base = escapeHtml(rawBase);
  const shieldsJsonUrl = `${rawBase}/shields.json`;
  const shieldsBadgeUrl = `https://img.shields.io/endpoint?url=${encodeURIComponent(shieldsJsonUrl)}`;
  const total = new Intl.NumberFormat("en-US").format(options.totalDownloads);
  const statusText = options.storageOk ? "统计存储连接正常" : "统计存储连接异常";
  const statusClass = options.storageOk ? "ok" : "error";
  const platform = escapeHtml(options.platform);
  const captchaEnabled = Boolean(options.captcha?.ruleId.trim() && options.captcha?.sceneId.trim() && options.captcha?.identity.trim());
  const captchaMarkup = captchaEnabled ? `
      <article class="card wide" id="esa-captcha-card">
        <h2>人机验证</h2>
        <p>此验证仅用于当前 ESA 首页。完成验证后，页面会向 ESA 当前首页发起验签请求。</p>
        <div id="captcha-element"></div>
        <div class="controls"><button type="button" id="captcha-button">开始人机验证</button></div>
        <p id="captcha-status" class="muted" role="status" aria-live="polite">验证码正在初始化…</p>
      </article>` : "";
  const captchaScripts = captchaEnabled && options.captcha ? `
  <script>
    window.AliyunCaptchaConfig = {
      region: ${JSON.stringify(options.captcha.region)},
      prefix: ${JSON.stringify(options.captcha.identity)}
    };
    (function () {
      const status = document.getElementById("captcha-status");
      const button = document.getElementById("captcha-button");
      let captchaInstance = null;
      let initialized = false;
      function setStatus(message) { if (status) status.textContent = message; }
      function initCaptcha() {
        if (initialized || typeof window.initAliyunCaptcha !== "function") return;
        initialized = true;
        window.initAliyunCaptcha({
          SceneId: ${JSON.stringify(options.captcha.sceneId)},
          mode: "popup",
          element: "#captcha-element",
          button: "#captcha-button",
          server: ["captcha-esa-open.aliyuncs.com", "captcha-esa-open-b.aliyuncs.com"],
          success: async function (captchaVerifyParam) {
            setStatus("验证码已通过交互，正在向 ESA 验签…");
            try {
              const verifyUrl = "/captcha-verify";
              const response = await fetch(verifyUrl, {
                method: "POST",
                headers: {
                  "content-type": "application/json",
                  "captcha-verify-param": captchaVerifyParam
                },
                body: JSON.stringify({}),
                credentials: "include",
                cache: "no-store"
              });
              const code = response.headers.get("X-Captcha-Verify-Code");
              if (code === "T001" || code === "T005" || code === "T006") {
                const gate = document.getElementById("esa-captcha-gate");
                const content = document.getElementById("homepage-content");
                const template = document.getElementById("homepage-template");
                if (!content || !template) {
                  setStatus("首页内容初始化失败，请刷新页面重试。");
                  return;
                }
                content.replaceChildren(template.content.cloneNode(true));
                content.hidden = false;
                if (gate) gate.hidden = true;
                document.dispatchEvent(new Event("homepage-unlocked"));
                setStatus("验证通过，正在进入首页…");
              } else {
                setStatus("ESA 验签未通过：" + (code || "响应中没有 X-Captcha-Verify-Code") + "。首页内容仍被锁定。");
              }
            } catch (error) {
              setStatus("验签请求失败：" + (error && error.message ? error.message : String(error)));
            }
            if (captchaInstance && typeof captchaInstance.refresh === "function") captchaInstance.refresh();
          },
          fail: function (result) {
            setStatus("验证码未通过，请重试。" + (result && result.code ? "（" + result.code + "）" : ""));
          },
          getInstance: function (instance) { captchaInstance = instance; },
          onError: function (error) {
            setStatus("验证码初始化失败：" + (error && error.msg ? error.msg : "请检查 ESA 配置和网络"));
          },
          slideStyle: { width: 360, height: 40 }
        });
        setStatus("验证码已就绪，点击按钮开始验证。");
      }
      const script = document.createElement("script");
      script.src = "https://o.alicdn.com/captcha-frontend/aliyunCaptcha/AliyunCaptcha.js";
      script.async = true;
      script.onload = initCaptcha;
      script.onerror = function () { setStatus("验证码脚本加载失败，请检查网络或浏览器拦截设置。"); };
      document.head.appendChild(script);
    })();
  </script>` : "";
  const requestExplorer = options.requestExplorer ? `      <article class="card wide">
        <h2>5. 请求排行榜与最近记录</h2>
        <p>排行榜根据已记录的中转请求统计；最近记录用于排查请求时间、仓库和文件路径。302 表示本服务已发起跳转，不代表源站下载成功。</p>
        <div class="controls">
          <label>排行榜时间范围
            <select id="leaderboard-period"><option value="all">累计</option><option value="today">近 24 小时</option><option value="7d">近 7 天</option><option value="30d">近 30 天</option></select>
          </label>
          <button type="button" id="refresh-stats">刷新数据</button>
        </div>
        <h3>请求排行榜 Top 10</h3>
        <div class="table-wrap"><table><thead><tr><th>#</th><th>平台</th><th>仓库</th><th>请求数</th><th>最近请求</th></tr></thead><tbody id="leaderboard-body"><tr><td colspan="5">正在加载…</td></tr></tbody></table></div>
        <h3>最近 50 条请求</h3>
        <div class="table-wrap"><table><thead><tr><th>时间</th><th>平台</th><th>仓库</th><th>文件路径</th><th>方法</th><th>状态</th></tr></thead><tbody id="history-body"><tr><td colspan="6">正在加载…</td></tr></tbody></table></div>
        <p class="muted">历史记录当前仅记录 GET 中转请求；不保存 IP、Cookie 或请求头。数据由新版本开始累积，旧的累计数据不会补生成历史记录。</p>
        <p>JSON 接口：<a href="${base}/leaderboard?period=all&limit=10">/leaderboard</a> · <a href="${base}/history?limit=50">/history</a></p>
      </article>` : "";

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light">
  <title>Release Download Stats</title>
  <style>
    :root{font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;color:#172033;background:#f3f7fd;color-scheme:light}
    *{box-sizing:border-box}html{scroll-behavior:smooth;scroll-padding-top:90px}body{margin:0;padding:0 18px 56px;background:radial-gradient(ellipse at 80% 0%,#dbeafe 0,transparent 34%),#f3f7fd}.wrap{max-width:1200px;margin:auto}
    .topbar{position:sticky;top:0;z-index:20;margin:0 -18px 26px;padding:0 24px;background:#ffffffed;border-bottom:1px solid #e3eaf5;backdrop-filter:blur(16px)}.topbar-inner{max-width:1200px;height:68px;margin:auto;display:flex;align-items:center;gap:26px}.brand{font-weight:800;font-size:17px;color:#10234b;white-space:nowrap}.nav{display:flex;align-items:center;gap:22px;margin:auto}.nav a{font-size:14px;font-weight:650;color:#526078}.nav a:hover,.nav a.active{color:#155eef;text-decoration:none}.nav a.active{border-bottom:2px solid #2563eb;padding:25px 0 23px}.menu-toggle{display:none;border:0;background:transparent;font-size:22px;color:#172033}
    .hero{position:relative;overflow:hidden;padding:30px 36px;border-radius:22px;background:linear-gradient(115deg,#eff6ff,#dbeafe);border:1px solid #dbeafe;color:#10234b;box-shadow:0 14px 40px #1d4ed80d}.hero:after{content:"";position:absolute;right:4%;bottom:-80px;width:380px;height:210px;background:repeating-linear-gradient(90deg,#60a5fa18 0 28px,transparent 28px 48px);transform:skewY(-8deg);pointer-events:none}.eyebrow{font-size:12px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:#2563eb}
    h1{font-size:clamp(28px,4vw,42px);margin:10px 0}.hero p{line-height:1.8;color:#405575;max-width:720px;margin-bottom:0}.status-row{display:flex;flex-wrap:wrap;gap:10px;margin-top:18px}.pill{display:inline-flex;align-items:center;gap:8px;border-radius:999px;padding:8px 12px;font-size:12px;background:#ffffffb8;border:1px solid #d8e5f8;color:#405575}.dot{width:8px;height:8px;border-radius:50%;background:#22c55e}.pill.error .dot{background:#ef4444}
    .metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px;margin-top:16px}.metric-card{background:#fff;border:1px solid #e3eaf5;border-radius:15px;padding:17px 19px;box-shadow:0 5px 18px #17255408}.metric-label{font-size:13px;font-weight:700;color:#596981}.metric{font-size:30px;font-weight:800;letter-spacing:-.04em;color:#10234b;margin:8px 0 2px}.metric-note{font-size:12px;color:#8491a5}
    .grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;margin-top:16px}.card{min-width:0;background:white;border:1px solid #e3eaf5;border-radius:16px;padding:21px;box-shadow:0 5px 18px #17255408;scroll-margin-top:88px}
    h2{font-size:18px;margin:0 0 12px;color:#15233d}h3{font-size:14px;margin:18px 0 8px;color:#243754}p,li{line-height:1.75;color:#536178;font-size:14px}.muted{font-size:12px;color:#7a879b}
    code,pre{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}code{background:#f0f4fa;padding:2px 5px;border-radius:5px;color:#244a8f;overflow-wrap:anywhere}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#101827;color:#e5edf9;border-radius:10px;padding:14px;font-size:12px;line-height:1.65}
    a{color:#1d4ed8;text-decoration:none}a:hover{text-decoration:underline}.links{display:flex;flex-wrap:wrap;gap:12px;margin-top:14px}.wide{grid-column:1/-1}.foot{text-align:center;color:#8a95a8;font-size:12px;padding-top:24px}
    .table-wrap{overflow-x:auto}table{width:100%;border-collapse:collapse;font-size:13px}th,td{text-align:left;padding:9px 8px;border-bottom:1px solid #e8edf5;white-space:nowrap}th{color:#69778d;font-weight:650}.controls{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0}.controls select,.controls button,.field{border:1px solid #d5deeb;border-radius:9px;background:#fff;padding:10px 12px;color:#172033;font:inherit}.controls button,.action{cursor:pointer}.action{border:0;border-radius:9px;padding:11px 16px;background:#1765e9;color:#fff;font-weight:700}.field{width:100%;min-width:0}.input-row{display:flex;gap:8px}.input-row .field{flex:1}.result-box{margin-top:14px;padding:14px;border-radius:12px;background:#f6f9ff;border:1px solid #e2eaf8}.result-line{display:flex;align-items:center;gap:8px;min-width:0}.result-line code{flex:1;min-width:0;overflow-wrap:anywhere}.copy{border:1px solid #d7e1f0;border-radius:8px;background:#fff;padding:8px 10px;color:#244a8f;cursor:pointer}.icon-preview{width:42px;height:42px;object-fit:contain;border-radius:10px;background:#fff;border:1px solid #e4eaf3;padding:5px}.package-row{display:flex;align-items:center;gap:12px;padding:12px 0;border-bottom:1px solid #edf1f7}.package-row:last-child{border:0}.package-row img{width:30px;height:30px}.package-row strong{display:block;color:#172033;font-size:14px}.package-row small{color:#75839a}
    @media(max-width:900px){.topbar-inner{gap:12px}.nav{gap:14px}.metrics{grid-template-columns:repeat(2,minmax(0,1fr))}}
    @media(max-width:680px){body{padding:0 12px 34px}.topbar{margin:0 -12px 16px;padding:0 14px}.topbar-inner{height:58px}.brand{font-size:15px}.menu-toggle{display:block;margin-left:auto}.nav{display:none;position:absolute;top:57px;left:0;right:0;padding:12px 16px 16px;background:#fff;border-bottom:1px solid #e3eaf5;box-shadow:0 12px 24px #17255412;grid-template-columns:repeat(2,1fr);gap:0}.nav.open{display:grid}.nav a{padding:12px 8px}.nav a.active{border:0;padding:12px 8px}.hero{padding:23px 20px;border-radius:17px}.hero:after{opacity:.35}.status-row{gap:7px}.pill{font-size:11px;padding:7px 9px}.metrics{gap:9px;margin-top:12px}.metric-card{padding:13px}.metric{font-size:25px}.metric-label{font-size:12px}.grid{grid-template-columns:1fr;gap:12px;margin-top:12px}.wide{grid-column:auto}.card{padding:17px;border-radius:14px}.input-row{flex-wrap:wrap}.input-row .action{width:100%}.table-wrap{margin-right:-5px}.table-wrap table{font-size:12px}.foot{padding-top:20px}}
  </style>
</head>
<body>
  <main class="wrap">
    <header class="topbar"><div class="topbar-inner"><a class="brand" href="#top">⬡ Release Download Stats</a><button class="menu-toggle" id="menu-toggle" aria-label="打开导航" aria-expanded="false">☰</button><nav class="nav" id="main-nav"><a class="active" href="#top">概览</a><a href="#download-stats">下载统计</a><a href="#npm-stats">NPM</a><a href="#virustotal">VirusTotal</a><a href="#icon-generator">图标生成</a><a href="#api-docs">API 文档</a></nav><span class="pill ${statusClass}"><span class="dot"></span>${options.storageOk ? "服务正常" : "存储异常"}</span></div></header>
    <div id="top"></div>
    ${captchaEnabled ? '<section class="card wide" id="esa-captcha-gate"><h2>请先完成人机验证</h2><p>每次打开首页都需要重新验证；验签成功后才会显示首页内容。</p>' + captchaMarkup + '</section><div id="homepage-content" hidden></div><template id="homepage-template">' : '<div id="homepage-content">'}
    <section class="hero">
      <div class="eyebrow">Release Download Stats</div>
      <h1>下载请求自统计服务</h1>
      <p>通过下载中转地址统计 GET 请求次数，并提供徽章和 JSON 数据接口。这里显示的是本服务自己的统计结果，不是 GitHub 或 CNB 官方下载量。</p>
      <div class="status-row">
        <span class="pill ${statusClass}"><span class="dot"></span>${statusText}</span>
        <span class="pill">运行平台：${platform}</span>
        <span class="pill">当前累计：${total} 次请求</span>
      </div>
    </section>

    <section class="metrics" aria-label="服务概览指标"><article class="metric-card"><div class="metric-label">累计请求</div><div class="metric">${total}</div><div class="metric-note">GET 中转请求</div></article><article class="metric-card"><div class="metric-label">统计仓库</div><div class="metric" id="repository-count">—</div><div class="metric-note">已产生请求的仓库</div></article><article class="metric-card"><div class="metric-label">NPM 包</div><div class="metric">2</div><div class="metric-note">支持 NPM 统计</div></article><article class="metric-card"><div class="metric-label">存储状态</div><div class="metric" style="color:${options.storageOk ? "#16a34a" : "#dc2626"}">${options.storageOk ? "正常" : "异常"}</div><div class="metric-note">${statusText}</div></article></section>

    <section class="card shortcuts" aria-label="功能导航"><div class="section-heading"><h2>功能导航</h2><span class="muted">快速访问服务功能</span></div><div class="shortcut-grid"><a href="#download-stats"><span>⬇</span><strong>下载统计</strong><small>查看仓库请求量</small></a><a href="#npm-stats"><span>▣</span><strong>NPM 下载量</strong><small>统计 NPM 包下载量</small></a><a href="#virustotal"><span>✓</span><strong>VirusTotal</strong><small>查询文件安全信息</small></a><a href="#icon-generator"><span>✦</span><strong>图标生成</strong><small>生成网站图标地址</small></a><a href="#leaderboard-body"><span>♜</span><strong>请求排行</strong><small>查看下载排行榜</small></a><a href="#api-docs"><span>⌘</span><strong>API 文档</strong><small>查看接口用法</small></a></div></section>

    <section class="grid">
      <article class="card" id="download-stats">
        <h2>下载统计 · 服务状态</h2>
        <div class="metric">${total}</div>
        <p>已记录的中转 GET 请求总数。新部署且尚未有下载请求时显示 0 是正常的。</p>
        <div class="links">
          <a href="${base}/health">健康检查 JSON ↗</a>
          <a href="${base}/total">总计徽章 ↗</a>
        </div>
      </article>
      <article class="card">
        <h2>1. 接入下载中转</h2>
        <p>把原始 HTTPS 下载链接放到服务域名后面，并在中间加一个斜杠：</p>
        <pre>${base}/https://github.com/owner/repo/releases/download/v1.0.0/file.zip</pre>
        <p>支持 GitHub、CNB、Gitea、GitLab、Gitee、GitCode。GET 请求会计数并跳转源站；HEAD 和直接访问源站不计数。</p>
      </article>
      <article class="card">
        <h2>2. 在 README 中显示徽章</h2>
        <p>将示例中的仓库路径替换为你的真实仓库：</p>
        <pre>![下载请求数](${base}/badge/github.com/owner/repo)</pre>
        <p>徽章显示经过此服务的中转请求数，不代表文件已完整下载。</p>
      </article>
      <article class="card">
        <h2>3. 本服务原生徽章预览</h2>
        <p>下面对比同名的 GitHub 与 CNB 仓库。徽章由本服务直接生成，不依赖 Shields.io。</p>
        <h3>GitHub：dtapps/certflow</h3>
        <p><a href="${base}/badge/github.com/dtapps/certflow"><img src="${base}/badge/github.com/dtapps/certflow" alt="GitHub certflow 下载请求数"></a></p>
        <p>复制到 README：</p>
        <pre>![GitHub certflow 下载请求数](${rawBase}/badge/github.com/dtapps/certflow)</pre>
        <h3>CNB：dtapp/certflow</h3>
        <p><a href="${base}/badge/cnb.cool/dtapp/certflow"><img src="${base}/badge/cnb.cool/dtapp/certflow" alt="CNB certflow 下载请求数"></a></p>
        <p>复制到 README：</p>
        <pre>![CNB certflow 下载请求数](${rawBase}/badge/cnb.cool/dtapp/certflow)</pre>
        <p class="muted">两边分别统计经过当前服务中转的请求数，互不合并；没有中转请求时显示 0 属于正常情况。</p>
      </article>
      <article class="card">
        <h2>4. 使用 Shields.io 徽章</h2>
        <p>如果想使用 Shields.io 的样式，可以使用 endpoint 徽章读取本服务的 <code>/shields.json</code>。</p>
        <p>全站徽章预览：</p>
        <p><a href="${escapeHtml(shieldsBadgeUrl)}"><img src="${escapeHtml(shieldsBadgeUrl)}" alt="全站下载请求数"></a></p>
        <p>复制到 README：</p>
        <pre>![下载请求数](${shieldsBadgeUrl})</pre>
        <p>JSON 接口：<a href="${escapeHtml(shieldsJsonUrl)}">${escapeHtml(shieldsJsonUrl)} ↗</a></p>
        <p>标签和颜色可通过 JSON 地址参数自定义，例如 <code>?label=Downloads&amp;color=brightgreen</code>；也支持中文标签和 <code>#409EFF</code> 颜色。</p>
        <p>单仓库 Shields.io 徽章预览，对比 GitHub 与 CNB 的 <code>certflow</code> 仓库：</p>
        <h3>GitHub：dtapps/certflow</h3>
        <p><a href="https://img.shields.io/endpoint?url=${encodeURIComponent(rawBase + "/shields.json?platform=github.com&repository=/dtapps/certflow")}"><img src="https://img.shields.io/endpoint?url=${encodeURIComponent(rawBase + "/shields.json?platform=github.com&repository=/dtapps/certflow")}" alt="GitHub certflow Shields.io 下载请求数"></a></p>
        <pre>![GitHub certflow 下载请求数](https://img.shields.io/endpoint?url=${encodeURIComponent(rawBase + "/shields.json?platform=github.com&repository=/dtapps/certflow")})</pre>
        <p>JSON：<a href="${escapeHtml(rawBase + "/shields.json?platform=github.com&repository=%2Fdtapps%2Fcertflow")}">${escapeHtml(rawBase + "/shields.json?platform=github.com&repository=%2Fdtapps%2Fcertflow")} ↗</a></p>
        <h3>CNB：dtapp/certflow</h3>
        <p><a href="https://img.shields.io/endpoint?url=${encodeURIComponent(rawBase + "/shields.json?platform=cnb.cool&repository=/dtapp/certflow")}"><img src="https://img.shields.io/endpoint?url=${encodeURIComponent(rawBase + "/shields.json?platform=cnb.cool&repository=/dtapp/certflow")}" alt="CNB certflow Shields.io 下载请求数"></a></p>
        <pre>![CNB certflow 下载请求数](https://img.shields.io/endpoint?url=${encodeURIComponent(rawBase + "/shields.json?platform=cnb.cool&repository=/dtapp/certflow")})</pre>
        <p>JSON：<a href="${escapeHtml(rawBase + "/shields.json?platform=cnb.cool&repository=%2Fdtapp%2Fcertflow")}">${escapeHtml(rawBase + "/shields.json?platform=cnb.cool&repository=%2Fdtapp%2Fcertflow")} ↗</a></p>
      </article>
      <article class="card">
        <h2>4. 查看单仓库数据</h2>
        <p>JSON 接口可供脚本、仪表盘或其他程序读取：</p>
        <pre>${base}/stats/github.com/owner/repo.json</pre>
        <div class="links">
          <a href="${base}/stats/github.com/owner/repo.json">查看示例接口 ↗</a>
        </div>
        <p class="muted">示例路径中的 owner/repo 需要替换成实际仓库；未出现过的仓库会返回 0。</p>
      </article>
      <article class="card" id="npm-stats">
        <h2>NPM 包下载量</h2>
        <p>通过 NPM 官方 Downloads API 获取公开包下载量，与 Release 中转请求统计相互独立。</p>
        <div id="npm-package-list"><div class="package-row"><strong>正在加载 NPM 统计…</strong></div></div>
        <p class="muted">数据范围：NPM 可查询历史累计（自 2015-01-10 起）。</p>
      </article>
      <article class="card wide" id="icon-generator">
        <h2>图标生成器</h2>
        <p>输入网站域名，生成可直接用于 README、HTML 或其他项目的图标地址。支持第三方图标服务和本站图标代理。</p>
        <div class="controls"><label for="icon-domain">网站域名</label></div>
        <div class="input-row"><input class="field" id="icon-domain" type="text" inputmode="url" autocomplete="url" placeholder="例如 github.com"><button class="action" id="icon-generate" type="button">生成图标地址</button></div>
        <div class="controls"><label for="icon-provider">图标来源</label><select id="icon-provider"><option value="self">本站服务（推荐）</option><option value="google">Google Favicon</option><option value="duckduckgo">DuckDuckGo</option></select><label for="icon-size">尺寸</label><select id="icon-size"><option value="16">16 × 16</option><option value="32">32 × 32</option><option value="64">64 × 64</option><option value="128" selected>128 × 128</option><option value="256">256 × 256</option></select></div>
        <div class="result-box" id="icon-result" hidden><div class="result-line"><img class="icon-preview" id="icon-preview" alt="网站图标预览"><div style="min-width:0;flex:1"><strong>图标地址</strong><div class="muted">可复制并在项目中直接引用</div></div></div><div class="result-line" style="margin-top:12px"><code id="icon-url"></code><button class="copy" type="button" data-copy="icon-url">复制</button></div><p>HTML 引用</p><div class="result-line"><code id="icon-html"></code><button class="copy" type="button" data-copy="icon-html">复制</button></div><p>Markdown 引用</p><div class="result-line"><code id="icon-markdown"></code><button class="copy" type="button" data-copy="icon-markdown">复制</button></div></div>
        <p class="muted" id="icon-status" role="status" aria-live="polite">本站代理会通过 Google Favicon 获取图标，并由当前服务域名返回；第三方模式会直接返回第三方 URL。</p>
      </article>
      <article class="card wide">
        <h2 id="virustotal">VirusTotal SHA256 扫描徽章</h2>
        <p>通过 CSSNR 的 VirusTotal SVG 徽章服务按 SHA256 获取扫描统计，无需 VirusTotal API Key。接口会缓存成功结果 24 小时；上游暂时不可用时，可回退使用 7 天内的成功缓存。</p>
        <p>JSON 接口：</p>
        <pre>${base}/vt/&lt;sha256&gt;.json</pre>
        <p>Shields.io 示例：</p>
        <pre>![VirusTotal](https://img.shields.io/endpoint?url=${escapeHtml(encodeURIComponent(rawBase + "/vt/<sha256>.json"))})</pre>
        <p class="muted">返回恶意 / 可疑 / 未检测数量。上游 Error 404 等异常徽章不会被当成零检测结果。</p>
      </article>
      ${requestExplorer}

      <article class="card wide" id="api-docs">
        <h2>统计规则与 API 文档</h2>
        <ul>
          <li>只统计经过本服务中转地址的 GET 请求，每次请求计数一次。</li>
          <li>HEAD 请求不会累计；直接访问 GitHub/CNB 等源站不会计入。</li>
          <li>计数是请求次数，不等于下载成功次数；重复请求、重试和机器人请求也会累计。</li>
          <li>存储连接状态：<strong>${statusText}</strong>。若显示异常，请打开 <a href="${base}/health">健康检查</a> 查看状态，再检查平台绑定和运行日志。</li>
          <li>存储实现：${platform}。</li>
        </ul>
      </article>
    </section>
    <footer class="foot">Release Download Stats · 自统计下载中转服务</footer>
    ${captchaEnabled ? '</template>' : '</div>'}
  </main>
  <script>
    const escapeCell = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
    const formatTime = (value) => value ? new Date(value).toLocaleString() : "—";
    async function loadLeaderboard() {
      const body = document.getElementById("leaderboard-body");
      body.innerHTML = '<tr><td colspan="5">正在加载…</td></tr>';
      try {
        const period = document.getElementById("leaderboard-period").value;
        const response = await fetch("/leaderboard?period=" + encodeURIComponent(period) + "&limit=10", {cache:"no-store"});
        if (!response.ok) throw new Error("HTTP " + response.status);
        const data = await response.json();
        body.innerHTML = data.items.length ? data.items.map((item, i) => '<tr><td>'+(i+1)+'</td><td>'+escapeCell(item.platform)+'</td><td>'+escapeCell(item.repository)+'</td><td>'+escapeCell(item.request_count)+'</td><td>'+escapeCell(formatTime(item.last_requested_at))+'</td></tr>').join("") : '<tr><td colspan="5" class="empty">暂无请求数据</td></tr>';
      } catch (error) { body.innerHTML = '<tr><td colspan="5">加载失败：'+escapeCell(error.message)+'</td></tr>'; }
    }
    async function loadHistory() {
      const body = document.getElementById("history-body");
      body.innerHTML = '<tr><td colspan="6">正在加载…</td></tr>';
      try {
        const response = await fetch("/history?limit=50", {cache:"no-store"});
        if (!response.ok) throw new Error("HTTP " + response.status);
        const data = await response.json();
        body.innerHTML = data.items.length ? data.items.map(item => '<tr><td>'+escapeCell(formatTime(item.time))+'</td><td>'+escapeCell(item.platform)+'</td><td>'+escapeCell(item.repository)+'</td><td title="'+escapeCell(item.file)+'">'+escapeCell(item.file)+'</td><td>'+escapeCell(item.method)+'</td><td>'+escapeCell(item.status)+'</td></tr>').join("") : '<tr><td colspan="6" class="empty">暂无请求记录（新版本部署后才开始记录）</td></tr>';
      } catch (error) { body.innerHTML = '<tr><td colspan="6">加载失败：'+escapeCell(error.message)+'</td></tr>'; }
    }
    async function refreshStats() { await Promise.all([loadLeaderboard(), loadHistory()]); }
    function initStats() {
      if (!document.getElementById("leaderboard-period")) return;
      document.getElementById("leaderboard-period").addEventListener("change", loadLeaderboard);
      document.getElementById("refresh-stats").addEventListener("click", refreshStats);
      refreshStats();
    }
    document.addEventListener("homepage-unlocked", initStats);
    initStats();
  </script>
  ${captchaScripts}
  <script>
    (function () {
      function initHomepageTools() {
        const nav = document.getElementById("main-nav");
        const toggle = document.getElementById("menu-toggle");
        if (toggle && !toggle.dataset.bound) {
          toggle.dataset.bound = "1";
          toggle.addEventListener("click", function () {
            const open = nav.classList.toggle("open");
            toggle.setAttribute("aria-expanded", String(open));
          });
          nav.querySelectorAll("a").forEach(function (link) {
            link.addEventListener("click", function () { nav.classList.remove("open"); toggle.setAttribute("aria-expanded", "false"); });
          });
        }
        const repositoryCount = document.getElementById("repository-count");
        if (repositoryCount && !repositoryCount.dataset.loaded) {
          repositoryCount.dataset.loaded = "1";
          fetch("/leaderboard?period=all&limit=100", {cache:"no-store"}).then(function (response) {
            if (!response.ok) throw new Error("HTTP " + response.status);
            return response.json();
          }).then(function (data) {
            repositoryCount.textContent = new Intl.NumberFormat().format(Array.isArray(data.items) ? data.items.length : 0);
          }).catch(function () { repositoryCount.textContent = "—"; });
        }
        const npmList = document.getElementById("npm-package-list");
        if (npmList && !npmList.dataset.loaded) {
          npmList.dataset.loaded = "1";
          Promise.all(["@dtapp/ci-templates", "@dtapp/dsh-git-guard"].map(async function (name) {
            const path = name.split("/").map(encodeURIComponent).join("/");
            const response = await fetch("/npm/" + path + "?format=json", {cache:"no-store"});
            if (!response.ok) throw new Error("HTTP " + response.status);
            return {name:name,data:await response.json()};
          })).then(function (items) {
            npmList.innerHTML = items.map(function (item) {
              const count = Number(item.data.downloads ?? item.data.total ?? item.data.value ?? 0);
              return '<div class="package-row"><img src="https://www.google.com/s2/favicons?domain=npmjs.com&sz=64" alt=""><div style="flex:1;min-width:0"><strong>' + item.name + '</strong><small>' + new Intl.NumberFormat().format(count) + ' 次 · 历史累计</small></div><a href="https://www.npmjs.com/package/' + encodeURIComponent(item.name).replace(/%2F/g,"/") + '" target="_blank" rel="noopener">查看 ↗</a></div>';
            }).join("");
          }).catch(function () { npmList.innerHTML = '<p class="muted">NPM 统计暂时无法加载，请稍后重试或直接访问 <a href="/npm/@dtapp/ci-templates?format=json">JSON 接口</a>。</p>'; });
        }
        const generate = document.getElementById("icon-generate");
        if (generate && !generate.dataset.bound) {
          generate.dataset.bound = "1";
          generate.addEventListener("click", function () {
            const raw = document.getElementById("icon-domain").value.trim();
            const domain = raw.replace(/^https?:\/\//i, "").split(/[/?#]/)[0].toLowerCase();
            const status = document.getElementById("icon-status");
            if (!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) {
              status.textContent = "请输入有效域名，例如 github.com（不要填写路径或 IP 地址）。";
              return;
            }
            const size = document.getElementById("icon-size").value;
            const provider = document.getElementById("icon-provider").value;
            const url = provider === "google" ? "https://www.google.com/s2/favicons?domain=" + encodeURIComponent(domain) + "&sz=" + size
              : provider === "duckduckgo" ? "https://icons.duckduckgo.com/ip3/" + encodeURIComponent(domain) + ".ico"
              : location.origin + "/favicon/" + encodeURIComponent(domain) + "?size=" + size;
            const result = document.getElementById("icon-result");
            const preview = document.getElementById("icon-preview");
            const html = '<img src="' + url + '" alt="' + domain + '">';
            const markdown = '![' + domain + '](' + url + ')';
            preview.src = url;
            preview.onerror = function () { status.textContent = "图标加载失败，请检查域名或尝试其他来源。"; };
            document.getElementById("icon-url").textContent = url;
            document.getElementById("icon-html").textContent = html;
            document.getElementById("icon-markdown").textContent = markdown;
            result.hidden = false;
            status.textContent = "已生成图标地址。";
          });
        }
        document.querySelectorAll("[data-copy]").forEach(function (button) {
          if (button.dataset.bound) return;
          button.dataset.bound = "1";
          button.addEventListener("click", async function () {
            const target = document.getElementById(button.dataset.copy);
            try { await navigator.clipboard.writeText(target.textContent); button.textContent = "已复制"; setTimeout(function(){button.textContent="复制";},1500); }
            catch { button.textContent = "复制失败"; }
          });
        });
      }
      if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initHomepageTools);
      else initHomepageTools();
      document.addEventListener("homepage-unlocked", initHomepageTools);
    })();
  </script>
</body>
</html>`;
}
