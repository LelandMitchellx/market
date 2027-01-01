// Agent: ASMR1 (asmr.one) 规则源（热门 POST 修复、多维高级检索、流畅 M4A 优先流、全路径目录树、跨目录多格式字幕匹配与单链完整元数据）
export default {
  id: 'asmr.one',
  baseHost: 'asmr.one',
  name: 'ASMR1',
  hosts: ['api.asmr-200.com', 'api.asmr-100.com', 'api.asmr-300.com', 'api.asmr.one'],
  mode: 'audio',
  postPatterns: ['^/work/(?:RJ)?\\d+', '^/api/(?:work|tracks)/\\d+'],
  tags: ['ASMR'],
  nsfw: true,
};

const PAGE_SIZE = 20;
const SUBTITLE_EXT_PRIORITY = { vtt: 3, lrc: 2, srt: 1 };
const AUDIO_EXT_RE = /\.(?:wav|mp3|flac|m4a|ogg|aac|opus|wma)$/i;
const SUBTITLE_EXT_RE = /\.(vtt|lrc|srt)$/i;

const fetchJson = async (url, init) => {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`ASMR1 请求失败 (${res.status}): ${url}`);
  return res.json();
};

const toList = (value) => (Array.isArray(value) ? value : (value != null && value !== '' ? [value] : []));

const formatRjCode = (item) => {
  const sourceId = String(item?.source_id || '').trim();
  if (sourceId) return sourceId;
  const id = String(item?.id || '').trim();
  return id ? `RJ${id.padStart(8, '0')}` : '';
};

const extractWorkId = (params) => {
  const direct = String(params?.id || '').trim().replace(/^RJ/i, '');
  if (/^\d+$/.test(direct)) return String(Number(direct));
  const raw = String(params?.url || params?.link || '').trim();
  const matched = raw.match(/\/(?:work|api\/(?:work|tracks))\/(?:RJ)?(\d+)/i);
  return matched ? String(Number(matched[1])) : '';
};

const formatDuration = (seconds) => {
  const total = Math.floor(Number(seconds) || 0);
  if (total <= 0) return '';
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
};

const resolveTagName = (tag) => String(tag?.i18n?.['zh-cn']?.name || tag?.name || '').trim();

const rewriteApiUrl = (rawUrl, origin) => {
  const clean = String(rawUrl || '').trim();
  if (!clean) return '';
  if (clean.startsWith('/')) return `${origin}${clean}`;
  return /:\/\/api\.asmr[^/]*\//i.test(clean) ? rewriteHost(clean, origin) : clean;
};

const resolveCover = (item, origin, type = 'main') => {
  const raw = item?.mainCoverUrl || item?.samCoverUrl || item?.thumbnailCoverUrl;
  if (raw) return rewriteApiUrl(raw, origin);
  return item?.id ? `${origin}/api/cover/${item.id}.jpg?type=${type}` : undefined;
};

const buildDescription = (item) => {
  const parts = [];
  const rjCode = formatRjCode(item);
  if (rjCode) parts.push(rjCode);
  if (item?.release) parts.push(`发售 ${item.release}`);
  const duration = formatDuration(item?.duration);
  if (duration) parts.push(`时长 ${duration}`);
  if (Number(item?.rate_average_2dp) > 0) {
    const count = Number(item?.rate_count) > 0 ? ` (${item.rate_count}评)` : '';
    parts.push(`评分 ★${item.rate_average_2dp}${count}`);
  }
  if (Number(item?.dl_count) > 0) parts.push(`销量 ${item.dl_count}`);
  const vas = (item?.vas || []).map((v) => String(v?.name || '').trim()).filter(Boolean);
  if (vas.length) parts.push(`CV: ${vas.join(' / ')}`);
  if (item?.has_subtitle) parts.push('含字幕');
  return parts.join(' · ') || undefined;
};

const mapWorkCard = (item, { sourceId, baseHost, origin, includeAction = true }) => {
  const workId = String(item?.id || '').trim();
  const rjCode = formatRjCode(item);
  const circleName = String(item?.circle?.name || item?.name || '').trim();
  const duration = formatDuration(item?.duration);
  const rating = Number(item?.rate_average_2dp) > 0 ? `★${item.rate_average_2dp}` : '';

  const tags = [];
  const seen = new Set();
  const pushTag = (entry) => {
    const name = typeof entry === 'string' ? entry.trim() : String(entry?.name || '').trim();
    if (!name || seen.has(name)) return;
    seen.add(name);
    tags.push(entry);
  };

  if (rjCode) pushTag({ name: rjCode, params: { word: rjCode } });
  if (item?.has_subtitle) pushTag({ name: '字幕', params: { subtitle: '1' } });
  if (includeAction && duration) pushTag(duration);
  if (includeAction && rating) pushTag(rating);
  for (const va of item?.vas || []) {
    const vaName = String(va?.name || '').trim();
    if (vaName) pushTag({ name: `CV:${vaName}`, params: { va: vaName } });
  }
  for (const tag of item?.tags || []) {
    const tagName = resolveTagName(tag);
    if (tagName) pushTag({ name: tagName, params: { tag: tagName } });
  }

  return {
    id: workId ? hash(`${sourceId}:${workId}`) : '',
    mode: 'audio',
    url: rjCode ? `https://${baseHost}/work/${rjCode}` : `${origin}/work/${workId}`,
    cover: resolveCover(item, origin),
    title: String(item?.title || rjCode).trim(),
    description: buildDescription(item),
    author: circleName ? { name: circleName, params: { circle: circleName } } : undefined,
    tags,
    ...(includeAction && workId
      ? { action: { sourceId, entry: 'entryPost', params: { id: workId, url: `${origin}/api/tracks/${workId}` } } }
      : {}),
  };
};

// Agent: 归一化音轨/字幕基名（去掉音频及字幕后缀并转小写，用于同目录优先 + 跨目录兜底匹配）
const normalizeStem = (filename) => String(filename || '')
  .trim()
  .replace(SUBTITLE_EXT_RE, '')
  .replace(AUDIO_EXT_RE, '')
  .toLowerCase();

const subtitlePriority = (filename) => {
  const ext = String(filename || '').match(SUBTITLE_EXT_RE)?.[1]?.toLowerCase() || '';
  return SUBTITLE_EXT_PRIORITY[ext] || 0;
};

const pickBetterSubtitle = (current, candidate) => {
  if (!candidate?.url) return current;
  if (!current || candidate.priority > current.priority) return candidate;
  return current;
};

const buildSubtitleIndex = (nodes, origin, index = new Map()) => {
  for (const node of nodes || []) {
    if (!node) continue;
    if (node.type === 'folder' && Array.isArray(node.children)) {
      buildSubtitleIndex(node.children, origin, index);
      continue;
    }
    const priority = subtitlePriority(node.title);
    const url = rewriteApiUrl(node.mediaDownloadUrl || node.mediaStreamUrl, origin);
    if (!priority || !url) continue;
    const stem = normalizeStem(node.title);
    if (!stem) continue;
    index.set(stem, pickBetterSubtitle(index.get(stem), { priority, url }));
  }
  return index;
};

const findSubtitleUrl = (audioTitle, siblings, globalSubs, origin) => {
  const audioStem = normalizeStem(audioTitle);
  if (!audioStem) return undefined;

  let localBest = null;
  for (const item of siblings || []) {
    if (!item || item.type === 'audio' || item.type === 'folder') continue;
    const priority = subtitlePriority(item.title);
    if (!priority || normalizeStem(item.title) !== audioStem) continue;
    const url = rewriteApiUrl(item.mediaDownloadUrl || item.mediaStreamUrl, origin);
    if (url) localBest = pickBetterSubtitle(localBest, { priority, url });
  }
  return localBest?.url || globalSubs.get(audioStem)?.url || undefined;
};

const extractTracks = (tree, origin) => {
  if (!Array.isArray(tree)) return [];
  const globalSubs = buildSubtitleIndex(tree, origin);
  const tracks = [];

  const walk = (list, parents = []) => {
    for (const item of list || []) {
      if (!item) continue;
      if (item.type === 'folder' && Array.isArray(item.children)) {
        const folderName = String(item.title || '').trim();
        walk(item.children, folderName ? [...parents, folderName] : parents);
        continue;
      }
      if (item.type !== 'audio') continue;
      // Agent: 优先选用官方流畅高速 M4A 流，无转码流时依次回退原音质流与下载直链
      const audioUrl = rewriteApiUrl(
        item.streamLowQualityUrl || item.mediaStreamUrl || item.mediaDownloadUrl,
        origin,
      );
      if (!audioUrl) continue;

      const cleanTitle = String(item.title || '').trim().replace(AUDIO_EXT_RE, '');
      const prefix = parents.join('/');
      const trackUrl = findSubtitleUrl(item.title, list, globalSubs, origin);

      tracks.push({
        type: 'audio',
        title: prefix ? `${prefix} · ${cleanTitle}` : cleanTitle,
        data: [audioUrl],
        ...(trackUrl ? { track: trackUrl } : {}),
      });
    }
  };

  walk(tree);
  return tracks;
};

// Agent: 筛选分类配置菜单（缓存标签字典 + 单/多选语义对齐 + 语言与年龄分级）
export const entryMeta = async ({ origin }) => {
  const rawTags = await fetchJson(`${origin}/api/tags/`, { cached: true }).catch(() => []);
  const tagList = Array.isArray(rawTags) ? rawTags : [];

  const tagItems = tagList
    .filter((t) => resolveTagName(t))
    .sort((a, b) => (Number(b.count) || 0) - (Number(a.count) || 0))
    .map((t) => {
      const name = resolveTagName(t);
      return { mode: 'choice', name, params: { tag: name } };
    });

  return [
    { mode: 'radio', name: '最新', params: {} },
    { mode: 'radio', name: '热门', params: { tab: 'popular' } },
    { mode: 'radio', name: '随机', params: { order: 'random', sort: 'desc' } },

    { mode: 'line', name: '排序方式' },
    { mode: 'radio', name: '发售日', params: { order: 'release' } },
    { mode: 'radio', name: '收录日', params: { order: 'create_date' } },
    { mode: 'radio', name: '评分', params: { order: 'rate_average_2dp' } },
    { mode: 'radio', name: '销量', params: { order: 'dl_count' } },
    { mode: 'radio', name: '评论', params: { order: 'review_count' } },
    { mode: 'radio', name: '价格', params: { order: 'price' } },
    { mode: 'radio', name: 'RJ号', params: { order: 'id' } },

    { mode: 'line', name: '排序方向' },
    { mode: 'radio', name: '降序', params: { sort: 'desc' } },
    { mode: 'radio', name: '升序', params: { sort: 'asc' } },

    { mode: 'line', name: '字幕' },
    { mode: 'radio', name: '全部', params: {} },
    { mode: 'radio', name: '有字幕', params: { subtitle: '1' } },
    { mode: 'radio', name: '无字幕', params: { subtitle: '0' } },

    { mode: 'line', name: '语言' },
    { mode: 'radio', name: '全部', params: {} },
    { mode: 'radio', name: '简中', params: { lang: 'CHI_HANS' } },
    { mode: 'radio', name: '繁中', params: { lang: 'CHI_HANT' } },
    { mode: 'radio', name: '日语', params: { lang: 'JPN' } },

    { mode: 'line', name: '分级' },
    { mode: 'radio', name: '全部', params: {} },
    { mode: 'radio', name: 'R18', params: { age: 'adult' } },
    { mode: 'radio', name: 'R15', params: { age: 'r15' } },
    { mode: 'radio', name: '全年龄', params: { age: 'general' } },

    ...(tagItems.length ? [{ mode: 'line', name: '标签' }, ...tagItems] : []),
  ];
};

// Agent: 列表与高级搜索解析（组合 $tag/$va/$circle/$lang/$age；热门通道走 POST /api/recommender/popular）
export const entryList = async ({ sourceId, baseHost, origin, params }) => {
  const { tab, word, tag, tags, va, circle, lang, age, page = 1, ...filters } = params;
  const tokens = [];
  if (word && String(word).trim()) tokens.push(String(word).trim());

  for (const t of [...toList(tag), ...toList(tags)]) {
    const clean = String(t).trim();
    if (clean) tokens.push(`$tag:${clean}$`);
  }
  for (const v of toList(va)) {
    const clean = String(v).trim();
    if (clean) tokens.push(`$va:${clean}$`);
  }
  for (const c of toList(circle)) {
    const clean = String(c).trim();
    if (clean) tokens.push(`$circle:${clean}$`);
  }
  for (const l of toList(lang)) {
    const clean = String(l).trim();
    if (clean) tokens.push(`$lang:${clean}$`);
  }
  for (const a of toList(age)) {
    const clean = String(a).trim();
    if (clean) tokens.push(`$age:${clean}$`);
  }

  const queryText = tokens.join(' ').trim();
  let data;
  if (queryText) {
    const url = buildUrl(origin, `/api/search/${encodeURIComponent(queryText)}`, {
      pageSize: PAGE_SIZE,
      ...filters,
      page,
      includeTranslationWorks: 'true',
    });
    data = await fetchJson(url);
  } else if (tab === 'popular' && !filters.order) {
    const url = buildUrl(origin, '/api/recommender/popular');
    data = await fetchJson(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        keyword: ' ',
        page: Number(page) || 1,
        pageSize: PAGE_SIZE,
        subtitle: Number(filters.subtitle) === 1 ? 1 : 0,
        localSubtitledWorks: [],
        withPlaylistStatus: [],
      }),
    });
  } else {
    const url = buildUrl(origin, '/api/works', {
      pageSize: PAGE_SIZE,
      ...filters,
      page,
    });
    data = await fetchJson(url);
  }

  const works = Array.isArray(data?.works) ? data.works : (Array.isArray(data) ? data : []);
  console.info(`[ASMR1] entryList fetched ${works.length} works`);

  return works
    .filter((item) => item && item.id != null)
    .map((item) => mapWorkCard(item, { sourceId, baseHost, origin, includeAction: true }));
};

// Agent: 详情与音轨解析（支持单链 RJ/数字 ID 反查，并行拉取作品元数据与完整音轨树）
export const entryPost = async ({ sourceId, baseHost, origin, params }) => {
  const workId = extractWorkId(params);
  if (workId) {
    const [tree, work] = await Promise.all([
      fetchJson(buildUrl(origin, `/api/tracks/${workId}`)),
      fetchJson(buildUrl(origin, `/api/work/${workId}`)).catch(() => null),
    ]);
    const items = extractTracks(tree, origin);
    console.info(`[ASMR1] entryPost parsed work ${workId} (${items.length} tracks)`);
    return {
      ...(work?.id ? mapWorkCard(work, { sourceId, baseHost, origin, includeAction: false }) : { mode: 'audio' }),
      items,
    };
  }

  const fallbackUrl = rewriteApiUrl(params.url || params.link, origin);
  if (!fallbackUrl) throw new Error('ASMR1 缺少有效作品 ID 或链接');
  const tree = await fetchJson(fallbackUrl);
  return { mode: 'audio', items: extractTracks(tree, origin) };
};
