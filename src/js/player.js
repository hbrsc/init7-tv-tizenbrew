// Native Tizen media pipeline behind <video> (TizenBrew pages have no webapis/AVPlay). The streams are
// DVB passthrough (MPEG-2/H.264 video,
// MP2/AC-3 audio), which only the TV's hardware player decodes - not hls.js/MSE.
// It plays both HLS and the relay's plain MPEG-TS over HTTP.
import { actions } from './actions.js';
import { streamId } from './channels.js';
import { relay } from './relay.js';
import { RELAY_BASE } from './config.js';
import { settings } from './settings.js';
import { cachedTrackInfo, fetchTrackInfo, labelText, matchesPlayer, trackLabel } from './tracks.js';
import { isRealLanguage } from './util.js';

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

export const player = {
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
