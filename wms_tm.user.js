// ==UserScript==
// @name         Web Media Zipper (五合一原图与视频保存脚本 - Via版)
// @namespace    web_media_zipsaver_via
// @version      1.0.0
// @description  支持 X(Twitter)、Bluesky、Pixiv、DeviantArt、Tumblr 五大平台原画图片与视频抓取并本地打包 ZIP
// @author       Hinaaa4gh
// @run-at       document-end
// @match        *://x.com/*
// @match        *://*.x.com/*
// @match        *://twitter.com/*
// @match        *://*.twitter.com/*
// @match        *://bsky.app/*
// @match        *://*.bsky.app/*
// @match        *://deviantart.com/*
// @match        *://*.deviantart.com/*
// @match        *://pixiv.net/*
// @match        *://*.pixiv.net/*
// @match        *://tumblr.com/*
// @match        *://*.tumblr.com/*
// @grant        GM_xmlhttpRequest
// @connect      *
// @license      GPL-2.0-only
// @updateURL    https://raw.githubusercontent.com/Hinaaa4gh/web-media-zipsaver/main/wms_tm.user.js
// @downloadURL  https://raw.githubusercontent.com/Hinaaa4gh/web-media-zipsaver/main/wms_tm.user.js
// ==/UserScript==

(function() {
  if (window.top !== window.self) return;

  const host = location.hostname.toLowerCase();

  // 五大平台域名常量（采用字符串拼接防止自动缩写）
  const DOMAINS = {
    x1: 'x.com',
    x2: 'twitter.com',
    twImg: 'pbs.twimg.com',
    twVid: 'video.twimg.com',
    bsky: 'bsky.app',
    bskyCdn: 'cdn.bsky.app',
    da: 'deviantart.com',
    daCdn: 'wixmp.com',
    px: 'pixiv.net',
    pxImg: 'i.pximg.net',
    pxSketch: 'img-sketch.pixiv.net',
    tm: 'tumblr.com',
    tmWww: 'www.tumblr.com',
    tmCdn: 'media.tumblr.com'
  };

  // 自动识别当前网页所属平台
  function detectSite() {
    if (host === DOMAINS.x1 || host.endsWith('.' + DOMAINS.x1) || host === DOMAINS.x2 || host.endsWith('.' + DOMAINS.x2)) {
      return { id: 'twitter', name: 'X (Twitter)', color: '#1d9bf0', bg: '#15202b', border: '#38444d', referer: 'https://' + DOMAINS.x1 + '/' };
    }
    if (host === DOMAINS.bsky || host.endsWith('.' + DOMAINS.bsky)) {
      return { id: 'bluesky', name: 'Bluesky', color: '#1185fe', bg: '#15202b', border: '#2f455c', referer: 'https://' + DOMAINS.bsky + '/' };
    }
    if (host === DOMAINS.da || host.endsWith('.' + DOMAINS.da)) {
      return { id: 'deviantart', name: 'DeviantArt', color: '#00e59b', bg: '#06070d', border: '#1f332c', referer: 'https://www.' + DOMAINS.da + '/' };
    }
    if (host === DOMAINS.px || host.endsWith('.' + DOMAINS.px)) {
      return { id: 'pixiv', name: 'Pixiv', color: '#0096fa', bg: '#15202b', border: '#2f455c', referer: 'https://www.' + DOMAINS.px + '/' };
    }
    if (host === DOMAINS.tm || host.endsWith('.' + DOMAINS.tm)) {
      return { id: 'tumblr', name: 'Tumblr', color: '#00b8ff', bg: '#001935', border: '#2b4c73', referer: 'https://' + DOMAINS.tmWww + '/' };
    }
    return null;
  }

  const SITE = detectSite();
  if (!SITE) return;

  if (window.__aio_media_saver_v1) return;
  window.__aio_media_saver_v1 = true;

  const oldPanel = document.getElementById('aio-saver-panel');
  if (oldPanel) oldPanel.remove();

  // 全局内存与下载队列状态
  const MAX_CACHE_BYTES = 200 * 1024 * 1024; // 默认 200MB 内存上限防浏览器闪退
  const captured = new Map();
  const cachedFiles = [];
  const inFlightIds = new Set();
  const doneIds = new Set();
  const failedIds = new Set();
  const retryCounts = new Map();
  const retryTimers = new Set();
  const fetchedIllustIds = new Set();

  let isRunning = false;
  let activeWorkers = 0;
  let isMemoryPaused = false;
  let limit200MB = true;
  let totalCachedBytes = 0;
  let sessionEpoch = 0;
  let lastPath = location.pathname + location.search;
  let lastOwnerKey = getOwnerKey();
  let lockedUserFolder = '';

  function getRandomDelay(minMs, maxMs) {
    return Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs;
  }

  function formatMB(bytes) {
    return (bytes / 1024 / 1024).toFixed(2) + ' MB';
  }
  // 提取当前博主/画师的唯一标识（用于判断同画师翻页是否保留已存缓存）
  function getOwnerKey() {
    const p = location.pathname;
    const parts = p.split('/').filter(Boolean);

    if (SITE.id === 'twitter') {
      const reserved = ['home', 'explore', 'notifications', 'messages', 'i', 'settings', 'search', 'compose'];
      if (parts[0] && reserved.indexOf(parts[0].toLowerCase()) === -1) return 'x_' + parts[0].toLowerCase();
      return 'x_feed';
    }
    if (SITE.id === 'bluesky') {
      if (parts[0] === 'profile' && parts[1]) return 'bsky_' + parts[1].toLowerCase();
      return 'bsky_feed';
    }
    if (SITE.id === 'deviantart') {
      const reserved = ['watch', 'notifications', 'messages', 'settings', 'search', 'tag', 'daily-deviations', 'shop', 'core-membership', 'join', 'users', 'topic'];
      if (parts[0] && reserved.indexOf(parts[0].toLowerCase()) === -1) return 'da_' + parts[0].toLowerCase();
      return 'da_feed';
    }
    if (SITE.id === 'pixiv') {
      if (host.startsWith('sketch.')) {
        const m = p.match(/\/@([^\/]+)/);
        return m ? ('px_sketch_' + m[1].toLowerCase()) : 'px_sketch';
      }
      const uMatch = p.match(/\/users\/(\d+)/) || location.search.match(/[?&]id=(\d+)/);
      if (uMatch) return 'px_uid_' + uMatch[1];
      const aMatch = p.match(/\/artworks\/(\d+)/) || location.search.match(/[?&]illust_id=(\d+)/);
      if (aMatch) return 'px_art_' + aMatch[1];
      return 'px_feed';
    }
    if (SITE.id === 'tumblr') {
      if (host !== DOMAINS.tmWww && host.endsWith('.' + DOMAINS.tm)) return 'tm_' + host.split('.')[0];
      const reserved = ['dashboard', 'explore', 'search', 'tagged', 'likes', 'following', 'inbox', 'settings', 'new', 'blog'];
      if (parts[0] === 'blog' && parts[1]) return 'tm_' + parts[1].toLowerCase();
      if (parts[0] && reserved.indexOf(parts[0].toLowerCase()) === -1) return 'tm_' + parts[0].toLowerCase();
      return 'tm_feed';
    }
    return 'default_feed';
  }

  // 生成用于 ZIP 文件夹与文件名前缀的规范化博主名
  function getUserLabel() {
    if (lockedUserFolder) return lockedUserFolder;
    const p = location.pathname;
    const parts = p.split('/').filter(Boolean);

    if (SITE.id === 'twitter') {
      const reserved = ['home', 'explore', 'notifications', 'messages', 'i', 'settings', 'search', 'compose'];
      return (parts[0] && reserved.indexOf(parts[0].toLowerCase()) === -1) ? parts[0] : 'Twitter_Feed';
    }
    if (SITE.id === 'bluesky') {
      return (parts[0] === 'profile' && parts[1]) ? parts[1].replace(/:/g, '_') : 'Bluesky_Feed';
    }
    if (SITE.id === 'deviantart') {
      const reserved = ['watch', 'notifications', 'messages', 'settings', 'search', 'tag', 'daily-deviations', 'shop', 'core-membership', 'join', 'users', 'topic'];
      return (parts[0] && reserved.indexOf(parts[0].toLowerCase()) === -1) ? parts[0].replace(/[\\/:*?"<>|]/g, '_') : 'DeviantArt_Feed';
    }
    if (SITE.id === 'pixiv') {
      if (host.startsWith('sketch.')) {
        const m = p.match(/\/@([^\/]+)/);
        return m ? ('Sketch_' + m[1]) : 'Pixiv_Sketch';
      }
      const uMatch = p.match(/\/users\/(\d+)/) || location.search.match(/[?&]id=(\d+)/);
      if (uMatch) {
        const titleName = (document.title || '').split('-')[0].trim().replace(/[\\/:*?"<>|]/g, '_');
        lockedUserFolder = titleName ? (titleName + '_' + uMatch[1]) : ('user_' + uMatch[1]);
        return lockedUserFolder;
      }
      const aMatch = p.match(/\/artworks\/(\d+)/) || location.search.match(/[?&]illust_id=(\d+)/);
      if (aMatch) return 'artwork_' + aMatch[1];
      return 'Pixiv';
    }
    if (SITE.id === 'tumblr') {
      const key = getOwnerKey();
      return key.startsWith('tm_') && key !== 'tm_feed' ? key.slice(3).replace(/[\\/:*?"<>|]/g, '_') : 'Tumblr_Feed';
    }
    return 'Media_Feed';
  }

  // 使用油猴/Via 原生 GM_xmlhttpRequest 跨源特权下载二进制字节
  function gmDownloadBytes(url) {
    return new Promise(function(resolve, reject) {
      GM_xmlhttpRequest({
        method: 'GET',
        url: url,
        headers: {
          'Referer': SITE.referer
        },
        responseType: 'arraybuffer',
        onload: function(res) {
          if (res.status >= 200 && res.status < 300 && res.response && res.response.byteLength > 200) {
            resolve(new Uint8Array(res.response));
          } else {
            reject(new Error('HTTP ' + res.status));
          }
        },
        onerror: function() {
          reject(new Error('网络请求失败'));
        }
      });
    });
  }

  // 从 img.srcset 中提取分辨率最高的一张链接
  function getLargestFromSrcset(srcset) {
    if (!srcset) return '';
    let bestUrl = '';
    let maxW = 0;
    srcset.split(',').forEach(function(entry) {
      const segs = entry.trim().split(/\s+/);
      const u = segs[0];
      const w = parseInt((segs[1] || '').replace(/[^\d]/g, ''), 10) || 0;
      if (u && w >= maxW) {
        maxW = w;
        bestUrl = u;
      }
    });
    return bestUrl;
  }
  // 1. 解析 X (Twitter) 图片与视频链接（自动升级 name=orig 原图）
  function parseTwitterMedia(rawUrl) {
    if (!rawUrl) return null;
    const clean = rawUrl.replace(/&amp;/g, '&').trim();
    if (clean.includes(DOMAINS.twVid) && clean.includes('.mp4')) {
      const base = clean.split('?')[0];
      const id = base.split('/').pop().split('.')[0] || ('vid_' + Math.random().toString(36).slice(2, 8));
      return { id: 'tw_vid_' + id, url: clean, fallbackUrl: clean, ext: 'mp4', mediaType: 'video' };
    }
    if (clean.includes(DOMAINS.twImg) && clean.includes('/media/')) {
      const base = clean.split('?')[0];
      const id = base.split('/').pop().split('.')[0];
      const fmtMatch = clean.match(/[?&]format=([a-zA-Z0-9]+)/);
      const extMatch = base.match(/\.([a-zA-Z0-9]+)$/);
      const ext = fmtMatch ? fmtMatch[1].toLowerCase() : (extMatch ? extMatch[1].toLowerCase() : 'jpg');
      const pureBase = base.replace(/\.[a-zA-Z0-9]+$/, '');
      const origUrl = pureBase + '?format=' + ext + '&name=orig';
      return { id: 'tw_' + id, url: origUrl, fallbackUrl: clean, ext: ext, mediaType: 'photo' };
    }
    return null;
  }

  // 2. 解析 Bluesky 图片链接（自动升级 feed_fullsize 原图）
  function parseBlueskyMedia(rawUrl) {
    if (!rawUrl || !rawUrl.includes('/img/')) return null;
    if (rawUrl.includes('/avatar/') || rawUrl.includes('/banner/')) return null;
    const origUrl = rawUrl.replace('/img/feed_thumbnail/', '/img/feed_fullsize/');
    const isVideoThumb = origUrl.includes('video_thumbnail');
    const idMatch = origUrl.match(/\/plain\/[^/]+\/([^/@?]+)/);
    const extMatch = origUrl.match(/@([a-zA-Z0-9]+)/);
    const rawId = idMatch ? idMatch[1] : origUrl.split('/').pop().split('@')[0].split('?')[0];
    const ext = extMatch ? (extMatch[1].toLowerCase() === 'jpeg' ? 'jpg' : extMatch[1].toLowerCase()) : 'jpg';
    return {
      id: 'bsky_' + rawId + (isVideoThumb ? '_cover' : ''),
      url: origUrl,
      fallbackUrl: rawUrl,
      ext: ext,
      mediaType: isVideoThumb ? 'video_cover' : 'photo'
    };
  }

  // 3. 解析 DeviantArt (wixmp) 图片链接（剥离 /v1/fill/ 缩放参数还原原图）
  function parseDeviantArtMedia(rawUrl, bestSrcsetUrl) {
    const target = (bestSrcsetUrl || rawUrl || '').replace(/&amp;/g, '&').trim();
    if (!target || !target.includes(DOMAINS.daCdn)) return null;
    if (target.includes('/avatars/') || target.includes('/icons/') || target.includes('st.deviantart.net')) return null;

    const qIdx = target.indexOf('?');
    const basePart = qIdx !== -1 ? target.slice(0, qIdx) : target;
    const queryPart = qIdx !== -1 ? target.slice(qIdx) : '';
    const fillMatch = basePart.match(/^(https?:\/\/[^/]+\/f\/[^/]+\/([^/]+?\.(jpg|jpeg|png|gif|webp)))\/v1\/.+$/i);
    if (fillMatch) {
      const origBase = fillMatch[1];
      const ext = fillMatch[3].toLowerCase() === 'jpeg' ? 'jpg' : fillMatch[3].toLowerCase();
      const id = fillMatch[2].replace(/\.[^.]+$/, '');
      return { id: 'da_' + id, url: origBase + queryPart, altUrl: origBase, fallbackUrl: target, ext: ext, mediaType: ext === 'gif' ? 'gif' : 'photo' };
    }
    const directMatch = basePart.match(/\/([^/]+?\.(jpg|jpeg|png|gif|webp))$/i);
    if (directMatch) {
      const ext = directMatch[2].toLowerCase() === 'jpeg' ? 'jpg' : directMatch[2].toLowerCase();
      const id = directMatch[1].replace(/\.[^.]+$/, '');
      return { id: 'da_' + id, url: target, fallbackUrl: target, ext: ext, mediaType: ext === 'gif' ? 'gif' : 'photo' };
    }
    return null;
  }
  // 4. 解析 Pixiv 图片与 Sketch 链接（自动还原 /img-original/ 无损原图）
  function parsePixivMedia(rawUrl) {
    if (!rawUrl) return null;
    const clean = rawUrl.replace(/&amp;/g, '&').trim();
    if (clean.includes(DOMAINS.pxSketch)) {
      if (clean.includes('/avatars/') || clean.includes('/static/')) return null;
      const origSketch = clean.replace(/\/c\/\d+x\d+[^\/]*\//, '/');
      const base = origSketch.split('?')[0];
      const extMatch = base.match(/\.(jpg|jpeg|png|gif|webp)$/i);
      const ext = extMatch ? extMatch[1].toLowerCase() : 'jpg';
      const id = base.split('/').pop().split('.')[0] || ('sk_' + Math.random().toString(36).slice(2, 8));
      return { id: 'px_sk_' + id, url: origSketch, fallbackUrl: clean, ext: ext, mediaType: 'sketch' };
    }
    if (!clean.includes(DOMAINS.pxImg)) return null;
    if (clean.includes('/user-profile/') || clean.includes('/background/') || clean.includes('/novel-cover/') || clean.includes('common/images/') || clean.includes('/decorator/')) {
      return null;
    }
    if (clean.includes('/img-original/')) {
      const base = clean.split('?')[0];
      const m = base.match(/\/(\d+_p\d+)\.(jpg|jpeg|png|gif|webp)$/i);
      const id = m ? m[1] : base.split('/').pop().split('.')[0];
      const ext = m ? m[2].toLowerCase() : 'jpg';
      return { id: 'px_' + id, url: clean, fallbackUrl: clean, ext: ext, mediaType: 'original' };
    }
    const masterMatch = clean.match(/\/img\/(\d{4}\/\d{2}\/\d{2}\/\d{2}\/\d{2}\/\d{2})\/(\d+_p\d+)(?:_[a-zA-Z0-9]+)?\.(jpg|jpeg|png|webp)/i);
    if (masterMatch) {
      const origBase = 'https://' + DOMAINS.pxImg + '/img-original/img/' + masterMatch[1] + '/' + masterMatch[2];
      return { id: 'px_' + masterMatch[2], url: origBase + '.jpg', altUrl: origBase + '.png', fallbackUrl: clean, ext: 'jpg', mediaType: 'original' };
    }
    return null;
  }

  // 5. 解析 Tumblr 图片、GIF 与 MP4 视频链接（自动升级 s2048x3072 超清原图）
  function parseTumblrMedia(rawUrl, bestSrcsetUrl) {
    if (!rawUrl && !bestSrcsetUrl) return null;
    const clean = (bestSrcsetUrl || rawUrl).replace(/&amp;/g, '&').trim();
    if (clean.includes(DOMAINS.tmCdn) && clean.match(/\.mp4(\?|$)/i)) {
      const base = clean.split('?')[0];
      const id = base.split('/').pop().split('.')[0] || ('vid_' + Math.random().toString(36).slice(2, 8));
      return { id: 'tm_vid_' + id, url: clean, fallbackUrl: clean, ext: 'mp4', mediaType: 'video' };
    }
    if (!clean.includes(DOMAINS.tmCdn)) return null;
    if (clean.includes('/avatar_') || clean.includes('/avatar/') || clean.includes('default_avatar') || clean.includes('/s64x64u_c1/') || clean.includes('/s96x96u_c1/') || clean.includes('/s128x128u_c1/')) {
      return null;
    }
    const base = clean.split('?')[0];
    const extMatch = base.match(/\.([a-zA-Z0-9]+)$/);
    let ext = extMatch ? extMatch[1].toLowerCase() : 'jpg';
    if (ext === 'pnj' || ext === 'jpeg') ext = 'jpg';
    if (['jpg', 'png', 'gif', 'webp'].indexOf(ext) === -1) return null;

    const parts = base.split('/');
    const fileNamePart = parts.pop().split('.')[0];
    const hashParent = parts.length > 2 ? parts[parts.length - 2] : '';
    const mediaId = 'tm_' + (hashParent && hashParent.length > 10 ? (hashParent.slice(0, 12) + '_') : '') + fileNamePart;

    if (/\/s\d+x\d+\//.test(clean)) {
      return { id: mediaId, url: clean.replace(/\/s\d+x\d+\//, '/s2048x3072/'), altUrl: clean.replace(/\/s\d+x\d+\//, '/s1280x1920/'), fallbackUrl: clean, ext: ext, mediaType: ext === 'gif' ? 'gif' : 'photo' };
    }
    if (/_(250|400|500|540|640)\.(jpg|jpeg|png|gif)$/i.test(clean)) {
      return { id: mediaId.replace(/_(250|400|500|540|640)$/, ''), url: clean.replace(/_(250|400|500|540|640)\.(jpg|jpeg|png|gif)$/i, '_1280.$2'), fallbackUrl: clean, ext: ext, mediaType: ext === 'gif' ? 'gif' : 'photo' };
    }
    return { id: mediaId, url: clean, fallbackUrl: clean, ext: ext, mediaType: ext === 'gif' ? 'gif' : 'photo' };
  }

  // 统一分发当前平台的链接解析器
  function parseByCurrentSite(rawUrl, bestSrcsetUrl) {
    if (SITE.id === 'twitter') return parseTwitterMedia(bestSrcsetUrl || rawUrl);
    if (SITE.id === 'bluesky') return parseBlueskyMedia(bestSrcsetUrl || rawUrl);
    if (SITE.id === 'deviantart') return parseDeviantArtMedia(rawUrl, bestSrcsetUrl);
    if (SITE.id === 'pixiv') return parsePixivMedia(bestSrcsetUrl || rawUrl);
    if (SITE.id === 'tumblr') return parseTumblrMedia(rawUrl, bestSrcsetUrl);
    return null;
  }

  // 扫描当前屏幕 DOM 中的图片、背景图与视频
  function scanAllMediaOnPage() {
    if (!isRunning) return;
    const list = [];
    document.querySelectorAll('img').forEach(function(img) {
      const bestSrc = getLargestFromSrcset(img.srcset);
      const rawSrc = img.src || '';
      if (rawSrc || bestSrc) {
        const item = parseByCurrentSite(rawSrc, bestSrc);
        if (item) list.push(item);
      }
    });
    document.querySelectorAll('video, source').forEach(function(el) {
      const src = el.src || el.getAttribute('src') || '';
      if (src && src.includes('.mp4')) {
        const item = parseByCurrentSite(src, '');
        if (item) list.push(item);
      }
    });
    document.querySelectorAll('[style*="url("]').forEach(function(el) {
      const m = (el.getAttribute('style') || '').match(/url\(["']?(.*?)["']?\)/);
      if (m && m[1]) {
        const item = parseByCurrentSite(m[1], '');
        if (item) list.push(item);
      }
    });
    addFoundItems(list);
  }

  // 递归或正则提取网络响应中的媒体直链
  function extractFromApiText(txt) {
    if (!txt) return;
    const list = [];
    const urls = txt.match(/https?:\\?\/\\?\/[^"'\s\\)]+/gi);
    if (urls) {
      urls.forEach(function(raw) {
        const cleanRaw = raw.replace(/\\\//g, '/').replace(/\\u002F/gi, '/');
        const item = parseByCurrentSite(cleanRaw, '');
        if (item) list.push(item);
      });
    }
    addFoundItems(list);
  }

  const origFetch = window.fetch;
  window.fetch = async function() {
    const res = await origFetch.apply(this, arguments);
    if (!isRunning) return res;
    res.clone().text().then(extractFromApiText).catch(function() {});
    return res;
  };

  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function(m, u) {
    this._u = u;
    return origOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function() {
    this.addEventListener('load', function() {
      if (isRunning && this.responseText) extractFromApiText(this.responseText);
    });
    return origSend.apply(this, arguments);
  };

  // Pixiv 专属后台接口：自动拉取画师全量作品与多图漫画分页
  async function fetchPixivPages(illustId, ep) {
    if (!isRunning || ep !== sessionEpoch || fetchedIllustIds.has(illustId)) return;
    fetchedIllustIds.add(illustId);
    try {
      const res = await origFetch('/ajax/illust/' + illustId + '/pages?lang=zh', { headers: { 'Accept': 'application/json' }, credentials: 'include' });
      if (!res.ok) return;
      const data = await res.json();
      if (data && !data.error && Array.isArray(data.body)) {
        const list = [];
        data.body.forEach(function(page, idx) {
          if (page && page.urls && page.urls.original) {
            const origUrl = page.urls.original;
            const ext = (origUrl.split('.').pop() || 'jpg').toLowerCase();
            list.push({ id: 'px_' + illustId + '_p' + idx, url: origUrl, fallbackUrl: page.urls.regular || origUrl, ext: ext, mediaType: 'original' });
          }
        });
        addFoundItems(list);
      }
    } catch (e) {}
  }

  async function runSiteSpecificCrawler() {
    if (!isRunning || SITE.id !== 'pixiv') return;
    const ep = sessionEpoch;
    const artMatch = location.pathname.match(/\/artworks\/(\d+)/) || location.search.match(/[?&]illust_id=(\d+)/);
    if (artMatch && artMatch[1]) {
      await fetchPixivPages(artMatch[1], ep);
      return;
    }
    const userMatch = location.pathname.match(/\/users\/(\d+)/) || location.search.match(/[?&]id=(\d+)/);
    if (userMatch && userMatch[1]) {
      try {
        const res = await origFetch('/ajax/user/' + userMatch[1] + '/profile/all?lang=zh', { headers: { 'Accept': 'application/json' }, credentials: 'include' });
        if (!res.ok) return;
        const json = await res.json();
        if (!json || json.error || !json.body) return;
        const pLower = location.pathname.toLowerCase();
        let ids = pLower.includes('/manga') ? Object.keys(json.body.manga || {}) : pLower.includes('/illustrations') ? Object.keys(json.body.illusts || {}) : Object.keys(json.body.illusts || {}).concat(Object.keys(json.body.manga || {}));
        ids.sort(function(a, b) { return Number(b) - Number(a); });
        for (let i = 0; i < ids.length; i++) {
          if (!isRunning || ep !== sessionEpoch || (limit200MB && isMemoryPaused)) break;
          if (fetchedIllustIds.has(ids[i])) continue;
          await fetchPixivPages(ids[i], ep);
          await new Promise(function(r) { setTimeout(r, getRandomDelay(200, 450)); });
        }
      } catch (e) {}
    }
  }
  // 添加去重后的媒体条目并启动并发下载队列
  function addFoundItems(list) {
    if (!isRunning || !list || list.length === 0) return;
    let added = 0;
    const user = getUserLabel();
    list.forEach(function(item) {
      if (!captured.has(item.id)) {
        item.user = user;
        item.nextRetry = 0;
        captured.set(item.id, item);
        added++;
      }
    });
    if (added > 0) {
      refreshStat();
      startConcurrentCache();
    }
  }

  function startConcurrentCache() {
    if (!isRunning || (limit200MB && isMemoryPaused)) return;
    const now = Date.now();
    while (activeWorkers < 3) {
      let nextItem = null;
      for (const item of captured.values()) {
        if (!doneIds.has(item.id) && !inFlightIds.has(item.id) && !failedIds.has(item.id) && now >= (item.nextRetry || 0)) {
          inFlightIds.add(item.id);
          nextItem = item;
          break;
        }
      }
      if (!nextItem) break;
      activeWorkers++;
      const ep = sessionEpoch;
      fetchOne(nextItem, ep).finally(function() {
        activeWorkers--;
        inFlightIds.delete(nextItem.id);
        if (isRunning && !(limit200MB && isMemoryPaused) && ep === sessionEpoch) {
          refreshStat();
          const t = setTimeout(function() {
            retryTimers.delete(t);
            startConcurrentCache();
          }, 120);
          retryTimers.add(t);
        }
      });
    }
  }

  // 下载单个媒体文件（支持主原图 -> 备用原图 -> 展示大图三级阶梯回退）
  async function fetchOne(item, ep) {
    try {
      if (!isRunning || ep !== sessionEpoch) return;
      let bytes = null;
      let finalUrl = item.url;
      let finalExt = item.ext;

      try {
        bytes = await gmDownloadBytes(item.url);
      } catch (e1) {
        if (item.altUrl && item.altUrl !== item.url) {
          try {
            bytes = await gmDownloadBytes(item.altUrl);
            finalUrl = item.altUrl;
            if (SITE.id === 'pixiv') finalExt = 'png';
          } catch (e2) {
            if (item.fallbackUrl && item.fallbackUrl !== item.altUrl) {
              bytes = await gmDownloadBytes(item.fallbackUrl);
              finalUrl = item.fallbackUrl;
            } else {
              throw e2;
            }
          }
        } else if (item.fallbackUrl && item.fallbackUrl !== item.url) {
          bytes = await gmDownloadBytes(item.fallbackUrl);
          finalUrl = item.fallbackUrl;
        } else {
          throw e1;
        }
      }

      if (!bytes || !isRunning || ep !== sessionEpoch) return;
      doneIds.add(item.id);
      failedIds.delete(item.id);
      cachedFiles.push({
        name: item.user + '/' + item.user + '_' + item.id + '.' + finalExt,
        url: finalUrl,
        mediaType: item.mediaType,
        data: bytes
      });
      totalCachedBytes += bytes.byteLength;
      refreshStat();

      if (limit200MB && totalCachedBytes >= MAX_CACHE_BYTES && !isMemoryPaused) {
        isMemoryPaused = true;
        refreshStat();
        alert('⚠️ 已达 200MB 上限（共 ' + formatMB(totalCachedBytes) + '）！\n已暂停下载，点【打包下载 ZIP】导出后将自动清空内存。');
      }
    } catch (err) {
      if (!isRunning || ep !== sessionEpoch) return;
      const count = (retryCounts.get(item.id) || 0) + 1;
      retryCounts.set(item.id, count);
      if (count <= 3) {
        item.nextRetry = Date.now() + count * 2000;
        const t = setTimeout(function() {
          retryTimers.delete(t);
          startConcurrentCache();
        }, count * 2000 + 50);
        retryTimers.add(t);
      } else {
        failedIds.add(item.id);
      }
    }
  }

  // 纯 JS 零依赖 ZIP 打包器（含 CRC32 校验与直链清单）
  const crcTable = (function() {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[i] = c;
    }
    return t;
  })();

  function crc32(bytes) {
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function buildZipBlob(files, userName) {
    const encoder = new TextEncoder();
    const parts = [], centralDir = [], usedNames = new Set();
    let offset = 0;
    const manifestLines = [
      '=== ' + SITE.name + ' 媒体爬取清单 ===',
      '博主/来源: ' + userName,
      '导出时间: ' + new Date().toLocaleString(),
      '媒体总数: ' + files.length + ' 个',
      '========================================',
      ''
    ];
    const allExportFiles = files.map(function(f, idx) {
      manifestLines.push((idx + 1) + '. [' + (f.mediaType || 'photo') + '] ' + f.name + '\n   URL: ' + (f.url || ''));
      return f;
    });
    allExportFiles.push({
      name: userName + '/_爬取链接清单_' + SITE.id + '_urls.txt',
      data: encoder.encode(manifestLines.join('\n'))
    });
    allExportFiles.forEach(function(file) {
      let finalName = file.name;
      if (usedNames.has(finalName)) {
        const dotIdx = finalName.lastIndexOf('.');
        const base = dotIdx !== -1 ? finalName.slice(0, dotIdx) : finalName;
        const ext = dotIdx !== -1 ? finalName.slice(dotIdx) : '';
        let counter = 1;
        while (usedNames.has(base + '_' + counter + ext)) counter++;
        finalName = base + '_' + counter + ext;
      }
      usedNames.add(finalName);
      const nameBytes = encoder.encode(finalName);
      const data = file.data;
      const crc = crc32(data);
      const size = data.length;
      const header = new Uint8Array(30 + nameBytes.length);
      const view = new DataView(header.buffer);
      view.setUint32(0, 0x04034b50, true);
      view.setUint16(4, 20, true);
      view.setUint16(6, 0x0800, true);
      view.setUint32(14, crc, true);
      view.setUint32(18, size, true);
      view.setUint32(22, size, true);
      view.setUint16(26, nameBytes.length, true);
      header.set(nameBytes, 30);
      parts.push(header, data);
      const cd = new Uint8Array(46 + nameBytes.length);
      const cdView = new DataView(cd.buffer);
      cdView.setUint32(0, 0x02014b50, true);
      cdView.setUint16(4, 20, true);
      cdView.setUint16(6, 20, true);
      cdView.setUint16(8, 0x0800, true);
      cdView.setUint32(16, crc, true);
      cdView.setUint32(20, size, true);
      cdView.setUint32(24, size, true);
      cdView.setUint16(28, nameBytes.length, true);
      cdView.setUint32(42, offset, true);
      cd.set(nameBytes, 46);
      centralDir.push(cd);
      offset += header.length + size;
    });
    let cdSize = 0;
    centralDir.forEach(function(cd) { parts.push(cd); cdSize += cd.length; });
    const eocd = new Uint8Array(22);
    const eocdView = new DataView(eocd.buffer);
    eocdView.setUint32(0, 0x06054b50, true);
    eocdView.setUint16(8, allExportFiles.length, true);
    eocdView.setUint16(10, allExportFiles.length, true);
    eocdView.setUint32(12, cdSize, true);
    eocdView.setUint32(16, offset, true);
    parts.push(eocd);
    return new Blob(parts, { type: 'application/zip' });
  }

  function purgeAllMemory(reasonText) {
    isRunning = false;
    sessionEpoch++;
    retryTimers.forEach(clearTimeout);
    retryTimers.clear();
    for (let i = 0; i < cachedFiles.length; i++) cachedFiles[i].data = null;
    cachedFiles.length = 0;
    captured.clear();
    inFlightIds.clear();
    doneIds.clear();
    failedIds.clear();
    retryCounts.clear();
    fetchedIllustIds.clear();
    totalCachedBytes = 0;
    isMemoryPaused = false;
    lockedUserFolder = '';
    const btn = document.getElementById('aio-toggle-btn');
    if (btn) { btn.style.background = SITE.color; btn.innerText = '▶ 开始抓取'; }
    refreshStat();
    const msg = document.getElementById('aio-msg-text');
    if (msg && reasonText) { msg.style.color = '#00ba7c'; msg.innerText = reasonText; }
  }

  window.addEventListener('pagehide', function() { purgeAllMemory(); });
  window.addEventListener('beforeunload', function() { purgeAllMemory(); });

  function makeDraggable(el) {
    let isDragging = false, startX = 0, startY = 0, initialLeft = 0, initialTop = 0;
    function onStart(e) {
      if (e.target.tagName === 'BUTTON' || e.target.tagName === 'INPUT' || e.target.tagName === 'LABEL') return;
      isDragging = true;
      const cx = e.type.includes('touch') ? e.touches[0].clientX : e.clientX;
      const cy = e.type.includes('touch') ? e.touches[0].clientY : e.clientY;
      const rect = el.getBoundingClientRect();
      el.style.bottom = 'auto'; el.style.right = 'auto';
      el.style.left = rect.left + 'px'; el.style.top = rect.top + 'px';
      startX = cx; startY = cy; initialLeft = rect.left; initialTop = rect.top;
    }
    function onMove(e) {
      if (!isDragging) return;
      if (e.cancelable) e.preventDefault();
      const cx = e.type.includes('touch') ? e.touches[0].clientX : e.clientX;
      const cy = e.type.includes('touch') ? e.touches[0].clientY : e.clientY;
      el.style.left = Math.max(0, Math.min(initialLeft + (cx - startX), window.innerWidth - el.offsetWidth)) + 'px';
      el.style.top = Math.max(0, Math.min(initialTop + (cy - startY), window.innerHeight - el.offsetHeight)) + 'px';
    }
    function onEnd() { isDragging = false; }
    el.addEventListener('mousedown', onStart);
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onEnd);
    el.addEventListener('touchstart', onStart, { passive: false });
    document.addEventListener('touchmove', onMove, { passive: false });
    document.addEventListener('touchend', onEnd);
  }

  // 构建自适应平台主题色的可拖拽悬浮控制面板
  function buildPanel() {
    if (!document.body || document.getElementById('aio-saver-panel')) return;
    const box = document.createElement('div');
    box.id = 'aio-saver-panel';
    Object.assign(box.style, {
      position: 'fixed', bottom: '65px', left: '10px', zIndex: '2147483647',
      background: SITE.bg, color: '#fff', padding: '10px', borderRadius: '10px',
      fontSize: '12px', border: '1px solid ' + SITE.border, boxShadow: '0 4px 12px rgba(0,0,0,0.65)',
      width: '295px', cursor: 'move', userSelect: 'none', touchAction: 'none'
    });
    box.innerHTML =
      '<div style="margin-bottom:6px;display:flex;justify-content:space-between;align-items:center;gap:6px;">' +
        '<b id="aio-u-text" style="color:' + SITE.color + ';overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">[' + SITE.name + '] ' + getUserLabel() + '</b>' +
        '<span id="aio-s-text" style="background:rgba(255,255,255,0.1);padding:2px 6px;border-radius:4px;font-size:11px;flex-shrink:0;">发现:0 | 已存:0</span>' +
      '</div>' +
      '<div id="aio-mb-text" style="background:rgba(0,0,0,0.28);color:#00ba7c;font-weight:bold;padding:5px 8px;border-radius:6px;font-size:12px;margin-bottom:7px;text-align:center;border:1px solid ' + SITE.border + ';">一共保存: 0.00 MB</div>' +
      '<div style="margin-bottom:6px;">' +
        '<button id="aio-toggle-btn" style="width:100%;background:' + SITE.color + ';color:#fff;border:none;padding:8px 10px;border-radius:6px;font-weight:bold;font-size:13px;cursor:pointer;">▶ 开始抓取</button>' +
      '</div>' +
      '<div style="display:flex;gap:6px;">' +
        '<button id="aio-zip-btn" style="flex:1;background:#00ba7c;color:#fff;border:none;padding:7px 8px;border-radius:6px;font-weight:bold;cursor:pointer;">打包下载 ZIP</button>' +
        '<button id="aio-clear-btn" style="background:#f4212e;color:#fff;border:none;padding:7px 10px;border-radius:6px;font-weight:bold;cursor:pointer;">清除缓存</button>' +
      '</div>' +
      '<div style="margin-top:6px;display:flex;align-items:center;">' +
        '<label style="display:flex;align-items:center;gap:5px;font-size:11px;color:#cfd9de;cursor:pointer;">' +
          '<input id="aio-limit-cb" type="checkbox" checked style="cursor:pointer;">限制 200MB 上限 (防闪退)' +
        '</label>' +
      '</div>' +
      '<div id="aio-msg-text" style="color:#ffd400;font-size:11px;margin-top:5px;line-height:1.4;word-break:break-all;">未开始：点【▶ 开始抓取】前不会识别或抓取</div>';
    document.body.appendChild(box);
    makeDraggable(box);

    document.getElementById('aio-limit-cb').onchange = function() {
      limit200MB = this.checked;
      if (!limit200MB && isMemoryPaused) {
        isMemoryPaused = false; refreshStat(); if (isRunning) startConcurrentCache();
      } else if (limit200MB && totalCachedBytes >= MAX_CACHE_BYTES) {
        isMemoryPaused = true; refreshStat();
      }
    };

    document.getElementById('aio-toggle-btn').onclick = function() {
      if (isRunning) {
        isRunning = false;
        sessionEpoch++;
        retryTimers.forEach(clearTimeout);
        retryTimers.clear();
        inFlightIds.clear();
        this.style.background = SITE.color;
        this.innerText = '▶ 开始抓取';
        const msg = document.getElementById('aio-msg-text');
        if (msg) { msg.style.color = '#ffd400'; msg.innerText = '已停止（已存 ' + formatMB(totalCachedBytes) + ' 已保留，可继续或打包）'; }
      } else {
        isRunning = true;
        sessionEpoch++;
        isMemoryPaused = !!(limit200MB && totalCachedBytes >= MAX_CACHE_BYTES);
        this.style.background = '#ff7a00';
        this.innerText = '⏸ 停止抓取';
        refreshStat();
        if (!isMemoryPaused) {
          scanAllMediaOnPage();
          runSiteSpecificCrawler();
          startConcurrentCache();
        }
      }
    };

    document.getElementById('aio-zip-btn').onclick = function() {
      if (cachedFiles.length === 0) return alert('当前还没有待打包的文件，请先点【▶ 开始抓取】！');
      if (doneIds.size < captured.size) {
        alert('⚠️ 提示：共发现 ' + captured.size + ' 个，尚有 ' + (captured.size - doneIds.size) + ' 个未存完，将先为你打包当前内存里的 ' + cachedFiles.length + ' 个（共 ' + formatMB(totalCachedBytes) + '）！');
      }
      const msg = document.getElementById('aio-msg-text');
      if (msg) { msg.style.color = '#00ba7c'; msg.innerText = '正在合成 ZIP 与网址清单 (' + cachedFiles.length + ' 个)...'; }
      setTimeout(function() {
        const count = cachedFiles.length, sizeStr = formatMB(totalCachedBytes), userName = getUserLabel();
        const zipBlob = buildZipBlob(cachedFiles, userName);
        const zipUrl = URL.createObjectURL(zipBlob);
        const a = document.createElement('a');
        a.href = zipUrl; a.download = SITE.id + '_' + userName + '_' + count + 'files.zip'; a.style.display = 'none';
        document.body.appendChild(a); a.click(); a.remove();
        purgeAllMemory('已导出 ' + count + ' 个（' + sizeStr + '）+ 链接清单并清空缓存！');
        setTimeout(function() { URL.revokeObjectURL(zipUrl); }, 8000);
      }, 80);
    };

    document.getElementById('aio-clear-btn').onclick = function() {
      purgeAllMemory('已清除缓存并停止（点【▶ 开始抓取】将当作全新页面重抓）');
    };
  }

  function refreshStat() {
    const s = document.getElementById('aio-s-text');
    if (s) s.innerText = '发现:' + captured.size + ' | 已存:' + doneIds.size;
    const mb = document.getElementById('aio-mb-text');
    if (mb) mb.innerText = '一共保存: ' + formatMB(totalCachedBytes);
    const u = document.getElementById('aio-u-text');
    if (u) u.innerText = '[' + SITE.name + '] ' + getUserLabel();
    const msg = document.getElementById('aio-msg-text');
    if (!msg || !isRunning) return;
    if (limit200MB && isMemoryPaused) {
      msg.style.color = '#f4212e'; msg.innerText = '已达 200MB 上限！点【打包下载 ZIP】导出后清空'; return;
    }
    if (captured.size > 0) {
      if (doneIds.size < captured.size) {
        msg.style.color = '#ffd400'; msg.innerText = '原画与视频抓取中 (' + doneIds.size + '/' + captured.size + ')，下滑或翻页继续...';
      } else {
        msg.style.color = '#00ba7c'; msg.innerText = '运行中：当前 ' + doneIds.size + ' 个原画/视频已全部缓存！';
      }
    } else {
      msg.style.color = SITE.color; msg.innerText = '运行中：正在识别当前屏幕并等待下滑...';
    }
  }

  buildPanel();
  setInterval(function() {
    const curPath = location.pathname + location.search;
    const curOwnerKey = getOwnerKey();
    if (curPath !== lastPath) {
      lastPath = curPath;
      if (curOwnerKey === lastOwnerKey) {
        if (isRunning && !(limit200MB && isMemoryPaused)) {
          scanAllMediaOnPage();
          runSiteSpecificCrawler();
          startConcurrentCache();
        }
      } else {
        lastOwnerKey = curOwnerKey;
        purgeAllMemory('已切换博主/页面，缓存已清空并停止（点【▶ 开始抓取】抓新页）');
      }
    }
    buildPanel();
    if (isRunning && !(limit200MB && isMemoryPaused)) scanAllMediaOnPage();
  }, 1500);
})();
