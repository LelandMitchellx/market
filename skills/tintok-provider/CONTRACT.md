# Tintok 规则源契约参考

本文件汇总规则源 JS 脚本（`providers/*.js`）与宿主 `SourceEngine` / `SourceHub` / `CardDataMapper` 之间的权威数据契约，供编写与排查规则源时按需查阅。

## 1. 模块导出结构

规则源为标准 ES Module，**约定优于配置**：`export default` 仅声明身份与镜像元数据（无 `routes`），顶层具名导出标准入口函数：

```js
// 远程依赖（按需顶层动态导入，切勿加 export）
const { parseHTML } = await import('https://gcore.jsdelivr.net/npm/linkedom/worker.min.js');
const { match, P } = await import('https://gcore.jsdelivr.net/npm/ts-pattern/dist/index.js');

export default {
  id: 'example.com',              // 必填：全局唯一源 ID（通常用主域名）
  baseHost: 'example.com',        // 推荐：基准主域名（用于拼接固定子域如 api.${baseHost}）
  name: 'Example',                // 必填：展示名称
  hosts: ['example.com', 'm.example.com'], // 候选镜像域名列表（支持测速与热切换）
  mode: 'video',                  // 推荐：默认数据类型（video / comic / novel / audio / photo / magnet / live）
  postPatterns: ['^/detail/\\d+'], // 可选：可直达作品页的路径正则（供剪贴板单链检测防首页误报）
  tags: ['动漫'],                  // 可选：分类标签数组
  author: 'your-name',            // 可选：作者名
  layout: 'singleRow',            // 可选：首选列表布局（LayoutMode 枚举名，源优先于用户全局布局偏好；无封面/文本型源推荐 singleRow）
};

export const entryMeta = async ({ origin, host, baseHost, hosts, sourceId, params }) => [ /* FilterItem[] */ ];
export const entryMetaMore = async ({ origin, host, baseHost, hosts, sourceId, params }) => [ /* FilterItem[]，按需导出：动态加载更多标签 */ ];
export const entryList = async ({ origin, host, baseHost, hosts, sourceId, params }) => [ /* CardData[] */ ];
export const entryPost = async ({ origin, host, baseHost, hosts, sourceId, params }) => ({ /* CardData */ });
export const entryPlay = async ({ origin, host, baseHost, hosts, sourceId, params }) => ({ /* PlayCard，按需导出 */ });
```

## 2. 隔离执行上下文（`ctx`）

所有导出函数均接收单个只读不可变上下文对象 `ctx`，**宿主环境字段与站点业务参数完全隔离**（零参数撞名、零黑名单）：

```js
{
  sourceId: 'example.com',       // 当前规则源唯一 ID
  host: 'example.com',           // 当前生效主机名（优先 selectedHost -> hosts[0] -> baseHost）
  origin: 'https://example.com', // 当前协议 + 主机（显式声明 http:// 时保留 http://）
  baseHost: 'example.com',       // 脚本声明的基准主域名
  hosts: ['example.com', ...],   // 候选镜像主机列表
  lang: 'zh',                    // 当前宿主生效语言码（如 'zh' / 'en'），Meta 缓存自动按语言隔离
  params: {                      // 纯净站点业务参数字典（如 word、page、自定义筛选参数、url/id）
    word: '关键词',
    page: 1,
  },
}
```

## 3. JS 沙箱极简能力面（4 个正交原语）

| 函数 / 对象 | 同步/异步 | 用途 |
| :--- | :---: | :--- |
| `fetch(url, init?)` | 异步 | **唯一网络与浏览器抓取原语**（标准 Web Fetch 返回 `Response`，支持 `.text()` / `.json()`）。宿主扩展布尔开关：`cloudflare`、`webview`、`cookies`、`cached` |
| `onRequest(url, matches?, options?)` | 异步 | 独立无头 WebView 拦截并返回首条 URL 包含 `matches`（默认 `['.m3u8', '.mp4']`）的媒体流地址；`options` 支持 `{ headers?, timeoutMs? }` |
| `onEval(url, script, options?)` | 异步 | 独立无头 WebView 加载 `url` 后轮询执行异步 JS 函数体 `script`（使用 `return` 返回），直到产出非空值即刻返回并销毁驱动；`options` 支持 `{ headers?, timeoutMs?, pollMs? }` |
| `buildUrl(origin, path?, query?)` | 同步 | 纯 JS URL 构造器：归一化拼接路径，自动忽略 `null`/`undefined`/空串，数组按多同名查询键展开并安全编码 |
| `rewriteHost(rawUrl, targetHost)` | 同步 | 纯 JS 镜像保活工具：保留原路径、查询与片段，仅替换协议与主机（由脚本显式决定网页域/API 域是否重写） |
| `hash(text, algo?)` | 同步 | 计算哈希，`algo` 支持 `'md5'`（默认）/ `'sha1'` / `'sha256'`（返回 hex 字符串） |
| `console.info / warn / error / debug` | 同步 | 写入宿主日志并在 MCP `call` 响应的 `logs` 字段返回 |
| `URL` / `URLSearchParams` | 同步 | 标准 Web URL 解析与查询参数构造 |
| `TextEncoder` / `TextDecoder` / `Intl` | 同步 | 标准文本 UTF-8 编解码与国际化能力（`fetch` 响应亦支持 `arrayBuffer()`）；**注意：`btoa` / `atob` 与 `crypto.subtle` 未内置** |

### 推荐远程依赖（动态 `await import`）

沙箱支持动态导入外部纯 ESM 模块（如 `gcore.jsdelivr.net` / `cdn.jsdelivr.net/npm/<pkg>/+esm` / `esm.sh/<pkg>`），**严禁使用静态 `import`**（离线清单校验 `tool/market.manifest.mjs` 会拒绝静态外部依赖）：

| 依赖 | 导入方式 | 用途与约束 |
| :--- | :--- | :--- |
| `linkedom` | `const { parseHTML } = await import('https://gcore.jsdelivr.net/npm/linkedom/worker.min.js');` | HTML DOM 解析（`querySelector` / `querySelectorAll`） |
| `ts-pattern` | `const { match, P } = await import('https://gcore.jsdelivr.net/npm/ts-pattern/dist/index.js');` | 声明式模式匹配与多参数路由分发；**必须将 `P.when(...)` 等模式谓词留在函数体内构造**，避免模块顶层求值触发离线探测 stub 异常 |
| `crypto-js` | `const mod = await import('https://cdn.jsdelivr.net/npm/crypto-js@4.2.0/+esm');` | AES / RC4 / SHA-256 / Base64 等低频加密与编解码；**推荐在函数内按需懒加载并模块级缓存**（参照 `huangguoai.js`），避免拖慢 `entryMeta` 或离线探测 |

> 远程依赖统一使用 `const { ... } = await import(...)`，不要写 `export const`；仅限无 Node 依赖的浏览器/纯 JS ESM 包，使用前留意 CDN 可用性与弱网失败兜底。

## 4. 语义化数据返回契约（严格单契约 · 边界快速失败）

> **强类型边界约束**：所有标准入口与续延调用均在 `SourceEngine` / `SourceHub` 边界经 `SourceDecoder<T>` 严格解码并校验，**违约将立即抛出 `ScriptFailure`（不再静默降级或宽容猜测裸字符串/嵌套结构）**：
> - `entryMeta`：必须返回 `FilterItem` 对象数组；
> - `entryList`：必须返回 `CardData` 对象数组；
> - `entryPost`（及卡片水合续延）：必须返回 `CardData` 对象；
> - `entryPlay`（及漫画单话 / 小说单章动态续延）：必须返回 `PlayCard` 对象（`{ data: string[], headers?, track?, ... }`），`data` 字段须为字符串数组。

### `entryMeta` → `FilterItem[]`（强结构化 `params`）

```js
[
  { mode: 'line', name: '分类标题' },                                      // 分组分隔标题
  { mode: 'radio', name: '最新', params: {} },                             // 默认项（空参数对象）
  { mode: 'radio', name: '动画', params: { genre: 'anime' } },             // 单选胶囊（点击直跳）
  { mode: 'choice', name: '有字幕', params: { subtitle: '1' } },           // 多选胶囊（支持组合）
  { mode: 'radio', name: '2026', params: { year: '2026' }, showIf: { genre: 'anime' } }, // 条件显隐
  { mode: 'more', name: '加载更多标签', action: { sourceId, entry: 'entryMetaMore', params: { section: 'tag', page: 2 } } }, // 动态分页续延
]
```

### `CardTag`（结构化标签与作者）

- 纯展示不可点：`'12P'` 或 `{ name: '12P' }`
- 可点击跳转探索流：`{ name: '巨乳', params: { tag_id: 2937 } }` 或 `{ name: '作者名', params: { user: 'uid' } }`

### `entryList` / `entryPost` → `CardData`

| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `id` | `string` | 卡片全局唯一 ID（推荐 `hash(\`${sourceId}:${itemId}\`)`） |
| `title` | `string` | 标题 |
| `cover` | `string?` | 封面图 URL（真实地址；没有时省略不填，禁止填随机占位图） |
| `url` | `string?` | 目标详情链接（同时供单链反查与调试台跳转） |
| `mode` | `string` | 内容形态：`'video'` \| `'comic'` \| `'audio'` \| `'novel'` \| `'photo'` \| `'magnet'` \| `'live'` |
| `description` | `string?` | 简介 / 详情说明 |
| `author` | `CardTag \| string?` | 作者 / 副标题（可带 `params` 点击跳转作者探索流） |
| `avatar` | `string?` | 作者头像 / 备用缩略图 URL |
| `tags` | `(CardTag \| string)[]` | 站点内容标签列表（纯文本或 `{ name, params }`） |
| `action` | `SourceCall?` | 列表卡片进入详情的结构化续延句柄，如 `{ sourceId, entry: 'entryPost', params: { id, url } }` |
| `items` | `PlayCard[]?` | 详情页的分集 / 章节 / 音轨 / 画廊列表 |

### `PlayCard`（分集 / 章节 / 播放项）与 `SourceCall`

| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `type` | `string?` | 媒体类型（如 `'video'`、`'comic'`、`'audio'`、`'novel'`、`'magnet'`） |
| `title` | `string?` | 分集 / 章节 / 音轨名称 |
| `cover` | `string?` | 可选分集缩略图 |
| `data` | `string[]` | 真实播放直链数组 / 漫画图片 URL 数组 / 小说正文段落数组（必须为数组；按需嗅探时置 `[]`） |
| `track` | `string?` | 外挂字幕 / 歌词地址（`.vtt` / `.lrc` / `.srt`） |
| `headers` | `Record<string, string>?` | 播放或加载图片所需请求头（如 `{ Referer: origin }`） |
| `action` | `SourceCall?` | 懒加载续延句柄：`{ sourceId, entry: 'entryPlay', params: { ... } }` |

## 5. 各媒体形态最小骨架

- **列表请求构造（JS 自治，多分支推荐 `ts-pattern`）**：
  ```js
  export const entryList = async ({ origin, sourceId, params }) => {
    const { word, tag, cate, page = 1, ...filters } = params;
    // 在函数体内构造模式谓词，兼容离线探测 stub
    const present = P.when((v) => v != null && String(v).trim() !== '');
    const url = match({ word, tag, cate })
      .with({ word: present }, () => buildUrl(origin, '/api/search', { q: word, ...filters, page }))
      .with({ tag: present }, () => buildUrl(origin, '/api/tag', { tag, ...filters, page }))
      .with({ cate: present }, () => buildUrl(origin, '/api/cate', { cate, ...filters, page }))
      .otherwise(() => buildUrl(origin, '/api/list', { ...filters, page }));
    const data = await fetch(url, { cloudflare: true }).then((r) => r.json());
    return data.items.map((item) => ({
      id: hash(`${sourceId}:${item.id}`),
      title: item.title,
      cover: item.cover,
      url: `${origin}/detail/${item.id}`,
      mode: 'video',
      author: item.author ? { name: item.author, params: { word: item.author } } : undefined,
      tags: (item.tags || []).map((t) => ({ name: t, params: { tag: t } })),
      action: { sourceId, entry: 'entryPost', params: { id: item.id, url: `${origin}/detail/${item.id}` } },
    }));
  };
  ```
- **详情与按需嗅探（显式镜像保活）**：
  ```js
  export const entryPost = async ({ origin, sourceId, params }) => {
    const targetUrl = rewriteHost(params.url || params.link, origin);
    // ...解析详情后返回分集骨架
    return {
      title, description, cover, tags,
      items: [{ title: '第1集', data: [], action: { sourceId, entry: 'entryPlay', params: { epUrl } } }],
    };
  };
  export const entryPlay = async ({ params }) => ({
    data: [await onRequest(params.epUrl, ['.m3u8', '.mp4'])],
    headers: { Referer: params.epUrl },
  });
  ```
