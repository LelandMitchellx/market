// Agent: GiriGiri爱动漫 (ani.girigirilove.com) 新版纯 JSON API 规则源（支持多维筛选、免验证码真分页搜索、新旧版单链反查与直链分集秒播）
export default {
  id: 'girigirilove.com',
  baseHost: 'girigirilove.com',
  name: 'GiriGiri爱动漫',
  hosts: ['ani.girigirilove.com', 'bg.girigirilove.com'],
  mode: 'video',
  postPatterns: ['^/detail/\\d+', '^/play/\\d+', '^/GV\\d+', '^/playGV\\d+'],
  tags: ['动漫'],
};

const PAGE_SIZE = 24;

const CHANNELS = [
  { name: '全部', value: '' },
  { name: '日番', value: '2' },
  { name: '美番', value: '3' },
  { name: '剧场版', value: '21' },
  { name: '真人番剧', value: '20' },
  { name: 'BD副音轨', value: '24' },
  { name: '演唱会&其他', value: '26' },
];

const CHANNEL_NAME_MAP = Object.fromEntries(CHANNELS.filter((c) => c.value).map((c) => [c.value, c.name]));

const SORT_OPTIONS = [
  { name: '最新', value: '' },
  { name: '最热', value: 'hits' },
  { name: '评分', value: 'score' },
];

const SEASON_ORDER = ['一月', '四月', '七月', '十月'];

const SOURCE_LABEL_MAP = {
  chs: '简中',
  cht: '繁中',
  db: '杜比',
};

const HTML_ENTITY_MAP = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

const apiOriginOf = (baseHost) => `https://m3u8.${baseHost}`;
const webOriginOf = (baseHost) => `https://ani.${baseHost}`;
const imgOriginOf = (baseHost) => `https://jpg.${baseHost}`;

const apiHeadersOf = (baseHost) => {
  const webOrigin = webOriginOf(baseHost);
  return {
    Accept: 'application/json',
    Origin: webOrigin,
    Referer: `${webOrigin}/`,
  };
};

const decodeEntities = (text) =>
  String(text || '').replace(/&(#x[0-9a-f]+|#[0-9]+|amp|lt|gt|quot|apos|nbsp);/gi, (full, entity) => {
    if (!entity.startsWith('#')) return HTML_ENTITY_MAP[entity.toLowerCase()] ?? full;
    const code = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
  });

const stripHtml = (raw) =>
  decodeEntities(
    String(raw || '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>\s*<p[^>]*>/gi, '\n\n')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

const normalizeCover = (raw, baseHost) => {
  const value = String(raw || '').trim();
  if (!value) return undefined;
  const imgOrigin = imgOriginOf(baseHost);
  if (/^\/?upload\//i.test(value)) return `${imgOrigin}/${value.replace(/^\/+/, '')}`;
  if (/^https?:\/\/jpg\.girigirilove\.net(?=\/|$)/i.test(value)) {
    return value.replace(/^https?:\/\/jpg\.girigirilove\.net/i, imgOrigin);
  }
  return value;
};

const splitTokens = (raw) => {
  const seen = new Set();
  return String(raw || '')
    .split(/[,，/]/)
    .map((s) => decodeEntities(s).trim())
    .filter((s) => s && !seen.has(s) && seen.add(s));
};

const fetchApi = async (baseHost, path, query, extra = {}) => {
  const url = buildUrl(apiOriginOf(baseHost), `/api.php/${path}`, query);
  const res = await fetch(url, {
    cloudflare: true,
    headers: apiHeadersOf(baseHost),
    ...extra,
  });
  if (!res.ok) throw new Error(`GiriGiri 请求失败 (${res.status}): ${path}`);
  const payload = await res.json();
  const code = Number(payload?.code);
  if (code !== 1 && code !== 200) {
    throw new Error(payload?.msg || `GiriGiri 接口异常 (${payload?.code ?? 'unknown'})`);
  }
  return payload.info;
};

const extractVodId = (params) => {
  const direct = String(params.id ?? params.vod_id ?? '').trim();
  if (/^\d+$/.test(direct)) return direct;
  const rawUrl = String(params.url || params.link || '').trim();
  const match = rawUrl.match(/\/(?:detail|play|GV|playGV)(\d+)/i);
  return match ? match[1] : '';
};

const formatSourceLabel = (raw) => {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '默认';
  return trimmed.replace(/chs|cht|db/gi, (token) => SOURCE_LABEL_MAP[token.toLowerCase()] ?? token);
};

// Agent: 解析 vod_play_from / vod_play_url 多线路分集直链（简中优先，保留全部有效线路与角色分线）
const parsePlayItems = (info, webOrigin) => {
  const fromList = String(info?.vod_play_from || '').split('$$$');
  const urlGroups = String(info?.vod_play_url || '').split('$$$');
  const headers = { Origin: webOrigin, Referer: `${webOrigin}/` };

  const rawSources = [];
  for (let i = 0; i < urlGroups.length; i++) {
    const groupText = String(urlGroups[i] || '').trim();
    if (!groupText) continue;
    const episodes = [];
    for (const part of groupText.split('#')) {
      const idx = part.indexOf('$');
      if (idx === -1) continue;
      const title = decodeEntities(part.slice(0, idx)).trim();
      const mediaUrl = part.slice(idx + 1).trim();
      if (!/^https?:\/\//i.test(mediaUrl)) continue;
      episodes.push({ title: title || `第${episodes.length + 1}集`, mediaUrl });
    }
    if (episodes.length === 0) continue;
    const rawName = String(fromList[i] || '').trim();
    rawSources.push({
      rawName,
      label: formatSourceLabel(rawName),
      episodes,
      order: i,
    });
  }

  if (rawSources.length === 0) return [];

  // 简中线路优先排前，其余保持原顺序
  const priorityOf = (s) => (s.label === '简中' ? 0 : s.label === '繁中' ? 1 : 2);
  rawSources.sort((a, b) => priorityOf(a) - priorityOf(b) || a.order - b.order);

  const labelTotals = new Map();
  for (const s of rawSources) {
    labelTotals.set(s.label, (labelTotals.get(s.label) || 0) + 1);
  }
  const labelCursor = new Map();
  const multiSource = rawSources.length > 1;

  const items = [];
  for (const source of rawSources) {
    const count = (labelCursor.get(source.label) || 0) + 1;
    labelCursor.set(source.label, count);
    const prefix = labelTotals.get(source.label) > 1 ? `${source.label}${count}` : source.label;
    for (const ep of source.episodes) {
      items.push({
        type: 'video',
        title: multiSource ? `${prefix} · ${ep.title}` : ep.title,
        data: [ep.mediaUrl],
        headers,
      });
    }
  }
  return items;
};

const buildRadioGroup = (title, paramKey, values) => [
  { mode: 'line', name: title },
  { mode: 'radio', name: '全部', params: {} },
  ...values.map((v) => ({
    mode: 'radio',
    name: String(v),
    params: { [paramKey]: String(v) },
  })),
];

// Agent: 筛选菜单（并发拉取官方类型/版本/原作/语言/季度/年份字典，组合频道与排序）
export const entryMeta = async ({ baseHost }) => {
  const [tagOptions, areaInfo, yearInfo] = await Promise.all([
    fetchApi(baseHost, 'Vod/getAllTagOption', undefined, { cached: true }),
    fetchApi(baseHost, 'Vod/get_area', { type_id_1: '0' }, { cached: true }),
    fetchApi(baseHost, 'Vod/get_year', { type_id_1: '0' }, { cached: true }),
  ]);

  const classes = Array.isArray(tagOptions?.vod_class) ? tagOptions.vod_class : [];
  const versions = Array.isArray(tagOptions?.vod_version) ? tagOptions.vod_version : [];
  const states = Array.isArray(tagOptions?.vod_state) ? tagOptions.vod_state : [];
  const langs = Array.isArray(tagOptions?.vod_lang) ? tagOptions.vod_lang : [];

  const rawAreas = Array.isArray(areaInfo?.rows) ? areaInfo.rows : [];
  const areas = [...rawAreas].sort((a, b) => {
    const ia = SEASON_ORDER.indexOf(a);
    const ib = SEASON_ORDER.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });

  const rawYears = Array.isArray(yearInfo?.rows) ? yearInfo.rows : [];
  const years = [...rawYears].reverse();

  return [
    { mode: 'line', name: '频道' },
    ...CHANNELS.map((c) => ({
      mode: 'radio',
      name: c.name,
      params: c.value ? { type_id: c.value } : {},
    })),
    { mode: 'line', name: '排序' },
    ...SORT_OPTIONS.map((s) => ({
      mode: 'radio',
      name: s.name,
      params: s.value ? { orderby: s.value } : {},
    })),
    ...buildRadioGroup('类型', 'vod_class', classes),
    ...buildRadioGroup('季度', 'vod_area', areas),
    ...buildRadioGroup('年份', 'vod_year', years),
    ...buildRadioGroup('版本', 'vod_version', versions),
    ...buildRadioGroup('原作', 'vod_state', states),
    ...buildRadioGroup('语言', 'vod_lang', langs),
  ];
};

// Agent: 列表、筛选与免验证码真分页搜索（统一走 Vod/get_list）
export const entryList = async ({ baseHost, sourceId, params }) => {
  const page = Math.max(1, Number(params.page) || 1);
  const offset = (page - 1) * PAGE_SIZE;
  const word = String(params.word || '').trim();
  const webOrigin = webOriginOf(baseHost);

  const query = word
    ? {
        offset,
        limit: PAGE_SIZE,
        vod_name: word,
      }
    : {
        type_id: params.type_id || undefined,
        offset,
        limit: PAGE_SIZE,
        orderby: params.orderby || '',
        vod_class: params.vod_class || '',
        vod_area: params.vod_area || '',
        vod_year: params.vod_year || '',
        vod_version: params.vod_version || '',
        vod_state: params.vod_state || '',
        vod_lang: params.vod_lang || '',
        vod_weekday: params.vod_weekday || '',
        vod_tag: params.vod_tag || '',
      };

  const info = await fetchApi(baseHost, 'Vod/get_list', query);
  const rows = Array.isArray(info?.rows) ? info.rows : [];
  const total = Number(info?.total) || 0;
  console.info(`[GiriGiri] entryList page=${page} fetched=${rows.length}/${total}`);
  if (rows.length === 0 || (total > 0 && offset >= total)) return [];

  return rows.map((item) => {
    const id = item.vod_id;
    const detailUrl = `${webOrigin}/detail/${id}`;
    const score = String(item.vod_score || '').trim();
    const remarks = decodeEntities(item.vod_remarks || '').trim();
    const year = String(item.vod_year || '').trim();
    const area = String(item.vod_area || '').trim();

    const tags = [
      remarks || null,
      score && score !== '0.0' && score !== '0' ? `★ ${score}` : null,
      year ? { name: `${year}年`, params: { vod_year: year } } : null,
      area ? { name: area, params: { vod_area: area } } : null,
    ].filter(Boolean);

    return {
      id: hash(`${sourceId}:${id}`),
      title: decodeEntities(item.vod_name || '').trim(),
      cover: normalizeCover(item.vod_pic || item.vod_pic_thumb, baseHost),
      url: detailUrl,
      mode: 'video',
      description: decodeEntities(item.vod_blurb || '').trim() || undefined,
      tags,
      action: {
        sourceId,
        entry: 'entryPost',
        params: { id, url: detailUrl },
      },
    };
  });
};

// Agent: 详情解析与全量播放直链提取（兼容新版 /detail/、/play/ 与旧版 /GV、/playGV 链接反查）
export const entryPost = async ({ baseHost, sourceId, params }) => {
  const vodId = extractVodId(params);
  if (!vodId) throw new Error('GiriGiri 详情缺少有效 vod_id');

  const info = await fetchApi(baseHost, 'Vod/get_detail', { vod_id: vodId });
  if (!info || !info.vod_id) throw new Error(`GiriGiri 未找到番剧 (${vodId})`);

  const webOrigin = webOriginOf(baseHost);
  const id = info.vod_id;
  const title = decodeEntities(info.vod_name || '').trim();
  const description = stripHtml(info.vod_content) || decodeEntities(info.vod_blurb || '').trim();
  const director = decodeEntities(info.vod_director || '').trim();
  const score = String(info.vod_score || '').trim();
  const remarks = decodeEntities(info.vod_remarks || '').trim();
  const typeId = info.type_id ? String(info.type_id) : '';
  const channelName = CHANNEL_NAME_MAP[typeId];

  const tags = [
    channelName ? { name: channelName, params: { type_id: typeId } } : null,
    ...splitTokens(info.vod_class).map((c) => ({ name: c, params: { vod_class: c } })),
    info.vod_year ? { name: `${info.vod_year}年`, params: { vod_year: String(info.vod_year) } } : null,
    info.vod_area ? { name: String(info.vod_area), params: { vod_area: String(info.vod_area) } } : null,
    info.vod_version ? { name: String(info.vod_version), params: { vod_version: String(info.vod_version) } } : null,
    info.vod_state ? { name: String(info.vod_state), params: { vod_state: String(info.vod_state) } } : null,
    info.vod_lang ? { name: String(info.vod_lang), params: { vod_lang: String(info.vod_lang) } } : null,
    score && score !== '0.0' && score !== '0' ? `★ ${score}` : null,
    remarks || null,
  ].filter(Boolean);

  const items = parsePlayItems(info, webOrigin);
  console.info(`[GiriGiri] entryPost parsed [${title}] (${id}), items=${items.length}`);

  return {
    id: hash(`${sourceId}:${id}`),
    mode: 'video',
    url: `${webOrigin}/detail/${id}`,
    title,
    description: description || undefined,
    cover: normalizeCover(info.vod_pic || info.vod_pic_thumb, baseHost),
    author: director || undefined,
    tags,
    items,
  };
};
