// Agent: HentaiASMR (hentaiasmr.moe) 音频规则源 —— WordPress + WP-Script RetroTube。
// 列表/详情均走 HTML 解析（linkedom）；详情页 meta[itemprop=contentURL] 与 jwplayer
// playlist.push({file,title}) 直出音频直链（可托管于 cdn.{baseHost} 或第三方流媒体域）。
// ⚠️ 媒体 CDN 强制校验 Referer（缺 Referer → 403），故 PlayCard.headers 必须带
//    Referer=详情页地址 + Origin，播放器需原样透传这些请求头。
// ⚠️ 站方 CDN 已知故障：/audio/<name>.mp4 这类路径在 cdn.* 上一律回源到 WordPress PHP
//    （返回 500 Database Error），真实文件按惯例在 /mf/<postId>/merge/<name>.mp3 或
//    /mf/<postId>/<n>.mp3，故命中该形态时追加候选镜像供播放器回退。
// ⚠️ 站方标题形如「RJ01774475 – 推しの裏垢…」，展示标题统一剥离 RJ 号前缀，
//    RJ 号仍保留在卡片标签与详情简介中。
const { parseHTML } = await import('https://gcore.jsdelivr.net/npm/linkedom/worker.min.js');
const { match, P } = await import('https://gcore.jsdelivr.net/npm/ts-pattern/dist/index.js');

export default {
  id: 'hentaiasmr.moe',
  baseHost: 'hentaiasmr.moe',
  name: 'HentaiASMR',
  hosts: ['hentaiasmr.moe'],
  mode: 'audio',
  postPatterns: ['^/[^/]+[.]html$'],
  tags: ['ASMR'],
  nsfw: true,
  layout: 'singleRow',
};

const TAG_PAGE_SIZE = 24;

const SORTS = [
  { name: '最新', value: '' },
  { name: '最多播放', value: 'most-viewed' },
  { name: '时长最长', value: 'longest' },
  { name: '随机', value: 'random' },
  { name: '人气', value: 'popular' },
];

const CATEGORIES = [
  ['Japanese ASMR', 'japanese-asmr'],
  ['ASMR', 'asmr'],
  ['Binaural バイノーラル', 'binaural'],
  ['Fellatio フェラチオ', 'fellatio'],
  ['Ear Licking 耳舐め', 'ear-licking'],
  ['Ear Cleaning 耳かき', 'ear-cleaning'],
  ['Masturbation オナニー', 'masturbation'],
  ['Otome 乙女', 'otome'],
  ['Healing 癒し', 'healing'],
  ['Harem ハーレム', 'harem'],
  ['NTR 寝取られ', 'ntr'],
  ['Reverse Rape 逆レイプ', 'reverse-rape'],
  ['Sexual Training 調教', 'sexual-training'],
  ['Onee-san お姉さん', 'oneesan'],
  ['Sister 妹', 'sister'],
  ['Childhood 幼馴染', 'childhood'],
  ['MILF 人妻', 'milf'],
  ['Nurse ナース', 'nurse'],
  ['Maid メイド', 'maid'],
  ['Idol アイドル', 'idol'],
  ['Yandere ヤンデレ', 'yandere'],
  ['Senior 先輩', 'senior'],
  ['Twins 双子', 'twins'],
  ['Co-Sleeping 添い寝', 'co-sleeping'],
  ['Succubus サキュバス', 'succubus'],
  ['Hypnotic 催眠', 'hypnotic'],
  ['Elf エルフ', 'elf'],
  ['Futanari', 'futanari'],
  ['Yuri 百合', 'yuri'],
  ['Nonhuman 異種族', 'nonhuman'],
  ['Non-H 全年齢', 'non-h'],
  ['Anal', 'anal'],
  ['Virgin 処女', 'virgin'],
  ['Footjob', 'footjob'],
  ['Suntan 黒ギャル', 'suntan'],
  ['Breast Feeding 授乳', 'breast-feeding'],
  ['Erovoice', 'erovoice'],
  ['DL Voice Comics', 'dl-voice-comics'],
  ['中文字幕', '中文字幕'],
  ['Chinese 中文音聲', 'chinese'],
  ['English 英文', 'english'],
  ['Video 视频', 'video'],
];

const CATE_LABEL = new Map(CATEGORIES.map((pair) => [String(pair[1]).toLowerCase(), pair[0]]));

const MEDIA_URL_RE = /https?:\/\/[^\s"'<>\\]+?\.(?:mp3|m4a|mp4|m3u8|ogg|wav|aac)(?:\?[^\s"'<>\\]*)?/gi;
const FILE_FIELD_RE = /file\s*:\s*["']([^"']+)["']/gi;
const PLAYLIST_BLOCK_RE = /playlist\.push\(\s*\{([\s\S]*?)\}\s*\)/g;
const FILE_IN_BLOCK_RE = /file\s*:\s*["']([^"']+)["']/i;
const TITLE_IN_BLOCK_RE = /title\s*:\s*["']([^"']*)["']/i;
const ANCHOR_RE = /[.]html$/i;
const HONEY_RE = /(?:moneypot|honeypot|leaks)/i;
const TERM_HREF_RE = /^\/(tag|category)\/([^/?#]+)/;
const NUMERIC_RE = /^\d+$/;
const GENERIC_TRACK_RE = /^(?:track|audio|part|chapter)?\s*[-_#]?\s*\d+$/i;
const DURATION_RE = /\d{1,2}:\d{2}(?::\d{2})?/;
const HTTP_RE = /^https?:\/\//i;
const TITLE_PREFIX_RE = /^\[[^\]]+\]\s*/;
// 站方标题里的 RJ 号前缀（「RJ01774475 – 标题」/「RJ01774475 标题」）
const RJ_PREFIX_RE = /^RJ\d+\s*(?:[-–—－~・|:：]\s*)?/i;
// 站方 CDN 已知坏链形态：cdn.*/audio/<NAME>.mp4（该路径一律回源 WP → 500）
const BAD_CDN_AUDIO_RE = /^https?:\/\/[^/]*cdn\.[^/]+\/audio\/([^/?#]+)\.mp4$/i;
const POST_ID_RES = [/wp-json\/wp\/v2\/posts\/(\d+)/i, /[?&]p=(\d+)/i, /data-post-id=["'](\d+)["']/i];

const clean = (value) => String(value == null ? '' : value).replace(/\s+/g, ' ').trim();

// 剥掉标题开头的 RJ 号（剥完为空则保留原标题，避免卡片无标题）
const stripRjPrefix = (value) => {
  const text = clean(value);
  if (!text || !/^RJ\d+/i.test(text)) return text;
  const stripped = clean(text.replace(RJ_PREFIX_RE, ''));
  return stripped || text;
};

// 媒体 CDN 的防盗链只校验 Referer 域（实测无 Referer 一律 403，UA 不影响），
// 这里给出最贴近真实浏览器的组合：详情页 Referer + Origin + Accept。
const buildPlayHeaders = (origin, pageUrl) => ({
  Referer: pageUrl || `${origin}/`,
  Origin: origin,
  Accept: '*/*',
});

const extractPostId = (html) => {
  const source = String(html || '');
  for (const re of POST_ID_RES) {
    const found = source.match(re);
    if (found) return found[1];
  }
  return '';
};

// 已知坏链时追加 /mf/<postId>/ 候选镜像（该目录命名即 WordPress post ID）
const expandCdnFallback = (url, html, baseHost) => {
  const value = clean(url);
  if (!value) return [];
  const out = [value];
  const found = value.match(BAD_CDN_AUDIO_RE);
  if (!found) return out;
  const hostMatch = value.match(/^https?:\/\/([^/]+)/i);
  const hostPart = hostMatch ? hostMatch[1] : `cdn.${baseHost || ''}`;
  const name = clean(found[1]);
  const postId = extractPostId(html);
  if (!hostPart || !name || !postId) return out;
  const prefix = `https://${hostPart}`;
  const candidates = [
    `${prefix}/mf/${postId}/merge/${name}.mp3`,
    `${prefix}/mf/${postId}/1.mp3`,
  ];
  for (const item of candidates) {
    if (out.indexOf(item) === -1) out.push(item);
  }
  return out;
};

const safeEncode = (value) => {
  const text = clean(value);
  if (!text) return '';
  try {
    return encodeURIComponent(decodeURIComponent(text));
  } catch {
    return encodeURIComponent(text);
  }
};

const cateName = (slug) => CATE_LABEL.get(String(slug).toLowerCase()) || String(slug);

const buildQuery = (query) => {
  const parts = [];
  for (const key of Object.keys(query || {})) {
    const raw = query[key];
    if (raw === undefined || raw === null) continue;
    const value = String(raw).trim();
    if (!value) continue;
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(value)}`);
  }
  return parts.join('&');
};

const joinUrl = (origin, path, query) => {
  const qs = buildQuery(query);
  const safePath = !path || path === '/' ? '/' : (path.charAt(0) === '/' ? path : `/${path}`);
  return `${origin}${safePath}${qs ? `?${qs}` : ''}`;
};

const toPagePath = (basePath, page) => (page > 1 ? `${basePath === '/' ? '' : basePath}/page/${page}` : basePath);

const toAbs = (raw, origin, host) => {
  const value = String(raw || '').trim();
  if (!value) return '';
  if (value.slice(0, 2) === '//') return rewriteHost(`https:${value}`, host);
  if (HTTP_RE.test(value)) return rewriteHost(value, host);
  if (value.charAt(0) === '/') return `${origin}${value}`;
  return `${origin}/${value}`;
};

const toAbsKeep = (raw, origin) => {
  const value = String(raw || '').trim();
  if (!value) return '';
  if (value.slice(0, 2) === '//') return `https:${value}`;
  if (HTTP_RE.test(value)) return value;
  if (value.charAt(0) === '/') return `${origin}${value}`;
  return `${origin}/${value}`;
};

const httpText = async (url, allowNotFound) => {
  const res = await fetch(url, { cloudflare: true });
  if (res.status === 404 && allowNotFound) return '';
  if (!res.ok) throw new Error(`HentaiASMR 请求失败 (${res.status}): ${url}`);
  return res.text();
};

const httpJson = async (url) => {
  const res = await fetch(url, { cloudflare: true });
  if (!res.ok) throw new Error(`HentaiASMR 接口失败 (${res.status}): ${url}`);
  return res.json();
};

// 站点部分分类用 WP term ID 当 CSS class（如 category-96713 实为「中文字幕」的中文 slug），
// 直接拼 /category/<数字> 会 404，故纯数字 slug 一律不输出为可点击标签。
const isClickableSlug = (slug) => {
  const value = clean(slug);
  if (!value) return false;
  if (NUMERIC_RE.test(value)) return false;
  return true;
};

const termTag = (slug, name) => {
  const value = clean(slug);
  if (!isClickableSlug(value)) return null;
  const label = clean(name) || cateName(value);
  return { name: label, params: { cate: value } };
};

const parseCards = (html, { origin, host, sourceId }) => {
  if (!html) return [];
  const { document } = parseHTML(html);
  const nodes = Array.from(document.querySelectorAll('article.loop-video, article[data-post-id]'));
  const seen = new Set();
  const cards = [];

  for (const node of nodes) {
    const postId = clean(node.getAttribute('data-post-id'));
    const anchor = Array.from(node.querySelectorAll('a[href]')).find((el) => {
      const href = String(el.getAttribute('href') || '').trim();
      return ANCHOR_RE.test(href) && !HONEY_RE.test(href);
    });
    const rawHref = anchor ? String(anchor.getAttribute('href') || '').trim() : '';
    if (!rawHref) continue;

    const url = toAbs(rawHref, origin, host);
    const key = postId || url;
    if (seen.has(key)) continue;
    seen.add(key);

    const titleNode = node.querySelector('header.entry-header > span') || node.querySelector('header.entry-header');
    const rawTitle = clean(titleNode ? titleNode.textContent : '') || clean(anchor.getAttribute('title'));
    const title = stripRjPrefix(rawTitle);
    if (!title) continue;

    const img = node.querySelector('.post-thumbnail-container img') || node.querySelector('img');
    const coverRaw = clean(img ? img.getAttribute('data-src') : '') || clean(img ? img.getAttribute('src') : '');
    const cover = /placeholder/i.test(coverRaw) ? '' : toAbsKeep(coverRaw, origin);

    const durNode = node.querySelector('span.duration');
    const durMatch = clean(durNode ? durNode.textContent : '').match(DURATION_RE);
    const duration = durMatch ? durMatch[0] : '';
    const rj = clean((node.querySelector('span.rjcodes') || {}).textContent);
    const views = clean((node.querySelector('span.views') || {}).textContent);

    const classList = clean(node.getAttribute('class')).split(' ').filter(Boolean);
    const cateSlugs = classList
      .filter((cls) => cls.indexOf('category-') === 0)
      .map((cls) => cls.slice('category-'.length))
      .filter(isClickableSlug)
      .slice(0, 4);

    const tags = [];
    if (rj) tags.push(rj);
    if (duration) tags.push(duration);
    if (views) tags.push(`${views} 播放`);
    for (const slug of cateSlugs) {
      const tag = termTag(slug);
      if (tag) tags.push(tag);
    }

    cards.push({
      id: hash(`${sourceId}:${key}`),
      title,
      ...(cover ? { cover } : {}),
      url,
      mode: 'audio',
      ...(duration ? { description: `时长 ${duration}` } : {}),
      tags,
      action: { sourceId, entry: 'entryPost', params: { url } },
    });
  }

  return cards;
};

// 解析 jwplayer playlist.push({ file, image, title }) 得到带分集名的直链列表
const parsePlaylist = (html) => {
  const source = String(html || '');
  const out = [];
  for (const m of source.matchAll(PLAYLIST_BLOCK_RE)) {
    const block = m[1];
    const file = block.match(FILE_IN_BLOCK_RE);
    if (!file) continue;
    const title = block.match(TITLE_IN_BLOCK_RE);
    out.push({ file: clean(file[1]), title: clean(title ? title[1] : '') });
  }
  return out;
};

const basename = (url) => {
  const noQuery = String(url || '').split(/[?#]/)[0];
  const parts = noQuery.split('/');
  return parts[parts.length - 1] || '';
};

// 由直链文件名推导曲名（播放列里常只有 Track N 之类的通用名）
const nameFromUrl = (url) => {
  let name = basename(url);
  if (!name) return '';
  try {
    name = decodeURIComponent(name);
  } catch {
    /* 保留原始编码 */
  }
  name = name.replace(/\.[a-z0-9]{2,5}$/i, '');
  return clean(name);
};

const collectMedia = (html, document, baseHost) => {
  const source = String(html || '');
  const urls = [];
  const push = (raw) => {
    const value = clean(raw);
    if (!HTTP_RE.test(value)) return;
    if (!/\.(?:mp3|m4a|mp4|m3u8|ogg|wav|aac)(?:$|[?#])/i.test(value)) return;
    if (urls.indexOf(value) === -1) urls.push(value);
  };

  if (document) {
    for (const el of Array.from(document.querySelectorAll('meta[itemprop="contentURL"]'))) {
      push(el.getAttribute('content'));
    }
  }
  for (const entry of parsePlaylist(source)) {
    if (HTTP_RE.test(entry.file)) push(entry.file);
  }
  for (const m of source.matchAll(FILE_FIELD_RE)) push(m[1]);

  const merged = [];
  const others = [];
  for (const m of source.matchAll(MEDIA_URL_RE)) {
    const value = m[0];
    if (value.indexOf('/merge/') !== -1) merged.push(value);
    else others.push(value);
  }
  for (const value of merged) push(value);
  for (const value of others) {
    if (urls.length >= 8) break;
    push(value);
  }

  const mergedList = urls.filter((u) => u.indexOf('/merge/') !== -1);
  if (mergedList.length) return mergedList;
  if (baseHost) {
    const scoped = urls.filter((u) => u.indexOf(`//cdn.${baseHost}/`) !== -1);
    if (scoped.length) return scoped;
  }
  return urls;
};

// 直链 + 分集标题（优先 playlist 中的非通用 title，否则回退文件名推导）
const buildMedia = (html, document, baseHost) => {
  const urls = collectMedia(html, document, baseHost);
  const playlist = parsePlaylist(html);

  const byUrl = new Map();
  const byBase = new Map();
  for (const entry of playlist) {
    if (!entry.file || !entry.title) continue;
    if (!byUrl.has(entry.file)) byUrl.set(entry.file, entry.title);
    const base = basename(entry.file);
    if (base && !byBase.has(base)) byBase.set(base, entry.title);
  }

  return urls.map((url) => {
    const fromPlaylist = byUrl.get(url) || byBase.get(basename(url)) || '';
    const generic = !fromPlaylist || GENERIC_TRACK_RE.test(fromPlaylist);
    if (generic) {
      const derived = nameFromUrl(url);
      if (derived && !GENERIC_TRACK_RE.test(derived)) {
        return { url, title: derived };
      }
    }
    return { url, title: fromPlaylist };
  });
};

const parseDetail = (html, { origin, baseHost }) => {
  const { document } = parseHTML(html);

  const titleNode = document.querySelector('h2.entry-title');
  const ogTitle = document.querySelector('meta[property="og:title"]');
  const titleRaw = clean(titleNode ? titleNode.textContent : '') || clean(ogTitle ? ogTitle.getAttribute('content') : '');
  const title = stripRjPrefix(titleRaw.replace(TITLE_PREFIX_RE, '').trim() || titleRaw);

  const ogImage = document.querySelector('meta[property="og:image"]');
  const thumbs = document.querySelector('.post-thumbnail-container img');
  const coverRaw = clean(ogImage ? ogImage.getAttribute('content') : '')
    || clean(thumbs ? (thumbs.getAttribute('data-src') || thumbs.getAttribute('src')) : '');
  const cover = coverRaw ? toAbsKeep(coverRaw, origin) : '';

  const ogDesc = document.querySelector('meta[property="og:description"]');
  const descRaw = clean(ogDesc ? ogDesc.getAttribute('content') : '');

  const rjMatch = titleRaw.match(/RJ\d+/i) || descRaw.match(/RJ\d+/i);
  const rj = rjMatch ? String(rjMatch[0]).toUpperCase() : '';
  const durMatch = descRaw.match(/Duration:\s*(.*?)\s*(?:🎙|🏷|$)/);
  const duration = clean(durMatch ? durMatch[1] : '');
  const actorMatch = descRaw.match(/Actors:\s*(.*?)\s*(?:🏷|$)/);
  const actors = clean(actorMatch ? actorMatch[1] : '');

  const descParts = [];
  if (rj) descParts.push(rj);
  if (duration) descParts.push(`时长 ${duration}`);
  if (actors) descParts.push(`声优 ${actors}`);

  const tags = [];
  const seen = new Set();
  for (const el of Array.from(document.querySelectorAll('.tags-list a'))) {
    const href = String(el.getAttribute('href') || '');
    const found = href.match(TERM_HREF_RE);
    const name = clean(el.getAttribute('title')) || clean(el.textContent);
    if (!name) continue;
    const kind = found ? found[1] : '';
    const slug = found ? found[2] : '';
    const clickable = !!slug && isClickableSlug(slug);
    const key = clickable ? `${kind}:${slug}` : name;
    if (seen.has(key)) continue;
    seen.add(key);
    if (clickable) {
      tags.push({ name, params: kind === 'tag' ? { tag: slug } : { cate: slug } });
    } else {
      tags.push(name);
    }
  }

  return {
    title,
    cover,
    description: descParts.join(' · '),
    rj,
    actors,
    tags,
    media: buildMedia(html, document, baseHost),
  };
};

const fetchTagPage = async (origin, page) => {
  const url = joinUrl(origin, '/wp-json/wp/v2/tags', {
    orderby: 'count',
    order: 'desc',
    per_page: TAG_PAGE_SIZE,
    page,
    _fields: 'name,slug,count',
  });
  const data = await httpJson(url);
  const list = Array.isArray(data) ? data : [];
  const items = list
    .map((item) => ({ name: clean(item.name), slug: clean(item.slug), count: Number(item.count) || 0 }))
    .filter((item) => item.name && item.slug);
  return { items, hasMore: list.length >= TAG_PAGE_SIZE };
};

export const entryMeta = async ({ origin, sourceId }) => {
  const items = [
    { mode: 'line', name: '排序' },
    ...SORTS.map((sort, index) => ({
      mode: 'radio',
      name: sort.name,
      params: index === 0 ? {} : { filter: sort.value },
    })),
    { mode: 'line', name: '分类' },
    { mode: 'radio', name: '全部', params: { cate: '' } },
    ...CATEGORIES.map((pair) => ({ mode: 'radio', name: pair[0], params: { cate: pair[1] } })),
  ];

  try {
    const { items: tags, hasMore } = await fetchTagPage(origin, 1);
    if (tags.length) {
      items.push({ mode: 'line', name: '热门标签' });
      items.push({ mode: 'radio', name: '不限', params: { tag: '' } });
      for (const tag of tags) {
        items.push({ mode: 'radio', name: tag.name, params: { tag: tag.slug } });
      }
      if (hasMore) {
        items.push({
          mode: 'more',
          name: '更多标签',
          action: { sourceId, entry: 'entryMetaMore', params: { section: 'tag', page: 2 } },
        });
      }
    }
  } catch (error) {
    console.warn(`[hentaiasmr] 热门标签加载失败: ${error && error.message ? error.message : error}`);
  }

  return items;
};

export const entryMetaMore = async ({ origin, sourceId, params = {} }) => {
  const page = Math.max(2, Number(params.page) || 2);
  const { items: tags, hasMore } = await fetchTagPage(origin, page);
  const result = tags.map((tag) => ({ mode: 'radio', name: tag.name, params: { tag: tag.slug } }));
  if (hasMore) {
    result.push({
      mode: 'more',
      name: '更多标签',
      action: { sourceId, entry: 'entryMetaMore', params: { section: 'tag', page: page + 1 } },
    });
  }
  return result;
};

export const entryList = async ({ origin, host, sourceId, params = {} }) => {
  const page = Math.max(1, Number(params.page) || 1);
  const word = clean(params.word);
  const filter = clean(params.filter);
  const cate = clean(params.cate);
  const tag = clean(params.tag);

  const present = P.when((value) => typeof value === 'string' && value.trim() !== '');

  const url = match({ word, tag, cate })
    .with({ word: present }, () => joinUrl(origin, toPagePath('/', page), { s: word }))
    .with({ tag: present }, () => joinUrl(origin, toPagePath(`/tag/${safeEncode(tag)}`, page), { filter }))
    .with({ cate: present }, () => joinUrl(origin, toPagePath(`/category/${safeEncode(cate)}`, page), { filter }))
    .otherwise(() => joinUrl(origin, toPagePath('/', page), { filter }));

  const html = await httpText(url, true);
  const cards = parseCards(html, { origin, host, sourceId });
  console.info(`[hentaiasmr] entryList ${cards.length} 条 ← ${url}`);
  if (!cards.length) console.warn(`[hentaiasmr] 列表为空：${url}`);
  return cards;
};

export const entryPost = async ({ origin, host, baseHost, sourceId, params = {} }) => {
  const rawUrl = clean(params.url || params.link);
  if (!rawUrl) throw new Error('缺少详情页链接');
  const targetUrl = toAbs(rawUrl, origin, host);
  const html = await httpText(targetUrl);
  const detail = parseDetail(html, { origin, baseHost });
  console.info(`[hentaiasmr] entryPost [${detail.title}] media=${detail.media.length}`);
  for (const media of detail.media) {
    if (BAD_CDN_AUDIO_RE.test(media.url)) {
      console.warn(`[hentaiasmr] 命中已知坏链形态 /audio/*.mp4，已附带 /mf 候选镜像: ${media.url}`);
    }
  }

  // CDN 强制 Referer：用详情页地址（同源同域，任何 nginx 规则变体均可通过）
  const headers = buildPlayHeaders(origin, targetUrl);
  const multi = detail.media.length > 1;
  const items = detail.media.length
    ? detail.media.map((media, index) => {
        const label = multi
          ? (media.title || `音频 ${index + 1}`)
          : (detail.title || media.title || '音频');
        return {
          type: 'audio',
          title: label,
          data: expandCdnFallback(media.url, html, baseHost),
          headers,
          action: { sourceId, entry: 'entryPlay', params: { url: targetUrl, mediaUrl: media.url, title: label } },
        };
      })
    : [{
        type: 'audio',
        title: detail.title || '音频',
        data: [],
        headers,
        action: { sourceId, entry: 'entryPlay', params: { url: targetUrl, title: detail.title || '音频' } },
      }];

  return {
    id: hash(`${sourceId}:${targetUrl}`),
    mode: 'audio',
    title: detail.title,
    url: targetUrl,
    ...(detail.cover ? { cover: detail.cover } : {}),
    ...(detail.description ? { description: detail.description } : {}),
    ...(detail.actors ? { author: { name: detail.actors, params: { word: detail.actors } } } : {}),
    tags: detail.tags,
    items,
  };
};

export const entryPlay = async ({ origin, host, baseHost, params = {} }) => {
  const title = clean(params.title);
  const pageRaw = clean(params.url || params.link);
  const headers = buildPlayHeaders(origin, pageRaw ? toAbs(pageRaw, origin, host) : '');

  const direct = clean(params.mediaUrl);
  if (HTTP_RE.test(direct)) {
    let data = [direct];
    if (BAD_CDN_AUDIO_RE.test(direct)) {
      if (pageRaw) {
        try {
          const pageHtml = await httpText(toAbs(pageRaw, origin, host));
          data = expandCdnFallback(direct, pageHtml, baseHost);
        } catch (error) {
          console.warn(`[hentaiasmr] 坏链候选解析失败: ${error && error.message ? error.message : error}`);
        }
      }
      console.warn(`[hentaiasmr] entryPlay 命中已知坏链形态 → 候选 ${data.length} 条: ${direct}`);
    }
    return {
      type: 'audio',
      ...(title ? { title } : {}),
      data,
      headers,
    };
  }

  if (!pageRaw) throw new Error('缺少播放解析地址');
  const targetUrl = toAbs(pageRaw, origin, host);
  const html = await httpText(targetUrl);
  const { document } = parseHTML(html);
  const media = buildMedia(html, document, baseHost);
  if (!media.length) throw new Error(`未解析到音频直链: ${targetUrl}`);
  console.info(`[hentaiasmr] entryPlay 解析到 ${media.length} 条直链`);
  return {
    type: 'audio',
    ...(title ? { title } : {}),
    data: expandCdnFallback(media[0].url, html, baseHost),
    headers,
  };
};
