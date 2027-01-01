const { parseHTML } = await import('https://gcore.jsdelivr.net/npm/linkedom/worker.min.js');

// Agent: MISSAV 规则源（纯 HTTP + Cloudflare 过盾、零 WebView 无 eval 解包 m3u8 直链、多维筛选与全标签跳转）
export default {
  id: 'missav',
  baseHost: 'missav.ai',
  name: 'MISSAV',
  hosts: ['missav.ai', 'missav.ws', 'missav.live'],
  mode: 'video',
  postPatterns: ['^/(?:dm\\d+/)?(?:[a-z]{2}/)?(?:[a-z0-9]+-)+?\\d+'],
  tags: ['JAV'],
  nsfw: true,
};

const DEFAULT_PATH = 'cn/new';
const EXCLUDED_META_PATHS = new Set([
  'vip',
  'saved',
  'playlists',
  'history',
  'login',
  'register',
  'actresses',
  'actresses/ranking',
  'genres',
  'makers',
]);
const TAXONOMY_KEYS = ['actresses', 'actors', 'genres', 'series', 'makers', 'labels'];
const PACKER_REGEX = /eval\(function\(p,a,c,k,e,d\)\{[\s\S]*?\}\('((?:\\.|[^'\\])*)'\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*'((?:\\.|[^'\\])*)'\.split\('\|'\)/g;

const fetchHtml = async (url, init = {}) => {
  const res = await fetch(url, { cloudflare: true, ...init });
  if (!res.ok) throw new Error(`MISSAV 请求失败 (${res.status}): ${url}`);
  return res.text();
};

const fetchDoc = async (url, init = {}) => {
  const html = await fetchHtml(url, init);
  return { html, document: parseHTML(html).document };
};

const resolveUrl = (raw, base) => {
  const clean = String(raw || '').trim();
  if (!clean || clean.startsWith('data:') || clean.startsWith('javascript:')) return '';
  try {
    return new URL(clean, base).href;
  } catch {
    return '';
  }
};

// Agent: 剥离站方用于反 DMCA 的随机 /dm123/ 前缀，保持路径与卡片 ID 稳定
const stripDmPrefix = (pathname) => String(pathname || '')
  .replace(/^\/+/, '')
  .replace(/^dm\d+\//i, '')
  .replace(/\/+$/, '');

const encodePathSegments = (rawPath) => stripDmPrefix(rawPath)
  .split('/')
  .filter(Boolean)
  .map((seg) => {
    try {
      return encodeURIComponent(decodeURIComponent(seg));
    } catch {
      return encodeURIComponent(seg);
    }
  })
  .join('/');

const normalizeSiteUrl = (raw, origin) => {
  const resolved = resolveUrl(raw, origin);
  if (!resolved) return '';
  const parsed = new URL(resolved);
  const cleanPath = stripDmPrefix(parsed.pathname);
  return `${origin}/${cleanPath}${parsed.search}`;
};

const extractPostId = (rawUrl) => {
  const cleanPath = stripDmPrefix(new URL(rawUrl).pathname).replace(/^[a-z]{2}\//i, '');
  return cleanPath.split('/').filter(Boolean).pop() || cleanPath;
};

const isExcludedMetaPath = (cleanPath) => {
  const normalized = cleanPath.replace(/^[a-z]{2}\//i, '').toLowerCase();
  if (!normalized) return true;
  if (EXCLUDED_META_PATHS.has(normalized)) return true;
  return normalized.startsWith('saved/') || normalized.startsWith('vip/');
};

const parseDropdownOptions = (document, dropdownName, paramKey, baseUrl) => {
  const box = document.querySelector(`div[x-show="showDropdown === '${dropdownName}'"]`);
  if (!box) return [];
  const items = [];
  const seen = new Set();
  for (const a of box.querySelectorAll('a[href]')) {
    const name = a.textContent?.trim() || '';
    const href = resolveUrl(a.getAttribute('href'), baseUrl);
    if (!name || !href) continue;
    const value = new URL(href).searchParams.get(paramKey)?.trim() || '';
    if (seen.has(value)) continue;
    seen.add(value);
    items.push({
      mode: 'radio',
      name,
      params: value ? { [paramKey]: value } : {},
    });
  }
  return items;
};

// Agent: 无 eval 纯 JS 解包 Dean Edwards P.A.C.K.E.R.，还原播放器 m3u8 地址
const unpackPacker = (payload, radix, count, dict) => {
  const encodeBase = (num) => {
    const prefix = num < radix ? '' : encodeBase(Math.floor(num / radix));
    const mod = num % radix;
    const digit = mod > 35 ? String.fromCharCode(mod + 29) : mod.toString(36);
    return prefix + digit;
  };
  const unescaped = payload.replace(/\\(['\\])/g, '$1');
  const table = new Map();
  for (let i = 0; i < count; i++) {
    if (dict[i]) table.set(encodeBase(i), dict[i]);
  }
  return unescaped.replace(/\b\w+\b/g, (token) => table.get(token) ?? token);
};

// Agent: 从详情页源码静态提取 m3u8 播放地址（优先自适应主清单 playlist.m3u8，逐级兜底高码率与缩略图 UUID）
const extractPlayUrl = (html) => {
  const candidates = [];
  for (const match of html.matchAll(PACKER_REGEX)) {
    const [, rawPayload, rawRadix, rawCount, rawDict] = match;
    const unpacked = unpackPacker(
      rawPayload,
      parseInt(rawRadix, 10) || 36,
      parseInt(rawCount, 10) || 0,
      rawDict.split('|'),
    );
    if (!unpacked.includes('.m3u8')) continue;
    const primary = unpacked.match(/\bsource\s*=\s*['"](https?:\/\/[^'"]+\.m3u8[^'"]*)['"]/i)?.[1];
    if (primary) return primary;
    const fallback = unpacked.match(/\bsource(?:1280|1080|842|720)\s*=\s*['"](https?:\/\/[^'"]+\.m3u8[^'"]*)['"]/i)?.[1]
      || unpacked.match(/https?:\/\/[^'"\s\\]+\.m3u8[^'"\s\\]*/i)?.[0];
    if (fallback) candidates.push(fallback);
  }
  if (candidates.length) return candidates[0];

  const direct = html.match(/https?:\/\/[^'"\s\\]+\/playlist\.m3u8[^'"\s\\]*/i)?.[0];
  if (direct) return direct;

  const seekThumb = html.replace(/\\\//g, '/').match(
    /(https?:\/\/[a-z0-9.-]+)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/seek\//i,
  );
  if (seekThumb) return `${seekThumb[1]}/${seekThumb[2]}/playlist.m3u8`;
  return '';
};

const extractMetaTagLink = (a, baseUrl) => {
  const href = resolveUrl(a.getAttribute('href'), baseUrl);
  if (!href) return null;
  const parsed = new URL(href);
  const cleanPath = stripDmPrefix(parsed.pathname);
  const matched = cleanPath.match(/^(?:[a-z]{2}\/)?(actresses|actors|genres|series|makers|labels)\/(.+)$/i);
  if (!matched) return null;
  const key = matched[1].toLowerCase();
  const slug = decodeURIComponent(matched[2]).trim();
  const name = a.textContent?.trim() || slug;
  if (!name || !slug) return null;
  return { key, slug, name };
};

// Agent: 解析单页 /cn/genres 类型列表（复用在首屏 entryMeta 与动态续延 entryMetaMore）
const parseGenrePage = (document, baseUrl, seenPaths = new Set()) => {
  const items = [];
  if (!document) return items;
  for (const a of document.querySelectorAll('a.text-nord13[href*="/genres/"]')) {
    const tag = extractMetaTagLink(a, baseUrl);
    if (!tag || tag.key !== 'genres') continue;
    const cleanPath = `cn/genres/${tag.slug}`;
    if (seenPaths.has(cleanPath)) continue;
    seenPaths.add(cleanPath);
    items.push({
      mode: 'radio',
      name: tag.name,
      params: { path: cleanPath },
    });
  }
  return items;
};

// Agent: 依据 Laravel 分页器 rel="next" 生成下一页类型续延句柄
const buildGenreMoreItem = (document, page, sourceId) => {
  if (!document?.querySelector('a[rel="next"]')) return null;
  return {
    mode: 'more',
    name: '加载更多类型',
    action: {
      sourceId,
      entry: 'entryMetaMore',
      params: { page: page + 1 },
    },
  };
};

export const entryMeta = async ({ sourceId, origin, host }) => {
  const homeUrl = buildUrl(origin, `/${DEFAULT_PATH}`);
  const [{ document }, genreDoc] = await Promise.all([
    fetchDoc(homeUrl, { cached: true }),
    fetchDoc(buildUrl(origin, '/cn/genres', { page: 1 }), { cached: true })
      .then((res) => res.document)
      .catch(() => null),
  ]);

  const result = [];
  const seenPaths = new Set();

  const pushGroup = (label, items) => {
    if (!items.length) return;
    if (label) result.push({ mode: 'line', name: label });
    result.push(...items);
  };

  // 导航菜单分类频道（先收集再按“主频道 → 过滤/排序 → 细分频道 → 热门类型”排布）
  const primaryItems = [];
  const extraGroups = [];
  const mobileMenu = document.querySelector('div[x-show="showDropdown === \'mobile\'"] div.py-1');
  if (mobileMenu) {
    const directChildren = [...mobileMenu.children];
    const quickItems = [];

    for (let i = 0; i < directChildren.length; i++) {
      const el = directChildren[i];
      if (el.tagName !== 'A') continue;

      const nextEl = directChildren[i + 1];
      if (nextEl?.tagName === 'SPAN' && el.getAttribute('@click.prevent')) {
        const groupName = el.querySelector('span')?.textContent?.trim() || '';
        const groupItems = [];
        for (const subA of nextEl.querySelectorAll('a[href]')) {
          const href = resolveUrl(subA.getAttribute('href'), homeUrl);
          if (!href) continue;
          const parsed = new URL(href);
          if (parsed.host !== host) continue;
          const cleanPath = stripDmPrefix(parsed.pathname);
          const name = subA.textContent?.trim() || '';
          if (!name || isExcludedMetaPath(cleanPath) || seenPaths.has(cleanPath)) continue;
          seenPaths.add(cleanPath);
          groupItems.push({
            mode: 'radio',
            name,
            params: cleanPath === DEFAULT_PATH ? {} : { path: cleanPath },
          });
        }
        if (groupItems.length) {
          if (!primaryItems.length) primaryItems.push(...groupItems);
          else extraGroups.push({ label: groupName, items: groupItems });
        }
        i++;
        continue;
      }

      const href = resolveUrl(el.getAttribute('href'), homeUrl);
      if (!href) continue;
      const parsed = new URL(href);
      if (parsed.host !== host) continue;
      const cleanPath = stripDmPrefix(parsed.pathname);
      const name = el.textContent?.trim() || '';
      if (!name || isExcludedMetaPath(cleanPath) || seenPaths.has(cleanPath)) continue;
      seenPaths.add(cleanPath);
      quickItems.push({
        mode: 'radio',
        name,
        params: cleanPath === DEFAULT_PATH ? {} : { path: cleanPath },
      });
    }

    if (quickItems.length) {
      // 将“中文字幕”等快捷频道紧跟在默认项“最近更新”之后
      const insertAt = primaryItems.length && !Object.keys(primaryItems[0].params || {}).length ? 1 : 0;
      primaryItems.splice(insertAt, 0, ...quickItems);
    }
  }

  pushGroup('', primaryItems);
  // 站方原生过滤与排序维度（与频道/类型正交组合）
  pushGroup('过滤', parseDropdownOptions(document, 'filters', 'filters', homeUrl));
  pushGroup('排序', parseDropdownOptions(document, 'sort', 'sort', homeUrl));
  for (const group of extraGroups) {
    pushGroup(group.label, group.items);
  }

  // 热门类型（首屏仅加载第 1 页，其余页由 entryMetaMore 按需点击续延）
  const genres = parseGenrePage(genreDoc, homeUrl, seenPaths);
  const genreMore = genres.length ? buildGenreMoreItem(genreDoc, 1, sourceId) : null;
  pushGroup('热门类型', genreMore ? [...genres, genreMore] : genres);

  return result;
};

// Agent: 独立类型分页续延入口，按需加载 /cn/genres 下一页（共 50+ 页）
export const entryMetaMore = async ({ sourceId, origin, params }) => {
  const page = Math.max(1, Number(params?.page) || 2);
  const url = buildUrl(origin, '/cn/genres', { page });
  const { document } = await fetchDoc(url, { cached: true });
  const items = parseGenrePage(document, url);
  const nextMore = items.length ? buildGenreMoreItem(document, page, sourceId) : null;
  return nextMore ? [...items, nextMore] : items;
};

export const entryList = async ({ sourceId, origin, params }) => {
  const { word, path, filters, sort, page, ...rest } = params;
  const query = { filters, sort, page };
  let targetPath = `/${DEFAULT_PATH}`;

  if (word) {
    targetPath = `/cn/search/${encodeURIComponent(String(word).trim())}`;
  } else if (path) {
    const encodedPath = encodePathSegments(String(path));
    targetPath = encodedPath ? `/${encodedPath}` : `/${DEFAULT_PATH}`;
  } else {
    const taxKey = TAXONOMY_KEYS.find((k) => rest[k]);
    if (taxKey) {
      targetPath = `/cn/${taxKey}/${encodeURIComponent(String(rest[taxKey]).trim())}`;
    }
  }

  const url = buildUrl(origin, targetPath, query);
  const { document } = await fetchDoc(url);
  const cards = [];
  const seen = new Set();

  for (const el of document.querySelectorAll('.thumbnail.group')) {
    const linkEl = el.querySelector('.truncate a[href]') || el.querySelector('a[href]');
    const cardLink = normalizeSiteUrl(linkEl?.getAttribute('href'), origin);
    if (!cardLink) continue;
    const postId = extractPostId(cardLink);
    if (!postId || seen.has(postId)) continue;
    seen.add(postId);

    const img = el.querySelector('img');
    const cover = resolveUrl(img?.getAttribute('data-src') || img?.getAttribute('src'), origin);
    const title = (
      el.querySelector('.truncate')?.textContent
      || img?.getAttribute('alt')
      || postId
    ).replace(/\s+/g, ' ').trim();

    const badgeTags = [...el.querySelectorAll('span.absolute')]
      .map((span) => span.textContent?.replace(/\s+/g, ' ')?.trim())
      .filter(Boolean);

    cards.push({
      mode: 'video',
      id: hash(`${sourceId}:${postId}`),
      url: cardLink,
      cover,
      title,
      tags: badgeTags,
      action: { sourceId, entry: 'entryPost', params: { id: postId, url: cardLink } },
    });
  }

  return cards;
};

export const entryPost = async ({ sourceId, origin, params }) => {
  const rawTarget = params.url || params.link || (params.id ? buildUrl(origin, `/cn/${params.id}`) : '');
  const targetUrl = normalizeSiteUrl(rewriteHost(rawTarget, origin), origin);
  if (!targetUrl) throw new Error('缺少有效的影片详情链接');

  const { html, document } = await fetchDoc(targetUrl);
  const postId = String(params.id || extractPostId(targetUrl));
  const videoSrc = extractPlayUrl(html);
  if (!videoSrc) throw new Error(`未解析到播放直链: ${targetUrl}`);

  const title = (
    document.querySelector('h1')?.textContent
    || document.querySelector('meta[property="og:title"]')?.getAttribute('content')
    || postId
  ).replace(/\s+/g, ' ').trim();

  const cover = resolveUrl(
    document.querySelector('video.player')?.getAttribute('data-poster')
    || document.querySelector('meta[property="og:image"]')?.getAttribute('content')
    || params.cover,
    origin,
  );

  let releaseDate = '';
  let code = '';
  let originalTitle = '';
  let author;
  const tags = [];
  const seenTags = new Set();

  for (const row of document.querySelectorAll('div.space-y-2 > div.text-secondary')) {
    const label = row.querySelector('span')?.textContent?.replace(/[:：]/g, '')?.trim() || '';
    const links = [...row.querySelectorAll('a[href]')];
    if (links.length) {
      for (const a of links) {
        const tag = extractMetaTagLink(a, targetUrl);
        if (!tag) continue;
        if (tag.key === 'actresses' && !author) {
          author = { name: tag.name, params: { actresses: tag.slug } };
        }
        const dedupeKey = `${tag.key}:${tag.slug}`;
        if (seenTags.has(dedupeKey)) continue;
        seenTags.add(dedupeKey);
        tags.push({ name: tag.name, params: { [tag.key]: tag.slug } });
      }
      continue;
    }

    const value = (row.querySelector('time, span.font-medium')?.textContent || '').trim();
    if (!value) continue;
    if (label === '发行日期') releaseDate = value;
    else if (label === '番号') code = value;
    else if (label === '标题') originalTitle = value;
  }

  const synopsis = document.querySelector('div[x-show="currentTab === \'video_details\'"] div.break-all')
    ?.textContent?.replace(/\s+/g, ' ')?.trim() || '';
  const metaLine = [code, releaseDate].filter(Boolean).join(' · ');
  const description = [metaLine, synopsis || originalTitle].filter(Boolean).join('\n');

  return {
    id: hash(`${sourceId}:${postId}`),
    mode: 'video',
    url: targetUrl,
    title,
    cover,
    author,
    description,
    tags,
    items: [
      {
        type: 'video',
        title: code || title || undefined,
        cover: cover || undefined,
        data: [videoSrc],
        headers: {
          Referer: `${origin}/`,
          Origin: origin,
        },
      },
    ],
  };
};
