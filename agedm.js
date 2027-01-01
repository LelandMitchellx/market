// Agent: AGE动漫 (agedm.io) 规则源（API 直出列表/详情；zj 线路纯 HTTP 提取 Vurl，vip 线路同源 onEval 提取 + onRequest 兜底）
export default {
  id: 'agedm.io',
  baseHost: 'agedm.io',
  name: 'AGE动漫',
  hosts: ['agedm.io', 'api.agedm.io'],
  mode: 'video',
  postPatterns: ['^/detail/\\d+', '^/v2/detail/\\d+'],
  tags: ['动漫'],
};

const META_CHUNK_URL = 'https://xvip.ymjigou.com:18443/agem/js/chunk-4e6f68d4.835a6e0f.js';

// Agent: 筛选分组展示优先级（高频“类型/排序/地区/状态/版本”前置，“年份+季度”相邻，低频“首字母”置底）
const META_GROUP_ORDER = ['label', 'order', 'region', 'status', 'genre', 'year', 'season', 'resource', 'letter'];

const DEFAULT_CATALOG_PARAMS = {
  genre: 'all',
  label: 'all',
  letter: 'all',
  order: 'time',
  region: 'all',
  resource: 'all',
  season: 'all',
  status: 'all',
  year: 'all',
  size: 12,
};

const MEDIA_MATCHES = ['.m3u8', '.mp4', '/video/tos/', 'tos-alis', '/playurl/', 'bilivideo', 'aliyuncs'];

// Agent: 在同源 yyds 播放器页内轮询提取 WASM 解码后的真实播放地址（自动跳过 blob:，区分嵌套 iframe 与错误页）
const EXTRACT_YYDS_PLAY_URL = `
const pick = (v) => (typeof v === 'string' && /^https?:\\/\\//i.test(v.trim()) ? v.trim() : '');
const info = globalThis.info;
if (info?.type === 'url') {
  const embed = pick(info.url);
  if (embed) return { embedUrl: embed };
}
const url = pick(globalThis.stray?.url) || pick(info?.url);
if (url) return { url };
const video = document.querySelector('video');
const videoUrl = pick(video?.currentSrc) || pick(video?.getAttribute('src')) || pick(video?.src);
if (videoUrl) return { url: videoUrl };
const iframe = document.querySelector('iframe#video');
const embedUrl = pick(iframe?.getAttribute('src')) || pick(iframe?.src);
if (embedUrl) return { embedUrl };
const error = document.querySelector('#error')?.textContent?.trim();
return error ? { error } : '';
`;

const apiOriginOf = (baseHost) => `https://api.${baseHost}`;

const fetchText = async (url, init) => {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`AGE 请求失败 (${res.status}): ${url}`);
  return res.text();
};

const fetchJson = async (url, init) => {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`AGE 请求失败 (${res.status}): ${url}`);
  return res.json();
};

const resolveDetailUrl = (apiOrigin, params) => {
  const rawUrl = String(params.url || params.link || '').trim();
  const webId = !rawUrl.includes('/v2/detail/') ? rawUrl.match(/\/detail\/(\d+)/)?.[1] : null;
  if (webId) return buildUrl(apiOrigin, `/v2/detail/${webId}`);
  if (rawUrl) return rewriteHost(rawUrl, apiOrigin);
  return buildUrl(apiOrigin, `/v2/detail/${params.id}`);
};

const extractMainPlaylist = (res, video) => {
  const playlists = video.playlists || res.playlists || res.data?.playlists || {};
  const key = Object.keys(playlists).find((k) => {
    const raw = playlists[k];
    return Array.isArray(raw) ? raw.length > 0 : Object.keys(raw || {}).length > 0;
  }) || '';
  const rawEpisodes = key ? (playlists[key] || []) : [];
  const episodes = Array.isArray(rawEpisodes) ? rawEpisodes : Object.values(rawEpisodes);
  return { key, episodes };
};

const normalizeEpisode = (item, epIndex) => {
  if (Array.isArray(item)) {
    return { name: String(item[0] || `第${epIndex}集`), token: String(item[1] || '') };
  }
  if (item && typeof item === 'object') {
    return {
      name: String(item.name || item.title || `第${epIndex}集`),
      token: String(item.url || item.playUrl || ''),
    };
  }
  return { name: String(item || `第${epIndex}集`), token: '' };
};

const buildPostTags = (video) => [
  ...(video.tags_arr || []).map((t) => ({ name: t, params: { label: t } })),
  video.year ? { name: `${video.year}年`, params: { year: `${video.year}` } } : null,
  video.area ? { name: video.area, params: { region: video.area } } : null,
  video.status ? { name: video.status, params: { status: video.status } } : null,
  video.type ? { name: video.type, params: { genre: video.type } } : null,
].filter(Boolean);

const extractZjVurl = async (playerUrl, referer) => {
  const html = await fetchText(playerUrl, { headers: { Referer: referer } }).catch(() => '');
  return html.match(/var\s+Vurl\s*=\s*['"](https?:\/\/[^'"]+)['"]/)?.[1] || '';
};

const resolveVipUrl = async (playerUrl, referer) => {
  const extracted = await onEval(playerUrl, EXTRACT_YYDS_PLAY_URL, {
    headers: { Referer: referer },
    timeoutMs: 12000,
  });
  const directUrl = typeof extracted === 'string' ? extracted : extracted?.url;
  if (directUrl && /^https?:\/\//i.test(directUrl)) return directUrl;
  if (extracted?.embedUrl) {
    return onRequest(extracted.embedUrl, MEDIA_MATCHES, {
      headers: { Referer: playerUrl },
      timeoutMs: 10000,
    });
  }
  if (extracted?.error) throw new Error(`AGE 播放器解析失败: ${extracted.error}`);
  return onRequest(playerUrl, MEDIA_MATCHES, { headers: { Referer: referer }, timeoutMs: 7000 });
};

// Agent: 筛选分类配置菜单（动态从官方前端 JS Chunk 提取全量字典）
export const entryMeta = async () => {
  const jsText = await fetchText(META_CHUNK_URL, { cached: true });
  const filtersMatch = jsText.match(/filters:(\[\{.*?\}\])\},TmpLabels/s);
  if (!filtersMatch) throw new Error('AGE 筛选字典解析失败');

  const jsonStr = filtersMatch[1]
    .replace(/([{,])\s*([a-zA-Z0-9_]+)\s*:/g, '$1"$2":')
    .replace(/'/g, '"');
  const rankOf = (name) => {
    const idx = META_GROUP_ORDER.indexOf(name);
    return idx === -1 ? META_GROUP_ORDER.length : idx;
  };
  const filterGroups = JSON.parse(jsonStr).sort((a, b) => rankOf(a?.name) - rankOf(b?.name));

  return filterGroups.flatMap((group) => {
    if (!group?.label || !Array.isArray(group.data)) return [];
    return [
      { mode: 'line', name: group.label },
      ...group.data.map((item) => ({
        mode: 'radio',
        name: item.text,
        params: { [group.name]: item.value },
      })),
    ];
  });
};

// Agent: 列表与搜索解析（显式优先 word 搜索，其余走 catalog 默认筛选）
export const entryList = async ({ baseHost, sourceId, params }) => {
  const apiOrigin = apiOriginOf(baseHost);
  const { word, page = 1, ...filters } = params;
  const url = word
    ? buildUrl(apiOrigin, '/v2/search', { query: word, page })
    : buildUrl(apiOrigin, '/v2/catalog', { ...DEFAULT_CATALOG_PARAMS, ...filters, page });

  const res = await fetchJson(url);
  const list = res.videos || res.data?.videos || [];
  console.info(`[AGE] entryList fetched ${list.length} videos`);

  return list.map((item) => {
    const id = item.id;
    return {
      id: hash(`${sourceId}:${id}`),
      title: item.name || '',
      cover: item.cover || undefined,
      url: `https://www.${baseHost}/detail/${id}`,
      mode: 'video',
      tags: (item.tags_arr || []).map((t) => ({ name: t, params: { label: t } })),
      action: { sourceId, entry: 'entryPost', params: { id, url: `${apiOrigin}/v2/detail/${id}` } },
    };
  });
};

// Agent: 详情解析器（按官方 player_vip / player_jx 拼装首条线路分集骨架，兼顾单链反查）
export const entryPost = async ({ baseHost, sourceId, params }) => {
  const apiOrigin = apiOriginOf(baseHost);
  const res = await fetchJson(resolveDetailUrl(apiOrigin, params));
  const video = res.video || {};
  const animeId = params.id || video.id || '';
  console.info(`[AGE] entryPost parsed [${video.name}] (${animeId})`);

  const { key: playlist, episodes } = extractMainPlaylist(res, video);
  const vipSet = new Set(String(res.player_vip || '').split(',').map((s) => s.trim()).filter(Boolean));
  const isVip = vipSet.has(playlist);
  const jxPrefix = isVip ? (res.player_jx?.vip || '') : (res.player_jx?.zj || '');

  const items = episodes.map((raw, index) => {
    const epIndex = index + 1;
    const { name, token } = normalizeEpisode(raw, epIndex);
    return {
      type: 'video',
      title: name,
      data: [],
      action: {
        sourceId,
        entry: 'entryPlay',
        params: {
          playlist,
          isVip,
          playerUrl: jxPrefix && token ? `${jxPrefix}${token}` : '',
          epPlayUrl: `https://m.${baseHost}/#/play/${animeId}/1/${epIndex}`,
        },
      },
    };
  });

  return {
    id: animeId ? hash(`${sourceId}:${animeId}`) : '',
    mode: 'video',
    url: animeId ? `https://www.${baseHost}/detail/${animeId}` : undefined,
    title: video.name || '',
    description: video.intro_clean || video.intro || '',
    cover: video.cover || undefined,
    tags: buildPostTags(video),
    items,
  };
};

// Agent: 单集播放解析器（zj 纯 HTTP 秒出；vip 同源 onEval 提取直链，失败自动降级 onRequest）
export const entryPlay = async ({ baseHost, params }) => {
  const referer = `https://m.${baseHost}/`;
  const playerUrl = String(params.playerUrl || '').trim();
  const fallbackUrl = String(params.epPlayUrl || '').trim();
  const isVip = params.isVip === true || playerUrl.includes('yyds.');

  if (!isVip && playerUrl) {
    const zjUrl = await extractZjVurl(playerUrl, referer);
    if (zjUrl) {
      console.info(`[AGE] entryPlay resolved zj (${params.playlist || 'zj'})`);
      return { type: 'video', data: [zjUrl] };
    }
  }

  const targetUrl = playerUrl || fallbackUrl;
  if (!targetUrl) throw new Error('缺少可用播放解析地址');

  if (typeof onEval === 'function' && playerUrl) {
    const vipUrl = await resolveVipUrl(playerUrl, referer);
    if (vipUrl) {
      console.info(`[AGE] entryPlay resolved vip (${params.playlist || 'vip'})`);
      return { type: 'video', data: [vipUrl] };
    }
  }

  const fallbackSrc = await onRequest(fallbackUrl || targetUrl, MEDIA_MATCHES);
  if (fallbackSrc) return { type: 'video', data: [fallbackSrc] };

  throw new Error('未能获取到可用播放流地址');
};
