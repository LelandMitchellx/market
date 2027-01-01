const { parseHTML } = await import('https://gcore.jsdelivr.net/npm/linkedom/worker.min.js');
const { match, P } = await import('https://gcore.jsdelivr.net/npm/ts-pattern/dist/index.js');

const UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

export default {
  id: 'mutedm.com',
  baseHost: 'mutedm.com',
  name: 'MuteFun动漫',
  hosts: ['www.mutedm.com'],
  mode: 'video',
  postPatterns: ['^/video/\\d+'],
  tags: ['动漫'],
  author: 'tintok',
};

const clean = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();

// 站内页面链接：跟随当前生效主机
const absPage = (raw, origin, host) => {
  const s = clean(raw);
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return rewriteHost(s, host);
  if (s.startsWith('//')) return rewriteHost('https:' + s, host);
  return buildUrl(origin, s.startsWith('/') ? s : '/' + s);
};

// 图片等静态资源：CDN 域名不做主机重写
const absAsset = (raw, origin) => {
  const s = clean(raw);
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  if (s.startsWith('//')) return 'https:' + s;
  return buildUrl(origin, s.startsWith('/') ? s : '/' + s);
};

const hitGate = (res, body) =>
  res.status === 403 ||
  /data-captcha-gate-form/.test(body || '') ||
  /captcha_required/.test(body || '');

const readJsonScript = (document, selector) => {
  const el = document.querySelector(selector);
  if (!el) return null;
  try {
    return JSON.parse(el.textContent || '');
  } catch (e) {
    console.warn('[mutedm] json parse failed', selector, String(e && e.message));
    return null;
  }
};

const getHtml = async (url) => {
  const res = await fetch(url, { cookies: true, cloudflare: true, headers: { 'User-Agent': UA } });
  const body = await res.text();
  return { res, body, gated: hitGate(res, body) };
};

const parseCards = (html, { origin, host, sourceId }) => {
  const { document } = parseHTML(html);
  const list = [];
  const seen = new Set();
  for (const a of document.querySelectorAll('a.video-card')) {
    const href = a.getAttribute('href') || '';
    const m = href.match(/\/video\/(\d+)/);
    const vid = m ? m[1] : '';
    if (!vid || seen.has(vid)) continue;
    const img = a.querySelector('img.poster-image') || a.querySelector('img.cover-image') || a.querySelector('img');
    const cover = absAsset(
      (img && (img.getAttribute('src') || img.getAttribute('data-src') || img.getAttribute('data-original'))) || '',
      origin,
    );
    const titleEl = a.querySelector('.video-card-title');
    const title = clean((titleEl && titleEl.textContent) || (img && img.getAttribute('alt')) || '');
    if (!title) continue;
    seen.add(vid);
    const remark = clean((a.querySelector('.poster-status') || {}).textContent || '');
    const url = absPage(href, origin, host);
    list.push({
      id: hash(`${sourceId}:${vid}`),
      title,
      cover: cover || undefined,
      url,
      mode: 'video',
      tags: remark ? [remark] : [],
      action: { sourceId, entry: 'entryPost', params: { id: vid, url } },
    });
  }
  return list;
};

export const entryMeta = async () => [
  { mode: 'line', name: '浏览' },
  { mode: 'radio', name: '最近热门', params: {} },
  { mode: 'radio', name: '新片上线', params: { view: 'new', tab: '1' } },
  { mode: 'radio', name: '今日更新', params: { view: 'new', tab: '0' } },
  { mode: 'radio', name: '日漫', params: { view: 'category', cate: '20' } },
  { mode: 'radio', name: '美漫', params: { view: 'category', cate: '24' } },
  { mode: 'radio', name: '特摄', params: { view: 'category', cate: '25' } },
  { mode: 'radio', name: '日剧', params: { view: 'category', cate: '26' } },
  { mode: 'line', name: '追番周表' },
  { mode: 'radio', name: '周一', params: { view: 'week', day: '1' } },
  { mode: 'radio', name: '周二', params: { view: 'week', day: '2' } },
  { mode: 'radio', name: '周三', params: { view: 'week', day: '3' } },
  { mode: 'radio', name: '周四', params: { view: 'week', day: '4' } },
  { mode: 'radio', name: '周五', params: { view: 'week', day: '5' } },
  { mode: 'radio', name: '周六', params: { view: 'week', day: '6' } },
  { mode: 'radio', name: '周日', params: { view: 'week', day: '7' } },
];

export const entryList = async (ctx) => {
  const { origin, host, sourceId, params } = ctx;
  const p = params || {};
  const pageNum = Math.max(1, parseInt(p.page, 10) || 1);
  const present = P.when((v) => v != null && String(v).trim() !== '');

  const url = match({ word: p.word, view: p.view })
    .with({ word: present }, () => buildUrl(origin, '/search', { q: clean(p.word) }))
    .with({ view: 'week' }, () => buildUrl(origin, '/week', { day: p.day || 1 }))
    .with({ view: 'new' }, () => buildUrl(origin, '/new', { tab: p.tab == null ? 1 : p.tab }))
    .with({ view: 'category' }, () => buildUrl(origin, `/category/${p.cate || 20}`, { page: pageNum }))
    .otherwise(() => buildUrl(origin, '/hot', { tab: 0, page: pageNum }));

  const { body, gated } = await getHtml(url);
  if (gated) {
    console.warn('[mutedm] 命中站点图片验证码门（/search 与 /screen 需人工过验证），返回空列表:', url);
    return [];
  }
  const cards = parseCards(body, { origin, host, sourceId });
  if (!cards.length) console.warn('[mutedm] 列表为空:', url);
  return cards;
};

export const entryPost = async (ctx) => {
  const { origin, host, sourceId, params } = ctx;
  const p = params || {};
  const rawUrl = p.url || p.link || '';
  const vid = clean(p.id) || (String(rawUrl).match(/\/video\/(\d+)/) || [])[1] || '';
  const target = rawUrl ? absPage(rawUrl, origin, host) : buildUrl(origin, `/video/${vid}`);

  const { body, gated } = await getHtml(target);
  if (gated) console.warn('[mutedm] 详情页被验证码门拦截:', target);

  const { document } = parseHTML(body);
  const cfg = readJsonScript(document, '#member-library-config');
  const video = (cfg && cfg.video) || {};

  const title = clean(video.title || (document.querySelector('h1') || {}).textContent || '');
  const coverRaw =
    (document.querySelector('meta[property="og:image"]') || {}).getAttribute?.('content') || video.cover || '';
  const cover = absAsset(coverRaw, origin);
  const description = clean(
    (document.querySelector('.description-copy') || {}).textContent ||
      (document.querySelector('.detail-summary') || {}).textContent ||
      '',
  );
  const remark = clean(video.remarks || '');
  const genres = [...document.querySelectorAll('a.detail-genre')].map((a) => clean(a.textContent)).filter(Boolean);
  const tags = [...new Set([remark, ...genres].filter(Boolean))];

  const panels = [...document.querySelectorAll('[data-source-panel]')];
  const multi = panels.length > 1;
  const items = [];
  const pushEps = (root, srcName) => {
    const links = [...root.querySelectorAll('a[href*="/play/"]')];
    links.forEach((a, idx) => {
      const href = a.getAttribute('href') || '';
      const playUrl = absPage(href, origin, host);
      if (!playUrl) return;
      const labelEl = a.querySelector('.episode-label');
      const label = clean((labelEl && labelEl.textContent) || a.textContent || '') || `第${idx + 1}集`;
      const epTitle = multi && srcName ? `${srcName} ${label}` : label;
      items.push({
        type: 'video',
        title: epTitle,
        data: [],
        action: { sourceId, entry: 'entryPlay', params: { url: playUrl, title: epTitle } },
      });
    });
  };

  if (panels.length) {
    for (const panel of panels) {
      const srcName = clean((panel.querySelector('.episode-source-title') || {}).textContent || '').split('·')[0].trim();
      pushEps(panel, srcName);
    }
  } else {
    pushEps(document, '');
  }

  return {
    id: hash(`${sourceId}:${vid || target}`),
    title,
    cover: cover || undefined,
    url: target,
    mode: 'video',
    description: description || undefined,
    tags,
    items,
  };
};

const normalizeDirect = (raw) => {
  const s = clean(raw);
  if (!s) return '';
  try {
    return new URL(s).href;
  } catch (e) {
    return s;
  }
};

const extractDirect = (html) => {
  const block = html.match(/window\.MXPRO_DPLAYER_CONFIG\s*=\s*\{([\s\S]*?)\}\s*;?\s*<\/script>/);
  const seg = block ? block[1] : '';
  if (!seg) return '';
  const m = seg.match(/\bsource\s*:\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/);
  if (!m) return '';
  let v = m[1];
  if (v[0] === '"') {
    try {
      v = JSON.parse(v);
    } catch (e) {
      v = v.slice(1, -1);
    }
  } else {
    v = v.slice(1, -1);
  }
  return clean(v);
};

export const entryPlay = async (ctx) => {
  const { origin, host, params } = ctx;
  const p = params || {};
  const target = p.url
    ? absPage(p.url, origin, host)
    : buildUrl(origin, `/video/${p.id}/play/${p.source || 1}/${p.ep || 1}`);
  const headers = { Referer: origin + '/', 'User-Agent': UA };

  let direct = '';
  try {
    const { body } = await getHtml(target);
    direct = extractDirect(body);
    if (!direct) {
      const { document } = parseHTML(body);
      const cfg = readJsonScript(document, '#member-library-config');
      const pb = (cfg && cfg.playback) || {};
      const cand = pb.url || pb.source || '';
      if (/^https?:\/\//i.test(String(cand)) || /\.(m3u8|mp4)/i.test(String(cand))) direct = String(cand);
    }
  } catch (e) {
    console.warn('[mutedm] 播放页解析失败', String(e && e.message));
  }

  if (!direct) {
    try {
      const sniffed = await onRequest(target, ['.m3u8', '.mp4']);
      if (sniffed) direct = sniffed;
    } catch (e) {
      console.warn('[mutedm] onRequest 兜底嗅探失败', String(e && e.message));
    }
  }

  const data = direct ? [normalizeDirect(direct)] : [];
  if (!data.length) console.warn('[mutedm] 未解析到直链:', target);
  return {
    type: 'video',
    title: p.title || undefined,
    data,
    headers,
  };
};
