// ==UserScript==
// @name         Web Media Zipper (原图与视频保存脚本 - Via版，不支持m3u8)
// @namespace    web_media_zipsaver_via
// @version      1.1.0
// @description  适配版，支持 X、Bluesky、Pixiv、DeviantArt、Tumblr 的原图与视频，本地打包 ZIP。不支持 m3u8，也不支持 Danbooru。iPhone 打包后再点一次，用系统分享保存（未测试，有bug请发issue）。
// @author       Hinaaa4gh
// @run-at       document-end
// @match        https://*/*
// @include      https://*/*
// @grant        GM_xmlhttpRequest
// @connect      *
// @license      GPL-2.0-only
// @updateURL    https://raw.githubusercontent.com/Hinaaa4gh/web-media-zipsaver/main/wms_via.user.js
// @downloadURL  https://raw.githubusercontent.com/Hinaaa4gh/web-media-zipsaver/main/wms_via.user.js
// ==/UserScript==


(function() {
  if (window.top !== window.self) return;

  const pageWin = (typeof unsafeWindow !== 'undefined' && unsafeWindow) ? unsafeWindow : window;
  const host = location.hostname.toLowerCase();

  const DOMAINS = {
    x1: 'x' + '.com',
    x2: 'twitter' + '.com',
    twImg: 'pbs.twimg' + '.com',
    twVid: 'video.twimg' + '.com',
    bsky: 'bsky' + '.app',
    bskyCdn: 'cdn.bsky' + '.app',
    da: 'deviantart' + '.com',
    daCdn: 'wixmp' + '.com',
    px: 'pixiv' + '.net',
    pxImg: 'i.pximg' + '.net',
    pxSketch: 'img-sketch.pixiv' + '.net',
    tm: 'tumblr' + '.com',
    tmWww: 'www.tumblr' + '.com',
    tmCdn: 'media.tumblr' + '.com',
  };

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

  const HLS_OK = false;

  if (window.__aio_media_saver_v1) return;
  window.__aio_media_saver_v1 = true;

  const oldPanel = document.getElementById('aio-saver-panel');
  if (oldPanel) oldPanel.remove();

  const MAX_CACHE_BYTES = 200 * 1024 * 1024;
  const MAX_ATTEMPTS = 10;
  const captured = new Map();
  const cachedFiles = [];
  const inFlightIds = new Set();
  const doneIds = new Set();
  const failedIds = new Set();
  const declinedFailIds = new Set();
  const retryCounts = new Map();
  const retryTimers = new Set();
  const fetchedIllustIds = new Set();

  let isRunning = false;
  let activeWorkers = 0;
  let isMemoryPaused = false;
  let allowOver200 = false;
  let askingMemory = false;
  let askingRetry = false;
  let zipping = false;
  let zipMsgLock = false;
  let pendingZip = null;
  let zipObjectUrl = '';
  let totalCachedBytes = 0;
  let sessionEpoch = 0;
  let lastPath = location.pathname + location.search;
  let lastOwnerKey = '';
  let lockedUserFolder = '';
  let statusNote = '';
  let backgroundJobs = 0;
  let idleTimer = null;
  let crawlBusy = false;
  let crawlQueued = false;
  let pxModeTouched = false;
  let savedPxMode = 'page';
  let pageFetch = (window.fetch ? window.fetch.bind(window) : function() { return Promise.reject(new Error('no fetch')); });
  let dragEl = null;
  let dragging = false;
  let dragSX = 0, dragSY = 0, dragL = 0, dragT = 0;
  let docDragBound = false;
  let hlsBusy = false;

  function sleep(ms) {
    return new Promise(function(resolve) { setTimeout(resolve, ms); });
  }

  function getRandomDelay(minMs, maxMs) {
    return Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs;
  }

  function formatMB(bytes) {
    return (bytes / 1024 / 1024).toFixed(2) + ' MB';
  }

  function safeName(s) {
    const cleaned = String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').trim();
    return cleaned || 'file';
  }

  function safeExt(ext) {
    let e = String(ext || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (e === 'jpeg' || e === 'pnj') e = 'jpg';
    if (!e || e.length > 5) return 'jpg';
    return e;
  }

  function headerValue(raw, name) {
    if (!raw) return '';
    const lines = String(raw).split(/\r?\n/);
    const lower = name.toLowerCase();
    for (let i = 0; i < lines.length; i++) {
      const idx = lines[i].indexOf(':');
      if (idx === -1) continue;
      if (lines[i].slice(0, idx).trim().toLowerCase() === lower) return lines[i].slice(idx + 1).trim();
    }
    return '';
  }

  function sniffExt(bytes, contentType) {
    const ct = (contentType || '').toLowerCase();
    if (ct.indexOf('text/html') !== -1 || ct.indexOf('application/json') !== -1 || ct.indexOf('text/plain') !== -1) return '';
    if (!bytes || bytes.length < 12) return '';
    const b = bytes;
    if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'jpg';
    if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) return 'png';
    if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'gif';
    if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'webp';
    if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return 'mp4';
    if (b[0] === 0x1A && b[1] === 0x45 && b[2] === 0xDF && b[3] === 0xA3) return 'webm';
    if (b[0] === 0x50 && b[1] === 0x4B && (b[2] === 0x03 || b[2] === 0x05 || b[2] === 0x07)) return 'zip';
    if (ct.indexOf('image/') === 0 || ct.indexOf('video/') === 0) return 'bin';
    return '';
  }

  function refererFor(url) {
    try {
      const h = new URL(url).hostname.toLowerCase();
      if (h.indexOf('sketch') !== -1 && h.indexOf('pixiv') !== -1) return 'https://sketch.pixiv.net/';
      if (h.indexOf('pximg.net') !== -1 || h.indexOf('pixiv.net') !== -1) return 'https://www.pixiv.net/';
      if (h.indexOf('twimg.com') !== -1) return 'https://' + DOMAINS.x1 + '/';
      if (h.indexOf('bsky.app') !== -1) return 'https://' + DOMAINS.bsky + '/';
      if (h.indexOf('wixmp.com') !== -1 || h.indexOf('deviantart') !== -1) return 'https://www.' + DOMAINS.da + '/';
      if (h.indexOf('tumblr.com') !== -1) return 'https://' + DOMAINS.tmWww + '/';
    } catch (e) {}
    return SITE.referer;
  }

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
        const m = p.match(/\/@([^/]+)/);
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

  lastOwnerKey = getOwnerKey();

  function pixivArtistName() {
    const raw = ((document.title || '').split(/[-|｜]/)[0] || '').trim().replace(/[\\/:*?"<>|]/g, '_');
    if (!raw) return '';
    const low = raw.toLowerCase();
    if (low === 'pixiv' || low === 'pixivision' || low === 'ピクシブ' || low.indexOf('loading') !== -1) return '';
    return raw;
  }

  function getUserLabel() {
    if (lockedUserFolder) return lockedUserFolder;
    const p = location.pathname;
    const parts = p.split('/').filter(Boolean);
    if (SITE.id === 'twitter') {
      const reserved = ['home', 'explore', 'notifications', 'messages', 'i', 'settings', 'search', 'compose'];
      return (parts[0] && reserved.indexOf(parts[0].toLowerCase()) === -1) ? safeName(parts[0]) : 'Twitter_Feed';
    }
    if (SITE.id === 'bluesky') {
      return (parts[0] === 'profile' && parts[1]) ? safeName(parts[1].replace(/:/g, '_')) : 'Bluesky_Feed';
    }
    if (SITE.id === 'deviantart') {
      const reserved = ['watch', 'notifications', 'messages', 'settings', 'search', 'tag', 'daily-deviations', 'shop', 'core-membership', 'join', 'users', 'topic'];
      return (parts[0] && reserved.indexOf(parts[0].toLowerCase()) === -1) ? safeName(parts[0]) : 'DeviantArt_Feed';
    }
    if (SITE.id === 'pixiv') {
      if (host.startsWith('sketch.')) {
        const m = p.match(/\/@([^/]+)/);
        return m ? safeName('Sketch_' + decodeURIComponent(m[1])) : 'Pixiv_Sketch';
      }
      const uMatch = p.match(/\/users\/(\d+)/) || location.search.match(/[?&]id=(\d+)/);
      if (uMatch) {
        const titleName = pixivArtistName();
        if (titleName) {
          lockedUserFolder = safeName(titleName + '_' + uMatch[1]);
          return lockedUserFolder;
        }
        return safeName('user_' + uMatch[1]);
      }
      const aMatch = p.match(/\/artworks\/(\d+)/) || location.search.match(/[?&]illust_id=(\d+)/);
      if (aMatch) return safeName('artwork_' + aMatch[1]);
      return 'Pixiv';
    }
    if (SITE.id === 'tumblr') {
      const key = getOwnerKey();
      return key.startsWith('tm_') && key !== 'tm_feed' ? safeName(key.slice(3)) : 'Tumblr_Feed';
    }
    return 'Media_Feed';
  }

  function sameSite(url) {
    try {
      const h = new URL(url, location.href).hostname.toLowerCase();
      const here = location.hostname.toLowerCase();
      return h === here || here.endsWith('.' + h) || h.endsWith('.' + here);
    } catch (e) {
      return false;
    }
  }

  function binaryStringToBytes(str) {
    const out = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) out[i] = str.charCodeAt(i) & 0xFF;
    return out;
  }

  function coerceBytes(response) {
    if (!response) return Promise.resolve(new Uint8Array(0));
    if (response instanceof ArrayBuffer) return Promise.resolve(new Uint8Array(response));
    if (ArrayBuffer.isView(response)) return Promise.resolve(new Uint8Array(response.buffer, response.byteOffset, response.byteLength));
    if (typeof Blob !== 'undefined' && response instanceof Blob) {
      if (typeof response.arrayBuffer === 'function') {
        return response.arrayBuffer().then(function(buf) { return new Uint8Array(buf); });
      }
      return new Promise(function(resolve, reject) {
        const reader = new FileReader();
        reader.onload = function() { resolve(new Uint8Array(reader.result)); };
        reader.onerror = function() { reject(new Error('读不到文件内容')); };
        reader.readAsArrayBuffer(response);
      });
    }
    if (typeof response === 'string') return Promise.resolve(binaryStringToBytes(response));
    return Promise.resolve(new Uint8Array(0));
  }

  function fetchInit(url, extraHeaders) {
    const headers = {};
    if (extraHeaders) {
      Object.keys(extraHeaders).forEach(function(key) {
        if (String(key).toLowerCase() === 'referer') return;
        headers[key] = extraHeaders[key];
      });
    }
    return {
      method: 'GET',
      credentials: sameSite(url) ? 'include' : 'omit',
      referrer: refererFor(url),
      headers: headers,
      cache: 'no-store'
    };
  }

  function fetchBytes(url, rangeHeader) {
    const extra = {};
    if (rangeHeader) extra.Range = rangeHeader;
    return fetch(url, fetchInit(url, extra)).then(function(res) {
      const status = res.status || 0;
      if (!(status >= 200 && status < 300)) {
        const err = new Error('HTTP ' + status);
        err.status = status;
        err.http = true;
        throw err;
      }
      const type = (res.headers && res.headers.get && res.headers.get('content-type')) || '';
      return res.arrayBuffer().then(function(buf) {
        return { bytes: new Uint8Array(buf), status: status, type: type };
      });
    });
  }

  function xhrBytes(url, rangeHeader) {
    return new Promise(function(resolve, reject) {
      const headers = { 'Referer': refererFor(url) };
      if (rangeHeader) headers.Range = rangeHeader;
      try {
        GM_xmlhttpRequest({
          method: 'GET',
          url: url,
          headers: headers,
          responseType: 'arraybuffer',
          onload: function(res) {
            coerceBytes(res.response != null ? res.response : res.responseText).then(function(bytes) {
              const status = res.status || 0;
              const ok = (status >= 200 && status < 300) || (status === 0 && bytes.length > 16);
              if (!ok) {
                const err = new Error('HTTP ' + status);
                err.status = status;
                err.http = true;
                reject(err);
                return;
              }
              resolve({
                bytes: bytes,
                status: status || 200,
                type: headerValue(res.responseHeaders, 'content-type')
              });
            }, reject);
          },
          onerror: function() { reject(new Error('网络请求失败')); },
          onabort: function() { reject(new Error('请求已中断')); }
        });
      } catch (e) {
        reject(e);
      }
    });
  }

  function requestBytes(url, rangeHeader) {
    const primary = (typeof GM_xmlhttpRequest === 'function')
      ? xhrBytes(url, rangeHeader)
      : Promise.reject(new Error('no gm'));
    return primary.catch(function(err) {
      if (err && err.http) throw err;
      if (typeof fetch !== 'function') throw err;
      return fetchBytes(url, rangeHeader);
    });
  }

  function gmDownloadBytes(url) {
    return requestBytes(url).then(function(pack) {
      const sniffed = sniffExt(pack.bytes, pack.type);
      if (!sniffed) {
        const err = new Error('HTTP ' + (pack.status || 0));
        err.status = pack.status || 0;
        err.http = true;
        throw err;
      }
      return { bytes: pack.bytes, ext: sniffed === 'bin' ? '' : sniffed };
    });
  }

  function gmGetText(url, headers) {
    const hdrs = headers || { 'Referer': refererFor(url) };
    function viaFetch() {
      return fetch(url, fetchInit(url, hdrs)).then(function(res) {
        const status = res.status || 0;
        if (!(status >= 200 && status < 300)) {
          const err = new Error('HTTP ' + status);
          err.status = status;
          err.http = true;
          throw err;
        }
        return res.text();
      });
    }
    if (typeof GM_xmlhttpRequest !== 'function') {
      if (typeof fetch !== 'function') return Promise.reject(new Error('没有可用的下载接口'));
      return viaFetch();
    }
    return new Promise(function(resolve, reject) {
      try {
        GM_xmlhttpRequest({
          method: 'GET',
          url: url,
          headers: hdrs,
          responseType: 'text',
          onload: function(res) {
            const status = res.status || 0;
            const text = (res.responseText != null && res.responseText !== '')
              ? res.responseText
              : (typeof res.response === 'string' ? res.response : '');
            const ok = (status >= 200 && status < 300) || (status === 0 && text);
            if (!ok) {
              const err = new Error('HTTP ' + status);
              err.status = status;
              err.http = true;
              reject(err);
              return;
            }
            resolve(text || '');
          },
          onerror: function() { reject(new Error('网络请求失败')); },
          onabort: function() { reject(new Error('请求已中断')); }
        });
      } catch (e) {
        reject(e);
      }
    }).catch(function(err) {
      if (err && err.http) throw err;
      if (typeof fetch !== 'function') throw err;
      return viaFetch();
    });
  }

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

  function twitterVideoRank(url) {
    let best = 0;
    const re = /(\d{2,5})x(\d{2,5})/g;
    let m;
    while ((m = re.exec(url))) {
      const w = parseInt(m[1], 10);
      const h = parseInt(m[2], 10);
      const score = Math.min(w, h) * 1000000 + w * h;
      if (score > best) best = score;
    }
    return best || 1;
  }



  function resolutionRank(url) {
    let best = 0;
    const re = /(\d{2,5})x(\d{2,5})/g;
    let m;
    while ((m = re.exec(url))) {
      const w = parseInt(m[1], 10);
      const h = parseInt(m[2], 10);
      if (w < 32 || h < 32 || w > 8000 || h > 8000) continue;
      const score = Math.min(w, h) * 1000000 + w * h;
      if (score > best) best = score;
    }
    return best;
  }

  function parseTwitterMedia(rawUrl) {
    if (!rawUrl) return null;
    const clean = rawUrl.replace(/&amp;/g, '&').trim();
    if (/\.m4s(\?|$)/i.test(clean)) return null;
    if (clean.indexOf(DOMAINS.twVid) !== -1 && /\.m3u8(\?|$)/i.test(clean)) {
      if (!HLS_OK) {
        statusNote = 'Via 版不支持 m3u8，播放列表已跳过。';
        return null;
      }
      if (/\/(aud|aac|mp4a)(\/|\.)/i.test(clean)) return null;
      const keyMatch = clean.match(/\/(?:ext_tw_video|amplify_video|tweet_video)\/(\d+)/);
      if (!keyMatch) return null;
      return { id: 'tw_vid_' + keyMatch[1], url: clean, fallbackUrl: clean, ext: 'mp4', mediaType: 'video', rank: resolutionRank(clean), hls: true };
    }
    if (clean.indexOf(DOMAINS.twVid) !== -1 && /\.mp4(\?|$)/i.test(clean)) {
      const keyMatch = clean.match(/\/(?:ext_tw_video|amplify_video|tweet_video)\/(\d+)/);
      const base = clean.split('?')[0];
      const fileId = base.split('/').pop().split('.')[0] || ('vid_' + Math.random().toString(36).slice(2, 8));
      const key = keyMatch ? keyMatch[1] : fileId;
      return { id: 'tw_vid_' + key, url: clean, fallbackUrl: clean, ext: 'mp4', mediaType: 'video', rank: twitterVideoRank(clean) };
    }
    if (clean.indexOf(DOMAINS.twImg) !== -1 && clean.indexOf('/media/') !== -1) {
      const base = clean.split('?')[0];
      const id = base.split('/').pop().split('.')[0];
      const fmtMatch = clean.match(/[?&]format=([a-zA-Z0-9]+)/);
      const extMatch = base.match(/\.([a-zA-Z0-9]+)$/);
      const ext = safeExt(fmtMatch ? fmtMatch[1] : (extMatch ? extMatch[1] : 'jpg'));
      const pureBase = base.replace(/\.[a-zA-Z0-9]+$/, '');
      return { id: 'tw_' + id, url: pureBase + '?format=' + ext + '&name=orig', fallbackUrl: clean, ext: ext, mediaType: 'photo', rank: 0 };
    }
    if (clean.indexOf(DOMAINS.twImg) !== -1 && clean.indexOf('/tweet_video/') !== -1 && /\.mp4(\?|$)/i.test(clean)) {
      const base = clean.split('?')[0];
      const id = base.split('/').pop().split('.')[0] || ('gif_' + Math.random().toString(36).slice(2, 8));
      return { id: 'tw_gif_' + id, url: clean, fallbackUrl: clean, ext: 'mp4', mediaType: 'video', rank: 1 };
    }
    return null;
  }

  function parseBlueskyMedia(rawUrl) {
    if (!rawUrl) return null;
    const clean = rawUrl.replace(/&amp;/g, '&').trim();
    if (clean.indexOf('video.bsky.app') !== -1 || clean.indexOf('video.cdn.bsky.app') !== -1) {
      if (/\.m4s(\?|$)/i.test(clean)) return null;
      const base = clean.split('?')[0];
      const idMatch = base.match(/\/(?:watch|hls)\/[^/]+\/([^/]+)/);
      const vid = idMatch ? idMatch[1] : (base.split('/').pop().split('.')[0] || ('vid_' + Math.random().toString(36).slice(2, 8)));
      if (/\.m3u8$/i.test(base)) {
        if (!HLS_OK) {
          statusNote = 'Via 版不支持 m3u8，播放列表已跳过。';
          return null;
        }
        if (/\/(audio|aud|aac|mp4a)(\/|\.)/i.test(base)) return null;
        return { id: 'bsky_vid_' + vid, url: clean, fallbackUrl: clean, ext: 'mp4', mediaType: 'video', rank: resolutionRank(base), hls: true };
      }
      if (/\.mp4(\?|$)/i.test(base)) {
        return { id: 'bsky_vid_' + vid, url: clean, fallbackUrl: clean, ext: 'mp4', mediaType: 'video', rank: twitterVideoRank(base) };
      }
    }
    if (clean.indexOf('/img/') === -1) return null;
    if (clean.indexOf('/avatar/') !== -1 || clean.indexOf('/banner/') !== -1) return null;
    const origUrl = clean.replace('/img/feed_thumbnail/', '/img/feed_fullsize/');
    const isVideoThumb = origUrl.indexOf('video_thumbnail') !== -1;
    const idMatch = origUrl.match(/\/plain\/[^/]+\/([^/@?]+)/);
    const extMatch = origUrl.match(/@([a-zA-Z0-9]+)/);
    const rawId = idMatch ? idMatch[1] : origUrl.split('/').pop().split('@')[0].split('?')[0];
    const ext = safeExt(extMatch ? extMatch[1] : 'jpg');
    return {
      id: 'bsky_' + rawId + (isVideoThumb ? '_cover' : ''),
      url: origUrl,
      fallbackUrl: clean,
      ext: ext,
      mediaType: isVideoThumb ? 'video_cover' : 'photo',
      rank: 0
    };
  }

  function parseDeviantArtMedia(rawUrl, bestSrcsetUrl) {
    const target = (bestSrcsetUrl || rawUrl || '').replace(/&amp;/g, '&').trim();
    if (!target || target.indexOf(DOMAINS.daCdn) === -1) return null;
    if (target.indexOf('/avatars/') !== -1 || target.indexOf('/icons/') !== -1 || target.indexOf('st.deviantart.net') !== -1) return null;
    const qIdx = target.indexOf('?');
    const basePart = qIdx !== -1 ? target.slice(0, qIdx) : target;
    const queryPart = qIdx !== -1 ? target.slice(qIdx) : '';
    const fillMatch = basePart.match(/^(https?:\/\/[^/]+\/f\/[^/]+\/([^/]+?\.(jpg|jpeg|png|gif|webp)))\/v1\/.+$/i);
    if (fillMatch) {
      const origBase = fillMatch[1];
      const ext = safeExt(fillMatch[3]);
      const id = fillMatch[2].replace(/\.[^.]+$/, '');
      return { id: 'da_' + id, url: origBase + queryPart, altUrl: origBase, fallbackUrl: target, ext: ext, mediaType: ext === 'gif' ? 'gif' : 'photo', rank: 0 };
    }
    const directMatch = basePart.match(/\/([^/]+?\.(jpg|jpeg|png|gif|webp))$/i);
    if (directMatch) {
      const ext = safeExt(directMatch[2]);
      const id = directMatch[1].replace(/\.[^.]+$/, '');
      return { id: 'da_' + id, url: target, fallbackUrl: target, ext: ext, mediaType: ext === 'gif' ? 'gif' : 'photo', rank: 0 };
    }
    return null;
  }

  function parsePixivMedia(rawUrl) {
    if (!rawUrl) return null;
    const clean = rawUrl.replace(/&amp;/g, '&').trim();
    if (clean.indexOf(DOMAINS.pxSketch) !== -1) {
      if (clean.indexOf('/avatars/') !== -1 || clean.indexOf('/static/') !== -1) return null;
      const origSketch = clean.replace(/\/c\/\d+x\d+[^/]*\//, '/');
      const base = origSketch.split('?')[0];
      const extMatch = base.match(/\.(jpg|jpeg|png|gif|webp)$/i);
      const ext = safeExt(extMatch ? extMatch[1] : 'jpg');
      const id = base.split('/').pop().split('.')[0] || ('sk_' + Math.random().toString(36).slice(2, 8));
      return { id: 'px_sk_' + id, url: origSketch, fallbackUrl: clean, ext: ext, mediaType: 'sketch', rank: 0 };
    }
    if (clean.indexOf(DOMAINS.pxImg) === -1) return null;
    if (clean.indexOf('/user-profile/') !== -1 || clean.indexOf('/background/') !== -1 || clean.indexOf('/novel-cover/') !== -1 || clean.indexOf('common/images/') !== -1 || clean.indexOf('/decorator/') !== -1) return null;
    if (clean.indexOf('/img-original/') !== -1) {
      const base = clean.split('?')[0];
      const m = base.match(/\/(\d+_p\d+)\.(jpg|jpeg|png|gif|webp)$/i);
      const id = m ? m[1] : base.split('/').pop().split('.')[0];
      const ext = safeExt(m ? m[2] : 'jpg');
      return { id: 'px_' + id, url: clean, fallbackUrl: clean, ext: ext, mediaType: 'original', rank: 0 };
    }
    const masterMatch = clean.match(/\/img\/(\d{4}\/\d{2}\/\d{2}\/\d{2}\/\d{2}\/\d{2})\/(\d+_p\d+)(?:_[a-zA-Z0-9]+)?\.(jpg|jpeg|png|webp)/i);
    if (masterMatch) {
      const origBase = 'https://' + DOMAINS.pxImg + '/img-original/img/' + masterMatch[1] + '/' + masterMatch[2];
      return { id: 'px_' + masterMatch[2], url: origBase + '.jpg', altUrl: origBase + '.png', fallbackUrl: clean, ext: 'jpg', mediaType: 'original', rank: 0 };
    }
    return null;
  }

  function parseTumblrMedia(rawUrl, bestSrcsetUrl) {
    if (!rawUrl && !bestSrcsetUrl) return null;
    const clean = (bestSrcsetUrl || rawUrl).replace(/&amp;/g, '&').trim();
    if (clean.indexOf(DOMAINS.tmCdn) !== -1 && /\.mp4(\?|$)/i.test(clean)) {
      const base = clean.split('?')[0];
      const id = base.split('/').pop().split('.')[0] || ('vid_' + Math.random().toString(36).slice(2, 8));
      return { id: 'tm_vid_' + id, url: clean, fallbackUrl: clean, ext: 'mp4', mediaType: 'video', rank: 0 };
    }
    if (clean.indexOf(DOMAINS.tmCdn) === -1) return null;
    if (clean.indexOf('/avatar_') !== -1 || clean.indexOf('/avatar/') !== -1 || clean.indexOf('default_avatar') !== -1 || clean.indexOf('/s64x64u_c1/') !== -1 || clean.indexOf('/s96x96u_c1/') !== -1 || clean.indexOf('/s128x128u_c1/') !== -1) return null;
    const base = clean.split('?')[0];
    const extMatch = base.match(/\.([a-zA-Z0-9]+)$/);
    const ext = safeExt(extMatch ? extMatch[1] : 'jpg');
    if (['jpg', 'png', 'gif', 'webp'].indexOf(ext) === -1) return null;
    const parts = base.split('/');
    const fileNamePart = parts.pop().split('.')[0];
    const hashParent = parts.length > 2 ? parts[parts.length - 2] : '';
    const mediaId = 'tm_' + (hashParent && hashParent.length > 10 ? (hashParent.slice(0, 12) + '_') : '') + fileNamePart;
    if (/\/s\d+x\d+\//.test(clean)) {
      return { id: mediaId, url: clean.replace(/\/s\d+x\d+\//, '/s2048x3072/'), altUrl: clean.replace(/\/s\d+x\d+\//, '/s1280x1920/'), fallbackUrl: clean, ext: ext, mediaType: ext === 'gif' ? 'gif' : 'photo', rank: 0 };
    }
    if (/_(250|400|500|540|640)\.(jpg|jpeg|png|gif)$/i.test(clean)) {
      return { id: mediaId.replace(/_(250|400|500|540|640)$/, ''), url: clean.replace(/_(250|400|500|540|640)\.(jpg|jpeg|png|gif)$/i, '_1280.$2'), fallbackUrl: clean, ext: ext, mediaType: ext === 'gif' ? 'gif' : 'photo', rank: 0 };
    }
    return { id: mediaId, url: clean, fallbackUrl: clean, ext: ext, mediaType: ext === 'gif' ? 'gif' : 'photo', rank: 0 };
  }

  function parseByCurrentSite(rawUrl, bestSrcsetUrl) {
    if (SITE.id === 'twitter') return parseTwitterMedia(bestSrcsetUrl || rawUrl);
    if (SITE.id === 'bluesky') return parseBlueskyMedia(bestSrcsetUrl || rawUrl);
    if (SITE.id === 'deviantart') return parseDeviantArtMedia(rawUrl, bestSrcsetUrl);
    if (SITE.id === 'pixiv') return parsePixivMedia(bestSrcsetUrl || rawUrl);
    if (SITE.id === 'tumblr') return parseTumblrMedia(rawUrl, bestSrcsetUrl);
    return null;
  }

  function addFoundItems(list) {
    if (!isRunning || !list || list.length === 0) return;
    let added = 0;
    const user = getUserLabel();
    list.forEach(function(item) {
      if (!item || !item.id) return;
      const prev = captured.get(item.id);
      if (!prev) {
        item.user = user;
        item.nextRetry = 0;
        item.rank = item.rank || 0;
        captured.set(item.id, item);
        added++;
        return;
      }
      const pr = prev.rank || 0;
      const ir = item.rank || 0;
      const blocked = !prev.hls && item.hls && pr <= 1;
      const better = !blocked && !doneIds.has(item.id) && !inFlightIds.has(item.id) && (ir > pr || (ir === pr && prev.hls && !item.hls));
      if (better) {
        prev.url = item.url;
        if (item.fallbackUrl) prev.fallbackUrl = item.fallbackUrl;
        prev.rank = ir;
        prev.hls = !!item.hls;
        if (item.ext) prev.ext = item.ext;
      }
    });
    if (added > 0) {
      refreshStat();
      startConcurrentCache();
    }
  }

  function scanAllMediaOnPage() {
    if (!isRunning || !document) return;
    const list = [];
    document.querySelectorAll('img').forEach(function(img) {
      const bestSrc = getLargestFromSrcset(img.srcset || img.getAttribute('srcset') || '');
      const rawSrc = img.currentSrc || img.src || '';
      if (rawSrc || bestSrc) {
        const item = parseByCurrentSite(rawSrc, bestSrc);
        if (item) list.push(item);
      }
    });
    document.querySelectorAll('video, source').forEach(function(el) {
      const src = el.currentSrc || el.src || el.getAttribute('src') || '';
      if (src) {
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
    try {
      if (typeof performance !== 'undefined' && performance.getEntriesByType) {
        performance.getEntriesByType('resource').forEach(function(entry) {
          if (!entry || !entry.name) return;
          const item = parseByCurrentSite(entry.name, '');
          if (item) list.push(item);
        });
      }
    } catch (e) {}
    addFoundItems(list);
  }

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

  function installNetHooks() {
    try {
      const origFetch = pageWin.fetch;
      if (typeof origFetch === 'function') {
        const bound = origFetch.bind(pageWin);
        pageFetch = bound;
        if (!pageWin.__aio_fetch_hooked) {
          pageWin.__aio_fetch_hooked = true;
          pageWin.fetch = async function() {
            const res = await bound.apply(pageWin, arguments);
            if (isRunning && res) {
              try {
                const ct = (res.headers && res.headers.get && (res.headers.get('content-type') || '') || '').toLowerCase();
                if (ct.indexOf('image/') !== 0 && ct.indexOf('video/') !== 0 && ct.indexOf('audio/') !== 0) {
                  const len = parseInt((res.headers && res.headers.get && res.headers.get('content-length')) || '0', 10);
                  if (!(len > 2500000)) {
                    res.clone().text().then(function(txt) {
                      if (txt && txt.length && txt.length < 2500000) extractFromApiText(txt);
                    }).catch(function() {});
                  }
                }
              } catch (e) {}
            }
            return res;
          };
        }
      }
    } catch (e) {}
    try {
      const XHR = pageWin.XMLHttpRequest;
      if (XHR && XHR.prototype && !XHR.prototype.__aio_send_hooked) {
        const origOpen = XHR.prototype.open;
        const origSend = XHR.prototype.send;
        XHR.prototype.__aio_send_hooked = true;
        XHR.prototype.open = function(m, u) {
          this._aioUrl = u;
          return origOpen.apply(this, arguments);
        };
        XHR.prototype.send = function() {
          this.addEventListener('load', function() {
            if (!isRunning) return;
            let ct = '';
            try { ct = (this.getResponseHeader('content-type') || '').toLowerCase(); } catch (e) {}
            if (ct.indexOf('image/') === 0 || ct.indexOf('video/') === 0) return;
            if (typeof this.responseText === 'string' && this.responseText && this.responseText.length < 2500000) extractFromApiText(this.responseText);
          });
          return origSend.apply(this, arguments);
        };
      }
    } catch (e) {}
  }

  installNetHooks();

  function beginJob() { backgroundJobs++; }
  function endJob() {
    backgroundJobs = Math.max(0, backgroundJobs - 1);
    scheduleIdleCheck();
  }

  function pixivMode() {
    const el = document.getElementById('aio-px-mode');
    if (el && el.value) return el.value;
    return savedPxMode || 'page';
  }

  function defaultPxMode() {
    if (sketchPostId() || artworkIdFromLocation()) return 'work';
    return 'page';
  }

  function artworkIdFromLocation() {
    const m = location.pathname.match(/\/artworks\/(\d+)/) || location.search.match(/[?&]illust_id=(\d+)/);
    return m ? m[1] : '';
  }

  function userIdFromLocation() {
    const m = location.pathname.match(/\/users\/(\d+)/) || location.search.match(/[?&]id=(\d+)/);
    return m ? m[1] : '';
  }

  function sketchUsername() {
    const m = location.pathname.match(/\/@([^/]+)/);
    return m ? decodeURIComponent(m[1]) : '';
  }

  function sketchPostId() {
    const m = location.pathname.match(/\/@[^/]+\/(\d{4,})/) || location.pathname.match(/\/(?:posts|items)\/(\d{4,})/);
    return m ? m[1] : '';
  }

  function collectArtworkIdsFromDom() {
    const ids = [];
    const seen = new Set();
    document.querySelectorAll('a[href*="/artworks/"]').forEach(function(a) {
      const m = (a.getAttribute('href') || '').match(/\/artworks\/(\d+)/);
      if (m && !seen.has(m[1])) {
        seen.add(m[1]);
        ids.push(m[1]);
      }
    });
    return ids;
  }

  function collectSketchPostIds() {
    const set = new Set();
    document.querySelectorAll('a[href]').forEach(function(a) {
      const href = a.getAttribute('href') || '';
      const m = href.match(/\/@[^/]+\/(\d{4,})/);
      if (m) set.add(m[1]);
    });
    return set;
  }

  async function getJson(url, headers) {
    const sameHost = url.charAt(0) === '/' || url.indexOf(location.origin) === 0;
    if (sameHost) {
      const res = await pageFetch(url, { headers: headers || { 'Accept': 'application/json' }, credentials: 'include' });
      if (!res.ok) {
        const err = new Error('HTTP ' + res.status);
        err.status = res.status;
        throw err;
      }
      return res.json();
    }
    const text = await gmGetText(url, headers);
    return JSON.parse(text);
  }

  async function fetchPixivPages(illustId, ep) {
    if (!isRunning || ep !== sessionEpoch || fetchedIllustIds.has(illustId)) return;
    fetchedIllustIds.add(illustId);
    for (let attempt = 0; attempt < 4; attempt++) {
      if (!isRunning || ep !== sessionEpoch || isMemoryPaused) {
        fetchedIllustIds.delete(illustId);
        return;
      }
      try {
        const res = await pageFetch('/ajax/illust/' + illustId + '/pages?lang=zh', { headers: { 'Accept': 'application/json' }, credentials: 'include' });
        if (res.status === 429) {
          await sleep(getRandomDelay(2500, 5000));
          continue;
        }
        if (!res.ok) {
          if (res.status !== 404 && res.status !== 403) fetchedIllustIds.delete(illustId);
          return;
        }
        const data = await res.json();
        if (data && !data.error && Array.isArray(data.body)) {
          const list = [];
          data.body.forEach(function(page, idx) {
            if (!page || !page.urls || !page.urls.original) return;
            const origUrl = page.urls.original;
            const ext = safeExt((origUrl.split('?')[0].match(/\.([a-z0-9]+)$/i) || [])[1] || 'jpg');
            let alt = origUrl.replace(/\.jpe?g(?=($|\?))/i, '.png');
            if (alt === origUrl) alt = '';
            list.push({
              id: 'px_' + illustId + '_p' + idx,
              url: origUrl,
              altUrl: alt,
              fallbackUrl: page.urls.regular || page.urls.small || origUrl,
              ext: ext,
              mediaType: 'original',
              rank: 0
            });
          });
          addFoundItems(list);
        }
        return;
      } catch (e) {
        await sleep(getRandomDelay(400, 900));
      }
    }
    fetchedIllustIds.delete(illustId);
  }

  async function illustOwnerId(illustId, ep) {
    try {
      const data = await getJson('/ajax/illust/' + illustId + '?lang=zh', { 'Accept': 'application/json' });
      if (ep !== sessionEpoch) return '';
      return data && data.body && data.body.userId ? String(data.body.userId) : '';
    } catch (e) {
      return '';
    }
  }

  async function findSketchUser(uid) {
    try {
      const nodes = document.querySelectorAll('a[href*="sketch.pixiv.net/"]');
      for (let i = 0; i < nodes.length; i++) {
        const m = ((nodes[i].href || nodes[i].getAttribute('href') || '')).match(/sketch\.pixiv\.net\/@([^/?#]+)/i);
        if (m) return decodeURIComponent(m[1]);
      }
    } catch (e) {}
    try {
      const data = await getJson('/ajax/user/' + uid + '?full=1&lang=zh', { 'Accept': 'application/json' });
      const txt = JSON.stringify(data || {});
      const m = txt.match(/sketch\.pixiv\.net\/@([^"'\\/?#\s]+)/i);
      if (m) return m[1];
    } catch (e) {}
    return '';
  }

  async function crawlPixivLibrary(uid, ep) {
    const data = await getJson('/ajax/user/' + uid + '/profile/all?lang=zh', { 'Accept': 'application/json' });
    if (!data || data.error || !data.body || ep !== sessionEpoch) return;
    const idSet = new Set(Object.keys(data.body.illusts || {}).concat(Object.keys(data.body.manga || {})));
    const ids = Array.from(idSet);
    ids.sort(function(a, b) { return (Number(b) || 0) - (Number(a) || 0); });
    statusNote = '整库共 ' + ids.length + ' 篇插画和漫画，正在逐篇取原图。';
    refreshStat();
    for (let i = 0; i < ids.length; i++) {
      if (!isRunning || ep !== sessionEpoch || isMemoryPaused) return;
      if (!fetchedIllustIds.has(ids[i])) {
        await fetchPixivPages(ids[i], ep);
        await sleep(getRandomDelay(200, 450));
      }
    }
  }

  async function crawlSketchUser(username, ep, opt) {
    opt = opt || {};
    let url = 'https://sketch.pixiv.net/api/walls/@' + encodeURIComponent(username) + '/posts/public.json';
    const headers = {
      'Accept': 'application/vnd.sketch-v4+json',
      'Referer': 'https://sketch.pixiv.net/@' + username,
      'X-Requested-With': 'https://sketch.pixiv.net/@' + username
    };
    const wanted = opt.onlySet || null;
    const onlyId = opt.onlyId ? String(opt.onlyId) : '';
    const seen = new Set();
    const cap = opt.all ? 400 : 40;
    let guard = 0;
    while (url && isRunning && ep === sessionEpoch && !isMemoryPaused && guard < cap) {
      guard++;
      let data = null;
      try {
        data = await getJson(url, headers);
      } catch (err) {
        if (err && err.status === 429) {
          await sleep(getRandomDelay(3000, 6000));
          guard--;
          continue;
        }
        break;
      }
      const items = (data && data.data && data.data.items) || [];
      const list = [];
      let foundOnly = false;
      items.forEach(function(post) {
        const pid = String(post && post.id || '');
        if (onlyId && pid !== onlyId) return;
        if (wanted && !wanted.has(pid)) return;
        if (pid) seen.add(pid);
        if (onlyId && pid === onlyId) foundOnly = true;
        (post.media || []).forEach(function(one) {
          const original = one && one.photo && one.photo.original;
          const u = original && original.url;
          if (!u) return;
          const parsed = parsePixivMedia(u);
          if (parsed) list.push(parsed);
        });
      });
      addFoundItems(list);
      if (onlyId && foundOnly) break;
      if (wanted && wanted.size) {
        let allSeen = true;
        wanted.forEach(function(id) { if (!seen.has(id)) allSeen = false; });
        if (allSeen) break;
      }
      const next = data && data._links && data._links.next && data._links.next.href;
      if (!next) break;
      url = /^https?:/i.test(next) ? next : ('https://sketch.pixiv.net' + (next.charAt(0) === '/' ? next : '/' + next));
      await sleep(getRandomDelay(250, 500));
    }
  }

  async function actuallyCrawl(ep, mode) {
    if (!isRunning || ep !== sessionEpoch) return;
    if (SITE.id !== 'pixiv') return;
    if (host.startsWith('sketch.')) {
      const user = sketchUsername();
      if (!user) return;
      if (mode === 'all') {
        statusNote = '正在抓取这个 Sketch 账号的全部公开投稿。';
        refreshStat();
        await crawlSketchUser(user, ep, { all: true });
      } else if (mode === 'work') {
        const pid = sketchPostId();
        if (pid) await crawlSketchUser(user, ep, { onlyId: pid });
      } else {
        const ids = collectSketchPostIds();
        if (ids.size) await crawlSketchUser(user, ep, { onlySet: ids });
      }
      if (ep === sessionEpoch) statusNote = '';
      refreshStat();
      return;
    }
    if (mode === 'work') {
      const art = artworkIdFromLocation();
      if (art) await fetchPixivPages(art, ep);
      return;
    }
    if (mode === 'page') {
      const ids = collectArtworkIdsFromDom();
      for (let i = 0; i < ids.length; i++) {
        if (!isRunning || ep !== sessionEpoch || isMemoryPaused) return;
        if (fetchedIllustIds.has(ids[i])) continue;
        await fetchPixivPages(ids[i], ep);
        await sleep(getRandomDelay(180, 420));
      }
      return;
    }
    let uid = userIdFromLocation();
    if (!uid) {
      const art = artworkIdFromLocation();
      if (art) uid = await illustOwnerId(art, ep);
    }
    if (!uid || !isRunning || ep !== sessionEpoch || isMemoryPaused) return;
    await crawlPixivLibrary(uid, ep);
    if (!isRunning || ep !== sessionEpoch || isMemoryPaused) return;
    const sketchUser = await findSketchUser(uid);
    if (sketchUser) {
      statusNote = '插画和漫画已排进队列，接着抓 Sketch @' + sketchUser + '。';
      refreshStat();
      await crawlSketchUser(sketchUser, ep, { all: true });
    }
    if (ep === sessionEpoch) statusNote = '';
    refreshStat();
  }

  function requestCrawl() {
    if (SITE.id !== 'pixiv') return;
    crawlQueued = true;
    pumpCrawl();
  }

  function pumpCrawl() {
    if (crawlBusy || !crawlQueued || !isRunning || isMemoryPaused) return;
    crawlQueued = false;
    crawlBusy = true;
    const ep = sessionEpoch;
    const mode = pixivMode();
    beginJob();
    actuallyCrawl(ep, mode).catch(function() {}).finally(function() {
      crawlBusy = false;
      endJob();
      if (crawlQueued && isRunning && !isMemoryPaused) pumpCrawl();
    });
  }

  function scheduleIdleCheck() {
    if (idleTimer) {
      clearTimeout(idleTimer);
      retryTimers.delete(idleTimer);
    }
    idleTimer = setTimeout(function() {
      retryTimers.delete(idleTimer);
      idleTimer = null;
      maybeAskRetry();
    }, 700);
    retryTimers.add(idleTimer);
  }

  function maybeAskRetry() {
    if (askingRetry || !isRunning || isMemoryPaused || backgroundJobs > 0 || activeWorkers > 0 || inFlightIds.size > 0) return;
    let waiting = false;
    captured.forEach(function(item, id) {
      if (!doneIds.has(id) && !failedIds.has(id)) waiting = true;
    });
    if (waiting) return;
    const targets = [];
    failedIds.forEach(function(id) {
      if (!declinedFailIds.has(id)) targets.push(id);
    });
    refreshStat();
    if (targets.length === 0) return;
    askingRetry = true;
    let yes = false;
    try {
      yes = window.confirm('还有 ' + targets.length + ' 个文件没能下载，每个都已经试过 ' + MAX_ATTEMPTS + ' 次。\n\n要不要对每个失败的文件再试 ' + MAX_ATTEMPTS + ' 次？');
    } catch (e) {
      yes = false;
    }
    askingRetry = false;
    if (!isRunning) return;
    if (yes) {
      targets.forEach(function(id) {
        failedIds.delete(id);
        retryCounts.set(id, 0);
        const item = captured.get(id);
        if (item) item.nextRetry = 0;
      });
      refreshStat();
      startConcurrentCache();
    } else {
      targets.forEach(function(id) { declinedFailIds.add(id); });
      refreshStat();
    }
  }

  function startConcurrentCache() {
    if (!isRunning || isMemoryPaused) return;
    const now = Date.now();
    while (activeWorkers < 3) {
      let nextItem = null;
      for (const item of captured.values()) {
        if (!doneIds.has(item.id) && !inFlightIds.has(item.id) && !failedIds.has(item.id) && now >= (item.nextRetry || 0)) {
          if (item.hls && hlsBusy) continue;
          if (item.hls) hlsBusy = true;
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
        if (nextItem.hls) hlsBusy = false;
        if (ep !== sessionEpoch) return;
        if (isRunning && !isMemoryPaused) {
          refreshStat();
          const t = setTimeout(function() {
            retryTimers.delete(t);
            startConcurrentCache();
            scheduleIdleCheck();
          }, 120);
          retryTimers.add(t);
        } else {
          scheduleIdleCheck();
        }
      });
    }
  }

  async function fetchOne(item, ep) {
    try {
      if (!isRunning || ep !== sessionEpoch || isMemoryPaused) return;
      let got = null;
      let finalUrl = item.url;
      if (item.hls) {
        statusNote = '这条只有播放列表。Via 版不支持 m3u8，已跳过。';
        refreshStat();
        const err = new Error('不支持 m3u8');
        err.noRetry = true;
        throw err;
      } else {
        try {
          got = await gmDownloadBytes(item.url);
        } catch (e1) {
          if (isMemoryPaused || !isRunning || ep !== sessionEpoch) return;
          if (item.altUrl && item.altUrl !== item.url) {
            try {
              got = await gmDownloadBytes(item.altUrl);
              finalUrl = item.altUrl;
            } catch (e2) {
              if (item.fallbackUrl && item.fallbackUrl !== item.altUrl && item.fallbackUrl !== item.url) {
                got = await gmDownloadBytes(item.fallbackUrl);
                finalUrl = item.fallbackUrl;
              } else {
                throw e2;
              }
            }
          } else if (item.fallbackUrl && item.fallbackUrl !== item.url) {
            got = await gmDownloadBytes(item.fallbackUrl);
            finalUrl = item.fallbackUrl;
          } else {
            throw e1;
          }
        }
      }
      if (!got || !got.bytes || !isRunning || ep !== sessionEpoch) return;
      const finalExt = safeExt(got.ext || item.ext);
      const folder = safeName(getUserLabel());
      doneIds.add(item.id);
      failedIds.delete(item.id);
      declinedFailIds.delete(item.id);
      cachedFiles.push({
        name: folder + '/' + folder + '_' + safeName(item.id) + '.' + finalExt,
        url: finalUrl,
        mediaType: item.mediaType,
        data: got.bytes
      });
      totalCachedBytes += got.bytes.byteLength;
      refreshStat();
      if (!allowOver200 && totalCachedBytes >= MAX_CACHE_BYTES) considerMemoryGuard();
    } catch (err) {
      if (statusNote === '这条只有播放列表。Via 版不支持 m3u8，已跳过。') statusNote = '';
      if (!isRunning || ep !== sessionEpoch) return;
      if ((err && err.abort) || isMemoryPaused) return;
      if (err && err.noRetry) {
        failedIds.add(item.id);
        refreshStat();
        scheduleIdleCheck();
        return;
      }
      const count = (retryCounts.get(item.id) || 0) + 1;
      retryCounts.set(item.id, count);
      const attemptLimit = item.maxAttempts || MAX_ATTEMPTS;
      if (count < attemptLimit) {
        const wait = (err && err.status === 429) ? count * 4000 : count * 800;
        item.nextRetry = Date.now() + wait;
        const t = setTimeout(function() {
          retryTimers.delete(t);
          if (isRunning && ep === sessionEpoch && !isMemoryPaused) startConcurrentCache();
        }, wait + 40);
        retryTimers.add(t);
      } else {
        failedIds.add(item.id);
        scheduleIdleCheck();
      }
    }
  }

  function considerMemoryGuard(projected) {
    const used = projected == null ? totalCachedBytes : projected;
    if (allowOver200 || askingMemory || isMemoryPaused || used < MAX_CACHE_BYTES) return;
    askingMemory = true;
    isMemoryPaused = true;
    let go = false;
    try {
      go = window.confirm('缓存已经超过 200MB，再继续下载的话，浏览器有崩溃的风险。要继续吗？\n\n点「取消」会先暂停。若要结束，请再按「停止抓取」。');
    } catch (e) {
      go = false;
    }
    askingMemory = false;
    if (!isRunning) {
      isMemoryPaused = true;
      return;
    }
    if (go) {
      allowOver200 = true;
      isMemoryPaused = false;
      refreshStat();
      startConcurrentCache();
      requestCrawl();
    } else {
      isMemoryPaused = true;
      refreshStat();
    }
  }

  const crcTable = (function() {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[i] = c;
    }
    return t;
  })();

  function asBytes(data) {
    if (!data) return null;
    if (data instanceof Uint8Array) return data;
    if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    return null;
  }

  function yieldTick() {
    return new Promise(function(resolve) { setTimeout(resolve, 0); });
  }

  async function crc32Yield(bytes) {
    let crc = 0xFFFFFFFF;
    const table = crcTable;
    const step = 1024 * 1024;
    for (let i = 0; i < bytes.length; i += step) {
      const end = Math.min(bytes.length, i + step);
      for (let j = i; j < end; j++) crc = table[(crc ^ bytes[j]) & 0xFF] ^ (crc >>> 8);
      if (end < bytes.length) await yieldTick();
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  async function buildZipBlobAsync(files, userName, onProgress) {
    const encoder = new TextEncoder();
    const parts = [];
    const centralDir = [];
    const usedNames = new Set();
    let offset = 0;
    const manifestLines = [
      '=== ' + SITE.name + ' 媒体清单 ===',
      '来源: ' + userName,
      '导出时间: ' + new Date().toLocaleString(),
      '文件数: ' + files.length,
      '========================================',
      ''
    ];
    const allExportFiles = files.map(function(f, idx) {
      manifestLines.push((idx + 1) + '. [' + (f.mediaType || 'photo') + '] ' + f.name + '\n   URL: ' + (f.url || ''));
      return f;
    });
    allExportFiles.push({
      name: safeName(userName) + '/_链接清单_' + SITE.id + '.txt',
      data: encoder.encode(manifestLines.join('\n'))
    });
    if (allExportFiles.length > 0xFFFF) throw new Error('文件超过 65535 个，这一版 ZIP 放不下');
    const total = allExportFiles.length;
    for (let fi = 0; fi < total; fi++) {
      const file = allExportFiles[fi];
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
      const data = asBytes(file.data);
      if (!data) throw new Error('有文件内容是空的，请重新抓取后再打包');
      if (data.byteLength > 0xFFFFFFFF) throw new Error('有单个文件超过 4GB，这一版 ZIP 放不下');
      const crc = await crc32Yield(data);
      const size = data.byteLength;
      if (offset + 30 + nameBytes.length + size > 0xFFFFFFFF) throw new Error('总大小超过 4GB，这一版 ZIP 放不下');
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
      if (onProgress) onProgress(fi + 1, total);
      await yieldTick();
    }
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

  function isIOSDevice() {
    const ua = navigator.userAgent || '';
    return /iP(hone|ad|od)/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }

  function triggerZipDownload(blob, filename) {
    const zipUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = zipUrl;
    a.download = filename;
    a.style.display = 'none';
    (document.body || document.documentElement).appendChild(a);
    a.click();
    a.remove();
    setTimeout(function() { URL.revokeObjectURL(zipUrl); }, 8000);
  }

  function shareZipFile(blob, filename) {
    if (!isIOSDevice() || typeof navigator.share !== 'function') return null;
    let file;
    try {
      file = new File([blob], filename, { type: 'application/zip' });
    } catch (e) {
      return null;
    }
    if (typeof navigator.canShare === 'function') {
      try {
        if (!navigator.canShare({ files: [file] })) return null;
      } catch (e2) {
        return null;
      }
    }
    return navigator.share({ files: [file], title: filename }).then(function() {
      return 'shared';
    }, function(err) {
      if (err && err.name === 'AbortError') return 'abort';
      throw err;
    });
  }

  function purgeAllMemory(reasonText) {
    isRunning = false;
    sessionEpoch++;
    crawlQueued = false;
    statusNote = '';
    retryTimers.forEach(clearTimeout);
    retryTimers.clear();
    idleTimer = null;
    for (let i = 0; i < cachedFiles.length; i++) cachedFiles[i].data = null;
    cachedFiles.length = 0;
    captured.clear();
    inFlightIds.clear();
    doneIds.clear();
    failedIds.clear();
    declinedFailIds.clear();
    retryCounts.clear();
    fetchedIllustIds.clear();
    totalCachedBytes = 0;
    isMemoryPaused = false;
    allowOver200 = false;
    askingMemory = false;
    zipping = false;
    zipMsgLock = false;
    pendingZip = null;
    if (zipObjectUrl) {
      const oldUrl = zipObjectUrl;
      zipObjectUrl = '';
      setTimeout(function() { try { URL.revokeObjectURL(oldUrl); } catch (e) {} }, 8000);
    }
    const zipBtn = document.getElementById('aio-zip-btn');
    if (zipBtn) zipBtn.textContent = '打包下载 ZIP';
    lockedUserFolder = '';
    const btn = document.getElementById('aio-toggle-btn');
    if (btn) { btn.style.background = SITE.color; btn.textContent = '▶ 开始抓取'; }
    refreshStat();
    const msg = document.getElementById('aio-msg-text');
    if (msg && reasonText) { msg.style.color = '#00ba7c'; msg.textContent = reasonText; }
  }

  window.addEventListener('pagehide', function() {
    if (zipping || pendingZip) return;
    purgeAllMemory();
    if (SITE.id !== 'pixiv') detachDocDrag();
  });
  window.addEventListener('beforeunload', function() {
    if (zipping || pendingZip) return;
    purgeAllMemory();
  });

  function pointOf(e) {
    if (e.touches && e.touches[0]) return { x: e.touches[0].clientX, y: e.touches[0].clientY };
    return { x: e.clientX, y: e.clientY };
  }
  function onDocMove(e) {
    if (!dragging || !dragEl) return;
    if (e.cancelable) e.preventDefault();
    const p = pointOf(e);
    dragEl.style.left = Math.max(0, Math.min(dragL + (p.x - dragSX), window.innerWidth - dragEl.offsetWidth)) + 'px';
    dragEl.style.top = Math.max(0, Math.min(dragT + (p.y - dragSY), window.innerHeight - dragEl.offsetHeight)) + 'px';
  }
  function onDocEnd() { dragging = false; }
  function onDragStart(e) {
    if (!dragEl) return;
    const tag = e.target && e.target.tagName;
    if (tag === 'BUTTON' || tag === 'INPUT' || tag === 'LABEL' || tag === 'SELECT' || tag === 'OPTION') return;
    dragging = true;
    const p = pointOf(e);
    const rect = dragEl.getBoundingClientRect();
    dragEl.style.bottom = 'auto';
    dragEl.style.right = 'auto';
    dragEl.style.left = rect.left + 'px';
    dragEl.style.top = rect.top + 'px';
    dragSX = p.x; dragSY = p.y; dragL = rect.left; dragT = rect.top;
  }
  function detachDocDrag() {
    if (!docDragBound) return;
    document.removeEventListener('mousemove', onDocMove);
    document.removeEventListener('mouseup', onDocEnd);
    document.removeEventListener('touchmove', onDocMove);
    document.removeEventListener('touchend', onDocEnd);
    docDragBound = false;
  }
  // Pixiv 的插画页经常不是单独一次加载，拖拽监听留着。
  // 其他站点重建面板时先卸掉旧监听，避免叠在 document 上。
  function attachDocDrag() {
    if (docDragBound && SITE.id === 'pixiv') return;
    if (docDragBound) detachDocDrag();
    document.addEventListener('mousemove', onDocMove);
    document.addEventListener('mouseup', onDocEnd);
    document.addEventListener('touchmove', onDocMove, { passive: false });
    document.addEventListener('touchend', onDocEnd);
    docDragBound = true;
  }
  function makeDraggable(el) {
    dragEl = el;
    if (!el.__aioDrag) {
      el.__aioDrag = true;
      el.addEventListener('mousedown', onDragStart);
      el.addEventListener('touchstart', onDragStart, { passive: false });
    }
    attachDocDrag();
  }

  function setMsg(text, color) {
    const msg = document.getElementById('aio-msg-text');
    if (!msg) return;
    msg.style.color = color || '#ffd400';
    msg.textContent = text;
  }

  function buildPanel() {
    if (!document.body || document.getElementById('aio-saver-panel')) return;
    const box = document.createElement('div');
    box.id = 'aio-saver-panel';
    Object.assign(box.style, {
      position: 'fixed', bottom: '65px', left: '10px', zIndex: '2147483647',
      background: SITE.bg, color: '#fff', padding: '10px', borderRadius: '10px',
      fontSize: '12px', border: '1px solid ' + SITE.border, boxShadow: '0 4px 12px rgba(0,0,0,0.65)',
      width: '300px', cursor: 'move', userSelect: 'none', touchAction: 'none',
      fontFamily: 'system-ui, -apple-system, sans-serif'
    });
    box.innerHTML =
      '<div style="margin-bottom:6px;display:flex;justify-content:space-between;align-items:center;gap:6px;">' +
        '<b id="aio-u-text" style="color:' + SITE.color + ';overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"></b>' +
        '<span id="aio-s-text" style="background:rgba(255,255,255,0.1);padding:2px 6px;border-radius:4px;font-size:11px;flex-shrink:0;">发现 0 / 已存 0</span>' +
      '</div>' +
      '<div id="aio-mb-text" style="background:rgba(0,0,0,0.28);color:#00ba7c;font-weight:bold;padding:5px 8px;border-radius:6px;font-size:12px;margin-bottom:7px;text-align:center;border:1px solid ' + SITE.border + ';">一共保存 0.00 MB</div>' +
      '<div id="aio-px-row" style="display:none;margin-bottom:6px;">' +
        '<select id="aio-px-mode" style="width:100%;background:#0b1220;color:#fff;border:1px solid ' + SITE.border + ';border-radius:6px;padding:6px;font-size:12px;">' +
          '<option value="work">当前作品</option>' +
          '<option value="page">当前页</option>' +
          '<option value="all">整库（插画、漫画、Sketch）</option>' +
        '</select>' +
      '</div>' +
      '<div style="margin-bottom:6px;">' +
        '<button id="aio-toggle-btn" style="width:100%;background:' + SITE.color + ';color:#fff;border:none;padding:8px 10px;border-radius:6px;font-weight:bold;font-size:13px;cursor:pointer;">▶ 开始抓取</button>' +
      '</div>' +
      '<div style="display:flex;gap:6px;">' +
        '<button id="aio-zip-btn" style="flex:1;background:#00ba7c;color:#fff;border:none;padding:7px 8px;border-radius:6px;font-weight:bold;cursor:pointer;">打包下载 ZIP</button>' +
        '<button id="aio-clear-btn" style="background:#f4212e;color:#fff;border:none;padding:7px 10px;border-radius:6px;font-weight:bold;cursor:pointer;">清除缓存</button>' +
      '</div>' +
      '<div id="aio-msg-text" style="color:#ffd400;font-size:11px;margin-top:6px;line-height:1.4;word-break:break-all;">' +
        '还没开始。点「开始抓取」之后才会识别和下载。不支持 m3u8，也不支持 Danbooru。' +
      '</div>';
    document.body.appendChild(box);
    const row = document.getElementById('aio-px-row');
    if (row && SITE.id === 'pixiv') row.style.display = 'block';
    const sel = document.getElementById('aio-px-mode');
    if (sel) {
      sel.value = (pxModeTouched && savedPxMode) ? savedPxMode : defaultPxMode();
      savedPxMode = sel.value;
      sel.onchange = function() {
        pxModeTouched = true;
        savedPxMode = this.value;
        if (isRunning && !isMemoryPaused) requestCrawl();
      };
    }
    makeDraggable(box);
    refreshStat();

    document.getElementById('aio-toggle-btn').onclick = function() {
      if (isRunning) {
        isRunning = false;
        sessionEpoch++;
        crawlQueued = false;
        statusNote = '';
        retryTimers.forEach(clearTimeout);
        retryTimers.clear();
        idleTimer = null;
        inFlightIds.clear();
        this.style.background = SITE.color;
        this.textContent = '▶ 开始抓取';
        setMsg('已停止。已经缓存的还在，可以继续，也可以打包。', '#ffd400');
      } else {
        isRunning = true;
        sessionEpoch++;
        isMemoryPaused = false;
        this.style.background = '#ff7a00';
        this.textContent = '⏸ 停止抓取';
        if (totalCachedBytes >= MAX_CACHE_BYTES && !allowOver200) considerMemoryGuard();
        refreshStat();
        if (!isMemoryPaused) {
          scanAllMediaOnPage();
          requestCrawl();
          startConcurrentCache();
        }
      }
    };

    document.getElementById('aio-zip-btn').onclick = function(ev) {
      if (ev && ev.stopPropagation) ev.stopPropagation();
      const btn = this;
      if (pendingZip) {
        const job = pendingZip;
        pendingZip = null;
        const sharing = shareZipFile(job.blob, job.filename);
        if (!sharing) {
          triggerZipDownload(job.blob, job.filename);
          purgeAllMemory('已导出 ' + job.count + ' 个（' + job.sizeStr + '）和链接清单。');
          return;
        }
        btn.textContent = '正在保存…';
        zipMsgLock = true;
        setMsg('正在打开系统分享…', '#00ba7c');
        sharing.then(function(kind) {
          if (kind === 'abort') {
            pendingZip = job;
            btn.textContent = '保存 ZIP';
            zipMsgLock = true;
            setMsg('没有保存。ZIP 还在，再点一次「保存 ZIP」。', '#ffd400');
            return;
          }
          purgeAllMemory('已导出 ' + job.count + ' 个（' + job.sizeStr + '）和链接清单。请在系统分享里选「存储到文件」。');
        }).catch(function() {
          triggerZipDownload(job.blob, job.filename);
          purgeAllMemory('已导出 ' + job.count + ' 个（' + job.sizeStr + '）和链接清单。');
        });
        return;
      }
      if (zipping) return;
      if (cachedFiles.length === 0) return alert('还没有可以打包的文件，请先点「开始抓取」。');
      const unfinished = captured.size - doneIds.size - failedIds.size;
      const failedN = failedIds.size;
      if (unfinished > 0) {
        alert('还有 ' + unfinished + ' 个正在下载' + (failedN ? ('，另有 ' + failedN + ' 个失败') : '') + '。将先打包已经下好的 ' + cachedFiles.length + ' 个（共 ' + formatMB(totalCachedBytes) + '）。');
      } else if (failedN > 0) {
        alert('有 ' + failedN + ' 个文件失败了。将先打包已经下好的 ' + cachedFiles.length + ' 个（共 ' + formatMB(totalCachedBytes) + '）。');
      }
      const count = cachedFiles.length;
      const sizeStr = formatMB(totalCachedBytes);
      const userName = getUserLabel();
      const filename = SITE.id + '_' + safeName(userName) + '_' + count + 'files.zip';
      zipping = true;
      zipMsgLock = true;
      btn.textContent = '正在打包…';
      setMsg('正在合成 ZIP（0/' + count + '）…', '#00ba7c');
      buildZipBlobAsync(cachedFiles, userName, function(done, total) {
        setMsg('正在合成 ZIP（' + done + '/' + total + '）…', '#00ba7c');
      }).then(function(zipBlob) {
        zipping = false;
        if (isIOSDevice()) {
          pendingZip = { blob: zipBlob, filename: filename, count: count, sizeStr: sizeStr };
          btn.textContent = '保存 ZIP';
          zipMsgLock = true;
          setMsg('ZIP 已合成。再点一次「保存 ZIP」，在系统分享里选「存储到文件」。', '#00ba7c');
          return;
        }
        triggerZipDownload(zipBlob, filename);
        purgeAllMemory('已导出 ' + count + ' 个（' + sizeStr + '）和链接清单。');
      }).catch(function(err) {
        zipping = false;
        zipMsgLock = false;
        pendingZip = null;
        btn.textContent = '打包下载 ZIP';
        setMsg('打包失败了：' + ((err && err.message) || '请再试一次') + '。缓存还在。', '#f4212e');
      });
    };

    document.getElementById('aio-clear-btn').onclick = function() {
      purgeAllMemory('缓存已清空，抓取已停止。再点「开始抓取」会重新开始。');
    };
  }

  function refreshStat() {
    const s = document.getElementById('aio-s-text');
    if (s) s.textContent = '发现 ' + captured.size + ' / 已存 ' + doneIds.size + (failedIds.size ? (' / 失败 ' + failedIds.size) : '');
    const mb = document.getElementById('aio-mb-text');
    if (mb) mb.textContent = '一共保存 ' + formatMB(totalCachedBytes);
    const u = document.getElementById('aio-u-text');
    if (u) u.textContent = '[' + SITE.name + '] ' + getUserLabel();
    const msg = document.getElementById('aio-msg-text');
    if (!msg || !isRunning || zipMsgLock) return;
    if (isMemoryPaused) {
      msg.style.color = '#f4212e';
      msg.textContent = '已暂停：缓存超过 200MB。可以先打包；要结束请按「停止抓取」。';
      return;
    }
    const pending = captured.size - doneIds.size - failedIds.size;
    if (captured.size === 0) {
      msg.style.color = SITE.color;
      msg.textContent = statusNote || '正在识别这一屏的图片和视频，下滑后会继续。';
      return;
    }
    if (pending > 0) {
      msg.style.color = '#ffd400';
      msg.textContent = (statusNote ? (statusNote + ' ') : '') + '正在下载（' + doneIds.size + '/' + captured.size + '）' + (failedIds.size ? ('，失败 ' + failedIds.size + ' 个') : '') + '。下滑或翻页会继续。';
      return;
    }
    if (failedIds.size > 0) {
      msg.style.color = '#ffd400';
      msg.textContent = '能下的都下完了。成功 ' + doneIds.size + ' 个，失败 ' + failedIds.size + ' 个。';
      return;
    }
    msg.style.color = '#00ba7c';
    msg.textContent = statusNote || ('这 ' + doneIds.size + ' 个都已经缓存好了。');
  }

  buildPanel();
  setInterval(function() {
    const curPath = location.pathname + location.search;
    const curOwnerKey = getOwnerKey();
    if (curPath !== lastPath) {
      lastPath = curPath;
      if (!pxModeTouched) {
        savedPxMode = defaultPxMode();
        const sel = document.getElementById('aio-px-mode');
        if (sel) sel.value = savedPxMode;
      }
      if (curOwnerKey === lastOwnerKey) {
        if (isRunning && !isMemoryPaused) {
          scanAllMediaOnPage();
          if (SITE.id !== 'pixiv' || pixivMode() !== 'all') requestCrawl();
          startConcurrentCache();
        }
      } else {
        lastOwnerKey = curOwnerKey;
        purgeAllMemory('已经换了画师或页面，缓存已清空并停止。点「开始抓取」再开始。');
        if (SITE.id !== 'pixiv') {
          detachDocDrag();
          const panel = document.getElementById('aio-saver-panel');
          if (panel) makeDraggable(panel);
        }
      }
    }
    buildPanel();
    if (isRunning && !isMemoryPaused) {
      scanAllMediaOnPage();
      if (SITE.id === 'pixiv' && pixivMode() !== 'all') requestCrawl();
    }
  }, 1500);
})();
