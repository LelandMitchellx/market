// Agent: Stripchat 直播规则源（直调公开列表 API + 绕开单间 418 与 MOUFLON 广告/混淆，直出标准 fMP4 HLS 实时直播流）
export default {
  id: 'zh.stripchat.com',
  baseHost: 'zh.stripchat.com',
  name: 'Stripchat',
  hosts: ['zh.stripchat.com', 'stripchat.com'],
  mode: 'video',
  postPatterns: ['^/[a-zA-Z0-9._-]+$'],
  tags: ['直播'],
  nsfw: true,
};

// 原站播放器公开协议参数：仅传 pkey（不传 psch）时 CDN 返回未混淆的标准 fMP4 HLS 直播流；若原站轮换需更新此值
const HLS_PKEY = 'B0p93vi8Uj6AYyZb';
const FALLBACK_HLS_DOMAIN = 'doppiocdn.media';
const PAGE_SIZE = 40;
const ASIA_PER_LANG = 20;
const SAFE_HOST_RE = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;
const STREAM_ID_RE = /^\d{5,14}$/;

const REGIONS = [
  { key: 'asia', name: '亚洲' },
  { key: 'cn', name: '中文', tag: 'tagLanguageChinese' },
  { key: 'jp', name: '日语', tag: 'tagLanguageJapanese' },
  { key: 'kr', name: '韩语', tag: 'tagLanguageKorean' },
  { key: 'all', name: '全球' },
];

const PRIMARY_TAGS = [
  { key: 'girls', name: '女生' },
  { key: 'couples', name: '情侣' },
  { key: 'men', name: '男生' },
  { key: 'trans', name: '跨性别' },
];

const REGION_BY_KEY = Object.fromEntries(REGIONS.map((r) => [r.key, r]));
const PRIMARY_BY_KEY = Object.fromEntries(PRIMARY_TAGS.map((p) => [p.key, p]));

let cachedHlsDomains = null;

const fetchJson = async (url, { origin, cached = false } = {}) => {
  const res = await fetch(url, {
    cloudflare: false,
    cached,
    headers: {
      Accept: 'application/json',
      Referer: `${origin}/`,
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
};

const safeHostFromUrl = (raw) => {
  try {
    const u = new URL(String(raw || ''));
    return u.protocol === 'https:' && SAFE_HOST_RE.test(u.hostname) ? u.hostname : '';
  } catch {
    return '';
  }
};

const fetchHlsDomains = async (origin) => {
  if (cachedHlsDomains?.length) return cachedHlsDomains;
  const data = await fetchJson(buildUrl(origin, '/api/front/v3/config/static'), { origin, cached: true })
    .catch(() => null);
  const raw = data ? JSON.stringify(data) : '';
  const match = raw.match(/"fallbackDomains":(\[[^\]]*\])/);
  let extra = [];
  if (match) {
    try {
      const parsed = JSON.parse(match[1]);
      if (Array.isArray(parsed)) {
        extra = parsed.filter((d) => typeof d === 'string' && SAFE_HOST_RE.test(d));
      }
    } catch {
      extra = [];
    }
  }
  const domains = [...new Set([...extra, FALLBACK_HLS_DOMAIN])];
  cachedHlsDomains = domains;
  return domains;
};

const formatViewers = (count) => {
  const n = Number(count) || 0;
  if (n >= 10000) return `${(n / 10000).toFixed(1)}万在线`;
  if (n > 0) return `${n} 在线`;
  return '';
};

const toCard = (row, origin, sourceId) => {
  const id = String(row?.id || '');
  const stream = String(row?.streamName || id);
  const username = String(row?.username || '').trim();
  if (!STREAM_ID_RE.test(id) || !STREAM_ID_RE.test(stream) || !username) return null;
  if (row?.status !== 'public' || row?.isLive !== true) return null;

  const cover = String(row?.previewUrlThumbSmall || row?.previewUrlThumbBig || row?.avatarUrl || '').trim();
  const viewers = Number(row?.viewersCount) || 0;
  const country = String(row?.country || '').toUpperCase();
  const hlsHost = safeHostFromUrl(row?.hlsPlaylist);
  const tags = [
    { name: '直播' },
    row?.isHd ? { name: 'HD' } : null,
    country ? { name: country } : null,
    viewers > 0 ? { name: formatViewers(viewers) } : null,
  ].filter(Boolean);

  return {
    id: hash(`${sourceId}:${id}`),
    title: username,
    cover,
    headers: cover ? { Referer: `${origin}/` } : undefined,
    desc: [formatViewers(viewers), country, row?.isHd ? 'HD' : ''].filter(Boolean).join(' · '),
    tags,
    action: {
      sourceId,
      entry: 'entryPost',
      // Agent: 单间 /cam 接口常返回 418，列表页直接透传播放所需字段避免多余请求
      params: {
        roomId: id,
        stream,
        hlsHost,
        username,
        cover,
        viewers,
        country,
      },
    },
  };
};

const fetchModelsPage = async (origin, { primaryTag, langTag, limit, offset }) => {
  const query = {
    removeShows: 'true',
    limit: String(limit),
    offset: String(offset),
    primaryTag,
    sortBy: 'stripRanking',
  };
  if (langTag) query.filterGroupTags = JSON.stringify([[langTag]]);
  const data = await fetchJson(buildUrl(origin, '/api/front/models', query), { origin });
  return Array.isArray(data?.models) ? data.models : [];
};

const buildRoomStreams = async (origin, stream, preferredHost) => {
  const domains = await fetchHlsDomains(origin);
  const hosts = [...new Set([
    SAFE_HOST_RE.test(preferredHost || '') ? preferredHost : '',
    ...domains.map((d) => `edge-hls.${d}`),
  ].filter(Boolean))];
  return hosts.map((host) => `https://${host}/hls/${stream}/master/${stream}_auto.m3u8?pkey=${HLS_PKEY}`);
};

export const entryMeta = async () => {
  const items = [
    { mode: 'line', name: '地区' },
    ...REGIONS.map((r) => ({
      mode: 'radio',
      name: r.name,
      params: r.key === 'asia' ? {} : { region: r.key },
    })),
    { mode: 'line', name: '分区' },
    ...PRIMARY_TAGS.map((p) => ({
      mode: 'radio',
      name: p.name,
      params: p.key === 'girls' ? {} : { primary: p.key },
    })),
  ];
  return items;
};

export const entryList = async ({ sourceId, origin, params = {}, page }) => {
  const p = Math.max(1, Number(params.page ?? page) || 1);
  const primaryTag = PRIMARY_BY_KEY[params.primary]?.key || 'girls';
  const region = REGION_BY_KEY[params.region] || REGION_BY_KEY.asia;
  const word = String(params.word || '').trim();

  if (word) {
    if (p > 1) return [];
    const data = await fetchJson(
      buildUrl(origin, '/api/front/v4/models/search/suggestion', { query: word, primaryTag }),
      { origin },
    );
    const rows = Array.isArray(data?.models) ? data.models : [];
    return rows.map((row) => toCard(row, origin, sourceId)).filter(Boolean);
  }

  let rows = [];
  if (region.key === 'asia') {
    const langTags = ['tagLanguageChinese', 'tagLanguageJapanese', 'tagLanguageKorean'];
    const batches = await Promise.all(
      langTags.map((langTag) => fetchModelsPage(origin, {
        primaryTag,
        langTag,
        limit: ASIA_PER_LANG,
        offset: (p - 1) * ASIA_PER_LANG,
      }).catch(() => [])),
    );
    rows = batches.flat();
  } else {
    rows = await fetchModelsPage(origin, {
      primaryTag,
      langTag: region.tag || '',
      limit: PAGE_SIZE,
      offset: (p - 1) * PAGE_SIZE,
    });
  }

  const seen = new Set();
  const cards = [];
  for (const row of rows) {
    const card = toCard(row, origin, sourceId);
    if (!card || seen.has(card.id)) continue;
    seen.add(card.id);
    cards.push(card);
  }
  return cards;
};

export const entryPost = async ({ sourceId, origin, params = {} }) => {
  const stream = String(params.stream || params.roomId || '').trim();
  if (!STREAM_ID_RE.test(stream)) {
    throw new Error('直播间参数缺失，请从列表重新进入（单间直链接口受站方反爬限制）');
  }

  const username = String(params.username || stream).trim();
  const cover = String(params.cover || '').trim();
  const country = String(params.country || '').toUpperCase();
  const viewers = Number(params.viewers) || 0;
  const hlsHost = String(params.hlsHost || '').trim();

  const streams = await buildRoomStreams(origin, stream, hlsHost);
  if (!streams.length) throw new Error('未生成可用的直播流地址');

  const headers = { Referer: `${origin}/` };
  return {
    id: hash(`${sourceId}:${params.roomId || stream}`),
    title: username,
    cover,
    headers,
    desc: ['实时直播', formatViewers(viewers), country].filter(Boolean).join(' · '),
    tags: [{ name: '直播' }, ...(country ? [{ name: country }] : [])],
    items: [
      {
        title: '直播（自适应画质）',
        data: streams,
        headers,
      },
    ],
  };
};
