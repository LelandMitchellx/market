// Agent: MIKAN 动漫 (mgnacg.com) 规则源
// 站点形态：Vue3 + Vite SPA，数据全走同源公开 JSON API（/api/v1，无需鉴权、无签名、无挑战）
//   GET /api/v1/anime?q=&status=&release_year=&category_id=&tag_id=&page=&size=
//        → { items: [{ id, title, alt_titles, cover_url, status, release_year, studio, summary,
//                      total_episodes, current_episodes, tags: [{ id, name }] }], total, page, page_size }
//   GET /api/v1/anime/{uuid}                  → 详情（含 episodes: [{ id, ep_no, title, duration }]）
//   GET /api/v1/anime/{uuid}/play/{ep_no}     → { episode, sources: [{ id, name, url, state }], default_url }
//   GET /api/v1/categories                    → 分类（id 为 UUID，含 children；多数为空占位，需探测 total）
//   GET /api/v1/tags                          → 标签（[{ id, name }]）
//   GET /api/v1/system/dicts/anime_status/items → [{ label, value }] 状态字典
// 关键点 1：分类/标签筛选必须传 UUID（slug 会 422 uuid_parsing），故入口统一校验。
// 关键点 2：/play/{ep} 对游客仅开放第 1 集，ep>=2 返回 401「登录后即可观看本集」；
//           故所有请求统一 cookies: true 以复用 App 浏览器登录态，未登录时给出明确中文提示。
//           注意：沙箱 fetch 对非 2xx 会直接抛 DioException（无 status/statusCode 字段，
//           状态码只出现在 message 文本 `status code of 401` 中），故统一用 statusOf() 解析。
// 关键点 3：直链为 BlueSky(R2/B2) 时效签名 MP4（后缀 .mknvideo，ftypisom，accept-ranges），
//           Authorization 带过期时间戳，必须每次 entryPlay 实时换取，不可缓存。
// 关键点 4：部分番剧（如连载中的 2026 新番）后端 sources 为空数组、default_url 为 null，
//           属站点侧尚未上传片源，entryPlay 会给出「暂无可播放片源」提示。

const API = '/api/v1';
const PAGE_SIZE = 24;
const TAG_PAGE_SIZE = 30;
const MAX_TAGS_ON_CARD = 6;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUS_LABEL = { airing: '连载中', finished: '已完结', upcoming: '即将开播', hiatus: '休刊中' };
// Agent: 站点后台遗留的测试/运营标签，展示在筛选里没有意义
const TAG_BLOCKLIST = new Set(['广告', '开店']);
const TAG_BLOCK_RE = /^测试/;

export default {
  id: 'mgnacg.com',
  baseHost: 'mgnacg.com',
  name: 'MIKAN 动漫',
  hosts: ['www.mgnacg.com', 'mgnacg.com'],
  mode: 'video',
  postPatterns: ['^/anime/[0-9a-fA-F-]{36}', '^/play/[0-9a-fA-F-]{36}'],
  tags: ['动漫'],
  author: 'tintok',
};

const asText = (value) => String(value ?? '').replace(/\r/g, '').trim();
const clip = (text, max = 160) => (text.length > max ? `${text.slice(0, max)}…` : text);
const isUuid = (value) => UUID_RE.test(String(value ?? ''));

// Agent: 从宿主 fetch 抛出的 DioException 文本里反解 HTTP 状态码
const statusOf = (err) => {
  if (!err) return 0;
  const direct = err.status || err.statusCode || (err.response && err.response.status);
  if (direct) return Number(direct) || 0;
  const msg = String(err.message || err);
  const found = msg.match(/status code of (\d{3})/i) || msg.match(/HTTP\s*(\d{3})/i) || msg.match(/\((\d{3})\)/);
  return found ? Number(found[1]) : 0;
};

// Agent: 统一 API 请求（过盾 + 复用登录 Cookie），把宿主异常归一为带 status 的简洁错误
const apiGet = async (url, init = {}) => {
  let res;
  try {
    res = await fetch(url, { cloudflare: true, cookies: true, ...init });
  } catch (err) {
    const status = statusOf(err);
    const wrapped = new Error(`MIKAN 接口请求失败（HTTP ${status || '未知'}）`);
    wrapped.status = status;
    throw wrapped;
  }
  if (!res.ok) {
    const wrapped = new Error(`MIKAN 接口请求失败（HTTP ${res.status}）`);
    wrapped.status = res.status;
    throw wrapped;
  }
  return res.json();
};

// Agent: 番剧 ID 解析（支持 params.id / params.url（/anime/{uuid}、/play/{uuid}/{ep}）/ 裸 uuid）
const resolveAnimeId = (params = {}) => {
  const rawId = asText(params.id);
  if (isUuid(rawId)) return rawId;
  const rawUrl = asText(params.url || params.link);
  if (isUuid(rawUrl)) return rawUrl;
  const found = rawUrl.match(/(?:anime|play)[/]([0-9a-fA-F-]{36})/);
  if (found && isUuid(found[1])) return found[1];
  return '';
};

const fetchCategories = async (origin) => {
  const data = await apiGet(buildUrl(origin, `${API}/categories`), { cached: true });
  const flat = [];
  for (const root of Array.isArray(data) ? data : []) {
    if (!root || !isUuid(root.id)) continue;
    const rootName = asText(root.name);
    flat.push({ id: String(root.id), name: rootName || String(root.id) });
    for (const child of Array.isArray(root.children) ? root.children : []) {
      if (!child || !isUuid(child.id)) continue;
      const childName = asText(child.name);
      flat.push({ id: String(child.id), name: childName ? `${rootName}·${childName}` : String(child.id) });
    }
  }
  return flat;
};

const fetchTags = async (origin) => {
  const data = await apiGet(buildUrl(origin, `${API}/tags`), { cached: true });
  return (Array.isArray(data) ? data : [])
    .filter((tag) => tag && isUuid(tag.id))
    .map((tag) => ({ id: String(tag.id), name: asText(tag.name) }))
    .filter((tag) => tag.name && !TAG_BLOCKLIST.has(tag.name) && !TAG_BLOCK_RE.test(tag.name));
};

const fetchStatuses = async (origin) => {
  try {
    const data = await apiGet(buildUrl(origin, `${API}/system/dicts/anime_status/items`), { cached: true });
    const list = (Array.isArray(data) ? data : [])
      .filter((item) => item && asText(item.value))
      .map((item) => ({ value: asText(item.value), label: asText(item.label) || asText(item.value) }));
    if (list.length) return list;
  } catch (err) {
    console.warn(`[MIKAN] 状态字典获取失败，回退内置映射: ${err && err.message ? err.message : err}`);
  }
  return Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label }));
};

// Agent: 筛选菜单（状态字典 + 近 7 年 + 有内容的分类 + 首页标签）
export const entryMeta = async ({ origin, sourceId }) => {
  const [statuses, categories, tags] = await Promise.all([
    fetchStatuses(origin),
    fetchCategories(origin).catch(() => []),
    fetchTags(origin).catch(() => []),
  ]);

  // Agent: 分类多为后台占位（部分 total=0），并行探测仅保留真有片源的分类
  const probed = await Promise.all(
    categories.map(async (cate) => {
      try {
        const res = await apiGet(
          buildUrl(origin, `${API}/anime`, { category_id: cate.id, size: 1 }),
          { cached: true },
        );
        return Number(res && res.total) > 0 ? cate : null;
      } catch (err) {
        return null;
      }
    }),
  );
  const usableCategories = probed.filter(Boolean);

  const currentYear = new Date().getFullYear();
  const years = [];
  for (let year = currentYear; year >= currentYear - 6; year -= 1) years.push(year);

  const items = [
    { mode: 'line', name: '状态' },
    { mode: 'radio', name: '全部状态', params: {} },
    ...statuses.map((item) => ({ mode: 'radio', name: item.label, params: { status: item.value } })),
    { mode: 'line', name: '年份' },
    { mode: 'radio', name: '全部年份', params: {} },
    ...years.map((year) => ({ mode: 'radio', name: `${year}年`, params: { release_year: String(year) } })),
  ];

  if (usableCategories.length) {
    items.push({ mode: 'line', name: '分类' });
    items.push({ mode: 'radio', name: '全部分类', params: {} });
    items.push(
      ...usableCategories.map((cate) => ({
        mode: 'radio',
        name: cate.name,
        params: { category_id: cate.id },
      })),
    );
  }

  if (tags.length) {
    items.push({ mode: 'line', name: '标签' });
    items.push({ mode: 'radio', name: '全部标签', params: {} });
    items.push(
      ...tags.slice(0, TAG_PAGE_SIZE).map((tag) => ({
        mode: 'radio',
        name: tag.name,
        params: { tag_id: tag.id },
      })),
    );
    if (tags.length > TAG_PAGE_SIZE) {
      items.push({
        mode: 'more',
        name: '加载更多标签',
        action: { sourceId, entry: 'entryMetaMore', params: { page: 2 } },
      });
    }
  }

  console.info(
    `[MIKAN] entryMeta status=${statuses.length} category=${usableCategories.length}/${categories.length} tags=${tags.length}`,
  );
  return items;
};

// Agent: 标签分页续延（第二页起）
export const entryMetaMore = async ({ origin, sourceId, params }) => {
  const page = Math.max(1, Number(params && params.page) || 1);
  const tags = await fetchTags(origin);
  const start = (page - 1) * TAG_PAGE_SIZE;
  const slice = tags.slice(start, start + TAG_PAGE_SIZE);

  const items = slice.map((tag) => ({ mode: 'radio', name: tag.name, params: { tag_id: tag.id } }));
  if (start + TAG_PAGE_SIZE < tags.length) {
    items.push({
      mode: 'more',
      name: '加载更多标签',
      action: { sourceId, entry: 'entryMetaMore', params: { page: page + 1 } },
    });
  }
  console.info(`[MIKAN] entryMetaMore page=${page} got=${slice.length}/${tags.length}`);
  return items;
};

// Agent: 列表 / 搜索 / 筛选（q + status + release_year + category_id + tag_id 可任意组合）
export const entryList = async ({ origin, sourceId, params = {} }) => {
  const word = asText(params.word);
  const status = asText(params.status);
  const releaseYear = asText(params.release_year);
  const categoryId = isUuid(params.category_id) ? String(params.category_id) : '';
  const tagId = isUuid(params.tag_id) ? String(params.tag_id) : '';
  const page = Math.max(1, Number(params.page) || 1);

  const url = buildUrl(origin, `${API}/anime`, {
    q: word || undefined,
    status: status || undefined,
    release_year: releaseYear || undefined,
    category_id: categoryId || undefined,
    tag_id: tagId || undefined,
    page,
    size: PAGE_SIZE,
  });

  const data = await apiGet(url);
  const list = Array.isArray(data && data.items) ? data.items : [];
  console.info(`[MIKAN] entryList page=${page} got=${list.length} total=${data && data.total != null ? data.total : '?'}`);

  return list.map((item) => {
    const id = asText(item.id);
    const detailUrl = buildUrl(origin, `/anime/${id}`);
    const tags = [];
    for (const tag of item.tags || []) {
      if (tags.length >= MAX_TAGS_ON_CARD) break;
      if (tag && isUuid(tag.id) && asText(tag.name)) {
        tags.push({ name: asText(tag.name), params: { tag_id: String(tag.id) } });
      }
    }
    if (item.release_year) {
      tags.push({ name: `${item.release_year}年`, params: { release_year: String(item.release_year) } });
    }
    if (item.status) {
      tags.push({ name: STATUS_LABEL[item.status] || String(item.status), params: { status: String(item.status) } });
    }

    return {
      id: hash(`${sourceId}:${id}`),
      title: asText(item.title) || '未命名番剧',
      cover: asText(item.cover_url) || undefined,
      url: detailUrl,
      mode: 'video',
      description: clip(asText(item.summary), 140),
      author: asText(item.studio) ? { name: asText(item.studio) } : undefined,
      tags,
      action: { sourceId, entry: 'entryPost', params: { id, url: detailUrl } },
    };
  });
};

// Agent: 详情（只返回分集骨架，单集直链由 entryPlay 按需解析）
export const entryPost = async ({ origin, sourceId, params = {} }) => {
  const animeId = resolveAnimeId(params);
  if (!animeId) throw new Error('MIKAN 无法解析番剧 ID');

  const detailUrl = buildUrl(origin, `/anime/${animeId}`);
  const data = await apiGet(buildUrl(origin, `${API}/anime/${animeId}`));
  const episodes = Array.isArray(data && data.episodes) ? data.episodes : [];

  const items = episodes.map((ep, index) => {
    const epNo = Number(ep.ep_no);
    const hasNo = Number.isFinite(epNo);
    const epLabel = hasNo ? String(epNo) : String(index + 1);
    const epTitle = asText(ep.title);
    return {
      type: 'video',
      title: `第${epLabel}集${epTitle ? ` ${epTitle}` : ''}`,
      data: [],
      action: { sourceId, entry: 'entryPlay', params: { id: animeId, ep: hasNo ? epNo : index + 1 } },
    };
  });

  const tags = [];
  for (const tag of data.tags || []) {
    if (tag && isUuid(tag.id) && asText(tag.name)) {
      tags.push({ name: asText(tag.name), params: { tag_id: String(tag.id) } });
    }
  }
  if (data.release_year) {
    tags.push({ name: `${data.release_year}年`, params: { release_year: String(data.release_year) } });
  }
  if (data.status) {
    tags.push({ name: STATUS_LABEL[data.status] || String(data.status), params: { status: String(data.status) } });
  }
  for (const alt of (Array.isArray(data.alt_titles) ? data.alt_titles : []).slice(0, 2)) {
    const altName = asText(alt);
    if (altName) tags.push(altName);
  }

  console.info(`[MIKAN] entryPost [${asText(data.title)}] episodes=${items.length}`);

  return {
    id: hash(`${sourceId}:${animeId}`),
    mode: 'video',
    title: asText(data.title) || '未命名番剧',
    cover: asText(data.cover_url) || undefined,
    url: detailUrl,
    description: clip(asText(data.summary), 600),
    author: asText(data.studio) ? { name: asText(data.studio) } : undefined,
    tags,
    items,
  };
};

// Agent: 单集播放解析（实时换取时效签名直链；游客仅第 1 集，其余需站点登录态）
export const entryPlay = async ({ origin, params = {} }) => {
  const animeId = resolveAnimeId(params);
  if (!animeId) throw new Error('MIKAN 缺少番剧 ID');
  const rawEp = params.ep;
  const ep = rawEp != null && rawEp !== '' && Number.isFinite(Number(rawEp)) ? Number(rawEp) : 1;

  const url = buildUrl(
    origin,
    `${API}/anime/${animeId}/play/${ep}`,
    params.source_id ? { source_id: String(params.source_id) } : undefined,
  );

  let data;
  try {
    data = await apiGet(url);
  } catch (err) {
    if (err && err.status === 401) {
      console.warn(`[MIKAN] entryPlay ep=${ep} 触发登录限制（401）`);
      throw new Error(
        '该集需要站点账号：在 App 内置浏览器登录 mgnacg.com 后会自动复用 Cookie 播放（未登录仅第 1 集免费）',
      );
    }
    throw err;
  }

  const urls = [];
  for (const source of Array.isArray(data && data.sources) ? data.sources : []) {
    const link = asText(source && source.url);
    if (link && /^https?:/i.test(link) && !urls.includes(link)) urls.push(link);
  }
  const fallback = asText(data && data.default_url);
  if (!urls.length && fallback && /^https?:/i.test(fallback)) urls.push(fallback);

  if (!urls.length) throw new Error('MIKAN 该集暂无可播放片源（可能尚未上传）');

  const episodeTitle = asText(data && data.episode && data.episode.title);
  console.info(`[MIKAN] entryPlay ep=${ep} urls=${urls.length} title=${episodeTitle || '(无标题)'}`);

  return {
    type: 'video',
    title: episodeTitle || `第${ep}集`,
    data: urls,
    headers: { Referer: `${origin}/` },
  };
};
