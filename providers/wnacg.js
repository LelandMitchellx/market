const { match, P } = await import('https://gcore.jsdelivr.net/npm/ts-pattern/dist/index.js');
const { parseHTML } = await import('https://gcore.jsdelivr.net/npm/linkedom/worker.min.js');

// Agent: Wnacg（绅士漫画）手机端统一语义化规则源：固定移动 UA、支持 6 大类完整分类/排行/搜索联动、单本与多章节自动翻页合集（统一 entryPlay 懒加载以保活 ?verify= 签名）
const MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36';

const SEARCH_SORT_MAP = {
  day: 'heat_day_DESC',
  week: 'heat_week_DESC',
  month: 'heat_month_DESC',
  year: 'heat_year_DESC',
};

const MAX_CHAPTER_PAGES = 30;

export default {
  id: 'wnacg.ru',
  baseHost: 'wnacg.ru',
  name: '绅士漫画',
  // Agent: 裸域会 301 重定向至 www 并丢失移动 UA，直接使用规范 www 域名零重定向直连手机端
  hosts: ['www.wnacg.ru', 'www.wnacg.com', 'www.wn09.shop', 'www.wn01.shop'],
  mode: 'comic',
  postPatterns: ['^/photos-(?:index|slide|list)-aid-\\d+'],
  tags: ['本子'],
  nsfw: true,
};

const cleanText = (value) => (value || '').replace(/\s+/g, ' ').trim();

// Agent: 归一化协议相对与异常多斜杠路径（如手机详情页的 ////t4.qy0.ru/...）
const normalizeUrl = (raw, base) => {
  const value = (raw || '').trim();
  if (!value) return '';
  if (/^\/\/+/.test(value)) return `https:${value.replace(/^\/+/, '//')}`;
  try {
    return new URL(value, base).href;
  } catch (_) {
    return value;
  }
};

const extractAid = (raw) => {
  const value = String(raw || '').trim();
  if (!value) return '';
  if (/^\d+$/.test(value)) return value;
  return value.match(/aid-(\d+)/)?.[1] || '';
};

const fetchText = async (url, { cached = false } = {}) => {
  const res = await fetch(url, {
    headers: { 'User-Agent': MOBILE_UA },
    ...(cached ? { cached: true } : {}),
  });
  return res.text();
};

const fetchDoc = async (url, options) => parseHTML(await fetchText(url, options)).document;

const formatChapterTitle = (idx, name) => {
  const label = idx ? `第 ${idx} 話` : '';
  const title = cleanText(name);
  if (label && title && !title.startsWith(label) && !title.startsWith(`第${idx}話`)) {
    return `${label} · ${title}`;
  }
  return title || label || '未命名章節';
};

// Agent: 从 photos-gallery-aid-*.html 提取真实漫画图片直链，自动剔除末尾收藏推广图
const parseGalleryImages = (scriptText, base) => {
  const hostMatch = scriptText.match(/var\s+fast_img_host\s*=\s*\\?"([^"\\]*)\\?"/);
  const fastHost = hostMatch?.[1] || '';
  const images = [];
  const seen = new Set();
  const regex = /url:\s*fast_img_host\s*\+\s*\\?"([^"\\]+)\\?"/g;
  for (const match of scriptText.matchAll(regex)) {
    const rawPath = match[1] || '';
    if (!rawPath || rawPath.includes('/themes/') || rawPath.includes('shoucang.')) continue;
    const fullUrl = normalizeUrl(`${fastHost}${rawPath}`, base);
    if (!fullUrl || seen.has(fullUrl)) continue;
    seen.add(fullUrl);
    images.push(fullUrl);
  }
  return images;
};

const parseGridCards = (document, baseUrl, sourceId) =>
  [...document.querySelectorAll('#classify_container > li, ul.col_2 > li')]
    .map((li) => {
      const linkEl = li.querySelector('a.ImgA[href*="photos-"]') || li.querySelector('a[href*="photos-"]');
      const href = linkEl?.getAttribute('href') || '';
      const aid = extractAid(href);
      if (!aid) return null;

      const fullLink = normalizeUrl(href, baseUrl);
      const imgEl = linkEl?.querySelector('img');
      const cover = normalizeUrl(imgEl?.getAttribute('data-original') || imgEl?.getAttribute('src'), baseUrl);

      // 普通列表标题在 a.txtA，搜索页标题位于 a.ImgA 内部无 class 的 span 中（排除 .sr_tags 合集角标）
      const titleEl =
        li.querySelector('a.txtA') ||
        [...(linkEl?.querySelectorAll('span') || [])].find(
          (sp) => !sp.classList.contains('sr_tags') && !sp.closest('.sr_tags'),
        );
      const title = cleanText(
        titleEl?.textContent || linkEl?.getAttribute('title') || imgEl?.getAttribute('alt') || '',
      );
      if (!title) return null;

      const tags = [];
      for (const badge of li.querySelectorAll('.sr_tags .sr_ctag, .sr_tags .sr_stag')) {
        const text = cleanText(badge.textContent);
        if (text) tags.push(text);
      }
      const infoText = cleanText(li.querySelector('.info')?.textContent);
      const pageCount = infoText.match(/(\d+)\s*[張张]圖片|(\d+)\s*[張张]图片/);
      const chapterCount = infoText.match(/(\d+)\s*[話话]/);
      if (chapterCount?.[1]) tags.push(`${chapterCount[1]}話`);
      else if (pageCount?.[1] || pageCount?.[2]) tags.push(`${pageCount[1] || pageCount[2]}P`);

      return {
        mode: 'comic',
        id: hash(`${sourceId}:${aid}`),
        title,
        cover,
        url: fullLink,
        tags,
        action: { sourceId, entry: 'entryPost', params: { aid, url: fullLink } },
      };
    })
    .filter(Boolean);

const parseRankingCards = (document, baseUrl, sourceId) =>
  [...document.querySelectorAll('.itemBox')]
    .map((box) => {
      const linkEl = box.querySelector('.itemImg a[href*="photos-"]') || box.querySelector('.itemTxt a.title');
      const href = linkEl?.getAttribute('href') || '';
      const aid = extractAid(href);
      if (!aid) return null;

      const fullLink = normalizeUrl(href, baseUrl);
      const imgEl = box.querySelector('.itemImg img');
      const cover = normalizeUrl(imgEl?.getAttribute('data-original') || imgEl?.getAttribute('src'), baseUrl);
      const title = cleanText(
        box.querySelector('.itemTxt a.title')?.textContent ||
        linkEl?.getAttribute('title') ||
        imgEl?.getAttribute('alt') ||
        '',
      );
      if (!title) return null;

      const authorEl = box.querySelector('.itemTxt a[href*="user_nicename"]');
      const authorName = cleanText(authorEl?.textContent);
      const author = authorName ? { name: authorName, params: { word: authorName, f: 'user_nicename' } } : undefined;

      const tags = [];
      for (const badge of box.querySelectorAll('.sr_tags .sr_ctag, .sr_tags .sr_stag')) {
        const text = cleanText(badge.textContent);
        if (text) tags.push(text);
      }
      for (const pd of box.querySelectorAll('.itemTxt span.pd')) {
        const text = cleanText(pd.textContent);
        if (text) tags.push(text);
      }

      return {
        mode: 'comic',
        id: hash(`${sourceId}:${aid}`),
        title,
        cover,
        url: fullLink,
        author,
        tags,
        action: { sourceId, entry: 'entryPost', params: { aid, url: fullLink } },
      };
    })
    .filter(Boolean);

export const entryMeta = async ({ origin }) => {
  const document = await fetchDoc(buildUrl(origin, '/albums-favorite_ranking.html'), { cached: true });
  const items = [
    { mode: 'line', name: '榜单排序' },
    { mode: 'radio', name: '最近更新', params: {} },
    { mode: 'radio', name: '今日排行', params: { type: 'day' } },
    { mode: 'radio', name: '本周排行', params: { type: 'week' } },
    { mode: 'radio', name: '本月排行', params: { type: 'month' } },
    { mode: 'radio', name: '今年排行', params: { type: 'year' } },
  ];

  const groupNames = [...document.querySelectorAll('#cateLeftTit > li')].map((li) => cleanText(li.textContent));
  const subLists = [...document.querySelectorAll('#cateRightCon > ul')];

  for (let i = 0; i < groupNames.length && i < subLists.length; i += 1) {
    const groupName = groupNames[i];
    if (!groupName || groupName === '全部分類' || groupName === '全部分类') continue;

    const links = [...subLists[i].querySelectorAll('a[href*="cate-"]')];
    if (links.length === 0) continue;

    items.push({ mode: 'line', name: groupName });
    const singleAll = links.length === 1;
    for (const link of links) {
      const href = link.getAttribute('href') || '';
      const cate = href.match(/cate-(\d+)/)?.[1];
      const subName = cleanText(link.textContent);
      if (!cate || !subName) continue;
      const isAll = subName === '全部';
      const label = singleAll && isAll ? groupName : isAll ? `全部${groupName}` : `${groupName}-${subName}`;
      items.push({ mode: 'radio', name: label, params: { cate } });
    }
  }

  return items;
};

export const entryList = async ({ origin, sourceId, params }) => {
  const { word, type, tag, cate, uid, f, page = 1, ...filters } = params;
  // Agent: 避免在离线探测阶段（P 为 stub）的模块顶层求值，放进函数内构造模式谓词
  const present = P.when((value) => value != null && String(value).trim() !== '');
  const url = match({ word, type, tag, cate, uid })
    .with({ word: present }, () =>
      buildUrl(origin, '/search/index.php', {
        q: word,
        f: f || '_all',
        s: SEARCH_SORT_MAP[type] || 'create_time_DESC',
        syn: 'yes',
        ...(cate ? { cate } : {}),
        ...filters,
        p: page,
      }),
    )
    .with({ uid: present }, () =>
      buildUrl(origin, `/albums-user-page-${page}-uid-${encodeURIComponent(uid)}.html`, filters),
    )
    .with({ type: present, cate: present }, () =>
      buildUrl(
        origin,
        `/albums-favorite_ranking-page-${page}-type-${encodeURIComponent(type)}-cate-${encodeURIComponent(cate)}.html`,
        filters,
      ),
    )
    .with({ type: present }, () =>
      buildUrl(origin, `/albums-favorite_ranking-page-${page}-type-${encodeURIComponent(type)}.html`, filters),
    )
    .with({ tag: present }, () =>
      buildUrl(origin, `/albums-index-page-${page}-tag-${encodeURIComponent(tag)}.html`, filters),
    )
    .with({ cate: present }, () =>
      buildUrl(origin, `/albums-index-page-${page}-cate-${encodeURIComponent(cate)}.html`, filters),
    )
    .otherwise(() => buildUrl(origin, `/albums-index-page-${page}.html`, filters));

  const document = await fetchDoc(url);
  return document.querySelector('.itemBox')
    ? parseRankingCards(document, url, sourceId)
    : parseGridCards(document, url, sourceId);
};

const collectSeriesChapters = async (document, origin, fallbackAid) => {
  const chapterEls = [...document.querySelectorAll('#dv-ch-list li[data-chid]')];
  if (chapterEls.length === 0) return [];

  const chapters = [];
  const seen = new Set();
  for (const li of chapterEls) {
    const id = (li.getAttribute('data-chid') || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const a = li.querySelector('a');
    const rawTitle = cleanText(a?.getAttribute('title') || a?.textContent);
    const match = rawTitle.match(/^第\s*(\d+)\s*[話话]\s*[《〈](.+)[》〉]$/);
    const title = match ? formatChapterTitle(match[1], match[2]) : rawTitle || `第 ${chapters.length + 1} 話`;
    chapters.push({ id, title });
  }

  const moreEl = document.querySelector('#dv-ch-more');
  const total = Number(moreEl?.getAttribute('data-total')) || chapters.length;
  const sid = (moreEl?.getAttribute('data-sid') || fallbackAid || '').trim();
  const order = (moreEl?.getAttribute('data-order') || 'asc').trim();

  // Agent: 超过首屏 12 话时调用官方免签名章节分页接口补齐完整目录
  for (let page = 2; sid && chapters.length < total && page <= MAX_CHAPTER_PAGES; page += 1) {
    const apiUrl = buildUrl(origin, '/', { ctl: 'photos', act: 'chapters', sid, page, order });
    const payload = await fetch(apiUrl, { headers: { 'User-Agent': MOBILE_UA } }).then((r) => r.json());
    if (!payload || payload.code !== 0 || !Array.isArray(payload.list) || payload.list.length === 0) break;
    for (const ch of payload.list) {
      const id = String(ch?.id || '').trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      chapters.push({ id, title: formatChapterTitle(ch.idx, ch.name) });
    }
    if (payload.ended === 1) break;
  }

  return chapters;
};

export const entryPost = async ({ origin, sourceId, params }) => {
  const aid = extractAid(params.aid || params.url || params.link);
  const targetUrl = aid
    ? buildUrl(origin, `/photos-index-aid-${aid}.html`)
    : rewriteHost(params.url || params.link, origin);
  const document = await fetchDoc(targetUrl);
  const resolvedAid = aid || extractAid(targetUrl);

  const title = cleanText(
    document.querySelector('#comicName')?.textContent ||
    document.querySelector('.Introduct_Sub .sub_r > div')?.textContent ||
    '',
  );
  const cover = normalizeUrl(document.querySelector('#Cover img')?.getAttribute('src'), targetUrl);

  const authorEl = document.querySelector('.Introduct_Sub a.introName');
  const authorName = cleanText(authorEl?.textContent);
  const authorUid = (authorEl?.getAttribute('href') || '').match(/uid-(\d+)/)?.[1];
  const author = authorName
    ? { name: authorName, params: authorUid ? { uid: authorUid } : { word: authorName, f: 'user_nicename' } }
    : undefined;

  const rawDesc = cleanText(document.querySelector('.dv-desc-text')?.textContent);
  const description = rawDesc && rawDesc !== '暫無簡介' && rawDesc !== '暂无简介' ? rawDesc : undefined;

  const tags = [];
  const seenTag = new Set();
  const pushTag = (item) => {
    const key = typeof item === 'string' ? item : item?.name;
    if (!key || seenTag.has(key)) return;
    seenTag.add(key);
    tags.push(item);
  };

  const cateEl = document.querySelector('.Introduct_Sub a[href*="cate-"]');
  const cateName = cleanText(cateEl?.textContent);
  const cateId = (cateEl?.getAttribute('href') || '').match(/cate-(\d+)/)?.[1];
  if (cateName && cateId) pushTag({ name: cateName, params: { cate: cateId } });

  const dateText = cleanText(document.querySelector('.Introduct_Sub span.date')?.textContent);
  for (const part of dateText.split('·')) {
    const item = cleanText(part);
    if (item) pushTag(item);
  }

  for (const tagEl of document.querySelectorAll('#mo-tags-wrap a.dv-tag')) {
    const tagName = cleanText(tagEl.getAttribute('data-tag') || tagEl.textContent);
    if (tagName) pushTag({ name: tagName, params: { tag: tagName } });
  }

  const chapters = await collectSeriesChapters(document, origin, resolvedAid);
  const items =
    chapters.length > 0
      ? chapters.map((ch) => ({
        type: 'comic',
        title: ch.title,
        data: [],
        action: { sourceId, entry: 'entryPlay', params: { aid: ch.id } },
      }))
      : resolvedAid
        ? [
          {
            type: 'comic',
            title: '全本阅读',
            data: [],
            action: { sourceId, entry: 'entryPlay', params: { aid: resolvedAid } },
          },
        ]
        : [];

  return {
    id: resolvedAid ? hash(`${sourceId}:${resolvedAid}`) : undefined,
    mode: 'comic',
    title,
    cover,
    url: targetUrl,
    author,
    description,
    tags,
    items,
  };
};

export const entryPlay = async ({ origin, params }) => {
  const aid = extractAid(params.aid || params.url || params.link);
  if (!aid) throw new Error('缺少漫画章节 ID');
  const galleryUrl = buildUrl(origin, `/photos-gallery-aid-${aid}.html`);
  const text = await fetchText(galleryUrl);
  const images = parseGalleryImages(text, origin);
  if (images.length === 0) throw new Error(`未解析到章节 ${aid} 的图片列表`);
  return {
    type: 'comic',
    data: images,
    headers: { Referer: `${origin}/` },
  };
};
