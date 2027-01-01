const { parseHTML } = await import('https://gcore.jsdelivr.net/npm/linkedom/worker.min.js');

// Agent: Hanime1 规则源（多维筛选、清单选集按需解析与镜像域保活）
export default {
  id: 'hanime1.me',
  baseHost: 'hanime1.me',
  name: 'Hanime1',
  hosts: ['hanime1.me', 'hanimeone.me'],
  mode: 'video',
  postPatterns: ['^/watch\\?v=\\d+'],
  tags: ['里番'],
  nsfw: true,
};

const fetchDoc = async (url) => {
  const res = await fetch(url, { cloudflare: true });
  if (!res.ok) throw new Error(`Hanime1 请求失败 (${res.status})`);
  return parseHTML(await res.text()).document;
};

const resolveUrl = (raw, origin) => {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  try {
    return new URL(clean, origin).href;
  } catch {
    return '';
  }
};

const parseWatchUrl = (raw, origin) => {
  const full = resolveUrl(raw, origin);
  if (!full) return null;
  const parsed = new URL(full);
  if (!parsed.pathname.startsWith('/watch')) return null;
  const videoId = parsed.searchParams.get('v')?.trim();
  if (!videoId || !/^\d+$/.test(videoId)) return null;
  return { videoId, url: buildUrl(origin, '/watch', { v: videoId }) };
};

const extractOptionGroup = (document, selector, paramKey, emptyValues = ['']) => {
  const items = [];
  const seen = new Set();
  for (const el of document.querySelectorAll(selector)) {
    const value = el.getAttribute('data-value')?.trim() ?? '';
    const name = (
      el.querySelector('span, .hentai-date-options, .hentai-sort-options')?.textContent
      || el.textContent
      || value
    ).trim();
    if (!name || seen.has(value)) continue;
    seen.add(value);
    items.push({
      mode: 'radio',
      name,
      params: emptyValues.includes(value) ? {} : { [paramKey]: value },
    });
  }
  return items;
};

const extractBestVideoSrc = (document) => {
  // Agent: Hanime1 原始 HTML 使用 <source data-src="..."> 惰性挂载，按清晰度降序选取最高画质
  const sources = [...document.querySelectorAll('video#player source')]
    .map((el) => ({
      src: (el.getAttribute('src') || el.getAttribute('data-src') || el.src || '').trim(),
      size: parseInt(el.getAttribute('size') || '0', 10) || 0,
    }))
    .filter((item) => item.src)
    .sort((a, b) => b.size - a.size);
  if (sources.length) return sources[0].src;
  const player = document.querySelector('video#player');
  return (player?.getAttribute('src') || player?.getAttribute('data-src') || '').trim();
};

const extractPoster = (document, origin, fallback = '') => resolveUrl(
  document.querySelector('video#player, #player, video[poster]')?.getAttribute('poster')
  || document.querySelector('meta[property="og:image"]')?.getAttribute('content')
  || fallback,
  origin,
);

const extractTitle = (document) => (
  document.querySelector('#shareBtn-title, h3#shareBtn-title, .video-title, h4.video-title, h1')?.textContent?.trim()
  || document.querySelector('meta[property="og:title"]')?.getAttribute('content')?.trim()
  || ''
);

const extractPlaylistEpisodes = (document, origin) => {
  const episodes = [];
  const seen = new Set();
  for (const row of document.querySelectorAll('#playlist-scroll .playlist-hover-wrap')) {
    const rawHref = row.getAttribute('data-href') || row.querySelector('a[href*="watch"]')?.getAttribute('href');
    const watch = parseWatchUrl(rawHref, origin);
    if (!watch || seen.has(watch.videoId)) continue;
    seen.add(watch.videoId);
    const img = row.querySelector('img.main-thumb, img');
    const title = row.querySelector('.video-title')?.textContent?.replace(/\s+/g, ' ')?.trim() || '';
    const cover = resolveUrl(img?.getAttribute('data-src') || img?.getAttribute('src'), origin);
    episodes.push({ ...watch, title, cover });
  }
  return episodes;
};

export const entryMeta = async ({ origin }) => {
  const document = await fetchDoc(buildUrl(origin, '/search'));
  const result = [];

  const pushGroup = (label, items) => {
    if (!items.length) return;
    if (label) result.push({ mode: 'line', name: label });
    result.push(...items);
  };

  pushGroup('', extractOptionGroup(document, '#genre-modal .genre-option, .popover-option.genre-option', 'genre', ['', '全部']));
  pushGroup('排序方式', extractOptionGroup(document, '#sort-modal .hentai-sort-options-wrapper', 'sort'));
  pushGroup('发布日期', extractOptionGroup(document, '#date-modal .hentai-date-options-wrapper', 'date'));
  pushGroup('影片时长', extractOptionGroup(document, '#duration-modal .hentai-duration-options-wrapper', 'duration'));

  if (document.querySelector('#tags input#broad, input[name="broad"]')) {
    pushGroup('标签匹配', [{ mode: 'choice', name: '广泛配对 (任一命中)', params: { broad: 'on' } }]);
  }

  const seenTags = new Set();
  for (const h5 of document.querySelectorAll('#tags h5, .modal-body h5')) {
    const categoryName = h5.textContent?.trim();
    if (!categoryName) continue;

    const tagItems = [];
    let sibling = h5.nextElementSibling;
    while (sibling && sibling.tagName !== 'H5') {
      if (sibling.classList?.contains('hentai-tags-wrapper')) {
        const input = sibling.querySelector('input[name="tags[]"]');
        const span = sibling.querySelector('.checkmark');
        const value = input?.getAttribute('value')?.trim();
        const name = span?.textContent?.trim() || value;
        if (value && !seenTags.has(value)) {
          seenTags.add(value);
          tagItems.push({ mode: 'choice', name, params: { 'tags[]': value } });
        }
      }
      sibling = sibling.nextElementSibling;
    }
    pushGroup(categoryName, tagItems);
  }

  return result;
};

export const entryList = async ({ sourceId, origin, params }) => {
  const { word, page, ...filters } = params;
  const url = buildUrl(origin, '/search', { ...filters, query: word, page });
  const document = await fetchDoc(url);
  const cards = [];
  const seen = new Set();

  // 竖版海报卡片（里番等分类）
  for (const el of document.querySelectorAll('.home-rows-videos-wrapper a')) {
    const watch = parseWatchUrl(el.getAttribute('href'), origin);
    if (!watch || seen.has(watch.videoId)) continue;
    seen.add(watch.videoId);
    const img = el.querySelector('img');
    cards.push({
      mode: 'video',
      id: hash(`${sourceId}:${watch.videoId}`),
      url: watch.url,
      cover: resolveUrl(img?.getAttribute('data-src') || img?.getAttribute('src'), origin),
      title: el.querySelector('.home-rows-videos-title')?.textContent?.trim() || '',
      action: { sourceId, entry: 'entryPost', params: { id: watch.videoId, url: watch.url } },
    });
  }

  // 横版视频卡片（全部 / 2.5D / 3DCG / 搜索结果等）
  for (const el of document.querySelectorAll('.horizontal-row > .video-item-container')) {
    const watch = parseWatchUrl(el.querySelector('a')?.getAttribute('href'), origin);
    if (!watch || seen.has(watch.videoId)) continue;
    seen.add(watch.videoId);
    const img = el.querySelector('img');
    const authorName = el.querySelector('.subtitle a')?.textContent?.trim() || '';
    const duration = el.querySelector('.duration')?.textContent?.trim() || '';
    const views = [...el.querySelectorAll('.stats-container .stat-item')]
      .map((s) => s.textContent?.replace(/thumb_up/g, '').trim())
      .filter((t) => t && !t.endsWith('%'))
      .pop() || '';
    const metaTags = [duration, views].filter(Boolean);
    cards.push({
      mode: 'video',
      id: hash(`${sourceId}:${watch.videoId}`),
      url: watch.url,
      author: authorName ? { name: authorName, params: { word: authorName } } : undefined,
      cover: resolveUrl(img?.getAttribute('data-src') || img?.getAttribute('src'), origin),
      title: el.querySelector('.title')?.textContent?.trim() || el.getAttribute('title')?.trim() || '',
      tags: metaTags,
      action: { sourceId, entry: 'entryPost', params: { id: watch.videoId, url: watch.url } },
    });
  }

  return cards;
};

export const entryPost = async ({ sourceId, origin, params }) => {
  const rawTarget = params.url || params.link || (params.id ? buildUrl(origin, '/watch', { v: params.id }) : '');
  const watch = parseWatchUrl(rawTarget, origin);
  const targetUrl = watch ? watch.url : rewriteHost(rawTarget, origin);
  const currentId = watch?.videoId || String(params.id || '');
  const document = await fetchDoc(targetUrl);

  const videoSrc = extractBestVideoSrc(document);
  const poster = extractPoster(document, origin, params.cover || '');
  const title = extractTitle(document);
  const authorEl = document.querySelector('#video-artist-name');
  const authorName = authorEl?.textContent?.trim() || '';
  const avatar = resolveUrl(
    document.querySelector('#video-user-avatar + img')?.getAttribute('src')
    || document.querySelector('#video-user-avatar')?.getAttribute('src'),
    origin,
  );

  // 汇总作品分类与内容标签（去重并保持结构化点击探索参数）
  const tags = [];
  const seenTagNames = new Set();
  const pushTag = (name, tagParams) => {
    const clean = String(name || '').trim();
    if (!clean || seenTagNames.has(clean)) return;
    seenTagNames.add(clean);
    tags.push({ name: clean, params: tagParams });
  };

  const genreLink = [...document.querySelectorAll('.video-details-wrapper a[href*="genre="]')]
    .find((el) => el !== authorEl && el.id !== 'video-artist-name' && !el.getAttribute('href')?.includes('query='));
  if (genreLink) {
    const genreHref = resolveUrl(genreLink.getAttribute('href'), origin);
    const genreVal = genreHref ? new URL(genreHref).searchParams.get('genre') : '';
    const genreName = genreLink.textContent?.trim() || genreVal;
    if (genreVal) pushTag(genreName, { genre: genreVal });
  }

  for (const el of document.querySelectorAll('.single-video-tag a[href*="search"]')) {
    const tagText = el.textContent?.split('(')[0].replace(/^#/, '').trim();
    if (!tagText) continue;
    const href = resolveUrl(el.getAttribute('href'), origin);
    const queryParams = href ? new URL(href).searchParams : new URLSearchParams();
    const tagVal = queryParams.get('tags[]');
    if (tagVal) {
      pushTag(tagText, { 'tags[]': tagVal });
      continue;
    }
    const queryVal = queryParams.get('query');
    pushTag(tagText, { word: queryVal || tagText });
  }

  // 构建播放项：当前集自带直链秒播；若同属系列/作者清单，其余集走 entryPlay 按需懒加载
  const episodes = extractPlaylistEpisodes(document, origin);
  const currentEpisode = episodes.find((ep) => ep.videoId === currentId);
  const otherEpisodes = episodes.filter((ep) => ep.videoId !== currentId);
  const items = [];
  if (videoSrc) {
    items.push({
      type: 'video',
      title: currentEpisode?.title || title || undefined,
      cover: currentEpisode?.cover || poster || undefined,
      data: [videoSrc],
      headers: { Referer: targetUrl },
    });
  }
  for (const ep of otherEpisodes) {
    items.push({
      type: 'video',
      title: ep.title || undefined,
      cover: ep.cover || undefined,
      data: [],
      action: { sourceId, entry: 'entryPlay', params: { id: ep.videoId, url: ep.url } },
    });
  }

  return {
    id: currentId ? hash(`${sourceId}:${currentId}`) : '',
    mode: 'video',
    url: targetUrl,
    cover: poster,
    title,
    avatar,
    author: authorName ? { name: authorName, params: { word: authorName } } : undefined,
    description: document.querySelector('.video-caption-text')?.textContent?.trim() || '',
    tags,
    items,
  };
};

export const entryPlay = async ({ origin, params }) => {
  const rawTarget = params.url || params.link || (params.id ? buildUrl(origin, '/watch', { v: params.id }) : '');
  const watch = parseWatchUrl(rawTarget, origin);
  const targetUrl = watch ? watch.url : rewriteHost(rawTarget, origin);
  const document = await fetchDoc(targetUrl);
  const videoSrc = extractBestVideoSrc(document);
  if (!videoSrc) throw new Error(`未解析到可播放直链: ${targetUrl}`);
  return {
    type: 'video',
    title: extractTitle(document) || undefined,
    cover: extractPoster(document, origin) || undefined,
    data: [videoSrc],
    headers: { Referer: targetUrl },
  };
};
