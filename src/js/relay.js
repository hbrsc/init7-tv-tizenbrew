// The relay service (service/relay.js) runs inside TizenBrew's Node.js service, which TizenBrew starts
// when the module is launched. The app finds it by polling /stats; there is no Luna bus on Tizen.
import { RELAY_BASE } from './config.js';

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

export const relay = {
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
