// Agent: Iwara 规则源（0-based 分页、动态分类配置、自定义高清封面、X-Version 高清令牌与多清晰度降级）
export default {
  id: 'iwara.tv',
  baseHost: 'iwara.tv',
  name: 'Iwara',
  hosts: ['api.iwara.tv', 'iwara.tv'],
  mode: 'video',
  postPatterns: ['^/video/[A-Za-z0-9]+'],
  tags: ['MMD'],
  nsfw: true,
};

const X_VERSION_SALT = 'mSvL05GfEmeEmsEYfGCnVpEjYgTJraJN';

const CATEGORY_LABELS = {
  mikumikudance: 'MMD',
  koikatsu: '恋活 (Koikatsu)',
  honey_select: 'Honey Select',
  blender: 'Blender',
  hmv: 'HMV',
  sfm: 'SFM',
  virt_a_mate: 'Virt-A-Mate',
  ai_generated: 'AI 生成',
  uncategorized: '未分类',
};

const fetchJson = async (url, { baseHost, headers = {}, cached = false } = {}) => {
  const reqHeaders = baseHost ? { 'x-site': `www.${baseHost}`, ...headers } : headers;
  const res = await fetch(url, { headers: reqHeaders, cached });
  if (!res.ok) throw new Error(`Iwara 请求失败 (${res.status}): ${url}`);
  return res.json();
};

const extractVideoId = (params) => {
  if (params?.id && /^[A-Za-z0-9]+$/.test(String(params.id))) return String(params.id);
  const raw = String(params?.url || params?.link || '').trim();
  const matched = raw.match(/\/video\/([A-Za-z0-9]+)/);
  return matched?.[1] || '';
};

const buildImageUrl = (type, file, baseHost) => {
  if (!file?.id || !file?.name) return '';
  let name = String(file.name);
  if (type !== 'original') {
    const parts = name.split('.');
    if (parts.length > 1) {
      parts[parts.length - 1] = 'jpg';
      name = parts.join('.');
    }
  }
  return `https://i.${baseHost}/image/${type}/${file.id}/${name}`;
};

const resolveCover = (video, baseHost, type = 'thumbnail') => {
  if (video?.customThumbnail?.id) {
    return buildImageUrl(type, video.customThumbnail, baseHost);
  }
  if (video?.file?.id) {
    const idx = String(video.thumbnail || 0).padStart(2, '0');
    return `https://i.${baseHost}/image/${type}/${video.file.id}/thumbnail-${idx}.jpg`;
  }
  return `https://www.${baseHost}/images/default-thumbnail.jpg`;
};

const resolveAvatar = (user, baseHost) => (
  user?.avatar?.id
    ? buildImageUrl('avatar', user.avatar, baseHost)
    : `https://www.${baseHost}/images/default-avatar.jpg`
);

const formatDuration = (seconds) => {
  const total = Number(seconds);
  if (!Number.isFinite(total) || total <= 0) return '';
  const mins = Math.floor(total / 60);
  const secs = Math.floor(total % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
};

const normalizeStreamUrl = (raw) => {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  return clean.startsWith('//') ? `https:${clean}` : clean;
};

const signFileVersion = (fileUrl, fallbackFileId = '') => {
  const parsed = new URL(fileUrl);
  const expires = parsed.searchParams.get('expires') || '';
  const segments = parsed.pathname.split('/').filter(Boolean);
  const fileId = segments[segments.length - 1] || fallbackFileId || '';
  return hash(`${fileId}_${expires}_${X_VERSION_SALT}`, 'sha-1');
};

const pickBestSource = (sources) => {
  if (!Array.isArray(sources)) return null;
  const playable = sources.filter((item) => item?.name && item.name !== 'preview' && item?.src?.view);
  if (!playable.length) return null;
  playable.sort((a, b) => {
    if (a.name === 'Source') return -1;
    if (b.name === 'Source') return 1;
    return (parseInt(b.name, 10) || 0) - (parseInt(a.name, 10) || 0);
  });
  return playable[0];
};

const mapVideoCard = (video, { sourceId, baseHost, apiOrigin, coverType = 'thumbnail', includeAction = true }) => {
  const videoId = String(video?.id || '').trim();
  const webUrl = `https://www.${baseHost}/video/${videoId}`;
  const authorName = String(video?.user?.name || '').trim();
  const duration = formatDuration(video?.file?.duration);
  const tagItems = (video?.tags || [])
    .filter((t) => t?.id)
    .map((t) => ({ name: CATEGORY_LABELS[t.id] || t.id, params: { tags: t.id, sort: 'date' } }));

  return {
    id: videoId ? hash(`${sourceId}:${videoId}`) : '',
    mode: 'video',
    url: webUrl,
    cover: resolveCover(video, baseHost, coverType),
    title: String(video?.title || '').trim(),
    description: video?.body ? String(video.body).trim() : undefined,
    author: authorName
      ? { name: authorName, params: video.user?.id ? { user: video.user.id } : { word: authorName } }
      : undefined,
    avatar: resolveAvatar(video?.user, baseHost),
    tags: includeAction && duration ? [duration, ...tagItems] : tagItems,
    ...(includeAction
      ? { action: { sourceId, entry: 'entryPost', params: { id: videoId, url: `${apiOrigin}/video/${videoId}` } } }
      : {}),
  };
};

export const entryMeta = async ({ baseHost }) => {
  const apiOrigin = `https://api.${baseHost}`;
  const currentYear = new Date().getFullYear();
  const years = Array.from({ length: 6 }, (_, i) => String(currentYear - i));

  let categories = [];
  try {
    const cfg = await fetchJson(`${apiOrigin}/config`, { baseHost, cached: true });
    if (Array.isArray(cfg?.categories)) {
      categories = cfg.categories
        .filter((c) => c?.id)
        .map((c) => ({
          mode: 'choice',
          name: CATEGORY_LABELS[c.id] || c.id,
          params: { tags: c.id },
        }));
    }
  } catch (_) {}

  return [
    { mode: 'radio', name: '热门', params: { sort: 'trending' } },
    { mode: 'radio', name: '最新', params: { sort: 'date' } },
    { mode: 'radio', name: '榜单', params: { sort: 'popularity' } },
    { mode: 'radio', name: '浏览', params: { sort: 'views' } },
    { mode: 'radio', name: '点赞', params: { sort: 'likes' } },
    { mode: 'line', name: '内容分级' },
    { mode: 'radio', name: '全部', params: {} },
    { mode: 'radio', name: 'R18', params: { rating: 'ecchi' } },
    { mode: 'radio', name: '全年龄', params: { rating: 'general' } },
    ...(categories.length ? [{ mode: 'line', name: '作品分类' }, ...categories] : []),
    { mode: 'line', name: '发布年份' },
    { mode: 'radio', name: '全部年份', params: {} },
    ...years.map((y) => ({ mode: 'radio', name: y, params: { date: y } })),
  ];
};

export const entryList = async ({ sourceId, baseHost, params }) => {
  const apiOrigin = `https://api.${baseHost}`;
  const { word, page: rawPage = 1, tags: rawTags, ...rest } = params;
  const page = Math.max(0, Number(rawPage) - 1);
  // Agent: Iwara API 多标签查询要求逗号拼接（tags=a,b），而非重复键展开
  const tags = Array.isArray(rawTags)
    ? rawTags.map((t) => String(t).trim()).filter(Boolean).join(',')
    : rawTags;
  const filters = tags ? { ...rest, tags } : rest;

  const url = word
    ? buildUrl(apiOrigin, '/search', { type: 'videos', sort: 'relevance', ...filters, query: word, page })
    : buildUrl(apiOrigin, '/videos', { rating: 'all', sort: 'trending', ...filters, page });

  const data = await fetchJson(url, { baseHost });
  const list = Array.isArray(data?.results) ? data.results : (Array.isArray(data) ? data : []);
  return list
    .filter((item) => item && item.file && !item.embedUrl && item.status === 'active')
    .map((video) => mapVideoCard(video, { sourceId, baseHost, apiOrigin, coverType: 'thumbnail', includeAction: true }));
};

export const entryPost = async ({ sourceId, baseHost, params }) => {
  const apiOrigin = `https://api.${baseHost}`;
  const videoId = extractVideoId(params);
  const targetUrl = videoId
    ? `${apiOrigin}/video/${videoId}`
    : rewriteHost(params.url || params.link, apiOrigin);

  const data = await fetchJson(targetUrl, { baseHost });
  const card = mapVideoCard(data, {
    sourceId,
    baseHost,
    apiOrigin,
    coverType: data?.customThumbnail?.id ? 'original' : 'thumbnail',
    includeAction: false,
  });

  if (!data?.fileUrl) {
    return { ...card, items: [] };
  }

  const xVersion = signFileVersion(data.fileUrl, data.file?.id);
  const sources = await fetchJson(data.fileUrl, { headers: { 'X-Version': xVersion } });
  const best = pickBestSource(sources);
  const streamUrl = best ? normalizeStreamUrl(best.src.view) : '';

  return {
    ...card,
    items: streamUrl
      ? [{
          type: 'video',
          title: card.title || undefined,
          cover: card.cover || undefined,
          data: [streamUrl],
        }]
      : [],
  };
};
