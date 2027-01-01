const { match, P } = await import('https://gcore.jsdelivr.net/npm/ts-pattern/dist/index.js');
const { parseHTML } = await import('https://gcore.jsdelivr.net/npm/linkedom/worker.min.js');

// Agent: 绅士会所（hentaiclub.net）语义化图集源：HTTP 直连零 CF，按篇数排序的热门标签 + 分页展开，
// 详情页一次性返回全部高清 WebP 直链（宿主 card.view.dart 暂未给 photo 接独立视图，故复用 comic 阅读器）。
const INITIAL_TAG_LIMIT = 24;
const TAG_MORE_PAGE_SIZE = 40;
const SORTS = [
  { name: '全部', value: '' },
  { name: 'R-15', value: 'r15' },
  { name: 'R-18', value: 'r18' },
];

export default {
  id: 'hentaiclub.net',
  baseHost: 'www.hentaiclub.net',
  name: '绅士会所',
  hosts: ['www.hentaiclub.net', 'hentaiclub.net'],
  mode: 'comic',
  postPatterns: ['^/r(?:15|18)/\\d+\\.html'],
  tags: ['写真', 'Cosplay'],
  nsfw: true,
};

let cachedTagOrigin = '';
let cachedSortedTags = [];

const cleanText = (value) => String(value || '').replace(/\s+/g, ' ').trim();

const normalizeUrl = (raw, base) => {
  const value = String(raw || '').trim();
  if (!value) return '';
  if (/^\/\//.test(value)) return `https:${value}`;
  try {
    return new URL(value, base).href;
  } catch {
    return value;
  }
};

const extractPostId = (raw) => {
  const matchId = String(raw || '').match(/\/(r15|r18)\/(\d+)\.html/i);
  return matchId ? `${matchId[1].toLowerCase()}-${matchId[2]}` : '';
};

const decodeTagSlug = (href) => {
  const raw = String(href || '').match(/\/tag\/([^/]+)\/?/i)?.[1] || '';
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
};

const fetchText = async (url, { cached = false } = {}) => {
  const res = await fetch(url, cached ? { cached: true } : undefined);
  return res.text();
};

const fetchDoc = async (url, options) => parseHTML(await fetchText(url, options)).document;

const loadSortedTags = async (origin) => {
  if (cachedTagOrigin === origin && cachedSortedTags.length > 0) return cachedSortedTags;
  const html = await fetchText(buildUrl(origin, '/tagshow.html'), { cached: true });
  const document = parseHTML(html).document;
  const seen = new Set();
  const tags = [];
  for (const el of document.querySelectorAll('a.tag-link[href*="/tag/"]')) {
    const name = cleanText(el.textContent);
    const tag = decodeTagSlug(el.getAttribute('href'));
    if (!name || !tag || seen.has(tag)) continue;
    seen.add(tag);
    const countMatch = String(el.getAttribute('title') || '').match(/(\d+)\s*篇/);
    tags.push({ name, tag, count: countMatch ? Number(countMatch[1]) : 0 });
  }
  tags.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  cachedTagOrigin = origin;
  cachedSortedTags = tags;
  return tags;
};

const buildTagMoreItem = (sourceId, offset, total) => ({
  mode: 'more',
  name: `加载更多 (${Math.min(offset, total)}/${total})`,
  action: {
    sourceId,
    entry: 'entryMetaMore',
    params: { section: 'tag', offset },
  },
});

const toTagRadio = (item) => ({
  mode: 'radio',
  name: item.name,
  params: { tag: item.tag },
});

const parseListCards = (document, baseUrl, sourceId) =>
  [...document.querySelectorAll('main .item, .item')]
    .map((el) => {
      const linkEl = el.querySelector('.item-title a.tile[href]') || el.querySelector('a[href*="/r15/"], a[href*="/r18/"]');
      const href = linkEl?.getAttribute('href') || '';
      const postId = extractPostId(href);
      if (!postId) return null;

      const fullUrl = normalizeUrl(href, baseUrl);
      const imgEl = el.querySelector('img.item-img');
      const rawCover = imgEl?.getAttribute('data-original') || imgEl?.getAttribute('src') || '';
      const cover = rawCover.includes('thumbnail.gif') ? '' : normalizeUrl(rawCover, baseUrl);
      const title = cleanText(
        el.querySelector('.item-link-text')?.textContent || linkEl?.textContent || imgEl?.getAttribute('alt') || '',
      );
      if (!title) return null;

      const tags = [];
      const sortText = cleanText(el.querySelector('.item-sort')?.textContent);
      const sortSlug = postId.startsWith('r18-') ? 'r18' : 'r15';
      if (sortText) tags.push({ name: sortText, params: { sort: sortSlug } });
      const countText = cleanText(el.querySelector('.item-num')?.textContent).replace(/[[\]\s]/g, '');
      if (countText) tags.push(countText);

      return {
        mode: 'comic',
        id: hash(`${sourceId}:${postId}`),
        title,
        ...(cover ? { cover } : {}),
        url: fullUrl,
        tags,
        action: { sourceId, entry: 'entryPost', params: { id: postId, url: fullUrl } },
      };
    })
    .filter(Boolean);

const extractDetailImages = (document, baseUrl) => {
  const seen = new Set();
  const images = [];
  const pushUrl = (raw) => {
    const abs = normalizeUrl(raw, baseUrl);
    if (!abs || abs.includes('thumbnail.gif') || seen.has(abs)) return;
    seen.add(abs);
    images.push(abs);
  };

  for (const a of document.querySelectorAll('#masonry a.gallery-item[href], a.gallery-item[href]')) {
    pushUrl(a.getAttribute('href'));
  }
  if (images.length === 0) {
    for (const img of document.querySelectorAll('#masonry img.post-item-img, img.post-item-img')) {
      pushUrl(img.getAttribute('data-original') || img.getAttribute('src'));
    }
  }
  return images;
};

export const entryMeta = async ({ origin, sourceId }) => {
  const items = [
    { mode: 'line', name: '分类' },
    ...SORTS.map((sort) => ({
      mode: 'radio',
      name: sort.name,
      params: sort.value ? { sort: sort.value } : {},
    })),
  ];

  const tags = await loadSortedTags(origin);
  if (tags.length > 0) {
    items.push({ mode: 'line', name: '热门标签' });
    items.push(...tags.slice(0, INITIAL_TAG_LIMIT).map(toTagRadio));
    if (tags.length > INITIAL_TAG_LIMIT) {
      items.push(buildTagMoreItem(sourceId, INITIAL_TAG_LIMIT, tags.length));
    }
  }
  return items;
};

export const entryMetaMore = async ({ origin, sourceId, params = {} }) => {
  if (params.section && params.section !== 'tag') return [];
  const offset = Math.max(0, Number(params.offset) || 0);
  const tags = await loadSortedTags(origin);
  if (offset >= tags.length) return [];

  const slice = tags.slice(offset, offset + TAG_MORE_PAGE_SIZE).map(toTagRadio);
  const nextOffset = offset + slice.length;
  if (nextOffset < tags.length) {
    slice.push(buildTagMoreItem(sourceId, nextOffset, tags.length));
  }
  return slice;
};

export const entryList = async ({ origin, sourceId, params = {} }) => {
  const page = Math.max(1, Number(params.page) || 1);
  const word = cleanText(params.word);
  const tag = cleanText(params.tag);
  const sort = cleanText(params.sort).toLowerCase();
  const present = P.when((v) => typeof v === 'string' && v.trim() !== '');

  const url = match({ word, tag, sort })
    .with({ word: present }, () =>
      buildUrl(origin, '/search/', page > 1 ? { q: word, page } : { q: word }),
    )
    .with({ tag: present }, () => {
      const encoded = encodeURIComponent(tag);
      return buildUrl(origin, page > 1 ? `/tag/${encoded}/${page}/` : `/tag/${encoded}/`);
    })
    .with({ sort: P.union('r15', 'r18') }, ({ sort: s }) =>
      buildUrl(origin, page > 1 ? `/sort/${s}-${page}.html` : `/sort/${s}.html`),
    )
    .otherwise(() => buildUrl(origin, page > 1 ? `/page/${page}/` : '/'));

  const document = await fetchDoc(url);
  return parseListCards(document, url, sourceId);
};

const resolvePostTarget = (origin, params = {}) => {
  const rawUrl = params.url || params.link || '';
  const postId = cleanText(params.id) || extractPostId(rawUrl);
  const targetUrl = rawUrl
    ? rewriteHost(rawUrl, origin)
    : postId
      ? buildUrl(origin, `/${postId.replace('-', '/')}.html`)
      : '';
  if (!targetUrl) throw new Error('缺少图集详情链接');
  return { postId, targetUrl };
};

export const entryPost = async ({ origin, sourceId, params = {} }) => {
  const { postId, targetUrl } = resolvePostTarget(origin, params);
  const document = await fetchDoc(targetUrl);
  const resolvedId = postId || extractPostId(targetUrl);
  const title = cleanText(
    document.querySelector('h1.post-info-text')?.textContent || document.querySelector('h1')?.textContent || '',
  );
  const images = extractDetailImages(document, targetUrl);
  if (images.length === 0) throw new Error(`未解析到图集图片：${targetUrl}`);

  const tags = [];
  const seenTag = new Set();
  const pushTag = (item) => {
    const key = typeof item === 'string' ? item : item?.name;
    if (!key || seenTag.has(key)) return;
    seenTag.add(key);
    tags.push(item);
  };

  if (resolvedId.startsWith('r18-')) pushTag({ name: 'R-18', params: { sort: 'r18' } });
  else if (resolvedId.startsWith('r15-')) pushTag({ name: 'R-15', params: { sort: 'r15' } });
  pushTag(`${images.length}P`);

  for (const el of document.querySelectorAll('.post-tags a.tag-link[href*="/tag/"]')) {
    const tagName = cleanText(el.textContent);
    const tagSlug = decodeTagSlug(el.getAttribute('href'));
    if (tagName && tagSlug) pushTag({ name: tagName, params: { tag: tagSlug } });
  }

  return {
    id: resolvedId ? hash(`${sourceId}:${resolvedId}`) : undefined,
    mode: 'comic',
    title,
    cover: images[0],
    url: targetUrl,
    tags,
    items: [
      {
        type: 'comic',
        title: `全套图集 (${images.length}P)`,
        data: images,
        headers: { Referer: `${origin}/` },
      },
    ],
  };
};

export const entryPlay = async ({ origin, params = {} }) => {
  const { targetUrl } = resolvePostTarget(origin, params);
  const document = await fetchDoc(targetUrl);
  const images = extractDetailImages(document, targetUrl);
  if (images.length === 0) throw new Error(`未解析到图集图片：${targetUrl}`);

  return {
    type: 'comic',
    data: images,
    headers: { Referer: `${origin}/` },
  };
};
