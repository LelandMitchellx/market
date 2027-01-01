const { match, P } = await import('https://gcore.jsdelivr.net/npm/ts-pattern/dist/index.js');
const { parseHTML } = await import('https://gcore.jsdelivr.net/npm/linkedom/worker.min.js');

// Agent: JoyACG（joyacg.cc）混合双轨零广告源：
// 1) 列表走轻量 HTML 页（自带 thumb.webp 封面），通过本站路径 + AD 角标 + 广告域名三重拦截彻底过滤推广卡片；
// 2) 详情与播放走 WordPress REST API（/wp-json/wp/v2/posts/{id}），天然避开 HTML 正文前后的广告横幅。
const TAG_PAGE_SIZE = 24;
const AD_HOST_RE = /(?:^|\.)(?:268888\.xyz|ibb\.co)$/i;
const HIDDEN_TAG_IDS = new Set([37310]); // “外部广告”标记含扫图组水印的正常作品：仅隐藏标签入口，绝不过滤作品。
const CAT_MAP = {
  comic: 1,
  anime: 3,
};
const SORTS = [
  { name: '漫畫', value: 'comic' },
  { name: '動畫', value: 'anime' },
];
const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export default {
  id: 'joyacg.cc',
  baseHost: 'joyacg.cc',
  name: 'JoyACG',
  hosts: ['joyacg.cc'],
  mode: 'comic',
  postPatterns: ['^/\\d+/?$'],
  tags: ['本子', '里番'],
  nsfw: true,
};

const cleanText = (value) => String(value || '').replace(/\s+/g, ' ').trim();

const decodeHtmlText = (raw) => {
  const value = String(raw || '');
  if (!value) return '';
  if (!value.includes('&') && !value.includes('<')) return cleanText(value);
  return cleanText(parseHTML(`<span>${value}</span>`).document.body.textContent);
};

const decodeBase64 = (input) => {
  const clean = String(input || '').replace(/[^A-Za-z0-9+/=]/g, '');
  if (!clean) return '';
  let out = '';
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (ch === '=') break;
    const idx = BASE64_CHARS.indexOf(ch);
    if (idx < 0) continue;
    buffer = (buffer << 6) | idx;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((buffer >> bits) & 0xff);
    }
  }
  try {
    return decodeURIComponent(escape(out));
  } catch {
    return out;
  }
};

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

const isAdHost = (rawUrl) => {
  if (!rawUrl) return false;
  try {
    return AD_HOST_RE.test(new URL(rawUrl).hostname);
  } catch {
    return AD_HOST_RE.test(rawUrl);
  }
};

const extractPostId = (rawUrl, origin) => {
  if (!rawUrl) return '';
  try {
    const parsed = new URL(rawUrl, origin);
    const originHost = new URL(origin).hostname.replace(/^www\./i, '').toLowerCase();
    const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
    if (host !== originHost && host !== 'joyacg.cc') return '';
    const matchId = parsed.pathname.match(/^\/(\d+)\/?$/);
    return matchId ? matchId[1] : '';
  } catch {
    return '';
  }
};

const formatShortDate = (raw) => {
  const value = cleanText(raw);
  if (!value) return '';
  const matchIso = value.match(/^(\d{4}-\d{2}-\d{2})/);
  return matchIso ? matchIso[1] : value;
};

const fetchText = async (url, { cached = false } = {}) => {
  const res = await fetch(url, cached ? { cached: true } : undefined);
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`);
  return res.text();
};

const fetchJsonPage = async (url, { cached = false } = {}) => {
  const res = await fetch(url, cached ? { cached: true } : undefined);
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`);
  const data = await res.json();
  const total = Number(res.headers.get('x-wp-total') || 0);
  const totalPages = Number(res.headers.get('x-wp-totalpages') || 0);
  return { data, total, totalPages };
};

const buildTagMoreItem = (sourceId, page, loaded, total) => ({
  mode: 'more',
  name: total > 0 ? `加载更多 (${Math.min(loaded, total)}/${total})` : `加载更多 (第${page}页)`,
  action: {
    sourceId,
    entry: 'entryMetaMore',
    params: { section: 'tag', page, loaded },
  },
});

const toTagRadio = (tag) => ({
  mode: 'radio',
  name: cleanText(tag.name),
  params: { tag: String(tag.slug || '').trim() },
});

const loadTagsPage = async (origin, page = 1) => {
  const url = buildUrl(origin, '/wp-json/wp/v2/tags', {
    per_page: TAG_PAGE_SIZE,
    page,
    orderby: 'count',
    order: 'desc',
    _fields: 'id,name,slug,count',
  });
  const { data, total, totalPages } = await fetchJsonPage(url, { cached: true });
  const list = Array.isArray(data)
    ? data.filter((item) => item && item.slug && item.name && !HIDDEN_TAG_IDS.has(Number(item.id)))
    : [];
  return { list, total, totalPages };
};

const isAdCard = (cardEl, anchorEl, href, cover) => {
  if (isAdHost(href) || isAdHost(cover)) return true;
  const rel = String(anchorEl?.getAttribute('rel') || '').toLowerCase();
  if (rel.includes('sponsored') || rel.includes('nofollow')) return true;
  const badgeText = cleanText(cardEl.querySelector('.badge')?.textContent).toUpperCase();
  return badgeText === 'AD' || badgeText === '广告' || badgeText === '廣告';
};

const inferCardMode = (cover, sortHint) => {
  if (sortHint === 'anime') return 'video';
  if (sortHint === 'comic') return 'comic';
  if (/\/\/(?:v|cdn)\.joyacg\.cc\//i.test(cover)) return 'video';
  return 'comic';
};

const parseListCards = (document, baseUrl, origin, sourceId, sortHint = '') => {
  const seen = new Set();
  const cards = [];

  for (const cardEl of document.querySelectorAll('.card')) {
    const anchorEl = cardEl.querySelector('a[href]');
    const rawHref = anchorEl?.getAttribute('href') || '';
    const fullUrl = normalizeUrl(rawHref, baseUrl);
    const postId = extractPostId(fullUrl, origin);
    if (!postId || seen.has(postId)) continue;

    const imgBox = cardEl.querySelector('[data-bg], img');
    const cover = normalizeUrl(
      imgBox?.getAttribute('data-bg') || imgBox?.getAttribute('data-src') || imgBox?.getAttribute('src') || '',
      baseUrl,
    );
    if (isAdCard(cardEl, anchorEl, fullUrl, cover)) continue;

    const title = cleanText(
      cardEl.querySelector('.card-text')?.textContent || anchorEl?.getAttribute('title') || anchorEl?.textContent || '',
    );
    if (!title) continue;

    seen.add(postId);
    const mode = inferCardMode(cover, sortHint);
    const dateText = formatShortDate(cardEl.querySelector('.card-subtitle')?.textContent);
    const tags = [];
    tags.push({
      name: mode === 'video' ? '動畫' : '漫畫',
      params: { sort: mode === 'video' ? 'anime' : 'comic' },
    });
    if (dateText) tags.push(dateText);

    cards.push({
      mode,
      id: hash(`${sourceId}:${postId}`),
      title,
      ...(cover ? { cover } : {}),
      url: buildUrl(origin, `/${postId}/`),
      tags,
      action: {
        sourceId,
        entry: 'entryPost',
        params: { id: postId, url: buildUrl(origin, `/${postId}/`) },
      },
    });
  }

  return cards;
};

const extractCleanImages = (html, baseUrl) => {
  const document = parseHTML(html).document;
  const seen = new Set();
  const images = [];
  for (const img of document.querySelectorAll('img')) {
    const raw = img.getAttribute('data-src') || img.getAttribute('data-original') || img.getAttribute('src') || '';
    const abs = normalizeUrl(raw, baseUrl);
    if (!abs || !/^https?:\/\//i.test(abs) || isAdHost(abs) || seen.has(abs)) continue;
    seen.add(abs);
    images.push(abs);
  }
  return images;
};

const extractAnimeMedia = (html, baseUrl) => {
  const document = parseHTML(html).document;
  const videoEl = document.querySelector('video[data-encoded-src], video[src], source[src]');
  const encoded = videoEl?.getAttribute('data-encoded-src') || '';
  const decodedUrl = encoded ? normalizeUrl(decodeBase64(encoded), baseUrl) : '';
  const directUrl = decodedUrl || normalizeUrl(videoEl?.getAttribute('src') || '', baseUrl);

  const posterRaw =
    videoEl?.getAttribute('data-poster') ||
    videoEl?.getAttribute('poster') ||
    document.querySelector('img[data-src], img[src]')?.getAttribute('data-src') ||
    document.querySelector('img[src]')?.getAttribute('src') ||
    '';
  const poster = normalizeUrl(posterRaw, baseUrl);
  return {
    videoUrl: isAdHost(directUrl) ? '' : directUrl,
    cover: isAdHost(poster) ? '' : poster,
  };
};

const buildPostUrl = (origin, params = {}) => {
  const rawUrl = params.url || params.link || '';
  const postId = cleanText(params.id) || extractPostId(rawUrl, origin);
  if (!postId || !/^\d+$/.test(postId)) {
    throw new Error('缺少或无效的 JoyACG 文章 ID');
  }
  return { postId, targetUrl: buildUrl(origin, `/${postId}/`) };
};

const fetchWpPost = async (origin, postId) => {
  const apiUrl = buildUrl(origin, `/wp-json/wp/v2/posts/${postId}`, {
    _embed: 'wp:term',
    _fields: 'id,date,link,title,categories,tags,content,_links,_embedded',
  });
  const { data } = await fetchJsonPage(apiUrl);
  if (!data || !data.id) throw new Error(`未获取到文章数据：${postId}`);
  return data;
};

const extractStructuredTags = (post, isAnime) => {
  const tags = [{ name: isAnime ? '動畫' : '漫畫', params: { sort: isAnime ? 'anime' : 'comic' } }];
  const dateText = formatShortDate(post.date);
  if (dateText) tags.push(dateText);

  const seen = new Set(tags.map((item) => (typeof item === 'string' ? item : item.name)));
  const terms = (post._embedded?.['wp:term'] || []).flat();
  for (const term of terms) {
    if (!term || term.taxonomy !== 'post_tag' || !term.name || !term.slug) continue;
    if (HIDDEN_TAG_IDS.has(Number(term.id))) continue;
    const name = decodeHtmlText(term.name);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    tags.push({ name, params: { tag: String(term.slug) } });
  }
  return tags;
};

export const entryMeta = async ({ origin, sourceId }) => {
  const items = [
    { mode: 'line', name: '分类' },
    ...SORTS.map((sort) => ({
      mode: 'radio',
      name: sort.name,
      params: { sort: sort.value },
    })),
  ];

  const { list, total, totalPages } = await loadTagsPage(origin, 1);
  if (list.length > 0) {
    items.push({ mode: 'line', name: '热门标签' });
    items.push(...list.map(toTagRadio));
    if (totalPages > 1) {
      items.push(buildTagMoreItem(sourceId, 2, list.length, total));
    }
  }
  return items;
};

export const entryMetaMore = async ({ origin, sourceId, params = {} }) => {
  if (params.section && params.section !== 'tag') return [];
  const page = Math.max(2, Number(params.page) || 2);
  const loaded = Math.max(0, Number(params.loaded) || 0);
  const { list, total, totalPages } = await loadTagsPage(origin, page);
  if (list.length === 0) return [];

  const items = list.map(toTagRadio);
  const nextLoaded = loaded + list.length;
  if (page < totalPages) {
    items.push(buildTagMoreItem(sourceId, page + 1, nextLoaded, total));
  }
  return items;
};

export const entryList = async ({ origin, sourceId, params = {} }) => {
  const page = Math.max(1, Number(params.page) || 1);
  const word = cleanText(params.word);
  const tag = cleanText(params.tag);
  const sort = cleanText(params.sort).toLowerCase();
  const present = P.when((v) => typeof v === 'string' && v.trim() !== '');

  const url = match({ word, tag, sort })
    .with({ word: present }, () => {
      const cat = CAT_MAP[sort] || 0;
      return buildUrl(origin, '/', page > 1 ? { s: word, cat, paged: page } : { s: word, cat });
    })
    .with({ tag: present }, () => {
      // WP REST API 返回的 tag.slug 已做过百分号编码，避免二次编码。
      const safeSlug = tag.includes('%') ? tag : encodeURIComponent(tag);
      return buildUrl(origin, `/tag/${safeSlug}/`, page > 1 ? { paged: page } : undefined);
    })
    .with({ sort: 'anime' }, () => buildUrl(origin, page > 1 ? `/anime/page/${page}/` : '/anime/'))
    .otherwise(() => buildUrl(origin, page > 1 ? `/comic/page/${page}/` : '/comic/'));

  const html = await fetchText(url);
  const sortHint = word || tag ? '' : sort === 'anime' ? 'anime' : 'comic';
  return parseListCards(parseHTML(html).document, url, origin, sourceId, sortHint);
};

export const entryPost = async ({ origin, sourceId, params = {} }) => {
  const { postId, targetUrl } = buildPostUrl(origin, params);
  const post = await fetchWpPost(origin, postId);
  const title = decodeHtmlText(post.title?.rendered || '');
  const html = String(post.content?.rendered || '');
  const categories = Array.isArray(post.categories) ? post.categories.map(Number) : [];
  const isAnime = categories.includes(CAT_MAP.anime);
  const tags = extractStructuredTags(post, isAnime);

  if (isAnime) {
    const { videoUrl, cover } = extractAnimeMedia(html, targetUrl);
    if (!videoUrl) throw new Error(`未解析到动画播放地址：${targetUrl}`);
    return {
      id: hash(`${sourceId}:${postId}`),
      mode: 'video',
      title,
      ...(cover ? { cover } : {}),
      url: targetUrl,
      tags,
      items: [
        {
          type: 'video',
          title: title || '正片',
          action: {
            sourceId,
            entry: 'entryPlay',
            params: { id: postId, url: targetUrl },
          },
        },
      ],
    };
  }

  const images = extractCleanImages(html, targetUrl);
  if (images.length === 0) throw new Error(`未解析到漫画图片：${targetUrl}`);
  tags.splice(1, 0, `${images.length}P`);

  return {
    id: hash(`${sourceId}:${postId}`),
    mode: 'comic',
    title,
    cover: images[0],
    url: targetUrl,
    tags,
    items: [
      {
        type: 'comic',
        title: `全本漫画 (${images.length}P)`,
        data: images,
        headers: { Referer: `${origin}/` },
      },
    ],
  };
};

export const entryPlay = async ({ origin, params = {} }) => {
  const { postId, targetUrl } = buildPostUrl(origin, params);
  const post = await fetchWpPost(origin, postId);
  const html = String(post.content?.rendered || '');
  const categories = Array.isArray(post.categories) ? post.categories.map(Number) : [];

  if (categories.includes(CAT_MAP.anime)) {
    const { videoUrl } = extractAnimeMedia(html, targetUrl);
    if (!videoUrl) throw new Error(`未解析到动画播放地址：${targetUrl}`);
    return {
      type: 'video',
      data: [videoUrl],
      headers: { Referer: `${origin}/` },
    };
  }

  const images = extractCleanImages(html, targetUrl);
  if (images.length === 0) throw new Error(`未解析到漫画图片：${targetUrl}`);
  return {
    type: 'comic',
    data: images,
    headers: { Referer: `${origin}/` },
  };
};
