export interface HomePageOptions {
  baseUrl: string;
  platform: "Cloudflare Workers + D1" | "EdgeOne Pages + Blob" | "Alibaba Cloud ESA + EdgeKV";
  storageOk: boolean;
  totalDownloads: number;
  requestExplorer?: boolean;
  visitorIpUrl?: string;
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
  const visitorIpUrl = options.visitorIpUrl?.trim() ?? "";
  const visitorIpEndpoint = (() => {
    if (!visitorIpUrl) return "";
    try {
      const endpoint = new URL(visitorIpUrl);
      if (endpoint.protocol !== "https:" && endpoint.protocol !== "http:") return "";
      endpoint.searchParams.set("debug", "true");
      return endpoint.toString();
    } catch {
      return "";
    }
  })();
  const visitorIpEndpointJson = JSON.stringify(visitorIpEndpoint).replace(/</g, "\\u003c");
  const visitorIpPlatform = options.platform.startsWith("Cloudflare") ? "cloudflare"
    : options.platform.startsWith("EdgeOne") ? "edgeone" : "esa";
  const visitorInfoMarkup = visitorIpEndpoint ?
    '<section class="visitor-info" id="visitor-info" aria-live="polite">' +
    '<div class="visitor-heading"><strong>访客 IP 信息</strong><span id="visitor-status">正在获取访客信息…</span></div>' +
    '<div class="visitor-details"><span><b>IP</b><code id="visitor-ip">—</code></span>' +
    '<span><b>位置</b><span id="visitor-location">—</span></span><span><b>网络</b><span id="visitor-isp">—</span></span></div></section>' : "";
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
  const requestExplorer = options.requestExplorer ? `
      <article class="card wide" id="download-leaderboard">
        <h2>6. 下载排行榜</h2>
        <p>按仓库统计经过本站中转的下载请求量。点击仓库名称可打开对应代码仓库。</p>
        <div class="controls">
          <label>统计时间范围
            <select id="leaderboard-period"><option value="all">累计</option><option value="today">近 24 小时</option><option value="7d">近 7 天</option><option value="30d">近 30 天</option></select>
          </label>
          <button type="button" id="refresh-stats">刷新数据</button>
        </div>
        <div id="leaderboard-list"><div class="package-row"><strong>正在加载下载排行榜…</strong></div></div>
        <p class="muted">排行榜只统计下载中转，不包含 NPM 和 VirusTotal 请求。</p>
        <p>JSON 接口：<a href="${base}/leaderboard?period=all&limit=10">/leaderboard</a></p>
      </article>
      <article class="card wide" id="recent-requests">
        <h2>7. 最近 50 条请求记录</h2>
        <details class="history-details" id="history-details">
          <summary>最近 50 条请求 <span class="muted">点击展开</span></summary>
          <div class="table-wrap"><table><thead><tr><th>日期时间</th><th>服务</th><th>地址</th></tr></thead><tbody id="history-body"><tr><td colspan="3">展开后加载记录…</td></tr></tbody></table></div>
        </details>
        <p class="muted">统一记录下载、NPM 和 VT 请求；地址只显示本站域名之后的路径。新版本部署后开始记录，不会补生成历史请求。</p>
        <p>JSON 接口：<a href="${base}/history?limit=50">/history</a></p>
      </article>` : "";

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light">
  <title>Stats</title>
  <link rel="icon" type="image/svg+xml" href="/assets/stats-logo.svg">

  <style>
    :root{font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;color:#18243a;background:#f5f7fb;color-scheme:light;font-synthesis:none;text-rendering:optimizeLegibility}
    *{box-sizing:border-box}
    html{scroll-behavior:smooth;scroll-padding-top:92px}
    body{margin:0;padding:0 24px 56px;background:linear-gradient(180deg,#eef4ff 0,#f7f9fc 420px,#f7f9fc 100%);min-height:100vh}
    button,input,select{font:inherit}
    button,a{-webkit-tap-highlight-color:transparent}
    a{color:#315fce;text-decoration:none}a:hover{color:#1746b0;text-decoration:underline}
    .wrap{max-width:1240px;margin:0 auto}
    .topbar{position:sticky;top:0;z-index:30;margin:0 -24px 28px;padding:0 24px;background:rgba(255,255,255,.88);border-bottom:1px solid #e6ebf3;backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px)}
    .topbar-inner{max-width:1240px;height:72px;margin:auto;display:flex;align-items:center;gap:28px}
    .brand{display:inline-flex;align-items:center;gap:10px;font-size:16px;font-weight:800;letter-spacing:-.035em;color:#172b4d;white-space:nowrap}
    .brand:hover{text-decoration:none;color:#172b4d}
    .brand-icon{display:block;width:34px;height:34px;flex:0 0 34px}
    .nav{display:flex;align-items:center;gap:25px;margin:0 auto}
    .nav a{position:relative;padding:27px 0 25px;color:#69778d;font-size:13px;font-weight:650;white-space:nowrap}
    .nav a:hover,.nav a.active{color:#245bd2;text-decoration:none}
    .nav a.active:after{content:"";position:absolute;left:0;right:0;bottom:0;height:2px;border-radius:2px;background:#3974ed}
    .pill{display:inline-flex;align-items:center;gap:8px;border:1px solid #e2e8f2;border-radius:999px;padding:8px 12px;background:#fff;color:#596981;font-size:11px;font-weight:650;white-space:nowrap}
    .pill .dot{width:7px;height:7px;border-radius:50%;background:#22a06b;box-shadow:0 0 0 3px #22a06b18}
    .pill.error .dot{background:#dc5656;box-shadow:0 0 0 3px #dc565618}
    .hero{position:relative;isolation:isolate;overflow:hidden;padding:42px 46px;border:1px solid #dce7fa;border-radius:24px;background:linear-gradient(112deg,#fff 0%,#f1f6ff 58%,#e5efff 100%);box-shadow:0 16px 42px #294b8510}
    .hero:before{content:"";position:absolute;z-index:-1;width:360px;height:360px;right:4%;top:-205px;border:1px solid #8bb2f52b;border-radius:50%;box-shadow:0 0 0 34px #8bb2f512,0 0 0 70px #8bb2f50b}
    .hero:after{content:"";position:absolute;z-index:-1;width:270px;height:160px;right:7%;bottom:-95px;transform:rotate(-18deg);background:repeating-linear-gradient(90deg,#4e85e910 0 2px,transparent 2px 17px)}
    .eyebrow{display:flex;align-items:center;gap:9px;color:#3970d8;font-size:11px;font-weight:800;letter-spacing:.16em;text-transform:uppercase}
    .eyebrow:before{content:"";width:22px;height:2px;background:#4b80e8;border-radius:2px}
    h1{margin:14px 0 12px;color:#172b4d;font-size:clamp(30px,4vw,44px);font-weight:800;letter-spacing:-.055em;line-height:1.15}
    .hero>p{max-width:690px;margin:0;color:#65748b;font-size:14px;line-height:1.9}
    .status-row{display:flex;flex-wrap:wrap;gap:9px;margin-top:22px}
    .status-row .pill{background:#ffffffc9;border-color:#e0e9f8}
    .metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px;margin:16px 0 0}
    .metric-card{position:relative;overflow:hidden;min-width:0;padding:20px 21px;border:1px solid #e7ecf3;border-radius:16px;background:#fff;box-shadow:0 5px 18px #1c31500a}
    .metric-card:after{content:"";position:absolute;right:17px;top:17px;width:7px;height:7px;border-radius:50%;background:#9bb8ed}
    .metric-label{color:#6b7890;font-size:12px;font-weight:700}
    .metric{margin:10px 0 4px;color:#172b4d;font-size:31px;font-weight:800;letter-spacing:-.055em;line-height:1.1;font-variant-numeric:tabular-nums}
    .metric-note{color:#9aa5b5;font-size:11px}
    .shortcuts{margin-top:16px;padding:20px 22px}
    .section-heading{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:15px}
    .section-heading h2{margin:0}
    .shortcut-grid{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:10px}
    .shortcut-grid a{display:grid;grid-template-columns:34px 1fr;grid-template-rows:auto auto;align-items:center;column-gap:10px;padding:12px;border:1px solid #edf0f5;border-radius:12px;background:#fbfcfe;transition:border-color .18s,background .18s,transform .18s}
    .shortcut-grid a:hover{border-color:#cbdaf5;background:#f5f8ff;text-decoration:none;transform:translateY(-1px)}
    .shortcut-grid a>span{grid-row:1/3;display:grid;place-items:center;width:34px;height:34px;border-radius:10px;background:#eaf1ff;color:#3268d5;font-size:17px;font-weight:800}
    .shortcut-grid strong{color:#273852;font-size:12px;font-weight:750}
    .shortcut-grid small{margin-top:3px;color:#929daf;font-size:10px}
    .grid{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:15px;margin-top:16px;align-items:stretch}
    .card{grid-column:span 6;position:relative;min-width:0;padding:22px 23px;border:1px solid #e6ebf2;border-radius:17px;background:#fff;box-shadow:0 5px 20px #1b315009;scroll-margin-top:92px}
    .card:focus-within{border-color:#c8d8f5}
    .grid>.card:nth-child(1){grid-column:span 4}
    .grid>.card:nth-child(2){grid-column:span 8}
    .grid>.card:nth-child(7){grid-column:span 5}
    .grid>.card:nth-child(8){grid-column:span 7}
    .card.wide{grid-column:1/-1}
    #virustotal-card{grid-column:span 5}
    h2{display:flex;align-items:center;gap:10px;margin:0 0 13px;color:#1e304d;font-size:16px;font-weight:780;letter-spacing:-.025em}
    h2:before{content:"";flex:0 0 4px;width:4px;height:17px;border-radius:4px;background:#4b7fe5}
    h3{margin:19px 0 9px;color:#344762;font-size:13px;font-weight:750}
    p,li{color:#64738a;font-size:13px;line-height:1.8}
    p{margin:9px 0}
    .muted{color:#929daf;font-size:11px;line-height:1.7}
    ul{padding-left:19px}
    code,pre{font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace}
    code{padding:3px 6px;border:1px solid #e8edf5;border-radius:6px;background:#f5f7fb;color:#355b9e;font-size:.9em;overflow-wrap:anywhere}
    pre{overflow:auto;margin:10px 0;padding:14px 15px;border:1px solid #26354c;border-radius:11px;background:#17243a;color:#dbe7fa;font-size:11px;line-height:1.75;white-space:pre-wrap;overflow-wrap:anywhere}
    .links{display:flex;flex-wrap:wrap;gap:10px 16px;margin-top:14px}
    .links a{font-size:12px;font-weight:700}
    .table-wrap{overflow-x:auto;border:1px solid #edf0f5;border-radius:10px}
    .history-details{margin-top:18px;border:1px solid #e8edf5;border-radius:11px;background:#fbfcfe}
    .history-details summary{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:13px 15px;color:#344762;font-size:12px;font-weight:750;cursor:pointer;list-style:none}
    .history-details summary::-webkit-details-marker{display:none}
    .history-details summary:after{content:"＋";color:#5278bb;font-size:16px}
    .history-details[open] summary:after{content:"－"}
    .history-details .table-wrap{margin:0 10px 10px}
    table{width:100%;border-collapse:collapse;font-size:12px}
    th,td{padding:10px 11px;border-bottom:1px solid #edf0f5;text-align:left;white-space:nowrap}
    th{background:#f8fafd;color:#748198;font-size:11px;font-weight:700}
    td{color:#4e5f78}
    tr:last-child td{border-bottom:0}
    .controls{display:flex;flex-wrap:wrap;align-items:center;gap:9px;margin:12px 0}
    .controls[hidden]{display:none}
    .controls label{color:#65748b;font-size:12px;font-weight:650}
    .controls select,.controls button,.field{min-height:40px;border:1px solid #dce3ed;border-radius:9px;background:#fff;padding:9px 12px;color:#34445e;font-size:12px}
    .controls button,.action{cursor:pointer}
    .controls button:hover,.copy:hover{border-color:#a9c2ed;background:#f5f8ff}
    .action{min-height:42px;border:0;border-radius:9px;padding:10px 17px;background:linear-gradient(135deg,#3979ed,#2459c5);box-shadow:0 5px 12px #2861ce25;color:#fff;font-size:12px;font-weight:750}
    .action:hover{background:linear-gradient(135deg,#2e6fe3,#1e4eaf)}
    .field{width:100%;min-width:0}
    .field:focus,.controls select:focus{outline:3px solid #3979ed20;border-color:#75a0ed}
    .input-row{display:flex;gap:9px}
    .input-row .field{flex:1}
    .result-box{margin-top:14px;padding:15px;border:1px solid #e3eaf5;border-radius:12px;background:#f8faff}
    .result-line{display:flex;align-items:center;gap:9px;min-width:0}
    .result-line code{flex:1;min-width:0;overflow-wrap:anywhere}
    .copy{flex:0 0 auto;border:1px solid #dce4ef;border-radius:8px;background:#fff;padding:8px 10px;color:#355b9e;font-size:11px;cursor:pointer}
    .badge-preview{display:flex;align-items:center;justify-content:flex-start;min-height:48px;margin-bottom:14px;padding:12px;border:1px dashed #d7e1f0;border-radius:10px;background:#fff}.badge-preview img{max-width:100%;height:20px;object-fit:contain}.badge-preview a{display:inline-flex;align-items:center}
    .package-row{display:flex;align-items:center;gap:12px;padding:12px 0;border-bottom:1px solid #edf0f5}
    .package-row:last-child{border:0}
    .package-row img{width:30px;height:30px;flex:0 0 30px;border-radius:8px;object-fit:contain}
    .package-row .row-content{flex:1;min-width:0}
    .package-row strong{display:block;color:#273852;font-size:12px;overflow-wrap:anywhere}
    .package-row small{color:#8a97aa;font-size:10px}
    .visitor-info{display:flex;align-items:center;justify-content:space-between;gap:18px;margin-top:24px;padding:16px 20px;border:1px solid #e4eaf3;border-radius:14px;background:#fff;box-shadow:0 5px 18px #1b315009}
    .visitor-heading{display:flex;flex-direction:column;gap:4px;min-width:120px}
    .visitor-heading strong{color:#344762;font-size:12px}
    .visitor-heading>span{color:#929daf;font-size:10px}
    .visitor-details{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:10px 24px}
    .visitor-details>span{display:flex;align-items:center;gap:7px;color:#65748b;font-size:11px}
    .visitor-details b{color:#929daf;font-size:10px;font-weight:650}
    .visitor-details code{font-size:11px}
    .foot{padding:18px 0 4px;color:#a0aaba;font-size:11px;text-align:center}
    a:focus-visible,button:focus-visible{outline:3px solid #3979ed55;outline-offset:2px}
    @media(max-width:1000px){.topbar-inner{gap:16px}.nav{gap:15px}.nav a{font-size:12px}.shortcut-grid{grid-template-columns:repeat(3,minmax(0,1fr))}.grid>.card:nth-child(1),.grid>.card:nth-child(2),.grid>.card:nth-child(7),.grid>.card:nth-child(8),#virustotal-card{grid-column:span 6}}
    @media(max-width:700px){
      body{padding:0 13px 34px;background:linear-gradient(180deg,#eef4ff 0,#f7f9fc 300px,#f7f9fc 100%)}
      .topbar{margin:0 -13px 15px;padding:0 14px}
      .topbar-inner{height:60px;gap:10px}
      .brand{font-size:14px}
      .brand-icon{width:28px;height:28px;flex-basis:28px}
      .topbar-inner>.pill{padding:7px 9px;font-size:10px}
      .nav{display:none;position:absolute;top:59px;left:0;right:0;margin:0;padding:9px 14px 13px;background:#fff;border-bottom:1px solid #e6ebf3;box-shadow:0 12px 24px #172b4d15;grid-template-columns:repeat(3,minmax(0,1fr));gap:2px}
      .nav a{padding:11px 8px;text-align:center;font-size:12px}
      .nav a.active:after{left:20%;right:20%;bottom:4px}
      .hero{padding:26px 21px;border-radius:18px}
      .hero:before{right:-140px;opacity:.65}
      .hero:after{right:-40px;opacity:.5}
      h1{font-size:30px}
      .hero>p{font-size:13px}
      .status-row{gap:7px;margin-top:17px}
      .pill{padding:7px 9px;font-size:10px}
      .metrics{grid-template-columns:repeat(2,minmax(0,1fr));gap:9px;margin-top:11px}
      .metric-card{padding:15px 14px;border-radius:13px}
      .metric{font-size:26px;margin:8px 0 3px}
      .metric-label{font-size:11px}
      .metric-note{font-size:10px}
      .shortcuts{padding:16px;margin-top:11px}
      .shortcut-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
      .shortcut-grid a{padding:10px;grid-template-columns:30px 1fr;column-gap:8px}
      .shortcut-grid a>span{width:30px;height:30px}
      .section-heading{align-items:flex-start}
      .grid{grid-template-columns:minmax(0,1fr);gap:11px;margin-top:11px}
      .card,.grid>.card:nth-child(1),.grid>.card:nth-child(2),.grid>.card:nth-child(7),.grid>.card:nth-child(8),.card.wide,#virustotal-card{grid-column:1/-1;padding:18px 17px;border-radius:14px}
      h2{font-size:15px}
      .input-row{flex-wrap:wrap}
      .input-row .action{width:100%}
      .table-wrap{margin-right:-2px}
      th,td{padding:9px 8px;font-size:11px}
      .result-line{align-items:flex-start}
      .result-line code{font-size:10px}
      .foot{padding-top:20px}
    }

    /* Dashboard rebuild: visual layer only; all existing feature markup and API calls stay intact. */
    body{padding:0 28px 72px;background:#f4f7fc;color:#18263d}
    .wrap{max-width:1320px}
    .topbar{margin:0 -28px 30px;padding:0 28px;background:rgba(255,255,255,.94);border-bottom-color:#e9eef6}
    .topbar-inner{max-width:1320px;height:76px;gap:34px}
    .brand{font-size:17px;letter-spacing:-.045em}
    .brand-icon{width:36px;height:36px;flex-basis:36px}
    .nav{gap:29px}
    .nav a{font-size:13px;padding:29px 0 27px}
    .hero{min-height:260px;padding:48px 54px;border:1px solid #dce6f5;border-radius:22px;background:linear-gradient(112deg,#fff 0%,#f7faff 52%,#eaf2ff 100%);box-shadow:0 12px 34px rgba(32,66,120,.055)}
    .hero:before{width:420px;height:420px;right:6%;top:-250px;border-color:#8db3ef38;box-shadow:0 0 0 42px #8db3ef12,0 0 0 86px #8db3ef0b}
    .hero:after{width:330px;height:180px;right:8%;bottom:-110px;opacity:.7}
    .eyebrow{font-size:10px;letter-spacing:.19em}
    h1{font-size:clamp(36px,4.2vw,50px);line-height:1.13;letter-spacing:-.06em;margin:17px 0 14px}
    .hero>p{max-width:650px;font-size:14px;line-height:1.9}
    .status-row{margin-top:25px;gap:10px}
    .pill{padding:9px 13px;font-size:11px}
    .metrics{gap:16px;margin-top:18px}
    .metric-card{padding:23px 24px;border:1px solid #e6ebf3;border-radius:15px;box-shadow:0 5px 18px rgba(26,48,82,.035)}
    .metric-card:after{width:8px;height:8px;right:20px;top:20px}
    .metric-label{font-size:12px;letter-spacing:.01em}
    .metric{font-size:34px;margin:13px 0 6px;letter-spacing:-.06em}
    .metric-note{font-size:11px}
    .shortcuts{margin-top:18px;padding:21px 24px;border-radius:15px}
    .section-heading{margin-bottom:16px}
    .shortcut-grid{grid-template-columns:repeat(6,minmax(0,1fr));gap:12px}
    .shortcut-grid a{padding:13px;border-color:#edf1f7;border-radius:11px;background:#fbfcff}
    .shortcut-grid a>span{width:36px;height:36px;border-radius:10px}
    .shortcut-grid strong{font-size:12px}
    .shortcut-grid small{font-size:10px}
    .grid{gap:17px;margin-top:18px;align-items:start}
    .card{padding:25px 26px;border:1px solid #e7ecf4;border-radius:15px;box-shadow:0 5px 20px rgba(26,48,82,.035);scroll-margin-top:100px}
    .grid>.card:nth-child(1){grid-column:span 5}
    .grid>.card:nth-child(2){grid-column:span 7}
    .grid>.card:nth-child(3),.grid>.card:nth-child(4),.grid>.card:nth-child(5),.grid>.card:nth-child(6),.grid>.card:nth-child(7){grid-column:span 6}
    #virustotal-card{grid-column:span 5}
    h2{font-size:16px;margin-bottom:16px;gap:11px}
    h2:before{height:18px;background:#3978e8}
    h3{margin:21px 0 10px;font-size:13px}
    p,li{font-size:13px;line-height:1.85}
    .muted{font-size:11px}
    pre{padding:15px 16px;border-radius:9px;font-size:11px}
    .package-row{padding:14px 0}
    .foot{padding:32px 0 8px}
    .mobile-dock{display:none}
    @media(max-width:1000px){
      body{padding-left:20px;padding-right:20px}
      .topbar{margin-left:-20px;margin-right:-20px;padding-left:20px;padding-right:20px}
      .topbar-inner{gap:16px}
      .nav{gap:16px}
      .nav a{font-size:12px}
      .shortcut-grid{grid-template-columns:repeat(3,minmax(0,1fr))}
      .grid>.card:nth-child(n){grid-column:span 6}
      .grid>.card.wide{grid-column:1/-1}
      #virustotal-card{grid-column:span 6}
    }
    @media(max-width:700px){
      body{padding:0 14px 92px;background:#f5f7fb}
      .topbar{margin:0 -14px 15px;padding:0 15px}
      .topbar-inner{height:60px;gap:10px}
      .brand{font-size:14px}
      .brand-icon{width:28px;height:28px;flex-basis:28px}
      .hero{min-height:0;padding:28px 22px 25px;border-radius:17px}
      .hero:before{width:280px;height:280px;right:-150px;top:-170px}
      .hero:after{right:-80px;bottom:-110px}
      h1{font-size:31px;line-height:1.2;margin:13px 0 11px}
      .hero>p{font-size:12px;line-height:1.8}
      .status-row{gap:7px;margin-top:16px}
      .pill{padding:7px 9px;font-size:10px}
      .metrics{gap:9px;margin-top:10px}
      .metric-card{padding:15px 14px;border-radius:12px}
      .metric{font-size:25px;margin:8px 0 4px}
      .metric-label{font-size:11px}
      .metric-note{font-size:10px}
      .shortcuts{margin-top:10px;padding:15px;border-radius:13px}
      .shortcut-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
      .shortcut-grid a{padding:10px;border-radius:10px;grid-template-columns:30px 1fr;column-gap:8px}
      .shortcut-grid a>span{width:30px;height:30px;font-size:15px}
      .grid{grid-template-columns:minmax(0,1fr);gap:10px;margin-top:10px}
      .grid>.card:nth-child(n),.grid>.card.wide,#virustotal-card{grid-column:1/-1;padding:18px 17px;border-radius:13px}
      h2{font-size:14px;margin-bottom:12px}
      h3{margin:17px 0 8px}
      p,li{font-size:12px}
      pre{font-size:10px;padding:12px}
      .mobile-dock{position:fixed;z-index:50;left:12px;right:12px;bottom:calc(10px + env(safe-area-inset-bottom));display:grid;grid-template-columns:repeat(4,1fr);gap:4px;padding:8px;border:1px solid #e5eaf2;border-radius:16px;background:rgba(255,255,255,.96);box-shadow:0 8px 30px rgba(20,42,78,.14);backdrop-filter:blur(16px)}
      .mobile-dock a{display:flex;flex-direction:column;align-items:center;gap:3px;padding:5px 2px;color:#718098;font-size:10px;font-weight:650;text-decoration:none}
      .mobile-dock a span{font-size:17px;line-height:1.2}
      .mobile-dock a.active,.mobile-dock a:active,.mobile-dock a:focus{color:#2866d7}
      .foot{padding-top:20px}
    }
    @media(max-width:700px){.visitor-info{align-items:flex-start;flex-direction:column;gap:12px;padding:14px 15px}.visitor-details{justify-content:flex-start;gap:9px 16px}}
    @media(prefers-reduced-motion:reduce){.shortcut-grid a{transition:none}}
    @media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}*,*:before,*:after{transition:none!important}}
  </style>
</head>
<body>
  <main class="wrap">
    <header class="topbar"><div class="topbar-inner"><a class="brand" href="#top"><img class="brand-icon" src="/assets/stats-logo.svg" alt="" width="36" height="36">Stats</a><nav class="nav" id="main-nav"><a class="active" href="#top">概览</a><a href="#download-stats">下载统计</a><a href="#npm-stats">NPM</a><a href="#virustotal">VirusTotal</a><a href="#badge-generator">徽章生成</a><a href="#api-docs">API 文档</a></nav><span class="pill ${statusClass}"><span class="dot"></span>${options.storageOk ? "服务正常" : "存储异常"}</span></div></header>
    <div id="top"></div>
    ${captchaEnabled ? '<section class="card wide" id="esa-captcha-gate"><h2>请先完成人机验证</h2><p>每次打开首页都需要重新验证；验签成功后才会显示首页内容。</p>' + captchaMarkup + '</section><div id="homepage-content" hidden></div><template id="homepage-template">' : '<div id="homepage-content">'}
    <section class="hero">
      <div class="eyebrow">STATS</div>
      <h1>下载数据与文件安全<br>一站掌握。</h1>
      <p>提供多维度下载与安全信息服务：统计 GitHub、CNB 等仓库的下载中转请求，查询 NPM 包下载量，并通过 VirusTotal 查看文件安全检测结果；同时提供徽章和 JSON API，方便在项目与文档中集成。</p>
      <div class="status-row">
        <span class="pill ${statusClass}"><span class="dot"></span>${statusText}</span>
        <span class="pill">运行平台：${platform}</span>
        <span class="pill">当前累计：${total} 次请求</span>
      </div>
    </section>

    <section class="metrics" aria-label="服务概览指标"><article class="metric-card"><div class="metric-label">累计请求</div><div class="metric">${total}</div><div class="metric-note">GET 中转请求</div></article><article class="metric-card"><div class="metric-label">统计仓库</div><div class="metric" id="repository-count">—</div><div class="metric-note">已产生请求的仓库</div></article><article class="metric-card"><div class="metric-label">NPM 包</div><div class="metric">2</div><div class="metric-note">支持 NPM 统计</div></article><article class="metric-card"><div class="metric-label">存储状态</div><div class="metric" style="color:${options.storageOk ? "#16a34a" : "#dc2626"}">${options.storageOk ? "正常" : "异常"}</div><div class="metric-note">${statusText}</div></article></section>

    <section class="card shortcuts" aria-label="功能导航"><div class="section-heading"><h2>功能导航</h2><span class="muted">快速访问服务功能</span></div><div class="shortcut-grid"><a href="#download-stats"><span>⬇</span><strong>下载统计</strong><small>查看仓库请求量</small></a><a href="#npm-stats"><span>▣</span><strong>NPM 下载量</strong><small>统计 NPM 包下载量</small></a><a href="#badge-generator"><span>◇</span><strong>徽章生成</strong><small>生成 README 引用代码</small></a><a href="#virustotal"><span>✓</span><strong>VirusTotal</strong><small>查看文件安全信息</small></a><a href="#leaderboard-body"><span>♜</span><strong>请求排行</strong><small>查看下载排行榜</small></a><a href="#api-docs"><span>⌘</span><strong>API 文档</strong><small>查看接口用法</small></a></div></section>

    <section class="grid">
      <article class="card" id="download-stats">
        <h2>下载统计概览</h2>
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
      <article class="card" id="virustotal-card">
        <h2 id="virustotal">VirusTotal 文件展示</h2>
        <p>通过 CSSNR 的 VirusTotal SVG 徽章服务按 SHA256 获取扫描统计，无需 VirusTotal API Key。接口会缓存成功结果 24 小时；上游暂时不可用时，可回退使用 7 天内的成功缓存。</p>
        <p>JSON 接口：</p>
        <pre>${base}/vt/&lt;sha256&gt;.json</pre>
        <p class="muted">返回恶意 / 可疑 / 未检测数量。上游 Error 404 等异常徽章不会被当成零检测结果。</p>
        <h3>VirusTotal 文件展示量</h3>
        <p class="muted">按 SHA256 统计本站 VT 文件展示请求次数，点击可查看 VirusTotal 官方详情。</p>
        <div id="virustotal-display-list"><div class="package-row"><strong>正在加载 VT 展示量…</strong></div></div>
      </article>
      <article class="card wide" id="badge-generator">
        <h2>README 徽章生成器</h2>
        <p>选择数据类型并填写标识，即可预览徽章并生成 Markdown、HTML、reStructuredText 或 AsciiDoc 代码。所有徽章均使用本站现有数据接口。</p>
        <div class="controls">
          <label for="badge-type">徽章类型</label>
          <select id="badge-type">
            <option value="downloads">下载统计（支持的仓库平台中转请求）</option>
            <option value="npm">NPM 包下载量</option>
            <option value="virustotal">VirusTotal 文件安全</option>
          </select>
          <label for="badge-provider">徽章来源</label>
          <select id="badge-provider">
            <option value="native">本站原生</option>
            <option value="shields">Shields.io</option>
          </select>
          <label for="badge-format">代码格式</label>
          <select id="badge-format">
            <option value="markdown">Markdown</option>
            <option value="html">HTML</option>
            <option value="rst">reStructuredText</option>
            <option value="asciidoc">AsciiDoc</option>
          </select>
        </div>
        <div class="controls">
          <label for="badge-value" id="badge-value-label">仓库地址</label>
          <input class="field" id="badge-value" type="url" autocomplete="url" placeholder="例如 https://github.com/dtapps/release-download-stats">
          <label for="badge-range" id="badge-range-label" hidden>统计范围</label>
          <select id="badge-range" hidden>
            <option value="total">历史累计</option><option value="1d">近 1 天</option><option value="7d">近 7 天</option><option value="30d">近 30 天</option><option value="1y">近 1 年</option><option value="18m">近 18 个月</option>
          </select>
        </div>
        <div class="controls"><button class="action" id="badge-generate" type="button">生成徽章</button><span class="muted" id="badge-status" role="status" aria-live="polite">输入完整仓库地址、NPM 包名或 64 位 SHA256。</span></div>
        <div class="result-box" id="badge-result" hidden>
          <div class="badge-preview"><a id="badge-preview-link" href="#" target="_blank" rel="noopener"><img id="badge-preview-image" alt="徽章预览"></a></div>
          <div class="result-line"><strong>徽章图片 URL</strong><button class="copy" type="button" data-copy="badge-image-url">复制 URL</button></div>
          <pre id="badge-image-url"></pre>
          <div class="result-line"><strong>引用代码</strong><button class="copy" type="button" data-copy="badge-code">复制代码</button></div>
          <pre id="badge-code"></pre>
        </div>
        <p class="muted">说明：本站下载统计记录的是经过本站中转的 GET 请求，不等于 GitHub/CNB 官方 Release 下载量。NPM 的 Shields.io 徽章支持累计、近 7 天和近 30 天；VirusTotal 数据通过 Shields.io endpoint 展示。</p>
      </article>
      ${requestExplorer}

      <article class="card wide" id="api-docs">
        <h2>统计规则与 API 文档</h2>
        <ul>
          <li>下载量只统计经过本服务中转地址的 GET 请求；HEAD 不增加下载量，但会进入最近请求记录。</li>
          <li>NPM 和 VT 的 GET / HEAD 请求均进入最近请求记录；VT 展示量按 SHA256 累计。</li>
          <li>直接访问 GitHub/CNB 等源站不会计入本站统计。</li>
          <li>计数是请求次数，不等于下载成功次数；重复请求、重试和机器人请求也会累计。</li>
          <li>存储连接状态：<strong>${statusText}</strong>。若显示异常，请打开 <a href="${base}/health">健康检查</a> 查看状态，再检查平台绑定和运行日志。</li>
          <li>存储实现：${platform}。</li>
        </ul>
      </article>
    </section>
    ${visitorInfoMarkup}
    <footer class="foot">Stats · 自统计下载中转服务</footer>
    <nav class="mobile-dock" aria-label="快捷导航"><a href="#top"><span>⌂</span>概览</a><a href="#download-stats"><span>↧</span>统计</a><a href="#npm-stats"><span>▣</span>NPM</a><a href="#virustotal"><span>◉</span>安全</a><a href="#badge-generator"><span>◇</span>徽章</a><a href="#api-docs"><span>⌘</span>文档</a></nav>
    ${captchaEnabled ? '</template>' : '</div>'}
  </main>
  <script>
    const escapeCell = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
    const formatTime = (value) => value ? new Date(value).toLocaleString("zh-CN", {year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:false}) : "—";
    const visitorIpEndpoint = ${visitorIpEndpointJson};
    const visitorIpPlatform = ${JSON.stringify(visitorIpPlatform)};
    async function loadVisitorInfo() {
      if (!visitorIpEndpoint) return;
      const status = document.getElementById("visitor-status");
      const ipElement = document.getElementById("visitor-ip");
      const locationElement = document.getElementById("visitor-location");
      const ispElement = document.getElementById("visitor-isp");
      if (!status || !ipElement || !locationElement || !ispElement) return;
      try {
        const response = await fetch(visitorIpEndpoint, {cache:"no-store", headers:{accept:"application/json"}});
        if (!response.ok) throw new Error("HTTP " + response.status);
        const data = await response.json();
        let ip = data.clientIP || "";
        let location = "";
        let isp = "";
        if (visitorIpPlatform === "cloudflare") {
          const cf = data.cf || {};
          location = [cf.country, cf.region, cf.city].filter(Boolean).join(" · ");
          isp = cf.asOrganization || "";
        } else if (visitorIpPlatform === "edgeone") {
          const geo = (data.eo || {}).geo || {};
          ip = ip || (data.eo || {}).clientIp || "";
          location = [geo.countryName || geo.countryCodeAlpha2, geo.regionName, geo.cityName].filter(value => value && value !== "Unknown").join(" · ");
          isp = geo.cisp || "";
        } else {
          const esa = data.esa || {};
          ip = ip || esa.remote_addr || "";
          location = [esa.ip_country_en || esa.ip_country_id, esa.ip_region_en, esa.ip_city_en].filter(value => value && value !== "XX").join(" · ");
          isp = esa.ip_isp_en || "";
        }
        if (!ip) throw new Error("响应中没有访客 IP");
        ipElement.textContent = ip;
        locationElement.textContent = location || "未知";
        ispElement.textContent = isp || "未知";
        status.textContent = "获取成功";
      } catch (error) {
        status.textContent = "获取失败：" + (error && error.message ? error.message : String(error));
      }
    }
    loadVisitorInfo();
    async function loadLeaderboard() {
      const body = document.getElementById("leaderboard-list");
      if (!body) return;
      body.innerHTML = '<div class="package-row"><strong>正在加载下载排行榜…</strong></div>';
      try {
        const period = document.getElementById("leaderboard-period").value;
        const response = await fetch("/leaderboard?period=" + encodeURIComponent(period) + "&limit=10", {cache:"no-store"});
        if (!response.ok) throw new Error("HTTP " + response.status);
        const data = await response.json();
        const allowedHosts = new Set(["github.com", "cnb.cool", "gitea.com", "gitlab.com", "gitee.com", "gitcode.com"]);
        const platformNames = {"github.com":"GitHub","cnb.cool":"CNB","gitea.com":"Gitea","gitlab.com":"GitLab","gitee.com":"Gitee","gitcode.com":"GitCode"};
        body.innerHTML = data.items.length ? data.items.map(item => {
          const repository = String(item.repository || "");
          const platform = String(item.platform || "").toLowerCase();
          const validRepository = allowedHosts.has(platform) && /^\\/[a-zA-Z0-9_.-]+\\/[a-zA-Z0-9_.-]+$/.test(repository);
          const safeRepository = escapeCell(repository);
          const target = validRepository
            ? '<a href="https://' + escapeCell(platform + repository) + '" target="_blank" rel="noopener">查看 ↗</a>'
            : '<span class="muted">不可用</span>';
          const logo = allowedHosts.has(platform) ? '/assets/platform-' + platformNames[platform].toLowerCase() + '.svg' : '/assets/stats-logo.svg';
          return '<div class="package-row"><img src="' + logo + '" alt="' + escapeCell(platformNames[platform] || platform) + '" width="30" height="30" loading="lazy"><div class="row-content"><strong>' + safeRepository + '</strong><small>' + new Intl.NumberFormat().format(Number(item.request_count || 0)) + ' 次下载请求</small></div>' + target + '</div>';
        }).join("") : '<p class="muted">暂无下载数据</p>';
      } catch (error) { body.innerHTML = '<p class="muted">下载排行榜加载失败：'+escapeCell(error.message)+'</p>'; }
    }
    async function loadVirusTotalDisplay() {
      const list = document.getElementById("virustotal-display-list");
      if (!list) return;
      try {
        const response = await fetch("/virustotal-display.json", {cache:"no-store"});
        if (!response.ok) throw new Error("HTTP " + response.status);
        const data = await response.json();
        const items = Array.isArray(data.items) ? data.items : [];
        list.innerHTML = items.length ? items.map(item => {
          const hash = String(item.sha256 || "");
          if (!/^[a-f0-9]{64}$/i.test(hash)) return "";
          return '<div class="package-row"><img src="/assets/virustotal.svg" alt="VirusTotal" width="30" height="30" loading="lazy"><div class="row-content"><strong><code title="' + escapeCell(hash) + '">' + escapeCell(hash.slice(0, 12)) + '…</code></strong><small>' + new Intl.NumberFormat().format(Number(item.displays || 0)) + ' 次展示</small></div><a href="https://www.virustotal.com/gui/file/' + encodeURIComponent(hash) + '" target="_blank" rel="noopener">查看 ↗</a></div>';
        }).join("") || '<p class="muted">暂无 VT 展示记录</p>' : '<p class="muted">暂无 VT 展示记录</p>';
      } catch (error) {
        list.innerHTML = '<p class="muted">VT 展示量暂时无法加载：' + escapeCell(error.message) + '</p>';
      }
    }
    async function loadHistory() {
      const body = document.getElementById("history-body");
      body.innerHTML = '<tr><td colspan="3">正在加载…</td></tr>';
      try {
        const response = await fetch("/history?limit=50", {cache:"no-store"});
        if (!response.ok) throw new Error("HTTP " + response.status);
        const data = await response.json();
        body.innerHTML = data.items.length ? data.items.map(item => {
          const rawService = item.service || (item.platform === "npm" ? "NPM" : item.platform === "virustotal" ? "VT" : "下载");
          const service = rawService === "npm" ? "NPM" : rawService === "virustotal" ? "VT" : rawService === "download" ? "下载" : rawService;
          const path = item.path || (service === "下载" ? "/https://" + item.platform + (item.file || "") : item.file || "");
          return '<tr><td>' + escapeCell(formatTime(item.time)) + '</td><td>' + escapeCell(service) + '</td><td><code>' + escapeCell(path) + '</code></td></tr>';
        }).join("") : '<tr><td colspan="3" class="empty">暂无请求记录（新版本部署后才开始记录）</td></tr>';
      } catch (error) { body.innerHTML = '<tr><td colspan="3">加载失败：'+escapeCell(error.message)+'</td></tr>'; }
    }
    async function refreshStats() {
      const tasks = [loadLeaderboard(), loadVirusTotalDisplay()];
      const history = document.getElementById("history-details");
      if (history && history.open) tasks.push(loadHistory());
      await Promise.all(tasks);
    }
    function initStats() {
      if (!document.getElementById("leaderboard-period")) return;
      document.getElementById("leaderboard-period").addEventListener("change", loadLeaderboard);
      document.getElementById("refresh-stats").addEventListener("click", refreshStats);
      const history = document.getElementById("history-details");
      if (history && !history.dataset.bound) {
        history.dataset.bound = "1";
        history.addEventListener("toggle", function () { if (history.open) loadHistory(); });
      }
      refreshStats();
    }
    document.addEventListener("homepage-unlocked", initStats);
    document.addEventListener("homepage-unlocked", loadVisitorInfo);
    initStats();
  </script>
  ${captchaScripts}
  <script>
    (function () {
      function initHomepageTools() {
        const navigationLinks = Array.from(document.querySelectorAll("#main-nav a, .mobile-dock a"));
        function setActiveNavigation(href) {
          navigationLinks.forEach(function (link) {
            const active = link.getAttribute("href") === href;
            link.classList.toggle("active", active);
            if (active) link.setAttribute("aria-current", "page");
            else link.removeAttribute("aria-current");
          });
        }
        const navigationTargets = Array.from(new Set(navigationLinks.map(function (link) {
          return link.getAttribute("href");
        }))).map(function (href) {
          return { href: href, section: href && href.charAt(0) === "#" ? document.getElementById(href.slice(1)) : null };
        }).filter(function (target) {
          return target.section;
        }).sort(function (a, b) {
          return a.section.offsetTop - b.section.offsetTop;
        });
        let pendingNavigationHref = null;
        let scrollEndTimer = null;
        function updateActiveNavigation() {
          if (pendingNavigationHref) return;
          let currentHref = "#top";
          const marker = window.scrollY + 140;
          navigationTargets.forEach(function (target) {
            if (target.section.getBoundingClientRect().top + window.scrollY <= marker) currentHref = target.href;
          });
          setActiveNavigation(currentHref);
        }
        function finishNavigation() {
          if (!pendingNavigationHref) return;
          pendingNavigationHref = null;
          if (scrollEndTimer !== null) {
            window.clearTimeout(scrollEndTimer);
            scrollEndTimer = null;
          }
          // Keep the clicked item active after programmatic scrolling finishes.
          // Recomputing here can immediately override the user's explicit selection.
        }
        if (navigationLinks.length && !document.documentElement.dataset.navigationBound) {
          document.documentElement.dataset.navigationBound = "1";
          navigationLinks.forEach(function (link) {
            link.addEventListener("click", function () {
              if (!link.hash) return;
              pendingNavigationHref = link.hash;
              setActiveNavigation(pendingNavigationHref);
              if (scrollEndTimer !== null) window.clearTimeout(scrollEndTimer);
              scrollEndTimer = window.setTimeout(finishNavigation, 1200);
            });
          });
          window.addEventListener("scroll", function () {
            if (pendingNavigationHref) {
              if (scrollEndTimer !== null) window.clearTimeout(scrollEndTimer);
              scrollEndTimer = window.setTimeout(finishNavigation, 250);
              return;
            }
            updateActiveNavigation();
          }, { passive: true });
          window.addEventListener("scrollend", finishNavigation);
          window.addEventListener("hashchange", updateActiveNavigation);
          window.addEventListener("resize", updateActiveNavigation);
          updateActiveNavigation();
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
              return '<div class="package-row"><img src="/assets/npm.svg" alt="NPM" width="30" height="30" loading="lazy"><div style="flex:1;min-width:0"><strong>' + item.name + '</strong><small>' + new Intl.NumberFormat().format(count) + ' 次 · 历史累计</small></div><a href="https://www.npmjs.com/package/' + encodeURIComponent(item.name).replace(/%2F/g,"/") + '" target="_blank" rel="noopener">查看 ↗</a></div>';
            }).join("");
          }).catch(function () { npmList.innerHTML = '<p class="muted">NPM 统计暂时无法加载，请稍后重试或直接访问 <a href="/npm/@dtapp/ci-templates?format=json">JSON 接口</a>。</p>'; });
        }
        const badgeType = document.getElementById("badge-type");
        const badgeValue = document.getElementById("badge-value");
        const badgeRange = document.getElementById("badge-range");
        const badgeFormat = document.getElementById("badge-format");
        const badgeProvider = document.getElementById("badge-provider");
        const badgeResult = document.getElementById("badge-result");
        let generatedBadge = null;
        function updateBadgeFields() {
          if (!badgeType) return;
          const type = badgeType.value;
          const isDownloads = type === "downloads";
          const isNpm = type === "npm";
          const provider = badgeProvider ? badgeProvider.value : "native";
          if (badgeProvider) badgeProvider.disabled = type === "virustotal";
          if (badgeProvider && type === "virustotal") badgeProvider.value = "shields";
          document.getElementById("badge-range-label").hidden = !isNpm;
          badgeRange.hidden = !isNpm;
          document.getElementById("badge-value-label").textContent = isDownloads ? "仓库地址" : isNpm ? "NPM 包名" : "SHA256";
          badgeValue.placeholder = isDownloads ? "例如 https://github.com/dtapps/release-download-stats" : isNpm ? "例如 vue 或 @scope/package" : "输入 64 位 SHA256";
          badgeValue.inputMode = isNpm ? "text" : "text";
          if (generatedBadge) badgeResult.hidden = true;
          const status = document.getElementById("badge-status");
          if (status && type === "virustotal") status.textContent = "VirusTotal 使用 Shields.io endpoint 展示本站提供的 JSON 数据。";
          else if (status) status.textContent = provider === "shields" && isNpm ? "Shields.io 的 NPM 徽章支持累计、近 7 天和近 30 天。" : "可选择本站原生徽章或 Shields.io 样式。";
        }
        function renderBadgeCode() {
          if (!generatedBadge || !badgeFormat) return;
          const image = generatedBadge.image;
          const target = generatedBadge.target;
          const alt = generatedBadge.alt;
          let code;
          if (badgeFormat.value === "html") {
            code = '<a href="' + target + '"><img src="' + image + '" alt="' + alt + '"></a>';
          } else if (badgeFormat.value === "rst") {
            code = '.. image:: ' + image + '\\n   :target: ' + target + '\\n   :alt: ' + alt;
          } else if (badgeFormat.value === "asciidoc") {
            code = 'image:' + image + '[' + alt + ',link=' + target + ']';
          } else {
            code = '[![' + alt + '](' + image + ')](' + target + ')';
          }
          document.getElementById("badge-code").textContent = code;
        }
        function generateBadge() {
          if (!badgeType || !badgeValue) return;
          const type = badgeType.value;
          const value = badgeValue.value.trim();
          const origin = location.origin;
          const provider = badgeProvider ? badgeProvider.value : "native";
          let image = "";
          let target = "";
          let alt = "";
          if (type === "virustotal") {
            if (!/^[a-f0-9]{64}$/i.test(value)) {
              document.getElementById("badge-status").textContent = "SHA256 必须是 64 位十六进制字符串。";
              badgeResult.hidden = true;
              return;
            }
            const hash = value.toLowerCase();
            image = "https://img.shields.io/endpoint?url=" + encodeURIComponent(origin + "/vt/" + hash + ".json");
            target = "https://www.virustotal.com/gui/file/" + hash;
            alt = "VirusTotal";
          } else if (type === "npm") {
            const validPackage = /^(?:@[a-z0-9][a-z0-9._~-]*\\/)?[a-z0-9][a-z0-9._~-]*$/i.test(value) && value.length <= 214 && !value.includes("..");
            if (!validPackage || (value.startsWith("@") && value.split("/").length !== 2)) {
              document.getElementById("badge-status").textContent = "请输入有效的 NPM 包名，例如 vue 或 @scope/package。";
              badgeResult.hidden = true;
              return;
            }
            const packagePath = value.split("/").map(encodeURIComponent).join("/");
            const range = badgeRange.value;
            if (provider === "shields") {
              const shieldsRange = {"total":"dt","7d":"dw","30d":"dm"}[range];
              if (!shieldsRange) {
                document.getElementById("badge-status").textContent = "Shields.io 的 NPM 徽章仅支持历史累计、近 7 天和近 30 天，请调整统计范围。";
                badgeResult.hidden = true;
                return;
              }
              image = "https://img.shields.io/npm/" + shieldsRange + "/" + packagePath;
            } else {
              image = origin + "/npm/" + packagePath + "?range=" + encodeURIComponent(range);
            }
            target = "https://www.npmjs.com/package/" + value.split("/").map(encodeURIComponent).join("/");
            alt = "NPM downloads";
          } else {
            const supportedHosts = new Set(["github.com", "cnb.cool", "gitea.com", "gitlab.com", "gitee.com", "gitcode.com"]);
            let repositoryUrl;
            try {
              repositoryUrl = new URL(value);
            } catch {
              document.getElementById("badge-status").textContent = "请输入完整的 HTTPS 仓库地址。";
              badgeResult.hidden = true;
              return;
            }
            const host = repositoryUrl.hostname.toLowerCase();
            const parts = repositoryUrl.pathname.split("/").filter(Boolean);
            let owner = "";
            let name = "";
            try {
              owner = decodeURIComponent(parts[0] || "");
              name = decodeURIComponent(parts[1] || "").replace(/\\.git$/i, "");
            } catch {
              // Invalid percent-encoding is rejected below.
            }
            if (repositoryUrl.protocol !== "https:" || repositoryUrl.username || repositoryUrl.password || repositoryUrl.port ||
                !supportedHosts.has(host) || !owner || !name || owner === "." || owner === ".." ||
                name === "." || name === ".." || /[\\/\\\\]/.test(owner + name)) {
              document.getElementById("badge-status").textContent = "仓库地址无效，支持 GitHub、CNB、Gitea、GitLab、Gitee 和 GitCode 的 HTTPS 仓库地址。";
              badgeResult.hidden = true;
              return;
            }
            const encodedRepo = [owner, name].map(encodeURIComponent).join("/");
            const repositoryPath = "/" + encodedRepo;
            image = provider === "shields"
              ? "https://img.shields.io/endpoint?url=" + encodeURIComponent(origin + "/shields.json?platform=" + encodeURIComponent(host) + "&repository=" + encodeURIComponent(repositoryPath))
              : origin + "/badge/" + host + "/" + encodedRepo;
            target = "https://" + host + "/" + encodedRepo;
            const platformNames = { "github.com": "GitHub", "cnb.cool": "CNB", "gitea.com": "Gitea", "gitlab.com": "GitLab", "gitee.com": "Gitee", "gitcode.com": "GitCode" };
            alt = platformNames[host] + " downloads";
          }
          generatedBadge = { image:image, target:target, alt:alt };
          document.getElementById("badge-preview-image").src = image;
          document.getElementById("badge-preview-image").alt = alt;
          document.getElementById("badge-preview-link").href = target;
          document.getElementById("badge-image-url").textContent = image;
          renderBadgeCode();
          badgeResult.hidden = false;
          document.getElementById("badge-status").textContent = "徽章代码已生成。";
        }
        if (badgeType && !badgeType.dataset.bound) {
          badgeType.dataset.bound = "1";
          badgeType.addEventListener("change", updateBadgeFields);
          badgeFormat.addEventListener("change", renderBadgeCode);
          if (badgeProvider) badgeProvider.addEventListener("change", function () { if (generatedBadge) badgeResult.hidden = true; });
          document.getElementById("badge-generate").addEventListener("click", generateBadge);
          badgeValue.addEventListener("keydown", function (event) { if (event.key === "Enter") generateBadge(); });
          updateBadgeFields();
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
