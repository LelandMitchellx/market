const { parseHTML } = await import('https://gcore.jsdelivr.net/npm/linkedom/worker.min.js');
const { match, P } = await import('https://gcore.jsdelivr.net/npm/ts-pattern/dist/index.js');

// Agent: 蜜柑计划 (Mikan Project) 磁力规则源：支持当季/历史季度番组排期、星期筛选、最新种子流、字幕组作品年表、搜索切片防 OOM 及番剧/单集双详情磁链提取
export default {
  id: 'mikan',
  baseHost: 'mikan.tangbai.cc',
  name: '蜜柑计划',
  hosts: ['mikan.tangbai.cc', 'mikanani.me', 'mikanime.tv'],
  mode: 'magnet',
  postPatterns: ['^/Home/Bangumi/\\d+', '^/Home/Episode/[0-9a-fA-F]+'],
  tags: ['磁力', '动漫'],
  layout: 'singleRow',
};

const PAGE_SIZE = 30;
const MAX_SEASON_ITEMS = 16;

const DAY_OF_WEEK_LIST = [
  ['1', '星期一'],
  ['2', '星期二'],
  ['3', '星期三'],
  ['4', '星期四'],
  ['5', '星期五'],
  ['6', '星期六'],
  ['0', '星期日'],
  ['7', '剧场版'],
  ['8', 'OVA'],
];

const DAY_LABEL_MAP = Object.fromEntries(DAY_OF_WEEK_LIST);
const DAY_CODE_BY_LABEL = Object.fromEntries(DAY_OF_WEEK_LIST.map(([code, label]) => [label, code]));

const FALLBACK_SEASONS = [
  ['2026', '秋'],
  ['2026', '夏'],
  ['2026', '春'],
  ['2026', '冬'],
  ['2025', '秋'],
  ['2025', '夏'],
  ['2025', '春'],
  ['2025', '冬'],
];

const cleanText = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

const resolveUrl = (origin, raw) => {
  const value = String(raw ?? '').trim();
  if (!value) return '';
  if (/^https?:\/\//i.test(value)) return value;
  if (value.startsWith('//')) return `https:${value}`;
  return value.startsWith('/') ? `${origin}${value}` : `${origin}/${value}`;
};

const extractBgUrl = (origin, style) => {
  const m = String(style ?? '').match(/url\(['"]?([^'")]+)['"]?\)/i);
  return m ? resolveUrl(origin, m[1]) : '';
};

const extractBangumiId = (raw) => {
  const m = String(raw ?? '').match(/\/Home\/Bangumi\/(\d+)/i);
  return m ? m[1] : '';
};

const extractEpisodeHash = (raw) => {
  const m = String(raw ?? '').match(/\/Home\/Episode\/([0-9a-fA-F]{16,64})/i);
  return m ? m[1].toLowerCase() : '';
};

const extractPublishGroupId = (raw) => {
  const m = String(raw ?? '').match(/\/Home\/PublishGroup\/(\d+)/i);
  return m ? m[1] : '';
};

const extractHashSubgroupId = (raw) => {
  const m = String(raw ?? '').match(/#(\d+)/);
  return m ? m[1] : '';
};

const extractInfoHash = (magnet) => {
  const m = String(magnet ?? '').match(/xt=urn:btih:([0-9a-zA-Z]+)/i);
  return m ? m[1].toLowerCase() : '';
};

// Agent: 蜜柑所有页面在 #sk-mobile-container 后会重复输出整套移动端 DOM，截断可立减 ~45% 体积并防重复解析
const stripMobileSection = (html) => {
  const text = String(html ?? '');
  const idx = text.indexOf('id="sk-mobile-container"');
  if (idx <= 0) return text;
  const tagStart = text.lastIndexOf('<div', idx);
  return `${text.slice(0, tagStart > 0 ? tagStart : idx)}</body></html>`;
};

// Agent: 搜索结果对宽泛关键词可能高达 4MB+，截断表格尾部多余行防止 QuickJS/linkedom 内存暴涨
const truncateEpisodeRows = (html, maxRows) => {
  const text = stripMobileSection(html);
  const tableIdx = text.indexOf('class="episode-table"');
  if (tableIdx < 0) return text;
  const tbodyIdx = text.indexOf('<tbody', tableIdx);
  if (tbodyIdx < 0) return text;

  let pos = tbodyIdx;
  let count = 0;
  while (count < maxRows) {
    const nextEnd = text.indexOf('</tr>', pos);
    if (nextEnd < 0) return text;
    pos = nextEnd + 5;
    count += 1;
  }
  return `${text.slice(0, pos)}</tbody></table></div></div></div></body></html>`;
};

// Agent: 字幕组作品年表可能跨 10 年达 3MB+，按季度容器块前置切片保证毫秒级解析
const truncateTimelineBlocks = (html, maxBlocks) => {
  const text = stripMobileSection(html);
  const marker = 'pubgroup-timeline-item';
  let pos = 0;
  let count = 0;
  while (count <= maxBlocks) {
    const idx = text.indexOf(marker, pos);
    if (idx < 0) return text;
    pos = idx + marker.length;
    count += 1;
  }
  const cut = text.lastIndexOf('<div', pos - marker.length);
  return `${text.slice(0, cut > 0 ? cut : pos)}</div></div></div></body></html>`;
};

const fetchHtml = (url, { cached = false } = {}) =>
  fetch(url, cached ? { cloudflare: true, cached: true } : { cloudflare: true }).then((res) => {
    if (!res.ok) throw new Error(`蜜柑计划请求失败 (${res.status}): ${url}`);
    return res.text();
  });

const formatEpisodeTitle = (rawTitle, subgroupName, size) => {
  const title = cleanText(rawTitle);
  const group = cleanText(subgroupName);
  const sizeText = cleanText(size);
  const hasGroupPrefix =
    !group ||
    title.toLowerCase().includes(group.toLowerCase()) ||
    /^[\[\【\(（]/.test(title);
  const withGroup = hasGroupPrefix ? title : `[${group}] ${title}`;
  return sizeText && !withGroup.includes(sizeText) ? `${withGroup} [${sizeText}]` : withGroup;
};

const parseBangumiCoverFlow = (html, { origin, sourceId, dayFilter = '' }) => {
  const { document } = parseHTML(stripMobileSection(html));
  const sections = [...document.querySelectorAll('.sk-bangumi[data-dayofweek]')];
  const seen = new Set();
  const cards = [];

  for (const section of sections) {
    const dayCode = cleanText(section.getAttribute('data-dayofweek'));
    if (dayFilter && dayCode !== dayFilter) continue;
    const dayLabel = DAY_LABEL_MAP[dayCode] || cleanText(section.querySelector('.row')?.textContent);

    const items = [...section.querySelectorAll('ul.an-ul > li')];
    for (const li of items) {
      const linkEl = li.querySelector('a.an-text[href*="/Home/Bangumi/"]') || li.querySelector('a[href*="/Home/Bangumi/"]');
      const href = linkEl?.getAttribute('href') || '';
      const spanEl = li.querySelector('span[data-bangumiid]') || li.querySelector('span[data-src]');
      const bangumiId = extractBangumiId(href) || cleanText(spanEl?.getAttribute('data-bangumiid'));
      if (!bangumiId || seen.has(bangumiId)) continue;
      seen.add(bangumiId);

      const title = cleanText(linkEl?.getAttribute('title') || linkEl?.textContent);
      if (!title) continue;

      const cover = resolveUrl(origin, spanEl?.getAttribute('data-src') || li.querySelector('img')?.getAttribute('src'));
      const updateText = cleanText(li.querySelector('.date-text')?.textContent);
      const detailUrl = `${origin}/Home/Bangumi/${bangumiId}`;

      const tags = [];
      if (dayLabel) {
        tags.push(dayCode ? { name: dayLabel, params: { day: dayCode } } : dayLabel);
      }
      if (updateText) tags.push(updateText);

      cards.push({
        id: hash(`${sourceId}:bangumi:${bangumiId}`),
        title,
        cover,
        url: detailUrl,
        mode: 'magnet',
        description: updateText || undefined,
        tags,
        action: {
          sourceId,
          entry: 'entryPost',
          params: { type: 'bangumi', id: bangumiId, url: detailUrl },
        },
      });
    }
  }
  return cards;
};

const parseSeasonOptions = (html) => {
  const navEnd = html.indexOf('id="sk-container"');
  const slice = navEnd > 0 ? html.slice(0, navEnd) : html.slice(0, 32000);
  const { document } = parseHTML(slice);
  const seen = new Set();
  const seasons = [];

  for (const a of document.querySelectorAll('.date-select a[data-year][data-season]')) {
    const year = cleanText(a.getAttribute('data-year'));
    const season = cleanText(a.getAttribute('data-season'));
    const key = `${year}-${season}`;
    if (!year || !season || seen.has(key)) continue;
    seen.add(key);
    seasons.push([year, season]);
    if (seasons.length >= MAX_SEASON_ITEMS) break;
  }
  return seasons.length ? seasons : FALLBACK_SEASONS;
};

export const entryMeta = async ({ origin }) => {
  const seasons = await fetchHtml(`${origin}/`, { cached: true })
    .then(parseSeasonOptions)
    .catch(() => FALLBACK_SEASONS);

  return [
    { mode: 'line', name: '视图' },
    { mode: 'radio', name: '番组排期', params: {} },
    { mode: 'radio', name: '最新种子', params: { view: 'classic' } },

    { mode: 'line', name: '星期 / 类型' },
    { mode: 'radio', name: '全部', params: {} },
    ...DAY_OF_WEEK_LIST.map(([code, label]) => ({
      mode: 'radio',
      name: label,
      params: { day: code },
    })),

    { mode: 'line', name: '季度番组' },
    { mode: 'radio', name: '当季新番', params: {} },
    ...seasons.map(([year, season]) => ({
      mode: 'radio',
      name: `${year} ${season}季`,
      params: { year, season },
    })),
  ];
};

const parseClassicList = async ({ origin, sourceId, page }) => {
  const url = `${origin}/Home/Classic/${page}`;
  const html = await fetchHtml(url);
  const { document } = parseHTML(truncateEpisodeRows(html, 60));
  const rows = [...document.querySelectorAll('#sk-body table tbody tr')];

  const entries = [];
  for (const tr of rows) {
    const tds = [...tr.querySelectorAll('td')];
    if (tds.length < 4) continue;
    const updateTime = cleanText(tds[0]?.textContent);
    const groupLink = tds[1]?.querySelector('a[href*="/Home/PublishGroup/"]');
    const groupName = cleanText(groupLink?.textContent || tds[1]?.textContent);
    const pubgroupId = extractPublishGroupId(groupLink?.getAttribute('href'));

    const epLink = tds[2]?.querySelector('a[href*="/Home/Episode/"]');
    const magnetEl = tds[2]?.querySelector('a[data-clipboard-text^="magnet:"]');
    const title = cleanText(epLink?.textContent);
    const epHref = epLink?.getAttribute('href') || '';
    const epHash = extractEpisodeHash(epHref);
    const magnet = cleanText(magnetEl?.getAttribute('data-clipboard-text'));
    const size = cleanText(tds[3]?.textContent);
    if (!title || (!epHash && !magnet)) continue;

    entries.push({
      epHash: epHash || extractInfoHash(magnet),
      title,
      groupName,
      pubgroupId,
      size,
      updateTime,
      magnet,
      detailUrl: epHash ? `${origin}/Home/Episode/${epHash}` : resolveUrl(origin, epHref),
    });
  }

  console.info(`[Mikan] entryList classic page=${page} fetched=${entries.length}`);
  return entries.map((item) => {
    const tags = [item.size, item.updateTime].filter(Boolean);
    const author = item.groupName
      ? (item.pubgroupId ? { name: item.groupName, params: { pubgroup: item.pubgroupId } } : item.groupName)
      : undefined;

    return {
      id: hash(`${sourceId}:ep:${item.epHash || item.title}`),
      title: item.title,
      url: item.detailUrl,
      mode: 'magnet',
      author,
      description: [item.groupName, item.size, item.updateTime].filter(Boolean).join(' · ') || undefined,
      tags,
      action: {
        sourceId,
        entry: 'entryPost',
        params: { type: 'episode', hash: item.epHash, url: item.detailUrl },
      },
      items: item.magnet ? [{ type: 'magnet', title: item.title, data: [item.magnet] }] : undefined,
    };
  });
};

const parseSearchList = async ({ origin, sourceId, word, subgroup, page }) => {
  const query = {
    searchstr: word,
    subgroupid: subgroup || undefined,
  };
  const url = buildUrl(origin, '/Home/Search', query);
  const html = await fetchHtml(url, { cached: true });

  // Agent: 按当前页需动态截断超大搜索表，最多保留 150 行种子以保证手机端解析流畅
  const maxRows = Math.min(page * PAGE_SIZE + 30, 150);
  const { document } = parseHTML(truncateEpisodeRows(html, maxRows));

  const cards = [];
  const seenBangumi = new Set();

  // 1. 顶部相关番剧卡片（自带高清番剧封面）
  for (const li of document.querySelectorAll('.central-container ul.an-ul > li')) {
    const linkEl = li.querySelector('a[href*="/Home/Bangumi/"]');
    const bangumiId = extractBangumiId(linkEl?.getAttribute('href'));
    if (!bangumiId || seenBangumi.has(bangumiId)) continue;
    seenBangumi.add(bangumiId);

    const textEl = li.querySelector('.an-text');
    const title = cleanText(textEl?.getAttribute('title') || textEl?.textContent);
    if (!title) continue;
    const cover = resolveUrl(origin, li.querySelector('span[data-src]')?.getAttribute('data-src'));
    const detailUrl = `${origin}/Home/Bangumi/${bangumiId}`;

    cards.push({
      id: hash(`${sourceId}:bangumi:${bangumiId}`),
      title,
      cover,
      url: detailUrl,
      mode: 'magnet',
      tags: ['番组'],
      action: {
        sourceId,
        entry: 'entryPost',
        params: { type: 'bangumi', id: bangumiId, url: detailUrl },
      },
    });
  }

  // 2. 下方匹配种子行
  const torrentCards = [];
  for (const tr of document.querySelectorAll('tr.js-search-results-row')) {
    const checkbox = tr.querySelector('input.js-episode-select[data-magnet]');
    const epLink = tr.querySelector('a.magnet-link-wrap[href*="/Home/Episode/"]');
    const magnetEl = tr.querySelector('a.js-magnet[data-clipboard-text^="magnet:"]');
    const title = cleanText(epLink?.textContent);
    const epHash = extractEpisodeHash(epLink?.getAttribute('href'));
    const magnet = cleanText(magnetEl?.getAttribute('data-clipboard-text') || checkbox?.getAttribute('data-magnet'));
    if (!title || (!epHash && !magnet)) continue;

    const tds = [...tr.querySelectorAll('td')];
    const size = cleanText(tds[2]?.textContent);
    const updateTime = cleanText(tds[3]?.textContent);
    const detailUrl = epHash ? `${origin}/Home/Episode/${epHash}` : resolveUrl(origin, epLink?.getAttribute('href'));

    torrentCards.push({
      id: hash(`${sourceId}:ep:${epHash || extractInfoHash(magnet) || title}`),
      title,
      url: detailUrl,
      mode: 'magnet',
      description: [size, updateTime].filter(Boolean).join(' · ') || undefined,
      tags: [size, updateTime].filter(Boolean),
      action: {
        sourceId,
        entry: 'entryPost',
        params: { type: 'episode', hash: epHash, url: detailUrl },
      },
      items: magnet ? [{ type: 'magnet', title, data: [magnet] }] : undefined,
    });
  }

  const combined = [...cards, ...torrentCards];
  const start = (page - 1) * PAGE_SIZE;
  const paged = combined.slice(start, start + PAGE_SIZE);

  console.info(
    `[Mikan] entryList search word="${word}" page=${page} bangumi=${cards.length} torrents=${torrentCards.length} returned=${paged.length}`,
  );
  return paged;
};

const parsePublishGroupList = async ({ origin, sourceId, pubgroup, page }) => {
  const url = `${origin}/Home/PublishGroup/${encodeURIComponent(pubgroup)}`;
  const html = await fetchHtml(url, { cached: true });

  // Agent: 按页动态放宽季度块截断上限，避免 3MB+ 年表整页解析
  const maxBlocks = Math.min(page * 6 + 6, 40);
  const { document } = parseHTML(truncateTimelineBlocks(html, maxBlocks));
  const groupTitle = cleanText(document.querySelector('.pubgroup-header')?.textContent).replace(/作品年表.*$/, '').trim();

  const seen = new Set();
  const cards = [];

  for (const block of document.querySelectorAll('.js-sort-item.pubgroup-timeline-item')) {
    const seasonDate = cleanText(block.querySelector('.pubgroup-date')?.textContent);
    for (const li of block.querySelectorAll('ul.pubgroup-ul > li')) {
      const linkEl = li.querySelector('a.an-text[href*="/Home/Bangumi/"]') || li.querySelector('a[href*="/Home/Bangumi/"]');
      const href = linkEl?.getAttribute('href') || '';
      const bangumiId = extractBangumiId(href) || cleanText(li.getAttribute('data-bangumiid'));
      if (!bangumiId || seen.has(bangumiId)) continue;
      seen.add(bangumiId);

      const subgroupId = cleanText(li.getAttribute('data-subtitlegroupid')) || extractHashSubgroupId(href);
      const title = cleanText(linkEl?.getAttribute('title') || linkEl?.textContent);
      if (!title) continue;

      const cover = resolveUrl(origin, li.querySelector('span[data-src]')?.getAttribute('data-src'));
      const detailUrl = subgroupId
        ? `${origin}/Home/Bangumi/${bangumiId}#${subgroupId}`
        : `${origin}/Home/Bangumi/${bangumiId}`;

      const tags = [seasonDate, groupTitle].filter(Boolean);
      cards.push({
        id: hash(`${sourceId}:bangumi:${bangumiId}`),
        title,
        cover,
        url: detailUrl,
        mode: 'magnet',
        author: groupTitle ? { name: groupTitle, params: { pubgroup } } : undefined,
        description: seasonDate || undefined,
        tags,
        action: {
          sourceId,
          entry: 'entryPost',
          params: { type: 'bangumi', id: bangumiId, subgroupId: subgroupId || undefined, url: detailUrl },
        },
      });
    }
  }

  const start = (page - 1) * PAGE_SIZE;
  const paged = cards.slice(start, start + PAGE_SIZE);
  console.info(`[Mikan] entryList pubgroup=${pubgroup} page=${page} total=${cards.length} returned=${paged.length}`);
  return paged;
};

export const entryList = async ({ origin, sourceId, params }) => {
  const { word, view, day, year, season, pubgroup, subgroup, page } = params;
  const pageNum = Math.max(1, Number(page) || 1);
  const present = P.when((v) => v != null && String(v).trim() !== '');

  return match({ word, pubgroup, view })
    .with({ word: present }, () =>
      parseSearchList({
        origin,
        sourceId,
        word: String(word).trim(),
        subgroup: subgroup ? String(subgroup).trim() : '',
        page: pageNum,
      }),
    )
    .with({ pubgroup: present }, () =>
      parsePublishGroupList({
        origin,
        sourceId,
        pubgroup: String(pubgroup).trim(),
        page: pageNum,
      }),
    )
    .with({ view: 'classic' }, () => parseClassicList({ origin, sourceId, page: pageNum }))
    .otherwise(async () => {
      const hasSeason = Boolean(year && season);
      const url = hasSeason
        ? buildUrl(origin, '/Home/BangumiCoverFlowByDayOfWeek', {
            year: String(year).trim(),
            seasonStr: String(season).trim(),
          })
        : `${origin}/`;
      const html = await fetchHtml(url, { cached: true });
      const allCards = parseBangumiCoverFlow(html, {
        origin,
        sourceId,
        dayFilter: day != null ? String(day).trim() : '',
      });
      const start = (pageNum - 1) * PAGE_SIZE;
      const paged = allCards.slice(start, start + PAGE_SIZE);
      console.info(
        `[Mikan] entryList bangumi season=${hasSeason ? `${year}${season}` : 'current'} day=${day ?? 'all'} page=${pageNum} total=${allCards.length} returned=${paged.length}`,
      );
      return paged;
    });
};

const parseEpisodeTableRows = (tableEl, subgroupName) => {
  const rows = [...(tableEl?.querySelectorAll('tbody > tr') ?? [])];
  const results = [];
  for (const tr of rows) {
    const linkEl = tr.querySelector('a.magnet-link-wrap[href*="/Home/Episode/"]');
    const magnetEl = tr.querySelector('a.js-magnet[data-clipboard-text^="magnet:"]');
    const checkbox = tr.querySelector('input.js-episode-select[data-magnet]');
    const rawTitle = cleanText(linkEl?.textContent);
    const magnet = cleanText(magnetEl?.getAttribute('data-clipboard-text') || checkbox?.getAttribute('data-magnet'));
    if (!magnet) continue;

    const tds = [...tr.querySelectorAll('td')];
    const size = cleanText(tds[2]?.textContent);
    const updateTime = cleanText(tds[3]?.textContent);
    results.push({
      type: 'magnet',
      title: formatEpisodeTitle(rawTitle || magnet, subgroupName, size),
      data: [magnet],
      updateTime,
    });
  }
  return results;
};

const parseBangumiPost = async ({ origin, sourceId, bangumiId, preferredSubgroupId }) => {
  const detailUrl = `${origin}/Home/Bangumi/${bangumiId}`;
  const html = await fetchHtml(detailUrl, { cached: true });
  const { document } = parseHTML(stripMobileSection(html));

  const titleEl = document.querySelector('#sk-container .bangumi-title') || document.querySelector('.bangumi-title');
  const title = cleanText(titleEl?.textContent);
  if (!title) throw new Error(`蜜柑未找到番剧 (${bangumiId})`);

  const posterEl = document.querySelector('#sk-container .bangumi-poster') || document.querySelector('.bangumi-poster');
  const cover = extractBgUrl(origin, posterEl?.getAttribute('style'));

  const infoLines = [...document.querySelectorAll('#sk-container .leftbar-container > p.bangumi-info')]
    .map((p) => cleanText(p.textContent))
    .filter(Boolean);

  let dayLabel = '';
  let epCount = '';
  for (const line of infoLines) {
    if (line.startsWith('放送日期：')) dayLabel = line.replace('放送日期：', '').trim();
    if (line.startsWith('总集数：')) epCount = line.replace('总集数：', '').trim();
  }

  const rawDesc = cleanText(document.querySelector('#sk-container .header2-desc')?.textContent);
  const descParts = [];
  if (infoLines.length) descParts.push(infoLines.join('\n'));
  if (rawDesc) descParts.push(rawDesc.slice(0, 1500));

  // 解析所有字幕组区块与磁力列表
  const central = document.querySelector('#sk-container .central-container') || document;
  const subgroupHeaders = [...central.querySelectorAll('.subgroup-text[id]')];
  const groups = [];

  for (const header of subgroupHeaders) {
    const subgroupId = cleanText(header.getAttribute('id'));
    const pubLink = header.querySelector('a[href*="/Home/PublishGroup/"]');
    const firstLink = pubLink || header.querySelector('a');
    const subgroupName = cleanText(firstLink?.textContent || header.textContent).replace(/订阅.*$/, '').trim() || '未知字幕组';
    const pubgroupId = extractPublishGroupId(pubLink?.getAttribute('href'));

    // 紧随 .subgroup-text 之后的 .episode-table（及可选 .js-expand-episode）
    let tableEl = null;
    let expandEl = null;
    let sib = header.nextElementSibling;
    while (sib && !sib.classList.contains('subgroup-text')) {
      if (sib.classList.contains('episode-table')) tableEl = sib;
      if (sib.classList.contains('js-expand-episode')) expandEl = sib;
      sib = sib.nextElementSibling;
    }

    const episodes = parseEpisodeTableRows(tableEl, subgroupName);
    groups.push({
      subgroupId,
      subgroupName,
      pubgroupId,
      episodes,
      hasMore: Boolean(expandEl),
    });
  }

  // 若用户从指定字幕组入口进入，将该字幕组排到首位
  if (preferredSubgroupId) {
    const idx = groups.findIndex((g) => g.subgroupId === preferredSubgroupId);
    if (idx > 0) {
      const [picked] = groups.splice(idx, 1);
      groups.unshift(picked);
    }
  }

  // 仅当单字幕组或显式定位某字幕组且存在折叠时，补拉一次完整集数表（避免多字幕组并发风暴）
  const expandTarget =
    preferredSubgroupId
      ? groups.find((g) => g.subgroupId === preferredSubgroupId && g.hasMore)
      : (groups.length === 1 && groups[0].hasMore ? groups[0] : null);
  if (expandTarget) {
    const expandUrl = buildUrl(origin, '/Home/ExpandEpisodeTable', {
      bangumiId,
      subtitleGroupId: expandTarget.subgroupId,
      take: 65,
    });
    const expanded = await fetchHtml(expandUrl, { cached: true })
      .then((frag) => parseEpisodeTableRows(parseHTML(frag).document.querySelector('.episode-table'), expandTarget.subgroupName))
      .catch(() => []);
    if (expanded.length > expandTarget.episodes.length) {
      expandTarget.episodes = expanded;
    }
  }

  const seenMagnet = new Set();
  const items = [];
  for (const group of groups) {
    for (const ep of group.episodes) {
      const magnet = ep.data[0];
      const key = extractInfoHash(magnet) || magnet;
      if (seenMagnet.has(key)) continue;
      seenMagnet.add(key);
      items.push({ type: 'magnet', title: ep.title, data: [magnet] });
    }
  }

  const tags = [];
  if (dayLabel) {
    const dayCode = DAY_CODE_BY_LABEL[dayLabel];
    tags.push(dayCode ? { name: dayLabel, params: { day: dayCode } } : dayLabel);
  }
  if (epCount) tags.push(`共${epCount}集`);
  for (const g of groups.slice(0, 8)) {
    tags.push(g.pubgroupId ? { name: g.subgroupName, params: { pubgroup: g.pubgroupId } } : g.subgroupName);
  }

  const primaryGroup = groups[0];
  const author = primaryGroup
    ? (primaryGroup.pubgroupId
        ? { name: primaryGroup.subgroupName, params: { pubgroup: primaryGroup.pubgroupId } }
        : primaryGroup.subgroupName)
    : undefined;

  console.info(`[Mikan] entryPost bangumi [${title}] (${bangumiId}), groups=${groups.length}, items=${items.length}`);
  return {
    id: hash(`${sourceId}:bangumi:${bangumiId}`),
    title,
    cover,
    url: detailUrl,
    mode: 'magnet',
    author,
    description: descParts.join('\n\n') || undefined,
    tags,
    items,
  };
};

const parseEpisodePost = async ({ origin, sourceId, epHash }) => {
  const detailUrl = `${origin}/Home/Episode/${epHash}`;
  const html = await fetchHtml(detailUrl);
  const { document } = parseHTML(stripMobileSection(html));

  const rawTitle = cleanText(
    document.querySelector('#sk-container .episode-title')?.textContent ||
      document.querySelector('title')?.textContent?.replace(/\s*-\s*Mikan Project$/i, ''),
  );
  if (!rawTitle) throw new Error(`蜜柑未找到种子详情 (${epHash})`);

  const magnetHref = cleanText(
    document.querySelector('#sk-container a[href^="magnet:"]')?.getAttribute('href') ||
      document.querySelector('a[href^="magnet:"]')?.getAttribute('href'),
  );
  if (!magnetHref) throw new Error(`蜜柑种子页缺少磁力链接 (${epHash})`);

  const posterEl = document.querySelector('#sk-container .bangumi-poster');
  const cover = extractBgUrl(origin, posterEl?.getAttribute('style'));

  const bangumiLink = document.querySelector('#sk-container .bangumi-title a[href*="/Home/Bangumi/"]');
  const bangumiTitle = cleanText(bangumiLink?.textContent);

  const pubLink = document.querySelector('#sk-container .leftbar-container a[href*="/Home/PublishGroup/"]');
  const groupName = cleanText(pubLink?.textContent);
  const pubgroupId = extractPublishGroupId(pubLink?.getAttribute('href'));

  const infoLines = [...document.querySelectorAll('#sk-container .leftbar-container p.bangumi-info')]
    .map((p) => cleanText(p.textContent))
    .filter(Boolean);

  let size = '';
  let pubDate = '';
  for (const line of infoLines) {
    if (line.startsWith('文件大小：')) size = line.replace('文件大小：', '').trim();
    if (line.startsWith('发布日期：')) pubDate = line.replace('发布日期：', '').trim();
  }

  // 去掉末尾重复的文件大小标记
  const title = size ? rawTitle.replace(new RegExp(`\\s*\\[${size.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]\\s*$`), '').trim() : rawTitle;

  const descEl = document.querySelector('#sk-container .episode-desc');
  if (descEl) {
    for (const ad of descEl.querySelectorAll('a[href*="tmall.com"], img[src*="/images/SSWJ/"], img[src*="goatcounter"]')) {
      ad.remove();
    }
  }
  const extraDesc = descEl
    ? String(descEl.innerHTML || '')
        .replace(/<(?:br|hr)\s*\/?>/gi, '\n')
        .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/gi, "'")
        .split('\n')
        .map((line) => cleanText(line))
        .filter(Boolean)
        .join('\n')
    : '';
  const summary = [
    groupName ? `字幕组：${groupName}` : '',
    size ? `大小：${size}` : '',
    pubDate ? `发布：${pubDate}` : '',
    `Hash: ${epHash.slice(0, 12)}`,
  ]
    .filter(Boolean)
    .join(' · ');
  const description = [summary, extraDesc ? extraDesc.slice(0, 1200) : ''].filter(Boolean).join('\n\n');

  const tags = [];
  if (bangumiTitle) tags.push({ name: bangumiTitle, params: { word: bangumiTitle } });
  if (size) tags.push(size);
  if (pubDate) tags.push(pubDate);

  const author = groupName
    ? (pubgroupId ? { name: groupName, params: { pubgroup: pubgroupId } } : groupName)
    : undefined;

  console.info(`[Mikan] entryPost episode [${title}] (${epHash.slice(0, 10)})`);
  return {
    id: hash(`${sourceId}:ep:${epHash}`),
    title,
    cover,
    url: detailUrl,
    mode: 'magnet',
    author,
    description: description || undefined,
    tags,
    items: [{ type: 'magnet', title, data: [magnetHref] }],
  };
};

export const entryPost = async ({ origin, sourceId, params }) => {
  const rawUrl = String(params.url || params.link || '').trim();
  const epHash =
    (params.type === 'episode' && params.hash ? String(params.hash).trim() : '') ||
    extractEpisodeHash(rawUrl) ||
    (/^[0-9a-fA-F]{32,64}$/.test(String(params.id || '').trim()) ? String(params.id).trim().toLowerCase() : '');

  if (epHash) {
    return parseEpisodePost({ origin, sourceId, epHash });
  }

  const bangumiId =
    extractBangumiId(rawUrl) ||
    (/^\d+$/.test(String(params.id || '').trim()) ? String(params.id).trim() : '');
  if (!bangumiId) {
    throw new Error(`无法从蜜柑链接识别番剧或种子 ID: ${rawUrl || JSON.stringify(params)}`);
  }

  const preferredSubgroupId =
    String(params.subgroupId || '').trim() || extractHashSubgroupId(rawUrl);

  return parseBangumiPost({ origin, sourceId, bangumiId, preferredSubgroupId });
};
