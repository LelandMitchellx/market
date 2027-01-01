const { match } = await import('https://gcore.jsdelivr.net/npm/ts-pattern/dist/index.js');

// Agent: ASMRHoney（asmrhoney.com）静态 JSON 音视频双模规则源：
// 零过盾直连 /data/{clips-meta,clips-page-*,clips,audio,streamers,triggers}.json，
// 默认视频列表走轻量分页 JSON 秒开，筛选/搜索切全量缓存索引 clips.json；
// 视频详情同时提供原画 MP4 与 background.m4a 纯音频双播放线路，音频专区支持 15 张专辑与 227 首单曲。
const CDN_ORIGIN = 'https://cdn.asmrhoney.com';
const FILTER_PAGE_SIZE = 24;
const TRIGGER_INITIAL_LIMIT = 18;

const SECTION_ITEMS = [
  { name: '全部视频', section: 'video' },
  { name: '音频专辑', section: 'audio_album' },
  { name: '音频单曲', section: 'audio_track' },
];

const LANG_ITEMS = [
  { name: '全部语言', lang: '' },
  { name: '中文', lang: 'zh' },
  { name: '日文', lang: 'ja' },
  { name: '英文', lang: 'en' },
  { name: '韩文', lang: 'ko' },
  { name: '混合', lang: 'mixed' },
];

const LANG_LABEL = {
  zh: '中文',
  ja: '日文',
  en: '英文',
  ko: '韩文',
  mixed: '混合',
};

export default {
  id: 'asmrhoney.com',
  baseHost: 'asmrhoney.com',
  name: 'ASMRHoney',
  hosts: ['asmrhoney.com'],
  mode: 'video',
  postPatterns: ['^/clip/[^/]+/?$', '^/audio/(?:album/)?[^/]+/?$'],
  tags: ['ASMR'],
  nsfw: true,
};

const cleanText = (value) => String(value || '').replace(/\s+/g, ' ').trim();

const formatDuration = (seconds) => {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  if (!total) return '';
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
};

const formatDate = (raw) => {
  const text = cleanText(raw);
  return text ? text.slice(0, 10) : '';
};

const resolveAssetUrl = (raw, origin) => {
  const text = cleanText(raw);
  if (!text) return undefined;
  if (/^https?:\/\//i.test(text)) return text;
  if (text.startsWith('//')) return `https:${text}`;
  return text.startsWith('/') ? `${origin}${text}` : `${origin}/${text}`;
};

const mediaHeaders = (origin) => ({
  Referer: `${origin}/`,
});

const clipIdForPageSlug = (pageSlug) => {
  const m = /^yeonchu-(0[1-9]|[1-7]\d|8[0-4])$/.exec(String(pageSlug || ''));
  if (!m) return String(pageSlug || '');
  const n = Number(m[1]);
  return n <= 60 ? `yeonchu-early-${m[1]}` : `yeonchu-${String(n - 60).padStart(2, '0')}`;
};

const pageSlugForClipId = (clipId) => {
  const original = /^yeonchu-(0[1-9]|1\d|2[0-4])$/.exec(String(clipId || ''));
  if (original) return `yeonchu-${Number(original[1]) + 60}`;
  const early = /^yeonchu-early-(0[1-9]|[1-5]\d|60)$/.exec(String(clipId || ''));
  return early ? `yeonchu-${early[1]}` : String(clipId || '');
};

const fetchJson = async (url, cached = true) => {
  const res = await fetch(url, { cached });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`);
  return JSON.parse(await res.text());
};

const loadTriggers = async (origin) => {
  const data = await fetchJson(`${origin}/data/triggers.json`, true).catch(() => ({}));
  return Array.isArray(data?.triggers) ? data.triggers : [];
};

const loadTriggerMap = async (origin) => {
  const list = await loadTriggers(origin);
  const map = new Map();
  for (const item of list) {
    if (!item?.slug) continue;
    map.set(item.slug, cleanText(item.label_zh || item.label_en || item.slug));
  }
  return map;
};

const loadStreamerMap = async (origin) => {
  const data = await fetchJson(`${origin}/data/streamers.json`, true).catch(() => ({}));
  const list = Array.isArray(data?.streamers) ? data.streamers : [];
  const map = new Map();
  for (const item of list) {
    if (!item?.slug) continue;
    map.set(item.slug, {
      name: cleanText(item.displayName || item.name || item.slug),
      avatar: resolveAssetUrl(item.avatarUrl, origin),
    });
  }
  return map;
};

const loadAudioData = async (origin) => {
  const data = await fetchJson(`${origin}/data/audio.json`, true);
  return {
    albums: Array.isArray(data?.albums) ? data.albums : [],
    tracks: Array.isArray(data?.tracks) ? data.tracks : [],
  };
};

const loadAllClips = async (origin) => {
  const data = await fetchJson(`${origin}/data/clips.json`, true);
  return Array.isArray(data?.clips) ? data.clips : [];
};

const buildFilterValue = (input) => {
  if (Array.isArray(input)) {
    return [...new Set(input.map((v) => cleanText(v)).filter(Boolean))];
  }
  const single = cleanText(input);
  return single ? [single] : [];
};

const buildClipCover = (clip) => {
  const raw = cleanText(clip?.coverUrl);
  if (raw) return raw;
  return clip?.slug ? `${CDN_ORIGIN}/clips/${clip.slug}/cover.jpg` : undefined;
};

const resolveCreator = (slug, streamerMap) => {
  const key = cleanText(slug);
  if (!key) return { name: '', avatar: undefined };
  return streamerMap.get(key) || { name: key, avatar: undefined };
};

const buildAuthorTag = (creatorSlug, creatorName, section = 'video') => {
  if (!creatorSlug || !creatorName) return undefined;
  return {
    name: creatorName,
    params: section === 'video' ? { creator: creatorSlug } : { section: 'video', creator: creatorSlug },
  };
};

const mapClipCard = (clip, { origin, sourceId, triggerMap, streamerMap }) => {
  if (!clip?.slug || (clip.status && clip.status !== 'published')) return null;
  const pageSlug = pageSlugForClipId(clip.slug);
  const url = `${origin}/clip/${encodeURIComponent(pageSlug)}/`;
  const title = cleanText(clip.title || clip.title_en || clip.slug);
  const creatorSlug = cleanText(clip.creator);
  const creator = resolveCreator(creatorSlug, streamerMap);
  const duration = formatDuration(clip.duration);
  const date = formatDate(clip.publishedAt);
  const langLabel = LANG_LABEL[clip.language] || '';

  const tags = [];
  if (duration) tags.push(duration);
  if (date) tags.push(date);
  if (langLabel) tags.push({ name: langLabel, params: { lang: clip.language } });
  for (const slug of (Array.isArray(clip.tags) ? clip.tags : []).slice(0, 2)) {
    tags.push({ name: triggerMap.get(slug) || slug, params: { tag: slug } });
  }

  return {
    id: hash(`${sourceId}:clip:${clip.slug}`),
    mode: clip.audioOnly ? 'audio' : 'video',
    title,
    url,
    cover: buildClipCover(clip),
    author: buildAuthorTag(creatorSlug, creator.name),
    avatar: creator.avatar,
    tags,
    action: {
      sourceId,
      entry: 'entryPost',
      params: { kind: 'clip', slug: clip.slug, url },
    },
  };
};

const mapAlbumCard = (album, { origin, sourceId, streamerMap }) => {
  if (!album?.slug || (album.status && album.status !== 'published')) return null;
  const url = `${origin}/audio/album/${encodeURIComponent(album.slug)}/`;
  const title = cleanText(album.title || album.title_en || album.slug);
  const creatorSlug = cleanText(album.creator);
  const creator = resolveCreator(creatorSlug, streamerMap);
  const duration = formatDuration(album.totalDuration);
  const trackText = album.trackCount ? `${album.trackCount} 轨` : '';
  const date = formatDate(album.publishedAt);
  const tags = ['专辑', trackText, duration, date].filter(Boolean);

  return {
    id: hash(`${sourceId}:album:${album.slug}`),
    mode: 'audio',
    title,
    url,
    cover: cleanText(album.coverUrl) || `${CDN_ORIGIN}/audio-albums/${album.slug}/cover.jpg`,
    author: buildAuthorTag(creatorSlug, creator.name, 'audio_album'),
    avatar: creator.avatar,
    tags,
    action: {
      sourceId,
      entry: 'entryPost',
      params: { kind: 'audio_album', slug: album.slug, url },
    },
  };
};

const mapTrackCard = (track, { origin, sourceId, streamerMap }) => {
  if (!track?.slug || (track.status && track.status !== 'published')) return null;
  const url = `${origin}/audio/${encodeURIComponent(track.slug)}/`;
  const title = cleanText(track.title || track.title_en || track.originalTitle || track.slug);
  const creatorSlug = cleanText(track.creator);
  const creator = resolveCreator(creatorSlug, streamerMap);
  const duration = formatDuration(track.duration);
  const ext = cleanText(track.format).toUpperCase();
  const date = formatDate(track.publishedAt);
  const tags = [duration, ext, date].filter(Boolean);

  return {
    id: hash(`${sourceId}:track:${track.slug}`),
    mode: 'audio',
    title,
    url,
    cover: cleanText(track.coverUrl) || undefined,
    author: buildAuthorTag(creatorSlug, creator.name, 'audio_track'),
    avatar: creator.avatar,
    tags,
    action: {
      sourceId,
      entry: 'entryPost',
      params: { kind: 'audio_track', slug: track.slug, url },
    },
  };
};

const matchKeyword = (fields, keyword) => {
  const q = keyword.toLowerCase();
  return fields.some((field) => String(field || '').toLowerCase().includes(q));
};

const slicePage = (items, page, pageSize = FILTER_PAGE_SIZE) => {
  const start = (page - 1) * pageSize;
  return items.slice(start, start + pageSize);
};

const buildTriggerItems = (triggers) =>
  triggers
    .filter((item) => item?.slug)
    .map((item) => ({
      mode: 'checkbox',
      name: cleanText(item.label_zh || item.label_en || item.slug),
      params: { tag: item.slug },
    }));

const buildMoreButton = (offset, total) => ({
  mode: 'more',
  name: `加载更多 (${offset}/${total})`,
  params: { moreOffset: offset },
});

const parseRouteFromUrl = (rawUrl) => {
  const text = cleanText(rawUrl);
  if (!text) return null;
  try {
    const pathname = new URL(text).pathname;
    const albumMatch = pathname.match(/^\/audio\/album\/([^/]+)\/?$/i);
    if (albumMatch) return { kind: 'audio_album', slug: decodeURIComponent(albumMatch[1]) };
    const trackMatch = pathname.match(/^\/audio\/([^/]+)\/?$/i);
    if (trackMatch) return { kind: 'audio_track', slug: decodeURIComponent(trackMatch[1]) };
    const clipMatch = pathname.match(/^\/clip\/([^/]+)\/?$/i);
    if (clipMatch) return { kind: 'clip', slug: clipIdForPageSlug(decodeURIComponent(clipMatch[1])) };
  } catch {
    return null;
  }
  return null;
};

export const entryMeta = async ({ origin }) => {
  const triggers = await loadTriggers(origin);
  const items = [
    { mode: 'line', name: '分区' },
    ...SECTION_ITEMS.map((item, idx) => ({
      mode: 'radio',
      name: item.name,
      params: idx === 0 ? {} : { section: item.section },
    })),
    { mode: 'line', name: '语言' },
    ...LANG_ITEMS.map((item, idx) => ({
      mode: 'radio',
      name: item.name,
      params: idx === 0 ? {} : { lang: item.lang },
    })),
  ];

  const triggerFilters = buildTriggerItems(triggers);
  if (triggerFilters.length) {
    items.push({ mode: 'line', name: '触发音' });
    items.push(...triggerFilters.slice(0, TRIGGER_INITIAL_LIMIT));
    if (triggerFilters.length > TRIGGER_INITIAL_LIMIT) {
      items.push(buildMoreButton(TRIGGER_INITIAL_LIMIT, triggerFilters.length));
    }
  }
  return items;
};

export const entryMetaMore = async ({ origin, params = {} }) => {
  const offset = Math.max(0, Number(params.moreOffset) || TRIGGER_INITIAL_LIMIT);
  const triggers = buildTriggerItems(await loadTriggers(origin));
  return triggers.slice(offset);
};

export const entryList = async ({ origin, sourceId, params = {} }) => {
  const page = Math.max(1, Number(params.page) || 1);
  const section = cleanText(params.section) || 'video';
  const lang = cleanText(params.lang);
  const creator = cleanText(params.creator);
  const word = cleanText(params.word);
  const tags = buildFilterValue(params.tag);
  const hasFilter = Boolean(lang || creator || word || tags.length);

  const [triggerMap, streamerMap] = await Promise.all([
    loadTriggerMap(origin),
    loadStreamerMap(origin),
  ]);

  return match({ section, hasFilter })
    .with({ section: 'audio_album' }, async () => {
      const { albums } = await loadAudioData(origin);
      const filtered = word
        ? albums.filter((album) =>
            matchKeyword([album.title, album.title_en, album.slug, album.creator, resolveCreator(album.creator, streamerMap).name], word),
          )
        : albums;
      return slicePage(filtered, page)
        .map((album) => mapAlbumCard(album, { origin, sourceId, streamerMap }))
        .filter(Boolean);
    })
    .with({ section: 'audio_track' }, async () => {
      const { tracks } = await loadAudioData(origin);
      const standalone = tracks.filter((track) => !track.albumSlug);
      const filtered = word
        ? standalone.filter((track) =>
            matchKeyword([track.title, track.title_en, track.originalTitle, track.slug, track.creator, resolveCreator(track.creator, streamerMap).name], word),
          )
        : standalone;
      return slicePage(filtered, page)
        .map((track) => mapTrackCard(track, { origin, sourceId, streamerMap }))
        .filter(Boolean);
    })
    .with({ hasFilter: false }, async () => {
      const meta = await fetchJson(`${origin}/data/clips-meta.json`, true).catch(() => null);
      const maxPage = Number(meta?.pages) || 0;
      if (maxPage > 0 && page > maxPage) return [];
      const data = await fetchJson(`${origin}/data/clips-page-${page}.json`, false);
      const clips = Array.isArray(data?.clips) ? data.clips : [];
      return clips
        .map((clip) => mapClipCard(clip, { origin, sourceId, triggerMap, streamerMap }))
        .filter(Boolean);
    })
    .otherwise(async () => {
      const clips = await loadAllClips(origin);
      const filtered = clips.filter((clip) => {
        if (!clip?.slug || (clip.status && clip.status !== 'published')) return false;
        if (lang && clip.language !== lang) return false;
        if (creator && clip.creator !== creator) return false;
        if (tags.length) {
          const clipTags = Array.isArray(clip.tags) ? clip.tags : [];
          if (!tags.every((t) => clipTags.includes(t))) return false;
        }
        if (word) {
          const matched = matchKeyword(
            [clip.title, clip.title_en, clip.title_ja, clip.title_ko, clip.slug, clip.creator, resolveCreator(clip.creator, streamerMap).name],
            word,
          );
          if (!matched) return false;
        }
        return true;
      });
      return slicePage(filtered, page)
        .map((clip) => mapClipCard(clip, { origin, sourceId, triggerMap, streamerMap }))
        .filter(Boolean);
    });
};

const buildClipPlayItems = (clip, origin) => {
  const headers = mediaHeaders(origin);
  const items = [];
  const videoUrl = cleanText(clip.videoUrl) || `${CDN_ORIGIN}/clips/${clip.slug}/video.mp4`;
  const audioUrl = cleanText(clip.backgroundAudioUrl) || `${CDN_ORIGIN}/clips/${clip.slug}/background.m4a`;
  if (!clip.audioOnly && videoUrl) {
    items.push({
      type: 'video',
      title: '视频直链 (MP4)',
      data: [videoUrl],
      headers,
    });
  }
  if (audioUrl) {
    items.push({
      type: 'audio',
      title: clip.audioOnly ? '音频直链 (M4A)' : '纯音频 (M4A)',
      data: [audioUrl],
      headers,
    });
  }
  return items;
};

const loadClipDetail = async (origin, slug) => {
  const allClips = await loadAllClips(origin);
  const found = allClips.find((item) => item?.slug === slug);
  if (found) return found;
  const pageSlug = pageSlugForClipId(slug);
  return {
    slug,
    title: pageSlug,
    videoUrl: `${CDN_ORIGIN}/clips/${slug}/video.mp4`,
    backgroundAudioUrl: `${CDN_ORIGIN}/clips/${slug}/background.m4a`,
    coverUrl: `${CDN_ORIGIN}/clips/${slug}/cover.jpg`,
    tags: [],
  };
};

export const entryPost = async ({ origin, sourceId, params = {} }) => {
  const route = params.kind && params.slug
    ? { kind: cleanText(params.kind), slug: cleanText(params.slug) }
    : parseRouteFromUrl(params.url || params.link);

  if (!route?.slug) throw new Error('缺少资源标识');

  const [triggerMap, streamerMap] = await Promise.all([
    loadTriggerMap(origin),
    loadStreamerMap(origin),
  ]);

  if (route.kind === 'audio_album') {
    const { albums, tracks } = await loadAudioData(origin);
    const album = albums.find((item) => item?.slug === route.slug);
    if (!album) throw new Error(`未找到音频专辑: ${route.slug}`);

    const albumTracks = tracks
      .filter((track) => track?.albumSlug === route.slug && (!track.status || track.status === 'published'))
      .sort((a, b) => (Number(a.trackNo) || 0) - (Number(b.trackNo) || 0));

    const creatorSlug = cleanText(album.creator);
    const creator = resolveCreator(creatorSlug, streamerMap);
    const headers = mediaHeaders(origin);
    const descParts = [
      cleanText(album.title_en),
      albumTracks.length ? `${albumTracks.length} 轨` : '',
      formatDuration(album.totalDuration),
      formatDate(album.publishedAt),
    ].filter(Boolean);

    return {
      id: hash(`${sourceId}:album:${album.slug}`),
      mode: 'audio',
      title: cleanText(album.title || album.title_en || album.slug),
      url: `${origin}/audio/album/${encodeURIComponent(album.slug)}/`,
      cover: cleanText(album.coverUrl) || `${CDN_ORIGIN}/audio-albums/${album.slug}/cover.jpg`,
      author: buildAuthorTag(creatorSlug, creator.name, 'audio_album'),
      avatar: creator.avatar,
      description: descParts.join(' · ') || undefined,
      tags: [{ name: '音频专辑', params: { section: 'audio_album' } }],
      items: albumTracks
        .filter((track) => cleanText(track.audioUrl))
        .map((track) => ({
          type: 'audio',
          title: cleanText(track.title || track.title_en || `音轨 ${track.trackNo || ''}`),
          data: [cleanText(track.audioUrl)],
          headers,
        })),
    };
  }

  if (route.kind === 'audio_track') {
    const { tracks } = await loadAudioData(origin);
    const track = tracks.find((item) => item?.slug === route.slug);
    if (!track || !cleanText(track.audioUrl)) throw new Error(`未找到音频单曲: ${route.slug}`);

    const creatorSlug = cleanText(track.creator);
    const creator = resolveCreator(creatorSlug, streamerMap);
    const ext = cleanText(track.format).toUpperCase();
    const descParts = [
      cleanText(track.originalTitle || track.title_en),
      formatDuration(track.duration),
      ext,
      formatDate(track.publishedAt),
    ].filter(Boolean);

    return {
      id: hash(`${sourceId}:track:${track.slug}`),
      mode: 'audio',
      title: cleanText(track.title || track.title_en || track.originalTitle || track.slug),
      url: `${origin}/audio/${encodeURIComponent(track.slug)}/`,
      cover: cleanText(track.coverUrl) || undefined,
      author: buildAuthorTag(creatorSlug, creator.name, 'audio_track'),
      avatar: creator.avatar,
      description: descParts.join(' · ') || undefined,
      tags: [
        { name: '音频单曲', params: { section: 'audio_track' } },
        ...(ext ? [ext] : []),
      ],
      items: [
        {
          type: 'audio',
          title: ext ? `播放音频 (${ext})` : '播放音频',
          data: [cleanText(track.audioUrl)],
          headers: mediaHeaders(origin),
        },
      ],
    };
  }

  const clip = await loadClipDetail(origin, route.slug);
  const creatorSlug = cleanText(clip.creator);
  const creator = resolveCreator(creatorSlug, streamerMap);
  const langLabel = LANG_LABEL[clip.language] || '';
  const pageSlug = pageSlugForClipId(clip.slug);
  const tags = [];
  if (langLabel) tags.push({ name: langLabel, params: { lang: clip.language } });
  for (const slug of Array.isArray(clip.tags) ? clip.tags : []) {
    tags.push({ name: triggerMap.get(slug) || slug, params: { tag: slug } });
  }
  const descParts = [
    cleanText(clip.description),
    formatDuration(clip.duration),
    formatDate(clip.publishedAt),
  ].filter(Boolean);

  return {
    id: hash(`${sourceId}:clip:${clip.slug}`),
    mode: clip.audioOnly ? 'audio' : 'video',
    title: cleanText(clip.title || clip.title_en || clip.slug),
    url: `${origin}/clip/${encodeURIComponent(pageSlug)}/`,
    cover: buildClipCover(clip),
    author: buildAuthorTag(creatorSlug, creator.name),
    avatar: creator.avatar,
    description: descParts.join(' · ') || undefined,
    tags,
    items: buildClipPlayItems(clip, origin),
  };
};

export const entryPlay = async ({ origin, params = {} }) => {
  const kind = cleanText(params.kind) || 'clip';
  const slug = cleanText(params.slug);
  const directUrl = cleanText(params.url);
  const headers = mediaHeaders(origin);

  if (directUrl && /^https?:\/\/cdn\.asmrhoney\.com\//i.test(directUrl)) {
    const isAudio = /\.(?:mp3|m4a|flac|wav|ogg|aac|opus)(?:[?#]|$)/i.test(directUrl);
    return {
      type: isAudio ? 'audio' : 'video',
      title: cleanText(params.title) || (isAudio ? '音频直链' : '视频直链'),
      data: [directUrl],
      headers,
    };
  }

  if (kind === 'audio_track') {
    if (!slug) throw new Error('缺少音频标识');
    const { tracks } = await loadAudioData(origin);
    const track = tracks.find((item) => item?.slug === slug);
    if (!track?.audioUrl) throw new Error(`未找到音频直链: ${slug}`);
    return {
      type: 'audio',
      title: cleanText(track.title || track.slug),
      data: [cleanText(track.audioUrl)],
      headers,
    };
  }

  const clipSlug = slug || parseRouteFromUrl(params.pageUrl)?.slug;
  if (!clipSlug) throw new Error('缺少视频标识');
  const clip = await loadClipDetail(origin, clipSlug);
  const wantAudio = params.audio === true || clip.audioOnly;
  const mediaUrl = wantAudio
    ? cleanText(clip.backgroundAudioUrl) || `${CDN_ORIGIN}/clips/${clip.slug}/background.m4a`
    : cleanText(clip.videoUrl) || `${CDN_ORIGIN}/clips/${clip.slug}/video.mp4`;
  return {
    type: wantAudio ? 'audio' : 'video',
    title: cleanText(clip.title || clip.slug),
    data: [mediaUrl],
    headers,
  };
};
