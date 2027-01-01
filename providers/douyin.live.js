// Agent: 抖音直播规则源：免登录获取 ttwid/UIFID_TEMP 与纯 JS 内置 SM3 + a_bogus 签名（零外部依赖），支持分类浏览、推荐流、reflow/enter/roomStore 三级取流；网页搜索受平台登录风控限制时返回明确提示
export default {
  id: 'live.douyin.com',
  baseHost: 'live.douyin.com',
  name: '抖音直播',
  hosts: ['live.douyin.com', 'www.douyin.com'],
  mode: 'live',
  postPatterns: ['^/\\d+(?:[/?#]|$)', '^/follow/live/\\d+(?:[/?#]|$)'],
  tags: ['直播'],
};

const ORIGIN_LIVE = 'https://live.douyin.com';
const ORIGIN_WWW = 'https://www.douyin.com';
const ORIGIN_REFLOW = 'https://webcast.amemv.com';
const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0';
const COOKIE_TTL_MS = 4 * 60 * 60 * 1000;

let cookieCache = null;
let cookiePromise = null;
let browserFpCache = '';

// ---------------- 纯 JS 国密 SM3（零外部依赖） ----------------

const SM3_IV = [
  0x7380166f, 0x4914b2b9, 0x172442d7, 0xda8a0600,
  0xa96f30bc, 0x163138aa, 0xe38dee4d, 0xb0fb0e4e,
];
const rotl = (x, n) => ((x << n) | (x >>> (32 - n))) >>> 0;
const sm3P0 = (x) => (x ^ rotl(x, 9) ^ rotl(x, 17)) >>> 0;
const sm3P1 = (x) => (x ^ rotl(x, 15) ^ rotl(x, 23)) >>> 0;

const utf8Bytes = (str) => {
  const out = [];
  for (let i = 0; i < str.length; i++) {
    let c = str.charCodeAt(i);
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
      const c2 = str.charCodeAt(++i);
      c = 0x10000 + (((c & 0x3ff) << 10) | (c2 & 0x3ff));
      out.push(
        0xf0 | (c >> 18),
        0x80 | ((c >> 12) & 0x3f),
        0x80 | ((c >> 6) & 0x3f),
        0x80 | (c & 0x3f),
      );
    } else {
      out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
  }
  return out;
};

const sm3Bytes = (input) => {
  const msg = typeof input === 'string' ? utf8Bytes(input) : Array.from(input);
  const bitLen = msg.length * 8;
  msg.push(0x80);
  while (msg.length % 64 !== 56) msg.push(0);
  const hi = Math.floor(bitLen / 0x100000000) >>> 0;
  const lo = bitLen >>> 0;
  for (let s = 24; s >= 0; s -= 8) msg.push((hi >>> s) & 0xff);
  for (let s = 24; s >= 0; s -= 8) msg.push((lo >>> s) & 0xff);

  let [a0, b0, c0, d0, e0, f0, g0, h0] = SM3_IV;
  const w = new Array(68);
  const w1 = new Array(64);

  for (let off = 0; off < msg.length; off += 64) {
    for (let i = 0; i < 16; i++) {
      const idx = off + i * 4;
      w[i] = ((msg[idx] << 24) | (msg[idx + 1] << 16) | (msg[idx + 2] << 8) | msg[idx + 3]) >>> 0;
    }
    for (let j = 16; j < 68; j++) {
      w[j] = (sm3P1(w[j - 16] ^ w[j - 9] ^ rotl(w[j - 3], 15)) ^ rotl(w[j - 13], 7) ^ w[j - 6]) >>> 0;
    }
    for (let j = 0; j < 64; j++) w1[j] = (w[j] ^ w[j + 4]) >>> 0;

    let [A, B, C, D, E, F, G, H] = [a0, b0, c0, d0, e0, f0, g0, h0];
    for (let j = 0; j < 64; j++) {
      const T = j < 16 ? 0x79cc4519 : 0x7a879d8a;
      const SS1 = rotl((rotl(A, 12) + E + rotl(T, j % 32)) >>> 0, 7);
      const SS2 = (SS1 ^ rotl(A, 12)) >>> 0;
      const FF = j < 16 ? (A ^ B ^ C) >>> 0 : ((A & B) | (A & C) | (B & C)) >>> 0;
      const GG = j < 16 ? (E ^ F ^ G) >>> 0 : ((E & F) | (~E & G)) >>> 0;
      const TT1 = (FF + D + SS2 + w1[j]) >>> 0;
      const TT2 = (GG + H + SS1 + w[j]) >>> 0;
      D = C;
      C = rotl(B, 9);
      B = A;
      A = TT1;
      H = G;
      G = rotl(F, 19);
      F = E;
      E = sm3P0(TT2);
    }
    a0 = (a0 ^ A) >>> 0; b0 = (b0 ^ B) >>> 0; c0 = (c0 ^ C) >>> 0; d0 = (d0 ^ D) >>> 0;
    e0 = (e0 ^ E) >>> 0; f0 = (f0 ^ F) >>> 0; g0 = (g0 ^ G) >>> 0; h0 = (h0 ^ H) >>> 0;
  }

  const out = [];
  for (const v of [a0, b0, c0, d0, e0, f0, g0, h0]) {
    out.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
  }
  return out;
};

// ---------------- a_bogus 签名（对齐 pure_live abogus.dart） ----------------

const AB_SALT = 'cus';
const AB_ALPHABET = [
  'Dkdpgh2ZmsQB80/MfvV36XI1R45-WUAlEixNLwoqYTOPuzKFjJnry79HbGcaStCe',
  'ckdp1h4ZKsUB80/Mfvw36XIgR25+WQAlEi7NLboqYTOPuzmFjJnryx9HVGDaStCe',
];
const AB_BIG_ARRAY = [
  121, 243, 55, 234, 103, 36, 47, 228, 30, 231, 106, 6, 115, 95, 78, 101,
  250, 207, 198, 50, 139, 227, 220, 105, 97, 143, 34, 28, 194, 215, 18, 100,
  159, 160, 43, 8, 169, 217, 180, 120, 247, 45, 90, 11, 27, 197, 46, 3,
  84, 72, 5, 68, 62, 56, 221, 75, 144, 79, 73, 161, 178, 81, 64, 187,
  134, 117, 186, 118, 16, 241, 130, 71, 89, 147, 122, 129, 65, 40, 88, 150,
  110, 219, 199, 255, 181, 254, 48, 4, 195, 248, 208, 32, 116, 167, 69, 201,
  17, 124, 125, 104, 96, 83, 80, 127, 236, 108, 154, 126, 204, 15, 20, 135,
  112, 158, 13, 1, 188, 164, 210, 237, 222, 98, 212, 77, 253, 42, 170, 202,
  26, 22, 29, 182, 251, 10, 173, 152, 58, 138, 54, 141, 185, 33, 157, 31,
  252, 132, 233, 235, 102, 196, 191, 223, 240, 148, 39, 123, 92, 82, 128, 109,
  57, 24, 38, 113, 209, 245, 2, 119, 153, 229, 189, 214, 230, 174, 232, 63,
  52, 205, 86, 140, 66, 175, 111, 171, 246, 133, 238, 193, 99, 60, 74, 91,
  225, 51, 76, 37, 145, 211, 166, 151, 213, 206, 0, 200, 244, 176, 218, 44,
  184, 172, 49, 216, 93, 168, 53, 21, 183, 41, 67, 85, 224, 155, 226, 242,
  87, 177, 146, 70, 190, 12, 162, 19, 137, 114, 25, 165, 163, 192, 23, 59,
  9, 94, 179, 107, 35, 7, 142, 131, 239, 203, 149, 136, 61, 249, 14, 156,
];
const AB_SORT_1 = [
  18, 20, 52, 26, 30, 34, 58, 38, 40, 53, 42, 21, 27, 54, 55, 31, 35, 57, 39,
  41, 43, 22, 28, 32, 60, 36, 23, 29, 33, 37, 44, 45, 59, 46, 47, 48, 49, 50,
  24, 25, 65, 66, 70, 71,
];
const AB_SORT_2 = [
  18, 20, 26, 30, 34, 38, 40, 42, 21, 27, 31, 35, 39, 41, 43, 22, 28, 32, 36,
  23, 29, 33, 37, 44, 45, 46, 47, 48, 49, 50, 24, 25, 52, 53, 54, 55, 57, 58,
  59, 60, 65, 66, 70, 71,
];

const randInt = (min, max) => min + Math.floor(Math.random() * (max - min + 1));

const getBrowserFp = () => {
  if (browserFpCache) return browserFpCache;
  const innerW = randInt(1024, 1920);
  const innerH = randInt(768, 1080);
  const outerW = innerW + randInt(24, 32);
  const outerH = innerH + randInt(75, 90);
  const screenY = Math.random() < 0.5 ? 0 : 30;
  browserFpCache = `${innerW}|${innerH}|${outerW}|${outerH}|0|${screenY}|0|0|${randInt(1024, 1920)}|${randInt(768, 1080)}|${randInt(1280, 1920)}|${randInt(800, 1080)}|${innerW}|${innerH}|24|24|Win32`;
  return browserFpCache;
};

const abCustomB64 = (bytesStr, alphabetIdx) => {
  const alpha = AB_ALPHABET[alphabetIdx];
  let out = '';
  for (let i = 0; i < bytesStr.length; i += 3) {
    const c0 = bytesStr.charCodeAt(i);
    const has1 = i + 1 < bytesStr.length;
    const has2 = i + 2 < bytesStr.length;
    const c1 = has1 ? bytesStr.charCodeAt(i + 1) : 0;
    const c2 = has2 ? bytesStr.charCodeAt(i + 2) : 0;
    const n = (c0 << 16) | (c1 << 8) | c2;
    out += alpha[(n & 0xfc0000) >> 18];
    out += alpha[(n & 0x03f000) >> 12];
    if (has1) out += alpha[(n & 0x0fc0) >> 6];
    if (has2) out += alpha[n & 0x3f];
  }
  const pad = (4 - (out.length % 4)) % 4;
  return out + '='.repeat(pad);
};

const rc4Bytes = (key, str) => {
  const s = Array.from({ length: 256 }, (_, i) => i);
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) % 256;
    [s[i], s[j]] = [s[j], s[i]];
  }
  let i = 0;
  j = 0;
  let out = '';
  for (let k = 0; k < str.length; k++) {
    i = (i + 1) % 256;
    j = (j + s[i]) % 256;
    [s[i], s[j]] = [s[j], s[i]];
    out += String.fromCharCode(str.charCodeAt(k) ^ s[(s[i] + s[j]) % 256]);
  }
  return out;
};

const transformBytes = (bytes) => {
  const arr = AB_BIG_ARRAY.slice();
  let indexB = arr[1];
  let initial = 0;
  let valE = 0;
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    let sum;
    if (i === 0) {
      initial = arr[indexB];
      sum = indexB + initial;
      arr[1] = initial;
      arr[indexB] = indexB;
    } else {
      sum = initial + valE;
    }
    sum %= arr.length;
    out += String.fromCharCode(bytes[i] ^ arr[sum]);
    const slot = (i + 2) % arr.length;
    valE = arr[slot];
    sum = (indexB + valE) % arr.length;
    initial = arr[sum];
    arr[sum] = arr[slot];
    arr[slot] = initial;
    indexB = sum;
  }
  return out;
};

const genRandomBytes = (count = 3) => {
  let out = '';
  for (let i = 0; i < count; i++) {
    const rd = Math.floor(Math.random() * 10000);
    out += String.fromCharCode(((rd & 255) & 170) | 1);
    out += String.fromCharCode(((rd & 255) & 85) | 2);
    out += String.fromCharCode((((rd >>> 8) & 170) | 5));
    out += String.fromCharCode((((rd >>> 8) & 85) | 40));
  }
  return out;
};

const signABogus = (queryStr, body = '') => {
  const fp = getBrowserFp();
  const aid = 6383;
  const pageId = 0;
  const options = [0, 1, 14];
  const t0 = Date.now();
  const arr1 = sm3Bytes(sm3Bytes(queryStr + AB_SALT));
  const arr2 = sm3Bytes(sm3Bytes(body + AB_SALT));
  const uaEnc = abCustomB64(rc4Bytes([0, 1, 14], DEFAULT_UA), 1);
  const arr3 = sm3Bytes(uaEnc);
  const t1 = Date.now();

  const d = {};
  d[8] = 3;
  d[18] = 44;
  d[20] = (t0 >>> 24) & 255;
  d[21] = (t0 >>> 16) & 255;
  d[22] = (t0 >>> 8) & 255;
  d[23] = t0 & 255;
  d[24] = Math.floor(t0 / 4294967296) & 255;
  d[25] = Math.floor(t0 / 1099511627776) & 255;
  d[26] = (options[0] >>> 24) & 255;
  d[27] = (options[0] >>> 16) & 255;
  d[28] = (options[0] >>> 8) & 255;
  d[29] = options[0] & 255;
  d[30] = Math.floor(options[1] / 256) & 255;
  d[31] = options[1] % 256;
  d[32] = (options[1] >>> 24) & 255;
  d[33] = (options[1] >>> 16) & 255;
  d[34] = (options[2] >>> 24) & 255;
  d[35] = (options[2] >>> 16) & 255;
  d[36] = (options[2] >>> 8) & 255;
  d[37] = options[2] & 255;
  d[38] = arr1[21];
  d[39] = arr1[22];
  d[40] = arr2[21];
  d[41] = arr2[22];
  d[42] = arr3[23];
  d[43] = arr3[24];
  d[44] = (t1 >>> 24) & 255;
  d[45] = (t1 >>> 16) & 255;
  d[46] = (t1 >>> 8) & 255;
  d[47] = t1 & 255;
  d[48] = d[8];
  d[49] = Math.floor(t1 / 4294967296) & 255;
  d[50] = Math.floor(t1 / 1099511627776) & 255;
  d[51] = (pageId >>> 24) & 255;
  d[52] = (pageId >>> 16) & 255;
  d[53] = (pageId >>> 8) & 255;
  d[54] = pageId & 255;
  d[55] = pageId;
  d[56] = aid;
  d[57] = aid & 255;
  d[58] = (aid >>> 8) & 255;
  d[59] = (aid >>> 16) & 255;
  d[60] = (aid >>> 24) & 255;
  d[65] = fp.length;
  d[66] = 0;
  d[69] = 0;
  d[70] = 0;
  d[71] = 0;

  const sorted = AB_SORT_1.map((k) => d[k] ?? 0);
  let xor = 0;
  for (let i = 0; i < AB_SORT_2.length; i++) {
    const v = d[AB_SORT_2[i]] ?? 0;
    xor = i === 0 ? v : xor ^ v;
  }
  for (let i = 0; i < fp.length; i++) sorted.push(fp.charCodeAt(i));
  sorted.push(xor);

  const abogus = abCustomB64(genRandomBytes(3) + transformBytes(sorted), 0);
  return encodeURIComponent(abogus);
};

// ---------------- 匿名 Cookie 与通用工具 ----------------

const formatCount = (raw) => {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n >= 10000) return `${(n / 10000).toFixed(1).replace(/\.0$/, '')}万`;
  return String(Math.floor(n));
};

const normalizeUrl = (raw) => {
  const s = String(raw || '').trim();
  if (!s) return undefined;
  if (s.startsWith('//')) return `https:${s}`;
  return s;
};

const getCookie = async ({ force = false } = {}) => {
  if (!force && cookieCache && Date.now() - cookieCache.ts < COOKIE_TTL_MS) {
    return cookieCache.value;
  }
  if (!cookiePromise || force) {
    cookiePromise = (async () => {
      try {
        const res = await fetch(`${ORIGIN_LIVE}/?from_nav=1`, {
          headers: { 'User-Agent': DEFAULT_UA, Referer: ORIGIN_LIVE },
        });
        const setCookie = String(res.headers?.get?.('set-cookie') || res.headers?.['set-cookie'] || '');
        const ttwid = setCookie.match(/ttwid=([^;,\s]+)/)?.[1] || '';
        const uifid = setCookie.match(/UIFID_TEMP=([^;,\s]+)/)?.[1] || '';
        const parts = [];
        if (ttwid) parts.push(`ttwid=${ttwid}`);
        if (uifid) parts.push(`UIFID_TEMP=${uifid}`);
        return parts.join('; ');
      } catch {
        return '';
      }
    })().then((value) => {
      cookieCache = { value, ts: Date.now() };
      return value;
    }).finally(() => {
      cookiePromise = null;
    });
  }
  return cookiePromise;
};

const buildHeaders = async (referer = ORIGIN_LIVE) => {
  const cookie = await getCookie();
  return {
    'User-Agent': DEFAULT_UA,
    Referer: referer,
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    ...(cookie ? { Cookie: cookie } : {}),
  };
};

const encodeQuery = (params) => Object.keys(params)
  .filter((k) => params[k] !== undefined && params[k] !== null)
  .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(params[k]))}`)
  .join('&');

const fetchSignedJson = async (baseUrl, params, { referer = ORIGIN_LIVE } = {}) => {
  const qs = encodeQuery(params);
  const abogus = signABogus(qs);
  const headers = await buildHeaders(referer);
  const res = await fetch(`${baseUrl}?${qs}&a_bogus=${abogus}`, { headers });
  if (!res.ok) throw new Error(`抖音直播请求失败 (${res.status})`);
  const text = await res.text();
  if (!text.trim()) throw new Error('抖音直播返回空响应（风控拦截）');
  return JSON.parse(text);
};

// ---------------- 数据解析与播放流构建 ----------------

const extractRoomsFromFeed = (json) => {
  const root = json?.data;
  const rows = Array.isArray(root)
    ? root
    : Array.isArray(root?.data)
      ? root.data
      : [];
  const rooms = [];
  for (const row of rows) {
    const room = row?.data && typeof row.data === 'object' ? row.data : row;
    if (room && (room.id_str || room.web_rid || room.id)) rooms.push(room);
  }
  return rooms;
};

const mapRoomCard = (room, { origin, sourceId }) => {
  const rawWebRid = String(room?.web_rid || '').trim();
  const roomId = String(room?.id_str || room?.id || '').trim();
  const owner = room?.owner || {};
  const id = rawWebRid || roomId;
  if (!id) return null;

  const title = String(room?.title || owner.nickname || id).trim();
  const cover = normalizeUrl(
    room?.cover?.url_list?.[0] || room?.cover?.avg_color || owner?.avatar_thumb?.url_list?.[0],
  );
  const avatar = normalizeUrl(owner?.avatar_thumb?.url_list?.[0]);
  const author = String(owner?.nickname || '').trim();
  const online = formatCount(room?.user_count || room?.stats?.total_user || 0);
  const tags = [];
  const categoryName = String(room?.partition_road_map?.sub_partition?.partition?.title || '').trim();
  if (categoryName) tags.push({ name: categoryName });
  if (online) tags.push({ name: `在线 ${online}` });

  const postUrl = `${origin}/${id}`;
  return {
    id: hash(`${sourceId}:${id}`),
    mode: 'live',
    url: postUrl,
    title,
    cover,
    avatar,
    author: author || undefined,
    tags: tags.length > 0 ? tags : undefined,
    action: {
      sourceId,
      entry: 'entryPost',
      params: {
        roomId: roomId || undefined,
        webRid: rawWebRid || undefined,
        url: postUrl,
      },
    },
  };
};

const QUALITY_ORDER = {
  origin: 100,
  uhd: 90,
  hd: 80,
  sd: 70,
  ld: 60,
  md: 50,
  full_hd1: 85,
  hd1: 75,
  sd1: 65,
  sd2: 55,
};
const QUALITY_LABELS = {
  origin: '原画',
  uhd: '蓝光',
  hd: '超清',
  sd: '高清',
  ld: '标清',
  md: '流畅',
  full_hd1: '蓝光',
  hd1: '超清',
  sd1: '高清',
  sd2: '标清',
};

const extractPlayItemsFromRoom = (room, headers) => {
  const streamUrl = room?.stream_url || {};
  const byKey = new Map();

  const upsert = (key, label, url, isHls) => {
    const clean = String(url || '').trim();
    if (!/^https?:\/\//i.test(clean) || key === 'ao') return;
    if (!byKey.has(key)) {
      byKey.set(key, {
        key,
        label: label || QUALITY_LABELS[key.toLowerCase()] || key.toUpperCase(),
        rank: QUALITY_ORDER[key.toLowerCase()] ?? 40,
        hls: [],
        flv: [],
      });
    }
    const bucket = byKey.get(key);
    const list = isHls ? bucket.hls : bucket.flv;
    if (!list.includes(clean)) list.push(clean);
  };

  // 1. live_core_sdk_data.pull_data.stream_data（最全、含清晰度中文名）
  const rawStreamData = streamUrl?.live_core_sdk_data?.pull_data?.stream_data;
  if (typeof rawStreamData === 'string' && rawStreamData.trim()) {
    try {
      const parsed = JSON.parse(rawStreamData);
      const dataMap = parsed?.data || {};
      const opts = streamUrl?.live_core_sdk_data?.pull_data?.options?.qualities || [];
      const nameByKey = {};
      for (const q of opts) {
        if (q?.sdk_key && q?.name) nameByKey[q.sdk_key] = String(q.name);
      }
      for (const [k, v] of Object.entries(dataMap)) {
        const main = v?.main || {};
        if (main.hls) upsert(k, nameByKey[k], main.hls, true);
        if (main.flv) upsert(k, nameByKey[k], main.flv, false);
      }
    } catch { /* ignore malformed stream_data */ }
  }

  // 2. hls_pull_url_map / flv_pull_url 兜底补充
  for (const [k, u] of Object.entries(streamUrl?.hls_pull_url_map || {})) {
    upsert(k, undefined, u, true);
  }
  for (const [k, u] of Object.entries(streamUrl?.flv_pull_url || {})) {
    upsert(k, undefined, u, false);
  }

  const groups = [...byKey.values()].sort((a, b) => b.rank - a.rank);
  const items = [];
  const seenTitles = new Set();
  const pushItem = (title, urls) => {
    if (urls.length === 0 || seenTitles.has(title)) return;
    seenTitles.add(title);
    items.push({ title, data: urls, headers });
  };
  for (const g of groups) {
    pushItem(`${g.label} · HLS`, g.hls);
    pushItem(`${g.label} · FLV`, g.flv);
  }
  return items;
};

const extractBalanced = (text, startMarker, openCh = '{', closeCh = '}') => {
  const idx = text.indexOf(startMarker);
  if (idx < 0) return null;
  const open = text.indexOf(openCh, idx + startMarker.length);
  if (open < 0) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === openCh) depth++;
    else if (ch === closeCh) {
      depth--;
      if (depth === 0) return text.slice(open, i + 1);
    }
  }
  return null;
};

const extractRoomFromHtml = (html) => {
  const normalized = html.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  const raw = extractBalanced(normalized, '"roomInfo":', '{', '}');
  if (!raw) return null;
  try {
    const info = JSON.parse(raw);
    return info?.room || info || null;
  } catch {
    return null;
  }
};

const resolveRoomIdPair = (params = {}) => {
  let roomId = String(params.roomId || params.room_id || '').trim();
  let webRid = String(params.webRid || params.web_rid || '').trim();
  const rawUrl = String(params.url || params.link || '').trim();
  const m = rawUrl.match(/live\.douyin\.com\/(?:follow\/live\/)?(\d+)/i);
  if (m) {
    const id = m[1];
    if (id.length > 16 && !roomId) roomId = id;
    else if (!webRid) webRid = id;
  }
  return { roomId, webRid };
};

const fetchRoomDetail = async ({ roomId, webRid }) => {
  const headers = await buildHeaders(ORIGIN_LIVE);

  // 1. 有长 roomId 时优先走免签名的 reflow/info（最稳）
  if (roomId) {
    try {
      const res = await fetch(
        buildUrl(ORIGIN_REFLOW, '/webcast/room/reflow/info/', {
          type_id: '0',
          live_id: '1',
          room_id: roomId,
          sec_user_id: '',
          version_code: '99.99.99',
          app_id: '6383',
        }),
        { headers },
      );
      if (res.ok) {
        const json = await res.json();
        const room = json?.data?.room;
        if (room?.stream_url || room?.title) return room;
      }
    } catch { /* fallback below */ }
  }

  // 2. webRid 优先走 a_bogus 签名 enter 接口
  if (webRid) {
    try {
      const json = await fetchSignedJson(`${ORIGIN_LIVE}/webcast/room/web/enter/`, {
        aid: '6383',
        app_name: 'douyin_web',
        enter_from: 'web_live',
        live_id: '1',
        device_platform: 'web',
        language: 'zh-CN',
        web_rid: webRid,
        is_need_double_stream: 'false',
      });
      const room = json?.data?.data?.[0];
      if (room?.stream_url || room?.title) {
        if (!room.owner && json?.data?.user) room.owner = json.data.user;
        return room;
      }
    } catch { /* fallback HTML below */ }

    // 3. 兜底抓取直播间 HTML 解析 roomInfo
    const res = await fetch(`${ORIGIN_LIVE}/${webRid}`, { headers });
    if (res.ok) {
      const html = await res.text();
      const room = extractRoomFromHtml(html);
      if (room) return room;
    }
  }

  throw new Error('抖音直播间详情获取失败');
};

// ---------------- 导出契约 ----------------

export const entryMeta = async () => {
  const items = [
    { mode: 'line', name: '发现' },
    { mode: 'radio', name: '热门推荐', params: {} },
  ];
  try {
    const headers = await buildHeaders(ORIGIN_LIVE);
    const res = await fetch(`${ORIGIN_LIVE}/?from_nav=1`, { headers, cached: true });
    if (!res.ok) return items;
    const html = await res.text();
    const rawArr = extractBalanced(html.replace(/\\"/g, '"'), '"categoryData":', '[', ']');
    if (!rawArr) return items;
    const groups = JSON.parse(rawArr);
    for (const g of groups) {
      const pName = String(g?.partition?.title || '').trim();
      const pId = String(g?.partition?.id_str || '').trim();
      const pType = String(g?.partition?.type ?? 1);
      if (!pName || !pId) continue;
      items.push({ mode: 'line', name: pName });
      items.push({
        mode: 'radio',
        name: `全部${pName}`,
        params: { partition: pId, partition_type: pType },
      });
      for (const sub of (g?.sub_partition || []).slice(0, 12)) {
        const sName = String(sub?.partition?.title || '').trim();
        const sId = String(sub?.partition?.id_str || '').trim();
        const sType = String(sub?.partition?.type ?? 1);
        if (!sName || !sId) continue;
        items.push({
          mode: 'radio',
          name: sName,
          params: { partition: sId, partition_type: sType },
        });
      }
    }
  } catch (err) {
    console.warn(`抖音直播分类加载失败: ${err?.message || err}`);
  }
  return items;
};

export const entryList = async ({ origin, sourceId, params = {} }) => {
  const page = Math.max(1, Number(params.page) || 1);
  const word = String(params.word || '').trim();
  const partition = String(params.partition || '').trim();
  const partitionType = String(params.partition_type || '1');

  if (word) {
    const referer = `${ORIGIN_WWW}/search/${encodeURIComponent(word)}?source=switch_tab&type=live`;
    const headers = await buildHeaders(referer);
    const res = await fetch(
      buildUrl(ORIGIN_WWW, '/aweme/v1/web/live/search/', {
        device_platform: 'webapp',
        aid: '6383',
        channel: 'channel_pc_web',
        search_channel: 'aweme_live',
        keyword: word,
        offset: (page - 1) * 15,
        count: 15,
      }),
      { headers: { ...headers, Origin: ORIGIN_WWW } },
    );
    if (!res.ok) throw new Error(`抖音搜索失败 (${res.status})`);
    const json = await res.json();
    if (json?.status_code === 2483) {
      throw new Error('抖音网页搜索需要登录态，游客暂不支持搜索，请使用推荐或分区浏览');
    }
    const items = [];
    for (const row of json?.data || []) {
      const raw = row?.lives?.rawdata;
      if (typeof raw === 'string') {
        try {
          const card = mapRoomCard(JSON.parse(raw), { origin, sourceId });
          if (card) items.push(card);
        } catch { /* ignore */ }
      }
    }
    return items;
  }

  if (partition) {
    const json = await fetchSignedJson(`${ORIGIN_LIVE}/webcast/web/partition/detail/room/v2/`, {
      aid: '6383',
      app_name: 'douyin_web',
      live_id: '1',
      device_platform: 'web',
      language: 'zh-CN',
      count: '15',
      offset: String((page - 1) * 15),
      partition,
      partition_type: partitionType,
      req_from: '2',
    });
    const list = Array.isArray(json?.data?.data) ? json.data.data : [];
    return list
      .map((it) => mapRoomCard({ ...(it?.room || it), web_rid: it?.web_rid || it?.room?.web_rid }, { origin, sourceId }))
      .filter(Boolean);
  }

  const headers = await buildHeaders(ORIGIN_LIVE);
  const res = await fetch(
    buildUrl(ORIGIN_LIVE, '/webcast/feed/', {
      aid: '6383',
      app_name: 'douyin_web',
      need_map: '1',
      is_draw: '1',
      inner_from_drawer: '0',
      enter_source: 'web_homepage_hot_web_live_card',
      source_key: 'web_homepage_hot_web_live_card',
    }),
    { headers },
  );
  if (!res.ok) throw new Error(`抖音推荐流失败 (${res.status})`);
  const json = await res.json();
  return extractRoomsFromFeed(json)
    .map((room) => mapRoomCard(room, { origin, sourceId }))
    .filter(Boolean);
};

export const entryPost = async ({ origin, sourceId, params = {} }) => {
  const pair = resolveRoomIdPair(params);
  if (!pair.roomId && !pair.webRid) throw new Error('抖音直播间 ID 缺失');

  const room = await fetchRoomDetail(pair);
  const owner = room?.owner || {};
  const id = String(room?.web_rid || pair.webRid || room?.id_str || pair.roomId);
  const online = formatCount(room?.user_count || room?.stats?.total_user || 0);
  const statusLabel = Number(room?.status) === 2 ? '直播中' : '未开播';
  const tags = [statusLabel];
  if (online) tags.push(`在线 ${online}`);

  const playHeaders = { 'User-Agent': DEFAULT_UA, Referer: ORIGIN_LIVE };
  const items = extractPlayItemsFromRoom(room, playHeaders);

  return {
    id: hash(`${sourceId}:${id}`),
    mode: 'live',
    url: `${origin}/${id}`,
    title: String(room?.title || owner?.nickname || id).trim(),
    cover: normalizeUrl(room?.cover?.url_list?.[0] || owner?.avatar_thumb?.url_list?.[0]),
    avatar: normalizeUrl(owner?.avatar_thumb?.url_list?.[0]),
    author: owner?.nickname ? String(owner.nickname) : undefined,
    tags,
    items,
  };
};

export const entryPlay = async ({ params = {} }) => {
  const pair = resolveRoomIdPair(params);
  if (!pair.roomId && !pair.webRid) throw new Error('抖音直播间 ID 缺失');
  const room = await fetchRoomDetail(pair);
  const playHeaders = { 'User-Agent': DEFAULT_UA, Referer: ORIGIN_LIVE };
  const items = extractPlayItemsFromRoom(room, playHeaders);
  if (items.length === 0) throw new Error('该抖音直播间当前暂无可用播放流');
  return items[0];
};
