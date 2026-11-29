// TV for Init7 (TizenBrew) 0.1.13 - built by tools/build.ps1 from src/js. Do not edit.
(function () {
'use strict';
var __APP_VERSION__ = '0.1.13';
var __m = {};
// ---- polyfills.js ----
__m['polyfills'] = (function () {
// Small polyfills for older Tizen web engines (Tizen 4.0 = Chromium 56, Tizen 5.0 = Chromium 63).
// Imported first by main.js.
if (!String.prototype.padStart) {
  String.prototype.padStart = function (len, fill) {
    let s = String(this);
    const f = fill === undefined ? ' ' : String(fill);
    while (s.length < len && f) s = f + s;
    return s.slice(s.length - Math.max(len, String(this).length));
  };
}
if (!Promise.prototype.finally) {
  Promise.prototype.finally = function (fn) {
    return this.then(
      (v) => Promise.resolve(fn()).then(() => v),
      (e) =>
        Promise.resolve(fn()).then(() => {
          throw e;
        }),
    );
  };
}
const polyfilled = true;
return { polyfilled };
})();
// ---- actions.js ----
__m['actions'] = (function () {
// Cross-module actions, filled in by main.js at startup. UI modules call these instead of
// importing main.js, which keeps the module graph free of cycles.
const actions = {
  tune: (/* channel, opts */) => {},
  toast: (/* message, ms */) => {},
};
return { actions };
})();
// ---- config.js ----
__m['config'] = (function () {
// App-wide constants. __APP_VERSION__ is injected by tools/build.ps1 from package.json.
/* global __APP_VERSION__ */
const APP_ID = 'init7tv.tizenbrew';
const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.0.0-dev';

// The relay runs as the TizenBrew module service (service/relay.js) inside TizenBrew's Node.js service.
const RELAY_BASE = 'http://127.0.0.1:8077';

const API_BASE = 'https://api.tv.init7.net/api/';
const M3U_URL = 'https://api.init7.net/tvchannels.m3u';
// Full HD (1080p, HEVC) versions of 7 SRG channels, which replace the 720p ones in the lineup.
const FHD_MC_URL = 'https://www.init7.net/files/srg-fhd-mc.m3u';
const FHD_HLS_URL = 'https://www.init7.net/files/srg-fhd-hls.m3u';
const DEFAULT_LANG_ORDER = 'de';
return { APP_ID, APP_VERSION, RELAY_BASE, API_BASE, M3U_URL, FHD_MC_URL, FHD_HLS_URL, DEFAULT_LANG_ORDER };
})();
// ---- relay.js ----
__m['relay'] = (function () {
// The relay service (service/relay.js) runs inside TizenBrew's Node.js service, which TizenBrew starts
// when the module is launched. The app finds it by polling /stats; there is no Luna bus on Tizen.
const { RELAY_BASE } = __m['config'];

const WAIT_MS = 15000;
let up = false;
let probing = null;
let lastError = '';
let node = ''; // Node.js version of TizenBrew's service, from /stats
// Set by api.js once the page cannot reach Init7 itself: CORS, or TLS (api.tv.init7.net chains to
// ISRG Root X2, which a 2019 Tizen TV does not trust). From then on everything Init7 goes through the relay:
// API, logos and HLS playback.
let viaRelay = false;

function probeOnce() {
  return fetch(RELAY_BASE + '/stats', { cache: 'no-store' }).then(
    (r) => {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      up = true;
      return r.json().then(
        (s) => {
          node = (s.node || '') + (s.version ? ', Relay ' + s.version : ', Relay alt');
        },
        () => {},
      );
    },
    (e) => {
      lastError = String((e && e.message) || e);
      throw e;
    },
  );
}

// Polls until the relay answers or WAIT_MS pass. Resolves when it is up, rejects otherwise.
function probe() {
  if (up) return Promise.resolve();
  if (probing) return probing;
  const started = Date.now();
  probing = new Promise((resolve, reject) => {
    const attempt = () =>
      probeOnce().then(resolve, () => {
        if (Date.now() - started > WAIT_MS)
          reject(new Error('Relay-Dienst nicht erreichbar (' + (lastError || 'keine Antwort') + ')'));
        else setTimeout(attempt, 500);
      });
    attempt();
  }).then(
    () => {
      probing = null;
    },
    (e) => {
      probing = null;
      throw e;
    },
  );
  return probing;
}

const isInit7 = (url) => /^https:\/\/([a-z0-9-]+\.)*init7\.net\//i.test(url || '');

const relay = {
  start: () => probe().catch(() => {}),
  ready: probe,
  available: () => up,
  useRelay() {
    viaRelay = true;
  },
  usingRelay: () => viaRelay,
  lastError: () => lastError,
  node: () => node,
  // With `audioPid`, the relay delivers only that audio track.
  url: (group, audioPid) => RELAY_BASE + '/udp/' + group + (audioPid ? '?audio=' + audioPid : ''),
  // An HLS channel as one MPEG-TS stream fetched by the relay; `track` > 0 keeps only that audio track.
  hlsUrl: (playlist, track) => RELAY_BASE + '/hls?track=' + track + '&url=' + encodeURIComponent(playlist),
  // Init7's HLS playlist with its segments routed through the relay (native HLS, the relay only does TLS).
  m3u8Url: (playlist) => RELAY_BASE + '/m3u8?url=' + encodeURIComponent(playlist),
  infoUrl: (group) => RELAY_BASE + '/info/' + group,
  // Init7 API requests through the relay, for when the page may not fetch them itself.
  proxyUrl: (url) => RELAY_BASE + '/proxy?url=' + encodeURIComponent(url),
  // Channel logos come from api.tv.init7.net as well, so they need the relay in the same cases.
  logoUrl: (url) => (viaRelay && isInit7(url) ? RELAY_BASE + '/proxy?url=' + encodeURIComponent(url) : url || ''),
};
return { relay };
})();
// ---- api.js ----
__m['api'] = (function () {
// Init7 TV7 REST API (the endpoints the official Android TV app uses).
// Access is granted by the client's Init7 IP address; no login is involved.
//
// Tizen port: the page is served by TizenBrew from http://127.0.0.1:8081, and Init7 sends no CORS headers.
// So a request is tried directly first; if the engine blocks it (TypeError), this and all later requests
// go through the relay's /proxy, which adds the CORS header (only *.init7.net is allowed there).
const { API_BASE, FHD_HLS_URL, FHD_MC_URL, M3U_URL } = __m['config'];
const { relay } = __m['relay'];

// A request that never answers would otherwise hang for good (and with it the guide block it loads).
const TIMEOUT_MS = 15000;

// fetch with a time limit that also covers reading the body; `read` turns the response into the result.
// (No AbortController: Chromium 63 lacks it, so a timed-out request is only abandoned, not aborted.)
function fetchWithTimeout(url, options, read) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout: ' + url)), TIMEOUT_MS);
    fetch(url, options)
      .then((r) => {
        if (r.ok) return read(r);
        // The relay explains its failures as { error } in the body: keep that for the on-screen diagnosis.
        return r.text().then(
          (t) => {
            let detail = '';
            try {
              detail = JSON.parse(t).error || '';
            } catch (e) {
              detail = '';
            }
            throw new Error('HTTP ' + r.status + (detail ? ' – ' + detail : ''));
          },
          () => {
            throw new Error('HTTP ' + r.status);
          },
        );
      })
      .then(
        (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        (e) => {
          clearTimeout(timer);
          reject(e);
        },
      );
  });
}

// Last errors, shown on screen when the start fails (no inspector needed to diagnose on the TV).
const apiDiag = { direct: '', proxy: '' };
const msg = (e) => String((e && e.message) || e);

async function request(url, options, read) {
  if (!relay.usingRelay()) {
    try {
      return await fetchWithTimeout(url, options, read);
    } catch (e) {
      // An HTTP status is a real answer from Init7. Anything else (CORS, TLS, timeout) means the page
      // can't reach Init7 itself: switch to the relay for good.
      if (/^HTTP /.test(msg(e))) throw e;
      apiDiag.direct = msg(e);
      console.warn('[init7tv] direct request failed, switching to the relay', e);
      relay.useRelay();
    }
  }
  try {
    await relay.ready();
    return await fetchWithTimeout(relay.proxyUrl(url), options, read);
  } catch (e) {
    apiDiag.proxy = msg(e);
    throw e;
  }
}

const query = (params) =>
  Object.keys(params)
    .map((k) => encodeURIComponent(k) + '=' + encodeURIComponent(params[k]))
    .join('&');
const getText = (url) => request(url, {}, (r) => r.text());

async function getJson(url, retries = 2) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await request(url, { headers: { Accept: 'application/json' } }, (r) => r.json());
    } catch (e) {
      if (attempt >= retries) throw e;
      await new Promise((res) => setTimeout(res, 1000 * (attempt + 1)));
    }
  }
}

// Django REST pagination: the first page reports the total count, the rest is fetched in parallel.
async function getAll(path, params, pageSize) {
  const url = (offset) => API_BASE + path + '?' + query(Object.assign({}, params, { limit: pageSize, offset }));
  const first = await getJson(url(0));
  const offsets = [];
  for (let o = pageSize; o < first.count; o += pageSize) offsets.push(o);
  const rest = await Promise.all(offsets.map((o) => getJson(url(o))));
  return first.results.concat(...rest.map((p) => p.results));
}

const iso = (ms) => new Date(ms).toISOString();

const api = {
  allowed: () => getJson(API_BASE + 'v4/allowed/'),
  // Channels Init7 offers as HLS (102); the full lineup comes from the M3U.
  channels: (lang) => getAll('tvchannel/', { lang_order: lang }, 200),
  // All programmes overlapping [from, to] across every channel.
  epg: (from, to) => getAll('epg/', { stop__gte: iso(from), start__lte: iso(to) }, 500),
  // Complete lineup incl. multicast-only channels, in Init7's channel order.
  m3u: () => getText(M3U_URL),
  // Full HD versions of the SRG channels: { mc, hls } M3U texts, '' for a list that failed to load.
  fhd: () =>
    Promise.all(
      [FHD_MC_URL, FHD_HLS_URL].map((url) =>
        getText(url).catch((e) => {
          console.warn('[init7tv] FHD list not available: ' + url, e);
          return '';
        }),
      ),
    ).then(([mc, hls]) => ({ mc, hls })),
};
return { apiDiag, api };
})();
// ---- settings.js ----
__m['settings'] = (function () {
// Persistent per-TV settings (last channel, favourites, audio language, lineup cache).
// localStorage access is guarded so the module also loads outside a browser (unit tests).
const KEY = 'init7tv.settings';
let data = {};
try {
  data = JSON.parse(localStorage.getItem(KEY)) || {};
} catch (e) {
  data = {};
}

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch (e) {
    // no storage available (tests) or quota exceeded - settings stay in memory
  }
}

const settings = {
  get: (k, def) => (k in data ? data[k] : def),
  set(k, v) {
    data[k] = v;
    save();
  },
};
return { settings };
})();
// ---- channels.js ----
__m['channels'] = (function () {
// Channel lineup and favourites. Channel ids are multicast addresses ("233.50.230.80:5000"),
// the one key shared by the M3U, the channel API and the EPG.
const { settings } = __m['settings'];

const idFromSrc = (src) => String(src || '').replace(/^\w+:\/\/@?/, '');

function fromApi(c) {
  return { id: idFromSrc(c.src), name: c.name, logo: c.logo, group: c.language || '', hls: c.hls_src };
}

// The multicast address the relay plays a channel from. It differs from `id` for the Full HD channels,
// whose `id` stays the regular channel's (EPG, favourites and the last channel are keyed by it).
const streamId = (ch) => ch.stream || ch.id;

// Entries of an M3U playlist: { url, name, attr(key) } for each #EXTINF line followed by a URL.
function parseM3u(text) {
  const out = [];
  let info = null;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('#EXTINF')) {
      info = line;
    } else if (info && /^(udp|rtp|https?):\/\//.test(line)) {
      const i = info;
      out.push({
        url: line,
        name: i.slice(i.indexOf(',', i.lastIndexOf('"')) + 1).trim(),
        attr: (k) => (new RegExp(k + '="([^"]*)"').exec(i) || [])[1] || '',
      });
      info = null;
    }
  }
  return out;
}

// Init7's Full HD lists ({ mc, hls }) replace the stream of the matching channel (same `tvg-name`,
// e.g. "SRF1.ch"); name, number and id stay the same.
function applyFhd(list, fhd, tvgNames) {
  const byName = new Map();
  const entry = (name) => byName.get(name) || byName.set(name, {}).get(name);
  parseM3u(fhd.mc).forEach((e) => {
    if (/^(udp|rtp):/.test(e.url) && e.attr('tvg-name')) entry(e.attr('tvg-name')).mc = idFromSrc(e.url);
  });
  parseM3u(fhd.hls).forEach((e) => {
    if (/^https:/.test(e.url) && e.attr('tvg-name')) entry(e.attr('tvg-name')).hls = e.url;
  });
  list.forEach((c) => {
    const f = byName.get(tvgNames.get(c.id));
    if (!f) return;
    if (f.mc) c.stream = f.mc;
    if (f.hls) c.hls = f.hls;
  });
}

// Full lineup from Init7's multicast M3U; HLS URLs from the API where Init7 offers them
// (the other channels are multicast only and play through the on-TV relay).
function buildLineup(m3u, apiChannels, fhd = {}) {
  const api = apiChannels
    .filter((c) => c.visible !== false && c.has_hls !== false && c.hls_src)
    .sort((a, b) => a.langordernum - b.langordernum || a.ordernum - b.ordernum)
    .map(fromApi);
  const hls = new Map(api.map((c) => [c.id, c.hls]));
  const list = [];
  const tvgNames = new Map();
  for (const e of parseM3u(m3u)) {
    if (!/^(udp|rtp):/.test(e.url)) continue;
    const id = idFromSrc(e.url);
    if (list.some((c) => c.id === id)) continue;
    list.push({ id, name: e.name, logo: e.attr('tvg-logo'), group: e.attr('group-title'), hls: hls.get(id) || null });
    tvgNames.set(id, e.attr('tvg-name'));
  }
  // HLS channels missing from the M3U (or no M3U at all) are appended so nothing gets lost.
  api.forEach((c) => {
    if (!list.some((x) => x.id === c.id)) list.push(c);
  });
  applyFhd(list, fhd, tvgNames);
  list.forEach((c, i) => (c.num = i + 1));
  return list;
}

let all = [];
const byId = new Map();
const favs = new Set(settings.get('favourites', []));

const channels = {
  set(list) {
    all = list;
    byId.clear();
    list.forEach((c) => byId.set(c.id, c));
  },
  all: () => all,
  byId: (id) => byId.get(id) || null,
  favourites: () => all.filter((c) => favs.has(c.id)),
  isFav: (id) => favs.has(id),
  toggleFav(id) {
    if (favs.has(id)) favs.delete(id);
    else favs.add(id);
    settings.set('favourites', [...favs]);
    return favs.has(id);
  },
};
return { idFromSrc, streamId, buildLineup, channels };
})();
// ---- details.js ----
__m['details'] = (function () {
// Programme details: turns the EPG's optional fields into short display strings. Pure, no DOM.

// xmltv_ns is "season.episode/total.part", all zero-based, any part may be empty ("7..", "3.4/5.").
// Some broadcasters put a year into the season slot ("2025.."); that is not a season number, so it is dropped.
function parseEpisode(ns) {
  const m = /^\s*(\d+)?(?:\/\d+)?\s*\.\s*(\d+)?(?:\/(\d+))?\s*\./.exec(ns || '');
  if (!m) return null;
  const season = m[1] !== undefined && Number(m[1]) < 1900 ? Number(m[1]) + 1 : 0;
  const episode = m[2] !== undefined ? Number(m[2]) + 1 : 0;
  const total = m[3] !== undefined ? Number(m[3]) : 0;
  return season || episode ? { season, episode, total } : null;
}

function episodeText(ep) {
  if (!ep) return '';
  const parts = [];
  if (ep.season) parts.push('Staffel ' + ep.season);
  if (ep.episode) parts.push('Folge ' + ep.episode + (ep.total >= ep.episode ? '/' + ep.total : ''));
  return parts.join(' ');
}

// Facts for the meta line, in display order. Each entry is plain text (escape before inserting into HTML).
function metaParts(p) {
  const parts = [];
  const mins = Math.round((p.stop - p.start) / 60000);
  if (mins > 0) parts.push(mins + ' min');
  if (p.cats && p.cats.length) parts.push(p.cats.map(categoryDe).join(', '));
  const ep = episodeText(p.episode);
  if (ep) parts.push(ep);
  if (p.country) parts.push(p.country);
  if (p.age > 0) parts.push(p.age + '+');
  if (p.subtitles) parts.push('Untertitel');
  return parts;
}

const ROLES = [
  ['host', 'Moderation'],
  ['actor', 'Mit'],
  ['guest', 'Gäste'],
  ['director', 'Regie'],
];

// "With A, B, C · Director: D". At most `max` names per role, the rest is summarised as "+n".
function creditsText(credits, max = 4) {
  if (!credits || !credits.length) return '';
  const out = [];
  for (const [role, label] of ROLES) {
    const names = credits.filter((c) => c.position === role && c.name).map((c) => c.name);
    if (!names.length) continue;
    const shown = names.slice(0, max).join(', ') + (names.length > max ? ' +' + (names.length - max) : '');
    out.push(label + (label === 'Mit' ? ' ' : ': ') + shown);
  }
  return out.join(' · ');
}

// Init7's EPG categories are English; common ones shown in German, unknown ones as they come.
const CATEGORY_DE = {
  Series: 'Serie',
  Drama: 'Drama',
  Crime: 'Krimi',
  Action: 'Action',
  Sitcom: 'Sitcom',
  Comedy: 'Komödie',
  Thriller: 'Thriller',
  Family: 'Familie',
  Entertainment: 'Unterhaltung',
  Docusoap: 'Doku-Soap',
  Movie: 'Spielfilm',
  Reality: 'Reality',
  Documentary: 'Dokumentation',
  Adventure: 'Abenteuer',
  Commercial: 'Werbung',
  'True Crime': 'True Crime',
  Reportage: 'Reportage',
  Mystery: 'Mystery',
  'Sports magazine': 'Sportmagazin',
  Satire: 'Satire',
  'Science Fiction': 'Science-Fiction',
  Football: 'Fussball',
  'American Football': 'American Football',
  Fantasy: 'Fantasy',
  News: 'Nachrichten',
  Sports: 'Sport',
  Music: 'Musik',
  Children: 'Kinder',
  Animation: 'Animation',
  Romance: 'Romantik',
  Horror: 'Horror',
  Western: 'Western',
  History: 'Geschichte',
  Nature: 'Natur',
  Talk: 'Talk',
  Quiz: 'Quiz',
  Magazine: 'Magazin',
  Weather: 'Wetter',
  Travel: 'Reisen',
  Cooking: 'Kochen',
};
const categoryDe = (c) => CATEGORY_DE[c] || c;
return { parseEpisode, episodeText, metaParts, creditsText, categoryDe };
})();
// ---- epg.js ----
__m['epg'] = (function () {
// Programme guide store. Loads the whole lineup in 6-hour blocks on demand.
const { api } = __m['api'];
const { idFromSrc } = __m['channels'];
const { parseEpisode } = __m['details'];

const BLOCK = 6 * 3600000;
const KEEP_PAST = 12 * 3600000;

const REFRESH = 3 * 3600000; // schedules change: reload a block that is still relevant after this long
const REFRESH_RETRY = 5 * 60000;

// `load(from, to)` resolves to raw API programme objects; `clock` returns the time. Both injectable for tests.
function createEpgStore(load, clock = Date.now) {
  const byChannel = new Map(); // channel id -> programmes sorted by start
  const byId = new Map(); // programme id -> programme, to update in place and drop duplicates across blocks
  const blocks = new Map(); // block start -> { loading, at } (at = time of the last successful load, 0 if none)
  const listeners = new Set();

  function parse(it) {
    return {
      id: it.pk,
      chId: idFromSrc(it.channel.src),
      start: Date.parse(it.timeslot.lower),
      stop: Date.parse(it.timeslot.upper),
      title: it.title || '',
      sub: it.sub_title || '',
      desc: it.desc || '',
      cats: it.categories || [],
      country: it.country || '',
      episode: parseEpisode(it.episode_num),
      age: it.rating_system === 'age' ? Number(it.rating) || 0 : 0,
      subtitles: it.subtitles === true,
      credits: it.credits && it.credits.length ? it.credits : null,
    };
  }

  function remove(p) {
    byId.delete(p.id);
    const arr = byChannel.get(p.chId);
    if (arr) arr.splice(arr.indexOf(p), 1);
  }

  // Stores the result of load(from, to). Programmes the store has for that range which the API no
  // longer returns were cancelled or rescheduled, so they are dropped.
  function add(items, from, to) {
    const touched = new Set();
    const fresh = new Set();
    for (const it of items) {
      if (!it.channel || typeof it.channel !== 'object') continue;
      fresh.add(it.pk);
      const p = parse(it);
      const old = byId.get(p.id);
      if (old && old.chId === p.chId) {
        Object.assign(old, p);
        touched.add(byChannel.get(p.chId));
        continue;
      }
      if (old) remove(old);
      let arr = byChannel.get(p.chId);
      if (!arr) byChannel.set(p.chId, (arr = []));
      arr.push(p);
      byId.set(p.id, p);
      touched.add(arr);
    }
    for (const p of [...byId.values()]) {
      if (p.stop >= from && p.start <= to && !fresh.has(p.id)) remove(p);
    }
    touched.forEach((arr) => arr.sort((x, y) => x.start - y.start));
  }

  function prune(now = clock()) {
    const cutoff = now - KEEP_PAST;
    for (const p of [...byId.values()]) if (p.stop < cutoff) remove(p);
    for (const blockStart of [...blocks.keys()]) if (blockStart + BLOCK < cutoff) blocks.delete(blockStart);
  }

  function ensure(from, to) {
    const jobs = [];
    const now = clock();
    for (let b = Math.floor(from / BLOCK) * BLOCK; b < to; b += BLOCK) {
      let block = blocks.get(b);
      // Loaded blocks are reloaded once they are stale, unless they lie entirely in the past.
      if (block && (block.loading || now - block.at < REFRESH || b + BLOCK < now)) continue;
      if (!block) blocks.set(b, (block = { loading: false, at: 0 }));
      block.loading = true;
      const entry = block;
      jobs.push(
        load(b, b + BLOCK).then(
          (items) => {
            add(items, b, b + BLOCK);
            entry.loading = false;
            entry.at = clock();
            listeners.forEach((fn) => fn());
          },
          (e) => {
            entry.loading = false;
            // A failed first load is retried on the next ensure(); a failed refresh keeps the old data for a while.
            if (!entry.at) blocks.delete(b);
            else entry.at = clock() - REFRESH + REFRESH_RETRY;
            console.warn('[init7tv] EPG block failed', new Date(b).toISOString(), e);
          },
        ),
      );
    }
    return Promise.all(jobs);
  }

  const list = (id) => byChannel.get(id) || [];

  return {
    ensure,
    prune,
    onChange: (fn) => listeners.add(fn),
    at: (id, t) => list(id).find((p) => p.start <= t && t < p.stop) || null,
    range: (id, from, to) => list(id).filter((p) => p.stop > from && p.start < to),
    nowNext(id, t = Date.now()) {
      const arr = list(id);
      const i = arr.findIndex((p) => p.stop > t);
      if (i < 0) return {};
      return arr[i].start <= t ? { now: arr[i], next: arr[i + 1] } : { now: null, next: arr[i] };
    },
  };
}

const epg = createEpgStore((from, to) => api.epg(from, to));
return { createEpgStore, epg };
})();
// ---- util.js ----
__m['util'] = (function () {
// Remote key codes and small helpers (Samsung Tizen remote).

const KEY = {
  LEFT: 37,
  UP: 38,
  RIGHT: 39,
  DOWN: 40,
  OK: 13,
  BACK: 10009, // Tizen "Return"
  CH_UP: 427, // Tizen "ChannelUp" (registered via package.json `keys`)
  CH_DOWN: 428,
  RED: 403,
  GREEN: 404,
  YELLOW: 405,
  BLUE: 406,
  INFO: 457,
  GUIDE: 458,
};

// PC keyboard equivalents for debugging in a desktop browser (Esc/Backspace = BACK, PgUp/PgDn = CH,
// G = guide, I = info, R/A/B = red/green/blue), plus webOS' BACK code.
const KEY_ALIASES = { 27: 10009, 8: 10009, 461: 10009, 33: 427, 34: 428, 71: 458, 73: 457, 82: 403, 65: 404, 66: 406 };
function esc(s) {
  return String(s == null ? '' : s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
}

function hhmm(ms) {
  const d = new Date(ms);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

function day(ms) {
  return new Date(ms).toLocaleDateString('de-CH', { weekday: 'short', day: '2-digit', month: '2-digit' });
}

function progress(p, t = Date.now()) {
  return Math.max(0, Math.min(100, ((t - p.start) / (p.stop - p.start)) * 100));
}

// DVB/ISO 639 audio language codes as they appear in Init7 streams.
const LANG_NAMES = {
  de: 'Deutsch',
  deu: 'Deutsch',
  ger: 'Deutsch',
  en: 'Englisch',
  eng: 'Englisch',
  fr: 'Französisch',
  fra: 'Französisch',
  fre: 'Französisch',
  it: 'Italienisch',
  ita: 'Italienisch',
  rm: 'Rätoromanisch',
  roh: 'Rätoromanisch',
  mul: 'Mehrsprachig',
  qaa: 'Originalton',
  qad: 'Audiodeskription',
  nar: 'Audiodeskription',
  es: 'Spanisch',
  spa: 'Spanisch',
  pt: 'Portugiesisch',
  por: 'Portugiesisch',
  tr: 'Türkisch',
  tur: 'Türkisch',
  nl: 'Niederländisch',
  nld: 'Niederländisch',
  dut: 'Niederländisch',
  pl: 'Polnisch',
  pol: 'Polnisch',
};

// Unknown codes are shown as-is (upper case), e.g. "MIS".
function langName(code) {
  return LANG_NAMES[String(code || '').toLowerCase()] || (code ? String(code).toUpperCase() : 'Unbekannt');
}

// Tracks that should never become the remembered default language.
function isRealLanguage(code) {
  const c = String(code || '').toLowerCase();
  return !!c && !['nar', 'qad', 'mul', 'qaa', 'und'].includes(c);
}
return { KEY, KEY_ALIASES, esc, hhmm, day, progress, langName, isRealLanguage };
})();
// ---- banner.js ----
__m['banner'] = (function () {
// Channel info banner: logo, now/next, progress. Expanded mode adds the description.
const { relay } = __m['relay'];
const { channels } = __m['channels'];
const { creditsText, metaParts } = __m['details'];
const { epg } = __m['epg'];
const { esc, hhmm, progress } = __m['util'];

const root = document.getElementById('banner');
let channel = null;
let expanded = false;
let timer = 0;

function render() {
  if (!channel) return;
  const { now, next } = epg.nowNext(channel.id);
  const fav = channels.isFav(channel.id) ? '<span class="fav">★</span>' : '';
  const meta = expanded && now ? metaParts(now).join(' · ') : '';
  const credits = expanded && now ? creditsText(now.credits) : '';
  const nowHtml = now
    ? `<div class="b-now">
        <div class="b-time">${hhmm(now.start)} – ${hhmm(now.stop)}</div>
        <div class="b-title">${esc(now.title)}</div>
        ${now.sub ? `<div class="b-sub">${esc(now.sub)}</div>` : ''}
        <div class="progress"><div style="width:${progress(now).toFixed(1)}%"></div></div>
        ${meta ? `<div class="b-meta">${esc(meta)}</div>` : ''}
        ${credits ? `<div class="b-credits">${esc(credits)}</div>` : ''}
        ${expanded && now.desc ? `<div class="b-desc">${esc(now.desc)}</div>` : ''}
      </div>`
    : '<div class="b-now"><div class="b-title dim">Keine Programminformationen</div></div>';

  root.innerHTML = `
    <div class="b-head">
      <div class="logo"><img src="${esc(relay.logoUrl(channel.logo))}" alt=""></div>
      <div class="b-chan"><span class="b-num">${channel.num}</span><span class="b-name">${esc(channel.name)}</span>${fav}</div>
      <div class="b-clock">${hhmm(Date.now())}</div>
    </div>
    ${nowHtml}
    ${next ? `<div class="b-next">Danach <b>${hhmm(next.start)}</b> ${esc(next.title)}</div>` : ''}
    <div class="hints">
      <span><i class="key">OK</i>Senderliste</span>
      <span><i class="key">▲▼</i>Umschalten</span>
      <span><i class="key">◀</i>Programmführer</span>
      <span><i class="key">▶</i>Ton · Favorit · Details</span>
    </div>`;
}

function hide() {
  clearTimeout(timer);
  root.classList.add('hidden');
  expanded = false;
}

function show(ch, opts = {}) {
  channel = ch || channel;
  expanded = !!opts.expanded;
  render();
  root.classList.remove('hidden');
  clearTimeout(timer);
  timer = setTimeout(hide, expanded ? 15000 : 6000);
}

const visible = () => !root.classList.contains('hidden');

const banner = {
  show,
  hide,
  visible,
  refresh() {
    if (visible()) render();
  },
  toggleDetails() {
    if (visible() && expanded) hide();
    else show(channel, { expanded: true });
  },
};
return { banner };
})();
// ---- tracks.js ----
__m['tracks'] = (function () {
// Audio track descriptions. webOS only reports a language code per track and Init7's HLS drops the
// broadcasters' descriptors, so the relay reads them from the channel's multicast PMT (/info/<group>).
const { relay } = __m['relay'];
const { langName } = __m['util'];

const TTL = 30 * 60000;
const cache = new Map(); // channel id -> { audio, time }

// Track info for a channel from the relay, or null (no relay, timeout, no PMT).
async function fetchTrackInfo(channelId) {
  const hit = cache.get(channelId);
  if (hit && Date.now() - hit.time < TTL) return hit.audio;
  await relay.ready();
  const r = await fetch(relay.infoUrl(channelId));
  const { audio } = await r.json();
  if (audio) cache.set(channelId, { audio, time: Date.now() });
  return audio || null;
}

const cachedTrackInfo = (channelId) => {
  const hit = cache.get(channelId);
  return hit && Date.now() - hit.time < TTL ? hit.audio : null;
};

// Codes that don't name a real language: miscellaneous, multiple, undetermined and the ISO 639
// local-use range qaa–qtz (e.g. "qks" for clear speech). Broadcasters use them for special tracks,
// while Init7's HLS remux relabels the same tracks as "de".
const isSpecial = (code) => /^(mis|mul|und|zxx|nar|q[a-t][a-z])$/i.test(code || '');

const sameLang = (a, b) =>
  !a || !b || isSpecial(a) || isSpecial(b) || a === b || langName(a) === langName(b) || a.slice(0, 2) === b.slice(0, 2);

// The multicast description only applies if it lines up with what the player reports
// (HLS is a remux of the multicast stream; same tracks in the same order expected).
function matchesPlayer(info, playerLangs) {
  return !!info && info.length === playerLangs.length && info.every((t, i) => sameLang(t.lang, playerLangs[i]));
}

const PURPOSE = {
  description: 'Audiodeskription',
  clear: 'Klare Sprache',
  'spoken-subtitles': 'Gesprochene Untertitel',
  'music-effects': 'Musik & Effekte',
};

function codecLabel(t) {
  const multi = t.channels === '5.1' ? ' 5.1' : '';
  if (t.codec === 'AC-3') return 'Dolby Digital' + multi;
  if (t.codec === 'E-AC-3') return 'Dolby Digital Plus' + multi;
  return t.codec || '';
}

// { name, purpose, codec } for display; `info` may be missing (then only the language is known).
// The name prefers a real language code from either source; special codes are shown only if
// nothing better is known.
function trackLabel(playerLang, info) {
  const pmtLang = info && info.lang;
  const lang = [pmtLang, playerLang].find((c) => c && !isSpecial(c)) || pmtLang || playerLang;
  return {
    name: langName(lang),
    purpose: (info && PURPOSE[info.purpose]) || '',
    codec: info ? codecLabel(info) : '',
  };
}

const labelText = (l) => [l.name, l.purpose].filter(Boolean).join(' · ');
return { fetchTrackInfo, cachedTrackInfo, matchesPlayer, trackLabel, labelText };
})();
// ---- player.js ----
__m['player'] = (function () {
// Native Tizen media pipeline behind <video> (TizenBrew pages have no webapis/AVPlay). The streams are
// DVB passthrough (MPEG-2/H.264 video,
// MP2/AC-3 audio), which only the TV's hardware player decodes - not hls.js/MSE.
// It plays both HLS and the relay's plain MPEG-TS over HTTP.
const { actions } = __m['actions'];
const { streamId } = __m['channels'];
const { relay } = __m['relay'];
const { RELAY_BASE } = __m['config'];
const { settings } = __m['settings'];
const { cachedTrackInfo, fetchTrackInfo, labelText, matchesPlayer, trackLabel } = __m['tracks'];
const { isRealLanguage } = __m['util'];

const video = document.getElementById('video');
// The relay can deliver an HLS channel with a single audio track (only on the TV, where the relay runs).
const hlsFilter = (ch) => !!ch.hls && relay.available();
let channel = null;
let retries = 0;
let retryTimer = 0;
let lastTime = -1;
let stuckTicks = 0;
let audioApplied = false;
// Audio track handling: switching tracks in the webOS pipeline (audioTracks or LG's selectTrack,
// during playback or right after the start) leads to silence, lost A/V sync or a frozen picture. So a
// non-default track is never switched to: the relay delivers the channel with only that audio track,
// which the player then plays as its default. For an HLS channel the relay fetches Init7's HLS segments
// and keeps the track by its index (/hls?track=<n>); for a multicast-only channel it filters the
// multicast stream by PID (?audio=<pid>). LG's selectTrack remains only as a fallback when a
// multicast-only channel's track PIDs are unknown. The active index is tracked here because
// webOS does not reflect either approach in video.audioTracks.
let audioIndex = 0;
let pendingAudio = null;
let filteredIndex = null; // track delivered alone by the relay in the current stream, if any
let trackLangs = []; // languages of the current channel's audio tracks, kept across reloads
let trackInfo = null; // broadcaster descriptions (incl. PIDs) from the multicast PMT, if they match trackLangs
// A single-track stream from the relay that fails to start twice in a row is given up: the channel plays
// its default track instead of retrying a stream that may never come (track gone, relay can't fetch).
const FILTER_ATTEMPTS = 2;
let filterFails = 0;
let filterGaveUp = false; // until the channel changes or a track is chosen by hand
let onState = () => {};
let onTracks = () => {};

// Tizen's player holds on to an endless relay stream (/udp, /hls) after the source changes, sometimes for
// ~50 s, and blocks the next channel and the app meanwhile (TV log). So such a stream is cut at the relay
// (/stop) before the player is touched.
let relayStreamOpen = false;
let attachToken = 0;
const isRelayStream = (url) => !!url && url.indexOf(RELAY_BASE + '/udp/') === 0 || (!!url && url.indexOf(RELAY_BASE + '/hls?') === 0);

function attach(url, type) {
  clearTimeout(retryTimer);
  retryTimer = 0;
  stuckTicks = 0;
  audioApplied = false;
  audioIndex = 0;
  const token = ++attachToken;
  if (!relayStreamOpen) {
    attachNow(url, type, token);
    return;
  }
  relayStreamOpen = false;
  let done = false;
  const go = () => {
    if (done) return;
    done = true;
    if (token === attachToken) attachNow(url, type, token);
  };
  fetch(RELAY_BASE + '/stop?gen=' + token, { cache: 'no-store' }).then(go, go);
  setTimeout(go, 600);
}

function attachNow(url, type, gen) {
  // The generation lets the relay refuse the player's reconnects to a stream the app has already left.
  if (isRelayStream(url)) url += (url.indexOf('?') < 0 ? '?' : '&') + 'gen=' + gen;
  relayStreamOpen = isRelayStream(url);
  video.pause();
  while (video.firstChild) video.removeChild(video.firstChild);
  video.removeAttribute('src');
  if (url) {
    const source = document.createElement('source');
    source.src = url;
    source.type = type;
    video.appendChild(source);
  }
  video.load();
  if (url) video.play().catch(() => {});
}

// HLS where Init7 offers it (fastest start), otherwise multicast through the relay service.
// A non-default audio track always comes from the relay as the stream's only audio track.
// Channels the user switched to multicast in the menu (some HLS streams freeze on the TV, e.g. Kanal 9).
// Channels that start on multicast unless changed in the menu (none by default: Kanal 9, which freezes on
// the Q70R, freezes over multicast too).
const DEFAULT_MULTICAST = [];
const forcedMulticast = (c) => settings.get('multicast', DEFAULT_MULTICAST).indexOf(c.id) >= 0;

function load() {
  const chan = channel;
  const ch = forcedMulticast(chan) ? Object.assign({}, chan, { hls: null }) : chan;
  const want = pendingAudio !== null ? pendingAudio : 0;
  const filtered = want > 0 && hlsFilter(ch);
  const pid = !filtered && want > 0 && trackInfo && trackInfo[want] ? trackInfo[want].pid : null;
  // Tizen: when the TV can't reach Init7 itself (TLS), HLS channels also come through the relay.
  const viaHls = filtered || (!!ch.hls && !pid && relay.usingRelay());
  filteredIndex = filtered || pid ? want : null;
  if (ch.hls && !viaHls && !pid) {
    attach(ch.hls, 'application/vnd.apple.mpegurl');
    return;
  }
  // Default track of an HLS channel via the relay: native HLS with the relay as TLS proxy (/m3u8). After
  // two failed starts, fall back to the relay joining the segments into one stream (/hls).
  const nativeHls = viaHls && !filtered && retries < 2;
  attach(null);
  relay.ready().then(
    () => {
      if (channel !== chan) return;
      if (nativeHls) attach(relay.m3u8Url(ch.hls), 'application/vnd.apple.mpegurl');
      else attach(viaHls ? relay.hlsUrl(ch.hls, want) : relay.url(streamId(ch), pid), 'video/mp2t');
    },
    (e) => {
      console.warn('[init7tv] ' + e.message);
      if (channel === chan) scheduleRetry('relay unavailable');
    },
  );
}

function play(ch) {
  if (ch !== channel) {
    pendingAudio = null; // a menu choice only applies to the channel it was made on
    filterFails = 0;
    filterGaveUp = false;
    trackLangs = [];
    trackInfo = null;
  }
  channel = ch;
  retries = 0;
  onState('loading');
  load();
}

function scheduleRetry(reason) {
  if (!channel || retryTimer) return;
  const delay = Math.min(1000 * 2 ** retries, 15000);
  retries++;
  console.warn('[init7tv] playback ' + reason + ', retry in ' + delay + ' ms');
  if (pendingAudio === null && audioIndex) pendingAudio = audioIndex; // keep the chosen track
  if (filteredIndex !== null && !audioApplied && ++filterFails >= FILTER_ATTEMPTS) {
    filterFails = 0;
    filterGaveUp = true;
    pendingAudio = 0;
    actions.toast('Tonspur nicht verfügbar, spiele die Standard-Tonspur');
    onTracks();
  }
  onState('retry');
  retryTimer = setTimeout(load, delay);
}

function tracks() {
  const at = video.audioTracks;
  return at && at.length ? at : null;
}

// Selects a track of the freshly started stream. Track 0 is the stream's default and needs no call.
function selectTrack(i) {
  audioIndex = i;
  if (i === 0) return;
  // Standard AudioTrackList API (GUESS: untested whether Tizen's <video> honours it for MPEG-TS/HLS).
  const at = tracks() || [];
  for (let j = 0; j < at.length; j++) at[j].enabled = j === i;
}

const activeIndex = () => Math.min(pendingAudio !== null ? pendingAudio : audioIndex, trackLangs.length - 1);
const labelOf = (i) => trackLabel(trackLangs[i], trackInfo && trackInfo[i]);

function audioInfo() {
  if (!trackLangs.length) return null;
  const i = activeIndex();
  return { index: i + 1, total: trackLangs.length, lang: trackLangs[i], label: labelOf(i) };
}

// Track to start with: an explicit choice from the menu, else a track in the preferred language,
// preferring the main mix over audio description / clean audio when the descriptions are known.
function initialTrack() {
  if (pendingAudio !== null) return Math.min(pendingAudio, trackLangs.length - 1);
  if (filterGaveUp) return 0;
  const pref = settings.get('audioLang');
  if (!pref) return 0;
  const candidates = trackLangs.map((l, i) => i).filter((i) => trackLangs[i] === pref);
  const main = candidates.find((i) => !trackInfo || !trackInfo[i].purpose);
  return main !== undefined ? main : candidates.length ? candidates[0] : 0;
}

// Plays track `i` (> 0) of the running channel without a pipeline switch: reload via the relay.
function reloadWithTrack(i) {
  pendingAudio = i;
  onState('loading');
  load();
}

// Fetches the track descriptions; if track `want` (> 0) is waiting for them, switches to it.
function loadTrackInfo(ch, want) {
  fetchTrackInfo(streamId(ch)).then(
    (info) => {
      if (channel !== ch) return;
      if (matchesPlayer(info, trackLangs)) {
        trackInfo = info;
        onTracks();
        if (want > 0 && audioIndex === 0 && pendingAudio === null) reloadWithTrack(want);
      } else if (want > 0) {
        selectTrack(want); // descriptions don't line up: fall back to the audioTracks API
      }
    },
    (e) => {
      console.warn('[init7tv] track info unavailable', e);
      if (channel === ch && want > 0) selectTrack(want);
    },
  );
}

video.addEventListener('playing', () => {
  retries = 0;
  stuckTicks = 0;
  onState('playing');
  if (audioApplied) return;
  audioApplied = true;
  if (filteredIndex !== null) {
    // The relay delivers only the chosen track; trackLangs/trackInfo describe the full stream.
    filterFails = 0;
    audioIndex = filteredIndex;
    pendingAudio = null;
    return;
  }
  const at = tracks();
  trackLangs = at ? Array.from({ length: at.length }, (_, i) => at[i].language) : [];
  if (!trackInfo && matchesPlayer(cachedTrackInfo(streamId(channel)), trackLangs))
    trackInfo = cachedTrackInfo(streamId(channel));
  const i = initialTrack();
  pendingAudio = null;
  if (i > 0 && (trackInfo || hlsFilter(channel))) {
    reloadWithTrack(i);
    if (!trackInfo) loadTrackInfo(channel, 0); // labels for the menu
  } else if (i > 0 && !relay.available()) {
    selectTrack(i); // no relay: try the standard audioTracks API
  } else if (!trackInfo && trackLangs.length > 1) {
    loadTrackInfo(channel, i); // labels for the menu; switches to track i once its PID is known
  }
});

// Plays the given audio track by reloading the stream with it (see the note on audioIndex).
function selectAudio(i) {
  if (!channel || i < 0 || i >= trackLangs.length || i === activeIndex()) return;
  // Audio description or multilingual tracks must not become the default language for other channels.
  if (isRealLanguage(trackLangs[i])) settings.set('audioLang', trackLangs[i]);
  filterFails = 0;
  filterGaveUp = false;
  reloadWithTrack(i);
}
// Capture phase also catches errors from the <source> child, which do not bubble.
video.addEventListener('error', () => scheduleRetry('error'), true);
video.addEventListener('ended', () => scheduleRetry('ended'));

// Stall watchdog: a live stream whose clock stops advancing gets reloaded.
// Tizen's player keeps currentTime at 0 for live HLS (seen in the TV log), so the clock is only trusted once
// it has moved; otherwise a stream counts as stalled only while the player reports waiting/stalled.
let clockWorks = false;
let waitingSince = 0;
['waiting', 'stalled'].forEach((ev) =>
  video.addEventListener(ev, () => {
    if (!waitingSince) waitingSince = Date.now();
  }),
);
['playing', 'timeupdate', 'loadstart'].forEach((ev) =>
  video.addEventListener(ev, () => {
    waitingSince = 0;
  }),
);
setInterval(() => {
  if (!channel || retryTimer || document.hidden) return;
  if (video.currentTime !== lastTime) {
    if (lastTime > 0 || video.currentTime > 0) clockWorks = true;
    lastTime = video.currentTime;
    stuckTicks = 0;
  } else if (clockWorks && !video.paused && ++stuckTicks >= 4) {
    scheduleRetry('stalled');
  } else if (!clockWorks && waitingSince && Date.now() - waitingSince > 20000) {
    waitingSince = 0;
    scheduleRetry('stalled (waiting)');
  }
}, 3000);

const player = {
  play,
  current: () => channel,
  stop() {
    channel = null;
    attach(null);
  },
  suspend() {
    if (pendingAudio === null && audioIndex) pendingAudio = audioIndex; // restored on resume
    attach(null);
  },
  resume() {
    filterGaveUp = false; // the app was away for a while: try the remembered track again
    if (channel) play(channel);
  },
  // Restarts the current stream by hand (menu entry), keeping the chosen audio track.
  // Plays the current HLS channel from its multicast group instead (or back); remembered per channel.
  canToggleSource: () => !!(channel && channel.hls),
  usesMulticast: () => !!(channel && (!channel.hls || forcedMulticast(channel))),
  toggleSource() {
    if (!channel || !channel.hls) return;
    const list = settings.get('multicast', DEFAULT_MULTICAST).filter((id) => id !== channel.id);
    if (!forcedMulticast(channel)) list.push(channel.id);
    settings.set('multicast', list);
    play(channel);
  },
  reload() {
    if (!channel) return;
    if (pendingAudio === null && audioIndex) pendingAudio = audioIndex;
    play(channel);
  },
  set onState(fn) {
    onState = fn;
  },
  set onTracks(fn) {
    onTracks = fn;
  },
  // Current audio track as { index, total, lang, label }, or null if the stream reports none.
  audioInfo,
  // All audio tracks of the current channel: [{ index, current, label: { name, purpose, codec } }].
  audioTracks: () => trackLangs.map((_, i) => ({ index: i, current: i === activeIndex(), label: labelOf(i) })),
  selectAudio,
  // Switches to the next audio track (colour-key shortcut); returns the new track's info for a toast.
  cycleAudio() {
    if (trackLangs.length < 2 || !channel) return null;
    selectAudio((activeIndex() + 1) % trackLangs.length);
    return Object.assign({}, audioInfo(), { text: labelText(audioInfo().label) });
  },
};

// Debug: player events to the relay log (readable from the LAN at http://<tv-ip>:8078/log).
function report(what) {
  if (!relay.available()) return;
  const err = video.error ? ' err=' + video.error.code + (video.error.message ? ':' + video.error.message : '') : '';
  const buf = video.buffered && video.buffered.length ? video.buffered.end(video.buffered.length - 1).toFixed(1) : '-';
  const msg =
    what + ' ch=' + (channel ? channel.num + ' ' + channel.name : '-') + ' t=' + (video.currentTime || 0).toFixed(1) +
    ' buf=' + buf + ' rs=' + video.readyState + ' ns=' + video.networkState + err +
    ' dec=' + video.webkitDecodedFrameCount + '/' + video.webkitDroppedFrameCount + ' vid=' + video.videoWidth + 'x' + video.videoHeight + ' box=' + video.clientWidth + 'x' + video.clientHeight +
    ' win=' + window.innerWidth + 'x' + window.innerHeight + '@' + window.devicePixelRatio +
    ' src=' + String(video.currentSrc || '').slice(0, 80);
  fetch(RELAY_BASE + '/clientlog?m=' + encodeURIComponent(msg)).catch(() => {});
}
['loadstart', 'loadedmetadata', 'playing', 'waiting', 'stalled', 'suspend', 'error', 'ended', 'pause', 'emptied', 'abort'].forEach(
  (ev) => video.addEventListener(ev, () => report(ev), true),
);
setInterval(() => {
  if (channel && !document.hidden) report('tick');
}, 15000);

// SD (576i/480i) is 16:9 anamorphic in practice; see #video.sd in app.css.
['loadedmetadata', 'playing', 'resize'].forEach((ev) =>
  video.addEventListener(ev, () => {
    video.classList.toggle('sd', video.videoHeight > 0 && video.videoHeight <= 576 && video.videoWidth / video.videoHeight < 1.5);
  }),
);
return { player };
})();
// ---- chlist.js ----
__m['chlist'] = (function () {
// Channel list overlay with filter tabs: all, favourites and language groups (M3U group-title).
const { relay } = __m['relay'];
const { actions } = __m['actions'];
const { channels } = __m['channels'];
const { epg } = __m['epg'];
const { player } = __m['player'];
const { KEY: K, esc, progress } = __m['util'];

const root = document.getElementById('chlist');
const ROW_H = 92;
const PAGE = 7;
const LANGS = ['de', 'fr', 'it', 'en'];
const TABS = [
  { key: 'all', label: 'Alle', filter: () => channels.all() },
  { key: 'fav', label: '★', filter: () => channels.favourites() },
  ...LANGS.map((l) => ({ key: l, label: l.toUpperCase(), filter: () => channels.all().filter((c) => c.group === l) })),
  { key: 'world', label: 'Welt', filter: () => channels.all().filter((c) => !LANGS.includes(c.group)) },
];
let tab = 'all';
let items = [];
let focus = 0;

root.innerHTML = `
  <div class="cl-tabs">
    ${TABS.map((t) => `<span class="cl-tab" data-tab="${t.key}">${t.label}</span>`).join('')}
  </div>
  <div class="cl-view"><div class="cl-items"></div></div>
  <div class="hints">
    <span><i class="key">OK</i>Ansehen</span>
    <span><i class="key">OK halten</i>★</span>
    <span><i class="key">CH ∧∨</i>Seite</span>
    <span><i class="key">◀▶</i>Filter</span>
    <span><i class="key">Zurück</i>Schliessen</span>
  </div>`;
const view = root.querySelector('.cl-view');
const list = root.querySelector('.cl-items');

function render() {
  root.querySelectorAll('.cl-tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === tab));
  const current = player.current();
  if (!items.length) {
    list.innerHTML =
      '<div class="cl-empty">' +
      (tab === 'fav' ? 'Noch keine Favoriten.<br>OK auf einem Sender gedrückt halten, um ihn hinzuzufügen.' : 'Keine Sender in dieser Gruppe.') +
      '</div>';
    list.style.transform = '';
    return;
  }
  list.innerHTML = items
    .map((c, i) => {
      const { now } = epg.nowNext(c.id);
      const cls = (i === focus ? ' focus' : '') + (current && current.id === c.id ? ' playing' : '');
      return `
        <div class="cl-row${cls}" data-i="${i}">
          <span class="cl-num">${c.num}</span>
          <span class="logo"><img src="${esc(relay.logoUrl(c.logo))}" alt=""></span>
          <span class="cl-text">
            <span class="cl-name">${esc(c.name)}${channels.isFav(c.id) ? ' <span class="fav">★</span>' : ''}</span>
            <span class="cl-now">${now ? esc(now.title) : '&nbsp;'}</span>
            ${now ? `<span class="progress"><span style="width:${progress(now).toFixed(1)}%"></span></span>` : ''}
          </span>
        </div>`;
    })
    .join('');
  scroll();
}

function scroll() {
  const visibleRows = Math.floor(view.clientHeight / ROW_H);
  const maxTop = Math.max(0, items.length - visibleRows);
  const top = Math.max(0, Math.min(maxTop, focus - Math.floor(visibleRows / 2)));
  list.style.transform = 'translateY(' + -top * ROW_H + 'px)';
}

function setFocus(i) {
  if (!items.length) return;
  focus = (i + items.length) % items.length;
  list.querySelectorAll('.cl-row').forEach((r) => r.classList.toggle('focus', Number(r.dataset.i) === focus));
  scroll();
}

function setTab(t) {
  tab = t;
  items = TABS.find((x) => x.key === tab).filter();
  const current = player.current();
  const i = current ? items.findIndex((c) => c.id === current.id) : -1;
  focus = Math.max(0, i);
  render();
}

function hide() {
  root.classList.add('hidden');
}

function choose(i) {
  const ch = items[i];
  if (!ch) return;
  hide();
  actions.tune(ch, { favMode: tab === 'fav' });
}

function toggleFav() {
  const ch = items[focus];
  if (!ch) return;
  actions.toast((channels.toggleFav(ch.id) ? 'Zu Favoriten hinzugefügt: ' : 'Aus Favoriten entfernt: ') + ch.name);
  if (tab === 'fav') {
    items = channels.favourites();
    focus = Math.min(focus, Math.max(0, items.length - 1));
  }
  render();
}

// Magic Remote pointer support.
list.addEventListener('mousemove', (e) => {
  const row = e.target.closest('.cl-row');
  if (row && Number(row.dataset.i) !== focus) setFocus(Number(row.dataset.i));
});
list.addEventListener('click', (e) => {
  const row = e.target.closest('.cl-row');
  if (row) choose(Number(row.dataset.i));
});
root.querySelector('.cl-tabs').addEventListener('click', (e) => {
  const t = e.target.closest('.cl-tab');
  if (t) setTab(t.dataset.tab);
});

const visible = () => !root.classList.contains('hidden');

const chlist = {
  visible,
  show(favMode) {
    root.classList.remove('hidden');
    setTab(favMode ? 'fav' : 'all');
  },
  hide,
  toggleFav,
  refresh() {
    if (visible()) render();
  },
  onKey(k) {
    switch (k) {
      case K.UP:
        setFocus(focus - 1);
        break;
      case K.DOWN:
        setFocus(focus + 1);
        break;
      case K.CH_UP:
        setFocus(Math.max(0, focus - PAGE));
        break;
      case K.CH_DOWN:
        setFocus(Math.min(items.length - 1, focus + PAGE));
        break;
      case K.LEFT:
      case K.RIGHT: {
        const i = TABS.findIndex((x) => x.key === tab) + (k === K.RIGHT ? 1 : -1);
        setTab(TABS[(i + TABS.length) % TABS.length].key);
        break;
      }
      case K.OK:
        choose(focus);
        break;
      case K.RED:
        toggleFav();
        break;
      case K.BACK:
        hide();
        break;
      default:
        return false;
    }
    return true;
  },
};
return { chlist };
})();
// ---- guide.js ----
__m['guide'] = (function () {
// Full-screen programme guide grid with the live picture as picture-in-picture.
const { relay } = __m['relay'];
const { actions } = __m['actions'];
const { channels } = __m['channels'];
const { creditsText, metaParts } = __m['details'];
const { epg } = __m['epg'];
const { player } = __m['player'];
const { KEY: K, esc, hhmm, day } = __m['util'];

const root = document.getElementById('guide');
const SLOT = 30 * 60000;
const SPAN = 5 * SLOT; // visible time window
const AHEAD = 3 * 24 * 3600000; // how far ahead the guide can scroll
const ROWS = 7;
const LINE_W = 1472; // timeline width in px (1792 grid - 320 channel column)

let list = [];
let row = 0;
let top = 0;
let cursor = 0; // time the focus is anchored to
let viewStart = 0;

root.innerHTML = `
  <div class="g-backdrop"></div>
  <div class="g-content">
    <div class="g-info"></div>
    <div class="g-grid"></div>
    <div class="hints g-hints">
      <span><i class="key">OK</i>Ansehen</span>
      <span><i class="key">◀▶</i>Zeit</span>
      <span><i class="key">▲▼</i>Sender</span>
      <span><i class="key">CH ∧∨</i>Seite</span>
      <span><i class="key">Zurück</i>Schliessen</span>
    </div>
  </div>`;
const info = root.querySelector('.g-info');
const grid = root.querySelector('.g-grid');

const floorSlot = (t) => Math.floor(t / SLOT) * SLOT;
const minView = () => floorSlot(Date.now()) - SLOT;
const maxTime = () => Date.now() + AHEAD;
const focused = () => (list[row] ? epg.at(list[row].id, cursor) : null);

function renderInfo() {
  const ch = list[row];
  const p = focused();
  if (!ch) {
    info.innerHTML = '';
    return;
  }
  if (!p) {
    info.innerHTML = `
      <div class="g-ch">${ch.num} · ${esc(ch.name)}</div>
      <div class="g-title dim">Keine Programminformationen</div>`;
    return;
  }
  const live = p.start <= Date.now() && Date.now() < p.stop;
  const meta = [day(p.start), `${hhmm(p.start)} – ${hhmm(p.stop)}`].concat(metaParts(p));
  const credits = creditsText(p.credits);
  info.innerHTML = `
    <div class="g-ch">${ch.num} · ${esc(ch.name)}${live ? ' <span class="live">LIVE</span>' : ''}</div>
    <div class="g-title">${esc(p.title)}</div>
    <div class="g-meta">${esc(meta.join(' · '))}</div>
    ${p.sub ? `<div class="g-sub">${esc(p.sub)}</div>` : ''}
    ${credits ? `<div class="g-credits">${esc(credits)}</div>` : ''}
    ${p.desc ? `<div class="g-desc${p.sub && credits ? ' short' : ''}">${esc(p.desc)}</div>` : ''}`;
}

function renderGrid() {
  const now = Date.now();
  const viewEnd = viewStart + SPAN;
  const px = (t) => ((t - viewStart) / SPAN) * LINE_W;
  const fp = focused();

  let html = `<div class="g-timebar"><span class="g-day">${day(viewStart)}</span>`;
  for (let t = viewStart; t < viewEnd; t += SLOT) {
    html += `<span class="g-tick" style="left:${px(t)}px">${hhmm(t)}</span>`;
  }
  html += '</div>';

  for (let r = top; r < Math.min(list.length, top + ROWS); r++) {
    const ch = list[r];
    html += `
      <div class="g-row${r === row ? ' active' : ''}" data-r="${r}">
        <div class="g-chan">
          <span class="num">${ch.num}</span>
          <span class="logo"><img src="${esc(relay.logoUrl(ch.logo))}" alt=""></span>
          <span class="name">${esc(ch.name)}</span>
        </div>
        <div class="g-line">`;
    const progs = epg.range(ch.id, viewStart, viewEnd);
    if (!progs.length) {
      html += `<div class="g-cell empty${r === row ? ' focus' : ''}" style="left:0;width:${LINE_W - 6}px">
        <span class="t">Keine Programminformationen</span></div>`;
    }
    for (const p of progs) {
      const left = px(Math.max(p.start, viewStart));
      const width = px(Math.min(p.stop, viewEnd)) - left - 6;
      if (width < 4) continue;
      const cls = (p.stop <= now ? ' past' : p.start <= now ? ' live' : '') + (r === row && p === fp ? ' focus' : '');
      html += `
        <div class="g-cell${cls}" data-r="${r}" data-t="${Math.max(p.start, viewStart)}" style="left:${left}px;width:${width}px">
          ${width > 70 ? `<span class="t">${esc(p.title)}</span>` : ''}
          ${width > 140 ? `<span class="s">${hhmm(p.start)} – ${hhmm(p.stop)}</span>` : ''}
        </div>`;
    }
    html += '</div></div>';
  }
  if (now >= viewStart && now < viewEnd) {
    html += `<div class="g-now" style="left:${320 + px(now)}px"></div>`;
  }
  grid.innerHTML = html;
}

function render() {
  renderInfo();
  renderGrid();
  epg.ensure(viewStart - SLOT, viewStart + SPAN + 6 * 3600000);
}

function keepVisible() {
  if (cursor < viewStart) viewStart = Math.max(minView(), floorSlot(cursor));
  else if (cursor >= viewStart + SPAN - SLOT) viewStart = floorSlot(cursor) - SLOT;
  if (row < top) top = row;
  else if (row >= top + ROWS) top = row - ROWS + 1;
}

function moveTime(dir) {
  const ch = list[row];
  if (!ch) return;
  const cur = focused();
  const progs = epg.range(ch.id, minView(), maxTime());
  if (dir > 0) {
    const ref = cur ? cur.stop : cursor + 1;
    const next = progs.find((p) => p.start >= ref);
    cursor = Math.min(next ? next.start : cursor + SLOT, maxTime());
  } else {
    const ref = cur ? cur.start : cursor;
    const prev = progs.filter((p) => p.stop <= ref).pop();
    if (prev && prev.stop > minView()) cursor = Math.max(prev.start, minView());
    else if (!prev) cursor = Math.max(cursor - SLOT, minView());
  }
  keepVisible();
  // Anchor to the visible part so vertical moves pick what is on screen.
  cursor = Math.max(cursor, viewStart);
  render();
}

function moveRow(delta) {
  if (!list.length) return;
  row = Math.max(0, Math.min(list.length - 1, row + delta));
  keepVisible();
  render();
}

function jumpTo(t) {
  cursor = t;
  viewStart = Math.max(minView(), floorSlot(t));
  render();
}

function hide() {
  root.classList.add('hidden');
  document.body.classList.remove('guide-open');
}

function activate(r, t) {
  const ch = list[r];
  const p = epg.at(ch.id, t);
  const now = Date.now();
  if (!p || (p.start <= now && now < p.stop)) {
    hide();
    actions.tune(ch);
  } else {
    actions.toast(`«${p.title}» beginnt ${day(p.start)} um ${hhmm(p.start)}`);
  }
}

grid.addEventListener('click', (e) => {
  const cell = e.target.closest('.g-cell');
  const rowEl = e.target.closest('.g-row');
  if (!rowEl) return;
  const r = Number(rowEl.dataset.r);
  const t = cell && cell.dataset.t ? Number(cell.dataset.t) : cursor;
  if (r === row && focused() === epg.at(list[r].id, t)) {
    activate(r, t);
  } else {
    row = r;
    cursor = t;
    render();
  }
});

const visible = () => !root.classList.contains('hidden');

const guide = {
  visible,
  show() {
    list = channels.all();
    const current = player.current();
    row = Math.max(0, current ? list.findIndex((c) => c.id === current.id) : 0);
    top = Math.max(0, Math.min(row - Math.floor(ROWS / 2), list.length - ROWS));
    cursor = Date.now();
    viewStart = floorSlot(cursor);
    document.body.classList.add('guide-open');
    root.classList.remove('hidden');
    render();
  },
  hide,
  refresh() {
    if (visible()) render();
  },
  onKey(k) {
    switch (k) {
      case K.UP:
        moveRow(-1);
        break;
      case K.DOWN:
        moveRow(1);
        break;
      case K.CH_UP:
        moveRow(-ROWS);
        break;
      case K.CH_DOWN:
        moveRow(ROWS);
        break;
      case K.LEFT:
        moveTime(-1);
        break;
      case K.RIGHT:
        moveTime(1);
        break;
      case K.YELLOW:
        jumpTo(Date.now());
        break;
      case K.GREEN:
        jumpTo(Math.min(cursor + 24 * 3600000, maxTime()));
        break;
      case K.OK:
        activate(row, cursor);
        break;
      case K.GUIDE:
      case K.BLUE:
        // First press returns to "now"; pressing again while there closes the guide.
        if (viewStart !== floorSlot(Date.now())) jumpTo(Date.now());
        else hide();
        break;
      case K.BACK:
        hide();
        break;
      default:
        return false;
    }
    return true;
  },
};
return { guide };
})();
// ---- menu.js ----
__m['menu'] = (function () {
// Options menu for live TV (the LG AI Magic Remote has no colour or INFO keys).
// "Audio" opens a list of all audio tracks with the broadcaster's descriptions.
const { actions } = __m['actions'];
const { banner } = __m['banner'];
const { channels } = __m['channels'];
const { guide } = __m['guide'];
const { player } = __m['player'];
const { labelText } = __m['tracks'];
const { KEY: K, esc } = __m['util'];

const root = document.getElementById('menu');
let mode = 'main'; // 'main' | 'audio'
let items = [];
let focus = 0;
let timer = 0;

function mainItems() {
  const ch = player.current();
  const a = player.audioInfo();
  const fav = ch && channels.isFav(ch.id);
  return [
    {
      html: `Ton: ${a ? esc(labelText(a.label)) : '–'}${a && a.total > 1 ? ` <span class="m-sub">(${a.index}/${a.total})</span>` : ''} <span class="m-more">›</span>`,
      act() {
        if (!a || a.total < 2) {
          actions.toast('Keine weiteren Tonspuren');
          return;
        }
        setMode('audio');
      },
    },
    {
      html: fav ? '★ Aus Favoriten entfernen' : '☆ Zu Favoriten hinzufügen',
      act() {
        if (ch) channels.toggleFav(ch.id);
      },
    },
    { html: 'Sendungsdetails', close: true, act: () => banner.show(ch, { expanded: true }) },
    { html: 'Programmführer', close: true, act: () => guide.show() },
    ...(player.canToggleSource()
      ? [
          {
            html: 'Quelle: ' + (player.usesMulticast() ? 'Multicast' : 'HLS') + ' <span class="m-sub">(wechseln)</span>',
            close: true,
            act() {
              player.toggleSource();
              actions.toast('Quelle: ' + (player.usesMulticast() ? 'Multicast' : 'HLS'));
            },
          },
        ]
      : []),
    {
      html: 'Stream neu laden',
      close: true,
      act() {
        player.reload();
        actions.toast('Stream wird neu geladen …');
      },
    },
  ];
}

function audioItems() {
  return player.audioTracks().map((t) => ({
    html: `<span class="m-check">${t.current ? '✓' : ''}</span>
      <span class="m-name">${esc(t.label.name)}</span>
      ${t.label.purpose ? `<span class="m-purpose">${esc(t.label.purpose)}</span>` : ''}
      <span class="m-codec">${esc(t.label.codec)}</span>`,
    close: true,
    act() {
      if (t.current) return;
      player.selectAudio(t.index);
      actions.toast('Ton: ' + labelText(t.label));
    },
  }));
}

function setMode(m) {
  mode = m;
  items = m === 'audio' ? audioItems() : mainItems();
  focus =
    m === 'audio'
      ? Math.max(
          0,
          player.audioTracks().findIndex((t) => t.current),
        )
      : 0;
  render();
}

function render() {
  items = mode === 'audio' ? audioItems() : mainItems();
  const ch = player.current();
  const head = mode === 'audio' ? 'Tonspur' : ch ? `${ch.num} · ${esc(ch.name)}` : 'Optionen';
  root.classList.toggle('audio', mode === 'audio');
  root.innerHTML = `
    <div class="m-head">${head}</div>
    ${items.map((it, i) => `<div class="m-item${i === focus ? ' focus' : ''}" data-i="${i}">${it.html}</div>`).join('')}
    <div class="hints">
      <span><i class="key">OK</i>Auswählen</span>
      <span><i class="key">Zurück</i>${mode === 'audio' ? 'Zurück' : 'Schliessen'}</span>
    </div>`;
}

function hide() {
  clearTimeout(timer);
  root.classList.add('hidden');
}

function armTimer() {
  clearTimeout(timer);
  timer = setTimeout(hide, 15000);
}

function activate(i) {
  const it = items[i];
  if (!it) return;
  if (it.close) hide();
  it.act();
  if (!it.close && !root.classList.contains('hidden')) {
    render();
    banner.refresh();
  }
}

root.addEventListener('mousemove', (e) => {
  const el = e.target.closest('.m-item');
  if (el && Number(el.dataset.i) !== focus) {
    focus = Number(el.dataset.i);
    render();
  }
  armTimer();
});
root.addEventListener('click', (e) => {
  const el = e.target.closest('.m-item');
  if (el) activate(Number(el.dataset.i));
});

const visible = () => !root.classList.contains('hidden');

const menu = {
  visible,
  show() {
    banner.hide();
    setMode('main');
    root.classList.remove('hidden');
    armTimer();
  },
  hide,
  // Track descriptions arrived after the menu opened.
  refresh() {
    if (visible()) render();
  },
  onKey(k) {
    armTimer();
    switch (k) {
      case K.UP:
        focus = (focus + items.length - 1) % items.length;
        render();
        break;
      case K.DOWN:
        focus = (focus + 1) % items.length;
        render();
        break;
      case K.OK:
      case K.RIGHT:
        activate(focus);
        break;
      case K.LEFT:
      case K.BACK:
        if (mode === 'audio') setMode('main');
        else hide();
        break;
      default:
        return false;
    }
    return true;
  },
};
return { menu };
})();
// ---- main.js ----
__m['main'] = (function () {
/* import polyfills */
// App entry point: startup, live-TV key handling, number entry, toasts and status messages.
const { actions } = __m['actions'];
const { api, apiDiag } = __m['api'];
const { banner } = __m['banner'];
const { buildLineup, channels } = __m['channels'];
const { chlist } = __m['chlist'];
const { APP_VERSION, DEFAULT_LANG_ORDER, RELAY_BASE } = __m['config'];
const { epg } = __m['epg'];
const { guide } = __m['guide'];
const { menu } = __m['menu'];
const { player } = __m['player'];
const { relay } = __m['relay'];
const { settings } = __m['settings'];
const { KEY: K, KEY_ALIASES } = __m['util'];

const toastEl = document.getElementById('toast');
const numEl = document.getElementById('numentry');
const statusEl = document.getElementById('status');
const spinnerEl = document.getElementById('spinner');
let favMode = false;
let toastTimer = 0;
let spinnerTimer = 0;
let numBuf = '';
let numTimer = 0;
let exitArmed = 0;
// Fast zapping: the first press switches at once; while presses keep coming, only the banner follows
// and the stream starts once they pause, so the channels in between are never loaded.
const ZAP_BURST = 400;
const ZAP_SETTLE = 250;
let zapTarget = null;
let zapTimer = 0;
let lastZap = 0;

function toast(msg, ms = 2500) {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add('hidden'), ms);
}

const status = {
  show(msg) {
    statusEl.textContent = msg;
    statusEl.classList.remove('hidden');
  },
  hide: () => statusEl.classList.add('hidden'),
};

player.onState = (s) => {
  clearTimeout(spinnerTimer);
  if (s === 'playing') spinnerEl.classList.add('hidden');
  else spinnerTimer = setTimeout(() => spinnerEl.classList.remove('hidden'), 1200);
};
player.onTracks = () => menu.refresh();

function activeList() {
  const favs = channels.favourites();
  return favMode && favs.length ? favs : channels.all();
}

function tune(ch, opts = {}) {
  if (!ch) return;
  clearTimeout(zapTimer);
  zapTimer = 0;
  zapTarget = null;
  if ('favMode' in opts) favMode = opts.favMode;
  settings.set('lastChannel', ch.id);
  player.play(ch);
  banner.show(ch);
}

actions.tune = tune;
actions.toast = toast;

function zap(dir) {
  const list = activeList();
  if (!list.length) return;
  const cur = zapTarget || player.current();
  const i = cur ? list.findIndex((c) => c.id === cur.id) : -1;
  const next = list[(i + dir + list.length) % list.length];
  const now = Date.now();
  const burst = zapTimer || now - lastZap < ZAP_BURST;
  lastZap = now;
  if (!burst) {
    tune(next);
    return;
  }
  zapTarget = next;
  banner.show(next);
  clearTimeout(zapTimer);
  zapTimer = setTimeout(() => tune(zapTarget), ZAP_SETTLE);
}

function commitNumber() {
  const n = Number(numBuf);
  numBuf = '';
  numEl.classList.add('hidden');
  const ch = channels.all()[n - 1];
  if (ch) tune(ch, { favMode: false });
  else toast(`Sender ${n} gibt es nicht`);
}

function digit(d) {
  numBuf = (numBuf + d).slice(-3);
  numEl.textContent = numBuf;
  numEl.classList.remove('hidden');
  clearTimeout(numTimer);
  // Switch right away once no longer number is possible.
  if (Number(numBuf) * 10 > channels.all().length) commitNumber();
  else numTimer = setTimeout(commitNumber, 1500);
}

function liveKey(k) {
  switch (k) {
    case K.UP:
    case K.CH_UP:
      zap(1);
      break;
    case K.DOWN:
    case K.CH_DOWN:
      zap(-1);
      break;
    case K.OK:
      banner.hide();
      chlist.show(favMode);
      break;
    // ◀ opens the guide (kept from the webOS version, whose remote has no GUIDE key).
    case K.LEFT:
      banner.hide();
      guide.show();
      break;
    case K.RIGHT:
      menu.show();
      break;
    case K.INFO:
      banner.toggleDetails();
      break;
    case K.GUIDE:
    case K.BLUE:
      banner.hide();
      guide.show();
      break;
    case K.GREEN: {
      const a = player.cycleAudio();
      toast(a ? `Ton ${a.index}/${a.total}: ${a.text}` : 'Keine weiteren Tonspuren');
      break;
    }
    case K.RED: {
      const ch = player.current();
      if (ch) {
        toast((channels.toggleFav(ch.id) ? 'Zu Favoriten hinzugefügt: ' : 'Aus Favoriten entfernt: ') + ch.name);
        banner.refresh();
      }
      break;
    }
    case K.BACK:
      if (banner.visible()) banner.hide();
      else if (Date.now() - exitArmed < 2500) leave();
      else {
        exitArmed = Date.now();
        toast('Zum Beenden nochmals Zurück drücken');
      }
      break;
    default:
      return false;
  }
  return true;
}

// TizenBrew pages cannot close the app (no tizen.application): go back to the TizenBrew menu instead.
function leave() {
  player.stop();
  if (history.length > 1) history.back();
  else toast('Mit der HOME-Taste beenden');
}

function dispatch(k) {
  const d = k >= 48 && k <= 57 ? k - 48 : k >= 96 && k <= 105 ? k - 96 : -1;
  if (guide.visible()) return guide.onKey(k);
  if (chlist.visible()) return chlist.onKey(k);
  if (menu.visible()) return menu.onKey(k);
  if (d >= 0) {
    digit(d);
    return true;
  }
  // The on-screen 123 keypad sends OK after the digits: switch right away instead of opening the list.
  if (k === K.OK && numBuf) {
    clearTimeout(numTimer);
    commitNumber();
    return true;
  }
  return liveKey(k);
}

// Recent key codes, readable over the web inspector to map unknown remote buttons.
const keyLog = [];

// In the channel list OK acts on release, so holding it can toggle the favourite instead.
const HOLD_MS = 700;
let okHold = null;
let okDown = false; // OK is physically held (repeats arrive as further keydowns)

document.addEventListener('keydown', (e) => {
  const k = KEY_ALIASES[e.keyCode] || e.keyCode;
  keyLog.push(e.keyCode + (e.key ? ' ' + e.key : ''));
  if (keyLog.length > 40) keyLog.shift();

  const okContinued = k === K.OK && okDown;
  okDown = k === K.OK; // any other key means OK was released, even if its keyup got lost
  if (k === K.OK && chlist.visible()) {
    e.preventDefault();
    // Ignore repeats of a press that began before the list opened.
    if (!okHold && !okContinued) {
      okHold = { fired: false };
      okHold.timer = setTimeout(() => {
        okHold.fired = true;
        chlist.toggleFav();
      }, HOLD_MS);
    }
    return;
  }
  if (dispatch(k)) e.preventDefault();
});

document.addEventListener('keyup', (e) => {
  if ((KEY_ALIASES[e.keyCode] || e.keyCode) !== K.OK) return;
  okDown = false;
  if (!okHold) return;
  clearTimeout(okHold.timer);
  const wasHold = okHold.fired;
  okHold = null;
  if (!wasHold && chlist.visible()) chlist.onKey(K.OK);
});

// Magic Remote scroll wheel: up/down in lists, channel switching in live TV.
let lastWheel = 0;
document.addEventListener('wheel', (e) => {
  const live = !guide.visible() && !chlist.visible() && !menu.visible();
  const now = Date.now();
  if (now - lastWheel < (live ? 400 : 120) || !e.deltaY) return;
  lastWheel = now;
  dispatch(e.deltaY > 0 ? K.DOWN : K.UP);
});

document.getElementById('video').addEventListener('click', () => {
  if (!guide.visible() && !chlist.visible() && !menu.visible()) banner.show(player.current());
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    player.suspend();
  } else {
    player.resume();
    banner.show(player.current());
  }
});

epg.onChange(() => {
  banner.refresh();
  chlist.refresh();
  guide.refresh();
});

function startChannel() {
  return channels.byId(settings.get('lastChannel')) || channels.all()[0];
}

async function loadChannels() {
  const [apiChannels, m3u, fhd] = await Promise.all([
    api.channels(settings.get('langOrder', DEFAULT_LANG_ORDER)),
    api.m3u().catch((e) => {
      console.warn('[init7tv] M3U not available, showing HLS channels only', e);
      return '';
    }),
    api.fhd(),
  ]);
  const list = buildLineup(m3u, apiChannels, fhd);
  if (!list.length) throw new Error('empty channel list');
  channels.set(list);
  settings.set('lineup', list);
}

async function start() {
  relay.start();
  // Start the last channel from cache immediately; the network checks run alongside.
  const cached = settings.get('lineup');
  if (cached && cached.length && !player.current()) {
    channels.set(cached);
    tune(startChannel());
  }

  // The guide data needs neither the authorisation check nor the lineup, so all three load side by side.
  const epgWindow = () => epg.ensure(Date.now() - 3600000, Date.now() + 6 * 3600000);
  epgWindow();
  const lineup = loadChannels();
  lineup.catch(() => {}); // awaited below; this only avoids an unhandled rejection if the check fails first

  try {
    const auth = await api.allowed();
    if (!auth.allowed) {
      player.stop();
      status.show(
        `Dieser Anschluss (${auth.ip}) ist nicht für Init7 TV7 freigeschaltet.\nTV7 funktioniert nur an einem Init7-Internetanschluss.`,
      );
      return;
    }
    await lineup;
  } catch (e) {
    console.warn('[init7tv] start failed', e);
    // Details on screen: on the TV there is usually no inspector to read the console.
    status.show(
      'Init7 TV nicht erreichbar, neuer Versuch in 10 s …\n\n' +
        'Fehler: ' + String((e && e.message) || e) + '\n' +
        'Direkt: ' + (apiDiag.direct || '–') + '\n' +
        'Relay: ' + (relay.available() ? 'läuft' + (relay.node() ? ' (Node ' + relay.node() + ')' : '') : 'nicht erreichbar' + (relay.lastError() ? ' (' + relay.lastError() + ')' : '')) +
        (apiDiag.proxy ? '\nÜber Relay: ' + apiDiag.proxy : '') +
        '\nVersion ' + APP_VERSION,
    );
    setTimeout(start, 10000);
    return;
  }
  status.hide();
  const cur = player.current();
  const fresh = cur && channels.byId(cur.id);
  if (!fresh || fresh.hls !== cur.hls) tune(fresh || startChannel());
  epgWindow(); // no-op unless the first attempt failed
}

// Housekeeping: clock/progress refresh, keep the EPG ahead of "now", reload the lineup.
let ticks = 0;
setInterval(() => {
  ticks++;
  banner.refresh();
  epg.ensure(Date.now() - 3600000, Date.now() + 6 * 3600000);
  if (ticks % 120 === 0) epg.prune(); // hourly
  if (ticks % 720 === 0) loadChannels().catch((e) => console.warn('[init7tv] channel refresh failed', e)); // 6 h
}, 30000);

// Debug handle for the web inspector (see CONTRIBUTING.md → Debugging).
window.App = { version: APP_VERSION, player, channels, epg, settings, keyLog, tune };

start();

// Debug: errors and keys to the relay log (readable from the LAN at http://<tv-ip>:8078/log).
function remoteLog(msg) {
  if (relay.available()) fetch(RELAY_BASE + '/clientlog?m=' + encodeURIComponent(msg)).catch(() => {});
}
window.addEventListener('error', (e) => remoteLog('JS error: ' + e.message + ' @' + e.filename + ':' + e.lineno));
window.addEventListener('unhandledrejection', (e) => remoteLog('unhandled rejection: ' + String(e.reason && (e.reason.stack || e.reason))));
document.addEventListener(
  'keydown',
  (e) =>
    remoteLog(
      'key ' + e.keyCode + ' list=' + chlist.visible() + ' guide=' + guide.visible() + ' menu=' + menu.visible() +
        ' banner=' + banner.visible(),
    ),
  true,
);
return {  };
})();
})();
