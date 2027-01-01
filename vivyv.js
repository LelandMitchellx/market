// Agent: vivyTV (vivyv.com) 动漫规则源：动态提取 HTTP/2 会话种子与 s.<hex>.js 签名参数（纯 JS 解析零 eval），支持频道/题材/年份/榜单/搜索/多线路分集与 1080P 直链懒解析
export default {
  id: 'vivyv.com',
  baseHost: 'vivyv.com',
  name: 'vivyTV',
  hosts: ['vivyv.com', 'www.vivyv.com'],
  mode: 'video',
  postPatterns: [
    '^/anime/\\d+',
    '[?&]play=\\d+',
  ],
  tags: ['动漫'],
};

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36';

const CATEGORIES = [
  { mode: 'line', name: '频道' },
  { mode: 'radio', name: 'TV番组', params: { zoneId: '1' } },
  { mode: 'radio', name: '剧场番组', params: { zoneId: '2' } },
  { mode: 'radio', name: 'TV榜', params: { rankId: '1' } },
  { mode: 'radio', name: '剧场榜', params: { rankId: '2' } },
  { mode: 'line', name: '题材' },
  ...[
    '奇幻', '战斗', '搞笑', '日常', '恋爱', '校园', '治愈', '百合', '后宫', '科幻',
    '热血', '异世界', '冒险', '青春', '穿越', '悬疑', '推理', '音乐', '机战', '运动',
    '偶像', '原创', '漫改', '轻改', '游戏改', '剧场版', 'OVA',
  ].map((tag) => ({ mode: 'radio', name: tag, params: { tag } })),
  { mode: 'line', name: '年份' },
  ...['2026', '2025', '2024', '2023', '2022'].map((year) => ({
    mode: 'radio',
    name: year,
    params: { year },
  })),
];

// 纯 JS SHA-256（宿主 hash() 返回 MD5，此处按站点签名协议实现标准 SHA-256）
const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

const rotr = (v, n) => (v >>> n) | (v << (32 - n));

const utf8Bytes = (str) => {
  const out = [];
  for (let i = 0; i < str.length; i++) {
    let c = str.charCodeAt(i);
    if (c < 0x80) {
      out.push(c);
    } else if (c < 0x800) {
      out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(++i);
      const cp = 0x10000 + (((c & 0x3ff) << 10) | (next & 0x3ff));
      out.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f),
      );
    } else {
      out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
  }
  return out;
};

const sha256Hex = (input) => {
  const msg = utf8Bytes(String(input));
  const bitLen = msg.length * 8;
  msg.push(0x80);
  while ((msg.length + 8) % 64 !== 0) msg.push(0);
  const hi = Math.floor(bitLen / 0x100000000);
  const lo = bitLen >>> 0;
  msg.push(
    (hi >>> 24) & 0xff, (hi >>> 16) & 0xff, (hi >>> 8) & 0xff, hi & 0xff,
    (lo >>> 24) & 0xff, (lo >>> 16) & 0xff, (lo >>> 8) & 0xff, lo & 0xff,
  );

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Array(64);

  for (let i = 0; i < msg.length; i += 64) {
    for (let j = 0; j < 16; j++) {
      const k = i + j * 4;
      w[j] = ((msg[k] << 24) | (msg[k + 1] << 16) | (msg[k + 2] << 8) | msg[k + 3]) >>> 0;
    }
    for (let j = 16; j < 64; j++) {
      const s0 = rotr(w[j - 15], 7) ^ rotr(w[j - 15], 18) ^ (w[j - 15] >>> 3);
      const s1 = rotr(w[j - 2], 17) ^ rotr(w[j - 2], 19) ^ (w[j - 2] >>> 10);
      w[j] = (w[j - 16] + s0 + w[j - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let j = 0; j < 64; j++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA256_K[j] + w[j]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((x) => x.toString(16).padStart(8, '0'))
    .join('');
};

// ---------------- 动态会话与签名模块 ----------------

let sessionCache = null;
const signerCache = new Map();

const parseSignerParams = (code) => {
  const wRaw = code.match(/w=(\[\[.*?\]\])/)?.[1];
  const eRaw = code.match(/E=(\[.*?\])/)?.[1];
  const idxRaw = code.match(/_=(\[.*?\])/)?.[1];
  const uRaw = code.match(/u=(\[.*?\])/)?.[1];
  const hRaw = code.match(/h=(\[.*?\])/)?.[1];
  if (!wRaw || !eRaw || !idxRaw || !uRaw || !hRaw) {
    throw new Error('签名脚本结构已变更，无法解析');
  }

  const w = JSON.parse(wRaw);
  const E = JSON.parse(eRaw);
  const order = JSON.parse(idxRaw);
  const u = JSON.parse(uRaw);
  const h = JSON.parse(hRaw);
  const t = (r) => {
    const arr = w[(r + 10) % w.length];
    let out = '';
    for (let n = 0; n < arr.length; n++) out += String.fromCharCode(arr[n] ^ ((105 + n * 7) & 127));
    return out;
  };

  let v = '', x = '', sPart = '';
  for (let i = 0; i < order.length; i++) v += String.fromCharCode(E[order[i]] ^ ((71 + i * 12) & 127));
  for (let i = 0; i < u.length; i++) x += String.fromCharCode((u[u.length - 1 - i] - 48 - (i & 3) + 512) & 255);
  for (let i = 0; i < h.length; i += 2) sPart += String.fromCharCode(h[i] ^ ((61 + (i >> 1) * 18) & 127));

  const offset = Number(code.match(/m=(\d+)\^/)?.[1] ?? 19);
  return {
    secret: v + x + sPart,
    sep: t(9),
    dot: t(12),
    ver: t(3),
    offset,
  };
};

const loadSession = async (origin, force = false) => {
  if (!force && sessionCache && sessionCache.origin === origin && Date.now() - sessionCache.fetchedAt < 10 * 60 * 1000) {
    return sessionCache;
  }

  // 站点仅对 HTTP/2 请求下发 __v_s / __v_t / __v_m，故初始化走 webview: true
  const homeRes = await fetch(`${origin}/`, {
    webview: true,
    headers: { 'User-Agent': DEFAULT_UA },
  });
  if (!homeRes.ok) throw new Error(`获取会话失败 (${homeRes.status})`);
  const html = await homeRes.text();
  const seed = html.match(/window\.__v_s="([^"]+)"/)?.[1] || '';
  const serverTs = Number(html.match(/window\.__v_t=(\d+)/)?.[1] || 0);
  const modPath = html.match(/window\.__v_m="(\/static\/s\.[0-9a-f]{10}\.js)"/)?.[1] || '';
  if (!seed || !serverTs || !modPath) {
    throw new Error('首页未返回签名会话参数');
  }

  let signer = signerCache.get(modPath);
  if (!signer) {
    const modRes = await fetch(`${origin}${modPath}`, {
      headers: { 'User-Agent': DEFAULT_UA, Referer: `${origin}/` },
      cached: true,
    });
    if (!modRes.ok) throw new Error(`获取签名脚本失败 (${modRes.status})`);
    signer = parseSignerParams(await modRes.text());
    signerCache.set(modPath, signer);
  }

  sessionCache = {
    origin,
    seed,
    serverTs,
    fetchedAt: Date.now(),
    signer,
  };
  return sessionCache;
};

const buildSig = (session, pathname) => {
  const ts = String(session.serverTs + Math.floor((Date.now() - session.fetchedAt) / 1000));
  const { secret, sep, dot, ver, offset } = session.signer;
  const c = sha256Hex(`${ts}${sep}${pathname}${sep}${session.seed}${sep}${secret}`);
  const b = sha256Hex(`${c}${sep}${ts}${sep}${ver}`);
  return `${ts}${dot}${ver}${dot}${b.slice(offset, offset + 20)}`;
};

const cycRequest = async (origin, apiPath, retried = false) => {
  const session = await loadSession(origin, retried);
  const sig = buildSig(session, '/cyc-proxy');
  const url = `${origin}/cyc-proxy?path=${encodeURIComponent(apiPath)}`;
  const res = await fetch(url, {
    webview: true,
    headers: {
      'User-Agent': DEFAULT_UA,
      Accept: 'application/json',
      Referer: `${origin}/`,
      'X-Vivy-Seed': session.seed,
      'X-Vivy-Sig': sig,
    },
  });
  if (res.status === 403 && !retried) {
    return cycRequest(origin, apiPath, true);
  }
  if (!res.ok) throw new Error(`接口请求失败 (${res.status}): ${apiPath}`);
  const json = await res.json();
  if (json?.code && json.code !== 0) {
    throw new Error(json.msg || `接口返回异常 (code=${json.code})`);
  }
  return json?.data;
};

// ---------------- 数据转换 ----------------

const cleanDescription = (raw) => {
  const text = String(raw || '').trim();
  if (!text) return undefined;
  return text.split('[简介原文]')[0].replace(/\r\n/g, '\n').trim() || undefined;
};

const extractVideoId = (raw) => {
  const s = String(raw || '').trim();
  const m = s.match(/\/anime\/(\d+)/i) || s.match(/[?&]play=(\d+)/i);
  if (m) return m[1];
  return /^\d+$/.test(s) ? s : '';
};

const mapCard = (item, { origin, sourceId }) => {
  const vid = String(item?.video_id ?? item?.id ?? '').trim();
  if (!vid) return null;

  const tags = [];
  if (item.remarks) tags.push({ name: String(item.remarks).trim() });
  if (item.score && Number(item.score) > 0) tags.push({ name: `${Number(item.score).toFixed(1)}分` });
  if (Array.isArray(item.tags)) {
    for (const t of item.tags.slice(0, 3)) {
      const name = String(t || '').trim();
      if (name && !tags.some((x) => x.name === name)) tags.push({ name });
    }
  }

  return {
    id: hash(`${sourceId}:${vid}`),
    mode: 'video',
    url: `${origin}/anime/${vid}`,
    title: String(item.title || vid).trim(),
    cover: item.cover_url ? String(item.cover_url).trim() : undefined,
    description: cleanDescription(item.description),
    tags: tags.length > 0 ? tags : undefined,
    action: {
      sourceId,
      entry: 'entryPost',
      params: { videoId: vid },
    },
  };
};

// ---------------- 导出契约 ----------------

export const entryMeta = async () => CATEGORIES;

export const entryList = async ({ origin, sourceId, params = {} }) => {
  const page = Math.max(1, Number(params.page) || 1);
  const word = String(params.word || '').trim();
  const rankId = String(params.rankId || '').trim();
  const zoneId = String(params.zoneId || '1').trim();
  const tag = String(params.tag || '').trim();
  const year = String(params.year || '').trim();

  let apiPath;
  if (word) {
    apiPath = `/api/videos/search?q=${encodeURIComponent(word)}&page=${page}&page_size=20`;
  } else if (rankId) {
    apiPath = `/api/ranks/${encodeURIComponent(rankId)}/videos?page=${page}&page_size=20`;
  } else {
    const qs = [`zone_id=${encodeURIComponent(zoneId)}`, `page=${page}`, 'limit=20'];
    if (tag) qs.push(`tag=${encodeURIComponent(tag)}`);
    if (year) qs.push(`year=${encodeURIComponent(year)}`);
    apiPath = `/api/videos?${qs.join('&')}`;
  }

  const data = await cycRequest(origin, apiPath);
  const list = Array.isArray(data?.list) ? data.list : [];
  return list.map((item) => mapCard(item, { origin, sourceId })).filter(Boolean);
};

export const entryPost = async ({ origin, sourceId, params = {} }) => {
  const vid = extractVideoId(params.videoId || params.url || params.id);
  if (!vid) throw new Error('番剧 ID 缺失');

  const detail = await cycRequest(origin, `/api/videos/${encodeURIComponent(vid)}`);
  if (!detail) throw new Error('未找到该番剧详情');

  const playFrom = Array.isArray(detail.play_from) ? detail.play_from : [];
  const lines = playFrom
    .map((p) => ({
      code: String(p?.code || p?.player_code || '').trim(),
      title: String(p?.title || p?.code || '默认线路').trim(),
    }))
    .filter((p) => p.code);

  const items = [];
  const results = await Promise.all(
    lines.map((line) =>
      cycRequest(origin, `/api/videos/${encodeURIComponent(vid)}/sections?player_code=${encodeURIComponent(line.code)}`)
        .then((res) => ({ line, list: Array.isArray(res?.list) ? res.list : [] }))
        .catch(() => ({ line, list: [] })),
    ),
  );

  for (const { line, list } of results) {
    const prefix = lines.length > 1 ? `${line.title} · ` : '';
    for (const sec of list) {
      const secId = String(sec?.id ?? '').trim();
      if (!secId) continue;
      items.push({
        title: `${prefix}${String(sec.title || secId).trim()}`,
        action: {
          sourceId,
          entry: 'entryPlay',
          params: { sectionId: secId },
        },
      });
    }
  }

  const tags = [];
  if (detail.remarks) tags.push(String(detail.remarks).trim());
  if (detail.score && Number(detail.score) > 0) tags.push(`${Number(detail.score).toFixed(1)}分`);
  if (Array.isArray(detail.tags)) {
    for (const t of detail.tags) {
      const name = String(t || '').trim();
      if (name && !tags.includes(name)) tags.push(name);
    }
  }

  return {
    id: hash(`${sourceId}:${vid}`),
    mode: 'video',
    url: `${origin}/anime/${vid}`,
    title: String(detail.title || vid).trim(),
    cover: detail.cover_url ? String(detail.cover_url).trim() : undefined,
    author: detail.director ? String(detail.director).trim() : undefined,
    description: cleanDescription(detail.description),
    tags: tags.length > 0 ? tags : undefined,
    items,
  };
};

export const entryPlay = async ({ origin, params = {} }) => {
  const secId = String(params.sectionId || '').trim();
  if (!secId) throw new Error('剧集 ID 缺失');

  const data = await cycRequest(origin, `/api/v2/sections/${encodeURIComponent(secId)}/play-url`);
  const mediaUrl = String(data?.url || '').trim();
  if (!/^https?:\/\//i.test(mediaUrl)) {
    throw new Error('未获取到有效播放直链');
  }
  return {
    title: String(data?.name || '播放').trim(),
    data: [mediaUrl],
    headers: {
      'User-Agent': DEFAULT_UA,
    },
  };
};
