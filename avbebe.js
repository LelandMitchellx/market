const { parseHTML } = await import('https://gcore.jsdelivr.net/npm/linkedom/worker.min.js');

// Agent: Avbebe 规则源（WordPress REST API + play.52cute.com/acg m3u8 双通道通杀全站免费全片，支持多集 AI 短剧与泡面番懒加载）
export default {
  id: 'avbebe.org',
  baseHost: 'avbebe.org',
  name: 'Avbebe',
  hosts: ['avbebe.org', 'avbebe.com', 'avbebe.love'],
  mode: 'video',
  postPatterns: ['^/archives/\\d+'],
  tags: ['JAV', '里番', 'AI'],
  nsfw: true,
};

const PAGE_SIZE = 18;
const POST_PATH_RE = /^\/archives\/(\d+)/i;
const PLAY_EMBED_RE = /https?:\/\/play\.52cute\.com\/e\/([A-Za-z0-9_-]+)/i;

const CATEGORIES = [
  { key: '4380', name: '新番' },
  { key: '466', name: '动画卡通' },
  { key: '4304', name: '3D动画' },
  { key: '13684', name: '同人动画' },
  { key: '1710', name: '泡面番' },
  { key: '13683', name: 'Motion Anime' },
  { key: '13685', name: 'MMD' },
  { key: '1807', name: '高清中字' },
  { key: '4583', name: '高清素人' },
  { key: '9546', name: '马赛克破解' },
  { key: '18495', name: '华语AI剧' },
  { key: '19261', name: '男同AI剧' },
  { key: '9875', name: '华语AV-片商' },
  { key: '7639', name: '华语AV-素人' },
  { key: '18411', name: '华语AV-探花' },
  { key: '18408', name: '绝美逸品' },
  { key: '13099', name: 'CoserAV' },
  { key: '467', name: '成人漫画视频' },
];

const SORTS = [
  { key: 'desc', name: '最新' },
  { key: 'asc', name: '最早' },
];

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  copy: '©',
};

const decodeEntities = (raw) =>
  String(raw || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code) => {
    const lower = code.toLowerCase();
    if (NAMED_ENTITIES[lower]) return NAMED_ENTITIES[lower];
    if (lower.startsWith('#x')) return String.fromCodePoint(parseInt(lower.slice(2), 16));
    if (lower.startsWith('#')) return String.fromCodePoint(parseInt(lower.slice(1), 10));
    return m;
  });

const stripHtml = (raw) => decodeEntities(String(raw || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

const formatDate = (raw) => {
  const m = String(raw || '').match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : '';
};

const normalizePage = (raw) => {
  const num = Number(raw);
  return Number.isFinite(num) && num >= 1 ? Math.floor(num) : 1;
};

const extractPostId = (params = {}) => {
  const direct = String(params.postId || params.id || '').trim();
  if (/^\d+$/.test(direct)) return direct;
  const rawUrl = String(params.url || '').trim();
  if (!rawUrl) return '';
  try {
    const u = new URL(rawUrl, 'https://avbebe.org');
    return u.pathname.match(POST_PATH_RE)?.[1] || '';
  } catch {
    return rawUrl.match(/\/archives\/(\d+)/i)?.[1] || '';
  }
};

const resolveUrl = (raw, base) => {
  const s = String(raw || '').trim();
  if (!s) return undefined;
  try {
    return new URL(s, base).href;
  } catch {
    return undefined;
  }
};

const play52cuteHeaders = () => ({
  Referer: 'https://play.52cute.com/',
  Origin: 'https://play.52cute.com',
});

const acgHeaders = (origin) => ({
  Referer: `${origin}/`,
  Origin: origin,
});

const fetchJson = async (url, { cached = false } = {}) => {
  const res = await fetch(url, { cached });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
};

const mapEmbeddedTerms = (post) => {
  const groups = Array.isArray(post?._embedded?.['wp:term']) ? post._embedded['wp:term'] : [];
  const tags = [];
  const seen = new Set();
  for (const group of groups) {
    if (!Array.isArray(group)) continue;
    for (const term of group) {
      if (!term?.id || !term?.name) continue;
      if (term.taxonomy === 'category') {
        const key = `c:${term.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        tags.push({ name: decodeEntities(term.name), params: { category: String(term.id) } });
      } else if (term.taxonomy === 'post_tag') {
        const key = `t:${term.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        tags.push({ name: decodeEntities(term.name), params: { tag: String(term.id) } });
      }
    }
  }
  return tags;
};

const mapCover = (post, origin) => {
  const media = post?._embedded?.['wp:featuredmedia']?.[0];
  const candidate = media?.source_url || media?.media_details?.sizes?.medium_large?.source_url || media?.media_details?.sizes?.large?.source_url;
  return resolveUrl(candidate, origin);
};

// Agent: 解析 play.52cute.com/e/{id} 页面中的 m3u8 直链与多集清单
const parse52cuteEmbed = async (embedId, origin) => {
  const embedUrl = `https://play.52cute.com/e/${embedId}`;
  const res = await fetch(embedUrl, {
    headers: { Referer: `${origin}/` },
  });
  if (!res.ok) throw new Error(`播放器请求失败 (${res.status})`);
  const html = await res.text();
  const m3u8 = html.match(/<source[^>]+src=["']([^"']+\.m3u8[^"']*)["']/i)?.[1]
    || html.match(/https?:\/\/pb\.52cute\.com\/[^"'\\\s<>]+\.m3u8[^"'\\\s<>]*/i)?.[0];
  if (!m3u8) throw new Error('未找到可用播放地址');

  let episodes = [];
  const rawPlaylist = html.match(/data-[a-z-]+="([^"]*episodes[^"]*)"/i)?.[1];
  if (rawPlaylist) {
    try {
      const parsed = JSON.parse(decodeEntities(rawPlaylist));
      if (Array.isArray(parsed?.episodes)) episodes = parsed.episodes;
    } catch {
      episodes = [];
    }
  }

  return {
    embedId,
    m3u8: decodeEntities(m3u8),
    episodes,
  };
};

// Agent: 解析 Elementor 页面内嵌 div[data-item] 的 fMP4 playlist.m3u8 直链（支持多集泡面番）
const parseAcgDataItems = (html, origin) => {
  const { document } = parseHTML(html);
  const items = [];
  const seen = new Set();

  for (const el of document.querySelectorAll('div[data-item]')) {
    const raw = el.getAttribute('data-item');
    if (!raw) continue;
    let parsed;
    try {
      parsed = JSON.parse(decodeEntities(raw));
    } catch {
      continue;
    }
    const sources = Array.isArray(parsed?.sources) ? parsed.sources : [];
    for (const s of sources) {
      const src = resolveUrl(String(s?.src || '').replace(/\\\//g, '/'), origin);
      if (!src || !/\.(?:m3u8|mp4)(?:[?#]|$)/i.test(src) || seen.has(src)) continue;
      seen.add(src);
      items.push(src);
    }
  }

  return items;
};

export const entryMeta = async ({ origin }) => {
  const items = [
    { mode: 'line', name: '分类' },
    { mode: 'radio', name: '全部', params: { category: '' } },
    ...CATEGORIES.map((c) => ({
      mode: 'radio',
      name: c.name,
      params: { category: c.key },
    })),
    { mode: 'line', name: '排序' },
    ...SORTS.map((s) => ({
      mode: 'radio',
      name: s.name,
      params: { order: s.key },
    })),
  ];

  // Agent: 动态拉取热门标签，网络异常时保留基础筛选行不阻断列表加载
  const tagsUrl = buildUrl(origin, '/wp-json/wp/v2/tags', {
    per_page: '20',
    orderby: 'count',
    order: 'desc',
    _fields: 'id,name,count',
  });
  const tags = await fetchJson(tagsUrl, { cached: true }).catch(() => []);
  if (Array.isArray(tags) && tags.length) {
    items.push({ mode: 'line', name: '热门标签' });
    items.push({ mode: 'radio', name: '不限', params: { tag: '' } });
    for (const t of tags) {
      if (!t?.id || !t?.name) continue;
      items.push({
        mode: 'radio',
        name: decodeEntities(t.name),
        params: { tag: String(t.id) },
      });
    }
  }

  return items;
};

export const entryList = async ({ origin, sourceId, params = {}, page }) => {
  const currentPage = normalizePage(params.page ?? page);
  const query = {
    per_page: String(PAGE_SIZE),
    page: String(currentPage),
    order: params.order === 'asc' ? 'asc' : 'desc',
    _embed: 'wp:featuredmedia,wp:term',
    _fields: 'id,date,title,link,excerpt,_links,_embedded',
  };

  if (params.category) query.categories = String(params.category);
  if (params.tag) query.tags = String(params.tag);
  const word = String(params.word || '').trim();
  if (word) query.search = word;

  const url = buildUrl(origin, '/wp-json/wp/v2/posts', query);
  const res = await fetch(url);
  if (res.status === 400) return [];
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const rows = await res.json();
  if (!Array.isArray(rows)) return [];

  return rows
    .filter((row) => row?.id)
    .map((row) => {
      const postId = String(row.id);
      const postUrl = resolveUrl(row.link, origin) || buildUrl(origin, `/archives/${postId}`);
      const title = stripHtml(row.title?.rendered) || postId;
      const date = formatDate(row.date);
      const excerpt = stripHtml(row.excerpt?.rendered);
      const description = [date, excerpt].filter(Boolean).join(' · ') || undefined;

      return {
        id: hash(`${sourceId}:${postId}`),
        mode: 'video',
        url: postUrl,
        title,
        cover: mapCover(row, origin),
        description,
        tags: mapEmbeddedTerms(row),
        action: {
          sourceId,
          entry: 'entryPost',
          params: { postId, url: postUrl },
        },
      };
    });
};

export const entryPost = async ({ origin, sourceId, params = {} }) => {
  const postId = extractPostId(params);
  if (!postId) throw new Error('无法解析文章编号');

  const postUrl = buildUrl(origin, `/archives/${postId}`);
  const apiUrl = buildUrl(origin, `/wp-json/wp/v2/posts/${postId}`, {
    _embed: 'wp:featuredmedia,wp:term',
    _fields: 'id,date,title,link,excerpt,content,_links,_embedded',
  });
  const post = await fetchJson(apiUrl);
  const title = stripHtml(post?.title?.rendered) || postId;
  const cover = mapCover(post, origin);
  const date = formatDate(post?.date);
  const contentHtml = String(post?.content?.rendered || '');
  const description = [date, stripHtml(contentHtml)].filter(Boolean).join(' · ').slice(0, 220) || undefined;
  const tags = mapEmbeddedTerms(post);
  const canonicalUrl = resolveUrl(post?.link, origin) || postUrl;

  let embedId = contentHtml.match(PLAY_EMBED_RE)?.[1] || '';
  let acgSources = embedId ? [] : parseAcgDataItems(contentHtml, origin);

  if (!embedId && !acgSources.length) {
    const pageRes = await fetch(canonicalUrl, { headers: { Referer: `${origin}/` } });
    if (!pageRes.ok) throw new Error(`详情页请求失败 (${pageRes.status})`);
    const pageHtml = await pageRes.text();
    embedId = pageHtml.match(PLAY_EMBED_RE)?.[1] || '';
    if (!embedId) acgSources = parseAcgDataItems(pageHtml, origin);
  }

  let items = [];
  if (embedId) {
    const parsed = await parse52cuteEmbed(embedId, origin);
    const headers = play52cuteHeaders();
    if (parsed.episodes.length > 1) {
      items = parsed.episodes.map((ep, idx) => {
        const epId = String(ep.id || '');
        const epNum = ep.number ?? idx + 1;
        const epTitle = String(ep.title || `第 ${epNum} 集`).trim();
        if (epId === embedId) {
          return { type: 'video', title: epTitle, cover, data: [parsed.m3u8], headers };
        }
        return {
          type: 'video',
          title: epTitle,
          cover,
          data: [],
          action: {
            sourceId,
            entry: 'entryPlay',
            params: { embedId: epId, title: epTitle },
          },
        };
      });
    } else {
      items = [{ type: 'video', title, cover, data: [parsed.m3u8], headers }];
    }
  } else if (acgSources.length) {
    const headers = acgHeaders(origin);
    items = acgSources.map((src, idx) => {
      const epTitle = acgSources.length > 1 ? `第 ${idx + 1} 集` : title;
      return { type: 'video', title: epTitle, cover, data: [src], headers };
    });
  }

  if (!items.length) throw new Error('未找到可用播放源');

  return {
    id: hash(`${sourceId}:${postId}`),
    mode: 'video',
    url: canonicalUrl,
    title,
    cover,
    description,
    tags,
    items,
  };
};

export const entryPlay = async ({ origin, params = {} }) => {
  const embedId = String(params.embedId || '').trim();
  if (!embedId) throw new Error('缺少剧集播放标识');
  const parsed = await parse52cuteEmbed(embedId, origin);
  return {
    type: 'video',
    title: String(params.title || '播放').trim(),
    data: [parsed.m3u8],
    headers: play52cuteHeaders(),
  };
};
