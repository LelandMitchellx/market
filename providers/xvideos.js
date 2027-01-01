// Agent: XVideos 规则源（独立自研实现：双模板列表、全站 38 分类、排行榜月份翻页、动态热门标签与静态流提取）
const { parseHTML } = await import('https://gcore.jsdelivr.net/npm/linkedom/worker.min.js');

export default {
  id: 'xvideos.com',
  baseHost: 'www.xvideos.com',
  name: 'XVideos',
  hosts: ['xvideos.com', 'www.xvideos.com'],
  mode: 'video',
  postPatterns: ['^/video\\.[a-z0-9]+/'],
  tags: ['综合'],
  nsfw: true,
};

const FEEDS = [
  { key: 'best', name: '排行榜' },
  { key: 'latest', name: '最新' },
];

const SORTS = [
  { key: 'relevance', name: '相关度' },
  { key: 'uploaddate', name: '最新' },
  { key: 'rating', name: '评分' },
  { key: 'length', name: '时长' },
  { key: 'views', name: '播放量' },
];

const QUALITIES = [
  { key: '', name: '不限' },
  { key: 'hd', name: '720P+' },
  { key: '1080P', name: '1080P+' },
];

const DURATIONS = [
  { key: '', name: '不限' },
  { key: '1-3min', name: '1-3 分钟' },
  { key: '3-10min', name: '3-10 分钟' },
  { key: '10min_more', name: '10 分钟以上' },
  { key: '10-20min', name: '10-20 分钟' },
  { key: '20min_more', name: '20 分钟以上' },
];

const DATES = [
  { key: '', name: '不限' },
  { key: 'today', name: '近 3 天' },
  { key: 'week', name: '本周' },
  { key: 'month', name: '本月' },
  { key: '3month', name: '近 3 个月' },
  { key: '6month', name: '近 6 个月' },
];

const CATEGORIES = [
  { slug: 'AI-239', name: 'AI' },
  { slug: 'Amateur-65', name: 'Amateur' },
  { slug: 'Anal-12', name: 'Anal' },
  { slug: 'Arab-159', name: 'Arab' },
  { slug: 'Asian_Woman-32', name: 'Asian' },
  { slug: 'ASMR-229', name: 'ASMR' },
  { slug: 'Ass-14', name: 'Ass' },
  { slug: 'bbw-51', name: 'BBW' },
  { slug: 'Bi_Sexual-62', name: 'Bi' },
  { slug: 'Big_Ass-24', name: 'Big Ass' },
  { slug: 'Big_Cock-34', name: 'Big Cock' },
  { slug: 'Big_Tits-23', name: 'Big Tits' },
  { slug: 'Black_Woman-30', name: 'Black' },
  { slug: 'Blonde-20', name: 'Blonde' },
  { slug: 'Blowjob-15', name: 'Blowjob' },
  { slug: 'Brunette-25', name: 'Brunette' },
  { slug: 'Cam_Porn-58', name: 'Cam Porn' },
  { slug: 'Creampie-40', name: 'Creampie' },
  { slug: 'Cuckold-237', name: 'Cuckold' },
  { slug: 'Cumshot-18', name: 'Cumshot' },
  { slug: 'Femdom-235', name: 'Femdom' },
  { slug: 'Fisting-165', name: 'Fisting' },
  { slug: 'Fucked_Up_Family-81', name: 'Family' },
  { slug: 'Gangbang-69', name: 'Gangbang' },
  { slug: 'Gapes-167', name: 'Gapes' },
  { slug: 'Indian-89', name: 'Indian' },
  { slug: 'Interracial-27', name: 'Interracial' },
  { slug: 'Latina-16', name: 'Latina' },
  { slug: 'Lesbian-26', name: 'Lesbian' },
  { slug: 'Lingerie-83', name: 'Lingerie' },
  { slug: 'Mature-38', name: 'Mature' },
  { slug: 'Milf-19', name: 'Milf' },
  { slug: 'Oiled-22', name: 'Oiled' },
  { slug: 'Redhead-31', name: 'Redhead' },
  { slug: 'Solo_and_Masturbation-33', name: 'Solo' },
  { slug: 'Squirting-56', name: 'Squirting' },
  { slug: 'Stockings-28', name: 'Stockings' },
  { slug: 'Teen-13', name: 'Teen' },
];

const TAG_INITIAL_SIZE = 24;
const TAG_PAGE_SIZE = 40;
const VIDEO_PATH_RE = /^\/(video\.[a-z0-9]+\/[^?#\s]+)/i;
const VALID_POST_ID_RE = /^video\.[a-z0-9]+\/[^?#\s]+$/i;
const VALID_SLUG_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/;
const BEST_MONTH_RE = /\/best\/(\d{4}-\d{2})/i;
const PLACEHOLDER_IMG_RE = /(?:lightbox-blank|blank|no-img)\.(?:gif|png|jpg)/i;

let cachedBestMonth = '';

const decodeEntities = (raw) => String(raw || '')
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
  .replace(/&amp;/g, '&')
  .replace(/&quot;/g, '"')
  .replace(/&#0?39;|&apos;/g, "'")
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/&excl;/g, '!')
  .replace(/&comma;/g, ',')
  .replace(/&nbsp;/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const unescapeJsString = (raw) => String(raw || '')
  .replace(/\\'/g, "'")
  .replace(/\\"/g, '"')
  .replace(/\\\//g, '/')
  .replace(/\\\\/g, '\\')
  .trim();

const fetchHtml = async (url, opts = {}) => {
  const res = await fetch(url, {
    cloudflare: false,
    headers: {
      'Accept-Language': 'en-US,en;q=0.9',
      ...(opts.headers || {}),
    },
    cached: Boolean(opts.cached),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
};

const parseCount = (text) => Number(String(text || '').replace(/[^0-9]/g, '')) || 0;

const parseBestMonthFromHtml = (html) => {
  const m = html.match(/class="date-links"[\s\S]{0,600}?href="(\/best\/\d{4}-\d{2})"/i)
    || html.match(/href="(\/best\/\d{4}-\d{2})\/\d+"/i);
  if (m) return m[1];
  const fallback = html.match(BEST_MONTH_RE);
  return fallback ? `/best/${fallback[1]}` : '';
};

const ensureBestMonth = async (origin) => {
  if (cachedBestMonth) return cachedBestMonth;
  const html = await fetchHtml(buildUrl(origin, '/best/'), { cached: true });
  const monthPath = parseBestMonthFromHtml(html);
  if (monthPath) cachedBestMonth = monthPath;
  return cachedBestMonth;
};

const fetchPopularTags = async (origin) => {
  const html = await fetchHtml(buildUrl(origin, '/tags'), { cached: true });
  const { document } = parseHTML(html);
  const seen = new Set();
  const tags = [];
  for (const a of document.querySelectorAll('#tags a[href^="/tags/"]')) {
    const href = a.getAttribute('href') || '';
    const m = href.match(/^\/tags\/([a-zA-Z0-9][a-zA-Z0-9_-]*)\/?$/);
    if (!m) continue;
    const slug = m[1];
    if (seen.has(slug)) continue;
    seen.add(slug);
    const nameEl = a.querySelector('b');
    const countEl = a.querySelector('span');
    const name = decodeEntities(nameEl?.textContent || slug);
    const count = parseCount(countEl?.textContent || '');
    tags.push({ slug, name, count });
  }
  tags.sort((a, b) => b.count - a.count);
  return tags;
};

const buildTagMoreItem = (total, loaded, sourceId) => (
  loaded < total
    ? {
      mode: 'more',
      name: `加载更多 (${loaded}/${total})`,
      action: { sourceId, entry: 'entryMetaMore', params: { offset: loaded } },
    }
    : null
);

const buildCategoryOrTagPath = (prefix, slug, sort, quality, page) => {
  let path = `/${prefix}`;
  if (sort && sort !== 'relevance' && VALID_SLUG_RE.test(sort)) path += `/s:${sort}`;
  if (quality && VALID_SLUG_RE.test(quality)) path += `/q:${quality}`;
  path += `/${slug}`;
  if (page > 1) path += `/${page - 1}`;
  return path;
};

const resolveListRequest = async (origin, params, page) => {
  const word = String(params?.word || '').trim();
  const feed = String(params?.feed || 'best').trim();
  const sort = String(params?.sort || '').trim();
  const quality = String(params?.quality || '').trim();
  const durf = String(params?.durf || '').trim();
  const datef = String(params?.datef || '').trim();
  const category = String(params?.category || '').trim();
  const tag = String(params?.tag || '').trim();

  if (word) {
    const query = { k: word };
    if (sort) query.sort = sort;
    if (datef) query.datef = datef;
    if (durf) query.durf = durf;
    if (quality) query.quality = quality;
    if (page > 1) query.p = String(page - 1);
    return { url: buildUrl(origin, '/', query), isBest: false };
  }

  if (tag && VALID_SLUG_RE.test(tag)) {
    return {
      url: buildUrl(origin, buildCategoryOrTagPath('tags', tag, sort, quality, page)),
      isBest: false,
    };
  }

  if (category && VALID_SLUG_RE.test(category)) {
    return {
      url: buildUrl(origin, buildCategoryOrTagPath('c', category, sort, quality, page)),
      isBest: false,
    };
  }

  if (feed === 'latest') {
    const path = page <= 1 ? '/' : `/new/${page - 1}`;
    return { url: buildUrl(origin, path), isBest: false };
  }

  if (page <= 1) return { url: buildUrl(origin, '/best/'), isBest: true };
  const monthPath = await ensureBestMonth(origin);
  if (!monthPath) return { url: buildUrl(origin, '/best/'), isBest: true };
  return { url: buildUrl(origin, `${monthPath}/${page - 1}`), isBest: true };
};

const pickCover = (card) => {
  const img = card.querySelector('img');
  const candidates = [
    img?.getAttribute('data-src'),
    card.querySelector('source[type="image/jpeg"]')?.getAttribute('data-srcset'),
    card.querySelector('source[type="image/jpeg"]')?.getAttribute('srcset'),
    img?.getAttribute('src'),
  ];
  for (const raw of candidates) {
    const val = String(raw || '').trim();
    if (!val || val.startsWith('data:') || PLACEHOLDER_IMG_RE.test(val)) continue;
    return val.startsWith('//') ? `https:${val}` : val;
  }
  return '';
};

const extractPostId = (card) => {
  const links = card.querySelectorAll('a[href]');
  for (const a of links) {
    const href = String(a.getAttribute('href') || '').trim();
    const m = href.match(VIDEO_PATH_RE);
    if (m) return m[1];
  }
  return '';
};

const parseVideoCards = (document, origin, sourceId) => {
  // Agent: 兼容普通列表(.thumb-block)与新版排行榜(.video-listing > *)两套模板
  const nodes = document.querySelectorAll('.mozaique .thumb-block, .video-listing > div');
  const seen = new Set();
  const list = [];

  for (const node of nodes) {
    if (node.getAttribute('data-interactive') === '1') continue;
    if (node.querySelector('.video-interactive-mark')) continue;

    const postId = extractPostId(node);
    if (!postId || seen.has(postId)) continue;
    seen.add(postId);

    const titleAnchor = node.querySelector('.title a[href]') || node.querySelector('a[title]');
    const titleWrap = node.querySelector('.title');
    const rawTitle = titleAnchor?.getAttribute('title')
      || titleWrap?.getAttribute('title')
      || titleAnchor?.textContent
      || node.querySelector('img')?.getAttribute('alt')
      || '';
    const title = decodeEntities(rawTitle);
    if (!title) continue;

    const duration = decodeEntities(node.querySelector('.duration')?.textContent || '');
    const hd = decodeEntities(node.querySelector('.video-hd-mark')?.textContent || '');
    const author = decodeEntities(
      node.querySelector('.video-metadata .name, .metadata .name')?.textContent || '',
    );
    const views = decodeEntities(node.querySelector('.views-count')?.textContent || '');
    const tags = [hd, duration, views ? `${views} 次播放` : '', author]
      .filter(Boolean)
      .map((name) => ({ name }));

    const cover = pickCover(node);
    const imgHeaders = cover ? { Referer: `${origin}/` } : undefined;

    list.push({
      id: hash(`${sourceId}:${postId}`),
      title,
      cover,
      headers: imgHeaders,
      desc: [duration, hd, author].filter(Boolean).join(' · '),
      tags,
      action: {
        sourceId,
        entry: 'entryPost',
        params: { postId },
      },
    });
  }

  return list;
};

const extractPlayerUrl = (html, method) => {
  const re = new RegExp(`html5player\\.${method}\\(\\s*['"]([^'"]+)['"]\\s*\\)`);
  const m = html.match(re);
  return m ? unescapeJsString(m[1]) : '';
};

const extractStreams = async (html, detailUrl) => {
  const hls = extractPlayerUrl(html, 'setVideoHLS');
  if (hls) return [hls];

  const high = extractPlayerUrl(html, 'setVideoUrlHigh');
  const low = extractPlayerUrl(html, 'setVideoUrlLow');
  const mp4s = [...new Set([high, low].filter(Boolean))];
  if (mp4s.length) return mp4s;

  // Agent: 静态正则未命中时兜底走 WebView 请求嗅探 .m3u8
  const hit = await onRequest(detailUrl, ['.m3u8'], { timeoutMs: 20000, waitUntil: 'domcontentloaded' });
  return hit?.url ? [hit.url] : [];
};

const normalizePostId = (raw) => {
  const cleaned = String(raw || '').trim().replace(/^\/+/, '');
  if (VALID_POST_ID_RE.test(cleaned)) return cleaned;
  try {
    const u = new URL(cleaned);
    const path = u.pathname.replace(/^\/+/, '');
    return VALID_POST_ID_RE.test(path) ? path : '';
  } catch {
    return '';
  }
};

export const entryMeta = async ({ sourceId, origin }) => {
  const items = [];
  const pushGroup = (label, list) => {
    if (!list.length) return;
    items.push({ mode: 'line', name: label });
    items.push(...list);
  };

  pushGroup('板块', FEEDS.map((f) => ({
    mode: 'radio',
    name: f.name,
    params: f.key === 'best' ? {} : { feed: f.key },
  })));
  pushGroup('排序', SORTS.map((s) => ({
    mode: 'radio',
    name: s.name,
    params: s.key === 'relevance' ? {} : { sort: s.key },
  })));
  pushGroup('清晰度', QUALITIES.map((q) => ({
    mode: 'radio',
    name: q.name,
    params: q.key ? { quality: q.key } : {},
  })));
  pushGroup('时长（搜索）', DURATIONS.map((d) => ({
    mode: 'radio',
    name: d.name,
    params: d.key ? { durf: d.key } : {},
  })));
  pushGroup('时间（搜索）', DATES.map((d) => ({
    mode: 'radio',
    name: d.name,
    params: d.key ? { datef: d.key } : {},
  })));
  pushGroup('分类', [
    { mode: 'radio', name: '全部', params: { category: '' } },
    ...CATEGORIES.map((c) => ({
      mode: 'radio',
      name: c.name,
      params: { category: c.slug },
    })),
  ]);

  const tags = await fetchPopularTags(origin).catch(() => []);
  if (tags.length) {
    const slice = tags.slice(0, TAG_INITIAL_SIZE).map((t) => ({
      mode: 'radio',
      name: t.name,
      params: { tag: t.slug },
    }));
    const more = buildTagMoreItem(tags.length, slice.length, sourceId);
    pushGroup('热门标签', more ? [...slice, more] : slice);
  }

  return items;
};

export const entryMetaMore = async ({ sourceId, origin, params = {} }) => {
  const tags = await fetchPopularTags(origin).catch(() => []);
  const start = Math.max(0, Number(params.offset) || TAG_INITIAL_SIZE);
  const chunk = tags.slice(start, start + TAG_PAGE_SIZE).map((t) => ({
    mode: 'radio',
    name: t.name,
    params: { tag: t.slug },
  }));
  const loaded = start + chunk.length;
  const more = buildTagMoreItem(tags.length, loaded, sourceId);
  return more ? [...chunk, more] : chunk;
};

export const entryList = async ({ sourceId, origin, params = {}, page }) => {
  const p = Math.max(1, Number(params.page ?? page) || 1);
  const { url, isBest } = await resolveListRequest(origin, params, p);
  const html = await fetchHtml(url);
  if (isBest && p <= 1) {
    const monthPath = parseBestMonthFromHtml(html);
    if (monthPath) cachedBestMonth = monthPath;
  }
  const { document } = parseHTML(html);
  return parseVideoCards(document, origin, sourceId);
};

const extractDetailTags = (document) => {
  const tags = [];
  const seen = new Set();
  for (const a of document.querySelectorAll('.video-tags-list a[href^="/tags/"]')) {
    const m = (a.getAttribute('href') || '').match(/^\/tags\/([a-zA-Z0-9][a-zA-Z0-9_-]*)\/?$/);
    if (!m || seen.has(m[1])) continue;
    seen.add(m[1]);
    const name = decodeEntities(a.textContent || m[1]);
    if (!name) continue;
    tags.push({ name, params: { tag: m[1] } });
    if (tags.length >= 20) break;
  }
  return tags;
};

export const entryPost = async ({ sourceId, origin, params = {} }) => {
  const id = normalizePostId(params.postId || params.url || params.id);
  if (!id) throw new Error('无效的视频路径');

  const detailUrl = buildUrl(origin, `/${id}`);
  const html = await fetchHtml(detailUrl);
  const { document } = parseHTML(html);

  const title = decodeEntities(
    document.querySelector('meta[property="og:title"]')?.getAttribute('content')
      || extractPlayerUrl(html, 'setVideoTitle')
      || document.querySelector('h2.page-title')?.textContent
      || id,
  );
  const cover = String(
    document.querySelector('meta[property="og:image"]')?.getAttribute('content')
      || extractPlayerUrl(html, 'setThumbUrl')
      || '',
  ).trim();
  const duration = decodeEntities(document.querySelector('span.duration')?.textContent || '');
  const uploader = decodeEntities(
    extractPlayerUrl(html, 'setUploaderName')
      || document.querySelector('.main-uploader .name')?.textContent
      || '',
  );

  const streams = await extractStreams(html, detailUrl);
  if (!streams.length) throw new Error('未提取到可播放的视频地址');

  const headers = { Referer: `${origin}/` };
  return {
    id: hash(`${sourceId}:${id}`),
    title,
    cover,
    headers,
    desc: [duration, uploader].filter(Boolean).join(' · '),
    tags: extractDetailTags(document),
    items: [
      {
        title: streams[0].includes('.m3u8') ? 'HLS 自适应画质' : '默认播放',
        data: streams,
        headers,
      },
    ],
  };
};
