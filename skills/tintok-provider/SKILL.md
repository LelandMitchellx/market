---
name: tintok-provider
description: 通过 Tintok 内嵌 MCP 服务（fetch / verify / call / source / install / host）从零对接新网站、编写或调试修复规则源 JS 脚本（`providers/*.js`）。触发场景：对接新影视/漫画/音频/小说/磁力站点、排查现有规则源报错或无数据、验证规则源 4 阶段（Meta/List/Post/Play）与媒体直链可用性。
---

通过 Tintok App 内嵌的 `tintok` MCP（运行于用户真实网络、代理、ECH、QuickJS-ng 与 `BrowserSession` 过盾环境中），以闭环方式开发、验证并交付规则源 JS 脚本（`providers/*.js`）。

需要查看 `export default`、`ctx` 隔离上下文、JS 沙箱内置原语或 `FilterItem` / `CardData` / `PlayCard` / `SourceCall` 的完整字段契约时，按需读取同目录 [`CONTRACT.md`](CONTRACT.md)。

## 0. 连通与环境确认

1. 调用 `source(action: "list")` 确认 `tintok` MCP 已连通，同时获取当前激活源、已过盾主机（`verifiedHosts`）、用户屏蔽词数量与已有同类规则源列表。
2. 若 MCP 未连接，引导用户在 Tintok 中完成三步启用：
   - 打开 **扩展调试工作台** → 点击右上角 **`MCP`** 胶囊 → 点击 **启动**（默认 `http://127.0.0.1:18642/mcp`；手机端联调时打开 **允许局域网访问**）；
   - 复制弹窗内生成的 MCP 配置 JSON 接入当前客户端。

**完成标准**：`source(action: "list")` 返回 `ok: true` 且已明确目标站点的媒体类型（`video` / `comic` / `audio` / `novel` / `photo` / `magnet` / `live`）。

## 1. 侦察目标网站（`fetch` + `verify`）

按“API 优先 → 静态 HTML → 整页请求抓包 → 动态 DOM → 无头单链嗅探”的成本顺序摸清站点结构：

1. **优先探查静态页面与接口**：用 `fetch(url, mode: "http", cloudflare: true)` 抓取首页、分类页、搜索页与详情页；长文本使用 `maxChars`（默认 `16000`）与 `offset` 分段读取，或直接传 `grep: ["关键词1", "关键词2"]`（可选 `grepRegex: true`、`grepCaseSensitive`、`contextChars`、`maxMatches`）在服务端内存中原地检索并仅返回命中上下文片段与精确 `offset`（适合毫秒级逆向兆级压缩 JS bundle / 大 HTML）。全模式均支持传 `headers`（如切换移动端/桌面端 `User-Agent`、`Referer`、`Accept-Language` 以探测不同响应结构）。
2. **SPA / 混淆前端抓包定位 API**：若 `http` 返回空壳 SPA 或 JS 已打包混淆，用 `fetch(url, mode: "network")` 录制页面加载期间发出的全部非静态 HTTP 请求（含 `method`、`url`、`headers`），可选传 `matches: ["/api/", ".json"]`、`settleMs`（默认 `1500`）或 `includeStatic: true` 精准定位真实后端 API、所需请求头与带哈希的前端 JS chunk，再配合 `fetch(chunkUrl, grep: [...])` 一轮定位加密签名与字段拼装逻辑。
3. **动态渲染 DOM**：若数据直接内嵌渲染在页面 DOM 中而非独立 JSON 接口，用 `fetch(url, mode: "document", waitLoad: true)` 获取 WebView 渲染后的完整 HTML（默认开启自动挑战检测；需查看原始挑战页 HTML 时传 `detectChallenge: false`）。
4. **隐藏媒体直链**：若详情页源码与 `network` 抓包仍需验证播放器单条流嗅探，用 `fetch(url, mode: "sniff", matches: [".m3u8", ".mp4"])` 实测 `onRequest` 能否直接嗅探出流地址（默认开启自动挑战检测，撞盾时返回 `error.type == "challenge"`）。
5. **风控检测与自动/交互验证协同（`verify`）**：任意 `fetch`（含 `http` / `network` / `document` / `sniff`）或 `call` 返回 `error.type == "challenge"` 时（响应会带 `challengeType`，普通业务 403/503 不会误判），立刻调用 `verify(url)`（默认 `action: "start"`, `mode: "auto"`）：
   - **默认闭环（`mode: "auto"`）**：先复核已有 Cookie / 是否真盾 → 短时离屏静默试探（`silentTimeoutSec`，默认 `6`，范围 `2~20`）→ 识别交互式 Turnstile 或超时自动升级弹出前台验证窗 → 通过、总超时（`timeoutSec`，默认 `90`，范围 `10~300`）或主动取消后自动关窗回收；
   - **常用参数**：`mode: "headless"` 仅静默试探不弹窗（无前台界面也可跑）；`mode: "interactive"` 跳过试探直接弹窗；`force: true` 先清除该 host 的已过盾记忆再重验；
   - **状态与取消**：`verify(action: "status", url?)` 查询 `inFlight` / `verifiedHosts` / `hasClearance`；`verify(action: "cancel")` 主动取消当前验证并自动关窗；
   - **结果判定**：按返回的 `outcome`（`already_verified` / `auto_passed` / `interactive_passed` / `not_challenge` / `cancelled` / `timeout` / `load_failed` / `unavailable`）、`challengeType`（`none` / `cloudflareJs` / `turnstile` / `custom`）、`hasClearance` 与 `passed` 决策；收到 `passed: true` 后重试原请求。

**完成标准**：明确四个要素并有真实响应佐证——① 候选域名列表 ② 分类筛选字典来源（动态提取或静态表）③ 列表/搜索 URL 与分页规则 ④ 详情与真实播放/阅读资源的获取方式。

## 2. 编写规则源并热装（`source` + `install`）

1. 需要参考现有风格或复用模式时，用 `source(action: "script", sourceId: ...)` 读取同类已安装源（视频参考 `agedm.io` / `hanime1.me` / `missav`，漫画参考 `wnacg.ru` / `nhentai.net`，音频参考 `asmr.one`），并对照 [`CONTRACT.md`](CONTRACT.md) 核对字段。
2. 编写 ES Module 脚本，严守以下约束：
   - **HTML 解析**：统一按需顶部导入 `const { parseHTML } = await import('https://gcore.jsdelivr.net/npm/linkedom/worker.min.js');`，使用浏览器原生 DOM API（`querySelectorAll` 等）。
   - **模式匹配与路由分发（`ts-pattern`）**：面对多参数组合路由（如 `word` / 分类 / 标签 / 排序 / 榜单）或复杂条件分支时，优先按需顶部导入 `const { match, P } = await import('https://gcore.jsdelivr.net/npm/ts-pattern/dist/index.js');`，使用声明式 `match(...).with(...).otherwise(...)` 替代深层 `if / else` 或嵌套三元表达式。
   - **远程依赖与外部 JS（动态 `await import`）**：支持动态导入纯 ESM CDN 模块（如 `cdn.jsdelivr.net/npm/<pkg>/+esm`、`esm.sh/<pkg>`，零 Node 依赖）；`linkedom` / `ts-pattern` 等常用依赖用顶层 `const { ... } = await import(...)`（不加 `export`），`P.when(...)` 等模式谓词**必须留在函数体内构造**；加密/编解码等低频大库（如 `crypto-js`）推荐在函数内按需懒加载并模块级缓存。**严禁使用静态 `import`**（离线清单校验 `tool/market.manifest.mjs` 会拒绝静态外部依赖）。另外沙箱已内置 `TextEncoder` / `TextDecoder` 与 `Response.arrayBuffer()`，但**未内置 `btoa` / `atob` 与 `crypto.subtle`**。
   - **禁止硬编码域名**：请求地址基于引擎注入的 `{ origin, host, baseHost }` 配合 `buildUrl` / `rewriteHost` 拼装，保证用户通过 `host(action: "select")` 切换镜像域名后自动生效；所有业务入参统一从 `ctx.params` 读取。
   - **防阻塞全量嗅探**：多集站点在 `entryPost` 中只返回分集骨架，并为每集挂上 `action: { sourceId, entry: 'entryPlay', params: {...} }`，由 `entryPlay` 按需解析单集直链。
   - **卡片唯一标识与标签跳转**：`id` 使用 `hash(\`${sourceId}:${itemId}\`)`；可点击探索标签/作者直接返回结构化对象 `{ name, params: { ... } }`，纯展示标签直接写字符串。
   - **统一网络请求与过盾**：所有 HTTP/过盾/浏览器抓取统一使用标准 `fetch(url, { cloudflare?: true, webview?: true, cookies?: true, cached?: true })`。
3. 调用 `install(mode: "script", script: ..., activate: false)`（`mode` 默认 `"script"`，亦支持 `mode: "url"` 拉取远程脚本）热写入当前 App 沙箱；若需直接原位热更新真机上已有的规则源（免热刷新、不产生临时源），可传 `sourceId: "<id>"`。

**完成标准**：`install` 返回 `ok: true`，响应中的 `exports` 完整识别且无语法/探测错误。

## 3. 全链路双模式验证（`call` + `raw` 对比）

依次使用统一工具 `call` 跑通全部阶段，并检查每次返回的 `logs`（JS `console` 输出）：

1. **Meta**：`call(sourceId, entry: "meta", forceRefresh: true)` → 核验分类项非空且每个筛选项携带结构化 `params` 对象。
2. **List（普通 + 搜索 + 筛选 + 翻页）**：
   - 分别测默认列表、`params: { word: "<关键词>" }`、`params: { page: 2 }` 以及至少一个 `entryMeta` 产出的筛选参数；
   - 默认 `raw: false` 验证用户实际看到的 `CardData[]`（含 `CardMapper` 映射与用户屏蔽词）；若字段缺失或条数异常，切 `raw: true` 对比 JS 原始返回，立刻定位是解析错误、字段名拼错还是命中用户黑名单。
3. **Post（兼测单链自动匹配）**：
   - 从 List 结果取一条真实 `link`，**省略 `sourceId` 与 `entry`**，直接调用 `call(url: "<link>")`，同时验证 `findByLink` 自动寻源、默认 `entryPost` 调度以及详情/分集完整性。
4. **Play（若分集带 `action`）**：
   - 调用 `call(sourceId, entry: "entryPlay", params: action.params)`，核验返回有效 `data` 直链及必要 `headers`（如 `Referer`）。

**完成标准**：全部阶段 `ok: true`，`raw: false` 下无空标题、空封面或无效分集，`logs` 无未处理异常。

## 4. 媒体直链验活（`fetch`）

从 `Post` 或 `Play` 产出中抽取至少一条真实媒体地址（`.m3u8` / `.mp4` / 音频 / 漫画图），携带返回的 `headers` 发起验活：

1. 调用 `fetch(url: mediaUrl, mode: "http", method: "HEAD", headers: playHeaders)`；
2. 若目标 CDN 拒绝 `HEAD`（如 403/405），改用 `method: "GET", maxChars: 512` 检查前部载荷（例如 `.m3u8` 应包含 `#EXTM3U`）；
3. 若返回 `403` 防盗链错误，补齐正确的 `Referer` / `Origin` / `User-Agent` 到 `PlayCard.headers` 并重新 `install` 后复测。

**完成标准**：真实媒体直链在携带 `PlayCard.headers` 下返回 2xx 且载荷合法。

## 5. 交付与清理

- **纳入项目仓库**：将验证通过的脚本保存为 `apps/tintok/providers/<name>.js`（不带 `provider.` 前缀，尽量省略常规域名后缀，仅当后缀属于品牌语义词时保留，如 `agedm.js`、`anime.garden.js`、`asmr.one.js`），并确认与 App 沙箱内最新版本一致。
- **多域名检查**：若站点有备用镜像，可用 `host(sourceId, action: "probe")` 验证各域名连通性。
- **清理临时源**：若调试过程中安装了临时实验源（如 `test.*`），调用 `source(action: "uninstall", sourceId: ...)` 卸载清理，保持用户源列表整洁。
- **切换激活源**：需要把当前激活源切到某个已安装源（不改脚本、不清缓存）时，调用 `source(action: "select", sourceId: ...)`。

**完成标准**：目标规则源全链路可用、直链验活通过，且无残留临时测试源。
