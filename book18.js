const { parseHTML } = await import('https://gcore.jsdelivr.net/npm/linkedom/worker.min.js');
const { match } = await import('https://gcore.jsdelivr.net/npm/ts-pattern/dist/index.js');

// Agent: 色文网（book18.org）简体中文三合一规则源（长篇小说 + 短篇小说 + 有声小说）：
// 零过盾直连 /zh-hans，自动剥离正文 <span class="d-none">book18.org</span> 反爬水印；
// 长篇章节列表通过 entryPlay 懒加载正文，短篇直出全文，有声小说提取页内 Vue playlist 同域 .webm 直链。
const LANG_PREFIX = '/zh-hans';
const BOOK_PAGE_SIZE = 50;
const CATEGORY_INITIAL_LIMIT = 14;

const SECTION_ITEMS = [
  { name: '长篇小说', section: 'book' },
  { name: '短篇小说', section: 'article' },
  { name: '有声小说', section: 'audio' },
];

const SORT_ITEMS = [
  { name: '最新', sort: '' },
  { name: '最多', sort: 'hits' },
  { name: '最火', sort: 'views' },
  { name: '推荐', sort: 'score' },
  { name: '最好', sort: 'likes' },
];

const CATEGORIES = [
  { id: '15', name: '都市激情' },
  { id: '6', name: '家庭乱伦' },
  { id: '18', name: '人妻交换' },
  { id: '17', name: '另类小说' },
  { id: '16', name: '校园春色' },
  { id: '4', name: '学生校园' },
  { id: '23', name: '乱伦文学' },
  { id: '11', name: '人妻熟女' },
  { id: '5', name: '都市生活' },
  { id: '25', name: '人妻文学' },
  { id: '21', name: '另类文学' },
  { id: '7', name: '强暴虐待' },
  { id: '13', name: '动漫改编' },
  { id: '9', name: '武侠科幻' },
  { id: '12', name: '名人明星' },
  { id: '8', name: '变身系列' },
  { id: '10', name: '经验故事' },
  { id: '14', name: '另类其它' },
  { id: '22', name: '学园文学' },
  { id: '24', name: '短篇文学' },
  { id: '31', name: '性知识' },
  { id: '27', name: '制服文学' },
  { id: '28', name: '正妹文学' },
  { id: '26', name: '武侠文学' },
  { id: '30', name: '异国文学' },
  { id: '20', name: '未分类文章' },
  { id: '29', name: '3P文学' },
  { id: '19', name: '乱伦文章' },
];

export default {
  id: 'book18.org',
  baseHost: 'book18.org',
  name: '色文网',
  hosts: ['book18.org', 'www.book18.org'],
  mode: 'novel',
  postPatterns: [
    '^/(?:zh-hans/)?chapters/[^/]+/?$',
    '^/(?:zh-hans/)?article/\\d+/?$',
    '^/(?:zh-hans/)?audio/\\d+/?$',
    '^/(?:zh-hans/)?\\d+/?$',
  ],
  tags: ['小说', '有声'],
  nsfw: true,
  layout: 'singleRow',
};

const cleanText = (value) => String(value || '').replace(/\s+/g, ' ').trim();

const absUrl = (href, origin) => {
  const raw = cleanText(href);
  if (!raw || raw.startsWith('javascript:')) return '';
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith('//')) return `https:${raw}`;
  return raw.startsWith('/') ? `${origin}${raw}` : `${origin}/${raw}`;
};

const fetchDoc = async (url, cached = false) => {
  const res = await fetch(url, { cached });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`);
  const html = await res.text();
  return { html, doc: parseHTML(html).document };
};

const extractParagraphs = (doc) => {
  const content = doc.querySelector('#content');
  if (!content) return [];
  for (const junk of content.querySelectorAll('.d-none, script, style, ins, iframe, .ads, .adsbygoogle')) {
    junk.remove();
  }
  const paragraphs = [];
  const pNodes = content.querySelectorAll('p');
  if (pNodes.length) {
    for (const p of pNodes) {
      const text = cleanText(p.textContent);
      if (text) paragraphs.push(text);
    }
  }
  if (!paragraphs.length) {
    for (const line of String(content.textContent || '').split(/\r?\n/)) {
      const text = cleanText(line);
      if (text) paragraphs.push(text);
    }
  }
  return paragraphs;
};

const buildCategoryItems = () =>
  CATEGORIES.map((cat) => ({
    mode: 'radio',
    name: cat.name,
    params: { section: 'article', cate: cat.id },
  }));

const parseRoute = (rawUrl) => {
  const text = cleanText(rawUrl);
  if (!text) return null;
  try {
    const pathname = new URL(text).pathname.replace(/^\/zh-hans(?=\/|$)/, '');
    const chapterBook = pathname.match(/^\/chapters\/([^/]+)\/?$/i);
    if (chapterBook) return { kind: 'book', slug: decodeURIComponent(chapterBook[1]) };
    const article = pathname.match(/^\/article\/(\d+)\/?$/i);
    if (article) return { kind: 'article', id: article[1] };
    const audio = pathname.match(/^\/audio\/(\d+)\/?$/i);
    if (audio) return { kind: 'audio', id: audio[1] };
    const single = pathname.match(/^\/(\d+)\/?$/);
    if (single) return { kind: 'chapter', id: single[1] };
  } catch {
    return null;
  }
  return null;
};

const parseBookList = (doc, origin, sourceId) => {
  const items = [];
  const seen = new Set();
  for (const a of doc.querySelectorAll('main ul.list-group li.list-group-item a[href*="/chapters/"], ul.list-group li.list-group-item a[href*="/chapters/"]')) {
    const url = absUrl(a.getAttribute('href'), origin);
    const title = cleanText(a.textContent);
    if (!url || !title || seen.has(url)) continue;
    seen.add(url);
    items.push({
      id: hash(`${sourceId}:book:${url}`),
      mode: 'novel',
      title,
      url,
      tags: ['长篇'],
      action: { sourceId, entry: 'entryPost', params: { kind: 'book', url } },
    });
  }
  return items;
};

const parseArticleList = (doc, origin, sourceId) => {
  const items = [];
  const seen = new Set();
  for (const a of doc.querySelectorAll('ul.list-group li.list-group-item a[href*="/article/"]')) {
    const href = a.getAttribute('href') || '';
    if (!/\/article\/\d+\/?$/i.test(href)) continue;
    const url = absUrl(href, origin);
    const title = cleanText(a.textContent);
    if (!url || !title || seen.has(url)) continue;
    seen.add(url);
    items.push({
      id: hash(`${sourceId}:article:${url}`),
      mode: 'novel',
      title,
      url,
      tags: ['短篇'],
      action: { sourceId, entry: 'entryPost', params: { kind: 'article', url } },
    });
  }
  return items;
};

const parseAudioList = (doc, origin, sourceId) => {
  const items = [];
  const seen = new Set();
  for (const li of doc.querySelectorAll('li.list-group-item[data-id]')) {
    const audioId = cleanText(li.getAttribute('data-id'));
    if (!audioId || seen.has(audioId)) continue;
    seen.add(audioId);
    const linkEl = li.querySelector('a[href*="/audio/"]');
    const url = absUrl(linkEl?.getAttribute('href') || `${LANG_PREFIX}/audio/${audioId}`, origin);
    const title = cleanText(li.getAttribute('data-title') || linkEl?.textContent);
    const authorName = cleanText(li.getAttribute('data-author'));
    if (!title) continue;
    const rightSpan = li.querySelector('.text-muted span:last-child');
    const plays = cleanText(rightSpan?.textContent);
    const tags = ['有声', plays].filter(Boolean);
    items.push({
      id: hash(`${sourceId}:audio:${audioId}`),
      mode: 'audio',
      title,
      url,
      author: authorName ? { name: authorName, params: { section: 'audio', author: authorName } } : undefined,
      tags,
      action: { sourceId, entry: 'entryPost', params: { kind: 'audio', id: audioId, url } },
    });
  }
  return items;
};

const extractAudioPlaylist = (html, origin) => {
  const m = html.match(/playlist\s*=\s*ref\(\s*JSON\.parse\('([\s\S]*?)'\)\s*\)/);
  if (!m) return { items: [], author: '' };
  const decoded = m[1]
    .replace(/\\'/g, "'")
    .replace(/\\\\/g, '\\');
  let list = [];
  try {
    list = JSON.parse(decoded);
  } catch {
    return { items: [], author: '' };
  }
  if (!Array.isArray(list)) return { items: [], author: '' };
  const headers = { Referer: `${origin}/` };
  const items = list
    .filter((entry) => cleanText(entry?.src))
    .map((entry, idx) => ({
      type: 'audio',
      title: cleanText(entry.title) || `第${idx + 1}集`,
      data: [absUrl(entry.src, origin)],
      headers,
    }));
  const author = cleanText(list.find((entry) => cleanText(entry?.author))?.author);
  return { items, author };
};

export const entryMeta = async () => {
  const items = [
    { mode: 'line', name: '分区' },
    ...SECTION_ITEMS.map((item, idx) => ({
      mode: 'radio',
      name: item.name,
      params: idx === 0 ? {} : { section: item.section },
    })),
    { mode: 'line', name: '排序（长篇）' },
    ...SORT_ITEMS.map((item, idx) => ({
      mode: 'radio',
      name: item.name,
      params: idx === 0 ? {} : { sort: item.sort },
    })),
    { mode: 'line', name: '分类（短篇）' },
  ];
  const cats = buildCategoryItems();
  items.push(...cats.slice(0, CATEGORY_INITIAL_LIMIT));
  if (cats.length > CATEGORY_INITIAL_LIMIT) {
    items.push({
      mode: 'more',
      name: `加载更多 (${CATEGORY_INITIAL_LIMIT}/${cats.length})`,
      params: { moreOffset: CATEGORY_INITIAL_LIMIT },
    });
  }
  return items;
};

export const entryMetaMore = async ({ params = {} }) => {
  const offset = Math.max(0, Number(params.moreOffset) || CATEGORY_INITIAL_LIMIT);
  return buildCategoryItems().slice(offset);
};

export const entryList = async ({ origin, sourceId, params = {} }) => {
  const page = Math.max(1, Number(params.page) || 1);
  const word = cleanText(params.word);
  const cate = cleanText(params.cate);
  const sort = cleanText(params.sort);
  const author = cleanText(params.author);
  const section = cleanText(params.section) || (cate ? 'article' : 'book');

  return match({ section, hasCate: Boolean(cate) })
    .with({ section: 'audio' }, async () => {
      const url = buildUrl(origin, `${LANG_PREFIX}/audio/index`, {
        page,
        ...(word ? { q: word } : {}),
        ...(author ? { author } : {}),
      });
      const { doc } = await fetchDoc(url);
      return parseAudioList(doc, origin, sourceId);
    })
    .with({ section: 'article', hasCate: true }, async () => {
      const url = buildUrl(origin, `${LANG_PREFIX}/category/${encodeURIComponent(cate)}`, {
        page,
        ...(word ? { q: word } : {}),
      });
      const { doc } = await fetchDoc(url);
      return parseArticleList(doc, origin, sourceId);
    })
    .with({ section: 'article' }, async () => {
      const url = buildUrl(origin, `${LANG_PREFIX}/article/index`, {
        page,
        ...(word ? { q: word } : {}),
      });
      const { doc } = await fetchDoc(url);
      return parseArticleList(doc, origin, sourceId);
    })
    .otherwise(async () => {
      const url = buildUrl(origin, LANG_PREFIX, {
        page,
        'per-page': BOOK_PAGE_SIZE,
        ...(sort ? { sort } : {}),
        ...(word ? { q: word } : {}),
      });
      const { doc } = await fetchDoc(url);
      return parseBookList(doc, origin, sourceId);
    });
};

export const entryPost = async ({ origin, sourceId, params = {} }) => {
  const inputUrl = rewriteHost(params.url || params.link || '', origin);
  const parsed = parseRoute(inputUrl);
  const kind = cleanText(params.kind) || parsed?.kind || 'book';

  if (kind === 'audio') {
    const audioId = cleanText(params.id) || parsed?.id;
    const pageUrl = inputUrl || `${origin}${LANG_PREFIX}/audio/${audioId}`;
    const { html, doc } = await fetchDoc(pageUrl);
    const rawH1 = cleanText(doc.querySelector('h1')?.textContent);
    const rawPageTitle = cleanText(doc.querySelector('title')?.textContent).replace(/\s*-\s*有声.*$/, '');
    const title = (rawH1 && !rawH1.includes('{{') ? rawH1 : rawPageTitle) || `有声小说 ${audioId}`;
    const { items: playlist, author: authorName } = extractAudioPlaylist(html, origin);
    if (!playlist.length) throw new Error(`未解析到音轨列表: ${pageUrl}`);
    return {
      id: hash(`${sourceId}:audio:${audioId || pageUrl}`),
      mode: 'audio',
      title,
      url: pageUrl,
      author: authorName ? { name: authorName, params: { section: 'audio', author: authorName } } : undefined,
      tags: ['有声', `${playlist.length} 集`],
      items: playlist,
    };
  }

  if (kind === 'article' || kind === 'chapter') {
    const targetId = cleanText(params.id) || parsed?.id;
    const pageUrl = inputUrl || (kind === 'article'
      ? `${origin}${LANG_PREFIX}/article/${targetId}`
      : `${origin}${LANG_PREFIX}/${targetId}`);
    const { doc } = await fetchDoc(pageUrl);
    const title = cleanText(doc.querySelector('h1')?.textContent) || (kind === 'article' ? `短篇 ${targetId}` : `章节 ${targetId}`);
    const paragraphs = extractParagraphs(doc);
    if (!paragraphs.length) throw new Error(`未解析到正文内容: ${pageUrl}`);
    return {
      id: hash(`${sourceId}:${kind}:${targetId || pageUrl}`),
      mode: 'novel',
      title,
      url: pageUrl,
      description: paragraphs.slice(0, 2).join(' ').slice(0, 120) || undefined,
      tags: [kind === 'article' ? '短篇' : '章节', `${paragraphs.length} 段`],
      items: [
        {
          type: 'novel',
          title: '阅读全文',
          data: paragraphs,
        },
      ],
    };
  }

  const pageUrl = inputUrl || (parsed?.slug ? `${origin}${LANG_PREFIX}/chapters/${encodeURIComponent(parsed.slug)}` : '');
  if (!pageUrl) throw new Error('缺少书籍详情 URL');
  const { doc } = await fetchDoc(pageUrl);
  const title = cleanText(doc.querySelector('h1')?.textContent) || parsed?.slug || '未知书名';
  const items = [];
  const seen = new Set();
  for (const a of doc.querySelectorAll('ul.list-group li.list-group-item a[href]')) {
    const href = a.getAttribute('href') || '';
    if (!/^(?:https?:\/\/[^/]+)?\/zh-hans\/\d+\/?$/i.test(href)) continue;
    const chapterUrl = absUrl(href, origin);
    if (!chapterUrl || seen.has(chapterUrl)) continue;
    seen.add(chapterUrl);
    const chTitle = cleanText(a.textContent);
    const idMatch = chapterUrl.match(/\/(\d+)\/?$/);
    items.push({
      type: 'novel',
      title: chTitle || `章节 ${idMatch?.[1] || ''}`,
      data: [],
      action: {
        sourceId,
        entry: 'entryPlay',
        params: { kind: 'chapter', id: idMatch?.[1], url: chapterUrl, title: chTitle },
      },
    });
  }
  return {
    id: hash(`${sourceId}:book:${pageUrl}`),
    mode: 'novel',
    title,
    url: pageUrl,
    tags: ['长篇', `${items.length} 章`],
    items,
  };
};

export const entryPlay = async ({ origin, params = {} }) => {
  const pageUrl = rewriteHost(params.url || params.link || '', origin)
    || (params.id ? `${origin}${LANG_PREFIX}/${cleanText(params.id)}` : '');
  if (!pageUrl) throw new Error('缺少章节链接');

  const { html, doc } = await fetchDoc(pageUrl);
  if (params.kind === 'audio' || /\/audio\/\d+\/?$/i.test(pageUrl)) {
    const { items: playlist } = extractAudioPlaylist(html, origin);
    if (!playlist.length) throw new Error(`未解析到音频直链: ${pageUrl}`);
    return playlist[0];
  }

  const paragraphs = extractParagraphs(doc);
  if (!paragraphs.length) throw new Error(`未解析到章节正文: ${pageUrl}`);
  return {
    type: 'novel',
    title: cleanText(params.title) || cleanText(doc.querySelector('h1')?.textContent) || '正文',
    data: paragraphs,
  };
};
