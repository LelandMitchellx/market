const { parseHTML } = await import('https://gcore.jsdelivr.net/npm/linkedom/worker.min.js');
const { match, P } = await import('https://gcore.jsdelivr.net/npm/ts-pattern/dist/index.js');

// Agent: 爱看吧 (ik8.info) 小说规则源；正文由章节页内嵌签名参数 POST /conapi.php 获取
export default {
  id: 'ik8.info',
  baseHost: 'ik8.info',
  name: '爱看吧',
  hosts: ['ik8.info', 'ik8.net'],
  mode: 'novel',
  postPatterns: ['^/book\\d+/?$'],
  tags: ['小说'],
  nsfw: true,
};

const CATEGORIES = [
  { id: '1', name: '长篇' },
  { id: '2', name: '综合' },
  { id: '3', name: '武侠' },
  { id: '4', name: '历史' },
  { id: '5', name: '都市' },
  { id: '6', name: '玄幻' },
  { id: '7', name: '女生' },
  { id: '8', name: '其他' },
  { id: '9', name: '现代' },
];

const PAGE_SIZE = 50;
const searchIdCache = new Map();

const parseDoc = (html) => parseHTML(html).document;
const cleanText = (raw) => String(raw || '').replace(/\\u00a0/g, ' ').replace(/\\s+/g, ' ').trim();
const decodeEntities = (raw) => String(raw || '')
  .replace(/&nbsp;/g, ' ')
  .replace(/&quot;/g, '"')
  .replace(/&#39;/g, "'")
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/&amp;/g, '&');

const extractBookId = (params) => {
  if (params?.id != null && /^\d+$/.test(String(params.id))) return String(params.id);
  const matched = String(params?.url || params?.link || '').match(/\/book(\d+)/);
  return matched?.[1] || '';
};

const parseBookCards = (html, { origin, sourceId }) => {
  const document = parseDoc(html);
  const cards = [...document.querySelectorAll('div.col-12.col-md-4 dl')];
  return cards
    .map((dl) => {
      const link = dl.querySelector('dt a')?.getAttribute('href') || dl.querySelector('dd h3 a')?.getAttribute('href') || '';
      const bookId = link.match(/\/book(\d+)/)?.[1];
      if (!bookId) return null;
      const title = cleanText(dl.querySelector('dd h3 a')?.textContent || dl.querySelector('dt img')?.getAttribute('alt'));
      if (!title) return null;
      const cover = dl.querySelector('dt img')?.getAttribute('src') || '';
      const metas = [...dl.querySelectorAll('dd.book_other')].map((el) => cleanText(el.textContent));
      const author = cleanText(dl.querySelector('dd.book_other span')?.textContent)
        || cleanText((metas.find((t) => t.startsWith('作者')) || '').replace(/^作者[：:]/, ''));
      const status = cleanText((metas.find((t) => t.startsWith('状态')) || '').replace(/^状态[：:]/, ''));
      const updatedAt = cleanText((metas.find((t) => t.startsWith('更新时间')) || '').replace(/^更新时间[：:]/, ''));
      const latest = dl.querySelector('dd.book_other a[href*="/chapter"]');
      const latestTitle = cleanText(latest?.textContent);
      const webUrl = `${origin}/book${bookId}/`;
      const tags = [status, updatedAt, latestTitle ? `最新: ${latestTitle}` : ''].filter(Boolean);
      return {
        id: hash(`${sourceId}:${bookId}`),
        mode: 'novel',
        url: webUrl,
        title,
        cover: cover.startsWith('http') ? cover : cover ? new URL(cover, origin).href : undefined,
        author: author ? { name: author, params: { word: author } } : undefined,
        tags,
        action: { sourceId, entry: 'entryPost', params: { id: bookId, url: webUrl } },
      };
    })
    .filter(Boolean);
};

const fetchSearchId = async ({ origin, word }) => {
  const cached = searchIdCache.get(word);
  if (cached) return cached;
  const url = buildUrl(origin, '/e/search/index.php', { keyboard: word, show: 'title,writer,byr', searchget: '1' });
  const html = await fetch(url).then((r) => r.text());
  const searchId = html.match(/searchid=(\d+)/)?.[1] || '';
  if (searchId) searchIdCache.set(word, searchId);
  return searchId;
};

export const entryMeta = async () => [
  { mode: 'radio', name: '综合', params: { cate: '2' } },
  { mode: 'radio', name: '排行', params: { rank: '1' } },
  { mode: 'line', name: '分类' },
  ...CATEGORIES.map((c) => ({ mode: 'radio', name: c.name, params: { cate: c.id } })),
];

export const entryList = async ({ origin, sourceId, params }) => {
  const { word, cate, rank, page = 1 } = params;
  const pageNo = Math.max(1, Number(page) || 1);
  const present = P.when((v) => v != null && String(v).trim() !== '');
  const keyword = String(word || '').trim();

  const url = match({ keyword, cate, rank })
    .with({ keyword: present }, () => buildUrl(origin, '/e/search/index.php', {
      keyboard: keyword,
      show: 'title,writer,byr',
      searchget: '1',
    }))
    .with({ rank: present }, () => buildUrl(origin, '/top/'))
    .with({ cate: present }, () => (pageNo <= 1
      ? buildUrl(origin, `/booklist${cate}/`)
      : buildUrl(origin, `/booklist${cate}/${pageNo - 1}.html`)))
    .otherwise(() => (pageNo <= 1
      ? buildUrl(origin, '/booklist2/')
      : buildUrl(origin, `/booklist2/${pageNo - 1}.html`)));

  if (keyword && pageNo > 1) {
    const searchId = await fetchSearchId({ origin, word: keyword });
    if (!searchId) return [];
    const pagedUrl = buildUrl(origin, '/e/search/result/index.php', { page: pageNo - 1, searchid: searchId });
    const html = await fetch(pagedUrl).then((r) => r.text());
    return parseBookCards(html, { origin, sourceId });
  }

  const html = await fetch(url).then((r) => r.text());
  return parseBookCards(html, { origin, sourceId });
};

const parseChapterLinks = (html) => {
  const document = parseDoc(html);
  return [...document.querySelectorAll('.book_list2 a[href*="/chapter"]')].map((a) => ({
    href: a.getAttribute('href') || '',
    title: cleanText(a.getAttribute('title')) || cleanText(a.textContent),
  })).filter((c) => c.href);
};

const resolveTotalPages = (html, totalChapters) => {
  const pages = [...html.matchAll(/[?&]p=(\d+)/g)].map((m) => Number(m[1]));
  const maxPage = pages.length ? Math.max(...pages) : 0;
  const byCount = totalChapters ? Math.ceil(totalChapters / PAGE_SIZE) : 1;
  return Math.max(1, maxPage, byCount);
};

export const entryPost = async ({ origin, sourceId, params }) => {
  const bookId = extractBookId(params);
  const rawUrl = params.url || params.link || '';
  const targetUrl = rawUrl
    ? rewriteHost(rawUrl, origin)
    : bookId ? `${origin}/book${bookId}/` : '';
  if (!targetUrl) throw new Error('无法解析书籍地址');

  const html = await fetch(targetUrl).then((r) => r.text());
  const document = parseDoc(html);

  const title = cleanText(document.querySelector('.row.book_info h1')?.textContent || document.querySelector('h1')?.textContent);
  const cover = document.querySelector('.book_info img.img-thumbnail')?.getAttribute('src')
    || document.querySelector('.book_info img')?.getAttribute('src')
    || '';
  const infoItems = [...document.querySelectorAll('.book_info .options ul li')].map((li) => cleanText(li.textContent));
  const author = cleanText(document.querySelector('.book_info .options ul li a')?.textContent);
  const status = cleanText((infoItems.find((t) => t.startsWith('状态')) || '').replace(/^状态[：:]/, ''));
  const introRaw = cleanText(document.querySelector('#intro_pc')?.textContent || '');
  const intro = introRaw.replace(/^小说介绍[：:]\s*/, '').split('您要是觉得《')[0].trim();
  const crumbLinks = [...document.querySelectorAll('.box .title a')];
  const categoryLink = crumbLinks.find((a) => /\/booklist\d+/.test(a.getAttribute('href') || ''));
  const categoryId = (categoryLink?.getAttribute('href') || '').match(/\/booklist(\d+)/)?.[1] || '';

  const totalChapters = Number(document.querySelector('#chapterlist')?.textContent.match(/共(\d+)章/)?.[1] || 0);
  const totalPages = resolveTotalPages(html, totalChapters);

  const chapterHtmls = [html];
  if (totalPages > 1) {
    const rest = await Promise.all(
      Array.from({ length: totalPages - 1 }, (_, i) => {
        const pageUrl = buildUrl(origin, `/book${bookId || targetUrl.match(/\/book(\d+)/)?.[1] || ''}/`, { p: i + 2 });
        return fetch(pageUrl).then((r) => r.text()).catch(() => '');
      }),
    );
    chapterHtmls.push(...rest);
  }

  const seen = new Set();
  const items = [];
  for (const pageHtml of chapterHtmls) {
    for (const ch of parseChapterLinks(pageHtml)) {
      const key = ch.href.replace(/^https?:\/\/[^/]+/, '');
      if (seen.has(key)) continue;
      seen.add(key);
      const chapterUrl = new URL(ch.href, origin).href;
      items.push({
        title: ch.title || '章节',
        data: [],
        action: { sourceId, entry: 'entryPlay', params: { url: chapterUrl, title: ch.title || '' } },
      });
    }
  }

  return {
    id: hash(`${sourceId}:${bookId || targetUrl}`),
    mode: 'novel',
    url: targetUrl,
    title,
    cover: cover.startsWith('http') ? cover : cover ? new URL(cover, origin).href : undefined,
    description: intro || undefined,
    author: author ? { name: author, params: { word: author } } : undefined,
    tags: [
      status,
      categoryId ? { name: CATEGORIES.find((c) => c.id === categoryId)?.name || '分类', params: { cate: categoryId } } : '',
      totalChapters ? `共${totalChapters}章` : '',
    ].filter(Boolean),
    items,
  };
};

const extractPostParams = (html) => {
  const script = (html.match(/\$\.post\(\s*["']\/conapi\.php["'][\s\S]*?["']json["']/) || [''])[0] || html;
  const pick = (key) => {
    const quoted = script.match(new RegExp(`["']?${key}["']?\\s*:\\s*["']([^"']+)["']`));
    if (quoted) return quoted[1];
    const bare = script.match(new RegExp(`["']?${key}["']?\\s*:\\s*(-?\\d+)`));
    return bare ? bare[1] : '';
  };
  const url = pick('url');
  const novel = pick('novel');
  const chapter = pick('chapter');
  const n = pick('n');
  const sign = pick('sign');
  const t = pick('t');
  if (!url || !novel || !chapter || !n || !sign || !t) return null;
  return {
    url,
    mobile: pick('mobile') || '1',
    isk: pick('isk') || '0',
    novel,
    chapter,
    t,
    n,
    sign,
  };
};

export const entryPlay = async ({ origin, params }) => {
  const rawUrl = params.url || params.link || '';
  const chapterUrl = rawUrl ? rewriteHost(rawUrl, origin) : '';
  if (!chapterUrl) throw new Error('无法解析章节地址');
  const html = await fetch(chapterUrl).then((r) => r.text());
  const payload = extractPostParams(html);
  if (!payload) throw new Error('正文参数提取失败，请刷新重试');

  const body = Object.entries(payload)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
  const res = await fetch(buildUrl(origin, '/conapi.php'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'X-Requested-With': 'XMLHttpRequest',
      'Referer': chapterUrl,
    },
    body,
  }).then((r) => r.json());
  if (String(res?.success) !== '1' || !res?.content) {
    throw new Error(`正文加载失败: ${String(res?.content || 'unknown').slice(0, 100)}`);
  }

  const lines = String(res.content)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .split(/\r?\n/)
    .map((line) => cleanText(decodeEntities(line)))
    .filter(Boolean);

  const title = cleanText(parseDoc(html).querySelector('.box.single h1')?.textContent) || cleanText(params.title) || '正文';
  return { title, data: lines };
};
