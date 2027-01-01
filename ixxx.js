const { parseHTML } = await import('https://gcore.jsdelivr.net/npm/linkedom/worker.min.js');
const { match, P } = await import('https://gcore.jsdelivr.net/npm/ts-pattern/dist/index.js');

export default {
  id: 'ixxx.com',
  baseHost: 'ixxx.com',
  name: 'iXXX',
  hosts: ['www.ixxx.com', 'ixxx.com'],
  mode: 'video',
  postPatterns: ['^/out/?\\?l=', '^/out/'],
  tags: ['综合'],
  author: 'tintok',
};

/* ------------------------------------------------------------------ *
 * 站点语言路径：中文走 /zh（站点 hreflang 提供 zh 前缀），其余走默认英文
 * ------------------------------------------------------------------ */

function localePrefix(lang) {
  const l = String(lang || '').toLowerCase();
  if (!l) return '/zh'; // 无语言信息时按中文路径交付
  return l.startsWith('zh') ? '/zh' : '';
}

function localize(prefix, path) {
  const p = path.startsWith('/') ? path : `/${path}`;
  return `${prefix}${p}`;
}

/** 站内链接 → slug（兼容 /zh/c/xxx 等带语言前缀的形态） */
function slugFromHref(href, section) {
  const m = String(href || '').match(
    new RegExp(`^(?:/[a-z]{2}(?:-[a-z]{2})?)?/${section}/([^/?#]+)`),
  );
  return m ? m[1] : '';
}

/* ------------------------------------------------------------------ *
 * 基础工具
 * ------------------------------------------------------------------ */

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** 从 base64 文本某位置起逐 6bit 组解码，遇非可打印字节即停（解出明文 URL） */
function decodeB64PrefixAt(text, start) {
  let buf = 0;
  let bits = 0;
  let out = '';
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '=') break;
    const v = B64_CHARS.indexOf(ch);
    if (v < 0) break;
    buf = (buf << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      const b = (buf >> bits) & 0xff;
      if (b < 32 || b > 126) break;
      out += String.fromCharCode(b);
      if (out.length > 2048) break;
    }
  }
  return out;
}

/** 整段 base64 解码为 latin1 字符串（兜底策略） */
function decodeWholeB64(text) {
  let buf = 0;
  let bits = 0;
  let out = '';
  for (const ch of text) {
    if (ch === '=') break;
    const v = B64_CHARS.indexOf(ch);
    if (v < 0) continue;
    buf = (buf << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((buf >> bits) & 0xff);
    }
  }
  return out;
}

/** 从 /out/?l=... 链接里取 l 参数（保留 + 号，不做 form 解码） */
function extractLParam(rawUrl) {
  const s = String(rawUrl || '');
  const m = s.match(/[?&]l=([^&#]+)/);
  if (!m) return '';
  try {
    return decodeURIComponent(m[1]);
  } catch (e) {
    return m[1];
  }
}

/** 解出外链载荷里的真实目标页地址 */
function decodeOutUrl(lParam) {
  if (!lParam) return '';
  let payload = String(lParam);
  try {
    payload = decodeURIComponent(payload);
  } catch (e) { /* ignore */ }
  payload = payload.replace(/ /g, '+').replace(/-/g, '+').replace(/_/g, '/');

  // 策略一：载荷内嵌 "https://" 的 base64 前缀，逐组解码到非可打印字节
  for (const mk of ['aHR0cHM6Ly', 'aHR0cDovLy']) {
    let idx = payload.indexOf(mk);
    while (idx >= 0) {
      const url = decodeB64PrefixAt(payload, idx);
      if (/^https?:\/\/[\w.-]+/i.test(url)) {
        try {
          const u = new URL(url);
          if (u.hostname && u.hostname.includes('.')) return url;
        } catch (e) { /* keep scanning */ }
      }
      idx = payload.indexOf(mk, idx + 8);
    }
  }

  // 策略二：整段解码后再正则抓 URL
  const whole = decodeWholeB64(payload);
  const mm = whole.match(/https?:\/\/[\w.-]+\.[a-z]{2,}[^\s"'<>]*/i);
  if (mm) {
    const cleaned = mm[0].replace(/[^\x21-\x7e]+$/g, '').replace(/[\u0080-\u00ff]+$/g, '');
    if (/^https?:\/\//i.test(cleaned)) return cleaned;
  }
  return '';
}

function originOf(url) {
  try {
    return new URL(url).origin;
  } catch (e) {
    return '';
  }
}

function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch (e) {
    return '';
  }
}

function cleanText(s) {
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
}

function metaContent(document, key) {
  const el =
    document.querySelector(`meta[property="${key}"]`) ||
    document.querySelector(`meta[name="${key}"]`);
  return el ? cleanText(el.getAttribute('content')) : '';
}

/* ------------------------------------------------------------------ *
 * Meta：榜单 + 分类 + 站点筛选字典（动态提取）
 * ------------------------------------------------------------------ */

const FILTER_GROUPS = [
  { key: 'advertiser_publish_date', name: '发布时间' },
  { key: 'duration', name: '时长' },
  { key: 'quality', name: '画质' },
  { key: 'virtual_reality', name: 'VR' },
];
const CATE_PAGE_SIZE = 40;

function parseFilterGroups(html) {
  if (!html) return [];
  let document;
  try {
    ({ document } = parseHTML(html));
  } catch (e) {
    return [];
  }
  const groups = [];
  for (const g of FILTER_GROUPS) {
    const inputs = [...document.querySelectorAll(`input[name="filter[${g.key}]"]`)];
    const seen = new Set();
    const items = [];
    for (const input of inputs) {
      const id = input.getAttribute('id') || '';
      if (id.startsWith('mobile_')) continue;
      const value = input.getAttribute('value') || '';
      if (seen.has(value)) continue;
      seen.add(value);
      const label = id ? document.querySelector(`label[for="${id}"]`) : null;
      const text = cleanText(label ? label.textContent : '') || value || '全部';
      items.push({ text, value });
    }
    if (items.length) groups.push({ ...g, items });
  }
  return groups;
}

function parseCategories(html, { offset = 0, limit = CATE_PAGE_SIZE } = {}) {
  if (!html) return { items: [], total: 0 };
  let document;
  try {
    ({ document } = parseHTML(html));
  } catch (e) {
    return { items: [], total: 0 };
  }
  const seen = new Map();
  for (const a of document.querySelectorAll('a[href*="/c/"]')) {
    const slug = slugFromHref(a.getAttribute('href'), 'c');
    if (!slug || seen.has(slug)) continue;
    let name = cleanText(a.textContent);
    const badge = a.querySelector('.badge');
    if (badge) {
      const bt = cleanText(badge.textContent);
      if (bt) name = cleanText(name.replace(bt, ''));
    }
    name = cleanText(name.replace(/\s+\d[\d.,]*\s*[KMB万千亿]?$/i, ''));
    if (!name) name = slug;
    seen.set(slug, { slug, name });
  }
  const all = [...seen.values()];
  return { items: all.slice(offset, offset + limit), total: all.length };
}

export const entryMeta = async ({ origin, lang, sourceId }) => {
  const prefix = localePrefix(lang);
  console.info('meta locale prefix:', JSON.stringify(prefix), 'lang:', lang);
  const [listHtml, catHtml] = await Promise.all([
    fetch(buildUrl(origin, localize(prefix, '/new')), { cloudflare: true })
      .then((r) => r.text())
      .catch((e) => {
        console.warn('meta list fetch failed:', e && e.message);
        return '';
      }),
    fetch(buildUrl(origin, localize(prefix, '/a-z')), { cloudflare: true })
      .then((r) => r.text())
      .catch((e) => {
        console.warn('meta a-z fetch failed:', e && e.message);
        return '';
      }),
  ]);

  const meta = [
    { mode: 'line', name: '榜单' },
    { mode: 'radio', name: '最新更新', params: {} },
    { mode: 'radio', name: '最多观看', params: { order: 'popular' } },
    { mode: 'radio', name: '最高评分', params: { order: 'rating' } },
  ];

  const { items: cats, total } = parseCategories(catHtml);
  console.info('categories parsed:', cats.length, 'of', total);
  if (cats.length) {
    meta.push({ mode: 'line', name: '分类' });
    for (const c of cats) meta.push({ mode: 'radio', name: c.name, params: { cate: c.slug } });
    if (total > cats.length) {
      meta.push({
        mode: 'more',
        name: '加载更多分类',
        action: { sourceId, entry: 'entryMetaMore', params: { section: 'cate', page: 2 } },
      });
    }
  }

  for (const g of parseFilterGroups(listHtml)) {
    meta.push({ mode: 'line', name: g.name });
    for (const it of g.items) {
      meta.push({
        mode: 'radio',
        name: it.text,
        params: it.value ? { [g.key]: it.value } : {},
      });
    }
  }
  console.info('meta items:', meta.length);
  return meta;
};

export const entryMetaMore = async ({ origin, lang, sourceId, params }) => {
  const prefix = localePrefix(lang);
  const page = Math.max(1, Number(params.page) || 2);
  const section = params.section || 'cate';
  if (section !== 'cate') return [];
  const html = await fetch(buildUrl(origin, localize(prefix, '/a-z')), { cloudflare: true })
    .then((r) => r.text())
    .catch((e) => {
      console.warn('metaMore fetch failed:', e && e.message);
      return '';
    });
  const offset = (page - 1) * CATE_PAGE_SIZE;
  const { items, total } = parseCategories(html, { offset, limit: CATE_PAGE_SIZE });
  console.info('metaMore page', page, 'items', items.length, 'total', total);
  const out = items.map((c) => ({ mode: 'radio', name: c.name, params: { cate: c.slug } }));
  if (offset + items.length < total) {
    out.push({
      mode: 'more',
      name: '加载更多分类',
      action: { sourceId, entry: 'entryMetaMore', params: { section: 'cate', page: page + 1 } },
    });
  }
  return out;
};

/* ------------------------------------------------------------------ *
 * List
 * ------------------------------------------------------------------ */

function orderPath(order) {
  return match(String(order || ''))
    .with('popular', () => '/popular')
    .with('rating', () => '/rating')
    .otherwise(() => '/new');
}

function buildFilterQuery(params) {
  const query = {};
  for (const g of FILTER_GROUPS) {
    const v = params[g.key];
    if (v != null && String(v).trim() !== '') query[`filter[${g.key}]`] = v;
  }
  if (params.site) query['filter[advertiser_site]'] = params.site;
  // 透传原生 filter[...] 参数
  for (const [k, v] of Object.entries(params)) {
    if (k.startsWith('filter[') && v != null && String(v).trim() !== '') query[k] = v;
  }
  return query;
}

const TAG_TIME = /^\d{1,2}:\d{2}(:\d{2})?$/;
const TAG_QUALITY = /^(HD|HQ|4K|8K|UHD|VR|NEW|SD|60FPS|高清|超清)$/i;

function parseCardTags(el) {
  const tags = [];
  for (const badgeEl of el.querySelectorAll('.item-meta-container .badge')) {
    const badge = cleanText(badgeEl.textContent);
    for (const token of badge.split(/[\s/]+/)) {
      const t = token.trim();
      if (!t) continue;
      if (TAG_TIME.test(t) || TAG_QUALITY.test(t)) {
        if (!tags.includes(t)) tags.push(t);
      }
    }
  }
  return tags;
}

function parseCards(html, { origin, sourceId }) {
  if (!html) return [];
  let document;
  try {
    ({ document } = parseHTML(html));
  } catch (e) {
    console.warn('parse html failed:', e && e.message);
    return [];
  }
  const cards = [];
  for (const el of document.querySelectorAll('.card[data-public-id]')) {
    const publicId = el.getAttribute('data-public-id') || '';
    if (!publicId) continue;
    const linkEl = el.querySelector('a.item-title') || el.querySelector('a.item-link');
    const imgEl = el.querySelector('img.item-image') || el.querySelector('img');
    const rawHref = (linkEl && linkEl.getAttribute('href')) || '';
    const title = cleanText(
      (linkEl && linkEl.getAttribute('title')) ||
        (linkEl && linkEl.textContent) ||
        (imgEl && imgEl.getAttribute('alt')) ||
        '',
    );
    if (!title) continue;
    const cover = imgEl ? imgEl.getAttribute('src') || imgEl.getAttribute('data-src') || '' : '';
    const absHref = rawHref
      ? /^https?:/i.test(rawHref)
        ? rawHref
        : `${origin}${rawHref.startsWith('/') ? '' : '/'}${rawHref}`
      : `${origin}/out/?l=`;

    const srcEl = el.querySelector('a.item-source');
    const srcName = srcEl ? cleanText(srcEl.textContent) : '';
    const srcSlug = slugFromHref(srcEl && srcEl.getAttribute('href'), 'source');
    const timeEl = [...el.querySelectorAll('span.item-source')]
      .map((s) => cleanText(s.textContent))
      .filter(Boolean)[0];

    const card = {
      id: hash(`${sourceId}:${publicId}`),
      title,
      cover: cover || undefined,
      url: absHref,
      mode: 'video',
      tags: parseCardTags(el),
      action: {
        sourceId,
        entry: 'entryPost',
        params: { url: absHref, title, cover: cover || undefined },
      },
    };
    if (srcName) {
      card.author = srcSlug ? { name: srcName, params: { source: srcSlug } } : srcName;
    }
    if (timeEl) card.description = timeEl;
    cards.push(card);
  }
  return cards;
}

export const entryList = async ({ origin, lang, sourceId, params }) => {
  const { word, cate, source, pornstar, order, page = 1 } = params;
  const prefix = localePrefix(lang);
  const present = P.when((v) => v != null && String(v).trim() !== '');
  const query = { ...buildFilterQuery(params), page };
  const enc = (v) => encodeURIComponent(String(v).trim());

  const url = match({ word, cate, source, pornstar })
    .with({ word: present }, () => buildUrl(origin, localize(prefix, `/search/${enc(word)}`), query))
    .with({ cate: present }, () => buildUrl(origin, localize(prefix, `/c/${enc(cate)}`), query))
    .with({ source: present }, () => buildUrl(origin, localize(prefix, `/source/${enc(source)}`), query))
    .with({ pornstar: present }, () => buildUrl(origin, localize(prefix, `/pornstar/${enc(pornstar)}`), query))
    .otherwise(() => buildUrl(origin, localize(prefix, orderPath(order)), query));

  console.info('list url:', url);
  const html = await fetch(url, { cloudflare: true }).then((r) => r.text());
  const cards = parseCards(html, { origin, sourceId });
  console.info('cards:', cards.length);
  if (!cards.length) console.warn('no cards parsed from', url);
  return cards;
};

/* ------------------------------------------------------------------ *
 * 外站详情页解析（iXXX 自身无播放器，卡片全部走 /out/ 外链）
 * ------------------------------------------------------------------ */

function streamRank(u) {
  let rank = 0;
  const m = u.match(/(\d{3,4})p/i) || u.match(/_(\d{3,4})\./);
  if (m) rank = Number(m[1]);
  // 预告片排在正片之后
  if (/(_tpl_|trailer|preview)/i.test(u)) rank -= 10000;
  if (/\.m3u8(\?|$)/i.test(u)) rank -= 10;
  return rank;
}

function extractStreams(html) {
  if (!html) return [];
  const out = [];
  const add = (raw) => {
    if (!raw) return;
    let u = String(raw).replace(/\\\//g, '/').replace(/&amp;/g, '&').trim();
    if (u.startsWith('//')) u = `https:${u}`;
    if (!/^https?:\/\//i.test(u)) return;
    if (/\.(jpe?g|png|webp|gif|vtt|srt|css|js)(?=[/?#]|$)/i.test(u)) return;
    if (/(preview|timeline|thumb|sprite|poster|screenshot)/i.test(u)) return;
    if (!/\.(m3u8|mp4|flv|webm|mov)(?=[/?#]|$)/i.test(u)) return;
    if (!out.includes(u)) out.push(u);
  };

  const keys = [
    'video_url_hd',
    'video_alt_url_hd',
    'video_url',
    'video_alt_url',
    'video_url_2',
    'video_url_3',
  ];
  for (const k of keys) {
    const re = new RegExp(`${k}\\s*:\\s*['"]([^'"]+)['"]`, 'g');
    let m = re.exec(html);
    while (m) {
      add(m[1]);
      m = re.exec(html);
    }
  }

  const reAll = /https?:\/\/[^\s"'<>\\]+\.(?:m3u8|mp4)[^\s"'<>\\]*/gi;
  let m2 = reAll.exec(html);
  while (m2) {
    add(m2[0]);
    m2 = reAll.exec(html);
  }

  // 去重（同路径不同 query 保留带签名的那个）并按清晰度降序
  const byKey = new Map();
  for (const u of out) {
    const key = u.split('?')[0].replace(/\/+$/, '').toLowerCase();
    const prev = byKey.get(key);
    if (!prev || u.length > prev.length) byKey.set(key, u);
  }
  return [...byKey.values()].sort((a, b) => streamRank(b) - streamRank(a));
}

function extractDetail(html, fallback = {}) {
  const res = {
    title: fallback.title || '',
    cover: fallback.cover || '',
    description: '',
    streams: [],
  };
  if (!html) return res;
  let document;
  try {
    ({ document } = parseHTML(html));
  } catch (e) {
    res.streams = extractStreams(html);
    return res;
  }
  const titleEl = document.querySelector('title');
  let title =
    metaContent(document, 'og:title') || cleanText(titleEl ? titleEl.textContent : '') || res.title;
  const stripped = title.replace(/\s+[-–|]\s+[^a-z]{2,30}$/, '').trim();
  if (stripped) title = stripped;
  res.title = title;

  let cover = metaContent(document, 'og:image');
  if (!cover) {
    const pm = html.match(/preview_url\s*:\s*['"]([^'"]+)['"]/);
    if (pm) cover = pm[1];
  }
  if (!cover) {
    const pm2 = html.match(/['"](https?:\/\/[^'"]+\/preview[^'"]*\.(?:jpe?g|webp|png))['"]/i);
    if (pm2) cover = pm2[1];
  }
  res.cover = cover || res.cover;
  res.description =
    metaContent(document, 'og:description') || metaContent(document, 'description') || '';
  res.streams = extractStreams(html);
  return res;
}

function isOwnHost(url, host) {
  const h = hostOf(url);
  if (!h) return false;
  return h === host || h === 'ixxx.com' || h.endsWith('.ixxx.com');
}

async function fetchHtml(url) {
  try {
    const res = await fetch(url, { cloudflare: true });
    return await res.text();
  } catch (e) {
    console.warn('fetch failed:', url, e && e.message);
    return '';
  }
}

export const entryPost = async ({ origin, host, sourceId, params }) => {
  const rawUrl = params.url || params.link || '';
  const absUrl = rawUrl
    ? /^https?:/i.test(rawUrl)
      ? rawUrl
      : `${origin}${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`
    : '';
  const fallback = { title: cleanText(params.title), cover: params.cover || '' };

  let target = '';
  const lParam = extractLParam(absUrl) || extractLParam(params.l || '');
  if (lParam) target = decodeOutUrl(lParam);
  if (!target && absUrl && !isOwnHost(absUrl, host)) target = absUrl;
  if (!target && params.target) target = params.target;
  console.info('resolved target:', target);

  if (!target) {
    return {
      id: hash(`${sourceId}:${fallback.title || absUrl}`),
      title: fallback.title || '未知视频',
      cover: fallback.cover || undefined,
      url: absUrl,
      mode: 'video',
      description: '未能解析外链目标地址',
      tags: [],
      items: [],
    };
  }

  const targetOrigin = originOf(target);
  const html = await fetchHtml(target);
  const detail = extractDetail(html, fallback);
  console.info('detail streams:', detail.streams.length, 'title:', detail.title);

  const playItem = {
    type: 'video',
    title: '默认播放',
    cover: detail.cover || undefined,
    data: detail.streams,
    headers: { Referer: `${targetOrigin}/` },
  };
  if (!detail.streams.length) {
    playItem.action = {
      sourceId,
      entry: 'entryPlay',
      params: { url: target, title: detail.title, referer: `${targetOrigin}/` },
    };
  }

  return {
    id: hash(`${sourceId}:${detail.title || target}`),
    title: detail.title || fallback.title || '未知视频',
    cover: detail.cover || fallback.cover || undefined,
    url: absUrl,
    mode: 'video',
    description: detail.description || undefined,
    tags: [hostOf(target)],
    items: [playItem],
  };
};

export const entryPlay = async ({ params }) => {
  const target = params.url || params.target || '';
  const referer = params.referer || `${originOf(target)}/`;
  if (!target) throw new Error('缺少目标播放页地址');

  const html = await fetchHtml(target);
  let streams = extractStreams(html);

  if (!streams.length) {
    try {
      const sniffed = await onRequest(target, ['.m3u8', '.mp4'], { headers: { Referer: referer } });
      if (sniffed) {
        console.info('sniffed stream:', sniffed);
        streams = [sniffed];
      }
    } catch (e) {
      console.warn('sniff failed:', e && e.message);
    }
  }

  if (!streams.length) throw new Error('未找到可播放的视频流');
  return {
    type: 'video',
    title: cleanText(params.title) || '默认播放',
    data: streams,
    headers: { Referer: referer },
  };
};
