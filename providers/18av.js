const { parseHTML } = await import('https://gcore.jsdelivr.net/npm/linkedom/worker.min.js');

// Agent: 18AV 规则源（纯 HTTP + Cloudflare 过盾、纯 JS AES-128-CBC 解包 play.php 获取多画质 m3u8 直链、多分区与动态分类筛选）
export default {
  id: '18av.mm-cg.com',
  baseHost: '18av.mm-cg.com',
  name: '18AV',
  hosts: ['18av.mm-cg.com'],
  mode: 'video',
  postPatterns: ['^/(?:zh|en|ja|ko)/[^/]+_content/\\d+'],
  tags: ['JAV'],
  nsfw: true,
};

const LANG = 'zh';
const DEFAULT_SECTION = 'chinese';
const CONTENT_PATH_RE = /^\/(?:zh|en|ja|ko)\/([a-z0-9-]+)_content\/(\d+)(?:\/([^/?#]+))?/i;
const PAGED_PATH_RE = /\/(\d+)\.html$/i;

const SECTIONS = [
  { key: 'chinese', name: '中文字幕', searchType: 'chineseonly', hasRandomAll: true },
  { key: 'censored', name: '有码', searchType: 'censoredonly', hasRandomAll: true },
  { key: 'reducing-mosaic', name: '无码破解', searchType: 'reducing-mosaiconly', hasRandomAll: true },
  { key: 'amateurjav', name: '素人', searchType: 'amateurjavonly', hasRandomAll: true },
  { key: 'uncensored', name: '无码', searchType: 'uncensoredonly', hasRandomAll: true },
  { key: 'animation', name: 'H动画', searchType: 'animationonly', hasRandomAll: false },
  { key: 'dt', name: '国产自拍', searchType: 'dt', hasRandomAll: false },
  { key: 'news', name: '每日更新', searchType: 'fc', hasRandomAll: false },
];
const SECTION_MAP = new Map(SECTIONS.map((s) => [s.key, s]));

const SORTS = [
  { key: 'list', name: '最新' },
  { key: 'random', name: '随机近作' },
  { key: 'randomall', name: '随机全部' },
];

// Agent: 纯 JS 轻量 AES-128-CBC (PKCS7) 解密器，零外部加密库依赖，用于解密 mvarr 中的 play.php id
const AES_SBOX = new Uint8Array(256);
const AES_INV_SBOX = new Uint8Array(256);
const AES_RCON = [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36];
(() => {
  const rotl8 = (x, s) => ((x << s) | (x >>> (8 - s))) & 0xff;
  let p = 1;
  let q = 1;
  do {
    p = (p ^ (p << 1) ^ (p & 0x80 ? 0x1b : 0)) & 0xff;
    q ^= q << 1;
    q ^= q << 2;
    q ^= q << 4;
    q ^= q & 0x80 ? 0x09 : 0;
    q &= 0xff;
    const xformed = (q ^ rotl8(q, 1) ^ rotl8(q, 2) ^ rotl8(q, 3) ^ rotl8(q, 4) ^ 0x63) & 0xff;
    AES_SBOX[p] = xformed;
    AES_INV_SBOX[xformed] = p;
  } while (p !== 1);
  AES_SBOX[0] = 0x63;
  AES_INV_SBOX[0x63] = 0;
})();

const gfMul = (a, b) => {
  let r = 0;
  let x = a;
  let y = b;
  for (let i = 0; i < 8; i += 1) {
    if (y & 1) r ^= x;
    const hi = x & 0x80;
    x = (x << 1) & 0xff;
    if (hi) x ^= 0x1b;
    y >>>= 1;
  }
  return r;
};

const utf8ToBytes = (str) => {
  const out = [];
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code < 0x80) out.push(code);
    else if (code < 0x800) out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    else out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
  }
  return new Uint8Array(out);
};

const bytesToUtf8 = (bytes) => {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    const b0 = bytes[i];
    if (b0 < 0x80) out += String.fromCharCode(b0);
    else if ((b0 & 0xe0) === 0xc0 && i + 1 < bytes.length) {
      out += String.fromCharCode(((b0 & 0x1f) << 6) | (bytes[++i] & 0x3f));
    } else if ((b0 & 0xf0) === 0xe0 && i + 2 < bytes.length) {
      out += String.fromCharCode(((b0 & 0x0f) << 12) | ((bytes[++i] & 0x3f) << 6) | (bytes[++i] & 0x3f));
    }
  }
  return out;
};

const base64ToBytes = (input) => {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const clean = String(input || '').replace(/[^A-Za-z0-9+/=]/g, '');
  const out = [];
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = alphabet.indexOf(clean[i]);
    const c1 = alphabet.indexOf(clean[i + 1]);
    const c2 = clean[i + 2] === '=' ? -1 : alphabet.indexOf(clean[i + 2]);
    const c3 = clean[i + 3] === '=' ? -1 : alphabet.indexOf(clean[i + 3]);
    if (c0 < 0 || c1 < 0) break;
    out.push((c0 << 2) | (c1 >> 4));
    if (c2 >= 0) out.push(((c1 & 0x0f) << 4) | (c2 >> 2));
    if (c3 >= 0) out.push(((c2 & 0x03) << 6) | c3);
  }
  return new Uint8Array(out);
};

const expandAes128Key = (key) => {
  const rk = new Uint8Array(176);
  rk.set(key.subarray(0, 16), 0);
  for (let i = 16, r = 0; i < 176; i += 4) {
    let t0 = rk[i - 4];
    let t1 = rk[i - 3];
    let t2 = rk[i - 2];
    let t3 = rk[i - 1];
    if (i % 16 === 0) {
      const tmp = t0;
      t0 = AES_SBOX[t1] ^ AES_RCON[r++];
      t1 = AES_SBOX[t2];
      t2 = AES_SBOX[t3];
      t3 = AES_SBOX[tmp];
    }
    rk[i] = rk[i - 16] ^ t0;
    rk[i + 1] = rk[i - 15] ^ t1;
    rk[i + 2] = rk[i - 14] ^ t2;
    rk[i + 3] = rk[i - 13] ^ t3;
  }
  return rk;
};

const aes128DecryptBlock = (block, rk) => {
  const s = new Uint8Array(block);
  const addRoundKey = (round) => {
    const off = round * 16;
    for (let i = 0; i < 16; i += 1) s[i] ^= rk[off + i];
  };
  const invShiftRows = () => {
    let t = s[13]; s[13] = s[9]; s[9] = s[5]; s[5] = s[1]; s[1] = t;
    t = s[2]; s[2] = s[10]; s[10] = t;
    t = s[6]; s[6] = s[14]; s[14] = t;
    t = s[3]; s[3] = s[7]; s[7] = s[11]; s[11] = s[15]; s[15] = t;
  };
  const invSubBytes = () => {
    for (let i = 0; i < 16; i += 1) s[i] = AES_INV_SBOX[s[i]];
  };
  const invMixColumns = () => {
    for (let c = 0; c < 16; c += 4) {
      const a0 = s[c]; const a1 = s[c + 1]; const a2 = s[c + 2]; const a3 = s[c + 3];
      s[c] = gfMul(a0, 14) ^ gfMul(a1, 11) ^ gfMul(a2, 13) ^ gfMul(a3, 9);
      s[c + 1] = gfMul(a0, 9) ^ gfMul(a1, 14) ^ gfMul(a2, 11) ^ gfMul(a3, 13);
      s[c + 2] = gfMul(a0, 13) ^ gfMul(a1, 9) ^ gfMul(a2, 14) ^ gfMul(a3, 11);
      s[c + 3] = gfMul(a0, 11) ^ gfMul(a1, 13) ^ gfMul(a2, 9) ^ gfMul(a3, 14);
    }
  };

  addRoundKey(10);
  for (let round = 9; round >= 1; round -= 1) {
    invShiftRows();
    invSubBytes();
    addRoundKey(round);
    invMixColumns();
  }
  invShiftRows();
  invSubBytes();
  addRoundKey(0);
  return s;
};

const aes128CbcDecryptUtf8 = (b64, keyStr, ivStr) => {
  const data = base64ToBytes(b64);
  const key = utf8ToBytes(keyStr);
  const iv = utf8ToBytes(ivStr);
  if (!data.length || data.length % 16 !== 0 || key.length !== 16 || iv.length !== 16) return '';
  const rk = expandAes128Key(key);
  const out = new Uint8Array(data.length);
  let prev = iv;
  for (let off = 0; off < data.length; off += 16) {
    const block = data.subarray(off, off + 16);
    const dec = aes128DecryptBlock(block, rk);
    for (let i = 0; i < 16; i += 1) out[off + i] = dec[i] ^ prev[i];
    prev = block;
  }
  const pad = out[out.length - 1];
  if (pad < 1 || pad > 16) return '';
  for (let i = out.length - pad; i < out.length; i += 1) {
    if (out[i] !== pad) return '';
  }
  return bytesToUtf8(out.subarray(0, out.length - pad));
};

const fetchHtml = async (url, init = {}) => {
  const res = await fetch(url, { cloudflare: true, ...init });
  if (!res.ok) throw new Error(`18AV 请求失败 (${res.status}): ${url}`);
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

const parseContentPath = (rawUrl, origin) => {
  const full = resolveUrl(rawUrl, origin);
  if (!full) return null;
  try {
    const u = new URL(full);
    const match = u.pathname.match(CONTENT_PATH_RE);
    if (!match) return null;
    const section = match[1].toLowerCase();
    const numericId = match[2];
    return {
      section,
      numericId,
      itemId: `${section}:${numericId}`,
      url: `${origin}${u.pathname}`,
    };
  } catch {
    return null;
  }
};

const toRelativePath = (rawUrl, origin) => {
  const full = resolveUrl(rawUrl, origin);
  if (!full) return '';
  try {
    const u = new URL(full);
    return `${u.pathname}${u.search}`.replace(/^\/+/, '');
  } catch {
    return '';
  }
};

const formatDateOffset = (daysAgo = 0) => {
  const now = new Date(Date.now() + 8 * 3600 * 1000 - daysAgo * 86400 * 1000);
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const encodeRelativePath = (rawPath) => String(rawPath || '')
  .replace(/^\/+/, '')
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

const buildListUrl = (origin, params, page) => {
  const safePage = Math.max(1, Number(page) || 1);
  const word = String(params.word || '').trim();
  const sectionKey = SECTION_MAP.has(params.section) ? params.section : DEFAULT_SECTION;
  const section = SECTION_MAP.get(sectionKey);

  if (word) {
    const searchType = section.searchType || 'fc';
    return buildUrl(origin, `/${LANG}/${searchType}_search/all/${encodeURIComponent(word)}/${safePage}.html`);
  }

  const rawPath = String(params.path || '').trim();
  if (rawPath) {
    let cleanPath = rawPath.replace(/^\/+/, '');
    if (PAGED_PATH_RE.test(cleanPath)) cleanPath = cleanPath.replace(PAGED_PATH_RE, `/${safePage}.html`);
    else if (safePage > 1) cleanPath = cleanPath.replace(/\/index\.html$/i, `/${safePage}.html`);
    return buildUrl(origin, `/${encodeRelativePath(cleanPath)}`);
  }

  if (sectionKey === 'news') {
    const dateStr = formatDateOffset(safePage - 1);
    return buildUrl(origin, `/${LANG}/content_news/all/${dateStr}.html`);
  }

  const sort = params.sort || 'list';
  if (sort === 'random') return buildUrl(origin, `/${LANG}/${sectionKey}_random/all/index.html`);
  if (sort === 'randomall') {
    const modeDir = section.hasRandomAll ? 'randomall' : 'random';
    return buildUrl(origin, `/${LANG}/${sectionKey}_${modeDir}/all/index.html`);
  }
  return buildUrl(origin, `/${LANG}/${sectionKey}_list/all/${safePage}.html`);
};

const extractCards = (document, origin, sourceId) => {
  const cards = [];
  const seen = new Set();
  for (const post of document.querySelectorAll('.content.video .posts .post, .posts .post')) {
    const linkEl = post.querySelector('h3 a[href], figure a[href], a[href]');
    if (!linkEl) continue;
    const content = parseContentPath(linkEl.getAttribute('href'), origin);
    if (!content || seen.has(content.itemId)) continue;
    seen.add(content.itemId);

    const imgEl = post.querySelector('img');
    const cover = resolveUrl(imgEl?.getAttribute('src') || imgEl?.getAttribute('data-src'), origin);
    const title = (
      post.querySelector('h3 a')?.textContent
      || linkEl.getAttribute('title')
      || imgEl?.getAttribute('alt')
      || content.itemId
    ).replace(/\s+/g, ' ').trim();
    const metaText = post.querySelector('.meta')?.textContent?.replace(/\s+/g, ' ').trim() || '';

    cards.push({
      mode: 'video',
      id: hash(`${sourceId}:${content.itemId}`),
      url: content.url,
      title,
      cover,
      description: metaText || undefined,
      action: {
        sourceId,
        entry: 'entryPost',
        params: { id: content.itemId, url: content.url, cover },
      },
    });
  }
  return cards;
};

// Agent: 从详情页内联脚本提取 AES 参数并解密 mvarr 中的 play.php 地址，避免 WebView 开销
const extractPlayPageUrls = (html, origin) => {
  const xorMatch = html.match(/hadeedg252\s*=\s*(\d+)/);
  const radixMatch = html.match(/hcdeedg252\s*=\s*(\d+)/);
  const keyMatch = html.match(/argdeqweqweqwe\s*=\s*['"]([^'"]+)['"]/);
  const ivMatch = html.match(/hdddedg252\s*=\s*['"]([^'"]+)['"]/);
  if (!keyMatch || !ivMatch) return [];

  const xor = xorMatch ? Number(xorMatch[1]) : 31;
  const rawRadix = radixMatch ? Number(radixMatch[1]) : 16;
  const radix = rawRadix <= 25 ? rawRadix : rawRadix % 25;
  const delim = String.fromCharCode(radix + 97);
  const key = keyMatch[1];
  const iv = ivMatch[1];

  const urls = [];
  const seen = new Set();
  const entryRe = /mvarr\['[^']+'\]\s*=\s*\[\[\s*'[^']*'\s*,\s*'([^']+)'\s*,\s*'[^']*'\s*,\s*'([^']*play\.php[^']*)'/gi;
  let match;
  while ((match = entryRe.exec(html)) !== null) {
    const cipher = match[1];
    const prefix = match[2];
    const b64 = cipher
      .split(delim)
      .filter(Boolean)
      .map((chunk) => String.fromCharCode(parseInt(chunk, radix) ^ xor))
      .join('');
    const playerId = aes128CbcDecryptUtf8(b64, key, iv);
    if (!playerId) continue;
    const playUrl = resolveUrl(`${prefix}${playerId}`, origin);
    if (!playUrl || seen.has(playUrl)) continue;
    seen.add(playUrl);
    urls.push(playUrl);
  }
  return urls;
};

const extractVideoSourcesFromPlayHtml = (playHtml) => {
  const listMatch = playHtml.match(/const\s+videoSources\s*=\s*\[([\s\S]*?)\];/);
  const block = listMatch ? listMatch[1] : playHtml;
  const sources = [];
  const seen = new Set();
  const itemRe = /\{[^}]*src\s*:\s*['"]([^'"]+\.m3u8[^'"]*)['"][^}]*size\s*:\s*(\d+)/gi;
  let match;
  while ((match = itemRe.exec(block)) !== null) {
    const src = match[1].trim();
    const size = Number(match[2]) || 0;
    if (!src || seen.has(src)) continue;
    seen.add(src);
    sources.push({ src, size });
  }
  if (!sources.length) {
    const fallbackRe = /https?:\/\/[^\s'"]+\.m3u8[^\s'"]*/gi;
    while ((match = fallbackRe.exec(playHtml)) !== null) {
      const src = match[0].trim();
      if (!src || seen.has(src)) continue;
      seen.add(src);
      sources.push({ src, size: 0 });
    }
  }
  sources.sort((a, b) => b.size - a.size);
  return sources;
};

const resolveStreams = async (html, targetUrl, origin) => {
  const playPageUrls = extractPlayPageUrls(html, origin);
  for (const playUrl of playPageUrls) {
    const playHtml = await fetchHtml(playUrl, { headers: { Referer: targetUrl } });
    const sources = extractVideoSourcesFromPlayHtml(playHtml);
    if (sources.length) return sources;
  }

  // Agent: 解密未命中时兜底走 WebView 请求拦截嗅探 .m3u8
  const hit = await onRequest(targetUrl, ['.m3u8'], { timeoutMs: 25000, waitUntil: 'domcontentloaded' });
  const sniffed = hit?.url || '';
  return sniffed ? [{ src: sniffed, size: 0 }] : [];
};

const CATEGORY_PAGE_SIZE = 40;

const fetchAllCategories = async (origin) => {
  const { document } = await fetchDoc(buildUrl(origin, `/${LANG}/chinese_categorylist/list/index.html`), { cached: true });
  const categories = [];
  const seen = new Set();
  for (const a of document.querySelectorAll('.categorylist a[href]')) {
    const name = a.textContent?.replace(/\s+/g, ' ').trim() || '';
    const rel = toRelativePath(a.getAttribute('href'), origin);
    if (!name || !rel || seen.has(rel)) continue;
    seen.add(rel);
    categories.push({
      mode: 'radio',
      name,
      params: { path: rel },
    });
  }
  return categories;
};

const buildCategoryMoreItem = (total, loadedCount, sourceId) => (
  loadedCount < total
    ? {
      mode: 'more',
      name: `加载更多 (${loadedCount}/${total})`,
      action: { sourceId, entry: 'entryMetaMore', params: { offset: loadedCount } },
    }
    : null
);

export const entryMeta = async ({ sourceId, origin }) => {
  const result = [];
  const pushGroup = (label, items) => {
    if (!items.length) return;
    if (label) result.push({ mode: 'line', name: label });
    result.push(...items);
  };

  pushGroup('', SECTIONS.map((s) => ({
    mode: 'radio',
    name: s.name,
    params: s.key === DEFAULT_SECTION ? {} : { section: s.key },
  })));
  pushGroup('排序', SORTS.map((s) => ({
    mode: 'radio',
    name: s.name,
    params: s.key === 'list' ? {} : { sort: s.key },
  })));

  // 动态抓取中文字幕分类清单（397 类），首屏展示前 40 项，其余由 entryMetaMore 按需展开
  try {
    const categories = await fetchAllCategories(origin);
    const slice = categories.slice(0, CATEGORY_PAGE_SIZE);
    const more = buildCategoryMoreItem(categories.length, slice.length, sourceId);
    pushGroup('分类', more ? [...slice, more] : slice);
  } catch (err) {
    console.warn('18AV 分类拉取失败:', String(err));
  }

  return result;
};

// Agent: 独立分类分页展开入口，按需续延全部中文字幕分类
export const entryMetaMore = async ({ sourceId, origin, params = {} }) => {
  const offset = Math.max(0, Number(params.offset) || CATEGORY_PAGE_SIZE);
  const categories = await fetchAllCategories(origin);
  const slice = categories.slice(offset, offset + CATEGORY_PAGE_SIZE);
  const nextOffset = offset + slice.length;
  const more = buildCategoryMoreItem(categories.length, nextOffset, sourceId);
  return more ? [...slice, more] : slice;
};

export const entryList = async ({ sourceId, origin, params = {} }) => {
  const page = Math.max(1, Number(params.page) || 1);
  const url = buildListUrl(origin, params, page);
  const { document } = await fetchDoc(url);
  return extractCards(document, origin, sourceId);
};

export const entryPost = async ({ sourceId, origin, params = {} }) => {
  const rawTarget = params.url || params.link || '';
  const targetUrl = resolveUrl(rewriteHost(rawTarget, origin), origin);
  if (!targetUrl) throw new Error('缺少有效的影片详情链接');

  const content = parseContentPath(targetUrl, origin);
  if (!content) throw new Error(`不支持的详情页地址: ${targetUrl}`);

  const { html, document } = await fetchDoc(targetUrl);
  const streams = await resolveStreams(html, targetUrl, origin);
  if (!streams.length) throw new Error(`未解析到播放直链: ${targetUrl}`);

  const title = (
    document.querySelector('.archive-title h1')?.textContent
    || document.querySelector('h1')?.textContent
    || document.querySelector('meta[property="og:title"]')?.getAttribute('content')
    || content.itemId
  ).replace(/\s+/g, ' ').trim();

  const cover = resolveUrl(
    document.querySelector('#player-wrap img')?.getAttribute('src')
    || document.querySelector('meta[property="og:image"]')?.getAttribute('content')
    || params.cover,
    origin,
  );

  let code = '';
  let duration = '';
  let releaseDate = '';
  const tags = [];
  const seenTags = new Set();
  const pushTag = (name, relPath) => {
    const clean = String(name || '').replace(/\s+/g, ' ').trim();
    if (!clean || !relPath) return;
    const key = `${relPath}`;
    if (seenTags.has(key)) return;
    seenTags.add(key);
    tags.push({ name: clean, params: { path: relPath } });
  };

  for (const ul of document.querySelectorAll('.posts-inner-details-text ul')) {
    const items = [...ul.querySelectorAll('li')];
    for (let i = 0; i < items.length; i += 1) {
      const li = items[i];
      if (!li.classList.contains('posts-headline')) continue;
      const label = li.textContent?.replace(/[:：\s]+/g, '').trim() || '';
      const valEl = items[i + 1];
      if (!valEl) continue;
      const links = [...valEl.querySelectorAll('a[href]')];
      if (links.length) {
        for (const a of links) {
          pushTag(a.textContent, toRelativePath(a.getAttribute('href'), origin));
        }
        continue;
      }
      const value = valEl.textContent?.replace(/\s+/g, ' ').trim() || '';
      if (!value) continue;
      if (label.includes('番號') || label.includes('番号')) code = value;
      else if (label.includes('時長') || label.includes('时长')) duration = value;
      else if (label.includes('發佈') || label.includes('发布')) releaseDate = value;
    }
  }

  let author;
  for (const a of document.querySelectorAll('.actor-right-details-images .actor-right-images-part p a[href], .actor-right-details-images a[href]')) {
    const name = a.textContent?.replace(/\s+/g, ' ').trim() || '';
    const rel = toRelativePath(a.getAttribute('href'), origin);
    if (!name || !rel) continue;
    if (!author) author = { name, params: { path: rel } };
    pushTag(name, rel);
  }

  const description = [code, duration, releaseDate].filter(Boolean).join(' · ');
  const headers = {
    Referer: `${origin}/`,
    Origin: origin,
  };

  const playItems = streams.map((stream) => ({
    type: 'video',
    title: stream.size && streams.length > 1 ? `${code || title} · ${stream.size}P` : (code || title),
    cover: cover || undefined,
    data: [stream.src],
    headers,
  }));

  return {
    id: hash(`${sourceId}:${content.itemId}`),
    mode: 'video',
    url: content.url,
    title,
    cover,
    author,
    description: description || undefined,
    tags,
    items: playItems,
  };
};
