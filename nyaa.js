const { parseHTML } = await import('https://gcore.jsdelivr.net/npm/linkedom/worker.min.js');
const { match, P } = await import('https://gcore.jsdelivr.net/npm/ts-pattern/dist/index.js');

// Agent: Nyaa 表站（全年龄）磁力规则源，支持多维筛选、排序、上传者检索与详情解析
export default {
  id: 'nyaa',
  baseHost: 'nyaa.si',
  name: 'Nyaa',
  hosts: ['nyaa.si'],
  mode: 'magnet',
  postPatterns: ['^/view/\\d+'],
  tags: ['磁力', '动漫'],
  layout: 'singleRow',
};


const CATEGORIES = [
  ['0_0', '全部分类', 'All categories'],
  ['1_0', '动画 · 全部', 'Anime - All'],
  ['1_2', '动画 · 英语字幕', 'Anime - English'],
  ['1_3', '动画 · 非英语字幕', 'Anime - Non-English'],
  ['1_4', '动画 · 生肉', 'Anime - Raw'],
  ['1_1', '动画 · AMV', 'Anime - AMV'],
  ['2_0', '音频 · 全部', 'Audio - All'],
  ['2_1', '音频 · 无损', 'Audio - Lossless'],
  ['2_2', '音频 · 有损', 'Audio - Lossy'],
  ['3_0', '书籍 · 全部', 'Literature - All'],
  ['3_1', '书籍 · 英语翻译', 'Literature - English'],
  ['3_2', '书籍 · 非英语翻译', 'Literature - Non-English'],
  ['3_3', '书籍 · 生肉', 'Literature - Raw'],
  ['4_0', '真人 · 全部', 'Live Action - All'],
  ['4_1', '真人 · 英语字幕', 'Live Action - English'],
  ['4_3', '真人 · 非英语字幕', 'Live Action - Non-English'],
  ['4_2', '真人 · 偶像/PV', 'Live Action - Idol/PV'],
  ['4_4', '真人 · 生肉', 'Live Action - Raw'],
  ['5_0', '图片 · 全部', 'Pictures - All'],
  ['5_1', '图片 · 画集/CG', 'Pictures - Graphics'],
  ['5_2', '图片 · 照片', 'Pictures - Photos'],
  ['6_0', '软件 · 全部', 'Software - All'],
  ['6_1', '软件 · 应用', 'Software - Apps'],
  ['6_2', '软件 · 游戏', 'Software - Games'],
];

const CATEGORY_MAP = Object.fromEntries(CATEGORIES.map(([code, zh, en]) => [code, { zh, en }]));

const isEn = (lang) => String(lang || '').toLowerCase().startsWith('en');

const t = (lang, zh, en) => (isEn(lang) ? en : zh);

const formatCategory = (code, fallback, lang) => {
  const entry = CATEGORY_MAP[code];
  if (entry) return isEn(lang) ? entry.en : entry.zh;
  return fallback || code || '';
};

const extractCategoryCode = (href) => {
  const m = String(href || '').match(/[?&]c=(\d+_\d+)/);
  return m ? m[1] : '';
};

const extractViewId = (href) => {
  const m = String(href || '').match(/\/view\/(\d+)/);
  return m ? m[1] : '';
};

const extractInfoHash = (magnet) => {
  const m = String(magnet || '').match(/xt=urn:btih:([^&]+)/i);
  return m ? m[1].toLowerCase() : '';
};

export const entryMeta = async ({ lang }) => [
  { mode: 'line', name: t(lang, '排序', 'Sort') },
  { mode: 'radio', name: t(lang, '最新发布', 'Latest'), params: {} },
  { mode: 'radio', name: t(lang, '做种最多', 'Most Seeders'), params: { s: 'seeders', o: 'desc' } },
  { mode: 'radio', name: t(lang, '完成最多', 'Most Downloads'), params: { s: 'downloads', o: 'desc' } },
  { mode: 'radio', name: t(lang, '体积最大', 'Largest Size'), params: { s: 'size', o: 'desc' } },
  { mode: 'radio', name: t(lang, '评论最多', 'Most Comments'), params: { s: 'comments', o: 'desc' } },

  { mode: 'line', name: t(lang, '筛选', 'Filter') },
  { mode: 'radio', name: t(lang, '全部资源', 'All'), params: { f: '0' } },
  { mode: 'radio', name: t(lang, '排除重制', 'No Remakes'), params: { f: '1' } },
  { mode: 'radio', name: t(lang, '仅可信源', 'Trusted Only'), params: { f: '2' } },

  { mode: 'line', name: t(lang, '分类', 'Category') },
  ...CATEGORIES.map(([code, zh, en]) => ({
    mode: 'radio',
    name: isEn(lang) ? en : zh,
    params: { c: code },
  })),
];

export const entryList = async ({ origin, sourceId, lang, params }) => {
  const { word, page, user, c, f, s, o } = params;
  const present = P.when((v) => v != null && String(v).trim() !== '');
  const query = {
    c: c && c !== '0_0' ? c : undefined,
    f: f && f !== '0' ? f : undefined,
    s: s || undefined,
    o: s ? (o || 'desc') : undefined,
    q: word ? String(word).trim() : undefined,
    p: Number(page) > 1 ? Number(page) : undefined,
  };

  const url = match({ user })
    .with({ user: present }, () => buildUrl(origin, `/user/${encodeURIComponent(String(user).trim())}`, query))
    .otherwise(() => buildUrl(origin, '/', query));

  const html = await fetch(url, { cloudflare: true }).then((r) => r.text());

  const { document } = parseHTML(html);
  const rows = [...document.querySelectorAll('table.torrent-list tbody tr')];

  return rows
    .map((row) => {
      const td = row.querySelectorAll('td');
      if (!td || td.length < 3) return null;

      const catLink = td[0].querySelector('a');
      const catCode = extractCategoryCode(catLink?.getAttribute('href'));
      const catTitle = catLink?.getAttribute('title')?.trim() || '';

      const titleEl = td[1].querySelector('a:not(.comments)');
      const title = titleEl?.getAttribute('title')?.trim() || titleEl?.textContent?.trim() || '';
      const detailHref = titleEl?.getAttribute('href') || '';
      const detailUrl = detailHref.startsWith('http') ? detailHref : `${origin}${detailHref}`;
      const viewId = extractViewId(detailHref);

      const magnetEl = td[2].querySelector('a[href^="magnet:"]');
      const magnetHref = magnetEl?.getAttribute('href') || '';
      if (!magnetHref) return null;

      const size = td[3]?.textContent?.trim() || '';
      const dateText = td[4]?.textContent?.trim() || '';
      const seeders = td[5]?.textContent?.trim() || '';
      const leechers = td[6]?.textContent?.trim() || '';
      const downloads = td[7]?.textContent?.trim() || '';
      const trusted = row.classList?.contains('success') || String(row.getAttribute('class') || '').includes('success');

      const tags = [];
      if (catCode) {
        tags.push({ name: formatCategory(catCode, catTitle, lang), params: { c: catCode } });
      }
      if (trusted) tags.push(t(lang, '可信', 'Trusted'));
      if (size) tags.push(size);
      if (seeders) tags.push(`↑${seeders}`);
      if (downloads) tags.push(`✓${downloads}`);

      const descParts = [
        size,
        seeders || leechers || downloads ? `↑${seeders || 0} ↓${leechers || 0} ✓${downloads || 0}` : '',
        dateText ? dateText.slice(0, 10) : '',
      ].filter(Boolean);

      const itemKey = viewId || extractInfoHash(magnetHref) || magnetHref;

      return {
        id: hash(`${sourceId}:${itemKey}`),
        title,
        url: detailUrl,
        mode: 'magnet',
        description: descParts.join(' · '),
        tags,
        action: { sourceId, entry: 'entryPost', params: { url: detailUrl } },
        items: [{ type: 'magnet', title, data: [magnetHref] }],
      };
    })
    .filter(Boolean);
};

export const entryPost = async ({ origin, sourceId, lang, params }) => {
  const rawUrl = params.url || params.link || (params.id ? `${origin}/view/${params.id}` : '');
  if (!rawUrl) throw new Error('Missing torrent url');
  const targetUrl = rewriteHost(rawUrl, origin);

  const html = await fetch(targetUrl, { cloudflare: true }).then((r) => r.text());

  const { document } = parseHTML(html);
  const title = document.querySelector('h3.panel-title')?.textContent?.trim()
    || document.querySelector('meta[property="og:title"]')?.getAttribute('content')?.replace(/\s*::\s*Nyaa$/i, '').trim()
    || '';

  const magnetHref = document.querySelector('a[href^="magnet:"]')?.getAttribute('href') || '';
  if (!magnetHref) throw new Error('Magnet link not found');

  const viewId = extractViewId(targetUrl);
  const infoHash = document.querySelector('kbd')?.textContent?.trim() || extractInfoHash(magnetHref);

  // 解析顶部详情面板键值对
  const panelRows = [...document.querySelectorAll('.panel .panel-body > .row')];
  let catCode = '';
  let catFallback = '';
  let submitterName = '';
  let submitterUser = '';
  let size = '';
  let dateText = '';
  let seeders = '';
  let leechers = '';
  let completed = '';

  for (const r of panelRows) {
    const cols = [...r.querySelectorAll('[class*="col-md-"]')];
    for (let i = 0; i + 1 < cols.length; i += 2) {
      const label = cols[i].textContent.trim().toLowerCase();
      const valueEl = cols[i + 1];
      const valueText = valueEl.textContent.trim();
      if (label.startsWith('category')) {
        const links = [...valueEl.querySelectorAll('a[href*="c="]')];
        const lastLink = links[links.length - 1];
        catCode = extractCategoryCode(lastLink?.getAttribute('href'));
        catFallback = valueText.replace(/\s+/g, ' ');
      } else if (label.startsWith('date')) {
        dateText = valueText.replace(/\s*UTC$/i, '').trim();
      } else if (label.startsWith('submitter')) {
        const userLink = valueEl.querySelector('a[href^="/user/"]');
        submitterName = userLink?.textContent?.trim() || valueText;
        submitterUser = userLink?.textContent?.trim() || '';
      } else if (label.startsWith('seeders')) {
        seeders = valueText;
      } else if (label.startsWith('leechers')) {
        leechers = valueText;
      } else if (label.startsWith('file size')) {
        size = valueText;
      } else if (label.startsWith('completed')) {
        completed = valueText;
      }
    }
  }

  const tags = [];
  if (catCode) {
    tags.push({ name: formatCategory(catCode, catFallback, lang), params: { c: catCode } });
  }
  if (size) tags.push(size);
  if (seeders) tags.push(`↑${seeders}`);
  if (completed) tags.push(`✓${completed}`);

  const rawDesc = document.querySelector('#torrent-description')?.textContent?.trim() || '';
  const files = [...document.querySelectorAll('.torrent-file-list li')]
    .filter((li) => !li.querySelector('ul'))
    .map((li) => li.textContent.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const summaryHeader = [
    size,
    seeders || leechers || completed ? `↑${seeders || 0} ↓${leechers || 0} ✓${completed || 0}` : '',
    dateText,
    infoHash ? `Hash: ${infoHash.slice(0, 12)}` : '',
  ].filter(Boolean).join(' · ');

  const descBlocks = [summaryHeader];
  if (rawDesc && rawDesc !== '#### No description.') {
    descBlocks.push(rawDesc.slice(0, 1200));
  }
  if (files.length) {
    const preview = files.slice(0, 8).map((f) => `• ${f}`).join('\n');
    const suffix = files.length > 8 ? `\n… (${t(lang, `共 ${files.length} 个文件`, `${files.length} files total`)})` : '';
    descBlocks.push(`${t(lang, '文件列表', 'Files')}:\n${preview}${suffix}`);
  }

  const author = submitterUser
    ? { name: submitterName, params: { user: submitterUser } }
    : (submitterName ? { name: submitterName } : undefined);

  return {
    id: hash(`${sourceId}:${viewId || infoHash || magnetHref}`),
    title,
    url: targetUrl,
    mode: 'magnet',
    author,
    description: descBlocks.filter(Boolean).join('\n\n'),
    tags,
    items: [{ type: 'magnet', title, data: [magnetHref] }],
  };
};
