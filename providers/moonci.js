const { parseHTML } = await import('https://gcore.jsdelivr.net/npm/linkedom/worker.min.js');
const { match, P } = await import('https://gcore.jsdelivr.net/npm/ts-pattern/dist/index.js');

const TYPE_TID = { '新番': '20', '番剧': '21', '剧场': '22' };
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

const EVAL_SCRIPT = [
  'var out = [];',
  'var res = performance.getEntriesByType("resource") || [];',
  'for (var i = 0; i < res.length; i++) {',
  '  var n = res[i].name || "";',
  '  if (n.indexOf(".mp4") > -1 || n.indexOf(".m3u8") > -1 || n.indexOf(".flv") > -1) out.push(n);',
  '}',
  'if (out.length) return { media: out };',
  'var vids = [];',
  'var els = document.querySelectorAll("video, video source");',
  'for (var j = 0; j < els.length; j++) {',
  '  var s = els[j].currentSrc || els[j].src || "";',
  '  if (s) vids.push(s);',
  '}',
  'if (vids.length) return { media: vids };',
  'return null;',
].join('\n');

const EVAL_OPTS = { timeoutMs: 12000, pollMs: 700 };

const textOf = (el) => (el && el.textContent ? el.textContent.replace(/\s+/g, ' ').trim() : '');

// 站点把多个原名用 "/" 拼接，统一整理为 " / " 并去掉空段
const cleanName = (raw) =>
  String(raw || '')
    .split('/')
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' / ');

const absUrl = (raw, origin) => {
  const v = String(raw || '').trim();
  if (!v) return '';
  if (v.startsWith('//')) return 'https:' + v;
  if (/^https?:\/\//i.test(v)) return v;
  return buildUrl(origin, v.startsWith('/') ? v : '/' + v);
};

const tagName = (t) => (typeof t === 'string' ? t : (t && t.name) || '');

const pushTag = (arr, t) => {
  const nm = tagName(t);
  if (!nm) return;
  if (arr.some((x) => tagName(x) === nm)) return;
  arr.push(t);
};

const metaTag = (name) => (TYPE_TID[name] ? { name, params: { tid: TYPE_TID[name] } } : { name, params: { word: name } });

// apn.moedot.net 线路会 302 跳到 bjdownload.pan.wo.cn:30443，该下载接口一旦带 Referer 直接 400 Bad Request，
// 因此这类链路不能下发 Referer（实测不带 Referer 可正常 206 播放），且优先让位于稳定 CDN。
const UNSTABLE_HOST_RE = /(^|\.)(moedot\.net|pan\.wo\.cn)$/i;
const hostOf = (u) => {
  try {
    return new URL(String(u)).hostname;
  } catch (e) {
    return '';
  }
};
const isUnstableMedia = (u) => UNSTABLE_HOST_RE.test(hostOf(u)) || /\/d\/wo\//i.test(String(u || ''));

export default {
  id: 'moonci.com',
  baseHost: 'moonci.com',
  name: '月之祠',
  hosts: ['www.moonci.com', 'moonci.com'],
  mode: 'video',
  postPatterns: ['^/anime/\\d+\\.html', '^/anime/\\d+/play/\\d+-\\d+\\.html'],
  tags: ['动漫'],
  author: 'tintok',
};

export const entryMeta = async () => [
  { mode: 'line', name: '分类' },
  { mode: 'radio', name: '新番', params: { tid: '20' } },
  { mode: 'radio', name: '番剧', params: { tid: '21' } },
  { mode: 'radio', name: '剧场', params: { tid: '22' } },
  { mode: 'line', name: '首字母' },
  { mode: 'radio', name: '全部', params: {} },
  ...LETTERS.map((l) => ({ mode: 'radio', name: l, params: { letter: l } })),
];

export const entryList = async ({ origin, sourceId, params }) => {
  const p = params || {};
  const word = p.word;
  const letter = p.letter;
  const tid = p.tid || '20';
  const pageNum = Math.max(1, parseInt(p.page, 10) || 1);

  const present = P.when((v) => v !== undefined && v !== null && String(v).trim() !== '');

  const url = match({ word, letter })
    .with({ word: present }, () =>
      buildUrl(origin, `/search/${encodeURIComponent(String(word).trim())}----------${pageNum}---1.html`))
    .with({ letter: present }, () =>
      buildUrl(origin, `/browse/${tid}-----${String(letter).trim().toUpperCase()}------.html`))
    .otherwise(() => buildUrl(origin, `/type/${tid}/page/${pageNum}.html`));

  const html = await fetch(url, { cloudflare: true }).then((r) => r.text());
  const { document } = parseHTML(html);

  const nodes = Array.from(document.querySelectorAll('ul.hl-vod-list li.hl-list-item, ul.hl-one-list li.hl-list-item'));
  const cards = [];
  for (const node of nodes) {
    const thumb = node.querySelector('a.hl-item-thumb');
    const titleEl = node.querySelector('.hl-item-title a') || thumb;
    const href = (thumb && thumb.getAttribute('href')) || (titleEl && titleEl.getAttribute('href')) || '';
    if (!href) continue;
    const title = textOf(titleEl) || (thumb && thumb.getAttribute('title')) || '';
    if (!title) continue;

    const coverRaw = thumb && (thumb.getAttribute('data-original') || thumb.getAttribute('data-src') || thumb.getAttribute('src'));
    const cover = absUrl(coverRaw, origin);
    const remarks = textOf(node.querySelector('.remarks'));

    // 搜索页：<p class="hl-item-sub">（含 <em>类型</em> · 年份 · 地区）+ <p class="hl-item-sub hl-lc-2">（简介）
    // 分类页：<div class="hl-item-sub">（原名，无 <em>）
    const subs = Array.from(node.querySelectorAll('.hl-item-sub'));
    const infoEl = subs.find((el) => !el.classList.contains('hl-lc-2')) || null;
    const synEl = subs.find((el) => el.classList.contains('hl-lc-2')) || null;
    const infoRaw = textOf(infoEl);
    const hasEm = !!(infoEl && infoEl.querySelector('em'));
    const altName = hasEm ? '' : cleanName(infoRaw);
    const synopsis = textOf(synEl);

    const tags = [];
    if (hasEm && infoRaw) {
      for (const piece of infoRaw.split('·')) {
        const t = piece.replace(/\s+/g, '').trim();
        if (!t) continue;
        if (TYPE_TID[t]) pushTag(tags, { name: t, params: { tid: TYPE_TID[t] } });
        else if (/^\d{4}$/.test(t)) pushTag(tags, t);
        else pushTag(tags, { name: t, params: { word: t } });
      }
    }
    if (remarks) pushTag(tags, remarks);

    const link = absUrl(href, origin);
    const card = {
      id: hash(`${sourceId}:${href}`),
      title,
      url: link,
      mode: 'video',
      tags,
      action: { sourceId, entry: 'entryPost', params: { url: link } },
    };
    if (cover) card.cover = cover;
    if (altName) card.author = altName;
    if (synopsis) card.description = synopsis;
    cards.push(card);
  }
  console.info(`moonci list ${url} -> ${cards.length}`);
  return cards;
};

export const entryPost = async ({ origin, sourceId, params }) => {
  const p = params || {};
  const fallback = p.id ? buildUrl(origin, `/anime/${p.id}.html`) : '';
  const target = rewriteHost(p.url || p.link || fallback, origin);
  const html = await fetch(target, { cloudflare: true }).then((r) => r.text());
  const { document } = parseHTML(html);

  const title = textOf(document.querySelector('.hl-dc-title')) || textOf(document.querySelector('title'));
  const subTitle = cleanName(textOf(document.querySelector('.hl-dc-sub')));
  const coverEl = document.querySelector('.hl-dc-pic .hl-item-thumb') || document.querySelector('.hl-dc-pic img');
  const cover = absUrl(coverEl && (coverEl.getAttribute('data-original') || coverEl.getAttribute('src')), origin);

  const metas = {};
  for (const li of Array.from(document.querySelectorAll('.hl-dc-content li'))) {
    const t = textOf(li);
    const i = t.indexOf('：');
    if (i > 0) metas[t.slice(0, i).trim()] = t.slice(i + 1).trim();
  }

  const desc = textOf(document.querySelector('.hl-content-wrap .hl-content-text')) || metas['简介'] || '';

  const tags = [];
  if (metas['年份'] && metas['年份'] !== '未知') pushTag(tags, metas['年份']);
  if (metas['地区'] && metas['地区'] !== '未知') pushTag(tags, { name: metas['地区'], params: { word: metas['地区'] } });
  if (metas['类型']) {
    for (const t of metas['类型'].split('/')) {
      const v = t.trim();
      if (v) pushTag(tags, metaTag(v));
    }
  }
  if (metas['语言'] && metas['语言'] !== '未知') pushTag(tags, metas['语言']);

  // 同一作品常有多条线路（X.1 / X.2 / X.3 …），每条线路各有一份 ul.hl-plays-list，分集完全重复。
  // 按 sid 分组，首条线路作为主线路，其余线路同集号作为兜底备用。
  const groups = new Map();
  for (const a of Array.from(document.querySelectorAll('ul.hl-plays-list li a, #hl-plays-list li a'))) {
    const href = (a.getAttribute('href') || '').trim();
    const mm = href.match(/\/play\/(\d+)-(\d+)\.html/);
    if (!mm) continue;
    const sid = mm[1];
    const nid = mm[2];
    if (!groups.has(sid)) groups.set(sid, new Map());
    const g = groups.get(sid);
    if (!g.has(nid)) g.set(nid, { href: absUrl(href, origin), title: textOf(a) || '播放' });
  }
  const lines = Array.from(groups.values());
  const main = lines.find((g) => g.size > 0) || new Map();

  const items = [];
  for (const [nid, ep] of main) {
    const alt = [];
    for (const g of lines) {
      if (g === main) continue;
      const other = g.get(nid);
      if (other && other.href !== ep.href) alt.push(other.href);
    }
    const actParams = { url: ep.href, title: ep.title };
    if (alt.length) actParams.alt = alt;
    items.push({
      type: 'video',
      title: ep.title,
      data: [],
      action: { sourceId, entry: 'entryPlay', params: actParams },
    });
  }
  console.info(`moonci post ${target} -> ${items.length} eps (${lines.length} lines)`);

  const card = {
    id: hash(`${sourceId}:${target}`),
    title,
    url: target,
    mode: 'video',
    tags,
    items,
  };
  if (cover) card.cover = cover;
  if (subTitle) card.author = subTitle;
  if (desc) card.description = desc;
  return card;
};

const resolvePlay = async (pageUrl, fallbackOrigin, title) => {
  const html = await fetch(pageUrl, { cloudflare: true }).then((r) => r.text());

  const m = html.match(/player_aaaa\s*=\s*(\{[\s\S]*?\})\s*;?\s*<\/script>/);
  if (!m) throw new Error('moonci: player_aaaa not found');
  let info;
  try {
    info = JSON.parse(m[1]);
  } catch (e) {
    throw new Error('moonci: player_aaaa parse error');
  }

  let playUrl = String(info.url || '').trim();
  if (/%[0-9a-fA-F]{2}/.test(playUrl)) {
    try {
      playUrl = decodeURIComponent(playUrl);
    } catch (e) { /* keep raw */ }
  }
  if (!/^https?:\/\//i.test(playUrl)) throw new Error('moonci: unresolved play url');

  const result = await onEval(playUrl, EVAL_SCRIPT, EVAL_OPTS);
  const raw = result && Array.isArray(result.media) ? result.media : [];
  const media = [...new Set(raw.filter(Boolean))];
  console.info(`moonci play ${playUrl} -> ${media.length} media`);
  if (!media.length) throw new Error('moonci: media url not captured');

  let ref = fallbackOrigin;
  try {
    ref = new URL(playUrl).origin;
  } catch (e) { /* keep origin */ }

  return { media, ref, title: title || '' };
};

export const entryPlay = async ({ origin, params }) => {
  const p = params || {};
  const primary = rewriteHost(p.url || p.link, origin);
  const candidates = [primary];
  if (Array.isArray(p.alt)) {
    for (const u of p.alt) {
      const abs = absUrl(u, origin);
      if (abs && !candidates.includes(abs)) candidates.push(abs);
    }
  }

  const results = [];
  let lastErr = null;
  for (const pageUrl of candidates) {
    try {
      const res = await resolvePlay(pageUrl, origin, p.title);
      results.push(res);
      if (!res.media.every(isUnstableMedia)) break;
      console.info(`moonci play unstable cdn, try next line: ${res.media[0]}`);
    } catch (e) {
      lastErr = e;
      console.warn(`moonci play failed ${pageUrl}: ${(e && e.message) || e}`);
    }
  }
  if (!results.length) throw lastErr || new Error('moonci: play failed');

  // 稳定 CDN 直链排在前面，apn.moedot.net 链路只作为兜底
  const stable = [];
  const unstable = [];
  for (const r of results) {
    for (const u of r.media) {
      if (isUnstableMedia(u)) unstable.push(u);
      else stable.push(u);
    }
  }
  const data = [...new Set([...stable, ...unstable])];
  const first = results.find((r) => !r.media.every(isUnstableMedia)) || results[0];

  const card = { type: 'video', title: p.title || first.title || '', data };
  // 只要最终直链里有会 302 到 pan.wo.cn 的链路，就整体不带 Referer（带了会被 400 拒）
  if (!data.some(isUnstableMedia)) card.headers = { Referer: `${first.ref}/` };
  return card;
};
