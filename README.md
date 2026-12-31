# Release Download Stats

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/dtapps/release-download-stats)

一个支持 **Cloudflare Workers + D1、EdgeOne Pages + Blob、阿里云 ESA + EdgeKV** 的下载中转与自统计徽章服务。三种适配器都统计经过本服务的 GET 中转请求，不查询 GitHub Releases 或 CNB 的官方下载量；无需预先登记仓库。

点击上方 **Deploy to Cloudflare** 按钮，可以将项目复制到自己的 GitHub 账户，并通过 Cloudflare 部署 Worker 和创建所需的 D1 数据库。`wrangler.jsonc` 使用不带 `database_id` 的 D1 绑定，由 Wrangler 自动创建资源；部署脚本先部署以确保数据库资源已创建，再应用 D1 migrations，最后重新部署。Worker 还会在统计查询和下载计数前幂等创建所需表和索引，避免部署平台跳过 migrations 时统计直接失效。


## 首页与服务检查

部署完成后直接打开服务域名根路径 `/`，会显示服务说明、当前累计中转请求数、下载中转链接格式、徽章和 JSON 接口用法，以及当前平台的统计存储状态。

- `/`：使用说明和实时存储检查页面。
- `/health`：JSON 健康检查；存储不可用时返回 HTTP 503。
- `/total`：总请求数徽章。

首页显示存储连接状态正常，代表当前请求成功读取了统计存储；新服务显示 0 次是正常的。下载统计只累计经过本服务中转的 GET 请求。

### 首页访客 IP 信息（可选）

首页底部可以显示当前访客的 IP、地理位置和网络运营商信息。此功能默认关闭；需要在部署平台配置环境变量 `VISITOR_IP_API_URL`，值为对应平台的 IP 信息 JSON 接口完整地址：

| 部署平台 | `VISITOR_IP_API_URL` 示例 |
| --- | --- |
| Cloudflare Workers | `https://cf-ip.dtapp.net/` |
| EdgeOne Pages | `https://eo-ip.dtapp.net/` |
| 阿里云 ESA | `https://esa-ip.dtapp.net/` |

三个接口的 JSON 字段结构不同，首页会根据当前运行平台分别解析。程序会自动为配置的地址添加 `debug=true` 参数以获取完整地理位置和运营商字段，因此环境变量只需配置域名地址，无需手动添加该参数。变量未配置或为空时，首页不会请求 IP 信息接口，也不会显示访客信息。配置后需要重新部署或使环境变量生效。浏览器会直接请求该地址，因此该 IP 信息接口必须允许当前首页域名跨域访问（CORS）。

## 排行榜与最近请求记录（Cloudflare D1）

新版本提供两个公开 JSON 接口，并在首页显示排行榜和最近 50 条请求记录：

- `/leaderboard?period=all&limit=10`：累计排行榜。
- `/leaderboard?period=today&limit=10`：近 24 小时排行榜。
- `/leaderboard?period=7d&limit=10`：近 7 天排行榜。
- `/leaderboard?period=30d&limit=10`：近 30 天排行榜。
- `/history?limit=50&offset=0`：最近请求记录，支持 `platform` 和 `repository` 筛选。

历史记录只从启用新版本后开始累积，既有累计统计无法还原成逐条历史。记录只包含时间、平台、仓库、源文件路径、方法和中转响应状态，不记录 IP、Cookie 或请求头。状态码 302 代表本服务已重定向到源站，不代表文件最终下载成功。排行榜的累计值来自既有累计表，时间范围排行榜根据新历史表计算，因此近 24 小时、7 天和 30 天数据只覆盖历史表启用后的请求。

## Shields.io 动态徽章

提供兼容 Shields.io Dynamic JSON Badge 的 `/shields.json` 接口，返回 `schemaVersion`、`label`、`message` 和 `color`。默认显示全站累计中转 GET 请求数；只自定义该 Shields.io 徽章，不改变原有徽章接口。

在 Markdown 中使用：

```md
![下载请求数](https://img.shields.io/endpoint?url=https%3A%2F%2Fdownload.example.com%2Fshields.json)
```

自定义中文标签和颜色：

```md
![下载请求数](https://img.shields.io/endpoint?url=https%3A%2F%2Fdownload.example.com%2Fshields.json%3Flabel%3D%25E4%25B8%258B%25E8%25BD%25BD%25E8%25AF%25B7%25E6%25B1%2582%25E6%2595%25B0%26color%3D%2523409EFF)
```

也可以直接访问 `https://download.example.com/shields.json?label=Downloads&color=brightgreen` 查看 JSON。支持 `label` 中文/英文文本，以及 Shields.io 颜色名称或 `#RGB` / `#RRGGBB` 格式；无效颜色会回退到 `blue`。

### VirusTotal SHA256 动态徽章

本服务还提供 VirusTotal 扫描结果 JSON 接口。它通过 CSSNR 的 VirusTotal SVG 徽章服务按 SHA256 获取扫描结果，再解析徽章中的恶意、可疑和未检测数量；不需要配置 VirusTotal API Key。

接口格式：

```text
https://你的域名/vt/<sha256>.json
```

例如，使用 Shields.io Dynamic JSON Badge：

```md
![VirusTotal](https://img.shields.io/endpoint?url=https%3A%2F%2F你的域名%2Fvt%2F<sha256>.json)
```

JSON 响应包含 Shields.io 所需的 `schemaVersion`、`label`、`message`、`color`，并额外提供 `malicious`、`suspicious`、`undetected`、`sha256` 和 `fetchedAt` 字段。徽章的 message 格式为 `恶意数/可疑数/未检测数`。

缓存策略：

- 默认成功缓存有效期为 7 天；缓存过期后会从 CSSNR 获取 SVG 并解析。
- CSSNR 暂时不可用时，默认额外允许回退使用 7 天内的旧成功结果；失败响应不会覆盖成功缓存。
- 两个周期都可通过环境变量独立调整，单位为小时：

| 环境变量 | 默认值 | 说明 |
| --- | ---: | --- |
| `VT_CACHE_TTL_HOURS` | `168` | 成功结果的正常缓存有效期 |
| `VT_STALE_TTL_HOURS` | `168` | 正常缓存过期后，允许使用旧成功结果的额外时间 |

例如设置为 `24` 表示 1 天，`72` 表示 3 天，`168` 表示 7 天。默认配置下，成功结果缓存 7 天；上游刷新失败时，最多可使用总年龄不超过 14 天的旧结果。未设置、非正数或超过 87600 小时的值会回退到默认值。Cloudflare Workers、EdgeOne Pages 和阿里云 ESA 使用相同的变量名；在对应平台配置后，需要重新部署使变量生效。
- 上游返回 `Error 404` 等非统计 SVG 时视为失败，不会误报为 `0/0/0`。
- 路径只接受 64 位 SHA256，不能传入任意上游 URL。

该接口按需刷新：缓存有效期内直接读取持久化结果，不会每次请求都访问 CSSNR。

### NPM 包下载量徽章

本服务支持通过 NPM 官方 Downloads API 查询公开包的下载量，并使用现有徽章渲染器生成 SVG。此功能与 Release 下载中转计数相互独立，不会改变现有统计口径。

接口格式：

```text
https://你的域名/npm/<package>
https://你的域名/npm/<package>?format=json
```

Scoped Package 使用 scope 和包名两个路径段，例如：

```text
https://你的域名/npm/@dtapps/kai-swiftbridge
https://你的域名/npm/@dtapps/kai-swiftbridge?format=json
```

支持的 `range` 参数：

| 参数 | 统计范围 |
| --- | --- |
| `1d` | 最近一个可用统计日 |
| `7d` | 最近 7 个可用统计日 |
| `30d` | 最近 30 个可用统计日 |
| `1y` | 最近 365 个可用统计日 |
| `18m` | 最近 18 个月 |
| `total` | NPM API 自 2015-01-10 起可查询的历史累计量（默认） |

例如：

```text
https://你的域名/npm/@dtapps/kai-swiftbridge?range=18m
https://你的域名/npm/@dtapps/kai-swiftbridge?range=total&format=json
```

也支持 Shields.io Dynamic JSON Badge 的自定义参数：`label` 和 `color`。徽章默认使用 `npm total downloads` 标签及绿色；颜色支持 `blue`、`brightgreen`、`green`、`yellow`、`orange`、`red`、`grey`。

首次请求 `total` 时，服务会将 2015-01-10 至最新可用日期拆成不超过 540 天的区间，逐段调用 NPM Point API 并保存结果。之后只需更新当前未完成区间；完整历史区间会缓存 365 天，当前区间缓存 24 小时。无需定时任务。若 NPM 上游暂时不可用，在缓存仍处于 7 天回退窗口内时会返回旧数据，并在 JSON 中标记 `stale: true`。

各平台复用现有存储：Cloudflare D1、EdgeOne Blob、阿里云 ESA EdgeKV。ESA 会将内部缓存键哈希为 EdgeKV 支持的键名。Cloudflare 会应用 `0003_npm_download_cache.sql` migration，同时 Worker 在请求时也会幂等确保表存在。

**统计限制：** NPM 官方数据最早从 2015-01-10 开始提供；因此 `total` 表示该日期以来的历史累计，不代表包发布以来或 NPM 全平台的绝对全历史。NPM API 单次查询最多支持 18 个月，服务通过多个不超过 540 天的日期区间组合累计；Scoped Package 不使用 bulk 查询。首次累计回填会产生多次上游请求，后续请求使用持久化缓存。

官方文档：[NPM Downloads API](https://github.com/npm/registry/blob/main/docs/download-counts.md)。

### NPM / VirusTotal 服务访问统计

部署启用本功能后，可通过以下只读接口查看 NPM 与 VirusTotal 端点的累计访问统计：

```text
GET https://你的域名/service-stats.json
```

- `npm.requests`：本站 NPM 统计端点累计请求次数；`successful` / `failed` 分别表示成功和失败请求。
- `npm.uniqueItems`：成功查询过的不同包数量；`npm.packages` 提供当前首页维护的两个 NPM 包各自的请求次数。
- `virustotal.requests`：本站 VT JSON 端点累计查询次数，缓存命中也会计数。
- `virustotal.uniqueItems`：查询过的不同 SHA256 数量。
- `virustotal.malicious`、`suspicious`、`undetected`：已记录 SHA256 的最新成功扫描结果汇总；同一 SHA256 刷新结果时会更新汇总，而不是重复累加。

这些数据从部署启用统计的版本开始累计，无法补回此前没有记录的请求。统计不会保存 IP、Cookie 或原始文件内容。Cloudflare D1 使用原子计数；EdgeOne Blob 与 ESA EdgeKV 使用分片计数以降低并发覆盖风险，但由于平台 KV 接口不提供原子递增，高并发时统计值可能存在少量误差。

### 单仓库 Shields.io 徽章

在 `/shields.json` 上同时传入 `platform` 和 `repository`，即可只显示指定仓库的中转请求数。平台必须是 `github.com`、`cnb.cool`、`gitea.com`、`gitlab.com`、`gitee.com` 或 `gitcode.com`；仓库格式为 `/owner/repo`（CNB 等平台的 namespace/repo 同样适用）。

例如，分别显示 GitHub 仓库 `dtapps/certflow` 和 CNB 仓库 `dtapp/certflow` 的请求数：

```md
![GitHub certflow 下载请求数](https://img.shields.io/endpoint?url=https%3A%2F%2Fdownload.example.com%2Fshields.json%3Fplatform%3Dgithub.com%26repository%3D%252Fdtapps%252Fcertflow)\n![CNB certflow 下载请求数](https://img.shields.io/endpoint?url=https%3A%2F%2Fdownload.example.com%2Fshields.json%3Fplatform%3Dcnb.cool%26repository%3D%252Fdtapp%252Fcertflow)
```

JSON 原始接口：

```text
https://download.example.com/shields.json?platform=github.com&repository=%2Fdtapps%2Fcertflow\nhttps://download.example.com/shields.json?platform=cnb.cool&repository=%2Fdtapp%2Fcertflow
```

不传这两个参数时仍然返回全站总数；只传其中一个或格式不合法时返回 HTTP 400。单仓库计数同样只统计经过本服务中转的 GET 请求。

## 原理

- 下载中转请求格式：`https://你的域名/https://github.com/owner/repo/releases/download/v1.0.0/file.zip`
- 只允许配置在代码中的 HTTPS 来源主机：`github.com`、`cnb.cool`、`gitea.com`、`gitlab.com`、`gitee.com`、`gitcode.com`。
- 每次 GET 请求将仓库和文件计数写入当前平台的统计存储，然后 302 跳转到源站。
- HEAD 请求只跳转，不累计。
- 仓库计数以来源主机和仓库路径为键，首次访问时自动创建记录；无需 `REPOSITORIES`、GitHub Token 或 CNB Token。
- 徽章和 JSON 接口直接查询本服务的统计存储，显示的是**经过此中转服务的 GET 请求数**，不是上游平台的下载量，也不能保证文件最终下载完成。
- 直接访问源站的下载不会计入统计。

## 徽章与统计接口

假设部署域名为 `download.example.com`：

| URL | 说明 |
| --- | --- |
| `/badge/github.com/owner/repo` | GitHub 仓库自统计徽章 |
| `/stats/github.com/owner/repo.json` | GitHub 仓库统计 JSON |
| `/badge/cnb.cool/namespace/repo` | CNB 仓库自统计徽章 |
| `/stats/cnb.cool/namespace/repo.json` | CNB 仓库统计 JSON |
| `/total` 或 `/` | 所有仓库累计中转请求数（`/` 返回首页） |
| `/health` | 健康检查 |
| `/_stats/repositories` | 私有仓库统计列表 |
| `/_stats/files` | 私有文件统计列表 |

README 徽章示例：

```md
![下载请求数](https://download.example.com/badge/github.com/dtapps/fnmusic-sync)
```

文件下载地址示例：

```text
https://download.example.com/https://github.com/dtapps/fnmusic-sync/releases/download/v1.0.0/fnmusic-sync.zip
```

仓库路径由中转 URL 自动识别，无需在配置文件中登记仓库。统计接口路径中的主机和仓库名应与中转源 URL 一致。文件身份使用源站主机名和路径；查询参数不参与计数键，但会保留在跳转 URL 中。

## Cloudflare 部署

### 一键部署（推荐）

1. 点击本页顶部的 **Deploy to Cloudflare** 按钮。
2. 按页面提示授权 GitHub 并选择项目和资源配置。
3. 启动部署。部署脚本先运行 `wrangler deploy` 创建资源，再执行 `wrangler d1 migrations apply DB --remote` 初始化表，最后重新部署 Worker。
4. 即使部署平台跳过 migrations，Worker 也会在第一次统计查询或下载计数时尝试创建所需表和索引。
5. 部署完成后，可在 Cloudflare Workers 控制台为 Worker 绑定自定义域名。

默认不需要设置 `STATS_TOKEN`；未设置时，私有统计接口会拒绝访问，但下载中转、徽章、总计和健康检查不受影响。

### 手动部署教程（连接已有 GitHub 仓库）

如果不想点击 Deploy 按钮创建一份新的 GitHub 仓库，可以在 Cloudflare 直接连接你已有的仓库。

<details>
<summary>方式 A：Cloudflare Dashboard 连接 Git 仓库</summary>


1. 打开 Cloudflare Dashboard → **Workers & Pages** → **Create**，选择连接 Git 仓库的选项。
2. 授权 GitHub，并选择你已有的 `release-download-stats` 仓库（或你自己的 fork）。
3. 在构建设置中使用：
   - **Build command**：`npm run typecheck && npm test`
   - **Deploy command**：`npm run deploy`（不要再把 `npm run deploy` 填到 Build command；它负责部署 Worker 和执行 D1 migrations）
   - **Root directory**：仓库根目录（留空或填写 `/`，按界面要求）
   - **Build output directory**：Worker 项目不需要静态站点输出目录；如果界面没有此项，直接忽略。
4. 确认仓库根目录的 `wrangler.jsonc` 中包含 `DB` 绑定，且不要手动填写虚假的 `database_id`。本项目要求 Wrangler `4.45.0` 或更新版本，首次部署时会根据 `database_name` 自动创建 D1 资源。
5. 启动部署。项目的 `npm run deploy` 会按顺序执行：部署 Worker 并创建资源 → 应用 D1 migrations → 再部署 Worker。
6. 保存 Git 集成后，Cloudflare Workers Builds 会监听所选生产分支；之后向该分支推送新提交会自动构建并部署。可在 Worker 的 **Settings → Builds** 查看连接的仓库、生产分支和构建历史。
7. 部署完成后，在 Worker 的 **Settings → Domains & Routes** 中添加你的域名，例如 `download.example.com`。
8. 验证：
   - 打开 `https://你的域名/health`，应返回 `{"ok": true}`。
   - 打开 `https://你的域名/stats/cnb.cool/dtapp/fnmusic-sync.json`，应返回统计 JSON，而不是 `Stats query failed`。

> 注意：如果你的 Cloudflare 构建环境不允许运行 Wrangler 部署命令，使用下面的 CLI 方式。不要把 Build output directory 填成 `dist`，也不要把本项目当成 Pages 静态站点部署。

</details>

<details>
<summary>方式 B：命令行手动部署（推荐用于排错）</summary>


需要本机安装 Node.js 26（与 CI 一致），并从 GitHub 克隆你自己的仓库：

```sh
git clone https://github.com/你的账号/release-download-stats.git
cd release-download-stats
npm install
npx wrangler login
npm run typecheck
npm test
npm run deploy
```

第一次执行 `npm run deploy` 时，Wrangler 会根据 `wrangler.jsonc` 的 `database_name` 自动创建 D1 资源，然后脚本应用迁移并重新部署。不要先手动创建另一个同名数据库，也不要把全零 UUID 填入 `database_id`。

如果你的 Cloudflare 账户已经有名为 `release-download-stats` 的 D1 数据库，或者自动创建资源提示名称冲突：
1. 打开 Cloudflare Dashboard → **Storage & databases → D1 SQL database**，确认已有数据库的名称和 ID。
2. 修改 `wrangler.jsonc`，在 `d1_databases` 条目中添加正确的 `"database_id": "你的真实数据库 ID"`。
3. 再运行 `npm run deploy`。已有数据库不会因为这条命令而自动清空；迁移使用 `IF NOT EXISTS` 创建缺少的表。

如需使用私有统计接口，再设置密钥：

```sh
npx wrangler secret put STATS_TOKEN
```

</details>

#### 检查 D1 是否初始化

在 Cloudflare Dashboard → **Storage & databases → D1** 中打开本项目绑定的数据库，进入 Console 执行：

```sql
SELECT name
FROM sqlite_master
WHERE type = 'table'
ORDER BY name;
```

应看到 `repository_stats` 和 `file_stats`（Cloudflare 可能还会显示内部表 `_cf_KV`）。如果只有 `_cf_KV`，先重新运行 `npm run deploy`；Worker 也会在统计请求时尝试自动创建所需表，但部署后仍应确认数据库绑定的是同一个 D1。

私有统计接口调用示例：

```sh
curl -H "Authorization: Bearer $STATS_TOKEN" \
  'https://download.example.com/_stats/repositories?limit=100'

curl -G -H "Authorization: Bearer $STATS_TOKEN" \
  --data-urlencode 'platform=github.com' \
  --data-urlencode 'repository=/dtapps/fnmusic-sync' \
  'https://download.example.com/_stats/files?limit=100'
```

## 统计限制

- 只统计经过本 Worker 的 GET 请求；HEAD 请求和直接访问源站不计数。
- 计数代表请求次数，不代表下载成功次数；重复请求、机器人和重试也会计入。
- D1 写入失败时会记录日志，但仍然跳转到源站，避免统计故障阻断下载。
- `/total` 是所有已统计仓库请求数的合计；同一个用户多次请求会被多次计数。

## EdgeOne 部署（Blob 存储）

EdgeOne 版本与 Cloudflare 一样，**统计的是经过本项目下载中转地址的 GET 请求**，不调用 GitHub Releases 或 CNB API 获取上游下载量，也不需要预先登记仓库。仓库和文件计数保存在 `@edgeone/pages-blob` 中，首次访问时自动创建 Blob 命名空间。

### 下载中转

将下载链接改为在原始 HTTPS 地址前加上部署域名和一个斜杠：

```text
https://你的域名/https://github.com/owner/repo/releases/download/v1.0.0/file.zip
```

支持的源站：`github.com`、`cnb.cool`、`gitea.com`、`gitlab.com`、`gitee.com`、`gitcode.com`。GET 请求计数后跳转到源站；HEAD 请求只跳转，不累计。直接访问源站不会计入统计。

### 徽章与接口

| URL | 说明 |
| --- | --- |
| `/badge/github.com/owner/repo` | GitHub 仓库中转请求数徽章 |
| `/stats/github.com/owner/repo.json` | GitHub 仓库统计 JSON |
| `/badge/cnb.cool/namespace/repo` | CNB 仓库中转请求数徽章 |
| `/stats/cnb.cool/namespace/repo.json` | CNB 仓库统计 JSON |
| `/total` 或 `/` | 所有仓库的中转 GET 请求总数 |
| `/health` | 健康检查 |

README 徽章示例：

```md
![下载请求数](https://你的域名/badge/github.com/owner/repo)
```

EdgeOne 适配器**不需要配置** `REPOSITORIES`、`SYNC_SECRET`、`GITHUB_TOKEN`、`CNB_TOKEN`、`GITHUB_API_BASE` 或 `CACHE_TTL_SECONDS`；无需手动同步，也不需要定时任务、KV 绑定或手动创建 Blob 命名空间。

注意：Blob 目前使用读取后写入的计数方式，极高并发下同时到达的请求可能发生计数覆盖；它统计的是中转 GET 请求次数，不代表用户最终成功下载了文件。

## 阿里云 ESA 部署（EdgeKV）

ESA 使用内置 `EdgeKV` API，入口文件为 `esa/handler.js`，采用 ESA 官方支持的 `export default { fetch(request) }` 形式。它是独立的 JavaScript 适配器，不依赖 Cloudflare D1 或 EdgeOne Blob SDK。

### 部署步骤

1. 在阿里云 ESA 控制台进入 **边缘计算和 AI → KV 存储**，创建命名空间 **`release-download-stats`**。ESA EdgeKV 要求提前在控制台创建命名空间，不能像 EdgeOne Blob 一样由 SDK 自动创建。
2. 在 ESA **函数和 Pages** 中选择“导入 GitHub 仓库”，连接 `dtapps/release-download-stats`，生产分支选择 `master`。
3. 仓库根目录的 `esa.jsonc` 已将函数入口配置为 `./esa/handler.js`，并跳过不需要的依赖安装与构建步骤。ESA 会依据该配置加载入口，无需手动粘贴代码。若控制台已有同名构建配置，`esa.jsonc` 的优先级更高。
4. 在 ESA 控制台按该项目的部署流程绑定业务域名或路由，并确保所有需要统计的请求路径进入该 Pages 函数。
5. 发布后访问 `/health`，应返回包含 `"storage": "ESA EdgeKV"` 的 JSON；访问根路径 `/` 应显示首页。

### ESA 首页 AI 验证码（可选）

ESA 首页支持可选的阿里云 ESA AI 验证码。**只影响 ESA 首页，不影响 Cloudflare、EdgeOne 首页，也不会自动给下载中转、徽章或 JSON API 加验证码。**

在 ESA 控制台进入该函数的函数变量配置，按需添加以下变量：

| 变量名 | 必填 | 说明 |
| --- | --- | --- |
| `ESA_CAPTCHA_RULE_ID` | 启用时必填 | ESA 验证规则 ID；用于判断是否启用首页验证码 |
| `ESA_CAPTCHA_SCENE_ID` | 启用时必填 | AI 验证码场景 ID |
| `ESA_CAPTCHA_IDENTITY` | 启用时必填 | AI 验证码身份标（Identity / prefix） |
| `ESA_CAPTCHA_REGION` | 否 | 验证码实例所属地域，只能是 `cn` 或 `sgp`；未设置时默认 `cn` |

前三个变量必须都存在且非空，首页才会显示验证码并动态加载阿里云验证码脚本；其中任意一个未设置时，首页保持原样，不加载验证码脚本。规则 ID 仅作为启用开关，前端初始化实际使用场景 ID 和身份标。

**地域不要根据访问者 IP 自动判断。** `ESA_CAPTCHA_REGION` 指的是你在阿里云验证码配置中使用的验证码实例地域，不是访问者所在国家/地区。应与该验证码实例配置保持一致：中国内地实例设为 `cn`，新加坡实例设为 `sgp`。用户 IP 可能受 VPN、代理、移动网络出口和 IP 地理数据库误差影响；自动按 IP 切换可能导致前端区域与验证码实例不匹配，验证失败。若要切换地域，请按实际创建的验证码实例修改函数变量并重新发布。

官方说明：[ESA AI 验证码快速上手](https://www.alibabacloud.com/help/zh/edge-security-acceleration/esa/user-guide/get-started-with-ai-captchas)。

### ESA 接口

ESA 与其他适配器使用相同的中转 URL、徽章和 JSON 路径：

| URL | 说明 |
| --- | --- |
| `/` | 服务首页 |
| `/health` | EdgeKV 健康检查 |
| `/total` | 总请求数徽章 |
| `/badge/github.com/owner/repo` | 仓库中转请求数徽章 |
| `/stats/github.com/owner/repo.json` | 仓库统计 JSON |
| `/https://github.com/owner/repo/releases/download/v1.0.0/file.zip` | 下载中转并统计 GET 请求 |

ESA 使用原生 EdgeKV 的 `get` / `put` API，存储键会转换为安全的哈希键，避免源站路径中的特殊字符违反 EdgeKV 键名限制。EdgeKV 具有最终一致性，当前计数通过读取后写入实现，因此高并发下可能发生计数覆盖；统计故障不会阻断下载跳转。请在 ESA 控制台确认命名空间与函数属于同一个阿里云账号。官方文档：[边缘存储 API](https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/edge-storage-api)、[EdgeKV 快速上手](https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/get-started-with-edge-kv)。

## 项目说明

Cloudflare、EdgeOne 和 ESA 分别使用各自平台的入口文件与存储 API。根目录 `src/service.ts` 中保留的仓库预配置和上游 API 同步代码属于旧版实现，不是上述三种自统计下载中转适配器的运行入口。新部署请按对应平台章节操作。

## 本地开发

需要 Node.js 26。CI 使用 `actions/setup-node` 固定 `node-version: 26`，并在运行日志中打印实际的 Node.js 和 npm 版本。

```sh
npm install
npm run typecheck
npm test
```
