const { parseHTML } = await import('https://gcore.jsdelivr.net/npm/linkedom/worker.min.js');

// Agent: 艾利浩斯学院图书馆 (ALHS) 重构版 API + R2 静态文章规则源
export default {
  id: 'alhs.xyz',
  baseHost: 'alhs.xyz',
  name: '艾利浩斯',
  hosts: ['alhs.xyz'],
  mode: 'novel',
  postPatterns: ['^/posts/\\d+', '^/index\\.php/archives/\\d+', '^/archives/\\d+'],
  tags: ['小说'],
  nsfw: true,
  layout: 'singleRow',
};

const staticOriginOf = (baseHost) => `https://static-preview.${baseHost}`;

const extractPostId = (params) => {
  if (params?.id != null && /^\d+$/.test(String(params.id))) return String(params.id);
  const raw = String(params?.url || params?.link || '');
  const matched =
    raw.match(/\/posts\/(\d+)/) ||
    raw.match(/\/archives\/(?:\d{4}\/\d{1,2}\/)?(\d+)/) ||
    raw.match(/[?&](?:p|id)=(\d+)/);
  return matched?.[1] || '';
};

const parseBodyParagraphs = (bodyHtml) => {
  if (!bodyHtml) return [];
  const normalized = String(bodyHtml).replace(/<br\s*\/?>/gi, '\n');
  const { document } = parseHTML(`<div id="__root">${normalized}</div>`);
  const root = document.getElementById('__root') || document.body || document;
  const blocks = [...root.querySelectorAll('p, h1, h2, h3, h4, h5, h6, li, blockquote, pre')];
  return (blocks.length ? blocks.map((el) => el.textContent || '') : [root.textContent || ''])
    .flatMap((text) => text.split(/\r?\n/))
    .map((line) => line.replace(/\u00a0/g, ' ').trim())
    .filter(Boolean);
};

const fetchArticleJson = async ({ baseHost, origin, id }) => {
  const staticUrl = `${staticOriginOf(baseHost)}/v1/articles/${id}.json`;
  const res = await fetch(staticUrl);
  if (res.ok) return res.json();
  const fallback = await fetch(`${origin}/api/posts/${id}?include_body=1`);
  if (!fallback.ok) throw new Error(`文章 ${id} 加载失败 (${fallback.status})`);
  return fallback.json();
};

export const entryMeta = async ({ origin }) => {
  const [catRes, tagRes] = await Promise.all([
    fetch(`${origin}/api/v1/categories`, { cached: true }).then((r) => r.json()),
    fetch(`${origin}/api/v1/tags`, { cached: true }).then((r) => r.json()),
  ]);

  const categories = (catRes?.data || [])
    .filter((c) => c?.id && c?.name && (c.post_count ?? 0) >= 5 && !['未分类', 'Uncategorized'].includes(c.name))
    .map((c) => ({ mode: 'radio', name: c.name, params: { category: String(c.id) } }));

  const tags = (tagRes?.data || [])
    .filter((t) => t?.id && t?.name)
    .map((t) => ({ mode: 'radio', name: t.name, params: { tag: String(t.id) } }));

  return [
    { mode: 'radio', name: '最新', params: {} },
    { mode: 'radio', name: '最近更新', params: { orderby: 'modified' } },
    { mode: 'radio', name: '历史热门', params: { orderby: 'views' } },
    ...(categories.length ? [{ mode: 'line', name: '栏目分类' }, ...categories] : []),
    ...(tags.length ? [{ mode: 'line', name: '热门标签' }, ...tags] : []),
  ];
};

export const entryList = async ({ origin, sourceId, params }) => {
  const { word, page = 1, category, tag, author, series, orderby, order } = params;
  const url = buildUrl(origin, '/api/v1/posts', {
    page,
    per_page: 20,
    search: word,
    category,
    tag,
    author,
    series,
    orderby,
    order,
  });

  const res = await fetch(url).then((r) => r.json());
  const rows = Array.isArray(res?.data) ? res.data : [];

  const items = rows
    .filter((row) => row?.id && row?.title)
    .map((row) => {
      const postId = String(row.id);
      const webUrl = `${origin}/posts/${postId}`;
      const authorName = String(row.author?.display_name || '').trim();
      const authorId = row.author?.id;
      const seriesTags = (row.series || [])
        .filter((s) => s?.id && s?.name)
        .map((s) => ({ name: `系列: ${s.name}`, params: { series: String(s.id) } }));
      const categoryTags = (row.categories || [])
        .filter((c) => c?.id && c?.name)
        .map((c) => ({ name: c.name, params: { category: String(c.id) } }));
      const postTags = (row.tags || [])
        .filter((t) => t?.id && t?.name)
        .map((t) => ({ name: t.name, params: { tag: String(t.id) } }));

      return {
        id: hash(`${sourceId}:${postId}`),
        mode: 'novel',
        url: webUrl,
        title: String(row.title).trim(),
        description: String(row.excerpt || '').trim() || undefined,
        author: authorName
          ? { name: authorName, params: authorId ? { author: String(authorId) } : { word: authorName } }
          : undefined,
        cover: row.cover_url ? new URL(row.cover_url, origin).href : undefined,
        tags: [...seriesTags, ...categoryTags, ...postTags],
        action: { sourceId, entry: 'entryPost', params: { id: postId, url: webUrl } },
      };
    });

  return items;
};

export const entryPost = async ({ origin, baseHost, sourceId, params }) => {
  const id = extractPostId(params);
  if (!id) throw new Error('无法解析文章编号');

  const bucket = Math.floor(Number(id) / 100);
  const [article, statsMap] = await Promise.all([
    fetchArticleJson({ baseHost, origin, id }),
    fetch(`${staticOriginOf(baseHost)}/v1/stats/${bucket}.json`)
      .then((r) => (r.ok ? r.json() : {}))
      .catch(() => ({})),
  ]);

  if (article?.available === false) throw new Error('文章已下架或不可用');

  const title = String(article?.title || '').trim();
  const authorName = String(article?.author || '').trim();
  const authorId = article?.author_id;
  const paragraphs = parseBodyParagraphs(article?.body_html);
  const stats = statsMap?.[id] || {};

  const tags = (stats.tags || [])
    .filter((t) => t?.id && t?.name)
    .map((t) => ({ name: t.name, params: { tag: String(t.id) } }));

  const primarySeries = Array.isArray(stats.series) ? stats.series[0] : null;
  let items = [{ title: title || '正文', data: paragraphs }];

  if (primarySeries?.key) {
    const seriesSlug = String(primarySeries.key).replace(':', '-');
    const seriesData = await fetch(`${staticOriginOf(baseHost)}/v1/series/${seriesSlug}.json`)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    const chapters = Array.isArray(seriesData?.chapters) ? seriesData.chapters : [];
    if (chapters.length > 1) {
      items = chapters.map((ch) => {
        const chId = String(ch.id);
        const chTitle = String(ch.title || `第${ch.chapter_order || ''}章`).trim();
        if (chId === id) return { title: chTitle, data: paragraphs };
        return {
          title: chTitle,
          data: [],
          action: { sourceId, entry: 'entryPlay', params: { id: chId, title: chTitle } },
        };
      });
    }
  }

  return {
    title,
    description: String(article?.excerpt || '').trim() || undefined,
    author: authorName
      ? { name: authorName, params: authorId ? { author: String(authorId) } : { word: authorName } }
      : undefined,
    tags,
    items,
  };
};

export const entryPlay = async ({ origin, baseHost, params }) => {
  const id = extractPostId(params);
  if (!id) throw new Error('无法解析章节编号');
  const article = await fetchArticleJson({ baseHost, origin, id });
  if (article?.available === false) throw new Error('章节已下架或不可用');
  return {
    title: String(article?.title || params?.title || '正文').trim(),
    data: parseBodyParagraphs(article?.body_html),
  };
};
