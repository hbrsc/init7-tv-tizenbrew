// Init7 TV7 REST API (the endpoints the official Android TV app uses).
// Access is granted by the client's Init7 IP address; no login is involved.
//
// Tizen port: the page is served by TizenBrew from http://127.0.0.1:8081, and Init7 sends no CORS headers.
// So a request is tried directly first; if the engine blocks it (TypeError), this and all later requests
// go through the relay's /proxy, which adds the CORS header (only *.init7.net is allowed there).
import { API_BASE, FHD_HLS_URL, FHD_MC_URL, M3U_URL } from './config.js';
import { relay } from './relay.js';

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
export const apiDiag = { direct: '', proxy: '' };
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

export const api = {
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
