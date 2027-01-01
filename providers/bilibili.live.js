// Agent: 哔哩哔哩直播规则源：免登录获取 buvid/access_id 与 WBI 签名（复用宿主 hash md5），支持全部分区浏览、热门排行、关键词搜索、真实清晰度取流与轮播房兜底
export default {
  id: 'live.bilibili.com',
  baseHost: 'live.bilibili.com',
  name: '哔哩哔哩直播',
  hosts: ['live.bilibili.com'],
  mode: 'live',
  postPatterns: ['^/\\d+(?:[/?#]|$)'],
  tags: ['直播'],
};

const API_LIVE = 'https://api.live.bilibili.com';
const API_MAIN = 'https://api.bilibili.com';
const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36';
const DEFAULT_REFERER = 'https://live.bilibili.com/';
const WBI_CACHE_MS = 6 * 60 * 60 * 1000;
const MIXIN_KEY_ENC_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35,
  27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13,
  37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4,
  22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
];

let buvidCache = null;
let buvidPromise = null;
let accessIdCache = '';
let accessIdPromise = null;
let wbiCache = null;
let wbiPromise = null;

const normalizeUrl = (raw) => {
  const s = String(raw || '').trim();
  if (!s) return undefined;
  if (s.startsWith('//')) return `https:${s}`;
  return s.replace(/^http:\/\//i, 'https://');
};

const stripTags = (raw) => String(raw || '').replace(/<[^>]+>/g, '').trim();

const formatOnline = (raw) => {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n >= 10000) return `${(n / 10000).toFixed(1).replace(/\.0$/, '')}万`;
  return String(Math.floor(n));
};

const buildHeaders = async () => {
  if (!buvidCache) {
    if (!buvidPromise) {
      buvidPromise = (async () => {
        try {
          const res = await fetch(`${API_MAIN}/x/frontend/finger/spi`, {
            headers: { 'User-Agent': DEFAULT_UA, Referer: DEFAULT_REFERER },
          });
          if (!res.ok) return { b3: '', b4: '' };
          const json = await res.json();
          const data = json?.data || {};
          return { b3: String(data.b_3 || ''), b4: String(data.b_4 || '') };
        } catch {
          return { b3: '', b4: '' };
        }
      })().then((v) => {
        buvidCache = v;
        return v;
      }).finally(() => {
        buvidPromise = null;
      });
    }
    await buvidPromise;
  }
  const cookie = buvidCache?.b3
    ? `buvid3=${buvidCache.b3}; buvid4=${buvidCache.b4 || ''};`
    : '';
  return {
    'User-Agent': DEFAULT_UA,
    Referer: DEFAULT_REFERER,
    ...(cookie ? { Cookie: cookie } : {}),
  };
};

const fetchJson = async (url, { cached = false } = {}) => {
  const headers = await buildHeaders();
  const res = await fetch(url, {
    headers,
    ...(cached ? { cached: true } : {}),
  });
  if (!res.ok) throw new Error(`B站直播请求失败 (${res.status})`);
  return res.json();
};

const getAccessId = async () => {
  if (accessIdCache) return accessIdCache;
  if (!accessIdPromise) {
    accessIdPromise = (async () => {
      try {
        const headers = await buildHeaders();
        const res = await fetch('https://live.bilibili.com/lol', { headers });
        if (!res.ok) return '';
        const html = await res.text();
        const m = html.match(/"access_id":"([^"]+)"/);
        return m ? m[1].replace(/\\/g, '') : '';
      } catch {
        return '';
      }
    })().then((v) => {
      accessIdCache = v;
      return v;
    }).finally(() => {
      accessIdPromise = null;
    });
  }
  return accessIdPromise;
};

const getWbiKeys = async ({ force = false } = {}) => {
  if (!force && wbiCache && Date.now() - wbiCache.ts < WBI_CACHE_MS) {
    return wbiCache;
  }
  if (!wbiPromise || force) {
    wbiPromise = (async () => {
      const json = await fetchJson(`${API_MAIN}/x/web-interface/nav`);
      const imgUrl = String(json?.data?.wbi_img?.img_url || '');
      const subUrl = String(json?.data?.wbi_img?.sub_url || '');
      const extract = (u) => u.slice(u.lastIndexOf('/') + 1).split('.')[0];
      const imgKey = extract(imgUrl);
      const subKey = extract(subUrl);
      if (!imgKey || !subKey) throw new Error('B站 WBI 密钥获取失败');
      return { imgKey, subKey, ts: Date.now() };
    })().then((v) => {
      wbiCache = v;
      return v;
    }).finally(() => {
      wbiPromise = null;
    });
  }
  return wbiPromise;
};

const signWbiQuery = async (params = {}, { force = false } = {}) => {
  const { imgKey, subKey } = await getWbiKeys({ force });
  const raw = imgKey + subKey;
  const mixinKey = MIXIN_KEY_ENC_TAB.map((i) => raw[i] || '').join('').slice(0, 32);
  const query = { ...params, wts: String(Math.floor(Date.now() / 1000)) };
  const keys = Object.keys(query).sort();
  const encoded = keys
    .filter((k) => query[k] !== undefined && query[k] !== null)
    .map((k) => {
      const cleaned = String(query[k]).replace(/[!'()*]/g, '');
      return `${encodeURIComponent(k)}=${encodeURIComponent(cleaned)}`;
    })
    .join('&');
  const wRid = hash(`${encoded}${mixinKey}`, 'md5');
  return `${encoded}&w_rid=${wRid}`;
};

const fetchWbiJson = async (baseUrl, params = {}) => {
  for (let attempt = 0; attempt < 2; attempt++) {
    const qs = await signWbiQuery(params, { force: attempt > 0 });
    const json = await fetchJson(`${baseUrl}?${qs}`);
    if (json?.code === -352 && attempt === 0) continue;
    return json;
  }
  throw new Error('B站 WBI 接口风控 (-352)');
};

const extractRoomId = (params = {}) => {
  const direct = String(params.roomId || params.room_id || '').trim();
  if (/^\d+$/.test(direct)) return direct;
  const rawUrl = String(params.url || params.link || '').trim();
  const m = rawUrl.match(/live\.bilibili\.com\/(\d+)/i);
  if (m) return m[1];
  const fallback = String(params.id || '').trim();
  return /^\d+$/.test(fallback) ? fallback : '';
};

const mapRoomCard = (item, { origin, sourceId }) => {
  const roomId = String(item?.roomid || item?.room_id || '').trim();
  if (!roomId) return null;
  const title = stripTags(item.title || item.uname || roomId);
  const coverBase = normalizeUrl(item.cover || item.user_cover || item.keyframe);
  const cover = coverBase && !coverBase.includes('@') ? `${coverBase}@400w.jpg` : coverBase;
  const avatar = normalizeUrl(item.face || item.uface);
  const author = stripTags(item.uname || '');
  const area = stripTags(item.area_v2_name || item.area_name || item.areaName || item.cate_name || '');
  const online = formatOnline(item.online);
  const tags = [];
  if (area) tags.push({ name: area });
  if (online) tags.push({ name: `人气 ${online}` });
  const postUrl = `${origin}/${roomId}`;
  return {
    id: hash(`${sourceId}:${roomId}`),
    mode: 'live',
    url: postUrl,
    title,
    cover,
    avatar,
    author: author || undefined,
    tags: tags.length > 0 ? tags : undefined,
    action: { sourceId, entry: 'entryPost', params: { roomId, url: postUrl } },
  };
};

const collectStreams = (playUrl) => {
  const descMap = new Map();
  for (const raw of playUrl?.g_qn_desc || []) {
    const qn = Number(raw?.qn);
    if (qn > 0) descMap.set(qn, String(raw?.desc || `画质 ${qn}`).trim());
  }

  const candidates = [];
  for (const stream of playUrl?.stream || []) {
    const protocol = String(stream?.protocol_name || '');
    for (const fmt of stream?.format || []) {
      const format = String(fmt?.format_name || '');
      for (const codec of fmt?.codec || []) {
        const qn = Number(codec?.current_qn);
        const baseUrl = String(codec?.base_url || '');
        const codecName = String(codec?.codec_name || '');
        if (!(qn > 0) || !baseUrl) continue;
        for (const info of codec?.url_info || []) {
          const url = `${info?.host || ''}${baseUrl}${info?.extra || ''}`.trim();
          if (!/^https?:\/\//i.test(url)) continue;
          candidates.push({
            url,
            qn,
            label: descMap.get(qn) || `画质 ${qn}`,
            protocol,
            format,
            codec: codecName,
            isMcdn: url.includes('mcdn'),
          });
        }
      }
    }
  }

  // Agent: 优先 HLS（m3u8 兼容性与播放器拖动/重连更稳），同协议下优选 ts/fmp4 与 avc，靠后放 mcdn 节点
  const protocolRank = (p) => (p === 'http_hls' ? 0 : 1);
  const formatRank = (f) => ({ ts: 0, fmp4: 1, flv: 2 }[f] ?? 3);
  const codecRank = (c) => (c === 'avc' ? 0 : 1);

  candidates.sort((a, b) => (
    b.qn - a.qn
    || protocolRank(a.protocol) - protocolRank(b.protocol)
    || formatRank(a.format) - formatRank(b.format)
    || codecRank(a.codec) - codecRank(b.codec)
    || (a.isMcdn ? 1 : 0) - (b.isMcdn ? 1 : 0)
  ));
  return candidates;
};

const fetchPlayInfo = async (roomId, qn = 0) => fetchJson(
  buildUrl(API_LIVE, '/xlive/web-room/v2/index/getRoomPlayInfo', {
    room_id: roomId,
    protocol: '0,1',
    format: '0,1,2',
    codec: '0',
    qn,
    platform: 'web',
    ptype: '8',
    dolby: '5',
    panorama: '1',
    mask: '0',
    no_playurl: '0',
  }),
);

const resolveCarouselItems = async (roomId, headers) => {
  const round = await fetchJson(buildUrl(API_LIVE, '/live/getRoundPlayVideo', { room_id: roomId }));
  const bvid = String(round?.data?.bvid || '').trim();
  const cid = Number(round?.data?.cid || 0);
  if (!/^BV[0-9A-Za-z]{10}$/.test(bvid) || !(cid > 0)) return [];
  const play = await fetchJson(buildUrl(API_MAIN, '/x/player/playurl', {
    bvid,
    cid,
    qn: '80',
    fnval: '0',
    fnver: '0',
    fourk: '1',
    platform: 'html5',
    high_quality: '1',
  }));
  const urls = [];
  for (const part of play?.data?.durl || []) {
    for (const raw of [part?.url, ...(part?.backup_url || [])]) {
      const u = String(raw || '').trim();
      if (/^https?:\/\//i.test(u) && !urls.includes(u)) urls.push(u);
    }
  }
  return urls.length > 0 ? [{ title: '轮播视频', data: urls, headers }] : [];
};

const buildPlayItems = async (roomId, headers) => {
  const json = await fetchPlayInfo(roomId, 0);
  if (json?.code !== 0) throw new Error(`B站取流失败 (${json?.code ?? 'unknown'}): ${json?.message || ''}`);
  const data = json?.data || {};
  const liveStatus = Number(data.live_status);
  const playUrl = data?.playurl_info?.playurl;

  if (!playUrl && liveStatus === 2) {
    return resolveCarouselItems(roomId, headers);
  }
  if (!playUrl) return [];

  const candidates = collectStreams(playUrl);
  if (candidates.length === 0) return [];

  // 合并同协议+格式的备选 CDN 线路为单个 PlayCard，方便播放器自动故障切换
  const groups = new Map();
  for (const c of candidates) {
    const protoLabel = c.protocol === 'http_hls' ? 'HLS' : 'FLV';
    const key = `${c.qn}:${c.protocol}:${c.format}`;
    if (!groups.has(key)) {
      groups.set(key, {
        title: `${c.label} · ${protoLabel}${c.format && c.format !== 'flv' ? ` (${c.format})` : ''}`,
        qn: c.qn,
        urls: [],
      });
    }
    const g = groups.get(key);
    if (!g.urls.includes(c.url)) g.urls.push(c.url);
  }

  return [...groups.values()].map((g) => ({
    title: g.title,
    data: g.urls,
    headers,
  }));
};

export const entryMeta = async () => {
  const items = [
    { mode: 'line', name: '发现' },
    { mode: 'radio', name: '热门推荐', params: {} },
  ];
  try {
    const json = await fetchJson(
      buildUrl(API_LIVE, '/room/v1/Area/getList', { need_entrance: 1, parent_id: 0 }),
      { cached: true },
    );
    const groups = Array.isArray(json?.data) ? json.data : [];
    for (const group of groups) {
      const parentId = String(group?.id || '').trim();
      const parentName = String(group?.name || '').trim();
      if (!parentId || !parentName) continue;
      items.push({ mode: 'line', name: parentName });
      const subs = Array.isArray(group?.list) ? group.list.slice(0, 12) : [];
      for (const sub of subs) {
        const areaId = String(sub?.id || '').trim();
        const areaName = String(sub?.name || '').trim();
        if (!areaId || !areaName) continue;
        items.push({
          mode: 'radio',
          name: areaName,
          params: { parent_area_id: parentId, area_id: areaId },
        });
      }
    }
  } catch (err) {
    console.warn(`B站直播分区加载失败: ${err?.message || err}`);
  }
  return items;
};

export const entryList = async ({ origin, sourceId, params = {} }) => {
  const page = Math.max(1, Number(params.page) || 1);
  const word = String(params.word || '').trim();
  const parentAreaId = String(params.parent_area_id || '').trim();
  const areaId = String(params.area_id || '').trim();

  if (word) {
    const json = await fetchJson(buildUrl(API_MAIN, '/x/web-interface/search/type', {
      context: '',
      search_type: 'live',
      cover_type: 'user_cover',
      order: '',
      keyword: word,
      category_id: '',
      highlight: 0,
      single_column: 0,
      page,
      page_size: 30,
    }));
    const list = json?.data?.result?.live_room || [];
    return list.map((it) => mapRoomCard(it, { origin, sourceId })).filter(Boolean);
  }

  if (parentAreaId && areaId) {
    const webId = await getAccessId();
    const json = await fetchWbiJson(`${API_LIVE}/xlive/web-interface/v1/second/getList`, {
      platform: 'web',
      parent_area_id: parentAreaId,
      area_id: areaId,
      sort_type: 'online',
      page,
      ...(webId ? { w_webid: webId } : {}),
    });
    if (json?.code !== 0) {
      throw new Error(`B站分区列表失败 (${json?.code ?? 'unknown'}): ${json?.message || ''}`);
    }
    const list = Array.isArray(json?.data?.list) ? json.data.list : [];
    return list.map((it) => mapRoomCard(it, { origin, sourceId })).filter(Boolean);
  }

  // 默认热门排行，失败时回退 webMain 推荐流
  try {
    const json = await fetchJson(buildUrl(API_LIVE, '/room/v1/Area/getListByAreaID', {
      areaId: 0,
      parent_area_id: 0,
      sort: 'online',
      pageSize: 30,
      page,
    }));
    if (json?.code === 0 && Array.isArray(json?.data)) {
      return json.data.map((it) => mapRoomCard(it, { origin, sourceId })).filter(Boolean);
    }
  } catch (err) {
    console.warn(`B站热门排行失败，回退推荐流: ${err?.message || err}`);
  }

  const fallback = await fetchJson(buildUrl(API_LIVE, '/xlive/web-interface/v1/webMain/getMoreRecList', {
    platform: 'web',
    page,
  }));
  const list = Array.isArray(fallback?.data?.recommend_room_list)
    ? fallback.data.recommend_room_list
    : [];
  return list.map((it) => mapRoomCard(it, { origin, sourceId })).filter(Boolean);
};

export const entryPost = async ({ origin, sourceId, params = {} }) => {
  const roomId = extractRoomId(params);
  if (!roomId) throw new Error('B站直播间 ID 缺失');

  const playHeaders = {
    'User-Agent': DEFAULT_UA,
    Referer: DEFAULT_REFERER,
  };

  const [infoJson, items] = await Promise.all([
    fetchWbiJson(`${API_LIVE}/xlive/web-room/v1/index/getInfoByRoom`, { room_id: roomId }),
    buildPlayItems(roomId, playHeaders),
  ]);

  if (infoJson?.code !== 0) {
    throw new Error(`B站直播间详情失败 (${infoJson?.code ?? 'unknown'}): ${infoJson?.message || ''}`);
  }
  const roomInfo = infoJson?.data?.room_info || {};
  const anchorInfo = infoJson?.data?.anchor_info?.base_info || {};
  const realRoomId = String(roomInfo.room_id || roomId);
  const title = stripTags(roomInfo.title || anchorInfo.uname || realRoomId);
  const area = stripTags(roomInfo.area_name || roomInfo.parent_area_name || '');
  const online = formatOnline(roomInfo.online);
  const statusMap = { 1: '直播中', 2: '轮播中' };
  const statusLabel = statusMap[Number(roomInfo.live_status)] || '未开播';
  const tags = [statusLabel];
  if (area) tags.push(area);
  if (online) tags.push(`人气 ${online}`);

  return {
    id: hash(`${sourceId}:${roomId}`),
    mode: 'live',
    url: `${origin}/${realRoomId}`,
    title,
    cover: normalizeUrl(roomInfo.cover || roomInfo.keyframe),
    avatar: normalizeUrl(anchorInfo.face),
    author: anchorInfo.uname ? String(anchorInfo.uname) : undefined,
    description: stripTags(roomInfo.description || '') || undefined,
    tags,
    items,
  };
};

export const entryPlay = async ({ params = {} }) => {
  const roomId = extractRoomId(params);
  if (!roomId) throw new Error('B站直播间 ID 缺失');
  const headers = {
    'User-Agent': DEFAULT_UA,
    Referer: DEFAULT_REFERER,
  };
  const items = await buildPlayItems(roomId, headers);
  if (items.length === 0) throw new Error('该直播间当前暂无可用播放流');
  return items[0];
};
