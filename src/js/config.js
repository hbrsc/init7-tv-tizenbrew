// App-wide constants. __APP_VERSION__ is injected by tools/build.ps1 from package.json.
/* global __APP_VERSION__ */
export const APP_ID = 'init7tv.tizenbrew';
export const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.0.0-dev';

// The relay runs as the TizenBrew module service (service/relay.js) inside TizenBrew's Node.js service.
export const RELAY_BASE = 'http://127.0.0.1:8077';

export const API_BASE = 'https://api.tv.init7.net/api/';
export const M3U_URL = 'https://api.init7.net/tvchannels.m3u';
// Full HD (1080p, HEVC) versions of 7 SRG channels, which replace the 720p ones in the lineup.
export const FHD_MC_URL = 'https://www.init7.net/files/srg-fhd-mc.m3u';
export const FHD_HLS_URL = 'https://www.init7.net/files/srg-fhd-hls.m3u';
export const DEFAULT_LANG_ORDER = 'de';
