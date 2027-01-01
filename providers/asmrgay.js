const { match, P } = await import('https://gcore.jsdelivr.net/npm/ts-pattern/dist/index.js');

// Agent: ASMR基佬中心（asmrgay.com）OpenList/AList v4 语义化规则源：
// 免登录直连 /api/fs/{list,get,search}，跳过维护盘 asmr3/asmr5，自动过滤 .rar/.7z/.md 非媒体文件，
// 支持多层嵌套目录递归收集与同名 .lrc/.vtt/.srt 字幕匹配，音视频统一走 entryPlay 懒加载拿直链。
const PAGE_SIZE = 24;
const MAX_COLLECT_DEPTH = 4;
const MAX_COLLECT_DIRS = 16;
const MAX_COLLECT_TRACKS = 120;
const AUDIO_EXT_RE = /\.(?:mp3|flac|m4a|wav|ogg|aac|opus|wma)$/i;
const VIDEO_EXT_RE = /\.(?:m3u8|mp4)$/i;
const MEDIA_EXT_RE = /\.(?:mp3|flac|m4a|wav|ogg|aac|opus|wma|m3u8|mp4)$/i;
const SUBTITLE_EXT_RE = /\.(?:vtt|lrc|srt)$/i;

const SECTIONS = [
  { name: '中文音声', path: '/asmr/中文音声' },
  { name: '亚太', path: '/asmr/亚太' },
  { name: '女性向', path: '/asmr/女性向' },
  { name: '英语音声', path: '/asmr/英语音声' },
  { name: '橙澄子汉化组', path: '/asmr/橙澄子汉化组' },
  { name: '清软喵', path: '/asmr/清软喵' },
  { name: '风花雪月汉化组', path: '/asmr/风花雪月汉化组' },
  { name: '音声汉化', path: '/asmr/音声汉化' },
  { name: 'ASMR2 合集', path: '/asmr2' },
  { name: 'ASMR4 视频', path: '/asmr4' },
  { name: 'ASMR6 主播', path: '/asmr6' },
];

export default {
  id: 'asmrgay.com',
  baseHost: 'www.asmrgay.com',
  name: 'ASMR基佬中心',
  hosts: ['www.asmrgay.com'],
  mode: 'audio',
  postPatterns: ['^/asmr(?:2|4|6)?/.+'],
  tags: ['ASMR'],
  nsfw: true,
  layout: 'singleRow',
};

const cleanText = (value) => String(value || '').replace(/\s+/g, ' ').trim();

const normalizePath = (raw) => {
  const value = String(raw || '').trim();
  if (!value) return '';
  try {
    const decoded = decodeURIComponent(value);
    const prefixed = decoded.startsWith('/') ? decoded : `/${decoded}`;
    return prefixed.length > 1 ? prefixed.replace(/\/+$/, '') : '/';
  } catch {
    const prefixed = value.startsWith('/') ? value : `/${value}`;
    return prefixed.length > 1 ? prefixed.replace(/\/+$/, '') : '/';
  }
};

const extractPathFromUrl = (rawUrl) => {
  const value = String(rawUrl || '').trim();
  if (!value) return '';
  try {
    return normalizePath(new URL(value).pathname);
  } catch {
    return normalizePath(value);
  }
};

const joinPath = (parent, name) => {
  const cleanParent = normalizePath(parent) || '/';
  const cleanName = String(name || '').replace(/^\/+/, '');
  return cleanParent === '/' ? `/${cleanName}` : `${cleanParent}/${cleanName}`;
};

const buildPageUrl = (origin, fullPath) =>
  `${origin}${normalizePath(fullPath).split('/').map(encodeURIComponent).join('/')}`;

const stripExt = (name) => String(name || '').replace(MEDIA_EXT_RE, '').replace(SUBTITLE_EXT_RE, '').trim();

const getExtLabel = (name) => {
  const m = String(name || '').match(/\.([a-z0-9]+)$/i);
  if (!m) return '';
  const ext = m[1].toUpperCase();
  return ext === 'M3U8' ? 'HLS' : ext;
};

const formatBytes = (bytes) => {
  const num = Number(bytes) || 0;
  if (num <= 0) return '';
  if (num >= 1024 * 1024 * 1024) return `${(num / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  if (num >= 1024 * 1024) return `${(num / (1024 * 1024)).toFixed(1)} MB`;
  if (num >= 1024) return `${Math.round(num / 1024)} KB`;
  return `${num} B`;
};

const isMediaFile = (item) => Boolean(item && !item.is_dir && MEDIA_EXT_RE.test(item.name || ''));
const isVideoFile = (name) => VIDEO_EXT_RE.test(String(name || ''));
const isAudioFile = (name) => AUDIO_EXT_RE.test(String(name || ''));
const isSubtitleFile = (item) => Boolean(item && !item.is_dir && SUBTITLE_EXT_RE.test(item.name || ''));

const postApi = async (origin, endpoint, payload) => {
  const res = await fetch(buildUrl(origin, endpoint), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`ASMR基佬中心请求失败 (${res.status}): ${endpoint}`);
  const data = await res.json();
  if (data?.code !== 200) throw new Error(data?.message || `ASMR基佬中心接口异常 (${data?.code})`);
  return data.data || {};
};

const listDir = (origin, dirPath, page = 1, perPage = PAGE_SIZE) =>
  postApi(origin, '/api/fs/list', {
    path: normalizePath(dirPath) || '/',
    password: '',
    page,
    per_page: perPage,
    refresh: false,
  });

const getFileInfo = (origin, filePath) =>
  postApi(origin, '/api/fs/get', {
    path: normalizePath(filePath),
    password: '',
  });

const searchFiles = (origin, keywords, parent = '/', page = 1, perPage = PAGE_SIZE) =>
  postApi(origin, '/api/fs/search', {
    parent: normalizePath(parent) || '/',
    keywords,
    scope: 0,
    page,
    per_page: perPage,
    password: '',
  });

const inferSectionTag = (fullPath) => {
  const normalized = normalizePath(fullPath);
  for (const sec of SECTIONS) {
    if (normalized === sec.path || normalized.startsWith(`${sec.path}/`)) {
      return { name: sec.name, params: { dir: sec.path } };
    }
  }
  return null;
};

const mapEntryCard = (item, { origin, sourceId, fullPath, isSearch = false }) => {
  const isDir = Boolean(item.is_dir);
  const name = cleanText(item.name);
  if (!name) return null;
  if (!isDir && !MEDIA_EXT_RE.test(name)) return null;
  if (isDir && /^asmr[35]$/i.test(name)) return null;

  const pageUrl = buildPageUrl(origin, fullPath);
  const mode = (!isDir && isVideoFile(name)) || fullPath.startsWith('/asmr4/') ? 'video' : 'audio';
  const tags = [];
  const secTag = inferSectionTag(fullPath);
  if (secTag) tags.push(secTag);
  if (isDir) {
    tags.push('合集');
  } else {
    const ext = getExtLabel(name);
    if (ext) tags.push(ext);
    const sizeText = formatBytes(item.size);
    if (sizeText) tags.push(sizeText);
  }

  const parentDir = normalizePath(fullPath.slice(0, fullPath.lastIndexOf('/')) || '/');
  const desc = isSearch && parentDir !== '/'
    ? parentDir.replace(/^\/+/, '').replaceAll('/', ' / ')
    : undefined;

  const parts = fullPath.split('/').filter(Boolean);
  const authorName = parts[0] === 'asmr' ? parts[2] || '' : parts[1] || '';

  return {
    id: hash(`${sourceId}:${fullPath}`),
    mode,
    title: isDir ? name : stripExt(name),
    url: pageUrl,
    ...(desc ? { description: desc } : {}),
    ...(authorName && authorName !== name ? { author: { name: authorName, params: { word: authorName } } } : {}),
    tags,
    action: {
      sourceId,
      entry: 'entryPost',
      params: { path: fullPath, isDir, name, url: pageUrl },
    },
  };
};

const collectDirMedia = async (origin, rootPath) => {
  const tracks = [];
  const subtitles = new Map();
  let scannedDirs = 0;

  const walk = async (dirPath, depth, relPrefix) => {
    if (tracks.length >= MAX_COLLECT_TRACKS || scannedDirs >= MAX_COLLECT_DIRS || depth > MAX_COLLECT_DEPTH) return;
    scannedDirs += 1;

    const data = await listDir(origin, dirPath, 1, 200);
    const entries = Array.isArray(data.content) ? data.content : [];
    const subDirs = [];

    for (const entry of entries) {
      if (isSubtitleFile(entry)) {
        subtitles.set(stripExt(entry.name), joinPath(dirPath, entry.name));
      } else if (isMediaFile(entry)) {
        const fullPath = joinPath(dirPath, entry.name);
        const title = relPrefix ? `${relPrefix} / ${stripExt(entry.name)}` : stripExt(entry.name);
        tracks.push({ name: entry.name, title, path: fullPath, size: entry.size });
        if (tracks.length >= MAX_COLLECT_TRACKS) return;
      } else if (entry.is_dir) {
        subDirs.push(entry);
      }
    }

    if (depth >= MAX_COLLECT_DEPTH) return;
    for (const dir of subDirs) {
      if (tracks.length >= MAX_COLLECT_TRACKS || scannedDirs >= MAX_COLLECT_DIRS) return;
      const nextPrefix = relPrefix ? `${relPrefix} / ${dir.name}` : dir.name;
      await walk(joinPath(dirPath, dir.name), depth + 1, nextPrefix);
    }
  };

  await walk(rootPath, 0, '');
  return { tracks, subtitles };
};

export const entryMeta = async () => [
  { mode: 'line', name: '分区' },
  ...SECTIONS.map((sec, idx) => ({
    mode: 'radio',
    name: sec.name,
    params: idx === 0 ? {} : { dir: sec.path },
  })),
];

export const entryList = async ({ origin, sourceId, params = {} }) => {
  const page = Math.max(1, Number(params.page) || 1);
  const word = cleanText(params.word);
  const dir = normalizePath(params.dir) || SECTIONS[0].path;
  const present = P.when((v) => typeof v === 'string' && v.trim() !== '');

  return match({ word })
    .with({ word: present }, async () => {
      const data = await searchFiles(origin, word, '/', page, PAGE_SIZE);
      const items = Array.isArray(data.content) ? data.content : [];
      return items
        .map((item) => mapEntryCard(item, {
          origin,
          sourceId,
          fullPath: joinPath(item.parent || '/', item.name),
          isSearch: true,
        }))
        .filter(Boolean);
    })
    .otherwise(async () => {
      const data = await listDir(origin, dir, page, PAGE_SIZE);
      const items = Array.isArray(data.content) ? data.content : [];
      return items
        .map((item) => mapEntryCard(item, {
          origin,
          sourceId,
          fullPath: joinPath(dir, item.name),
        }))
        .filter(Boolean);
    });
};

export const entryPost = async ({ origin, sourceId, params = {} }) => {
  const fullPath = normalizePath(params.path) || extractPathFromUrl(params.url || params.link);
  if (!fullPath || fullPath === '/') throw new Error('缺少资源路径');

  const fileName = fullPath.split('/').filter(Boolean).pop() || fullPath;
  const pageUrl = buildPageUrl(origin, fullPath);
  const isKnownFile = params.isDir === false || MEDIA_EXT_RE.test(fileName);

  const tags = [];
  const secTag = inferSectionTag(fullPath);
  if (secTag) tags.push(secTag);

  if (isKnownFile) {
    const ext = getExtLabel(fileName);
    if (ext) tags.push(ext);
    const type = isVideoFile(fileName) ? 'video' : 'audio';
    return {
      id: hash(`${sourceId}:${fullPath}`),
      mode: type,
      title: stripExt(fileName),
      url: pageUrl,
      tags,
      items: [
        {
          type,
          title: stripExt(fileName),
          data: [],
          action: { sourceId, entry: 'entryPlay', params: { path: fullPath, name: fileName } },
        },
      ],
    };
  }

  const { tracks, subtitles } = await collectDirMedia(origin, fullPath);
  if (tracks.length === 0) throw new Error(`该目录暂无可播放的音视频文件：${fullPath}`);

  const hasAudio = tracks.some((t) => isAudioFile(t.name));
  const hasVideo = tracks.some((t) => isVideoFile(t.name));
  const mode = !hasAudio && hasVideo ? 'video' : 'audio';
  if (hasAudio && hasVideo) tags.push('音频+视频');
  else if (hasVideo) tags.push('HLS 视频');
  else tags.push('音频');
  tags.push(`${tracks.length} 首`);

  const parts = fullPath.split('/').filter(Boolean);
  const parentAuthor = parts[0] === 'asmr' ? parts[2] || '' : parts[1] || '';

  const items = tracks.map((track) => {
    const type = isVideoFile(track.name) ? 'video' : 'audio';
    const subPath = subtitles.get(stripExt(track.name));
    return {
      type,
      title: track.title,
      data: [],
      action: {
        sourceId,
        entry: 'entryPlay',
        params: { path: track.path, name: track.name, ...(subPath ? { subtitlePath: subPath } : {}) },
      },
    };
  });

  return {
    id: hash(`${sourceId}:${fullPath}`),
    mode,
    title: cleanText(params.name) || fileName,
    url: pageUrl,
    ...(parentAuthor && parentAuthor !== fileName ? { author: { name: parentAuthor, params: { word: parentAuthor } } } : {}),
    tags,
    items,
  };
};

export const entryPlay = async ({ origin, params = {} }) => {
  const fullPath = normalizePath(params.path) || extractPathFromUrl(params.url || params.link);
  if (!fullPath) throw new Error('缺少文件路径');

  const info = await getFileInfo(origin, fullPath);
  const rawUrl = cleanText(info.raw_url);
  if (!rawUrl) throw new Error(`未获取到播放直链：${fullPath}`);

  const name = cleanText(params.name || info.name || fullPath);
  const type = isVideoFile(name) ? 'video' : 'audio';
  let track;
  if (params.subtitlePath) {
    const subInfo = await getFileInfo(origin, params.subtitlePath).catch(() => null);
    if (subInfo?.raw_url) track = subInfo.raw_url;
  }

  return {
    type,
    data: [rawUrl],
    ...(track ? { track } : {}),
  };
};
