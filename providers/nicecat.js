// Agent: NiceCat 纯 JSON API 规则源：懒加载 crypto-js ESM，动态拉取并解码原站 getSecurityCode 生成一次性 RC4 请求签名（N-SECURITY-CERTIFICATIONS）与 SHA-256 日期校验（dateKey），遇 403 自动刷新签名器并重试
export default {
  id: 'nicecat.cc',
  baseHost: 'web.nicecat.cc',
  name: 'NiceCat',
  hosts: ['web.nicecat.cc'],
  mode: 'comic',
  postPatterns: ['^/comic/info/id\\.[^/]+', '^/comic/book/reader/id\\.[^/]+'],
  tags: ['本子'],
  nsfw: true,
};

const API_BASE = 'https://geip.lol';
const RESPONSE_SUCCESS = 4000200;
const SECURITY_CODE_PATH = '/api/SecurityCertifications/getSecurityCode';
const UID_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const CRYPTO_ESM = 'https://cdn.jsdelivr.net/npm/crypto-js@4.2.0/+esm';

let cryptoLibPromise = null;
let securitySignerPromise = null;

const loadCryptoLib = () => {
  if (!cryptoLibPromise) {
    cryptoLibPromise = import(CRYPTO_ESM)
      .then((mod) => {
        const lib = mod?.default || mod;
        if (!lib?.RC4 || !lib?.SHA256 || !lib?.enc?.Utf8 || !lib?.enc?.Base64) {
          throw new Error('crypto-js 关键模块缺失');
        }
        return lib;
      })
      .catch((err) => {
        cryptoLibPromise = null;
        throw err;
      });
  }
  return cryptoLibPromise;
};

const CATEGORIES = [
  { id: '1', zh: '同人志', en: 'Doujinshi' },
  { id: '2', zh: '漫画', en: 'Manga' },
  { id: '7', zh: '西方', en: 'Western' },
  { id: '9', zh: '杂项', en: 'Misc' },
  { id: '5', zh: '非H', en: 'Non-H' },
];

const TAG_GROUP_ORDER = [
  'parody',
  'character',
  'artist',
  'group',
  'language',
  'female',
  'male',
  'mixed',
  'other',
];

const isZhLang = (lang) => !lang || String(lang).toLowerCase().startsWith('zh');

// 分页会话缓存：保存 listData / UserData 的 date_time 与 searchTag 的 searchId 游标
const listTimeCache = new Map();
const searchTagCursorCache = new Map();

// Agent: 纯静态解析 javascript-obfuscator 字符串数组旋转（零 eval/new Function），提取 32 位 AUTH_TOKEN 与 RC4_KEY
const evalSafeOffsetExpr = (expr) => {
  const clean = String(expr || '').trim();
  if (!/^[0-9a-fA-Fx+\-*\s()]+$/.test(clean)) return null;
  const tokens = clean.match(/0x[0-9a-fA-F]+|\d+|[+\-*()]/g) || [];
  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];
  const parseNum = () => {
    const t = next();
    if (t === '-') return -parseNum();
    if (t === '+') return parseNum();
    if (t === '(') {
      const v = parseAdd();
      if (next() !== ')') return NaN;
      return v;
    }
    return t !== undefined ? Number(t) : NaN;
  };
  const parseMul = () => {
    let left = parseNum();
    while (peek() === '*') {
      next();
      left *= parseNum();
    }
    return left;
  };
  const parseAdd = () => {
    let left = parseMul();
    while (peek() === '+' || peek() === '-') {
      const op = next();
      const right = parseMul();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };
  const value = parseAdd();
  return Number.isFinite(value) ? value : null;
};

const extractKeysFromSecurityCode = (code) => {
  const arrMatch = code.match(/const\s+\w+\s*=\s*\[([^\]]+)\]/);
  if (!arrMatch) throw new Error('NiceCat 安全脚本缺少字符串数组');
  const rawItems = [...arrMatch[1].matchAll(/'((?:\\.|[^'\\])*)'/g)].map((m) => m[1]);
  if (rawItems.length < 8) throw new Error('NiceCat 安全脚本字符串数组异常');

  const offsetMatch = code.match(/=\s*\w+\s*-\s*\(([^;)]+)\)/);
  const baseOffset = offsetMatch ? evalSafeOffsetExpr(offsetMatch[1]) : null;
  if (baseOffset === null) throw new Error('NiceCat 安全脚本缺少索引偏移');

  const pairMatch = code.match(/\{'[A-Za-z0-9_]+':([^,}]+),'[A-Za-z0-9_]+':([^}]+)\}/);
  if (!pairMatch) throw new Error('NiceCat 安全脚本缺少密钥拼接表达式');

  const resolveConcat = (expr, rotated) => {
    const parts = expr.split('+').map((s) => s.trim());
    let out = '';
    for (const part of parts) {
      const callMatch = part.match(/\(\s*(0x[0-9a-fA-F]+|\d+)\s*\)/);
      if (callMatch) {
        const idx = Number(callMatch[1]) - baseOffset;
        if (idx < 0 || idx >= rotated.length) return '';
        out += rotated[idx];
      } else {
        const litMatch = part.match(/^'((?:\\.|[^'\\])*)'$/);
        if (!litMatch) return '';
        out += litMatch[1];
      }
    }
    return out;
  };

  const n = rawItems.length;
  for (let shift = 0; shift < n; shift++) {
    const rotated = rawItems.slice(shift).concat(rawItems.slice(0, shift));
    const authToken = resolveConcat(pairMatch[1], rotated);
    const rc4Key = resolveConcat(pairMatch[2], rotated);
    if (/^[0-9a-f]{32}$/i.test(authToken) && /^[A-Za-z0-9]{32}$/.test(rc4Key)) {
      return { authToken, rc4Key };
    }
  }
  throw new Error('NiceCat 安全脚本密钥提取失败');
};

// Agent: 动态拉取原站安全脚本：字节减 98 -> UTF-8 -> Base64 解码 -> 静态提取密钥
const loadSecurityKeys = (CryptoJS, { force = false } = {}) => {
  if (force) securitySignerPromise = null;
  if (!securitySignerPromise) {
    securitySignerPromise = (async () => {
      const res = await fetch(`${API_BASE}${SECURITY_CODE_PATH}`, {
        headers: {
          Origin: 'https://web.nicecat.cc',
          Referer: 'https://web.nicecat.cc/',
        },
      });
      if (!res.ok) throw new Error(`NiceCat 获取安全密钥失败 (${res.status})`);
      const buf = await res.arrayBuffer();
      const shifted = new Int8Array(buf).map((b) => b - 98);
      const b64 = new TextDecoder().decode(shifted).trim();
      const code = CryptoJS.enc.Utf8.stringify(CryptoJS.enc.Base64.parse(b64));
      if (!code) throw new Error('NiceCat 安全脚本解码为空');
      return extractKeysFromSecurityCode(code);
    })().catch((err) => {
      securitySignerPromise = null;
      throw err;
    });
  }
  return securitySignerPromise;
};

// Agent: 服务端校验一次性签名，每次请求必须重新生成随机 48 位 uid
const buildSecurityHeader = (keys, CryptoJS) => {
  let uid = '';
  for (let i = 0; i < 48; i++) {
    uid += UID_ALPHABET[Math.floor(Math.random() * UID_ALPHABET.length)];
  }
  const payload = JSON.stringify({ uid, authentication: keys.authToken });
  return CryptoJS.RC4.encrypt(
    CryptoJS.enc.Utf8.parse(payload),
    CryptoJS.enc.Utf8.parse(keys.rc4Key),
  ).toString();
};

const encodeForm = (fields = {}) => {
  const parts = [];
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined || v === null || v === '') continue;
    parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  }
  return parts.join('&');
};

const postApi = async (path, fields = {}, { cached = false } = {}) => {
  const CryptoJS = await loadCryptoLib();
  const url = `${API_BASE}${path}`;
  const body = encodeForm(fields);

  for (let attempt = 0; attempt < 2; attempt++) {
    const keys = await loadSecurityKeys(CryptoJS, { force: attempt > 0 });
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Origin: 'https://web.nicecat.cc',
        Referer: 'https://web.nicecat.cc/',
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'N-Application-Type': 'web',
        'Api-Version': '2',
        'N-SECURITY-CERTIFICATIONS': buildSecurityHeader(keys, CryptoJS),
      },
      body,
      ...(cached ? { cached: true } : {}),
    });
    if (res.status === 403 && attempt === 0) continue;
    if (!res.ok) throw new Error(`NiceCat 请求失败 (${res.status}): ${path}`);
    const json = await res.json();
    if (json?.code !== RESPONSE_SUCCESS) {
      throw new Error(`NiceCat 接口异常 (${json?.code ?? 'unknown'}): ${json?.msg || path}`);
    }
    return json.data;
  }
  throw new Error(`NiceCat 请求失败 (403): ${path}`);
};

// Agent: 归一化 CDN URL 中偶发的多余斜杠（如 https://file.ik34.lol//comic-posters/...）
const normalizeAssetUrl = (raw) => {
  const clean = String(raw || '').trim();
  if (!clean) return undefined;
  return clean.replace(/^(https?:\/\/[^/]+)\/{2,}/, '$1/');
};

const extractUid = (params = {}) => {
  const directUid = String(params.uid || '').trim();
  if (directUid) return directUid;
  const rawUrl = String(params.url || params.link || '').trim();
  const matched = rawUrl.match(/\/comic\/(?:info|book\/reader)\/id\.([^/?#]+)/);
  if (matched) return decodeURIComponent(matched[1]);
  // 宿主点击卡片时会传入 hash 后的 32 位 hex params.id，不能当作原站 uid
  const fallbackId = String(params.id || '').trim();
  return fallbackId && !/^[0-9a-f]{32}$/i.test(fallbackId) ? fallbackId : '';
};

const formatDate = (value) => {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return '';
  const d = new Date(num);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};

const buildDateKey = (CryptoJS) => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return CryptoJS.enc.Base64.stringify(CryptoJS.SHA256(String(d.getTime())));
};

const resolveDateTime = (key, page) => {
  if (page <= 1 || !listTimeCache.has(key)) {
    const now = String(Date.now());
    listTimeCache.set(key, now);
    return now;
  }
  return listTimeCache.get(key);
};

const mapComicCard = (item, { origin, sourceId }) => {
  const uid = String(item?.uid || '').trim();
  if (!uid) return null;
  const title = String(item.name || item.jp_name || item.en_name || uid).trim();
  const tags = [];
  const rating = Number(item.rating);
  if (Number.isFinite(rating) && rating > 0) tags.push(`★ ${rating.toFixed(1)}`);
  const cat = CATEGORIES.find((c) => c.id === String(item.categories ?? ''));
  if (cat) tags.push(cat.zh);
  const uploaderName = String(item.uploader?.userName || item.uploader?.name || '').trim();
  if (uploaderName) tags.push(uploaderName);
  const postUrl = `${origin}/comic/info/id.${uid}`;
  return {
    id: hash(`${sourceId}:${uid}`),
    mode: 'comic',
    url: postUrl,
    title,
    cover: normalizeAssetUrl(item.image),
    tags: tags.length > 0 ? tags : undefined,
    action: { sourceId, entry: 'entryPost', params: { uid, url: postUrl } },
  };
};

const extractRandomFeedItems = (data) => {
  const seen = new Set();
  const rec = Array.isArray(data?.recommend_data) ? data.recommend_data : [data?.recommend_data];
  const groups = Array.isArray(data?.comic_data) ? data.comic_data : [];
  const flatGroups = groups.flatMap((g) =>
    Array.isArray(g) ? g : Array.isArray(g?.data) ? g.data : [g],
  );
  return [...rec, ...flatGroups].filter((item) => {
    const uid = String(item?.uid || '').trim();
    if (!uid || seen.has(uid)) return false;
    seen.add(uid);
    return true;
  });
};

export const entryMeta = async ({ lang }) => {
  const zh = isZhLang(lang);
  const feedData = await postApi('/api/HomeFeed/randomFeed', {}, { cached: true }).catch(() => null);
  const hotTags = Array.isArray(feedData?.tag_data)
    ? feedData.tag_data.filter((t) => t?.uid && t?.name)
    : [];

  const items = [
    { mode: 'line', name: zh ? '浏览分类' : 'Category' },
    { mode: 'radio', name: zh ? '随机推荐' : 'Recommend', params: { feed: 'recommend' } },
    ...CATEGORIES.map((c) => ({
      mode: 'radio',
      name: zh ? c.zh : c.en,
      params: { categoryId: c.id },
    })),
  ];

  if (hotTags.length > 0) {
    items.push({ mode: 'line', name: zh ? '热门标签' : 'Popular Tags' });
    for (const tag of hotTags) {
      items.push({
        mode: 'radio',
        name: String(tag.name).trim(),
        params: { tagUid: String(tag.uid).trim() },
      });
    }
  }

  return items;
};

export const entryList = async ({ origin, sourceId, params = {} }) => {
  const page = Math.max(1, Number(params.page) || 1);
  const word = String(params.word ?? '').trim();
  const tagUid = String(params.tagUid ?? '').trim();
  const uploader = String(params.uploader ?? '').trim();
  const categoryId = String(params.categoryId ?? '').trim();
  const feed = String(params.feed ?? '').trim();

  // 1. 关键词搜索（站点忽略 page 参数且固定最多返回 40 条）
  if (word) {
    if (page > 1) return [];
    const data = await postApi('/api/ComicSearch/search', { content: word });
    return (data?.comicData?.data || [])
      .map((item) => mapComicCard(item, { origin, sourceId }))
      .filter(Boolean);
  }

  // 2. 标签搜索（首屏用 tagUid，后续页使用 searchId 游标翻页）
  if (tagUid) {
    let data;
    if (page === 1) {
      data = await postApi('/api/ComicSearch/searchTag', {
        tagUid: JSON.stringify([tagUid]),
      });
      if (data?.searchId) searchTagCursorCache.set(tagUid, String(data.searchId));
    } else {
      const searchId = searchTagCursorCache.get(tagUid);
      if (!searchId) return [];
      data = await postApi('/api/ComicSearch/searchTag', { searchId });
    }
    const list = data?.comic?.data || [];
    if (list.length < 60) searchTagCursorCache.delete(tagUid);
    return list.map((item) => mapComicCard(item, { origin, sourceId })).filter(Boolean);
  }

  // 3. 上传者作品列表
  if (uploader) {
    const dateTime = resolveDateTime(`user:${uploader}`, page);
    const data = await postApi('/api/UserData/ComicData', {
      userUid: uploader,
      date_time: dateTime,
      page: String(page),
    });
    const list = Array.isArray(data) ? data : data?.data || [];
    return list.map((item) => mapComicCard(item, { origin, sourceId })).filter(Boolean);
  }

  // 4. 指定分类列表
  if (categoryId) {
    const dateTime = resolveDateTime(`cat:${categoryId}`, page);
    const data = await postApi('/api/ComicListData/listData', {
      categoryId,
      date_time: dateTime,
      page: String(page),
    });
    const list = Array.isArray(data) ? data : [];
    return list.map((item) => mapComicCard(item, { origin, sourceId })).filter(Boolean);
  }

  // 5. 默认 / 随机推荐（首屏展示精选推荐，避免翻页重复）
  if (feed === 'recommend' || !categoryId) {
    if (page > 1) return [];
    const data = await postApi('/api/HomeFeed/randomFeed', {});
    return extractRandomFeedItems(data)
      .map((item) => mapComicCard(item, { origin, sourceId }))
      .filter(Boolean);
  }

  return [];
};

export const entryPost = async ({ origin, sourceId, lang, params = {} }) => {
  const uid = extractUid(params);
  if (!uid) throw new Error('缺少 NiceCat 漫画 ID');

  const data = await postApi('/api/ComicInfo/info', { uid });
  const comic = data?.comicData;
  if (!comic?.uid) throw new Error(`未找到漫画详情: ${uid}`);

  const resolvedUid = String(comic.uid).trim();
  const title = String(comic.name_one || comic.name_two || resolvedUid).trim();
  const tagData = comic.tagData || {};

  const artistTag = tagData.artist?.[0] || tagData.group?.[0];
  const uploader = comic.uploader?.uid && comic.uploader?.name ? comic.uploader : null;
  const author = artistTag?.uid && artistTag?.name
    ? { name: String(artistTag.name).trim(), params: { tagUid: String(artistTag.uid).trim() } }
    : uploader
      ? { name: String(uploader.name).trim(), params: { uploader: String(uploader.uid).trim() } }
      : undefined;

  const tags = [];
  const seenTag = new Set();
  const cat = CATEGORIES.find((c) => c.id === String(comic.categories ?? ''));
  if (cat) {
    tags.push({ name: cat.zh, params: { categoryId: cat.id } });
    seenTag.add(`cat:${cat.id}`);
  }
  for (const groupKey of TAG_GROUP_ORDER) {
    const groupList = tagData[groupKey];
    if (!Array.isArray(groupList)) continue;
    for (const tag of groupList) {
      const tUid = String(tag?.uid || '').trim();
      const tName = String(tag?.name || '').trim();
      if (!tUid || !tName || seenTag.has(tUid)) continue;
      seenTag.add(tUid);
      tags.push({ name: tName, params: { tagUid: tUid } });
    }
  }

  const metaParts = [];
  const rating = Number(comic.rating);
  if (Number.isFinite(rating) && rating > 0) metaParts.push(`★ ${rating.toFixed(1)}`);
  const dateText = formatDate(comic.update_time);
  if (dateText) metaParts.push(dateText);
  if (uploader && author?.params?.uploader !== String(uploader.uid).trim()) {
    metaParts.push(`UP: ${uploader.name}`);
  }

  const altTitle = comic.name_two && comic.name_two !== title ? String(comic.name_two).trim() : '';
  const description = [metaParts.join(' · '), altTitle].filter(Boolean).join('\n') || undefined;

  return {
    id: hash(`${sourceId}:${resolvedUid}`),
    mode: 'comic',
    url: `${origin}/comic/info/id.${resolvedUid}`,
    title,
    cover: normalizeAssetUrl(comic.image),
    author,
    description,
    tags: tags.length > 0 ? tags : undefined,
    items: [
      {
        type: 'comic',
        title: isZhLang(lang) ? '全本阅读' : 'Read All',
        data: [],
        action: {
          sourceId,
          entry: 'entryPlay',
          params: { uid: resolvedUid },
        },
      },
    ],
  };
};

export const entryPlay = async ({ params = {} }) => {
  const uid = extractUid(params);
  if (!uid) throw new Error('缺少 NiceCat 漫画 ID');

  const CryptoJS = await loadCryptoLib();
  const data = await postApi('/api/ComicOrder/getComicOrder', {
    comicUid: uid,
    sort: '0',
    dateKey: buildDateKey(CryptoJS),
  });
  const images = (data?.imageData || [])
    .map((item) => normalizeAssetUrl(item?.imageUrl))
    .filter(Boolean);

  if (images.length === 0) throw new Error(`未获取到漫画图片: ${uid}`);
  return {
    type: 'comic',
    data: images,
  };
};
