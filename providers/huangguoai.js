// 黄果短剧 huangguoai.com（AI 短剧 / 漫剧 / 原创短剧）
// 列表：/api/videos/category/<cate> 明文 JSON（频道 + 排序），搜索/标签/原创/作者走 SSR HTML
// 标签字典：GET /api/tags（全量分类 + slug + hot_score），失败回退内置静态表
// 详情：#videoInitialData JSON；播放：POST /api/videos/:id/episodes/:ep/playback 明文 JSON + CDN 鉴权头
//
// 封面图说明：站点图床（pic/new/new2/image.efzstic.cn、pic.aluxvl.cn）返回的是 AES-128-CBC 密文
// （NoPadding，密钥/IV 由站点 /static/web/js/plugins/crypto-image-protocol.js 明文下发）。
// 沙箱无 crypto.subtle，但具备 arrayBuffer/atob/Uint8Array，故这里用 CDN 的 ESM 版 crypto-js
// 自行解密：详情页封面解密为 data URL（1 张 ~230KB，代价可接受）；列表页 39 张代价过高，仍省略 cover。
const { parseHTML } = await import('https://gcore.jsdelivr.net/npm/linkedom/worker.min.js');
const { match, P } = await import('https://gcore.jsdelivr.net/npm/ts-pattern/dist/index.js');

export default {
  id: 'huangguoai.com',
  baseHost: 'huangguoai.com',
  name: '黄果短剧',
  hosts: ['huangguoai.com', 'huangguoai.ai', 'huangguodrama.io'],
  mode: 'video',
  layout: 'singleRow',
  postPatterns: ['^/video/\\d+'],
  tags: ['AI', '短剧'],
  nsfw: true,
};

const PAGE_SIZE = 39;
const TAGS_PER_GROUP = 12;

const CHANNELS = [
  { key: 'ai-duanju', name: 'AI短剧' },
  { key: 'ai-manju', name: 'AI漫剧' },
  { key: 'original', name: '黄果原创' },
];

const SORTS = [
  { key: '', name: '默认' },
  { key: 'hot_window', name: '当前热播' },
  { key: 'latest', name: '最近更新' },
  { key: 'random', name: '精选推荐' },
];

// 静态兜底标签表（/api/tags 不可用或新增 slug 时使用），slug 均经实测 /tag/<slug>/ 返回 200
const FALLBACK_TAGS = [
  { slug: 'dushi', name: '都市' },
  { slug: 'xiandai', name: '现代' },
  { slug: 'luanlun', name: '乱伦' },
  { slug: 'muzi', name: '母子' },
  { slug: 'shunv', name: '熟女' },
  { slug: 'dananzhu', name: '大男主' },
  { slug: 'danvzhu', name: '大女主' },
  { slug: 'lvmao', name: '绿帽' },
  { slug: 'ntr', name: 'ntr' },
  { slug: 'hougong', name: '后宫' },
  { slug: 'xiaoyuan', name: '校园' },
  { slug: 'tongxue', name: '同学' },
  { slug: 'tongshi', name: '同事' },
  { slug: 'zhichang', name: '职场' },
  { slug: 'xitong', name: '系统' },
  { slug: 'qihuan', name: '奇幻' },
  { slug: 'gufeng', name: '古风' },
  { slug: 'gongting', name: '宫廷' },
  { slug: 'chuanyue', name: '穿越' },
  { slug: 'chongsheng', name: '重生' },
  { slug: 'chaonengli', name: '超能力' },
  { slug: 'xianxia', name: '仙侠' },
  { slug: 'wuxia', name: '武侠' },
  { slug: 'quanmou', name: '权谋' },
  { slug: 'xuanyi', name: '悬疑' },
  { slug: 'lingyi', name: '灵异' },
  { slug: 'fanzui', name: '犯罪' },
  { slug: 'sangshi', name: '丧尸' },
  { slug: 'mori', name: '末日' },
  { slug: 'kehuan', name: '科幻' },
  { slug: 'youxi', name: '游戏' },
  { slug: 'nixi', name: '逆袭' },
  { slug: 'zhuixu', name: '赘婿' },
  { slug: 'nuelian', name: '虐恋' },
  { slug: 'tianchong', name: '甜宠' },
  { slug: 'nianxia', name: '年下' },
  { slug: 'jiedi', name: '姐弟' },
  { slug: 'yijie', name: '异界' },
  { slug: 'naodong', name: '脑洞' },
  { slug: 'yulequan', name: '娱乐圈' },
  { slug: 'mengzhai', name: '萌宅' },
  { slug: 'nantong', name: '男同' },
  { slug: '3p', name: '3P' },
  { slug: 'sm', name: 'sm' },
];

const PLACEHOLDER_COVER_RE = /(?:cover-placeholder|empty-box|blank)\.(?:png|jpe?g|gif|svg)/i;
const HTTP_URL_RE = /^https?:\/\//i;

// 站点图床全量清单：这些主机的图片是 AES 密文，需解密后才能显示
const CIPHER_IMG_HOSTS = [
  'pic.efzstic.cn',
  'new.efzstic.cn',
  'new2.efzstic.cn',
  'image.efzstic.cn',
  'pic.aluxvl.cn',
  'expose.eisees.com',
];

// 兜底解密凭据（正常从 /static/web/js/plugins/crypto-image-protocol.js 动态读取）
const FALLBACK_CREDS = { enabled: true, key: 'f5d965df75336270', iv: '97b60394abc2fbe1' };

const CRYPTO_ESM = 'https://cdn.jsdelivr.net/npm/crypto-js@4.2.0/+esm';
const IMG_CACHE_MAX = 24;

// 模块级缓存
let tagDictCache = null;
let credsCache = null;
let cryptoLibCache = null;
const imgDataUrlCache = new Map();

const decodeEntities = (raw) => String(raw || '')
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
  .replace(/&amp;/g, '&')
  .replace(/&quot;/g, '"')
  .replace(/&#0?39;|&apos;/g, "'")
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/&nbsp;/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

// 部分字段（如详情 JSON 的 avatar）是首字占位符而非图片地址，只接受真实 http(s) URL
const pickUrl = (raw) => {
  const val = String(raw || '').trim();
  if (!val) return '';
  if (val.startsWith('//')) return `https:${val}`;
  return HTTP_URL_RE.test(val) ? val : '';
};

// 该地址是否属于站点加密图床
const isCipherImage = (url) => {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (CIPHER_IMG_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return true;
    return false;
  } catch {
    return false;
  }
};

// 仅放行确认可明文显示的图片地址（加密图床一律拒绝，需另行解密）
const plainImage = (raw) => {
  const url = pickUrl(raw);
  if (!url) return '';
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (CIPHER_IMG_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return '';
    if (host === 'huangguoai.com' || /\/upload_01\//.test(url)) return '';
  } catch {
    return '';
  }
  return url;
};

const buildDetailUrl = (origin, vid) => buildUrl(origin, `/video/${vid}/`);

const readJsonScript = (document, id) => {
  const el = document.querySelector(`script#${id}`);
  if (!el) return null;
  try {
    return JSON.parse(el.textContent || '{}');
  } catch {
    return null;
  }
};

/* ------------------------- 标签字典 ------------------------- */

const buildFallbackDict = () => ({
  map: FALLBACK_TAGS.reduce((acc, t) => {
    acc[t.name] = t.slug;
    return acc;
  }, {}),
  groups: [{ name: '热门标签', tags: FALLBACK_TAGS }],
});

const getTagDict = async (origin) => {
  if (tagDictCache) return tagDictCache;
  try {
    const res = await fetch(buildUrl(origin, '/api/tags'), {
      headers: { Accept: 'application/json', Referer: buildUrl(origin, '/') },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const categories = json?.data?.categories || [];
    const map = {};
    const groups = [];
    for (const cate of categories) {
      const tags = (Array.isArray(cate.tags) ? cate.tags : [])
        .filter((t) => t && t.name && t.slug)
        .sort((a, b) => (Number(b.hot_score) || 0) - (Number(a.hot_score) || 0))
        .slice(0, TAGS_PER_GROUP)
        .map((t) => ({ name: String(t.name), slug: String(t.slug) }));
      for (const t of tags) {
        if (!map[t.name]) map[t.name] = t.slug;
      }
      if (tags.length) groups.push({ name: String(cate.name || '标签'), tags });
    }
    if (!groups.length) throw new Error('empty tag dict');
    for (const t of FALLBACK_TAGS) {
      if (!map[t.name]) map[t.name] = t.slug;
    }
    tagDictCache = { map, groups };
  } catch (e) {
    console.warn(`[huangguoai] /api/tags 不可用，回退静态标签表: ${e?.message || e}`);
    tagDictCache = buildFallbackDict();
  }
  return tagDictCache;
};

const tagOf = (name, map) => {
  const slug = map?.[name];
  return slug ? { name, params: { tag: slug } } : { name };
};

/* ------------------------- 封面图解密 ------------------------- */

// 从站点 crypto-image-protocol.js 动态读取 AES-128-CBC 凭据
const getImageCreds = async (origin) => {
  if (credsCache) return credsCache;
  try {
    const res = await fetch(buildUrl(origin, '/static/web/js/plugins/crypto-image-protocol.js'), {
      headers: { Accept: '*/*', Referer: buildUrl(origin, '/') },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    const key = (text.match(/decryptKey\s*:\s*["']([^"']{16})["']/) || [])[1];
    const iv = (text.match(/decryptIV\s*:\s*["']([^"']{16})["']/) || [])[1];
    const enabled = !/decryptEnabled\s*:\s*false/.test(text);
    if (!key || !iv) throw new Error('凭据解析失败');
    credsCache = { enabled, key, iv };
  } catch (e) {
    console.warn(`[huangguoai] 图片解密凭据回退内置值: ${e?.message || e}`);
    credsCache = { ...FALLBACK_CREDS };
  }
  return credsCache;
};

const loadCryptoLib = async () => {
  if (cryptoLibCache) return cryptoLibCache;
  try {
    const mod = await import(CRYPTO_ESM);
    const lib = mod?.default || mod;
    if (!lib?.AES) throw new Error('crypto-js AES 缺失');
    cryptoLibCache = lib;
  } catch (e) {
    console.warn(`[huangguoai] 加载 crypto-js 失败: ${e?.message || e}`);
    cryptoLibCache = null;
  }
  return cryptoLibCache;
};

const sniffMime = (words, sigBytes) => {
  if (sigBytes < 12) return '';
  const b = (i) => (words[i >>> 2] >>> (24 - (i % 4) * 8)) & 0xff;
  if (b(0) === 0xff && b(1) === 0xd8) return 'image/jpeg';
  if (b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4e && b(3) === 0x47) return 'image/png';
  if (b(0) === 0x52 && b(1) === 0x49 && b(2) === 0x46 && b(3) === 0x46) return 'image/webp';
  if (b(0) === 0x47 && b(1) === 0x49 && b(2) === 0x46) return 'image/gif';
  return '';
};

const wordArrayToBase64 = (wordArray, sigBytes) => {
  const { words } = wordArray;
  const parts = [];
  let s = '';
  const CHUNK = 0x4000;
  for (let i = 0; i < sigBytes; i += 1) {
    s += String.fromCharCode((words[i >>> 2] >>> (24 - (i % 4) * 8)) & 0xff);
    if (s.length >= CHUNK) {
      parts.push(s);
      s = '';
    }
  }
  if (s) parts.push(s);
  return btoa(parts.join(''));
};

// 下载密文图 → AES-128-CBC(NoPadding) 解密 → data URL
const decryptImageToDataUrl = async (rawUrl, origin) => {
  const url = pickUrl(rawUrl);
  if (!url || !isCipherImage(url)) return '';
  if (imgDataUrlCache.has(url)) return imgDataUrlCache.get(url);

  const creds = await getImageCreds(origin);
  if (!creds?.enabled || !creds.key || !creds.iv) return '';
  const CryptoJS = await loadCryptoLib();
  if (!CryptoJS) return '';

  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = await res.arrayBuffer();
    const u8 = new Uint8Array(buf);
    if (!u8.length || u8.length % 16 !== 0) throw new Error(`密文长度异常 ${u8.length}`);

    const words = [];
    for (let i = 0; i < u8.length; i += 4) {
      words.push(((u8[i] << 24) | ((u8[i + 1] || 0) << 16) | ((u8[i + 2] || 0) << 8) | (u8[i + 3] || 0)) >>> 0);
    }
    const cipherParams = CryptoJS.lib.CipherParams.create({
      ciphertext: CryptoJS.lib.WordArray.create(words, u8.length),
    });
    const out = CryptoJS.AES.decrypt(cipherParams, CryptoJS.enc.Utf8.parse(creds.key), {
      iv: CryptoJS.enc.Utf8.parse(creds.iv),
      mode: CryptoJS.mode.CBC,
      padding: CryptoJS.pad.NoPadding,
    });
    const sigBytes = out?.sigBytes || 0;
    const mime = sniffMime(out.words, sigBytes);
    if (!mime) throw new Error('解密结果不是已知图片格式');

    const dataUrl = `data:${mime};base64,${wordArrayToBase64(out, sigBytes)}`;
    if (imgDataUrlCache.size >= IMG_CACHE_MAX) {
      const firstKey = imgDataUrlCache.keys().next().value;
      imgDataUrlCache.delete(firstKey);
    }
    imgDataUrlCache.set(url, dataUrl);
    return dataUrl;
  } catch (e) {
    console.warn(`[huangguoai] 封面解密失败 ${url}: ${e?.message || e}`);
    return '';
  }
};

// 封面解析：明文图直接用，密文图按需解密为 data URL（仅详情页调用）
const resolveCover = async (rawUrl, origin, allowDecrypt) => {
  const plain = plainImage(rawUrl);
  if (plain) return plain;
  if (!allowDecrypt) return '';
  return decryptImageToDataUrl(rawUrl, origin);
};

/* ------------------------- 列表解析 ------------------------- */

const pickCover = (card) => {
  const img = card.querySelector('.hg-drama-card__cover img') || card.querySelector('img');
  const candidates = [
    img?.getAttribute('data-src'),
    img?.getAttribute('data-original'),
    img?.getAttribute('src'),
  ];
  for (const raw of candidates) {
    const val = String(raw || '').trim();
    if (!val || val.startsWith('data:') || PLACEHOLDER_COVER_RE.test(val)) continue;
    const usable = plainImage(val);
    if (usable) return usable;
  }
  return '';
};

// 解析 SSR 列表卡片（搜索 / 标签 / 原创 / 作者）
const parseHtmlCards = (document, origin, sourceId) => {
  const seen = new Set();
  const list = [];
  for (const card of document.querySelectorAll('.hg-drama-card')) {
    const link = card.querySelector('.hg-drama-card__cover-link[href]')
      || card.querySelector('.hg-drama-card__title a[href]')
      || card.querySelector('a[href^="/video/"]');
    const href = String(link?.getAttribute('href') || '');
    const m = href.match(/^\/video\/(\d+)\/?/);
    if (!m) continue;
    const vid = m[1];
    if (seen.has(vid)) continue;

    const title = decodeEntities(
      card.querySelector('.hg-drama-card__title')?.textContent
      || link?.getAttribute('title')
      || card.querySelector('img')?.getAttribute('alt')
      || '',
    );
    if (!title) continue;
    seen.add(vid);

    const tags = [];
    for (const a of card.querySelectorAll('.hg-drama-card__tags a[href^="/tag/"]')) {
      const name = decodeEntities(a.textContent || '');
      if (!name) continue;
      const slug = (String(a.getAttribute('href') || '').match(/^\/tag\/([^/]+)\//) || [])[1];
      tags.push(slug ? { name, params: { tag: slug } } : { name });
    }

    const epText = decodeEntities(card.querySelector('.hg-drama-card__episode')?.textContent || '');
    const scoreText = decodeEntities(card.querySelector('.hg-drama-card__score')?.textContent || '');
    const viewsText = decodeEntities(card.querySelector('.hg-drama-card__views')?.textContent || '');
    const badges = [...card.querySelectorAll('.hg-drama-card__badge')].map((b) => decodeEntities(b.textContent || ''));
    const meta = [epText, scoreText, viewsText ? `${viewsText}播放` : '', ...badges]
      .filter(Boolean)
      .map((name) => ({ name }));

    const cover = pickCover(card);
    list.push({
      id: hash(`${sourceId}:${vid}`),
      title,
      ...(cover ? { cover } : {}),
      url: buildDetailUrl(origin, vid),
      mode: 'video',
      tags: [...tags, ...meta],
      action: { sourceId, entry: 'entryPost', params: { id: vid } },
    });
  }
  return list;
};

// 解析分类明文 API 条目
const mapApiItem = (item, origin, sourceId, tagMap) => {
  const vid = String(item.id ?? '');
  const tags = (Array.isArray(item.tags) ? item.tags : [])
    .filter((name) => name != null && String(name).trim() !== '')
    .map((name) => tagOf(String(name), tagMap));

  const meta = [];
  const epCount = Number(item.episode_count || item.total_episodes) || 0;
  if (epCount) meta.push({ name: `共${epCount}集` });
  if (item.score) meta.push({ name: `${item.score}分` });
  if (item.is_original) meta.push({ name: '原创' });
  if (item.is_finished) meta.push({ name: '已完结' });
  if (item.duration) meta.push({ name: `时长${item.duration}秒` });

  const authorName = item.author?.name ? String(item.author.name) : '';
  const authorId = item.author?.id != null ? String(item.author.id) : '';
  const author = authorName
    ? { name: authorName, params: authorId ? { author: authorId } : { word: authorName } }
    : undefined;

  const cover = plainImage(item.cover);
  const avatar = plainImage(item.author?.avatar);

  return {
    id: hash(`${sourceId}:${vid}`),
    title: String(item.title || ''),
    ...(cover ? { cover } : {}),
    url: buildDetailUrl(origin, vid),
    mode: 'video',
    ...(item.description ? { description: String(item.description) } : {}),
    ...(author ? { author } : {}),
    ...(avatar ? { avatar } : {}),
    tags: [...tags, ...meta],
    action: { sourceId, entry: 'entryPost', params: { id: vid } },
  };
};

const fetchHtml = async (url, referer) => {
  const res = await fetch(url, {
    cloudflare: true,
    headers: {
      Referer: referer,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
};

const fetchJson = async (url, referer) => {
  const res = await fetch(url, {
    headers: { Referer: referer, Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
};

/* ------------------------- 4 阶段入口 ------------------------- */

export const entryMeta = async ({ origin }) => {
  const dict = await getTagDict(origin);
  const items = [];

  items.push({ mode: 'line', name: '频道' });
  for (const c of CHANNELS) {
    items.push({
      mode: 'radio',
      name: c.name,
      params: c.key === 'ai-duanju' ? {} : { cate: c.key },
    });
  }

  items.push({ mode: 'line', name: '排序（AI频道）' });
  for (const s of SORTS) {
    items.push({ mode: 'radio', name: s.name, params: s.key ? { sort: s.key } : {} });
  }

  // 标签按站点分类分组（每分类取热度前 N），全局按 slug 去重
  const emitted = new Set();
  for (const group of dict.groups) {
    const fresh = group.tags.filter((t) => {
      if (emitted.has(t.slug)) return false;
      emitted.add(t.slug);
      return true;
    });
    if (!fresh.length) continue;
    items.push({ mode: 'line', name: group.name });
    for (const t of fresh) {
      items.push({ mode: 'radio', name: t.name, params: { tag: t.slug } });
    }
  }

  return items;
};

export const entryList = async ({ sourceId, origin, params = {} }) => {
  const page = Math.max(1, Number(params.page) || 1);
  const word = String(params.word || '').trim();
  const tag = String(params.tag || '').trim();
  const author = String(params.author || '').trim();
  const cate = String(params.cate || 'ai-duanju').trim();
  const sort = String(params.sort || '').trim();

  // 模式谓词留在函数体内构造，兼容离线探测 stub
  const present = P.when((v) => v != null && String(v).trim() !== '');

  const target = match({ word, tag, author, cate })
    .with({ word: present }, () => ({
      kind: 'html',
      url: buildUrl(origin, `/search/video/${encodeURIComponent(word)}/${page > 1 ? `${page}/` : ''}`),
    }))
    .with({ tag: present }, () => ({
      kind: 'html',
      url: buildUrl(
        origin,
        page > 1
          ? `/tag/${encodeURIComponent(tag)}/page/${page}/`
          : `/tag/${encodeURIComponent(tag)}/`,
      ),
    }))
    .with({ author: present }, () => ({
      // 作者主页为单页全量（/author/<id>/page/N/ 返回 404），仅首页有效
      kind: 'html',
      url: page > 1 ? '' : buildUrl(origin, `/author/${encodeURIComponent(author)}/`),
    }))
    .with({ cate: 'original' }, () => ({
      kind: 'html',
      url: buildUrl(origin, page > 1 ? `/original/${page}/` : '/original/'),
    }))
    .otherwise(() => ({
      kind: 'api',
      url: buildUrl(origin, `/api/videos/category/${encodeURIComponent(cate)}`, {
        sort: sort || undefined,
        page,
        size: PAGE_SIZE,
      }),
      cate,
    }));

  if (target.kind === 'api') {
    const json = await fetchJson(target.url, buildUrl(origin, `/${target.cate}/`));
    const list = json?.data?.items || [];
    const dict = await getTagDict(origin);
    return list.map((item) => mapApiItem(item, origin, sourceId, dict.map));
  }

  if (!target.url) return [];
  const html = await fetchHtml(target.url, buildUrl(origin, '/'));
  const { document } = parseHTML(html);
  return parseHtmlCards(document, origin, sourceId);
};

export const entryPost = async ({ sourceId, origin, params = {} }) => {
  let vid = String(params.id || '').trim();
  const rawUrl = String(params.url || params.link || '').trim();
  if (rawUrl) {
    const m = rawUrl.match(/\/video\/(\d+)/);
    if (m) vid = m[1];
  }
  if (!vid) throw new Error('无效的视频 ID');

  const detailUrl = buildDetailUrl(origin, vid);
  const html = await fetchHtml(detailUrl, buildUrl(origin, '/'));
  const { document } = parseHTML(html);
  const data = readJsonScript(document, 'videoInitialData') || {};

  const title = decodeEntities(
    data.title
    || document.querySelector('meta[property="og:title"]')?.getAttribute('content')
    || document.querySelector('h1')?.textContent
    || `视频 ${vid}`,
  );
  const description = decodeEntities(
    data.description
    || document.querySelector('meta[property="og:description"]')?.getAttribute('content')
    || '',
  );

  // 详情页只解一张封面（~230KB data URL），列表页不解密
  const coverRaw = data.coverSrc || data.posterSrc
    || document.querySelector('meta[property="og:image"]')?.getAttribute('content');
  const cover = await resolveCover(coverRaw, origin, true);

  const dict = await getTagDict(origin);
  const tags = [];
  const tagLinks = Array.isArray(data.tagLinks) ? data.tagLinks : [];
  if (tagLinks.length) {
    for (const t of tagLinks) {
      const name = decodeEntities(t?.name || '');
      if (!name) continue;
      const slug = (String(t?.url || '').match(/^\/tag\/([^/]+)\//) || [])[1] || dict.map[name];
      tags.push(slug ? { name, params: { tag: slug } } : { name });
    }
  } else {
    for (const name of Array.isArray(data.tags) ? data.tags : []) {
      tags.push(tagOf(String(name), dict.map));
    }
  }
  if (data.tracking?.drama_type_name) tags.push({ name: String(data.tracking.drama_type_name) });
  if (data.likes) tags.push({ name: `${data.likes}赞` });

  const authorName = data.author ? String(data.author) : '';
  const authorId = data.authorId != null ? String(data.authorId) : '';
  const author = authorName
    ? { name: authorName, params: authorId ? { author: authorId } : { word: authorName } }
    : undefined;
  // 详情 JSON 的 avatar 为首字占位符（如 "何"）→ 仅在明文 URL 时输出
  const avatar = plainImage(data.avatar);

  // 分集骨架：优先解析分集按钮，缺失时按总集数补齐
  const eps = new Set();
  for (const a of document.querySelectorAll('a[data-ep-id][href]')) {
    const ep = Number(a.getAttribute('data-ep-id')) || 0;
    if (ep > 0) eps.add(ep);
  }
  const totalEp = Math.max(
    Number(data.tracking?.total_episode) || 0,
    Object.keys(data.trackingEpisodes || {}).length,
    Number(data.total_episodes) || 0,
    eps.size,
    1,
  );
  for (let i = 1; i <= totalEp; i += 1) eps.add(i);

  const items = [...eps].sort((a, b) => a - b).map((ep) => ({
    type: 'video',
    title: `第${ep}集`,
    data: [],
    action: { sourceId, entry: 'entryPlay', params: { id: vid, ep } },
  }));

  return {
    id: hash(`${sourceId}:${vid}`),
    title,
    ...(cover ? { cover } : {}),
    url: detailUrl,
    mode: 'video',
    ...(description ? { description } : {}),
    ...(author ? { author } : {}),
    ...(avatar ? { avatar } : {}),
    tags,
    items,
  };
};

const requestPlayback = async (url, origin, referer) => {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Origin: origin,
      Referer: referer,
    },
    body: '{}',
  });
  if (!res.ok) return null;
  const json = await res.json().catch(() => null);
  return json?.data || null;
};

export const entryPlay = async ({ origin, params = {} }) => {
  let vid = String(params.id || '').trim();
  let ep = Number(params.ep) || 0;
  const rawUrl = String(params.url || params.link || params.epUrl || '').trim();
  if (rawUrl) {
    const m = rawUrl.match(/\/video\/(\d+)(?:\/ep-(\d+))?/);
    if (m) {
      if (!vid) vid = m[1];
      if (!ep && m[2]) ep = Number(m[2]);
    }
  }
  if (!vid) throw new Error('缺少视频 ID');
  if (!ep) ep = 1;

  const referer = buildUrl(origin, ep > 1 ? `/video/${vid}/ep-${ep}/` : `/video/${vid}/`);

  // 实测 /api/videos/<剧集id>/episodes/<ep>/playback 对任意分集均有效，
  // 站内会按 episode 自行解析真实每集 video_id
  let data = await requestPlayback(
    buildUrl(origin, `/api/videos/${vid}/episodes/${ep}/playback`),
    origin,
    referer,
  );
  if (!data || !data.streams) {
    data = await requestPlayback(buildUrl(origin, `/api/videos/${vid}/playback`), origin, referer);
  }

  const streams = data?.streams || {};
  const main = String(streams.main || streams.preview || '').trim();
  const hevc = String(streams.hevc || '').trim();
  if (!main) throw new Error('未获取到播放地址');

  const cdn = data?.cdn || {};
  const headers = { Referer: buildUrl(origin, '/'), Origin: origin };
  if (cdn.m3u8Enabled && cdn.authKey && cdn.authValue && cdn.app) {
    headers[String(cdn.authKey)] = String(cdn.authValue);
    headers['x-cdn-app'] = String(cdn.app);
  }

  const list = hevc && hevc !== main ? [main, hevc] : [main];
  return {
    type: 'video',
    title: `第${ep}集`,
    data: list,
    headers,
  };
};
