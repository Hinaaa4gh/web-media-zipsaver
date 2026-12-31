// ==UserScript==
// @name         Web Media Zipper (原图与视频保存脚本 - 油猴版)
// @namespace    web_media_zipsaver_tm
// @version      1.1.0
// @description  支持 X、Bluesky、Pixiv、DeviantArt、Tumblr、Danbooru。X 和 Bluesky 的 H.264 播放列表会在本地拼成 MP4。Danbooru 整页会逐条看来源，原图最多试 3 次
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
// @match        *://danbooru.donmai.us/*
// @match        *://*.danbooru.donmai.us/*
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @connect      *
// @license      GPL-2.0-only
// @updateURL    https://raw.githubusercontent.com/Hinaaa4gh/web-media-zipsaver/main/wms_tm.user.js
// @downloadURL  https://raw.githubusercontent.com/Hinaaa4gh/web-media-zipsaver/main/wms_tm.user.js
// ==/UserScript==

(function() {
  if (window.top !== window.self) return;

  const pageWin = (typeof unsafeWindow !== 'undefined' && unsafeWindow) ? unsafeWindow : window;
  const host = location.hostname.toLowerCase();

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
    tmCdn: 'media.tumblr.com',
    dbo: 'danbooru.donmai.us',
    dboCdn: 'cdn.donmai.us'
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
    /* DBO_SITE_START */
    if (host === DOMAINS.dbo || host.endsWith('.' + DOMAINS.dbo)) {
      return { id: 'danbooru', name: 'Danbooru', color: '#0075f2', bg: '#1b1f24', border: '#334155', referer: 'https://' + DOMAINS.dbo + '/' };
    }
    /* DBO_SITE_END */
    return null;
  }

  const SITE = detectSite();
  if (!SITE) return;

  const HLS_OK = true;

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
  let dboSticky = 'dbo_browse';
  let dboFolder = 'Danbooru';
  const dboJobs = new Map();
  const dboEpochSeen = new Map();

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
      if (h === 'danbooru.donmai.us' || h === 'cdn.donmai.us' || h.endsWith('.donmai.us')) return 'https://danbooru.donmai.us/';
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
    if (SITE.id === 'danbooru') {
      const tags = (new URLSearchParams(location.search).get('tags') || '').toLowerCase().replace(/\s+/g, ' ').trim();
      const pool = p.match(/\/pools\/(\d+)/);
      if (pool) {
        dboSticky = 'dbo_pool_' + pool[1];
        dboFolder = 'pool_' + pool[1];
      } else if (tags) {
        dboSticky = 'dbo_q_' + tags.slice(0, 140);
        dboFolder = tags.slice(0, 60);
      }
      return dboSticky;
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
    if (SITE.id === 'danbooru') return safeName(dboFolder || 'Danbooru');
    return 'Media_Feed';
  }

  function gmDownloadBytes(url) {
    return new Promise(function(resolve, reject) {
      GM_xmlhttpRequest({
        method: 'GET',
        url: url,
        headers: { 'Referer': refererFor(url) },
        responseType: 'arraybuffer',
        onload: function(res) {
          const bytes = res.response ? new Uint8Array(res.response) : new Uint8Array(0);
          const sniffed = sniffExt(bytes, headerValue(res.responseHeaders, 'content-type'));
          if (res.status >= 200 && res.status < 300 && sniffed) {
            resolve({ bytes: bytes, ext: sniffed === 'bin' ? '' : sniffed });
          } else {
            const err = new Error('HTTP ' + res.status);
            err.status = res.status || 0;
            reject(err);
          }
        },
        onerror: function() { reject(new Error('网络请求失败')); },
        onabort: function() { reject(new Error('请求已中断')); }
      });
    });
  }

  function gmDownloadRaw(url, rangeHeader) {
    return new Promise(function(resolve, reject) {
      const headers = { 'Referer': refererFor(url) };
      if (rangeHeader) headers.Range = rangeHeader;
      GM_xmlhttpRequest({
        method: 'GET',
        url: url,
        headers: headers,
        responseType: 'arraybuffer',
        onload: function(res) {
          const bytes = res.response ? new Uint8Array(res.response) : new Uint8Array(0);
          if (res.status >= 200 && res.status < 300) resolve(bytes);
          else {
            const err = new Error('HTTP ' + res.status);
            err.status = res.status || 0;
            reject(err);
          }
        },
        onerror: function() { reject(new Error('网络请求失败')); },
        onabort: function() { reject(new Error('请求已中断')); }
      });
    });
  }

  function gmGetText(url, headers) {
    return new Promise(function(resolve, reject) {
      GM_xmlhttpRequest({
        method: 'GET',
        url: url,
        headers: headers || { 'Referer': refererFor(url) },
        responseType: 'text',
        onload: function(res) {
          if (res.status >= 200 && res.status < 300) resolve(res.responseText || '');
          else {
            const err = new Error('HTTP ' + res.status);
            err.status = res.status || 0;
            reject(err);
          }
        },
        onerror: function() { reject(new Error('网络请求失败')); }
      });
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


  /* HLS_LIB_START */
  /* mp4-muxer 5.2.2 — MIT License. Copyright (c) 2023 Vanilagy.
     https://github.com/Vanilagy/mp4-muxer
     Inlined in the Tampermonkey build only. The Via build does not include this file and does not support m3u8. */
var __accessCheck = (obj, member, msg) => {
  if (!member.has(obj))
    throw TypeError("Cannot " + msg);
};
var __privateGet = (obj, member, getter) => {
  __accessCheck(obj, member, "read from private field");
  return getter ? getter.call(obj) : member.get(obj);
};
var __privateAdd = (obj, member, value) => {
  if (member.has(obj))
    throw TypeError("Cannot add the same private member more than once");
  member instanceof WeakSet ? member.add(obj) : member.set(obj, value);
};
var __privateSet = (obj, member, value, setter) => {
  __accessCheck(obj, member, "write to private field");
  setter ? setter.call(obj, value) : member.set(obj, value);
  return value;
};
var __privateWrapper = (obj, member, setter, getter) => ({
  set _(value) {
    __privateSet(obj, member, value, setter);
  },
  get _() {
    return __privateGet(obj, member, getter);
  }
});
var __privateMethod = (obj, member, method) => {
  __accessCheck(obj, member, "access private method");
  return method;
};

// src/misc.ts
var bytes = new Uint8Array(8);
var view = new DataView(bytes.buffer);
var u8 = (value) => {
  return [(value % 256 + 256) % 256];
};
var u16 = (value) => {
  view.setUint16(0, value, false);
  return [bytes[0], bytes[1]];
};
var i16 = (value) => {
  view.setInt16(0, value, false);
  return [bytes[0], bytes[1]];
};
var u24 = (value) => {
  view.setUint32(0, value, false);
  return [bytes[1], bytes[2], bytes[3]];
};
var u32 = (value) => {
  view.setUint32(0, value, false);
  return [bytes[0], bytes[1], bytes[2], bytes[3]];
};
var i32 = (value) => {
  view.setInt32(0, value, false);
  return [bytes[0], bytes[1], bytes[2], bytes[3]];
};
var u64 = (value) => {
  view.setUint32(0, Math.floor(value / 2 ** 32), false);
  view.setUint32(4, value, false);
  return [bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7]];
};
var fixed_8_8 = (value) => {
  view.setInt16(0, 2 ** 8 * value, false);
  return [bytes[0], bytes[1]];
};
var fixed_16_16 = (value) => {
  view.setInt32(0, 2 ** 16 * value, false);
  return [bytes[0], bytes[1], bytes[2], bytes[3]];
};
var fixed_2_30 = (value) => {
  view.setInt32(0, 2 ** 30 * value, false);
  return [bytes[0], bytes[1], bytes[2], bytes[3]];
};
var ascii = (text, nullTerminated = false) => {
  let bytes2 = Array(text.length).fill(null).map((_, i) => text.charCodeAt(i));
  if (nullTerminated)
    bytes2.push(0);
  return bytes2;
};
var last = (arr) => {
  return arr && arr[arr.length - 1];
};
var lastPresentedSample = (samples) => {
  let result = void 0;
  for (let sample of samples) {
    if (!result || sample.presentationTimestamp > result.presentationTimestamp) {
      result = sample;
    }
  }
  return result;
};
var intoTimescale = (timeInSeconds, timescale, round = true) => {
  let value = timeInSeconds * timescale;
  return round ? Math.round(value) : value;
};
var rotationMatrix = (rotationInDegrees) => {
  let theta = rotationInDegrees * (Math.PI / 180);
  let cosTheta = Math.cos(theta);
  let sinTheta = Math.sin(theta);
  return [
    cosTheta,
    sinTheta,
    0,
    -sinTheta,
    cosTheta,
    0,
    0,
    0,
    1
  ];
};
var IDENTITY_MATRIX = rotationMatrix(0);
var matrixToBytes = (matrix) => {
  return [
    fixed_16_16(matrix[0]),
    fixed_16_16(matrix[1]),
    fixed_2_30(matrix[2]),
    fixed_16_16(matrix[3]),
    fixed_16_16(matrix[4]),
    fixed_2_30(matrix[5]),
    fixed_16_16(matrix[6]),
    fixed_16_16(matrix[7]),
    fixed_2_30(matrix[8])
  ];
};
var deepClone = (x) => {
  if (!x)
    return x;
  if (typeof x !== "object")
    return x;
  if (Array.isArray(x))
    return x.map(deepClone);
  return Object.fromEntries(Object.entries(x).map(([key, value]) => [key, deepClone(value)]));
};
var isU32 = (value) => {
  return value >= 0 && value < 2 ** 32;
};

// src/box.ts
var box = (type, contents, children) => ({
  type,
  contents: contents && new Uint8Array(contents.flat(10)),
  children
});
var fullBox = (type, version, flags, contents, children) => box(
  type,
  [u8(version), u24(flags), contents ?? []],
  children
);
var ftyp = (details) => {
  let minorVersion = 512;
  if (details.fragmented)
    return box("ftyp", [
      ascii("iso5"),
      // Major brand
      u32(minorVersion),
      // Minor version
      // Compatible brands
      ascii("iso5"),
      ascii("iso6"),
      ascii("mp41")
    ]);
  return box("ftyp", [
    ascii("isom"),
    // Major brand
    u32(minorVersion),
    // Minor version
    // Compatible brands
    ascii("isom"),
    details.holdsAvc ? ascii("avc1") : [],
    ascii("mp41")
  ]);
};
var mdat = (reserveLargeSize) => ({ type: "mdat", largeSize: reserveLargeSize });
var free = (size) => ({ type: "free", size });
var moov = (tracks, creationTime, fragmented = false) => box("moov", null, [
  mvhd(creationTime, tracks),
  ...tracks.map((x) => trak(x, creationTime)),
  fragmented ? mvex(tracks) : null
]);
var mvhd = (creationTime, tracks) => {
  let duration = intoTimescale(Math.max(
    0,
    ...tracks.filter((x) => x.samples.length > 0).map((x) => {
      const lastSample = lastPresentedSample(x.samples);
      return lastSample.presentationTimestamp + lastSample.duration;
    })
  ), GLOBAL_TIMESCALE);
  let nextTrackId = Math.max(...tracks.map((x) => x.id)) + 1;
  let needsU64 = !isU32(creationTime) || !isU32(duration);
  let u32OrU64 = needsU64 ? u64 : u32;
  return fullBox("mvhd", +needsU64, 0, [
    u32OrU64(creationTime),
    // Creation time
    u32OrU64(creationTime),
    // Modification time
    u32(GLOBAL_TIMESCALE),
    // Timescale
    u32OrU64(duration),
    // Duration
    fixed_16_16(1),
    // Preferred rate
    fixed_8_8(1),
    // Preferred volume
    Array(10).fill(0),
    // Reserved
    matrixToBytes(IDENTITY_MATRIX),
    // Matrix
    Array(24).fill(0),
    // Pre-defined
    u32(nextTrackId)
    // Next track ID
  ]);
};
var trak = (track, creationTime) => box("trak", null, [
  tkhd(track, creationTime),
  mdia(track, creationTime)
]);
var tkhd = (track, creationTime) => {
  let lastSample = lastPresentedSample(track.samples);
  let durationInGlobalTimescale = intoTimescale(
    lastSample ? lastSample.presentationTimestamp + lastSample.duration : 0,
    GLOBAL_TIMESCALE
  );
  let needsU64 = !isU32(creationTime) || !isU32(durationInGlobalTimescale);
  let u32OrU64 = needsU64 ? u64 : u32;
  let matrix;
  if (track.info.type === "video") {
    matrix = typeof track.info.rotation === "number" ? rotationMatrix(track.info.rotation) : track.info.rotation;
  } else {
    matrix = IDENTITY_MATRIX;
  }
  return fullBox("tkhd", +needsU64, 3, [
    u32OrU64(creationTime),
    // Creation time
    u32OrU64(creationTime),
    // Modification time
    u32(track.id),
    // Track ID
    u32(0),
    // Reserved
    u32OrU64(durationInGlobalTimescale),
    // Duration
    Array(8).fill(0),
    // Reserved
    u16(0),
    // Layer
    u16(0),
    // Alternate group
    fixed_8_8(track.info.type === "audio" ? 1 : 0),
    // Volume
    u16(0),
    // Reserved
    matrixToBytes(matrix),
    // Matrix
    fixed_16_16(track.info.type === "video" ? track.info.width : 0),
    // Track width
    fixed_16_16(track.info.type === "video" ? track.info.height : 0)
    // Track height
  ]);
};
var mdia = (track, creationTime) => box("mdia", null, [
  mdhd(track, creationTime),
  hdlr(track.info.type === "video" ? "vide" : "soun"),
  minf(track)
]);
var mdhd = (track, creationTime) => {
  let lastSample = lastPresentedSample(track.samples);
  let localDuration = intoTimescale(
    lastSample ? lastSample.presentationTimestamp + lastSample.duration : 0,
    track.timescale
  );
  let needsU64 = !isU32(creationTime) || !isU32(localDuration);
  let u32OrU64 = needsU64 ? u64 : u32;
  return fullBox("mdhd", +needsU64, 0, [
    u32OrU64(creationTime),
    // Creation time
    u32OrU64(creationTime),
    // Modification time
    u32(track.timescale),
    // Timescale
    u32OrU64(localDuration),
    // Duration
    u16(21956),
    // Language ("und", undetermined)
    u16(0)
    // Quality
  ]);
};
var hdlr = (componentSubtype) => fullBox("hdlr", 0, 0, [
  ascii("mhlr"),
  // Component type
  ascii(componentSubtype),
  // Component subtype
  u32(0),
  // Component manufacturer
  u32(0),
  // Component flags
  u32(0),
  // Component flags mask
  ascii("mp4-muxer-hdlr", true)
  // Component name
]);
var minf = (track) => box("minf", null, [
  track.info.type === "video" ? vmhd() : smhd(),
  dinf(),
  stbl(track)
]);
var vmhd = () => fullBox("vmhd", 0, 1, [
  u16(0),
  // Graphics mode
  u16(0),
  // Opcolor R
  u16(0),
  // Opcolor G
  u16(0)
  // Opcolor B
]);
var smhd = () => fullBox("smhd", 0, 0, [
  u16(0),
  // Balance
  u16(0)
  // Reserved
]);
var dinf = () => box("dinf", null, [
  dref()
]);
var dref = () => fullBox("dref", 0, 0, [
  u32(1)
  // Entry count
], [
  url()
]);
var url = () => fullBox("url ", 0, 1);
var stbl = (track) => {
  const needsCtts = track.compositionTimeOffsetTable.length > 1 || track.compositionTimeOffsetTable.some((x) => x.sampleCompositionTimeOffset !== 0);
  return box("stbl", null, [
    stsd(track),
    stts(track),
    stss(track),
    stsc(track),
    stsz(track),
    stco(track),
    needsCtts ? ctts(track) : null
  ]);
};
var stsd = (track) => fullBox("stsd", 0, 0, [
  u32(1)
  // Entry count
], [
  track.info.type === "video" ? videoSampleDescription(
    VIDEO_CODEC_TO_BOX_NAME[track.info.codec],
    track
  ) : soundSampleDescription(
    AUDIO_CODEC_TO_BOX_NAME[track.info.codec],
    track
  )
]);
var videoSampleDescription = (compressionType, track) => box(compressionType, [
  Array(6).fill(0),
  // Reserved
  u16(1),
  // Data reference index
  u16(0),
  // Pre-defined
  u16(0),
  // Reserved
  Array(12).fill(0),
  // Pre-defined
  u16(track.info.width),
  // Width
  u16(track.info.height),
  // Height
  u32(4718592),
  // Horizontal resolution
  u32(4718592),
  // Vertical resolution
  u32(0),
  // Reserved
  u16(1),
  // Frame count
  Array(32).fill(0),
  // Compressor name
  u16(24),
  // Depth
  i16(65535)
  // Pre-defined
], [
  VIDEO_CODEC_TO_CONFIGURATION_BOX[track.info.codec](track),
  track.info.decoderConfig.colorSpace ? colr(track) : null
]);
var COLOR_PRIMARIES_MAP = {
  "bt709": 1,
  // ITU-R BT.709
  "bt470bg": 5,
  // ITU-R BT.470BG
  "smpte170m": 6
  // ITU-R BT.601 525 - SMPTE 170M
};
var TRANSFER_CHARACTERISTICS_MAP = {
  "bt709": 1,
  // ITU-R BT.709
  "smpte170m": 6,
  // SMPTE 170M
  "iec61966-2-1": 13
  // IEC 61966-2-1
};
var MATRIX_COEFFICIENTS_MAP = {
  "rgb": 0,
  // Identity
  "bt709": 1,
  // ITU-R BT.709
  "bt470bg": 5,
  // ITU-R BT.470BG
  "smpte170m": 6
  // SMPTE 170M
};
var colr = (track) => box("colr", [
  ascii("nclx"),
  // Colour type
  u16(COLOR_PRIMARIES_MAP[track.info.decoderConfig.colorSpace.primaries]),
  // Colour primaries
  u16(TRANSFER_CHARACTERISTICS_MAP[track.info.decoderConfig.colorSpace.transfer]),
  // Transfer characteristics
  u16(MATRIX_COEFFICIENTS_MAP[track.info.decoderConfig.colorSpace.matrix]),
  // Matrix coefficients
  u8((track.info.decoderConfig.colorSpace.fullRange ? 1 : 0) << 7)
  // Full range flag
]);
var avcC = (track) => track.info.decoderConfig && box("avcC", [
  // For AVC, description is an AVCDecoderConfigurationRecord, so nothing else to do here
  ...new Uint8Array(track.info.decoderConfig.description)
]);
var hvcC = (track) => track.info.decoderConfig && box("hvcC", [
  // For HEVC, description is a HEVCDecoderConfigurationRecord, so nothing else to do here
  ...new Uint8Array(track.info.decoderConfig.description)
]);
var vpcC = (track) => {
  if (!track.info.decoderConfig) {
    return null;
  }
  let decoderConfig = track.info.decoderConfig;
  if (!decoderConfig.colorSpace) {
    throw new Error(`'colorSpace' is required in the decoder config for VP9.`);
  }
  let parts = decoderConfig.codec.split(".");
  let profile = Number(parts[1]);
  let level = Number(parts[2]);
  let bitDepth = Number(parts[3]);
  let chromaSubsampling = 0;
  let thirdByte = (bitDepth << 4) + (chromaSubsampling << 1) + Number(decoderConfig.colorSpace.fullRange);
  let colourPrimaries = 2;
  let transferCharacteristics = 2;
  let matrixCoefficients = 2;
  return fullBox("vpcC", 1, 0, [
    u8(profile),
    // Profile
    u8(level),
    // Level
    u8(thirdByte),
    // Bit depth, chroma subsampling, full range
    u8(colourPrimaries),
    // Colour primaries
    u8(transferCharacteristics),
    // Transfer characteristics
    u8(matrixCoefficients),
    // Matrix coefficients
    u16(0)
    // Codec initialization data size
  ]);
};
var av1C = () => {
  let marker = 1;
  let version = 1;
  let firstByte = (marker << 7) + version;
  return box("av1C", [
    firstByte,
    0,
    0,
    0
  ]);
};
var soundSampleDescription = (compressionType, track) => box(compressionType, [
  Array(6).fill(0),
  // Reserved
  u16(1),
  // Data reference index
  u16(0),
  // Version
  u16(0),
  // Revision level
  u32(0),
  // Vendor
  u16(track.info.numberOfChannels),
  // Number of channels
  u16(16),
  // Sample size (bits)
  u16(0),
  // Compression ID
  u16(0),
  // Packet size
  fixed_16_16(track.info.sampleRate)
  // Sample rate
], [
  AUDIO_CODEC_TO_CONFIGURATION_BOX[track.info.codec](track)
]);
var esds = (track) => {
  let description = new Uint8Array(track.info.decoderConfig.description);
  return fullBox("esds", 0, 0, [
    // https://stackoverflow.com/a/54803118
    u32(58753152),
    // TAG(3) = Object Descriptor ([2])
    u8(32 + description.byteLength),
    // length of this OD (which includes the next 2 tags)
    u16(1),
    // ES_ID = 1
    u8(0),
    // flags etc = 0
    u32(75530368),
    // TAG(4) = ES Descriptor ([2]) embedded in above OD
    u8(18 + description.byteLength),
    // length of this ESD
    u8(64),
    // MPEG-4 Audio
    u8(21),
    // stream type(6bits)=5 audio, flags(2bits)=1
    u24(0),
    // 24bit buffer size
    u32(130071),
    // max bitrate
    u32(130071),
    // avg bitrate
    u32(92307584),
    // TAG(5) = ASC ([2],[3]) embedded in above OD
    u8(description.byteLength),
    // length
    ...description,
    u32(109084800),
    // TAG(6)
    u8(1),
    // length
    u8(2)
    // data
  ]);
};
var dOps = (track) => {
  let preskip = 3840;
  let gain = 0;
  const description = track.info.decoderConfig?.description;
  if (description) {
    if (description.byteLength < 18) {
      throw new TypeError("Invalid decoder description provided for Opus; must be at least 18 bytes long.");
    }
    const view2 = ArrayBuffer.isView(description) ? new DataView(description.buffer, description.byteOffset, description.byteLength) : new DataView(description);
    preskip = view2.getUint16(10, true);
    gain = view2.getInt16(14, true);
  }
  return box("dOps", [
    u8(0),
    // Version
    u8(track.info.numberOfChannels),
    // OutputChannelCount
    u16(preskip),
    u32(track.info.sampleRate),
    // InputSampleRate
    fixed_8_8(gain),
    // OutputGain
    u8(0)
    // ChannelMappingFamily
  ]);
};
var stts = (track) => {
  return fullBox("stts", 0, 0, [
    u32(track.timeToSampleTable.length),
    // Number of entries
    track.timeToSampleTable.map((x) => [
      // Time-to-sample table
      u32(x.sampleCount),
      // Sample count
      u32(x.sampleDelta)
      // Sample duration
    ])
  ]);
};
var stss = (track) => {
  if (track.samples.every((x) => x.type === "key"))
    return null;
  let keySamples = [...track.samples.entries()].filter(([, sample]) => sample.type === "key");
  return fullBox("stss", 0, 0, [
    u32(keySamples.length),
    // Number of entries
    keySamples.map(([index]) => u32(index + 1))
    // Sync sample table
  ]);
};
var stsc = (track) => {
  return fullBox("stsc", 0, 0, [
    u32(track.compactlyCodedChunkTable.length),
    // Number of entries
    track.compactlyCodedChunkTable.map((x) => [
      // Sample-to-chunk table
      u32(x.firstChunk),
      // First chunk
      u32(x.samplesPerChunk),
      // Samples per chunk
      u32(1)
      // Sample description index
    ])
  ]);
};
var stsz = (track) => fullBox("stsz", 0, 0, [
  u32(0),
  // Sample size (0 means non-constant size)
  u32(track.samples.length),
  // Number of entries
  track.samples.map((x) => u32(x.size))
  // Sample size table
]);
var stco = (track) => {
  if (track.finalizedChunks.length > 0 && last(track.finalizedChunks).offset >= 2 ** 32) {
    return fullBox("co64", 0, 0, [
      u32(track.finalizedChunks.length),
      // Number of entries
      track.finalizedChunks.map((x) => u64(x.offset))
      // Chunk offset table
    ]);
  }
  return fullBox("stco", 0, 0, [
    u32(track.finalizedChunks.length),
    // Number of entries
    track.finalizedChunks.map((x) => u32(x.offset))
    // Chunk offset table
  ]);
};
var ctts = (track) => {
  return fullBox("ctts", 0, 0, [
    u32(track.compositionTimeOffsetTable.length),
    // Number of entries
    track.compositionTimeOffsetTable.map((x) => [
      // Time-to-sample table
      u32(x.sampleCount),
      // Sample count
      u32(x.sampleCompositionTimeOffset)
      // Sample offset
    ])
  ]);
};
var mvex = (tracks) => {
  return box("mvex", null, tracks.map(trex));
};
var trex = (track) => {
  return fullBox("trex", 0, 0, [
    u32(track.id),
    // Track ID
    u32(1),
    // Default sample description index
    u32(0),
    // Default sample duration
    u32(0),
    // Default sample size
    u32(0)
    // Default sample flags
  ]);
};
var moof = (sequenceNumber, tracks) => {
  return box("moof", null, [
    mfhd(sequenceNumber),
    ...tracks.map(traf)
  ]);
};
var mfhd = (sequenceNumber) => {
  return fullBox("mfhd", 0, 0, [
    u32(sequenceNumber)
    // Sequence number
  ]);
};
var fragmentSampleFlags = (sample) => {
  let byte1 = 0;
  let byte2 = 0;
  let byte3 = 0;
  let byte4 = 0;
  let sampleIsDifferenceSample = sample.type === "delta";
  byte2 |= +sampleIsDifferenceSample;
  if (sampleIsDifferenceSample) {
    byte1 |= 1;
  } else {
    byte1 |= 2;
  }
  return byte1 << 24 | byte2 << 16 | byte3 << 8 | byte4;
};
var traf = (track) => {
  return box("traf", null, [
    tfhd(track),
    tfdt(track),
    trun(track)
  ]);
};
var tfhd = (track) => {
  let tfFlags = 0;
  tfFlags |= 8;
  tfFlags |= 16;
  tfFlags |= 32;
  tfFlags |= 131072;
  let referenceSample = track.currentChunk.samples[1] ?? track.currentChunk.samples[0];
  let referenceSampleInfo = {
    duration: referenceSample.timescaleUnitsToNextSample,
    size: referenceSample.size,
    flags: fragmentSampleFlags(referenceSample)
  };
  return fullBox("tfhd", 0, tfFlags, [
    u32(track.id),
    // Track ID
    u32(referenceSampleInfo.duration),
    // Default sample duration
    u32(referenceSampleInfo.size),
    // Default sample size
    u32(referenceSampleInfo.flags)
    // Default sample flags
  ]);
};
var tfdt = (track) => {
  return fullBox("tfdt", 1, 0, [
    u64(intoTimescale(track.currentChunk.startTimestamp, track.timescale))
    // Base Media Decode Time
  ]);
};
var trun = (track) => {
  let allSampleDurations = track.currentChunk.samples.map((x) => x.timescaleUnitsToNextSample);
  let allSampleSizes = track.currentChunk.samples.map((x) => x.size);
  let allSampleFlags = track.currentChunk.samples.map(fragmentSampleFlags);
  let allSampleCompositionTimeOffsets = track.currentChunk.samples.map((x) => intoTimescale(x.presentationTimestamp - x.decodeTimestamp, track.timescale));
  let uniqueSampleDurations = new Set(allSampleDurations);
  let uniqueSampleSizes = new Set(allSampleSizes);
  let uniqueSampleFlags = new Set(allSampleFlags);
  let uniqueSampleCompositionTimeOffsets = new Set(allSampleCompositionTimeOffsets);
  let firstSampleFlagsPresent = uniqueSampleFlags.size === 2 && allSampleFlags[0] !== allSampleFlags[1];
  let sampleDurationPresent = uniqueSampleDurations.size > 1;
  let sampleSizePresent = uniqueSampleSizes.size > 1;
  let sampleFlagsPresent = !firstSampleFlagsPresent && uniqueSampleFlags.size > 1;
  let sampleCompositionTimeOffsetsPresent = uniqueSampleCompositionTimeOffsets.size > 1 || [...uniqueSampleCompositionTimeOffsets].some((x) => x !== 0);
  let flags = 0;
  flags |= 1;
  flags |= 4 * +firstSampleFlagsPresent;
  flags |= 256 * +sampleDurationPresent;
  flags |= 512 * +sampleSizePresent;
  flags |= 1024 * +sampleFlagsPresent;
  flags |= 2048 * +sampleCompositionTimeOffsetsPresent;
  return fullBox("trun", 1, flags, [
    u32(track.currentChunk.samples.length),
    // Sample count
    u32(track.currentChunk.offset - track.currentChunk.moofOffset || 0),
    // Data offset
    firstSampleFlagsPresent ? u32(allSampleFlags[0]) : [],
    track.currentChunk.samples.map((_, i) => [
      sampleDurationPresent ? u32(allSampleDurations[i]) : [],
      // Sample duration
      sampleSizePresent ? u32(allSampleSizes[i]) : [],
      // Sample size
      sampleFlagsPresent ? u32(allSampleFlags[i]) : [],
      // Sample flags
      // Sample composition time offsets
      sampleCompositionTimeOffsetsPresent ? i32(allSampleCompositionTimeOffsets[i]) : []
    ])
  ]);
};
var mfra = (tracks) => {
  return box("mfra", null, [
    ...tracks.map(tfra),
    mfro()
  ]);
};
var tfra = (track, trackIndex) => {
  let version = 1;
  return fullBox("tfra", version, 0, [
    u32(track.id),
    // Track ID
    u32(63),
    // This specifies that traf number, trun number and sample number are 32-bit ints
    u32(track.finalizedChunks.length),
    // Number of entries
    track.finalizedChunks.map((chunk) => [
      u64(intoTimescale(chunk.startTimestamp, track.timescale)),
      // Time
      u64(chunk.moofOffset),
      // moof offset
      u32(trackIndex + 1),
      // traf number
      u32(1),
      // trun number
      u32(1)
      // Sample number
    ])
  ]);
};
var mfro = () => {
  return fullBox("mfro", 0, 0, [
    // This value needs to be overwritten manually from the outside, where the actual size of the enclosing mfra box
    // is known
    u32(0)
    // Size
  ]);
};
var VIDEO_CODEC_TO_BOX_NAME = {
  "avc": "avc1",
  "hevc": "hvc1",
  "vp9": "vp09",
  "av1": "av01"
};
var VIDEO_CODEC_TO_CONFIGURATION_BOX = {
  "avc": avcC,
  "hevc": hvcC,
  "vp9": vpcC,
  "av1": av1C
};
var AUDIO_CODEC_TO_BOX_NAME = {
  "aac": "mp4a",
  "opus": "Opus"
};
var AUDIO_CODEC_TO_CONFIGURATION_BOX = {
  "aac": esds,
  "opus": dOps
};

// src/target.ts
var isTarget = Symbol("isTarget");
var Target = class {
};
isTarget;
var ArrayBufferTarget = class extends Target {
  constructor() {
    super(...arguments);
    this.buffer = null;
  }
};
var StreamTarget = class extends Target {
  constructor(options) {
    super();
    this.options = options;
    if (typeof options !== "object") {
      throw new TypeError("StreamTarget requires an options object to be passed to its constructor.");
    }
    if (options.onData) {
      if (typeof options.onData !== "function") {
        throw new TypeError("options.onData, when provided, must be a function.");
      }
      if (options.onData.length < 2) {
        throw new TypeError(
          "options.onData, when provided, must be a function that takes in at least two arguments (data and position). Ignoring the position argument, which specifies the byte offset at which the data is to be written, can lead to broken outputs."
        );
      }
    }
    if (options.chunked !== void 0 && typeof options.chunked !== "boolean") {
      throw new TypeError("options.chunked, when provided, must be a boolean.");
    }
    if (options.chunkSize !== void 0 && (!Number.isInteger(options.chunkSize) || options.chunkSize < 1024)) {
      throw new TypeError("options.chunkSize, when provided, must be an integer and not smaller than 1024.");
    }
  }
};
var FileSystemWritableFileStreamTarget = class extends Target {
  constructor(stream, options) {
    super();
    this.stream = stream;
    this.options = options;
    if (!(stream instanceof FileSystemWritableFileStream)) {
      throw new TypeError("FileSystemWritableFileStreamTarget requires a FileSystemWritableFileStream instance.");
    }
    if (options !== void 0 && typeof options !== "object") {
      throw new TypeError("FileSystemWritableFileStreamTarget's options, when provided, must be an object.");
    }
    if (options) {
      if (options.chunkSize !== void 0 && (!Number.isInteger(options.chunkSize) || options.chunkSize <= 0)) {
        throw new TypeError("options.chunkSize, when provided, must be a positive integer");
      }
    }
  }
};

// src/writer.ts
var _helper, _helperView;
var Writer = class {
  constructor() {
    this.pos = 0;
    __privateAdd(this, _helper, new Uint8Array(8));
    __privateAdd(this, _helperView, new DataView(__privateGet(this, _helper).buffer));
    /**
     * Stores the position from the start of the file to where boxes elements have been written. This is used to
     * rewrite/edit elements that were already added before, and to measure sizes of things.
     */
    this.offsets = /* @__PURE__ */ new WeakMap();
  }
  /** Sets the current position for future writes to a new one. */
  seek(newPos) {
    this.pos = newPos;
  }
  writeU32(value) {
    __privateGet(this, _helperView).setUint32(0, value, false);
    this.write(__privateGet(this, _helper).subarray(0, 4));
  }
  writeU64(value) {
    __privateGet(this, _helperView).setUint32(0, Math.floor(value / 2 ** 32), false);
    __privateGet(this, _helperView).setUint32(4, value, false);
    this.write(__privateGet(this, _helper).subarray(0, 8));
  }
  writeAscii(text) {
    for (let i = 0; i < text.length; i++) {
      __privateGet(this, _helperView).setUint8(i % 8, text.charCodeAt(i));
      if (i % 8 === 7)
        this.write(__privateGet(this, _helper));
    }
    if (text.length % 8 !== 0) {
      this.write(__privateGet(this, _helper).subarray(0, text.length % 8));
    }
  }
  writeBox(box2) {
    this.offsets.set(box2, this.pos);
    if (box2.contents && !box2.children) {
      this.writeBoxHeader(box2, box2.size ?? box2.contents.byteLength + 8);
      this.write(box2.contents);
    } else {
      let startPos = this.pos;
      this.writeBoxHeader(box2, 0);
      if (box2.contents)
        this.write(box2.contents);
      if (box2.children) {
        for (let child of box2.children)
          if (child)
            this.writeBox(child);
      }
      let endPos = this.pos;
      let size = box2.size ?? endPos - startPos;
      this.seek(startPos);
      this.writeBoxHeader(box2, size);
      this.seek(endPos);
    }
  }
  writeBoxHeader(box2, size) {
    this.writeU32(box2.largeSize ? 1 : size);
    this.writeAscii(box2.type);
    if (box2.largeSize)
      this.writeU64(size);
  }
  measureBoxHeader(box2) {
    return 8 + (box2.largeSize ? 8 : 0);
  }
  patchBox(box2) {
    let endPos = this.pos;
    this.seek(this.offsets.get(box2));
    this.writeBox(box2);
    this.seek(endPos);
  }
  measureBox(box2) {
    if (box2.contents && !box2.children) {
      let headerSize = this.measureBoxHeader(box2);
      return headerSize + box2.contents.byteLength;
    } else {
      let result = this.measureBoxHeader(box2);
      if (box2.contents)
        result += box2.contents.byteLength;
      if (box2.children) {
        for (let child of box2.children)
          if (child)
            result += this.measureBox(child);
      }
      return result;
    }
  }
};
_helper = new WeakMap();
_helperView = new WeakMap();
var _target, _buffer, _bytes, _maxPos, _ensureSize, ensureSize_fn;
var ArrayBufferTargetWriter = class extends Writer {
  constructor(target) {
    super();
    __privateAdd(this, _ensureSize);
    __privateAdd(this, _target, void 0);
    __privateAdd(this, _buffer, new ArrayBuffer(2 ** 16));
    __privateAdd(this, _bytes, new Uint8Array(__privateGet(this, _buffer)));
    __privateAdd(this, _maxPos, 0);
    __privateSet(this, _target, target);
  }
  write(data) {
    __privateMethod(this, _ensureSize, ensureSize_fn).call(this, this.pos + data.byteLength);
    __privateGet(this, _bytes).set(data, this.pos);
    this.pos += data.byteLength;
    __privateSet(this, _maxPos, Math.max(__privateGet(this, _maxPos), this.pos));
  }
  finalize() {
    __privateMethod(this, _ensureSize, ensureSize_fn).call(this, this.pos);
    __privateGet(this, _target).buffer = __privateGet(this, _buffer).slice(0, Math.max(__privateGet(this, _maxPos), this.pos));
  }
};
_target = new WeakMap();
_buffer = new WeakMap();
_bytes = new WeakMap();
_maxPos = new WeakMap();
_ensureSize = new WeakSet();
ensureSize_fn = function(size) {
  let newLength = __privateGet(this, _buffer).byteLength;
  while (newLength < size)
    newLength *= 2;
  if (newLength === __privateGet(this, _buffer).byteLength)
    return;
  let newBuffer = new ArrayBuffer(newLength);
  let newBytes = new Uint8Array(newBuffer);
  newBytes.set(__privateGet(this, _bytes), 0);
  __privateSet(this, _buffer, newBuffer);
  __privateSet(this, _bytes, newBytes);
};
var DEFAULT_CHUNK_SIZE = 2 ** 24;
var MAX_CHUNKS_AT_ONCE = 2;
var _target2, _sections, _chunked, _chunkSize, _chunks, _writeDataIntoChunks, writeDataIntoChunks_fn, _insertSectionIntoChunk, insertSectionIntoChunk_fn, _createChunk, createChunk_fn, _flushChunks, flushChunks_fn;
var StreamTargetWriter = class extends Writer {
  constructor(target) {
    super();
    __privateAdd(this, _writeDataIntoChunks);
    __privateAdd(this, _insertSectionIntoChunk);
    __privateAdd(this, _createChunk);
    __privateAdd(this, _flushChunks);
    __privateAdd(this, _target2, void 0);
    __privateAdd(this, _sections, []);
    __privateAdd(this, _chunked, void 0);
    __privateAdd(this, _chunkSize, void 0);
    /**
     * The data is divided up into fixed-size chunks, whose contents are first filled in RAM and then flushed out.
     * A chunk is flushed if all of its contents have been written.
     */
    __privateAdd(this, _chunks, []);
    __privateSet(this, _target2, target);
    __privateSet(this, _chunked, target.options?.chunked ?? false);
    __privateSet(this, _chunkSize, target.options?.chunkSize ?? DEFAULT_CHUNK_SIZE);
  }
  write(data) {
    __privateGet(this, _sections).push({
      data: data.slice(),
      start: this.pos
    });
    this.pos += data.byteLength;
  }
  flush() {
    if (__privateGet(this, _sections).length === 0)
      return;
    let chunks = [];
    let sorted = [...__privateGet(this, _sections)].sort((a, b) => a.start - b.start);
    chunks.push({
      start: sorted[0].start,
      size: sorted[0].data.byteLength
    });
    for (let i = 1; i < sorted.length; i++) {
      let lastChunk = chunks[chunks.length - 1];
      let section = sorted[i];
      if (section.start <= lastChunk.start + lastChunk.size) {
        lastChunk.size = Math.max(lastChunk.size, section.start + section.data.byteLength - lastChunk.start);
      } else {
        chunks.push({
          start: section.start,
          size: section.data.byteLength
        });
      }
    }
    for (let chunk of chunks) {
      chunk.data = new Uint8Array(chunk.size);
      for (let section of __privateGet(this, _sections)) {
        if (chunk.start <= section.start && section.start < chunk.start + chunk.size) {
          chunk.data.set(section.data, section.start - chunk.start);
        }
      }
      if (__privateGet(this, _chunked)) {
        __privateMethod(this, _writeDataIntoChunks, writeDataIntoChunks_fn).call(this, chunk.data, chunk.start);
        __privateMethod(this, _flushChunks, flushChunks_fn).call(this);
      } else {
        __privateGet(this, _target2).options.onData?.(chunk.data, chunk.start);
      }
    }
    __privateGet(this, _sections).length = 0;
  }
  finalize() {
    if (__privateGet(this, _chunked)) {
      __privateMethod(this, _flushChunks, flushChunks_fn).call(this, true);
    }
  }
};
_target2 = new WeakMap();
_sections = new WeakMap();
_chunked = new WeakMap();
_chunkSize = new WeakMap();
_chunks = new WeakMap();
_writeDataIntoChunks = new WeakSet();
writeDataIntoChunks_fn = function(data, position) {
  let chunkIndex = __privateGet(this, _chunks).findIndex((x) => x.start <= position && position < x.start + __privateGet(this, _chunkSize));
  if (chunkIndex === -1)
    chunkIndex = __privateMethod(this, _createChunk, createChunk_fn).call(this, position);
  let chunk = __privateGet(this, _chunks)[chunkIndex];
  let relativePosition = position - chunk.start;
  let toWrite = data.subarray(0, Math.min(__privateGet(this, _chunkSize) - relativePosition, data.byteLength));
  chunk.data.set(toWrite, relativePosition);
  let section = {
    start: relativePosition,
    end: relativePosition + toWrite.byteLength
  };
  __privateMethod(this, _insertSectionIntoChunk, insertSectionIntoChunk_fn).call(this, chunk, section);
  if (chunk.written[0].start === 0 && chunk.written[0].end === __privateGet(this, _chunkSize)) {
    chunk.shouldFlush = true;
  }
  if (__privateGet(this, _chunks).length > MAX_CHUNKS_AT_ONCE) {
    for (let i = 0; i < __privateGet(this, _chunks).length - 1; i++) {
      __privateGet(this, _chunks)[i].shouldFlush = true;
    }
    __privateMethod(this, _flushChunks, flushChunks_fn).call(this);
  }
  if (toWrite.byteLength < data.byteLength) {
    __privateMethod(this, _writeDataIntoChunks, writeDataIntoChunks_fn).call(this, data.subarray(toWrite.byteLength), position + toWrite.byteLength);
  }
};
_insertSectionIntoChunk = new WeakSet();
insertSectionIntoChunk_fn = function(chunk, section) {
  let low = 0;
  let high = chunk.written.length - 1;
  let index = -1;
  while (low <= high) {
    let mid = Math.floor(low + (high - low + 1) / 2);
    if (chunk.written[mid].start <= section.start) {
      low = mid + 1;
      index = mid;
    } else {
      high = mid - 1;
    }
  }
  chunk.written.splice(index + 1, 0, section);
  if (index === -1 || chunk.written[index].end < section.start)
    index++;
  while (index < chunk.written.length - 1 && chunk.written[index].end >= chunk.written[index + 1].start) {
    chunk.written[index].end = Math.max(chunk.written[index].end, chunk.written[index + 1].end);
    chunk.written.splice(index + 1, 1);
  }
};
_createChunk = new WeakSet();
createChunk_fn = function(includesPosition) {
  let start = Math.floor(includesPosition / __privateGet(this, _chunkSize)) * __privateGet(this, _chunkSize);
  let chunk = {
    start,
    data: new Uint8Array(__privateGet(this, _chunkSize)),
    written: [],
    shouldFlush: false
  };
  __privateGet(this, _chunks).push(chunk);
  __privateGet(this, _chunks).sort((a, b) => a.start - b.start);
  return __privateGet(this, _chunks).indexOf(chunk);
};
_flushChunks = new WeakSet();
flushChunks_fn = function(force = false) {
  for (let i = 0; i < __privateGet(this, _chunks).length; i++) {
    let chunk = __privateGet(this, _chunks)[i];
    if (!chunk.shouldFlush && !force)
      continue;
    for (let section of chunk.written) {
      __privateGet(this, _target2).options.onData?.(
        chunk.data.subarray(section.start, section.end),
        chunk.start + section.start
      );
    }
    __privateGet(this, _chunks).splice(i--, 1);
  }
};
var FileSystemWritableFileStreamTargetWriter = class extends StreamTargetWriter {
  constructor(target) {
    super(new StreamTarget({
      onData: (data, position) => target.stream.write({
        type: "write",
        data,
        position
      }),
      chunked: true,
      chunkSize: target.options?.chunkSize
    }));
  }
};

// src/muxer.ts
var GLOBAL_TIMESCALE = 1e3;
var SUPPORTED_VIDEO_CODECS = ["avc", "hevc", "vp9", "av1"];
var SUPPORTED_AUDIO_CODECS = ["aac", "opus"];
var TIMESTAMP_OFFSET = 2082844800;
var FIRST_TIMESTAMP_BEHAVIORS = ["strict", "offset", "cross-track-offset"];
var _options, _writer, _ftypSize, _mdat, _videoTrack, _audioTrack, _creationTime, _finalizedChunks, _nextFragmentNumber, _videoSampleQueue, _audioSampleQueue, _finalized, _validateOptions, validateOptions_fn, _writeHeader, writeHeader_fn, _computeMoovSizeUpperBound, computeMoovSizeUpperBound_fn, _prepareTracks, prepareTracks_fn, _generateMpeg4AudioSpecificConfig, generateMpeg4AudioSpecificConfig_fn, _createSampleForTrack, createSampleForTrack_fn, _addSampleToTrack, addSampleToTrack_fn, _validateTimestamp, validateTimestamp_fn, _finalizeCurrentChunk, finalizeCurrentChunk_fn, _finalizeFragment, finalizeFragment_fn, _maybeFlushStreamingTargetWriter, maybeFlushStreamingTargetWriter_fn, _ensureNotFinalized, ensureNotFinalized_fn;
var Muxer = class {
  constructor(options) {
    __privateAdd(this, _validateOptions);
    __privateAdd(this, _writeHeader);
    __privateAdd(this, _computeMoovSizeUpperBound);
    __privateAdd(this, _prepareTracks);
    // https://wiki.multimedia.cx/index.php/MPEG-4_Audio
    __privateAdd(this, _generateMpeg4AudioSpecificConfig);
    __privateAdd(this, _createSampleForTrack);
    __privateAdd(this, _addSampleToTrack);
    __privateAdd(this, _validateTimestamp);
    __privateAdd(this, _finalizeCurrentChunk);
    __privateAdd(this, _finalizeFragment);
    __privateAdd(this, _maybeFlushStreamingTargetWriter);
    __privateAdd(this, _ensureNotFinalized);
    __privateAdd(this, _options, void 0);
    __privateAdd(this, _writer, void 0);
    __privateAdd(this, _ftypSize, void 0);
    __privateAdd(this, _mdat, void 0);
    __privateAdd(this, _videoTrack, null);
    __privateAdd(this, _audioTrack, null);
    __privateAdd(this, _creationTime, Math.floor(Date.now() / 1e3) + TIMESTAMP_OFFSET);
    __privateAdd(this, _finalizedChunks, []);
    // Fields for fragmented MP4:
    __privateAdd(this, _nextFragmentNumber, 1);
    __privateAdd(this, _videoSampleQueue, []);
    __privateAdd(this, _audioSampleQueue, []);
    __privateAdd(this, _finalized, false);
    __privateMethod(this, _validateOptions, validateOptions_fn).call(this, options);
    options.video = deepClone(options.video);
    options.audio = deepClone(options.audio);
    options.fastStart = deepClone(options.fastStart);
    this.target = options.target;
    __privateSet(this, _options, {
      firstTimestampBehavior: "strict",
      ...options
    });
    if (options.target instanceof ArrayBufferTarget) {
      __privateSet(this, _writer, new ArrayBufferTargetWriter(options.target));
    } else if (options.target instanceof StreamTarget) {
      __privateSet(this, _writer, new StreamTargetWriter(options.target));
    } else if (options.target instanceof FileSystemWritableFileStreamTarget) {
      __privateSet(this, _writer, new FileSystemWritableFileStreamTargetWriter(options.target));
    } else {
      throw new Error(`Invalid target: ${options.target}`);
    }
    __privateMethod(this, _prepareTracks, prepareTracks_fn).call(this);
    __privateMethod(this, _writeHeader, writeHeader_fn).call(this);
  }
  addVideoChunk(sample, meta, timestamp, compositionTimeOffset) {
    if (!(sample instanceof EncodedVideoChunk)) {
      throw new TypeError("addVideoChunk's first argument (sample) must be of type EncodedVideoChunk.");
    }
    if (meta && typeof meta !== "object") {
      throw new TypeError("addVideoChunk's second argument (meta), when provided, must be an object.");
    }
    if (timestamp !== void 0 && (!Number.isFinite(timestamp) || timestamp < 0)) {
      throw new TypeError(
        "addVideoChunk's third argument (timestamp), when provided, must be a non-negative real number."
      );
    }
    if (compositionTimeOffset !== void 0 && !Number.isFinite(compositionTimeOffset)) {
      throw new TypeError(
        "addVideoChunk's fourth argument (compositionTimeOffset), when provided, must be a real number."
      );
    }
    let data = new Uint8Array(sample.byteLength);
    sample.copyTo(data);
    this.addVideoChunkRaw(
      data,
      sample.type,
      timestamp ?? sample.timestamp,
      sample.duration,
      meta,
      compositionTimeOffset
    );
  }
  addVideoChunkRaw(data, type, timestamp, duration, meta, compositionTimeOffset) {
    if (!(data instanceof Uint8Array)) {
      throw new TypeError("addVideoChunkRaw's first argument (data) must be an instance of Uint8Array.");
    }
    if (type !== "key" && type !== "delta") {
      throw new TypeError("addVideoChunkRaw's second argument (type) must be either 'key' or 'delta'.");
    }
    if (!Number.isFinite(timestamp) || timestamp < 0) {
      throw new TypeError("addVideoChunkRaw's third argument (timestamp) must be a non-negative real number.");
    }
    if (!Number.isFinite(duration) || duration < 0) {
      throw new TypeError("addVideoChunkRaw's fourth argument (duration) must be a non-negative real number.");
    }
    if (meta && typeof meta !== "object") {
      throw new TypeError("addVideoChunkRaw's fifth argument (meta), when provided, must be an object.");
    }
    if (compositionTimeOffset !== void 0 && !Number.isFinite(compositionTimeOffset)) {
      throw new TypeError(
        "addVideoChunkRaw's sixth argument (compositionTimeOffset), when provided, must be a real number."
      );
    }
    __privateMethod(this, _ensureNotFinalized, ensureNotFinalized_fn).call(this);
    if (!__privateGet(this, _options).video)
      throw new Error("No video track declared.");
    if (typeof __privateGet(this, _options).fastStart === "object" && __privateGet(this, _videoTrack).samples.length === __privateGet(this, _options).fastStart.expectedVideoChunks) {
      throw new Error(`Cannot add more video chunks than specified in 'fastStart' (${__privateGet(this, _options).fastStart.expectedVideoChunks}).`);
    }
    let videoSample = __privateMethod(this, _createSampleForTrack, createSampleForTrack_fn).call(this, __privateGet(this, _videoTrack), data, type, timestamp, duration, meta, compositionTimeOffset);
    if (__privateGet(this, _options).fastStart === "fragmented" && __privateGet(this, _audioTrack)) {
      while (__privateGet(this, _audioSampleQueue).length > 0 && __privateGet(this, _audioSampleQueue)[0].decodeTimestamp <= videoSample.decodeTimestamp) {
        let audioSample = __privateGet(this, _audioSampleQueue).shift();
        __privateMethod(this, _addSampleToTrack, addSampleToTrack_fn).call(this, __privateGet(this, _audioTrack), audioSample);
      }
      if (videoSample.decodeTimestamp <= __privateGet(this, _audioTrack).lastDecodeTimestamp) {
        __privateMethod(this, _addSampleToTrack, addSampleToTrack_fn).call(this, __privateGet(this, _videoTrack), videoSample);
      } else {
        __privateGet(this, _videoSampleQueue).push(videoSample);
      }
    } else {
      __privateMethod(this, _addSampleToTrack, addSampleToTrack_fn).call(this, __privateGet(this, _videoTrack), videoSample);
    }
  }
  addAudioChunk(sample, meta, timestamp) {
    if (!(sample instanceof EncodedAudioChunk)) {
      throw new TypeError("addAudioChunk's first argument (sample) must be of type EncodedAudioChunk.");
    }
    if (meta && typeof meta !== "object") {
      throw new TypeError("addAudioChunk's second argument (meta), when provided, must be an object.");
    }
    if (timestamp !== void 0 && (!Number.isFinite(timestamp) || timestamp < 0)) {
      throw new TypeError(
        "addAudioChunk's third argument (timestamp), when provided, must be a non-negative real number."
      );
    }
    let data = new Uint8Array(sample.byteLength);
    sample.copyTo(data);
    this.addAudioChunkRaw(data, sample.type, timestamp ?? sample.timestamp, sample.duration, meta);
  }
  addAudioChunkRaw(data, type, timestamp, duration, meta) {
    if (!(data instanceof Uint8Array)) {
      throw new TypeError("addAudioChunkRaw's first argument (data) must be an instance of Uint8Array.");
    }
    if (type !== "key" && type !== "delta") {
      throw new TypeError("addAudioChunkRaw's second argument (type) must be either 'key' or 'delta'.");
    }
    if (!Number.isFinite(timestamp) || timestamp < 0) {
      throw new TypeError("addAudioChunkRaw's third argument (timestamp) must be a non-negative real number.");
    }
    if (!Number.isFinite(duration) || duration < 0) {
      throw new TypeError("addAudioChunkRaw's fourth argument (duration) must be a non-negative real number.");
    }
    if (meta && typeof meta !== "object") {
      throw new TypeError("addAudioChunkRaw's fifth argument (meta), when provided, must be an object.");
    }
    __privateMethod(this, _ensureNotFinalized, ensureNotFinalized_fn).call(this);
    if (!__privateGet(this, _options).audio)
      throw new Error("No audio track declared.");
    if (typeof __privateGet(this, _options).fastStart === "object" && __privateGet(this, _audioTrack).samples.length === __privateGet(this, _options).fastStart.expectedAudioChunks) {
      throw new Error(`Cannot add more audio chunks than specified in 'fastStart' (${__privateGet(this, _options).fastStart.expectedAudioChunks}).`);
    }
    let audioSample = __privateMethod(this, _createSampleForTrack, createSampleForTrack_fn).call(this, __privateGet(this, _audioTrack), data, type, timestamp, duration, meta);
    if (__privateGet(this, _options).fastStart === "fragmented" && __privateGet(this, _videoTrack)) {
      while (__privateGet(this, _videoSampleQueue).length > 0 && __privateGet(this, _videoSampleQueue)[0].decodeTimestamp <= audioSample.decodeTimestamp) {
        let videoSample = __privateGet(this, _videoSampleQueue).shift();
        __privateMethod(this, _addSampleToTrack, addSampleToTrack_fn).call(this, __privateGet(this, _videoTrack), videoSample);
      }
      if (audioSample.decodeTimestamp <= __privateGet(this, _videoTrack).lastDecodeTimestamp) {
        __privateMethod(this, _addSampleToTrack, addSampleToTrack_fn).call(this, __privateGet(this, _audioTrack), audioSample);
      } else {
        __privateGet(this, _audioSampleQueue).push(audioSample);
      }
    } else {
      __privateMethod(this, _addSampleToTrack, addSampleToTrack_fn).call(this, __privateGet(this, _audioTrack), audioSample);
    }
  }
  /** Finalizes the file, making it ready for use. Must be called after all video and audio chunks have been added. */
  finalize() {
    if (__privateGet(this, _finalized)) {
      throw new Error("Cannot finalize a muxer more than once.");
    }
    if (__privateGet(this, _options).fastStart === "fragmented") {
      for (let videoSample of __privateGet(this, _videoSampleQueue))
        __privateMethod(this, _addSampleToTrack, addSampleToTrack_fn).call(this, __privateGet(this, _videoTrack), videoSample);
      for (let audioSample of __privateGet(this, _audioSampleQueue))
        __privateMethod(this, _addSampleToTrack, addSampleToTrack_fn).call(this, __privateGet(this, _audioTrack), audioSample);
      __privateMethod(this, _finalizeFragment, finalizeFragment_fn).call(this, false);
    } else {
      if (__privateGet(this, _videoTrack))
        __privateMethod(this, _finalizeCurrentChunk, finalizeCurrentChunk_fn).call(this, __privateGet(this, _videoTrack));
      if (__privateGet(this, _audioTrack))
        __privateMethod(this, _finalizeCurrentChunk, finalizeCurrentChunk_fn).call(this, __privateGet(this, _audioTrack));
    }
    let tracks = [__privateGet(this, _videoTrack), __privateGet(this, _audioTrack)].filter(Boolean);
    if (__privateGet(this, _options).fastStart === "in-memory") {
      let mdatSize;
      for (let i = 0; i < 2; i++) {
        let movieBox2 = moov(tracks, __privateGet(this, _creationTime));
        let movieBoxSize = __privateGet(this, _writer).measureBox(movieBox2);
        mdatSize = __privateGet(this, _writer).measureBox(__privateGet(this, _mdat));
        let currentChunkPos = __privateGet(this, _writer).pos + movieBoxSize + mdatSize;
        for (let chunk of __privateGet(this, _finalizedChunks)) {
          chunk.offset = currentChunkPos;
          for (let { data } of chunk.samples) {
            currentChunkPos += data.byteLength;
            mdatSize += data.byteLength;
          }
        }
        if (currentChunkPos < 2 ** 32)
          break;
        if (mdatSize >= 2 ** 32)
          __privateGet(this, _mdat).largeSize = true;
      }
      let movieBox = moov(tracks, __privateGet(this, _creationTime));
      __privateGet(this, _writer).writeBox(movieBox);
      __privateGet(this, _mdat).size = mdatSize;
      __privateGet(this, _writer).writeBox(__privateGet(this, _mdat));
      for (let chunk of __privateGet(this, _finalizedChunks)) {
        for (let sample of chunk.samples) {
          __privateGet(this, _writer).write(sample.data);
          sample.data = null;
        }
      }
    } else if (__privateGet(this, _options).fastStart === "fragmented") {
      let startPos = __privateGet(this, _writer).pos;
      let mfraBox = mfra(tracks);
      __privateGet(this, _writer).writeBox(mfraBox);
      let mfraBoxSize = __privateGet(this, _writer).pos - startPos;
      __privateGet(this, _writer).seek(__privateGet(this, _writer).pos - 4);
      __privateGet(this, _writer).writeU32(mfraBoxSize);
    } else {
      let mdatPos = __privateGet(this, _writer).offsets.get(__privateGet(this, _mdat));
      let mdatSize = __privateGet(this, _writer).pos - mdatPos;
      __privateGet(this, _mdat).size = mdatSize;
      __privateGet(this, _mdat).largeSize = mdatSize >= 2 ** 32;
      __privateGet(this, _writer).patchBox(__privateGet(this, _mdat));
      let movieBox = moov(tracks, __privateGet(this, _creationTime));
      if (typeof __privateGet(this, _options).fastStart === "object") {
        __privateGet(this, _writer).seek(__privateGet(this, _ftypSize));
        __privateGet(this, _writer).writeBox(movieBox);
        let remainingBytes = mdatPos - __privateGet(this, _writer).pos;
        __privateGet(this, _writer).writeBox(free(remainingBytes));
      } else {
        __privateGet(this, _writer).writeBox(movieBox);
      }
    }
    __privateMethod(this, _maybeFlushStreamingTargetWriter, maybeFlushStreamingTargetWriter_fn).call(this);
    __privateGet(this, _writer).finalize();
    __privateSet(this, _finalized, true);
  }
};
_options = new WeakMap();
_writer = new WeakMap();
_ftypSize = new WeakMap();
_mdat = new WeakMap();
_videoTrack = new WeakMap();
_audioTrack = new WeakMap();
_creationTime = new WeakMap();
_finalizedChunks = new WeakMap();
_nextFragmentNumber = new WeakMap();
_videoSampleQueue = new WeakMap();
_audioSampleQueue = new WeakMap();
_finalized = new WeakMap();
_validateOptions = new WeakSet();
validateOptions_fn = function(options) {
  if (typeof options !== "object") {
    throw new TypeError("The muxer requires an options object to be passed to its constructor.");
  }
  if (!(options.target instanceof Target)) {
    throw new TypeError("The target must be provided and an instance of Target.");
  }
  if (options.video) {
    if (!SUPPORTED_VIDEO_CODECS.includes(options.video.codec)) {
      throw new TypeError(`Unsupported video codec: ${options.video.codec}`);
    }
    if (!Number.isInteger(options.video.width) || options.video.width <= 0) {
      throw new TypeError(`Invalid video width: ${options.video.width}. Must be a positive integer.`);
    }
    if (!Number.isInteger(options.video.height) || options.video.height <= 0) {
      throw new TypeError(`Invalid video height: ${options.video.height}. Must be a positive integer.`);
    }
    const videoRotation = options.video.rotation;
    if (typeof videoRotation === "number" && ![0, 90, 180, 270].includes(videoRotation)) {
      throw new TypeError(`Invalid video rotation: ${videoRotation}. Has to be 0, 90, 180 or 270.`);
    } else if (Array.isArray(videoRotation) && (videoRotation.length !== 9 || videoRotation.some((value) => typeof value !== "number"))) {
      throw new TypeError(`Invalid video transformation matrix: ${videoRotation.join()}`);
    }
    if (options.video.frameRate !== void 0 && (!Number.isInteger(options.video.frameRate) || options.video.frameRate <= 0)) {
      throw new TypeError(
        `Invalid video frame rate: ${options.video.frameRate}. Must be a positive integer.`
      );
    }
  }
  if (options.audio) {
    if (!SUPPORTED_AUDIO_CODECS.includes(options.audio.codec)) {
      throw new TypeError(`Unsupported audio codec: ${options.audio.codec}`);
    }
    if (!Number.isInteger(options.audio.numberOfChannels) || options.audio.numberOfChannels <= 0) {
      throw new TypeError(
        `Invalid number of audio channels: ${options.audio.numberOfChannels}. Must be a positive integer.`
      );
    }
    if (!Number.isInteger(options.audio.sampleRate) || options.audio.sampleRate <= 0) {
      throw new TypeError(
        `Invalid audio sample rate: ${options.audio.sampleRate}. Must be a positive integer.`
      );
    }
  }
  if (options.firstTimestampBehavior && !FIRST_TIMESTAMP_BEHAVIORS.includes(options.firstTimestampBehavior)) {
    throw new TypeError(`Invalid first timestamp behavior: ${options.firstTimestampBehavior}`);
  }
  if (typeof options.fastStart === "object") {
    if (options.video) {
      if (options.fastStart.expectedVideoChunks === void 0) {
        throw new TypeError(`'fastStart' is an object but is missing property 'expectedVideoChunks'.`);
      } else if (!Number.isInteger(options.fastStart.expectedVideoChunks) || options.fastStart.expectedVideoChunks < 0) {
        throw new TypeError(`'expectedVideoChunks' must be a non-negative integer.`);
      }
    }
    if (options.audio) {
      if (options.fastStart.expectedAudioChunks === void 0) {
        throw new TypeError(`'fastStart' is an object but is missing property 'expectedAudioChunks'.`);
      } else if (!Number.isInteger(options.fastStart.expectedAudioChunks) || options.fastStart.expectedAudioChunks < 0) {
        throw new TypeError(`'expectedAudioChunks' must be a non-negative integer.`);
      }
    }
  } else if (![false, "in-memory", "fragmented"].includes(options.fastStart)) {
    throw new TypeError(`'fastStart' option must be false, 'in-memory', 'fragmented' or an object.`);
  }
  if (options.minFragmentDuration !== void 0 && (!Number.isFinite(options.minFragmentDuration) || options.minFragmentDuration < 0)) {
    throw new TypeError(`'minFragmentDuration' must be a non-negative number.`);
  }
};
_writeHeader = new WeakSet();
writeHeader_fn = function() {
  __privateGet(this, _writer).writeBox(ftyp({
    holdsAvc: __privateGet(this, _options).video?.codec === "avc",
    fragmented: __privateGet(this, _options).fastStart === "fragmented"
  }));
  __privateSet(this, _ftypSize, __privateGet(this, _writer).pos);
  if (__privateGet(this, _options).fastStart === "in-memory") {
    __privateSet(this, _mdat, mdat(false));
  } else if (__privateGet(this, _options).fastStart === "fragmented") {
  } else {
    if (typeof __privateGet(this, _options).fastStart === "object") {
      let moovSizeUpperBound = __privateMethod(this, _computeMoovSizeUpperBound, computeMoovSizeUpperBound_fn).call(this);
      __privateGet(this, _writer).seek(__privateGet(this, _writer).pos + moovSizeUpperBound);
    }
    __privateSet(this, _mdat, mdat(true));
    __privateGet(this, _writer).writeBox(__privateGet(this, _mdat));
  }
  __privateMethod(this, _maybeFlushStreamingTargetWriter, maybeFlushStreamingTargetWriter_fn).call(this);
};
_computeMoovSizeUpperBound = new WeakSet();
computeMoovSizeUpperBound_fn = function() {
  if (typeof __privateGet(this, _options).fastStart !== "object")
    return;
  let upperBound = 0;
  let sampleCounts = [
    __privateGet(this, _options).fastStart.expectedVideoChunks,
    __privateGet(this, _options).fastStart.expectedAudioChunks
  ];
  for (let n of sampleCounts) {
    if (!n)
      continue;
    upperBound += (4 + 4) * Math.ceil(2 / 3 * n);
    upperBound += 4 * n;
    upperBound += (4 + 4 + 4) * Math.ceil(2 / 3 * n);
    upperBound += 4 * n;
    upperBound += 8 * n;
  }
  upperBound += 4096;
  return upperBound;
};
_prepareTracks = new WeakSet();
prepareTracks_fn = function() {
  if (__privateGet(this, _options).video) {
    __privateSet(this, _videoTrack, {
      id: 1,
      info: {
        type: "video",
        codec: __privateGet(this, _options).video.codec,
        width: __privateGet(this, _options).video.width,
        height: __privateGet(this, _options).video.height,
        rotation: __privateGet(this, _options).video.rotation ?? 0,
        decoderConfig: null
      },
      // The fallback contains many common frame rates as factors
      timescale: __privateGet(this, _options).video.frameRate ?? 57600,
      samples: [],
      finalizedChunks: [],
      currentChunk: null,
      firstDecodeTimestamp: void 0,
      lastDecodeTimestamp: -1,
      timeToSampleTable: [],
      compositionTimeOffsetTable: [],
      lastTimescaleUnits: null,
      lastSample: null,
      compactlyCodedChunkTable: []
    });
  }
  if (__privateGet(this, _options).audio) {
    __privateSet(this, _audioTrack, {
      id: __privateGet(this, _options).video ? 2 : 1,
      info: {
        type: "audio",
        codec: __privateGet(this, _options).audio.codec,
        numberOfChannels: __privateGet(this, _options).audio.numberOfChannels,
        sampleRate: __privateGet(this, _options).audio.sampleRate,
        decoderConfig: null
      },
      timescale: __privateGet(this, _options).audio.sampleRate,
      samples: [],
      finalizedChunks: [],
      currentChunk: null,
      firstDecodeTimestamp: void 0,
      lastDecodeTimestamp: -1,
      timeToSampleTable: [],
      compositionTimeOffsetTable: [],
      lastTimescaleUnits: null,
      lastSample: null,
      compactlyCodedChunkTable: []
    });
    if (__privateGet(this, _options).audio.codec === "aac") {
      let guessedCodecPrivate = __privateMethod(this, _generateMpeg4AudioSpecificConfig, generateMpeg4AudioSpecificConfig_fn).call(
        this,
        2,
        // Object type for AAC-LC, since it's the most common
        __privateGet(this, _options).audio.sampleRate,
        __privateGet(this, _options).audio.numberOfChannels
      );
      __privateGet(this, _audioTrack).info.decoderConfig = {
        codec: __privateGet(this, _options).audio.codec,
        description: guessedCodecPrivate,
        numberOfChannels: __privateGet(this, _options).audio.numberOfChannels,
        sampleRate: __privateGet(this, _options).audio.sampleRate
      };
    }
  }
};
_generateMpeg4AudioSpecificConfig = new WeakSet();
generateMpeg4AudioSpecificConfig_fn = function(objectType, sampleRate, numberOfChannels) {
  let frequencyIndices = [96e3, 88200, 64e3, 48e3, 44100, 32e3, 24e3, 22050, 16e3, 12e3, 11025, 8e3, 7350];
  let frequencyIndex = frequencyIndices.indexOf(sampleRate);
  let channelConfig = numberOfChannels;
  let configBits = "";
  configBits += objectType.toString(2).padStart(5, "0");
  configBits += frequencyIndex.toString(2).padStart(4, "0");
  if (frequencyIndex === 15)
    configBits += sampleRate.toString(2).padStart(24, "0");
  configBits += channelConfig.toString(2).padStart(4, "0");
  let paddingLength = Math.ceil(configBits.length / 8) * 8;
  configBits = configBits.padEnd(paddingLength, "0");
  let configBytes = new Uint8Array(configBits.length / 8);
  for (let i = 0; i < configBits.length; i += 8) {
    configBytes[i / 8] = parseInt(configBits.slice(i, i + 8), 2);
  }
  return configBytes;
};
_createSampleForTrack = new WeakSet();
createSampleForTrack_fn = function(track, data, type, timestamp, duration, meta, compositionTimeOffset) {
  let presentationTimestampInSeconds = timestamp / 1e6;
  let decodeTimestampInSeconds = (timestamp - (compositionTimeOffset ?? 0)) / 1e6;
  let durationInSeconds = duration / 1e6;
  let adjusted = __privateMethod(this, _validateTimestamp, validateTimestamp_fn).call(this, presentationTimestampInSeconds, decodeTimestampInSeconds, track);
  presentationTimestampInSeconds = adjusted.presentationTimestamp;
  decodeTimestampInSeconds = adjusted.decodeTimestamp;
  if (meta?.decoderConfig) {
    if (track.info.decoderConfig === null) {
      track.info.decoderConfig = meta.decoderConfig;
    } else {
      Object.assign(track.info.decoderConfig, meta.decoderConfig);
    }
  }
  let sample = {
    presentationTimestamp: presentationTimestampInSeconds,
    decodeTimestamp: decodeTimestampInSeconds,
    duration: durationInSeconds,
    data,
    size: data.byteLength,
    type,
    // Will be refined once the next sample comes in
    timescaleUnitsToNextSample: intoTimescale(durationInSeconds, track.timescale)
  };
  return sample;
};
_addSampleToTrack = new WeakSet();
addSampleToTrack_fn = function(track, sample) {
  if (__privateGet(this, _options).fastStart !== "fragmented") {
    track.samples.push(sample);
  }
  const sampleCompositionTimeOffset = intoTimescale(sample.presentationTimestamp - sample.decodeTimestamp, track.timescale);
  if (track.lastTimescaleUnits !== null) {
    let timescaleUnits = intoTimescale(sample.decodeTimestamp, track.timescale, false);
    let delta = Math.round(timescaleUnits - track.lastTimescaleUnits);
    track.lastTimescaleUnits += delta;
    track.lastSample.timescaleUnitsToNextSample = delta;
    if (__privateGet(this, _options).fastStart !== "fragmented") {
      let lastTableEntry = last(track.timeToSampleTable);
      if (lastTableEntry.sampleCount === 1) {
        lastTableEntry.sampleDelta = delta;
        lastTableEntry.sampleCount++;
      } else if (lastTableEntry.sampleDelta === delta) {
        lastTableEntry.sampleCount++;
      } else {
        lastTableEntry.sampleCount--;
        track.timeToSampleTable.push({
          sampleCount: 2,
          sampleDelta: delta
        });
      }
      const lastCompositionTimeOffsetTableEntry = last(track.compositionTimeOffsetTable);
      if (lastCompositionTimeOffsetTableEntry.sampleCompositionTimeOffset === sampleCompositionTimeOffset) {
        lastCompositionTimeOffsetTableEntry.sampleCount++;
      } else {
        track.compositionTimeOffsetTable.push({
          sampleCount: 1,
          sampleCompositionTimeOffset
        });
      }
    }
  } else {
    track.lastTimescaleUnits = 0;
    if (__privateGet(this, _options).fastStart !== "fragmented") {
      track.timeToSampleTable.push({
        sampleCount: 1,
        sampleDelta: intoTimescale(sample.duration, track.timescale)
      });
      track.compositionTimeOffsetTable.push({
        sampleCount: 1,
        sampleCompositionTimeOffset
      });
    }
  }
  track.lastSample = sample;
  let beginNewChunk = false;
  if (!track.currentChunk) {
    beginNewChunk = true;
  } else {
    let currentChunkDuration = sample.presentationTimestamp - track.currentChunk.startTimestamp;
    if (__privateGet(this, _options).fastStart === "fragmented") {
      let mostImportantTrack = __privateGet(this, _videoTrack) ?? __privateGet(this, _audioTrack);
      const chunkDuration = __privateGet(this, _options).minFragmentDuration ?? 1;
      if (track === mostImportantTrack && sample.type === "key" && currentChunkDuration >= chunkDuration) {
        beginNewChunk = true;
        __privateMethod(this, _finalizeFragment, finalizeFragment_fn).call(this);
      }
    } else {
      beginNewChunk = currentChunkDuration >= 0.5;
    }
  }
  if (beginNewChunk) {
    if (track.currentChunk) {
      __privateMethod(this, _finalizeCurrentChunk, finalizeCurrentChunk_fn).call(this, track);
    }
    track.currentChunk = {
      startTimestamp: sample.presentationTimestamp,
      samples: []
    };
  }
  track.currentChunk.samples.push(sample);
};
_validateTimestamp = new WeakSet();
validateTimestamp_fn = function(presentationTimestamp, decodeTimestamp, track) {
  const strictTimestampBehavior = __privateGet(this, _options).firstTimestampBehavior === "strict";
  const noLastDecodeTimestamp = track.lastDecodeTimestamp === -1;
  const timestampNonZero = decodeTimestamp !== 0;
  if (strictTimestampBehavior && noLastDecodeTimestamp && timestampNonZero) {
    throw new Error(
      `The first chunk for your media track must have a timestamp of 0 (received DTS=${decodeTimestamp}).Non-zero first timestamps are often caused by directly piping frames or audio data from a MediaStreamTrack into the encoder. Their timestamps are typically relative to the age of thedocument, which is probably what you want.

If you want to offset all timestamps of a track such that the first one is zero, set firstTimestampBehavior: 'offset' in the options.
`
    );
  } else if (__privateGet(this, _options).firstTimestampBehavior === "offset" || __privateGet(this, _options).firstTimestampBehavior === "cross-track-offset") {
    if (track.firstDecodeTimestamp === void 0) {
      track.firstDecodeTimestamp = decodeTimestamp;
    }
    let baseDecodeTimestamp;
    if (__privateGet(this, _options).firstTimestampBehavior === "offset") {
      baseDecodeTimestamp = track.firstDecodeTimestamp;
    } else {
      baseDecodeTimestamp = Math.min(
        __privateGet(this, _videoTrack)?.firstDecodeTimestamp ?? Infinity,
        __privateGet(this, _audioTrack)?.firstDecodeTimestamp ?? Infinity
      );
    }
    decodeTimestamp -= baseDecodeTimestamp;
    presentationTimestamp -= baseDecodeTimestamp;
  }
  if (decodeTimestamp < track.lastDecodeTimestamp) {
    throw new Error(
      `Timestamps must be monotonically increasing (DTS went from ${track.lastDecodeTimestamp * 1e6} to ${decodeTimestamp * 1e6}).`
    );
  }
  track.lastDecodeTimestamp = decodeTimestamp;
  return { presentationTimestamp, decodeTimestamp };
};
_finalizeCurrentChunk = new WeakSet();
finalizeCurrentChunk_fn = function(track) {
  if (__privateGet(this, _options).fastStart === "fragmented") {
    throw new Error("Can't finalize individual chunks if 'fastStart' is set to 'fragmented'.");
  }
  if (!track.currentChunk)
    return;
  track.finalizedChunks.push(track.currentChunk);
  __privateGet(this, _finalizedChunks).push(track.currentChunk);
  if (track.compactlyCodedChunkTable.length === 0 || last(track.compactlyCodedChunkTable).samplesPerChunk !== track.currentChunk.samples.length) {
    track.compactlyCodedChunkTable.push({
      firstChunk: track.finalizedChunks.length,
      // 1-indexed
      samplesPerChunk: track.currentChunk.samples.length
    });
  }
  if (__privateGet(this, _options).fastStart === "in-memory") {
    track.currentChunk.offset = 0;
    return;
  }
  track.currentChunk.offset = __privateGet(this, _writer).pos;
  for (let sample of track.currentChunk.samples) {
    __privateGet(this, _writer).write(sample.data);
    sample.data = null;
  }
  __privateMethod(this, _maybeFlushStreamingTargetWriter, maybeFlushStreamingTargetWriter_fn).call(this);
};
_finalizeFragment = new WeakSet();
finalizeFragment_fn = function(flushStreamingWriter = true) {
  if (__privateGet(this, _options).fastStart !== "fragmented") {
    throw new Error("Can't finalize a fragment unless 'fastStart' is set to 'fragmented'.");
  }
  let tracks = [__privateGet(this, _videoTrack), __privateGet(this, _audioTrack)].filter((track) => track && track.currentChunk);
  if (tracks.length === 0)
    return;
  let fragmentNumber = __privateWrapper(this, _nextFragmentNumber)._++;
  if (fragmentNumber === 1) {
    let movieBox = moov(tracks, __privateGet(this, _creationTime), true);
    __privateGet(this, _writer).writeBox(movieBox);
  }
  let moofOffset = __privateGet(this, _writer).pos;
  let moofBox = moof(fragmentNumber, tracks);
  __privateGet(this, _writer).writeBox(moofBox);
  {
    let mdatBox = mdat(false);
    let totalTrackSampleSize = 0;
    for (let track of tracks) {
      for (let sample of track.currentChunk.samples) {
        totalTrackSampleSize += sample.size;
      }
    }
    let mdatSize = __privateGet(this, _writer).measureBox(mdatBox) + totalTrackSampleSize;
    if (mdatSize >= 2 ** 32) {
      mdatBox.largeSize = true;
      mdatSize = __privateGet(this, _writer).measureBox(mdatBox) + totalTrackSampleSize;
    }
    mdatBox.size = mdatSize;
    __privateGet(this, _writer).writeBox(mdatBox);
  }
  for (let track of tracks) {
    track.currentChunk.offset = __privateGet(this, _writer).pos;
    track.currentChunk.moofOffset = moofOffset;
    for (let sample of track.currentChunk.samples) {
      __privateGet(this, _writer).write(sample.data);
      sample.data = null;
    }
  }
  let endPos = __privateGet(this, _writer).pos;
  __privateGet(this, _writer).seek(__privateGet(this, _writer).offsets.get(moofBox));
  let newMoofBox = moof(fragmentNumber, tracks);
  __privateGet(this, _writer).writeBox(newMoofBox);
  __privateGet(this, _writer).seek(endPos);
  for (let track of tracks) {
    track.finalizedChunks.push(track.currentChunk);
    __privateGet(this, _finalizedChunks).push(track.currentChunk);
    track.currentChunk = null;
  }
  if (flushStreamingWriter) {
    __privateMethod(this, _maybeFlushStreamingTargetWriter, maybeFlushStreamingTargetWriter_fn).call(this);
  }
};
_maybeFlushStreamingTargetWriter = new WeakSet();
maybeFlushStreamingTargetWriter_fn = function() {
  if (__privateGet(this, _writer) instanceof StreamTargetWriter) {
    __privateGet(this, _writer).flush();
  }
};
_ensureNotFinalized = new WeakSet();
ensureNotFinalized_fn = function() {
  if (__privateGet(this, _finalized)) {
    throw new Error("Cannot add new video or audio chunks after the file has been finalized.");
  }
};

/* H.264 + AAC HLS → MP4.
   Single fMP4 playlist: concat init + segments.
   Separate audio, or MPEG-TS: demux and remux with mp4-muxer (MIT).
   Refuses HEVC and SAMPLE-AES. AES-128 (full segment) is decrypted with Web Crypto.
*/
function hlFail(msg) {
  var e = new Error(msg);
  e.noRetry = true;
  return e;
}
function hlAbort() {
  var e = new Error('已停止');
  e.abort = true;
  return e;
}
function hlU32(b, o) {
  return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
}
function hlU16(b, o) {
  return (b[o] << 8) | b[o + 1];
}
function hlI32(b, o) {
  return hlU32(b, o) | 0;
}
function hlU64(b, o) {
  return hlU32(b, o) * 4294967296 + hlU32(b, o + 4);
}
function hlFour(b, o) {
  return String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
}
function hlConcat(parts) {
  var n = 0;
  var i;
  for (i = 0; i < parts.length; i++) if (parts[i]) n += parts[i].length;
  var out = new Uint8Array(n);
  var o = 0;
  for (i = 0; i < parts.length; i++) {
    if (!parts[i]) continue;
    out.set(parts[i], o);
    o += parts[i].length;
    parts[i] = null;
  }
  return out;
}
function hlResolve(base, rel) {
  try { return new URL(rel, base).href; } catch (e) { return rel; }
}
function hlAttrs(s) {
  var out = {};
  var i = 0;
  while (i < s.length) {
    while (i < s.length && (s.charAt(i) === ',' || s.charAt(i) === ' ')) i++;
    if (i >= s.length) break;
    var eq = s.indexOf('=', i);
    if (eq < 0) break;
    var key = s.slice(i, eq).trim().toUpperCase();
    i = eq + 1;
    var val;
    if (s.charAt(i) === '"') {
      var end = s.indexOf('"', i + 1);
      val = end < 0 ? s.slice(i + 1) : s.slice(i + 1, end);
      i = end < 0 ? s.length : end + 1;
    } else {
      var c = s.indexOf(',', i);
      val = (c < 0 ? s.slice(i) : s.slice(i, c)).trim();
      i = c < 0 ? s.length : c;
    }
    out[key] = val;
  }
  return out;
}
function hlParseIv(text) {
  var h = String(text || '').replace(/^0x/i, '').replace(/[^0-9a-fA-F]/g, '');
  if (!h) return null;
  if (h.length > 32) h = h.slice(-32);
  while (h.length < 32) h = '0' + h;
  var out = new Uint8Array(16);
  for (var i = 0; i < 16; i++) out[i] = parseInt(h.substr(i * 2, 2), 16);
  return out;
}
function hlIvSeq(seq) {
  var out = new Uint8Array(16);
  var hi = Math.floor(seq / 4294967296);
  var lo = seq >>> 0;
  out[8] = (hi >>> 24) & 255;
  out[9] = (hi >>> 16) & 255;
  out[10] = (hi >>> 8) & 255;
  out[11] = hi & 255;
  out[12] = (lo >>> 24) & 255;
  out[13] = (lo >>> 16) & 255;
  out[14] = (lo >>> 8) & 255;
  out[15] = lo & 255;
  return out;
}
function hlParsePlaylist(text, baseUrl) {
  if (text && text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  var rawLines = String(text || '').split(/\r?\n/);
  var lines = [];
  for (var i = 0; i < rawLines.length; i++) {
    var t = rawLines[i].trim();
    if (t) lines.push(t);
  }
  if (!lines.length || lines[0].indexOf('#EXTM3U') !== 0) throw new Error('不是 M3U8 播放列表');
  var isMaster = false;
  for (i = 0; i < lines.length; i++) if (lines[i].indexOf('#EXT-X-STREAM-INF') === 0) isMaster = true;
  if (isMaster) {
    var variants = [];
    var media = [];
    var pending = null;
    for (i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (line.indexOf('#EXT-X-MEDIA:') === 0) media.push(hlAttrs(line.slice(13)));
      else if (line.indexOf('#EXT-X-STREAM-INF:') === 0) pending = hlAttrs(line.slice(18));
      else if (pending && line.charAt(0) !== '#') {
        variants.push({ attrs: pending, uri: hlResolve(baseUrl, line) });
        pending = null;
      }
    }
    return { kind: 'master', variants: variants, media: media };
  }
  var segs = [];
  var seqBase = 0;
  var seq = 0;
  var key = null;
  var mapUrl = null;
  var mapRange = null;
  var nextRange = null;
  var rangeCursor = 0;
  var ended = false;
  var inf = null;
  for (i = 0; i < lines.length; i++) {
    line = lines[i];
    if (line.indexOf('#EXT-X-MEDIA-SEQUENCE:') === 0) {
      seqBase = parseInt(line.slice(22), 10) || 0;
      seq = seqBase;
    } else if (line.indexOf('#EXT-X-KEY:') === 0) {
      var ka = hlAttrs(line.slice(11));
      var method = (ka.METHOD || 'NONE').toUpperCase();
      if (method === 'NONE') key = null;
      else if (method === 'AES-128') {
        key = { method: 'AES-128', uri: ka.URI ? hlResolve(baseUrl, ka.URI) : '', iv: ka.IV ? hlParseIv(ka.IV) : null };
      } else {
        throw hlFail('这种加密（' + method + '）不是整段 AES-128，脚本解不了');
      }
    } else if (line.indexOf('#EXT-X-MAP:') === 0) {
      var ma = hlAttrs(line.slice(11));
      mapUrl = ma.URI ? hlResolve(baseUrl, ma.URI) : null;
      mapRange = null;
      if (ma.BYTERANGE) {
        var br = hlParseRange(ma.BYTERANGE, 0);
        mapRange = br;
      }
    } else if (line.indexOf('#EXT-X-BYTERANGE:') === 0) {
      nextRange = line.slice(17).trim();
    } else if (line.indexOf('#EXTINF:') === 0) {
      inf = parseFloat(line.slice(8)) || 0;
    } else if (line.indexOf('#EXT-X-ENDLIST') === 0) {
      ended = true;
    } else if (line.charAt(0) !== '#') {
      var range = null;
      if (nextRange) {
        var parsed = hlParseRange(nextRange, rangeCursor);
        range = { start: parsed.start, length: parsed.length };
        rangeCursor = parsed.start + parsed.length;
        nextRange = null;
      }
      var iv = null;
      if (key) iv = key.iv ? key.iv : hlIvSeq(seq);
      segs.push({
        url: hlResolve(baseUrl, line),
        seq: seq,
        keyUri: key ? key.uri : '',
        iv: iv,
        range: range,
        dur: inf || 0
      });
      seq++;
      inf = null;
    }
  }
  return { kind: 'media', segments: segs, mapUrl: mapUrl, mapRange: mapRange, ended: ended };
}
function hlParseRange(spec, cursor) {
  var at = spec.indexOf('@');
  var length = parseInt(at >= 0 ? spec.slice(0, at) : spec, 10);
  var start = at >= 0 ? parseInt(spec.slice(at + 1), 10) : cursor;
  if (!(length > 0) || !(start >= 0)) throw new Error('分片范围无效');
  return { start: start, length: length };
}
function hlPickVariant(master) {
  var best = null;
  var bestScore = -1;
  var sawHevc = false;
  var i;
  for (i = 0; i < master.variants.length; i++) {
    var v = master.variants[i];
    var codecs = (v.attrs.CODECS || '').toLowerCase();
    if (codecs.indexOf('hvc1') !== -1 || codecs.indexOf('hev1') !== -1) { sawHevc = true; continue; }
    if (codecs.indexOf('av01') !== -1 || codecs.indexOf('vp09') !== -1 || codecs.indexOf('vp9') !== -1) continue;
    if (codecs && codecs.indexOf('avc1') === -1 && codecs.indexOf('avc3') === -1) continue;
    var bw = parseInt(v.attrs.BANDWIDTH || '0', 10) || 0;
    var rm = /(\d+)x(\d+)/.exec(v.attrs.RESOLUTION || '');
    var pixels = rm ? (parseInt(rm[1], 10) * parseInt(rm[2], 10)) : 0;
    var score = pixels * 1000 + bw;
    if (score >= bestScore) { bestScore = score; best = v; }
  }
  if (!best) {
    if (sawHevc) throw hlFail('这条视频是 HEVC，脚本只拼 H.264');
    throw hlFail('播放列表里没有能拼的 H.264 视频');
  }
  return best;
}
function hlPickAudio(master, variant, baseUrl) {
  var group = variant.attrs.AUDIO;
  if (!group) return '';
  var chosen = '';
  var i;
  for (i = 0; i < master.media.length; i++) {
    var m = master.media[i];
    if ((m.TYPE || '').toUpperCase() !== 'AUDIO') continue;
    if (m['GROUP-ID'] !== group || !m.URI) continue;
    var uri = hlResolve(baseUrl, m.URI);
    if ((m.DEFAULT || '').toUpperCase() === 'YES') return uri;
    if (!chosen) chosen = uri;
  }
  return chosen;
}
function hlBoxes(buf, start, end) {
  var list = [];
  var p = start;
  while (p + 8 <= end) {
    var size = hlU32(buf, p);
    var type = hlFour(buf, p + 4);
    var hdr = 8;
    if (size === 1) {
      if (p + 16 > end) break;
      size = hlU64(buf, p + 8);
      hdr = 16;
    } else if (size === 0) size = end - p;
    if (size < hdr || p + size > end) break;
    list.push({ type: type, start: p, hdr: hdr, end: p + size });
    p += size;
  }
  return list;
}
function hlChild(list, type) {
  for (var i = 0; i < list.length; i++) if (list[i].type === type) return list[i];
  return null;
}
function hlChildren(list, type) {
  var out = [];
  for (var i = 0; i < list.length; i++) if (list[i].type === type) out.push(list[i]);
  return out;
}
function hlKids(buf, box) {
  return hlBoxes(buf, box.start + box.hdr, box.end);
}
function hlFindDesc(buf, o, end, wantTag) {
  while (o + 2 <= end) {
    var tag = buf[o];
    o++;
    var size = 0;
    var n = 0;
    var cont = true;
    while (cont && o < end && n < 4) {
      var by = buf[o];
      o++;
      size = (size << 7) | (by & 0x7f);
      cont = (by & 0x80) !== 0;
      n++;
    }
    var body = o;
    var next = body + size;
    if (next > end) next = end;
    if (tag === wantTag) return buf.subarray(body, next);
    if (tag === 3 || tag === 4) {
      var innerOff = body;
      if (tag === 3) innerOff = body + 3;
      else innerOff = body + 13;
      if (innerOff < next) {
        var found = hlFindDesc(buf, innerOff, next, wantTag);
        if (found) return found;
      }
    }
    o = next;
  }
  return null;
}
function hlParseInit(buf) {
  var top = hlBoxes(buf, 0, buf.length);
  var moov = hlChild(top, 'moov');
  if (!moov) throw new Error('初始化片段没有 moov');
  var moovKids = hlKids(buf, moov);
  var tracks = [];
  var traks = hlChildren(moovKids, 'trak');
  var i;
  for (i = 0; i < traks.length; i++) {
    var tk = hlKids(buf, traks[i]);
    var tkhd = hlChild(tk, 'tkhd');
    if (!tkhd) continue;
    var ver = buf[tkhd.start + tkhd.hdr];
    var id = ver === 1 ? hlU32(buf, tkhd.start + tkhd.hdr + 20) : hlU32(buf, tkhd.start + tkhd.hdr + 12);
    var width = hlU32(buf, tkhd.end - 8) / 65536;
    var height = hlU32(buf, tkhd.end - 4) / 65536;
    var mdia = hlChild(tk, 'mdia');
    if (!mdia) continue;
    var mdiaKids = hlKids(buf, mdia);
    var mdhd = hlChild(mdiaKids, 'mdhd');
    var timescale = 1000;
    if (mdhd) {
      var mv = buf[mdhd.start + mdhd.hdr];
      timescale = mv === 1 ? hlU32(buf, mdhd.start + mdhd.hdr + 20) : hlU32(buf, mdhd.start + mdhd.hdr + 12);
    }
    var minf = hlChild(mdiaKids, 'minf');
    if (!minf) continue;
    var stbl = hlChild(hlKids(buf, minf), 'stbl');
    if (!stbl) continue;
    var stsd = hlChild(hlKids(buf, stbl), 'stsd');
    if (!stsd) continue;
    var entryCount = hlU32(buf, stsd.start + stsd.hdr + 4);
    var q = stsd.start + stsd.hdr + 8;
    if (!entryCount || q + 8 > stsd.end) continue;
    var esize = hlU32(buf, q);
    var etype = hlFour(buf, q + 4);
    if (etype === 'hvc1' || etype === 'hev1') throw hlFail('这条视频是 HEVC，脚本只拼 H.264');
    if (etype === 'avc1' || etype === 'avc3') {
      var vw = hlU16(buf, q + 32);
      var vh = hlU16(buf, q + 34);
      if (!(width > 0)) width = vw;
      if (!(height > 0)) height = vh;
      var avcC = null;
      var ek = hlBoxes(buf, q + 86, q + esize);
      var boxAvc = hlChild(ek, 'avcC');
      if (boxAvc) avcC = buf.subarray(boxAvc.start + boxAvc.hdr, boxAvc.end);
      tracks.push({ id: id, kind: 'video', timescale: timescale || 1000, width: width || vw, height: height || vh, avcC: avcC });
    } else if (etype === 'mp4a') {
      var channels = hlU16(buf, q + 24) || 2;
      var rateFixed = hlU32(buf, q + 32);
      var rate = (rateFixed >>> 16) || timescale || 44100;
      var asc = null;
      var ak = hlBoxes(buf, q + 36, q + esize);
      var esds = hlChild(ak, 'esds');
      if (esds) asc = hlFindDesc(buf, esds.start + esds.hdr + 4, esds.end, 5);
      if (asc && asc.length >= 2) {
        var ch = ((asc[1] >> 3) & 0x0f);
        if (ch) channels = ch;
      }
      tracks.push({ id: id, kind: 'audio', timescale: timescale || rate, channels: channels, sampleRate: rate, asc: asc });
    }
  }
  var trexById = {};
  var mvex = hlChild(moovKids, 'mvex');
  if (mvex) {
    var trexs = hlChildren(hlKids(buf, mvex), 'trex');
    for (i = 0; i < trexs.length; i++) {
      var p = trexs[i].start + trexs[i].hdr + 4;
      trexById[hlU32(buf, p)] = {
        dur: hlU32(buf, p + 8),
        size: hlU32(buf, p + 12),
        flags: hlU32(buf, p + 16)
      };
    }
  }
  return { tracks: tracks, trexById: trexById };
}
function hlIsSync(flags) {
  if (flags & 0x00010000) return false;
  var depends = (flags >>> 24) & 3;
  if (depends === 1) return false;
  return true;
}
function hlParseFrags(buf, info) {
  var byId = {};
  var t;
  for (t = 0; t < info.tracks.length; t++) byId[info.tracks[t].id] = [];
  var top = hlBoxes(buf, 0, buf.length);
  var i;
  for (i = 0; i < top.length; i++) {
    if (top[i].type !== 'moof') continue;
    var moof = top[i];
    var trafs = hlChildren(hlKids(buf, moof), 'traf');
    var j;
    for (j = 0; j < trafs.length; j++) {
      var kids = hlKids(buf, trafs[j]);
      var tfhdBox = hlChild(kids, 'tfhd');
      if (!tfhdBox) continue;
      var fp = tfhdBox.start + tfhdBox.hdr;
      var flags = hlU32(buf, fp) & 0xffffff;
      var o = fp + 4;
      var trackId = hlU32(buf, o); o += 4;
      if (!byId[trackId]) continue;
      var baseData = null;
      if (flags & 0x1) { baseData = hlU64(buf, o); o += 8; }
      if (flags & 0x2) o += 4;
      var defaultDur = null, defaultSize = null, defaultFlags = null;
      if (flags & 0x8) { defaultDur = hlU32(buf, o); o += 4; }
      if (flags & 0x10) { defaultSize = hlU32(buf, o); o += 4; }
      if (flags & 0x20) { defaultFlags = hlU32(buf, o); o += 4; }
      var trex = info.trexById[trackId] || {};
      if (defaultDur == null) defaultDur = trex.dur || 0;
      if (defaultSize == null) defaultSize = trex.size || 0;
      if (defaultFlags == null) defaultFlags = trex.flags || 0;
      var baseOff = baseData != null ? baseData : moof.start;
      var tfdt = hlChild(kids, 'tfdt');
      var dts = 0;
      if (tfdt) {
        var tv = buf[tfdt.start + tfdt.hdr];
        dts = tv === 1 ? hlU64(buf, tfdt.start + tfdt.hdr + 4) : hlU32(buf, tfdt.start + tfdt.hdr + 4);
      }
      var truns = hlChildren(kids, 'trun');
      var k;
      for (k = 0; k < truns.length; k++) {
        var tp = truns[k].start + truns[k].hdr;
        var tver = buf[tp];
        var tf = hlU32(buf, tp) & 0xffffff;
        var to = tp + 4;
        var count = hlU32(buf, to); to += 4;
        var dataOff = null;
        var firstFlags = null;
        if (tf & 0x1) { dataOff = hlI32(buf, to); to += 4; }
        if (tf & 0x4) { firstFlags = hlU32(buf, to); to += 4; }
        var pos = dataOff != null ? (baseOff + dataOff) : 0;
        var s;
        for (s = 0; s < count; s++) {
          var dur = defaultDur;
          var size = defaultSize;
          var sf = (s === 0 && firstFlags != null) ? firstFlags : defaultFlags;
          var cto = 0;
          if (tf & 0x100) { dur = hlU32(buf, to); to += 4; }
          if (tf & 0x200) { size = hlU32(buf, to); to += 4; }
          if (tf & 0x400) { sf = hlU32(buf, to); to += 4; }
          if (tf & 0x800) { cto = tver ? hlI32(buf, to) : hlU32(buf, to); to += 4; }
          var data = buf.subarray(pos, pos + size);
          pos += size;
          byId[trackId].push({ dts: dts, pts: dts + cto, dur: dur, data: data, key: hlIsSync(sf) });
          dts += dur;
        }
      }
    }
  }
  return byId;
}
function hlEbsp(data) {
  var out = [];
  for (var i = 0; i < data.length; i++) {
    if (i + 2 < data.length && data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 3) {
      out.push(0, 0);
      i += 2;
    } else out.push(data[i]);
  }
  return new Uint8Array(out);
}
function HlBits(buf) {
  this.buf = buf;
  this.i = 0;
  this.b = 0;
  this.left = 0;
}
HlBits.prototype.bit = function() {
  if (this.left === 0) {
    if (this.i >= this.buf.length) throw new Error('bits');
    this.b = this.buf[this.i++];
    this.left = 8;
  }
  this.left--;
  return (this.b >> this.left) & 1;
};
HlBits.prototype.u = function(n) {
  var v = 0;
  for (var i = 0; i < n; i++) v = (v << 1) | this.bit();
  return v >>> 0;
};
HlBits.prototype.ue = function() {
  var z = 0;
  while (this.bit() === 0) {
    z++;
    if (z > 31) throw new Error('ue');
  }
  var v = 1;
  for (var i = 0; i < z; i++) v = (v << 1) | this.bit();
  return v - 1;
};
HlBits.prototype.se = function() {
  var ue = this.ue();
  var sign = (ue & 1) ? 1 : -1;
  return sign * Math.ceil(ue / 2);
};
function hlSkipScaling(br, size) {
  var last = 8, next = 8;
  for (var i = 0; i < size; i++) {
    if (next !== 0) next = (last + br.se() + 256) % 256;
    last = next === 0 ? last : next;
  }
}
function hlParseSps(nal) {
  var br = new HlBits(hlEbsp(nal.subarray(1)));
  var profile = br.u(8);
  var compat = br.u(8);
  var level = br.u(8);
  br.ue();
  var chroma = 1;
  if ([100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135].indexOf(profile) !== -1) {
    chroma = br.ue();
    if (chroma === 3) br.bit();
    br.ue();
    br.ue();
    br.bit();
    if (br.bit()) {
      var nlist = chroma !== 3 ? 8 : 12;
      for (var i = 0; i < nlist; i++) if (br.bit()) hlSkipScaling(br, i < 6 ? 16 : 64);
    }
  }
  br.ue();
  var poc = br.ue();
  if (poc === 0) br.ue();
  else if (poc === 1) {
    br.bit();
    br.se();
    br.se();
    var n = br.ue();
    for (var j = 0; j < n; j++) br.se();
  }
  br.ue();
  br.bit();
  var wmb = br.ue();
  var hmu = br.ue();
  var frameOnly = br.bit();
  if (!frameOnly) br.bit();
  br.bit();
  var cropL = 0, cropR = 0, cropT = 0, cropB = 0;
  if (br.bit()) {
    cropL = br.ue(); cropR = br.ue(); cropT = br.ue(); cropB = br.ue();
  }
  var ux = chroma === 0 || chroma === 3 ? 1 : 2;
  var uy = (chroma === 0 || chroma === 3 ? 1 : 2) * (2 - frameOnly);
  return {
    width: (wmb + 1) * 16 - (cropL + cropR) * ux,
    height: (hmu + 1) * 16 * (2 - frameOnly) - (cropT + cropB) * uy,
    profile: profile,
    compat: compat,
    level: level
  };
}
function hlBuildAvcc(sps, ppsList) {
  var n = 6 + 2 + sps.length + 1;
  var i;
  for (i = 0; i < ppsList.length; i++) n += 2 + ppsList[i].length;
  var out = new Uint8Array(n);
  var o = 0;
  out[o++] = 1;
  out[o++] = sps[1];
  out[o++] = sps[2];
  out[o++] = sps[3];
  out[o++] = 0xff;
  out[o++] = 0xe1;
  out[o++] = sps.length >> 8;
  out[o++] = sps.length & 255;
  out.set(sps, o); o += sps.length;
  out[o++] = ppsList.length;
  for (i = 0; i < ppsList.length; i++) {
    out[o++] = ppsList[i].length >> 8;
    out[o++] = ppsList[i].length & 255;
    out.set(ppsList[i], o);
    o += ppsList[i].length;
  }
  return out;
}
function hlNalsToAvcc(nals) {
  var n = 0;
  var i;
  for (i = 0; i < nals.length; i++) n += 4 + nals[i].length;
  var out = new Uint8Array(n);
  var o = 0;
  for (i = 0; i < nals.length; i++) {
    var len = nals[i].length;
    out[o] = (len >>> 24) & 255;
    out[o + 1] = (len >>> 16) & 255;
    out[o + 2] = (len >>> 8) & 255;
    out[o + 3] = len & 255;
    out.set(nals[i], o + 4);
    o += 4 + len;
  }
  return out;
}
function hlSplitNals(data) {
  var marks = [];
  var i;
  for (i = 0; i + 3 < data.length; i++) {
    if (data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 1) {
      var at = (i > 0 && data[i - 1] === 0) ? i - 1 : i;
      if (!marks.length || marks[marks.length - 1] !== at) marks.push(at);
    }
  }
  var nals = [];
  for (i = 0; i < marks.length; i++) {
    var s = marks[i];
    if (s + 3 < data.length && data[s] === 0 && data[s + 1] === 0 && data[s + 2] === 0 && data[s + 3] === 1) s += 4;
    else s += 3;
    var e = i + 1 < marks.length ? marks[i + 1] : data.length;
    if (e > s) nals.push(data.subarray(s, e));
  }
  return nals;
}
function hlFirstMbZero(nal) {
  try {
    var br = new HlBits(hlEbsp(nal.subarray(1)));
    return br.ue() === 0;
  } catch (e) { return true; }
}
function hlDetectTs(bytes) {
  function score(off, size) {
    var ok = 0;
    var bad = 0;
    for (var i = 0; i < 12; i++) {
      var p = off + i * size;
      if (p >= bytes.length) break;
      if (bytes[p] === 0x47) ok++; else bad++;
    }
    return ok - bad * 3;
  }
  var best = null;
  var sizes = [188, 192];
  for (var s = 0; s < sizes.length; s++) {
    for (var off = 0; off < 16 && off < bytes.length; off++) {
      var sc = score(off, sizes[s]);
      if (!best || sc > best.score) best = { off: off, size: sizes[s], score: sc };
    }
  }
  if (!best || best.score < 6) return null;
  return best;
}
function hlPts(b, o) {
  return ((b[o] & 0x0e) * 536870912) + (b[o + 1] * 4194304) + ((b[o + 2] & 0xfe) * 16384) + (b[o + 3] * 128) + (b[o + 4] >> 1);
}
function hlReadPes(payload) {
  if (payload.length < 9 || payload[0] !== 0 || payload[1] !== 0 || payload[2] !== 1) {
    return { pts90: null, dts90: null, data: payload };
  }
  var ptsdts = (payload[7] >> 6) & 3;
  var hlen = payload[8];
  var pts = null;
  var dts = null;
  if (ptsdts >= 2 && payload.length >= 14) pts = hlPts(payload, 9);
  if (ptsdts === 3 && payload.length >= 19) dts = hlPts(payload, 14);
  var start = 9 + hlen;
  if (start > payload.length) start = payload.length;
  return { pts90: pts, dts90: dts == null ? pts : dts, data: payload.subarray(start) };
}
function hlDemuxTs(bytes) {
  var det = hlDetectTs(bytes);
  if (!det) throw new Error('不是 MPEG-TS');
  var pmtPid = -1;
  var streams = {};
  var i;
  var pkt = det.size;
  function payloadOf(i0) {
    var afc = (bytes[i0 + 3] >> 4) & 3;
    var off = i0 + 4;
    if (afc === 2 || afc === 3) {
      if (off >= i0 + pkt) return null;
      off += 1 + bytes[off];
    }
    if (afc === 2 || off >= i0 + pkt) return null;
    return bytes.subarray(off, i0 + pkt);
  }
  for (i = det.off; i + pkt <= bytes.length; i += pkt) {
    if (bytes[i] !== 0x47) continue;
    var pid = ((bytes[i + 1] & 0x1f) << 8) | bytes[i + 2];
    var pusi = (bytes[i + 1] >> 6) & 1;
    if (!pusi) continue;
    var payload = payloadOf(i);
    if (!payload || !payload.length) continue;
    var pointer = payload[0];
    var p = 1 + pointer;
    if (p + 3 >= payload.length) continue;
    var tableId = payload[p];
    var sectionLen = ((payload[p + 1] & 0x0f) << 8) | payload[p + 2];
    var sectionEnd = p + 3 + sectionLen;
    if (pid === 0 && tableId === 0) {
      var q = p + 8;
      var end = sectionEnd - 4;
      while (q + 4 <= end) {
        var prog = (payload[q] << 8) | payload[q + 1];
        var epid = ((payload[q + 2] & 0x1f) << 8) | payload[q + 3];
        if (prog !== 0) pmtPid = epid;
        q += 4;
      }
    } else if (pid === pmtPid && tableId === 2) {
      var pil = ((payload[p + 10] & 0x0f) << 8) | payload[p + 11];
      var q2 = p + 12 + pil;
      var end2 = sectionEnd - 4;
      while (q2 + 5 <= end2 && q2 + 5 <= payload.length) {
        var st = payload[q2];
        var spid = ((payload[q2 + 1] & 0x1f) << 8) | payload[q2 + 2];
        var esil = ((payload[q2 + 3] & 0x0f) << 8) | payload[q2 + 4];
        streams[spid] = st;
        q2 += 5 + esil;
      }
    }
  }
  var videoPid = -1;
  var audioPid = -1;
  var hevcOnly = false;
  for (var sp in streams) {
    if (!Object.prototype.hasOwnProperty.call(streams, sp)) continue;
    var stype = streams[sp];
    if (stype === 0x1b && videoPid < 0) videoPid = +sp;
    else if (stype === 0x24) hevcOnly = true;
    else if ((stype === 0x0f || stype === 0x11) && audioPid < 0) audioPid = +sp;
  }
  if (videoPid < 0 && hevcOnly) throw hlFail('这条视频是 HEVC，脚本只拼 H.264');
  if (videoPid < 0) throw hlFail('播放列表里没有 H.264 视频');
  var buckets = {};
  buckets[videoPid] = [];
  if (audioPid >= 0) buckets[audioPid] = [];
  for (i = det.off; i + pkt <= bytes.length; i += pkt) {
    if (bytes[i] !== 0x47) continue;
    pid = ((bytes[i + 1] & 0x1f) << 8) | bytes[i + 2];
    if (!buckets[pid]) continue;
    pusi = (bytes[i + 1] >> 6) & 1;
    payload = payloadOf(i);
    if (!payload) continue;
    var list = buckets[pid];
    if (pusi) list.push({ chunks: [payload] });
    else if (list.length) list[list.length - 1].chunks.push(payload);
  }
  function finish(list) {
    var out = [];
    for (var n = 0; n < list.length; n++) {
      var pes = hlReadPes(hlConcat(list[n].chunks));
      if (pes.data && pes.data.length) out.push(pes);
    }
    return out;
  }
  return {
    videoPes: finish(buckets[videoPid]),
    audioPes: audioPid >= 0 ? finish(buckets[audioPid]) : [],
    audioType: audioPid >= 0 ? streams[audioPid] : 0
  };
}
function hlAccessUnits(pesList) {
  var aus = [];
  var cur = [];
  var sawVcl = false;
  var pts = null;
  var dts = null;
  function flush() {
    if (!cur.length) return;
    aus.push({ nals: cur, pts90: pts, dts90: dts });
    cur = [];
    sawVcl = false;
    pts = null;
    dts = null;
  }
  for (var p = 0; p < pesList.length; p++) {
    var pes = pesList[p];
    var nals = hlSplitNals(pes.data);
    var stampLeft = true;
    for (var i = 0; i < nals.length; i++) {
      var nal = nals[i];
      if (!nal.length) continue;
      var t = nal[0] & 0x1f;
      if (t === 9 || t === 12) {
        flush();
        continue;
      }
      var startNew = false;
      if ((t === 7 || t === 8 || t === 6) && sawVcl) startNew = true;
      else if (t >= 1 && t <= 5 && sawVcl && hlFirstMbZero(nal)) startNew = true;
      if (startNew) flush();
      if (!cur.length && stampLeft) {
        pts = pes.pts90;
        dts = pes.dts90;
        stampLeft = false;
      }
      if (t !== 9 && t !== 12) cur.push(nal);
      if (t >= 1 && t <= 5) sawVcl = true;
    }
  }
  flush();
  return aus;
}
var HL_AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
function hlSplitAdts(data) {
  var frames = [];
  var i = 0;
  while (i + 7 < data.length) {
    if (data[i] !== 0xff || (data[i + 1] & 0xf0) !== 0xf0) { i++; continue; }
    var protection = data[i + 1] & 1;
    var profile = (data[i + 2] >> 6) & 3;
    var freq = (data[i + 2] >> 2) & 0x0f;
    var channels = ((data[i + 2] & 1) << 2) | (data[i + 3] >> 6);
    var frameLen = ((data[i + 3] & 3) << 11) | (data[i + 4] << 3) | (data[i + 5] >> 5);
    if (frameLen < 7 || i + frameLen > data.length) break;
    var header = protection ? 7 : 9;
    if (header < frameLen) frames.push({ data: data.subarray(i + header, i + frameLen), profile: profile, freq: freq, channels: channels });
    i += frameLen;
  }
  return frames;
}
function hlAacFrames(pesList) {
  var frames = [];
  for (var p = 0; p < pesList.length; p++) {
    var pes = pesList[p];
    var adts = hlSplitAdts(pes.data);
    for (var i = 0; i < adts.length; i++) {
      frames.push({
        data: adts[i].data,
        profile: adts[i].profile,
        freq: adts[i].freq,
        channels: adts[i].channels,
        pts90: i === 0 ? pes.pts90 : null
      });
    }
  }
  return frames;
}
function hlFillPts(items, fallbackStep) {
  var known = [];
  var i;
  for (i = 0; i < items.length; i++) if (items[i].pts90 != null) known.push(i);
  if (!known.length) {
    for (i = 0; i < items.length; i++) items[i].pts90 = Math.round(i * fallbackStep);
  } else {
    var k;
    for (k = 0; k < known.length; k++) {
      var a = known[k];
      var b = k + 1 < known.length ? known[k + 1] : -1;
      var step = fallbackStep;
      if (b >= 0 && b !== a) step = (items[b].pts90 - items[a].pts90) / (b - a);
      else if (k > 0) step = (items[a].pts90 - items[known[k - 1]].pts90) / (a - known[k - 1]);
      if (!(step > 0)) step = fallbackStep;
      var from = b >= 0 ? b : items.length;
      for (i = a + 1; i < from; i++) items[i].pts90 = items[a].pts90 + step * (i - a);
    }
    if (known[0] > 0) {
      var step0 = fallbackStep;
      if (known.length > 1) step0 = (items[known[1]].pts90 - items[known[0]].pts90) / (known[1] - known[0]);
      if (!(step0 > 0)) step0 = fallbackStep;
      for (i = 0; i < known[0]; i++) items[i].pts90 = items[known[0]].pts90 - step0 * (known[0] - i);
    }
  }
  for (i = 0; i < items.length; i++) if (items[i].dts90 == null) items[i].dts90 = items[i].pts90;
}
function hlTsToTracks(bytes) {
  var demux = hlDemuxTs(bytes);
  if (demux.audioType === 0x11) demux.audioPes = [];
  var aus = hlAccessUnits(demux.videoPes);
  if (!aus.length) throw new Error('没有解出视频帧');
  var sps = null;
  var pps = [];
  var ai;
  for (ai = 0; ai < aus.length && !sps; ai++) {
    for (var ni = 0; ni < aus[ai].nals.length; ni++) {
      var ty = aus[ai].nals[ni][0] & 0x1f;
      if (ty === 7 && !sps) sps = aus[ai].nals[ni];
      if (ty === 8 && pps.length < 4) pps.push(aus[ai].nals[ni]);
    }
  }
  if (!sps || !pps.length) throw new Error('没有找到 H.264 参数集');
  var info = hlParseSps(sps);
  if (!(info.width > 0) || !(info.height > 0)) throw new Error('读不出视频宽高');
  hlFillPts(aus, 3000);
  var videoSamples = [];
  for (ai = 0; ai < aus.length; ai++) {
    var kept = [];
    var key = false;
    for (ni = 0; ni < aus[ai].nals.length; ni++) {
      ty = aus[ai].nals[ni][0] & 0x1f;
      if (ty === 9 || ty === 12) continue;
      if (ty === 5) key = true;
      kept.push(aus[ai].nals[ni]);
    }
    if (!kept.length) continue;
    videoSamples.push({
      data: hlNalsToAvcc(kept),
      pts90: aus[ai].pts90,
      dts90: aus[ai].dts90,
      key: key
    });
  }
  var audio = null;
  var frames = demux.audioPes.length ? hlAacFrames(demux.audioPes) : [];
  if (frames.length) {
    var rate = HL_AAC_RATES[frames[0].freq] || 44100;
    var channels = frames[0].channels || 2;
    var step = 1024 * 90000 / rate;
    hlFillPts(frames, step);
    audio = { channels: channels, sampleRate: rate, asc: null, frames: frames };
  }
  return { videoSamples: videoSamples, audio: audio, avcC: hlBuildAvcc(sps, pps), width: info.width, height: info.height };
}
function hlUs(units, scale) {
  return Math.round(units * 1000000 / scale);
}
function hlPrepSamples(samples) {
  if (samples.length > 1) samples.sort(function(a, b) { return a.dtsUs - b.dtsUs || a.ptsUs - b.ptsUs; });
  var last = -1;
  var i;
  for (i = 0; i < samples.length; i++) {
    if (samples[i].dtsUs <= last) {
      var add = last + 1 - samples[i].dtsUs;
      samples[i].dtsUs += add;
      samples[i].ptsUs += add;
    }
    last = samples[i].dtsUs;
    if (i + 1 < samples.length) {
      var d = samples[i + 1].dtsUs - samples[i].dtsUs;
      if (d > 0) samples[i].durUs = d;
    }
    if (!(samples[i].durUs > 0)) samples[i].durUs = 1;
  }
}
function hlShift(vSamples, aSamples) {
  var min = 0;
  var i;
  for (i = 0; i < vSamples.length; i++) {
    if (vSamples[i].dtsUs < min) min = vSamples[i].dtsUs;
    if (vSamples[i].ptsUs < min) min = vSamples[i].ptsUs;
  }
  for (i = 0; i < aSamples.length; i++) {
    if (aSamples[i].dtsUs < min) min = aSamples[i].dtsUs;
    if (aSamples[i].ptsUs < min) min = aSamples[i].ptsUs;
  }
  if (min < 0) {
    for (i = 0; i < vSamples.length; i++) { vSamples[i].dtsUs -= min; vSamples[i].ptsUs -= min; }
    for (i = 0; i < aSamples.length; i++) { aSamples[i].dtsUs -= min; aSamples[i].ptsUs -= min; }
  }
}
function hlMux(video, audio) {
  var target = new ArrayBufferTarget();
  var opts = { target: target, firstTimestampBehavior: 'cross-track-offset', fastStart: 'in-memory' };
  if (video) opts.video = { codec: 'avc', width: video.width, height: video.height };
  if (audio) opts.audio = { codec: 'aac', numberOfChannels: audio.channels, sampleRate: audio.sampleRate };
  var muxer = new Muxer(opts);
  var vMeta = video ? { decoderConfig: { codec: 'avc', description: video.avcC } } : null;
  var aMeta = (audio && audio.asc) ? { decoderConfig: { codec: 'aac', description: audio.asc, numberOfChannels: audio.channels, sampleRate: audio.sampleRate } } : null;
  var order = [];
  if (video && video.samples.length) order.push('v');
  if (audio && audio.samples.length) order.push('a');
  if (order.length === 2) {
    var v0 = video.samples[0].dtsUs;
    var a0 = audio.samples[0].dtsUs;
    if (a0 < v0) order = ['a', 'v'];
  }
  var pass;
  for (pass = 0; pass < order.length; pass++) {
    var samples = order[pass] === 'v' ? video.samples : audio.samples;
    var si;
    for (si = 0; si < samples.length; si++) {
      var s = samples[si];
      if (order[pass] === 'v') {
        muxer.addVideoChunkRaw(s.data, s.key ? 'key' : 'delta', s.ptsUs, s.durUs, si === 0 ? vMeta : undefined, s.ptsUs - s.dtsUs);
      } else {
        muxer.addAudioChunkRaw(s.data, 'key', s.ptsUs, s.durUs, si === 0 ? (aMeta || undefined) : undefined);
      }
    }
  }
  muxer.finalize();
  return new Uint8Array(target.buffer);
}
function hlSamplesFromFmp4(initBuf, segBufs) {
  var info = hlParseInit(initBuf);
  var videoTrack = null;
  var audioTrack = null;
  var i;
  for (i = 0; i < info.tracks.length; i++) {
    if (info.tracks[i].kind === 'video' && !videoTrack) videoTrack = info.tracks[i];
    if (info.tracks[i].kind === 'audio' && !audioTrack) audioTrack = info.tracks[i];
  }
  var vSamples = [];
  var aSamples = [];
  for (i = 0; i < segBufs.length; i++) {
    var byId = hlParseFrags(segBufs[i], info);
    var id;
    for (id in byId) {
      if (!Object.prototype.hasOwnProperty.call(byId, id)) continue;
      var tr = null;
      var t;
      for (t = 0; t < info.tracks.length; t++) if (String(info.tracks[t].id) === String(id)) tr = info.tracks[t];
      if (!tr) continue;
      var list = byId[id];
      var s;
      for (s = 0; s < list.length; s++) {
        var sample = {
          data: list[s].data,
          ptsUs: hlUs(list[s].pts, tr.timescale),
          dtsUs: hlUs(list[s].dts, tr.timescale),
          durUs: hlUs(list[s].dur, tr.timescale) || 1,
          key: tr.kind === 'audio' ? true : list[s].key
        };
        if (tr.kind === 'video') vSamples.push(sample);
        else aSamples.push(sample);
      }
    }
    segBufs[i] = null;
  }
  return { info: info, videoTrack: videoTrack, audioTrack: audioTrack, vSamples: vSamples, aSamples: aSamples };
}
async function hlMapPool(items, limit, fn) {
  var out = new Array(items.length);
  var next = 0;
  async function worker() {
    while (next < items.length) {
      var idx = next++;
      out[idx] = await fn(items[idx], idx);
    }
  }
  var n = Math.min(limit, items.length);
  var jobs = [];
  for (var i = 0; i < n; i++) jobs.push(worker());
  await Promise.all(jobs);
  return out;
}
async function hlDecrypt(bytes, keyBytes, iv) {
  var subtle = (typeof crypto !== 'undefined' && crypto.subtle) ? crypto.subtle : null;
  if (!subtle) throw hlFail('这个浏览器没有 Web Crypto，解不了 AES-128');
  var cryptoKey = await subtle.importKey('raw', keyBytes, { name: 'AES-CBC' }, false, ['decrypt']);
  var plain = await subtle.decrypt({ name: 'AES-CBC', iv: iv }, cryptoKey, bytes);
  return new Uint8Array(plain);
}
async function assembleHls(playlistUrl, hooks) {
  function stopped() { return hooks.stopped && hooks.stopped(); }
  async function text(url) {
    if (stopped()) throw hlAbort();
    return hooks.fetchText(url);
  }
  async function bytesOf(url, range) {
    if (stopped()) throw hlAbort();
    var header = null;
    if (range) header = 'bytes=' + range.start + '-' + (range.start + range.length - 1);
    var bytes = await hooks.fetchBytes(url, header);
    if (range && bytes.length !== range.length) {
      if (bytes.length >= range.start + range.length) bytes = bytes.subarray(range.start, range.start + range.length);
      else if (bytes.length > range.length) bytes = bytes.subarray(0, range.length);
    }
    return bytes;
  }
  async function mediaOf(url) {
    var parsed = hlParsePlaylist(await text(url), url);
    if (parsed.kind === 'master') {
      var variant = hlPickVariant(parsed);
      var audioUrl = hlPickAudio(parsed, variant, url);
      var media = hlParsePlaylist(await text(variant.uri), variant.uri);
      if (media.kind !== 'media') throw new Error('视频播放列表无效');
      var audio = null;
      if (audioUrl) {
        audio = hlParsePlaylist(await text(audioUrl), audioUrl);
        if (audio.kind !== 'media') audio = null;
      }
      return { media: media, audio: audio };
    }
    return { media: parsed, audio: null };
  }
  var loaded = await mediaOf(playlistUrl);
  var media = loaded.media;
  var audioPl = loaded.audio;
  if (!media.segments.length) throw new Error('播放列表里没有分片');
  if (media.segments.length > 4000 || (audioPl && audioPl.segments.length > 4000)) {
    throw hlFail('这条视频的分片太多，为了避免浏览器崩溃，没有继续打包');
  }
  var keyCache = {};
  async function keyFor(uri) {
    if (!uri) throw new Error('加密播放列表没有密钥地址');
    if (!keyCache[uri]) {
      keyCache[uri] = bytesOf(uri, null).then(function(b) {
        if (!b || b.length < 16) throw new Error('密钥长度不对');
        return b.subarray(0, 16);
      });
    }
    return keyCache[uri];
  }
  async function loadSeg(seg) {
    if (stopped()) throw hlAbort();
    var raw = await bytesOf(seg.url, seg.range);
    if (seg.keyUri) raw = await hlDecrypt(raw, await keyFor(seg.keyUri), seg.iv);
    return raw;
  }
  var mapBytes = null;
  if (media.mapUrl) mapBytes = await bytesOf(media.mapUrl, media.mapRange);
  var audioMap = null;
  if (audioPl && audioPl.mapUrl) audioMap = await bytesOf(audioPl.mapUrl, audioPl.mapRange);
  var segs = await hlMapPool(media.segments, 3, loadSeg);
  var audioSegs = audioPl ? await hlMapPool(audioPl.segments, 3, loadSeg) : null;
  if (stopped()) throw hlAbort();
  var total = mapBytes ? mapBytes.length : 0;
  var i;
  for (i = 0; i < segs.length; i++) total += segs[i].length;
  if (audioMap) total += audioMap.length;
  if (audioSegs) for (i = 0; i < audioSegs.length; i++) total += audioSegs[i].length;
  if (total > 150 * 1024 * 1024) throw hlFail('这条视频的分片加起来太大，为了避免浏览器崩溃，没有继续打包');
  if (hooks.reserve) hooks.reserve(total);
  if (stopped()) throw hlAbort();

  var output;
  var first = segs[0];
  var tsDet = hlDetectTs(first);
  var looksFmp4 = mapBytes || (first.length > 8 && hlFour(first, 4) === 'ftyp') || (first.length > 8 && (hlFour(first, 4) === 'styp' || hlFour(first, 4) === 'moof'));
  if (!audioPl && mapBytes && looksFmp4 && !tsDet) {
    var parts = [mapBytes];
    for (i = 0; i < segs.length; i++) parts.push(segs[i]);
    output = hlConcat(parts);
    segs = null;
  } else if (looksFmp4 && mapBytes) {
    var videoParsed = hlSamplesFromFmp4(mapBytes, segs);
    segs = null;
    var aSamples = [];
    var audioMeta = null;
    if (audioPl && audioMap) {
      var audioParsed = hlSamplesFromFmp4(audioMap, audioSegs);
      audioSegs = null;
      aSamples = audioParsed.aSamples;
      audioMeta = audioParsed.audioTrack;
      if (!aSamples.length && videoParsed.aSamples.length) {
        aSamples = videoParsed.aSamples;
        audioMeta = videoParsed.audioTrack;
      }
    } else {
      aSamples = videoParsed.aSamples;
      audioMeta = videoParsed.audioTrack;
    }
    if (!videoParsed.videoTrack || !videoParsed.vSamples.length) throw hlFail('播放列表里没有 H.264 视频');
    if (!videoParsed.videoTrack.avcC) throw new Error('没有找到 avcC');
    hlPrepSamples(videoParsed.vSamples);
    if (aSamples.length) hlPrepSamples(aSamples);
    hlShift(videoParsed.vSamples, aSamples);
    output = hlMux({
      width: videoParsed.videoTrack.width,
      height: videoParsed.videoTrack.height,
      avcC: videoParsed.videoTrack.avcC,
      samples: videoParsed.vSamples
    }, (audioMeta && aSamples.length) ? {
      channels: audioMeta.channels || 2,
      sampleRate: audioMeta.sampleRate || 44100,
      asc: audioMeta.asc || null,
      samples: aSamples
    } : null);
    videoParsed = null;
    aSamples = null;
  } else if (tsDet || (first.length && first[0] === 0x47)) {
    if (audioPl) {
      var vTs = hlTsToTracks(hlConcat(segs));
      segs = null;
      var aTs = null;
      try { aTs = hlTsToTracks(hlConcat(audioSegs)); } catch (e) { aTs = null; }
      audioSegs = null;
      var vSamples = [];
      for (i = 0; i < vTs.videoSamples.length; i++) {
        vSamples.push({
          data: vTs.videoSamples[i].data,
          ptsUs: hlUs(vTs.videoSamples[i].pts90, 90000),
          dtsUs: hlUs(vTs.videoSamples[i].dts90, 90000),
          durUs: 1,
          key: vTs.videoSamples[i].key
        });
      }
      var useAudio = (aTs && aTs.audio) ? aTs.audio : vTs.audio;
      var aSamples2 = [];
      if (useAudio) {
        for (i = 0; i < useAudio.frames.length; i++) {
          aSamples2.push({
            data: useAudio.frames[i].data,
            ptsUs: hlUs(useAudio.frames[i].pts90, 90000),
            dtsUs: hlUs(useAudio.frames[i].dts90 == null ? useAudio.frames[i].pts90 : useAudio.frames[i].dts90, 90000),
            durUs: Math.round(1024 * 1000000 / useAudio.sampleRate),
            key: true
          });
        }
      }
      hlPrepSamples(vSamples);
      if (aSamples2.length) hlPrepSamples(aSamples2);
      hlShift(vSamples, aSamples2);
      output = hlMux({
        width: vTs.width, height: vTs.height, avcC: vTs.avcC, samples: vSamples
      }, aSamples2.length ? {
        channels: useAudio.channels, sampleRate: useAudio.sampleRate, asc: null, samples: aSamples2
      } : null);
    } else {
      var joined = hlConcat(segs);
      segs = null;
      var ts = hlTsToTracks(joined);
      joined = null;
      var vs = [];
      for (i = 0; i < ts.videoSamples.length; i++) {
        vs.push({
          data: ts.videoSamples[i].data,
          ptsUs: hlUs(ts.videoSamples[i].pts90, 90000),
          dtsUs: hlUs(ts.videoSamples[i].dts90, 90000),
          durUs: 1,
          key: ts.videoSamples[i].key
        });
      }
      var as = [];
      if (ts.audio) {
        for (i = 0; i < ts.audio.frames.length; i++) {
          as.push({
            data: ts.audio.frames[i].data,
            ptsUs: hlUs(ts.audio.frames[i].pts90, 90000),
            dtsUs: hlUs(ts.audio.frames[i].dts90 == null ? ts.audio.frames[i].pts90 : ts.audio.frames[i].dts90, 90000),
            durUs: Math.round(1024 * 1000000 / ts.audio.sampleRate),
            key: true
          });
        }
      }
      hlPrepSamples(vs);
      if (as.length) hlPrepSamples(as);
      hlShift(vs, as);
      output = hlMux({
        width: ts.width, height: ts.height, avcC: ts.avcC, samples: vs
      }, as.length ? { channels: ts.audio.channels, sampleRate: ts.audio.sampleRate, asc: null, samples: as } : null);
    }
  } else {
    throw hlFail('这种播放列表不是 H.264 的 TS 或 fMP4，脚本拼不了');
  }
  if (!output || output.length < 12 || hlFour(output, 4) !== 'ftyp') throw new Error('拼出来的不是 MP4');
  return output;
}

  /* HLS_LIB_END */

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
    if (SITE.id === 'danbooru' && typeof crawlDanbooru === 'function') {
      await crawlDanbooru(ep);
      return;
    }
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

  function dboFileItem(postId, fileUrl, altUrl, extHint) {
    const extFromUrl = (String(fileUrl).split('?')[0].match(/\.([a-z0-9]+)$/i) || [])[1];
    const ext = safeExt(extFromUrl || extHint || 'jpg');
    let mediaType = 'photo';
    if (ext === 'mp4' || ext === 'webm') mediaType = 'video';
    else if (ext === 'gif') mediaType = 'gif';
    else if (ext === 'zip') mediaType = 'ugoira';
    const item = { id: 'dbo_' + postId, url: fileUrl, ext: ext, mediaType: mediaType, rank: 0 };
    if (altUrl && altUrl !== fileUrl) item.fallbackUrl = altUrl;
    return item;
  }

  function finishDboOriginal(item, ok) {
    if (!item || !item.dboPost || item.dboSettled) return;
    item.dboSettled = true;
    const job = dboJobs.get(item.dboPost);
    if (!job) {
      if (!ok) {
        failedIds.add(item.id);
        scheduleIdleCheck();
      }
      return;
    }
    if (ok) job.anyOk = true;
    job.pending = Math.max(0, (job.pending || 0) - 1);
    if (!ok && job.pending === 0 && !job.anyOk && !job.fallbackQueued) {
      if (job.url) {
        job.fallbackQueued = true;
        statusNote = '有来源原图没下到，改下 Danbooru 上的最高清文件。';
        addFoundItems([dboFileItem(item.dboPost, job.url, job.altUrl, job.ext)]);
        refreshStat();
      } else {
        failedIds.add(item.id);
        scheduleIdleCheck();
      }
    }
  }

  /* DBO_CRAWL_START */
  /* DBO_PURE_START */
  function extractUrls(text) {
    if (!text) return [];
    const s = String(text).replace(/&amp;/g, '&').replace(/\\u0026/gi, '&').replace(/\\\//g, '/').replace(/\\u002F/gi, '/');
    const out = [];
    const re = /https?:\/\/[^\s"'<>\\)\]]+/gi;
    let m;
    while ((m = re.exec(s))) {
      const u = m[0].replace(/[),.;]+$/g, '');
      if (u) out.push(u);
    }
    return out;
  }

  function isDanbooruFileUrl(url) {
    let h = '';
    try { h = new URL(url).hostname.toLowerCase(); } catch (e) { return false; }
    if (h !== 'cdn.donmai.us' && h !== 'danbooru.donmai.us' && !h.endsWith('.donmai.us')) return false;
    return /\.(?:jpe?g|png|gif|webp|mp4|webm|zip)(?:$|\?)/i.test(url);
  }

  function danbooruFileRank(url) {
    const path = String(url || '').toLowerCase();
    if (path.indexOf('/original/') !== -1) return 400;
    if (path.indexOf('/sample/') !== -1 || path.indexOf('sample-') !== -1) return 200;
    if (path.indexOf('/preview/') !== -1 || path.indexOf('/180x180/') !== -1 || path.indexOf('/360x360/') !== -1) return 10;
    if (/\/data\/[a-f0-9]{2}\/[a-f0-9]{2}\//i.test(path)) return 350;
    return 40;
  }

  function bestDanbooruUrl(urls) {
    let best = '';
    let rank = -1;
    (urls || []).forEach(function(u) {
      if (!isDanbooruFileUrl(u)) return;
      const r = danbooruFileRank(u);
      if (r > rank) { rank = r; best = u; }
    });
    return best;
  }

  function classifyPage(url) {
    let u;
    try { u = new URL(url); } catch (e) { return null; }
    const h = u.hostname.toLowerCase();
    const path = u.pathname || '';
    if (h === 'x.com' || h === 'twitter.com' || h === 'mobile.twitter.com' || h.endsWith('.x.com') || h.endsWith('.twitter.com') || h === 'fxtwitter.com' || h === 'vxtwitter.com' || h === 'fixupx.com') {
      const m = path.match(/\/status(?:es)?\/(\d+)/);
      return m ? { type: 'twitter', id: m[1] } : null;
    }
    if (h === 'pixiv.net' || h.endsWith('.pixiv.net')) {
      if (h.indexOf('sketch.') === 0) {
        const sm = path.match(/\/@[^/]+\/(\d{4,})/);
        return sm ? { type: 'html', url: url } : null;
      }
      const m = path.match(/\/artworks\/(\d+)/) || u.search.match(/[?&]illust_id=(\d+)/);
      return m ? { type: 'pixiv', id: m[1] } : null;
    }
    if (h === 'bsky.app' || h.endsWith('.bsky.app')) {
      const m = path.match(/\/profile\/([^/]+)\/post\/([^/?#]+)/);
      if (!m) return null;
      return { type: 'bsky', handle: decodeURIComponent(m[1]), rkey: decodeURIComponent(m[2]) };
    }
    if (h === 'deviantart.com' || h.endsWith('.deviantart.com')) {
      if (path.indexOf('/art/') !== -1) return { type: 'html', url: url };
      return null;
    }
    if (h === 'tumblr.com' || h.endsWith('.tumblr.com')) {
      if (h.indexOf('media.') === 0) return null;
      if (/\/(?:post|image)\/\d+/.test(path) || /\/\d{6,}(?:\/|$)/.test(path)) return { type: 'html', url: url };
      return null;
    }
    return null;
  }

  function dedupeMedia(items) {
    const map = new Map();
    (items || []).forEach(function(item) {
      if (!item || !item.id) return;
      const prev = map.get(item.id);
      if (!prev) { map.set(item.id, item); return; }
      const pr = prev.rank || 0;
      const ir = item.rank || 0;
      const blocked = !prev.hls && item.hls && pr <= 1;
      const better = !blocked && (ir > pr || (ir === pr && prev.hls && !item.hls));
      if (better) map.set(item.id, item);
    });
    return Array.from(map.values());
  }

  function decideDanbooruKind(urls, parseMedia) {
    const direct = [];
    const pages = [];
    const seenPage = new Set();
    (urls || []).forEach(function(u) {
      if (!u || isDanbooruFileUrl(u)) return;
      let parsed = null;
      try { parsed = parseMedia ? parseMedia(u) : null; } catch (e) { parsed = null; }
      if (parsed) { direct.push(parsed); return; }
      const page = classifyPage(u);
      if (!page) return;
      const key = page.type + ':' + (page.id || page.url || '') + ':' + (page.handle || '') + ':' + (page.rkey || '');
      if (seenPage.has(key)) return;
      seenPage.add(key);
      pages.push(page);
    });
    return { file: bestDanbooruUrl(urls), direct: dedupeMedia(direct), pages: pages };
  }
  /* DBO_PURE_END */

  function parseExternalMedia(url) {
    return parseTwitterMedia(url) || parseBlueskyMedia(url) || parsePixivMedia(url) || parseDeviantArtMedia(url, '') || parseTumblrMedia(url, '');
  }

  function queueDboFile(postId, fileUrl, altUrl, extHint) {
    if (!fileUrl) return;
    const job = dboJobs.get(postId) || { pending: 0, anyOk: false, fallbackQueued: false, url: fileUrl, altUrl: altUrl || '', ext: extHint || '' };
    job.url = fileUrl;
    job.altUrl = altUrl || job.altUrl || '';
    job.ext = extHint || job.ext || '';
    job.fallbackQueued = true;
    dboJobs.set(postId, job);
    addFoundItems([dboFileItem(postId, fileUrl, altUrl, extHint)]);
  }

  function queueOriginals(postId, items, fileUrl, altUrl, extHint) {
    const list = dedupeMedia(items).slice(0, 48);
    const job = dboJobs.get(postId) || { pending: 0, anyOk: false, fallbackQueued: false, url: '', altUrl: '', ext: '' };
    if (fileUrl) job.url = fileUrl;
    if (altUrl) job.altUrl = altUrl;
    if (extHint) job.ext = extHint;
    const fresh = [];
    list.forEach(function(item) {
      if (doneIds.has(item.id) || captured.has(item.id)) { job.anyOk = true; return; }
      item.maxAttempts = 3;
      item.dboPost = postId;
      item.dboSettled = false;
      fresh.push(item);
      job.pending++;
    });
    dboJobs.set(postId, job);
    if (fresh.length) addFoundItems(fresh);
    if (!fresh.length && job.pending === 0 && !job.anyOk && !job.fallbackQueued && job.url) queueDboFile(postId, job.url, job.altUrl, job.ext);
  }

  function itemUrlsForPost(postId) {
    const bag = [];
    const seen = new Set();
    function take(node) {
      if (!node) return;
      extractUrls(node.outerHTML || '').forEach(function(u) {
        if (seen.has(u)) return;
        seen.add(u);
        bag.push(u);
      });
    }
    take(document.getElementById('post_' + postId));
    document.querySelectorAll('a[href*="/posts/"]').forEach(function(a) {
      const hm = (a.getAttribute('href') || '').match(/\/posts\/(\d+)/);
      if (!hm || hm[1] !== String(postId)) return;
      let node = a;
      let chosen = a;
      for (let depth = 0; depth < 6 && node; depth++) {
        if (node.id === 'post_' + postId) { chosen = node; break; }
        node = node.parentElement;
      }
      take(chosen);
    });
    const own = location.pathname.match(/\/posts\/(\d+)/);
    if (own && own[1] === String(postId)) {
      take(document.getElementById('image'));
      document.querySelectorAll('[id*="source"], [id*="Source"]').forEach(take);
    }
    return bag;
  }

  function collectDanbooruIds() {
    const ids = [];
    const seen = new Set();
    function add(id) {
      if (!id || seen.has(id)) return;
      seen.add(String(id));
      ids.push(String(id));
    }
    const own = location.pathname.match(/\/posts\/(\d+)/);
    if (own) add(own[1]);
    document.querySelectorAll('a[href]').forEach(function(a) {
      const m = (a.getAttribute('href') || '').match(/\/posts\/(\d+)/);
      if (m) add(m[1]);
    });
    document.querySelectorAll('[id^="post_"]').forEach(function(el) {
      const m = (el.id || '').match(/^post_(\d+)$/);
      if (m) add(m[1]);
    });
    return ids;
  }

  function absorbPostJson(data, into) {
    if (!data) return;
    if (Array.isArray(data)) {
      data.forEach(function(p) { if (p && p.id != null) into.set(String(p.id), p); });
      return;
    }
    if (data.id != null && (data.file_url || data.large_file_url || data.preview_file_url || data.source)) into.set(String(data.id), data);
    if (Array.isArray(data.posts)) absorbPostJson(data.posts, into);
  }

  async function fetchDanbooruRecords(ids) {
    const into = new Map();
    try {
      let path = location.pathname;
      if (!/\.json$/i.test(path)) path += '.json';
      absorbPostJson(await getJson(path + location.search, { 'Accept': 'application/json' }), into);
    } catch (e) {}
    const missing = ids.filter(function(id) { return !into.has(id); });
    for (let i = 0; i < missing.length; i += 40) {
      if (!isRunning) break;
      const chunk = missing.slice(i, i + 40);
      try {
        absorbPostJson(await getJson('/posts.json?limit=' + chunk.length + '&tags=' + encodeURIComponent('id:' + chunk.join(',')), { 'Accept': 'application/json' }), into);
      } catch (e) {}
      if (i + 40 < missing.length) await sleep(getRandomDelay(60, 100));
    }
    return into;
  }

  function urlsFromRecord(post) {
    const urls = [];
    if (!post) return urls;
    if (post.file_url) urls.push(post.file_url);
    if (post.large_file_url) urls.push(post.large_file_url);
    if (post.preview_file_url) urls.push(post.preview_file_url);
    if (post.source) extractUrls(String(post.source)).forEach(function(u) { urls.push(u); });
    return urls;
  }

  async function mediaFromHtml(url) {
    const html = await gmGetText(url, { 'Referer': refererFor(url), 'Accept': 'text/html' });
    const found = [];
    extractUrls(html).forEach(function(u) {
      const item = parseExternalMedia(u);
      if (item) found.push(item);
    });
    return dedupeMedia(found).slice(0, 8);
  }

  async function resolvePixiv(illustId) {
    const headers = { 'Referer': 'https://www.pixiv.net/', 'Accept': 'application/json' };
    const data = JSON.parse(await gmGetText('https://www.pixiv.net/ajax/illust/' + illustId + '/pages?lang=zh', headers));
    const list = [];
    if (data && !data.error && Array.isArray(data.body)) {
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
    }
    return list;
  }

  async function resolveTwitter(statusId) {
    const data = JSON.parse(await gmGetText('https://cdn.syndication.twimg.com/tweet-result?id=' + encodeURIComponent(statusId) + '&lang=en', {
      'Referer': 'https://platform.twitter.com/',
      'Accept': 'application/json'
    }));
    const urls = [];
    ((data && (data.mediaDetails || data.media)) || []).forEach(function(m) {
      if (!m) return;
      if (m.media_url_https) urls.push(m.media_url_https);
      const variants = m.video_info && m.video_info.variants;
      if (variants) variants.forEach(function(v) { if (v && v.url) urls.push(v.url); });
    });
    ((data && data.photos) || []).forEach(function(p) { if (p && p.url) urls.push(p.url); });
    const found = [];
    urls.forEach(function(u) {
      const item = parseExternalMedia(u);
      if (item) found.push(item);
    });
    return dedupeMedia(found).slice(0, 8);
  }

  function walkBskyEmbed(embed, urls) {
    if (!embed || typeof embed !== 'object') return;
    if (embed.playlist) urls.push(embed.playlist);
    (embed.images || []).forEach(function(im) {
      if (!im) return;
      if (im.fullsize) urls.push(im.fullsize);
      else if (im.thumb) urls.push(im.thumb);
    });
    if (embed.media) walkBskyEmbed(embed.media, urls);
    const rec = embed.record;
    if (rec) {
      if (Array.isArray(rec.embeds)) rec.embeds.forEach(function(e) { walkBskyEmbed(e, urls); });
      if (rec.record) walkBskyEmbed(rec.record, urls);
    }
  }

  async function resolveBsky(handle, rkey) {
    let did = handle;
    if (handle.indexOf('did:') !== 0) {
      const ident = JSON.parse(await gmGetText('https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle?handle=' + encodeURIComponent(handle), { 'Accept': 'application/json' }));
      did = ident && ident.did;
    }
    if (!did) return [];
    const uri = 'at://' + did + '/app.bsky.feed.post/' + rkey;
    const data = JSON.parse(await gmGetText('https://public.api.bsky.app/xrpc/app.bsky.feed.getPosts?uris=' + encodeURIComponent(uri), { 'Accept': 'application/json' }));
    const urls = [];
    ((data && data.posts) || []).forEach(function(post) { walkBskyEmbed(post && post.embed, urls); });
    const found = [];
    urls.forEach(function(u) {
      const item = parseExternalMedia(u);
      if (item) found.push(item);
    });
    return dedupeMedia(found).slice(0, 8);
  }

  async function resolvePages(pages, ep) {
    const found = [];
    const list = pages.slice(0, 3);
    for (let i = 0; i < list.length; i++) {
      if (!isRunning || ep !== sessionEpoch || isMemoryPaused) break;
      const page = list[i];
      try {
        let part = [];
        if (page.type === 'pixiv') part = await resolvePixiv(page.id);
        else if (page.type === 'twitter') part = await resolveTwitter(page.id);
        else if (page.type === 'bsky') part = await resolveBsky(page.handle, page.rkey);
        else if (page.type === 'html') part = await mediaFromHtml(page.url);
        part.forEach(function(item) { found.push(item); });
        if (found.length) break;
      } catch (e) {}
      if (i + 1 < list.length) await sleep(getRandomDelay(60, 100));
    }
    return dedupeMedia(found).slice(0, 48);
  }

  async function crawlDanbooru(ep) {
    const ids = collectDanbooruIds();
    const todo = ids.filter(function(id) { return dboEpochSeen.get(id) !== ep; });
    if (!todo.length) return;
    if (!statusNote || statusNote.indexOf('播放列表') === -1) {
      statusNote = '正在看这一页的 ' + todo.length + ' 条。';
      refreshStat();
    }
    let records = new Map();
    try { records = await fetchDanbooruRecords(todo); } catch (e) { records = new Map(); }
    if (!isRunning || ep !== sessionEpoch) return;
    const pageJobs = [];
    for (let i = 0; i < todo.length; i++) {
      if (!isRunning || ep !== sessionEpoch || isMemoryPaused) return;
      const id = todo[i];
      const rec = records.get(id) || null;
      const urls = urlsFromRecord(rec).concat(itemUrlsForPost(id));
      const extHint = rec && rec.file_ext;
      const alt = rec && rec.large_file_url;
      const plan = decideDanbooruKind(urls, parseExternalMedia);
      const fileUrl = (rec && rec.file_url) || plan.file;
      const altUrl = (alt && alt !== fileUrl) ? alt : '';
      if (plan.direct.length) {
        queueOriginals(id, plan.direct, fileUrl, altUrl, extHint);
        dboEpochSeen.set(id, ep);
      } else if (plan.pages.length) {
        pageJobs.push({ id: id, pages: plan.pages, fileUrl: fileUrl, altUrl: altUrl, extHint: extHint });
      } else if (fileUrl) {
        queueDboFile(id, fileUrl, altUrl, extHint);
        dboEpochSeen.set(id, ep);
      } else {
        dboEpochSeen.set(id, ep);
      }
    }
    let cursor = 0;
    async function takePageJob() {
      while (cursor < pageJobs.length) {
        if (!isRunning || ep !== sessionEpoch || isMemoryPaused) return;
        const job = pageJobs[cursor++];
        let resolved = [];
        try { resolved = await resolvePages(job.pages, ep); } catch (e) { resolved = []; }
        if (!isRunning || ep !== sessionEpoch) return;
        if (resolved.length) queueOriginals(job.id, resolved, job.fileUrl, job.altUrl, job.extHint);
        else if (job.fileUrl) queueDboFile(job.id, job.fileUrl, job.altUrl, job.extHint);
        dboEpochSeen.set(job.id, ep);
      }
    }
    const resolveSlots = Math.min(4, pageJobs.length);
    const resolveTasks = [];
    for (let s = 0; s < resolveSlots; s++) resolveTasks.push(takePageJob());
    await Promise.all(resolveTasks);
    if (ep === sessionEpoch && statusNote.indexOf('正在看这一页') === 0) statusNote = '';
    refreshStat();
  }
  /* DBO_CRAWL_END */

  function requestCrawl() {
    if (SITE.id !== 'pixiv' && SITE.id !== 'danbooru') return;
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

  function downloadSlots() {
    return SITE.id === 'danbooru' ? 6 : 3;
  }

  function startConcurrentCache() {
    if (!isRunning || isMemoryPaused) return;
    const now = Date.now();
    while (activeWorkers < downloadSlots()) {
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
          }, SITE.id === 'danbooru' ? getRandomDelay(60, 100) : 120);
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
        if (!HLS_OK || typeof assembleHls !== 'function') {
          const err = new Error('不支持 m3u8');
          err.noRetry = true;
          throw err;
        }
        statusNote = '正在把播放列表拼成 MP4…';
        refreshStat();
        const mp4 = await assembleHls(item.url, {
          fetchText: function(url) { return gmGetText(url); },
          fetchBytes: function(url, rangeHeader) { return gmDownloadRaw(url, rangeHeader); },
          stopped: function() { return !isRunning || ep !== sessionEpoch || isMemoryPaused; },
          reserve: function(extra) { considerMemoryGuard(totalCachedBytes + extra); }
        });
        if (statusNote === '正在把播放列表拼成 MP4…') statusNote = '';
        if (!mp4 || !isRunning || ep !== sessionEpoch || isMemoryPaused) return;
        got = { bytes: mp4, ext: 'mp4' };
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
      if (item.dboPost) finishDboOriginal(item, true);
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
      if (statusNote === '正在把播放列表拼成 MP4…') statusNote = '';
      if (!isRunning || ep !== sessionEpoch) return;
      if ((err && err.abort) || isMemoryPaused) return;
      if (err && err.noRetry) {
        if (item.dboPost) finishDboOriginal(item, false);
        else failedIds.add(item.id);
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
      } else if (item.dboPost) {
        finishDboOriginal(item, false);
        refreshStat();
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
    dboJobs.clear();
    dboEpochSeen.clear();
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
        (!HLS_OK
          ? '还没开始。点「开始抓取」之后才会识别和下载。不支持 m3u8。'
          : (SITE.id === 'danbooru'
            ? '还没开始。整页上每一条都会看里面的来源。原图只试 3 次，不行就改下 Danbooru 上的最高清文件。'
            : '还没开始。点「开始抓取」之后才会识别和下载。')) +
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
      msg.textContent = statusNote || (SITE.id === 'danbooru'
        ? '正在看每一条里的来源。原图只试 3 次，不行就用 Danbooru 上的最高清文件。'
        : '正在识别这一屏的图片和视频，下滑后会继续。');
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
      if (SITE.id === 'danbooru') requestCrawl();
    }
  }, 1500);
})();
