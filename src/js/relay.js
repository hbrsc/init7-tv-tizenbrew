// The relay service (service/relay.js) runs inside TizenBrew's Node.js service, which TizenBrew starts
// when the module is launched. The app finds it by polling /stats; there is no Luna bus on Tizen.
import { RELAY_BASE } from './config.js';

const WAIT_MS = 8000;
let up = false;
let probing = null;

function probeOnce() {
  return fetch(RELAY_BASE + '/stats', { cache: 'no-store' }).then((r) => {
    if (!r.ok) throw new Error('HTTP ' + r.status);
    up = true;
  });
}

// Polls until the relay answers or WAIT_MS pass. Resolves when it is up, rejects otherwise.
function probe() {
  if (up) return Promise.resolve();
  if (probing) return probing;
  const started = Date.now();
  probing = new Promise((resolve, reject) => {
    const attempt = () =>
      probeOnce().then(resolve, () => {
        if (Date.now() - started > WAIT_MS) reject(new Error('relay service not available'));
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

export const relay = {
  start: () => probe().catch(() => {}),
  ready: probe,
  available: () => up,
  // With `audioPid`, the relay delivers only that audio track.
  url: (group, audioPid) => RELAY_BASE + '/udp/' + group + (audioPid ? '?audio=' + audioPid : ''),
  // An HLS channel with only audio track `track` (index in the stream), fetched and filtered by the relay.
  hlsUrl: (playlist, track) => RELAY_BASE + '/hls?track=' + track + '&url=' + encodeURIComponent(playlist),
  infoUrl: (group) => RELAY_BASE + '/info/' + group,
  // Init7 API requests through the relay, for when the page may not fetch them itself (CORS).
  proxyUrl: (url) => RELAY_BASE + '/proxy?url=' + encodeURIComponent(url),
};
