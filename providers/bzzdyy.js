// Agent: 西瓜影院 (www.bzzdyy.com) MacCMS v10 规则源：支持多分类浏览、排序筛选、免验证码真分页搜索、多线路分集详情与 hls.xiguadh.com 实时懒解析 m3u8 直链
export default {
  id: 'bzzdyy.com',
  baseHost: 'www.bzzdyy.com',
  name: '西瓜影院',
  hosts: ['www.bzzdyy.com', 'bzzdyy.com'],
  mode: 'video',
  postPatterns: [
    '^/index\\.php/vod/detail/id/\\d+',
    '^/index\\.php/vod/play/id/\\d+',
  ],
  tags: ['影视'],
};

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36';
const DEFAULT_PARSE = 'https://hls.xiguadh.com/?url=';

const HTML_ENTITY_MAP = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

const CATEGORIES = [
  { mode: 'line', name: '频道' },
  { mode: 'radio', name: '最新电影', params: { typeId: '20' } },
  { mode: 'radio', name: '连续剧', params: { typeId: '37' } },
  { mode: 'radio', name: '动漫', params: { typeId: '43' } },
  { mode: 'radio', name: '综艺', params: { typeId: '45' } },
  { mode: 'radio', name: 'B站', params: { typeId: '47' } },
  { mode: 'radio', name: '海外大片', params: { typeId: '60' } },
  { mode: 'line', name: '电影类型' },
  { mode: 'radio', name: '动作片', params: { typeId: '21' } },
  { mode: 'radio', name: '喜剧片', params: { typeId: '22' } },
  { mode: 'radio', name: '爱情片', params: { typeId: '23' } },
  { mode: 'radio', name: '科幻片', params: { typeId: '24' } },
  { mode: 'radio', name: '恐怖片', params: { typeId: '25' } },
  { mode: 'radio', name: '剧情片', params: { typeId: '26' } },
  { mode: 'radio', name: '战争片', params: { typeId: '27' } },
  { mode: 'radio', name: '惊悚片', params: { typeId: '28' } },
  { mode: 'radio', name: '犯罪片', params: { typeId: '29' } },
  { mode: 'radio', name: '冒险片', params: { typeId: '30' } },
  { mode: 'radio', name: '动画片', params: { typeId: '31' } },
  { mode: 'radio', name: '悬疑片', params: { typeId: '32' } },
  { mode: 'radio', name: '武侠片', params: { typeId: '33' } },
  { mode: 'radio', name: '奇幻片', params: { typeId: '34' } },
  { mode: 'radio', name: '纪录片', params: { typeId: '35' } },
  { mode: 'line', name: '剧集地区' },
  { mode: 'radio', name: '国产剧', params: { typeId: '38' } },
  { mode: 'radio', name: '港台剧', params: { typeId: '39' } },
  { mode: 'radio', name: '欧美剧', params: { typeId: '40' } },
  { mode: 'radio', name: '日韩剧', params: { typeId: '41' } },
  { mode: 'line', name: '排序' },
  { mode: 'radio', name: '按时间', params: { by: 'time' } },
  { mode: 'radio', name: '按人气', params: { by: 'hits' } },
  { mode: 'radio', name: '按评分', params: { by: 'score' } },
];

const decodeEntities = (text) =>
  String(text || '').replace(
    /&(#x[0-9a-f]+|#[0-9]+|amp|lt|gt|quot|apos|nbsp);/gi,
    (full, entity) => {
      if (!entity.startsWith('#')) return HTML_ENTITY_MAP[entity.toLowerCase()] ?? full;
      const code = entity[1].toLowerCase() === 'x'
        ? parseInt(entity.slice(2), 16)
        : Number(entity.slice(1));
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
    },
  );

const stripTags = (raw) =>
  decodeEntities(String(raw || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ''))
    .replace(/\s+/g, ' ')
    .trim();

const normalizeUrl = (raw, origin) => {
  const s = decodeEntities(String(raw || '').trim());
  if (!s) return undefined;
  if (s.startsWith('//')) return `https:${s}`;
  if (s.startsWith('/')) return `${origin}${s}`;
  return s;
};

const fetchText = async (url, { referer, cached = false } = {}) => {
  const res = await fetch(url, {
    headers: {
      'User-Agent': DEFAULT_UA,
      ...(referer ? { Referer: referer } : {}),
    },
    ...(cached ? { cached: true } : {}),
  });
  if (!res.ok) throw new Error(`请求失败 (${res.status}): ${url}`);
  return res.text();
};

const extractVodId = (raw) => {
  const s = String(raw || '').trim();
  const m = s.match(/\/vod\/(?:detail|play)\/id\/(\d+)/i);
  if (m) return m[1];
  return /^\d+$/.test(s) ? s : '';
};

const parseCards = (html, { origin, sourceId }) => {
  const blocks = html.split(/<div class="stui-vodlist__box">/i).slice(1);
  const seen = new Set();
  const cards = [];

  for (const raw of blocks) {
    const chunk = raw.slice(0, 1200);
    const linkMatch = chunk.match(/<a[^>]+href="(\/index\.php\/vod\/detail\/id\/(\d+)\.html)"[^>]*title="([^"]*)"[^>]*data-original="([^"]*)"/i)
      || chunk.match(/<a[^>]+href="(\/index\.php\/vod\/detail\/id\/(\d+)\.html)"[^>]*data-original="([^"]*)"[^>]*title="([^"]*)"/i);
    const href = linkMatch?.[1] || chunk.match(/href="(\/index\.php\/vod\/detail\/id\/\d+\.html)"/i)?.[1];
    const vodId = href ? extractVodId(href) : '';
    if (!vodId || seen.has(vodId)) continue;
    seen.add(vodId);

    const title = stripTags(
      chunk.match(/<h4[^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/i)?.[1]
      || chunk.match(/title="([^"]+)"/i)?.[1]
      || vodId,
    );
    const coverRaw = chunk.match(/data-original="([^"]+)"/i)?.[1]
      || chunk.match(/src="([^"]+)"/i)?.[1];
    const badge = stripTags(chunk.match(/class="pic-text1[^"]*"[^>]*>([\s\S]*?)<\/span>/i)?.[1] || '');
    const remark = stripTags(chunk.match(/class="pic-text[^"]*"[^>]*>([\s\S]*?)<\/span>/i)?.[1] || '');
    const sub = stripTags(chunk.match(/class="text text-overflow[^"]*"[^>]*>([\s\S]*?)<\/p>/i)?.[1] || '');

    const tags = [];
    if (badge) tags.push({ name: badge });
    if (remark) tags.push({ name: remark });

    const postUrl = `${origin}/index.php/vod/detail/id/${vodId}.html`;
    cards.push({
      id: hash(`${sourceId}:${vodId}`),
      mode: 'video',
      url: postUrl,
      title,
      cover: normalizeUrl(coverRaw, origin),
      description: sub && sub !== '内详' ? sub : undefined,
      tags: tags.length > 0 ? tags : undefined,
      action: {
        sourceId,
        entry: 'entryPost',
        params: { vodId, url: postUrl },
      },
    });
  }
  return cards;
};

const parseDetailMeta = (html, origin) => {
  const title = stripTags(html.match(/<h1[^>]*class="title"[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || '');
  const coverRaw = html.match(/class="stui-content__thumb"[\s\S]*?data-original="([^"]+)"/i)?.[1]
    || html.match(/class="stui-content__thumb"[\s\S]*?src="([^"]+)"/i)?.[1];
  const description = stripTags(
    html.match(/class="detail-content"[^>]*>([\s\S]*?)<\/span>/i)?.[1]
    || html.match(/class="detail-sketch"[^>]*>([\s\S]*?)<\/span>/i)?.[1]
    || '',
  );

  const tags = [];
  const metaLine = stripTags(html.match(/<p class="data hidden-xs">([\s\S]*?)<\/p>/i)?.[1] || '');
  for (const part of metaLine.split('/')) {
    const clean = part.replace(/^(类型|地区|年份|状态|语言)：\s*/, '').trim();
    if (!clean || clean === '未知' || clean === '内详') continue;
    for (const seg of clean.split(',')) {
      const t = seg.trim();
      if (t && !tags.includes(t)) tags.push(t);
    }
  }
  const status = stripTags(html.match(/状态：([\s\S]*?)<\/p>/i)?.[1] || '');
  if (status && !tags.includes(status)) tags.push(status);

  const director = stripTags(html.match(/导演：([\s\S]*?)<\/p>/i)?.[1] || '');
  const author = director && director !== '未知' ? director : undefined;

  return {
    title,
    cover: normalizeUrl(coverRaw, origin),
    description: description || undefined,
    tags: tags.length > 0 ? tags : undefined,
    author,
  };
};

const parsePlaylists = (html, { sourceId, origin }) => {
  const tabMap = new Map();
  for (const m of html.matchAll(/href="#(playlist\d+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    tabMap.set(m[1], stripTags(m[2]) || m[1]);
  }

  const lineRank = (name) => ({ QY: 0, YK: 1, TX: 2, MG: 3, BZ: 9 }[name] ?? 5);
  const items = [];
  const entries = (tabMap.size > 0
    ? [...tabMap.entries()]
    : [...html.matchAll(/id="(playlist\d+)"/gi)].map((m) => [m[1], m[1]]))
    .sort((a, b) => lineRank(a[1]) - lineRank(b[1]));

  for (const [id, lineName] of entries) {
    const re = new RegExp(`id="${id}"[\\s\\S]*?<\\/div>`, 'i');
    const block = html.match(re)?.[0] || '';
    const eps = [...block.matchAll(/<a[^>]+href="(\/index\.php\/vod\/play\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
    for (const ep of eps) {
      const playPath = ep[1];
      const epName = stripTags(ep[2]) || '播放';
      items.push({
        title: `${lineName} · ${epName}`,
        action: {
          sourceId,
          entry: 'entryPlay',
          params: { playPath, url: `${origin}${playPath}` },
        },
      });
    }
  }
  return items;
};

const decodePlayerUrl = (player) => {
  const raw = String(player?.url || '').trim();
  if (!raw) return '';
  const encrypt = Number(player?.encrypt) || 0;
  if (encrypt === 1) return decodeURIComponent(raw);
  if (encrypt === 2) {
    try {
      return decodeURIComponent(atob(raw));
    } catch {
      return atob(raw);
    }
  }
  return raw;
};

const resolveParseBase = async (origin, fromKey) => {
  if (!fromKey) return DEFAULT_PARSE;
  try {
    const cfgText = await fetchText(`${origin}/static/js/playerconfig.js`, {
      referer: `${origin}/`,
      cached: true,
    });
    const m = cfgText.match(/MacPlayerConfig\.player_list\s*=\s*(\{[\s\S]*?\})\s*,\s*MacPlayerConfig\.downer_list/);
    if (!m) return DEFAULT_PARSE;
    const list = JSON.parse(m[1]);
    const parse = String(list?.[fromKey]?.parse || '').trim();
    return /^https?:\/\//i.test(parse) ? parse : DEFAULT_PARSE;
  } catch {
    return DEFAULT_PARSE;
  }
};

const resolveViaQilin = async (parseBase, targetUrl, siteOrigin) => {
  const parseOriginMatch = parseBase.match(/^(https?:\/\/[^/]+)/i);
  const parseOrigin = parseOriginMatch ? parseOriginMatch[1] : 'https://hls.xiguadh.com';
  const jxUrl = `${parseBase}${encodeURIComponent(targetUrl)}`;
  const jxHtml = await fetchText(jxUrl, { referer: `${siteOrigin}/` });
  const token = jxHtml.match(/apiToken:\s*"([^"]+)"/)?.[1];
  if (!token) throw new Error('解析页未返回 apiToken');

  const resolveUrl = `${parseOrigin}/api/resolve.php?token=${encodeURIComponent(token)}`;
  const resText = await fetchText(resolveUrl, { referer: jxUrl });
  const data = JSON.parse(resText);
  if (Number(data?.code) !== 200 || !data?.url) {
    throw new Error(data?.msg || `视频解析失败 (code=${data?.code ?? 'unknown'})`);
  }
  return {
    url: String(data.url),
    headers: {
      'User-Agent': DEFAULT_UA,
      Referer: `${parseOrigin}/`,
    },
  };
};

// ---------------- 导出契约 ----------------

export const entryMeta = async () => CATEGORIES;

export const entryList = async ({ origin, sourceId, params = {} }) => {
  const page = Math.max(1, Number(params.page) || 1);
  const word = String(params.word || '').trim();
  const typeId = String(params.typeId || '').trim();
  const by = String(params.by || '').trim();

  let url;
  if (word) {
    const encoded = encodeURIComponent(word);
    url = page > 1
      ? `${origin}/index.php/vod/search/page/${page}/wd/${encoded}.html`
      : `${origin}/index.php/vod/search/wd/${encoded}.html`;
  } else if (typeId || by) {
    const parts = [];
    if (by) parts.push(`by/${encodeURIComponent(by)}`);
    parts.push(`id/${encodeURIComponent(typeId || '20')}`);
    if (page > 1) parts.push(`page/${page}`);
    url = `${origin}/index.php/vod/show/${parts.join('/')}.html`;
  } else {
    url = page > 1
      ? `${origin}/index.php/vod/type/id/20/page/${page}.html`
      : `${origin}/`;
  }

  const html = await fetchText(url, { referer: `${origin}/` });
  return parseCards(html, { origin, sourceId });
};

export const entryPost = async ({ origin, sourceId, params = {} }) => {
  const vodId = extractVodId(params.vodId || params.url || params.id);
  if (!vodId) throw new Error('视频 ID 缺失');
  const postUrl = `${origin}/index.php/vod/detail/id/${vodId}.html`;
  const html = await fetchText(postUrl, { referer: `${origin}/` });

  const meta = parseDetailMeta(html, origin);
  const items = parsePlaylists(html, { sourceId, origin });

  return {
    id: hash(`${sourceId}:${vodId}`),
    mode: 'video',
    url: postUrl,
    title: meta.title || vodId,
    cover: meta.cover,
    author: meta.author,
    description: meta.description,
    tags: meta.tags,
    items,
  };
};

export const entryPlay = async ({ origin, params = {} }) => {
  const playPath = String(params.playPath || '').trim();
  const playUrl = playPath
    ? normalizeUrl(playPath, origin)
    : normalizeUrl(params.url, origin);
  if (!playUrl || !/\/vod\/play\//i.test(playUrl)) {
    throw new Error('播放页链接无效');
  }

  const html = await fetchText(playUrl, { referer: `${origin}/` });
  const paRaw = html.match(/var\s+player_aaaa\s*=\s*(\{[\s\S]*?\})\s*<\/script>/i)?.[1];
  if (!paRaw) throw new Error('播放页未找到 player_aaaa 配置');

  const player = JSON.parse(paRaw);
  const targetUrl = decodePlayerUrl(player);
  if (!targetUrl) throw new Error('播放源地址为空');

  // 直链 m3u8/mp4 直接返回，无需二次解析
  if (/\.(m3u8|mp4|flv)(\?|$)/i.test(targetUrl)) {
    return {
      title: '播放',
      data: [targetUrl],
      headers: {
        'User-Agent': DEFAULT_UA,
        Referer: `${origin}/`,
      },
    };
  }

  const parseBase = await resolveParseBase(origin, String(player.from || '').trim());
  const resolved = await resolveViaQilin(parseBase, targetUrl, origin);
  return {
    title: '播放',
    data: [resolved.url],
    headers: resolved.headers,
  };
};
