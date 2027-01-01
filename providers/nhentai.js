// Agent: NHentai 纯 JSON API (v2) 规则源：免过盾动态拉取 Top 热门标签/原作、多维正交组合筛选、车牌号直达与规范英文标签输出（由宿主全局翻译系统统一汉化）
export default {
  id: 'nhentai',
  baseHost: 'nhentai.net',
  name: 'NHentai',
  hosts: ['nhentai.net'],
  mode: 'comic',
  postPatterns: ['^/g/\\d+'],
  tags: ['本子'],
  nsfw: true,
};

const DEFAULT_THUMB_SERVER = 'https://t3.nhentai.net';
const DEFAULT_IMAGE_SERVER = 'https://i3.nhentai.net';
const MIN_META_COUNT = 100;

const isZhLang = (lang) => !lang || String(lang).toLowerCase().startsWith('zh');

const META_MORE_SECTIONS = {
  tag: { paramKey: 'tag', zh: '加载更多标签', en: 'Load more tags' },
  parody: { paramKey: 'parody', zh: '加载更多同人原作', en: 'Load more parodies' },
};

const LANGUAGE_ID_MAP = {
  29963: 'chinese',
  6346: 'japanese',
  12227: 'english',
};

const FALLBACK_LANGUAGES = ['japanese', 'chinese', 'english', 'translated'];
const FALLBACK_CATEGORIES = ['doujinshi', 'manga'];

const TAG_TYPE_ORDER = {
  parody: 0,
  character: 1,
  artist: 2,
  group: 3,
  language: 4,
  category: 5,
  tag: 6,
};

const SEARCH_NAMESPACES = ['language', 'category', 'tag', 'parody', 'character', 'artist', 'group'];

let cdnServers = {
  thumb: DEFAULT_THUMB_SERVER,
  image: DEFAULT_IMAGE_SERVER,
};

const fetchJson = async (url, { cached = false } = {}) => {
  const res = await fetch(url, cached ? { cached: true } : undefined);
  if (!res.ok) throw new Error(`NHentai 请求失败 (${res.status}): ${url}`);
  return res.json();
};

const resolveAssetUrl = (path, base) => {
  const clean = String(path || '').trim();
  if (!clean) return undefined;
  try {
    return new URL(clean, base).toString();
  } catch (_) {
    return clean;
  }
};

const toStringList = (value) => {
  if (Array.isArray(value)) {
    return value.map((item) => String(item ?? '').trim()).filter(Boolean);
  }
  const single = String(value ?? '').trim();
  return single ? [single] : [];
};

const formatQueryToken = (namespace, raw) => {
  const clean = raw.replace(/"/g, '').trim();
  if (!clean) return '';
  return /\s/.test(clean) ? `${namespace}:"${clean}"` : `${namespace}:${clean}`;
};

const buildSearchQuery = (params) => {
  const tokens = [];
  for (const ns of SEARCH_NAMESPACES) {
    for (const val of toStringList(params[ns])) {
      const token = formatQueryToken(ns, val);
      if (token) tokens.push(token);
    }
  }
  const word = String(params.word ?? '').trim();
  if (word) tokens.push(word);
  return tokens.join(' ');
};

const extractGalleryId = (params) => {
  if (params?.id != null && /^\d+$/.test(String(params.id).trim())) {
    return String(params.id).trim();
  }
  const raw = String(params?.url || params?.link || '').trim();
  return raw.match(/\/(?:g|api\/v2\/galleries)\/(\d+)/)?.[1] || '';
};

const formatUploadDate = (unixSeconds) => {
  const ts = Number(unixSeconds);
  if (!Number.isFinite(ts) || ts <= 0) return '';
  const d = new Date(ts * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const mapListCard = (item, { origin, sourceId }) => {
  const idStr = String(item.id);
  const detailApiUrl = `${origin}/api/v2/galleries/${idStr}`;
  const webUrl = `${origin}/g/${idStr}/`;
  const tags = [];
  if (item.num_pages) tags.push(`${item.num_pages}P`);
  if (Array.isArray(item.tag_ids)) {
    for (const tid of item.tag_ids) {
      const lang = LANGUAGE_ID_MAP[tid];
      if (lang) {
        tags.push({ name: lang, params: { language: lang } });
        break;
      }
    }
  }
  if (item.num_favorites > 0) tags.push(`♥${item.num_favorites}`);

  return {
    mode: 'comic',
    id: hash(`${sourceId}:${idStr}`),
    title: String(item.japanese_title || item.english_title || idStr).trim(),
    cover: resolveAssetUrl(item.thumbnail, cdnServers.thumb),
    url: webUrl,
    tags,
    action: { sourceId, entry: 'entryPost', params: { id: item.id, url: detailApiUrl } },
  };
};

const mapDetailToListCard = (data, { origin, sourceId }) => {
  const idStr = String(data.id);
  const detailApiUrl = `${origin}/api/v2/galleries/${idStr}`;
  const webUrl = `${origin}/g/${idStr}/`;
  const tags = [];
  if (data.num_pages) tags.push(`${data.num_pages}P`);
  const langTag = (data.tags || []).find((t) => t?.type === 'language' && LANGUAGE_ID_MAP[t.id]);
  if (langTag) tags.push({ name: langTag.name, params: { language: langTag.name } });
  if (data.num_favorites > 0) tags.push(`♥${data.num_favorites}`);

  return {
    mode: 'comic',
    id: hash(`${sourceId}:${idStr}`),
    title: String(data.title?.japanese || data.title?.pretty || data.title?.english || idStr).trim(),
    cover: resolveAssetUrl(data.thumbnail?.path || data.cover?.path, cdnServers.thumb),
    url: webUrl,
    tags,
    action: { sourceId, entry: 'entryPost', params: { id: data.id, url: detailApiUrl } },
  };
};

const buildChoiceItems = (res, paramKey) => {
  const seen = new Set();
  const items = [];
  for (const item of res?.result || []) {
    const name = String(item?.name || '').trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    items.push({ mode: 'choice', name, params: { [paramKey]: name } });
  }
  return items;
};

const buildMoreItem = ({ res, section, page, sourceId, lang }) => {
  const spec = META_MORE_SECTIONS[section];
  if (!spec) return null;
  const numPages = Number(res?.num_pages) || 0;
  if (numPages > 0 && page >= numPages) return null;
  if (!Array.isArray(res?.result) || res.result.length === 0) return null;
  if (numPages === 0 && res.result.length < 100) return null;
  return {
    mode: 'more',
    name: isZhLang(lang) ? spec.zh : spec.en,
    action: {
      sourceId,
      entry: 'entryMetaMore',
      params: { section, page: page + 1 },
    },
  };
};

// Agent: 并发拉取官方 v2 首屏分类与第 1 页热门标签/同人原作（随 ctx.lang 输出对应语言标题，每组附带 entryMetaMore 动态续延句柄）
export const entryMeta = async ({ origin, sourceId, lang }) => {
  const zh = isZhLang(lang);
  const safeFetch = (path, query) =>
    fetchJson(buildUrl(origin, path, query), { cached: true }).catch(() => null);

  const [langRes, cateRes, parodyRes, tagRes, cfgRes] = await Promise.all([
    safeFetch('/api/v2/tags/language'),
    safeFetch('/api/v2/tags/category'),
    safeFetch('/api/v2/tags/parody', { sort: 'popular', page: 1 }),
    safeFetch('/api/v2/tags/tag', { sort: 'popular', page: 1 }),
    safeFetch('/api/v2/config'),
  ]);

  if (Array.isArray(cfgRes?.thumb_servers) && cfgRes.thumb_servers[0]) {
    cdnServers = {
      thumb: cfgRes.thumb_servers[0],
      image:
        (Array.isArray(cfgRes?.image_servers) && cfgRes.image_servers[0]) || DEFAULT_IMAGE_SERVER,
    };
  }

  const pickNames = (res, { minCount = 0, fallback = [] } = {}) => {
    const seen = new Set();
    const list = [];
    for (const item of res?.result || []) {
      const name = String(item?.name || '').trim();
      if (!name || seen.has(name) || (item.count ?? 0) < minCount) continue;
      seen.add(name);
      list.push(name);
    }
    return list.length > 0 ? list : fallback;
  };

  const languages = pickNames(langRes, { minCount: MIN_META_COUNT, fallback: FALLBACK_LANGUAGES });
  const categories = pickNames(cateRes, { minCount: MIN_META_COUNT, fallback: FALLBACK_CATEGORIES });
  const parodyItems = buildChoiceItems(parodyRes, 'parody');
  const parodyMore = buildMoreItem({ res: parodyRes, section: 'parody', page: 1, sourceId, lang });
  const tagItems = buildChoiceItems(tagRes, 'tag');
  const tagMore = buildMoreItem({ res: tagRes, section: 'tag', page: 1, sourceId, lang });

  const items = [
    { mode: 'line', name: zh ? '排序方式' : 'Sort' },
    { mode: 'radio', name: zh ? '最新发布' : 'Recent', params: { sort: 'date' } },
    { mode: 'radio', name: zh ? '今日热门' : 'Popular Today', params: { sort: 'popular-today' } },
    { mode: 'radio', name: zh ? '本周热门' : 'Popular Week', params: { sort: 'popular-week' } },
    { mode: 'radio', name: zh ? '本月热门' : 'Popular Month', params: { sort: 'popular-month' } },
    { mode: 'radio', name: zh ? '全部热门' : 'Popular All', params: { sort: 'popular' } },

    { mode: 'line', name: zh ? '语言分类' : 'Language' },
    ...languages.map((name) => ({ mode: 'radio', name, params: { language: name } })),

    { mode: 'line', name: zh ? '内容类别' : 'Category' },
    ...categories.map((name) => ({ mode: 'radio', name, params: { category: name } })),
  ];

  if (parodyItems.length > 0) {
    items.push({ mode: 'line', name: zh ? '同人原作' : 'Parody' }, ...parodyItems);
    if (parodyMore) items.push(parodyMore);
  }

  if (tagItems.length > 0) {
    items.push({ mode: 'line', name: zh ? '热门标签' : 'Popular Tags' }, ...tagItems);
    if (tagMore) items.push(tagMore);
  }

  return items;
};

// Agent: 独立分页续延入口，按需加载指定分类（tag / parody）的下一页热门标签，零侵入首屏 entryMeta
export const entryMetaMore = async ({ origin, sourceId, lang, params }) => {
  const section = String(params?.section || 'tag').trim();
  const spec = META_MORE_SECTIONS[section];
  if (!spec) return [];
  const page = Math.max(1, Number(params?.page) || 2);
  const res = await fetchJson(buildUrl(origin, `/api/v2/tags/${section}`, { sort: 'popular', page }), {
    cached: true,
  });
  const items = buildChoiceItems(res, spec.paramKey);
  const nextMore = buildMoreItem({ res, section, page, sourceId, lang });
  return nextMore ? [...items, nextMore] : items;
};

export const entryList = async ({ origin, sourceId, params }) => {
  const {
    word,
    tag_id,
    sort,
    page = 1,
    language,
    category,
    tag,
    parody,
    character,
    artist,
    group,
    ...filters
  } = params;

  const cleanWord = String(word ?? '').trim();
  const nsParams = { language, category, tag, parody, character, artist, group };
  const hasNsFilter = SEARCH_NAMESPACES.some((ns) => toStringList(nsParams[ns]).length > 0);

  // Agent: 搜索框输入纯数字车牌号（如 710332）时直达对应本子详情，弥补 v2 search 不索引 ID 的缺口
  if (/^\d+$/.test(cleanWord) && !hasNsFilter && !tag_id && Number(page) === 1) {
    const directRes = await fetch(buildUrl(origin, `/api/v2/galleries/${cleanWord}`)).catch(
      () => null,
    );
    if (directRes?.ok) {
      const detail = await directRes.json().catch(() => null);
      if (detail?.id) return [mapDetailToListCard(detail, { origin, sourceId })];
    }
  }

  const query = buildSearchQuery({ ...nsParams, word: cleanWord });
  const url =
    !query && tag_id
      ? buildUrl(origin, '/api/v2/galleries/tagged', {
        tag_id,
        sort: sort || 'date',
        ...filters,
        page,
      })
      : query
        ? buildUrl(origin, '/api/v2/search', { query, sort: sort || 'date', ...filters, page })
        : sort && sort !== 'date'
          ? buildUrl(origin, '/api/v2/search', { query: '*', sort, ...filters, page })
          : buildUrl(origin, '/api/v2/galleries', { ...filters, page });

  const res = await fetchJson(url);
  return (res.result || []).map((item) => mapListCard(item, { origin, sourceId }));
};

export const entryPost = async ({ origin, sourceId, lang, params }) => {
  const galleryId = extractGalleryId(params);
  const rawUrl = String(params.url || params.link || '').trim();
  const targetUrl = galleryId
    ? buildUrl(origin, `/api/v2/galleries/${galleryId}`)
    : rewriteHost(rawUrl, origin);

  const data = await fetchJson(targetUrl);
  const resolvedId = String(data.id || galleryId || '').trim();
  const title = String(
    data.title?.pretty || data.title?.japanese || data.title?.english || resolvedId,
  ).trim();

  const rawTags = Array.isArray(data.tags) ? data.tags.filter((t) => t?.name && t?.id != null) : [];
  const artistTag =
    rawTags.find((t) => t.type === 'artist') || rawTags.find((t) => t.type === 'group');
  const author = artistTag
    ? { name: artistTag.name, params: { tag_id: String(artistTag.id) } }
    : undefined;

  const sortedTags = [...rawTags].sort(
    (a, b) => (TAG_TYPE_ORDER[a.type] ?? 99) - (TAG_TYPE_ORDER[b.type] ?? 99),
  );
  const tags = [
    ...(data.num_pages ? [`${data.num_pages}P`] : []),
    ...sortedTags.map((t) => ({ name: t.name, params: { tag_id: String(t.id) } })),
  ];

  const metaParts = [];
  if (resolvedId) metaParts.push(`#${resolvedId}`);
  if (data.num_pages) metaParts.push(`${data.num_pages}P`);
  if (data.num_favorites > 0) metaParts.push(`♥ ${data.num_favorites}`);
  const uploadDate = formatUploadDate(data.upload_date);
  if (uploadDate) metaParts.push(uploadDate);

  const altTitles = [data.title?.japanese, data.title?.english]
    .map((v) => String(v || '').trim())
    .filter((v, idx, arr) => v && v !== title && arr.indexOf(v) === idx);
  const description = [metaParts.join(' · '), ...altTitles].filter(Boolean).join('\n') || undefined;

  return {
    id: resolvedId ? hash(`${sourceId}:${resolvedId}`) : undefined,
    mode: 'comic',
    url: resolvedId ? `${origin}/g/${resolvedId}/` : targetUrl,
    title,
    cover: resolveAssetUrl(data.cover?.path, cdnServers.thumb),
    author,
    description,
    tags,
    items: [
      {
        type: 'comic',
        title: isZhLang(lang) ? '全本阅读' : 'Read All',
        data: (data.pages || [])
          .map((p) => resolveAssetUrl(p.path, cdnServers.image))
          .filter(Boolean),
      },
    ],
  };
};
