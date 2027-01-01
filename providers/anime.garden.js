const { parseHTML } = await import('https://gcore.jsdelivr.net/npm/linkedom/worker.min.js');
const { match, P } = await import('https://gcore.jsdelivr.net/npm/ts-pattern/dist/index.js');

// Agent: Anime Garden（动漫花园镜像及多站 BT 聚合）官方 OpenAPI 磁力规则源
export default {
  id: 'animegarden',
  baseHost: 'animes.garden',
  name: 'Anime Garden',
  hosts: ['animes.garden'],
  mode: 'magnet',
  postPatterns: ['^/detail/[^/]+/[^/]+'],
  tags: ['磁力', '动漫'],
  layout: 'singleRow',
};

const PAGE_SIZE = 40;

const RESOURCE_TYPES = ['动画', '合集', '音乐', '漫画', '游戏', 'RAW', '日剧', '特摄', '其他'];

const PROVIDERS = [
  ['dmhy', '动漫花园'],
  ['mikan', '蜜柑计划'],
  ['moe', '萌番组'],
  ['ani', 'ANi'],
];

const PROVIDER_MAP = Object.fromEntries(PROVIDERS);

const QUICK_KEYWORDS = ['简日', '繁日', '1080p', '4K', 'HEVC', '内封', 'BD', 'MP4'];

const HOT_FANSUBS = [
  'ANi',
  'LoliHouse',
  '喵萌奶茶屋',
  '桜都字幕组',
  '北宇治字幕组',
  'SweetSub',
  '千夏字幕组',
  '动漫国字幕组',
  '绿茶字幕组',
  '雪飄工作室',
  '爱恋字幕社',
  '拨雪寻春',
  '魔星字幕团',
  '幻樱字幕组',
  '悠哈璃羽字幕社',
  'VCB-Studio',
  'DBD制作组',
  '银色子弹字幕组',
  '天月動漫發佈組',
  '猎户发布组',
];

const getApiOrigin = (baseHost, host) => `https://api.${baseHost || host || 'animes.garden'}`;
const getBgmOrigin = (baseHost, host) => `https://bgm.${baseHost || host || 'animes.garden'}`;

const toStringList = (value) => {
  if (Array.isArray(value)) {
    return value.map((item) => String(item ?? '').trim()).filter(Boolean);
  }
  const single = String(value ?? '').trim();
  return single ? [single] : [];
};

const formatSize = (bytes) => {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = n;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(2)} ${units[idx]}`;
};

const formatDate = (iso) => {
  const raw = String(iso || '').trim();
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw.slice(0, 10);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const buildMagnet = (resource) => {
  const base = String(resource?.magnet || '').trim();
  if (!base) return '';
  const tracker = String(resource?.tracker || '').trim();
  if (!tracker || base.includes('&tr=')) return base;
  return `${base}${tracker}`;
};

const pickAvatar = (resource) => {
  const raw = String(resource?.fansub?.avatar || resource?.publisher?.avatar || '').trim();
  if (!raw.startsWith('https://')) return undefined;
  if (raw.includes('defaultUser') || raw.includes('defaultTeam')) return undefined;
  return raw;
};

const buildAuthor = (resource) => {
  const fansub = String(resource?.fansub?.name || '').trim();
  if (fansub) return { name: fansub, params: { fansub } };
  const publisher = String(resource?.publisher?.name || '').trim();
  if (publisher) return { name: publisher, params: { publisher } };
  return undefined;
};

const fetchJson = (url, { cached = false } = {}) =>
  fetch(url, cached ? { cached: true } : undefined)
    .then((res) => {
      if (!res.ok) throw new Error(`Anime Garden 请求失败 (${res.status}): ${url}`);
      return res.text();
    })
    .then((text) => {
      if (!text) throw new Error(`Anime Garden 返回空响应: ${url}`);
      return JSON.parse(text);
    });

const fetchSubjects = (apiOrigin) =>
  fetchJson(`${apiOrigin}/subjects`, { cached: true })
    .then((res) => {
      const list = Array.isArray(res?.subjects) ? res.subjects : [];
      const byId = new Map();
      for (const s of list) {
        if (s?.id && s?.name) byId.set(Number(s.id), String(s.name).trim());
      }
      return { list, byId };
    })
    .catch(() => ({ list: [], byId: new Map() }));

const fetchSubjectName = (apiOrigin, subjectId) => {
  const id = Number(subjectId);
  if (!Number.isFinite(id) || id <= 0) return Promise.resolve('');
  return fetchJson(`${apiOrigin}/subject/${id}`, { cached: true })
    .then((res) => String(res?.subject?.name || '').trim())
    .catch(() => '');
};

const parseDetailHtml = (html) => {
  const raw = String(html || '').trim();
  if (!raw) return { text: '', image: '' };
  const { document } = parseHTML(`<!DOCTYPE html><html><body>${raw}</body></html>`);
  const root = document.body || document;

  let image = '';
  for (const img of root.querySelectorAll('img')) {
    const src = String(img.getAttribute('src') || '').trim();
    if (!/^https?:\/\//i.test(src)) continue;
    if (/goatcounter|\/count\?|beacon|pixel|analytics/i.test(src)) continue;
    image = src;
    break;
  }

  for (const br of root.querySelectorAll('br')) {
    br.replaceWith(document.createTextNode('\n'));
  }
  for (const el of root.querySelectorAll('p, li, div, h1, h2, h3, h4, hr')) {
    el.appendChild(document.createTextNode('\n'));
  }
  const text = (root.textContent || '')
    .replace(/\r/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { text, image };
};

const resolveDetailEndpoint = (apiOrigin, params) => {
  const present = P.when((v) => v != null && String(v).trim() !== '');
  const rawUrl = String(params?.url || params?.link || '').trim();
  const detailMatch = rawUrl.match(/\/detail\/([^/?#]+)\/([^/?#]+)/);

  return match({
    provider: params?.provider,
    providerId: params?.providerId,
    infohash: detailMatch?.[1] === 'infohash' ? detailMatch[2] : '',
    urlProvider: detailMatch && detailMatch[1] !== 'infohash' ? detailMatch[1] : '',
    urlId: detailMatch && detailMatch[1] !== 'infohash' ? detailMatch[2] : '',
  })
    .with({ provider: present, providerId: present }, ({ provider, providerId }) =>
      `${apiOrigin}/detail/${encodeURIComponent(String(provider).trim())}/${encodeURIComponent(String(providerId).trim())}`,
    )
    .with({ infohash: present }, ({ infohash }) =>
      `${apiOrigin}/detail/infohash/${encodeURIComponent(infohash)}`,
    )
    .with({ urlProvider: present, urlId: present }, ({ urlProvider, urlId }) =>
      `${apiOrigin}/detail/${encodeURIComponent(urlProvider)}/${encodeURIComponent(urlId)}`,
    )
    .otherwise(() => '');
};

export const entryMeta = async ({ host, baseHost }) => {
  const apiOrigin = getApiOrigin(baseHost, host);
  const { list: subjects } = await fetchSubjects(apiOrigin);

  const items = [
    { mode: 'line', name: '资源类型' },
    { mode: 'radio', name: '全部资源', params: {} },
    ...RESOURCE_TYPES.map((name) => ({ mode: 'radio', name, params: { type: name } })),

    { mode: 'line', name: '来源平台' },
    ...PROVIDERS.map(([code, name]) => ({ mode: 'radio', name, params: { provider: code } })),

    { mode: 'line', name: '快捷关键词' },
    ...QUICK_KEYWORDS.map((kw) => ({ mode: 'choice', name: kw, params: { keyword: kw } })),

    { mode: 'line', name: '热门字幕组' },
    ...HOT_FANSUBS.map((name) => ({ mode: 'choice', name, params: { fansub: name } })),
  ];

  if (subjects.length) {
    items.push({ mode: 'line', name: '当季新番' });
    const seen = new Set();
    for (const s of subjects) {
      const id = Number(s?.id);
      const name = String(s?.name || '').trim();
      if (!id || !name || seen.has(id)) continue;
      seen.add(id);
      items.push({ mode: 'radio', name, params: { subject: String(id) } });
    }
  }

  return items;
};

export const entryList = async ({ origin, host, baseHost, sourceId, params }) => {
  const apiOrigin = getApiOrigin(baseHost, host);
  const bgmOrigin = getBgmOrigin(baseHost, host);

  const {
    word,
    page = 1,
    provider,
    type,
    fansub,
    publisher,
    subject,
    keyword,
    exclude,
    preset,
  } = params || {};

  const providerCode = String(provider || '').trim();
  const path = PROVIDER_MAP[providerCode] ? `/resources/${providerCode}` : '/resources';
  const subjectIds = toStringList(subject);

  const url = buildUrl(apiOrigin, path, {
    page: Math.max(1, Number(page) || 1),
    pageSize: PAGE_SIZE,
    tracker: 'true',
    search: toStringList(word),
    type: toStringList(type),
    fansub: toStringList(fansub),
    publisher: toStringList(publisher),
    subject: subjectIds,
    keyword: toStringList(keyword),
    exclude: toStringList(exclude),
    preset: preset === 'bangumi' ? 'bangumi' : undefined,
  });

  // Agent: 按需并发拉取资源列表与当季番剧名缓存
  const [res, subjects] = await Promise.all([
    fetchJson(url),
    fetchSubjects(apiOrigin),
  ]);

  const resources = Array.isArray(res?.resources) ? res.resources : [];

  return resources
    .map((item) => {
      const fullMagnet = buildMagnet(item);
      if (!fullMagnet) return null;

      const itemProvider = String(item.provider || '').trim();
      const itemProviderId = String(item.providerId || '').trim();
      const providerLabel = PROVIDER_MAP[itemProvider] || itemProvider;
      const detailUrl = itemProvider && itemProviderId
        ? `${origin}/detail/${itemProvider}/${itemProviderId}`
        : String(item.href || '').trim();

      const subjectId = Number(item.subjectId) || 0;
      const subjectName = subjectId ? subjects.byId.get(subjectId) || '' : '';

      const cover = subjectId ? `${bgmOrigin}/bangumi/subject/${subjectId}/poster.jpeg?quality=large` : undefined;

      const sizeText = formatSize(item.size);
      const dateText = formatDate(item.createdAt);

      const tags = [];
      if (item.type) tags.push({ name: item.type, params: { type: item.type } });
      if (itemProvider) tags.push({ name: providerLabel, params: { provider: itemProvider } });
      if (subjectId) {
        tags.push({ name: subjectName || '同番资源', params: { subject: String(subjectId) } });
      }
      if (sizeText) tags.push(sizeText);

      const fansubName = String(item.fansub?.name || '').trim();
      const publisherName = String(item.publisher?.name || '').trim();
      const descParts = [
        sizeText,
        dateText,
        providerLabel,
        fansubName && publisherName && fansubName !== publisherName ? publisherName : '',
      ].filter(Boolean);

      return {
        id: hash(`${sourceId}:${itemProvider}:${itemProviderId || item.id}`),
        title: String(item.title || '').trim(),
        cover,
        url: detailUrl,
        mode: 'magnet',
        author: buildAuthor(item),
        avatar: pickAvatar(item),
        description: descParts.join(' · '),
        tags,
        action: {
          sourceId,
          entry: 'entryPost',
          params: {
            provider: itemProvider,
            providerId: itemProviderId,
            url: detailUrl,
          },
        },
        items: [{ type: 'magnet', title: String(item.title || '').trim(), data: [fullMagnet] }],
      };
    })
    .filter(Boolean);
};

export const entryPost = async ({ origin, host, baseHost, sourceId, params }) => {
  const apiOrigin = getApiOrigin(baseHost, host);
  const bgmOrigin = getBgmOrigin(baseHost, host);

  const endpoint = resolveDetailEndpoint(apiOrigin, params);
  if (!endpoint) throw new Error('缺少有效的 Anime Garden 资源链接或 ID');

  const data = await fetchJson(endpoint);
  const resource = data?.resource;
  if (!resource) throw new Error('未找到对应的 Anime Garden 资源');

  const detail = data?.detail || null;
  const fullMagnet = buildMagnet(resource) || String(detail?.magnets?.[0]?.url || '').trim();
  if (!fullMagnet) throw new Error('该资源缺少有效磁力链接');

  const itemProvider = String(resource.provider || '').trim();
  const itemProviderId = String(resource.providerId || '').trim();
  const providerLabel = PROVIDER_MAP[itemProvider] || itemProvider;
  const detailUrl = itemProvider && itemProviderId
    ? `${origin}/detail/${itemProvider}/${itemProviderId}`
    : String(params?.url || params?.link || resource.href || '').trim();

  const subjectId = Number(resource.subjectId) || 0;
  const parsedDetail = parseDetailHtml(detail?.description);

  const subjectName = subjectId ? await fetchSubjectName(apiOrigin, subjectId) : '';

  const cover = subjectId
    ? `${bgmOrigin}/bangumi/subject/${subjectId}/poster.jpeg?quality=large`
    : (parsedDetail.image || undefined);

  const sizeText = formatSize(resource.size);
  const dateText = formatDate(resource.createdAt);
  const fansubName = String(resource.fansub?.name || '').trim();
  const publisherName = String(resource.publisher?.name || '').trim();
  const files = Array.isArray(detail?.files) ? detail.files : [];

  const tags = [];
  if (resource.type) tags.push({ name: resource.type, params: { type: resource.type } });
  if (itemProvider) tags.push({ name: providerLabel, params: { provider: itemProvider } });
  if (subjectId) {
    tags.push({ name: subjectName || '同番资源', params: { subject: String(subjectId) } });
  }
  if (sizeText) tags.push(sizeText);
  if (files.length) tags.push(`${files.length}${detail?.hasMoreFiles ? '+' : ''} 文件`);

  const summaryHeader = [
    sizeText,
    dateText,
    providerLabel,
    fansubName && publisherName && fansubName !== publisherName ? `发布者: ${publisherName}` : '',
  ].filter(Boolean).join(' · ');

  const descBlocks = [summaryHeader];
  if (parsedDetail.text) {
    descBlocks.push(parsedDetail.text.slice(0, 1200));
  }
  if (files.length) {
    const preview = files
      .slice(0, 10)
      .map((f) => `• ${f.name}${f.size ? ` (${f.size})` : ''}`)
      .join('\n');
    const suffix = files.length > 10 || detail?.hasMoreFiles
      ? `\n…（共 ${files.length}${detail?.hasMoreFiles ? '+' : ''} 个文件）`
      : '';
    descBlocks.push(`文件列表:\n${preview}${suffix}`);
  }

  return {
    id: hash(`${sourceId}:${itemProvider}:${itemProviderId || resource.id}`),
    title: String(resource.title || '').trim(),
    cover,
    url: detailUrl,
    mode: 'magnet',
    author: buildAuthor(resource),
    avatar: pickAvatar(resource),
    description: descBlocks.filter(Boolean).join('\n\n'),
    tags,
    items: [{ type: 'magnet', title: String(resource.title || '').trim(), data: [fullMagnet] }],
  };
};
