// Multicast -> HTTP relay (a tiny udpxy) for the TV7 TizenBrew module, ported from init7-tv-webos
// (src/service/service.js + relay-core.js, MIT).
//
// TizenBrew fetches this file and runs it with vm.runInContext inside its own Node.js service (`require`
// is TizenBrew's, Node built-ins work). Old TVs ship Node v4.4.3, so this file is plain ES5: no arrow
// functions, let/const, destructuring, Buffer.from/alloc or url.URL.
//
// Endpoints (all on http://127.0.0.1:8077, all with Access-Control-Allow-Origin: *):
//   /udp/<group>:<port>[?audio=<pid>]   multicast stream as MPEG-TS over HTTP (optionally one audio track)
//   /hls?track=<n>&url=<playlist>        Init7 HLS channel as one MPEG-TS stream with only audio track n
//   /info/<group>:<port>                 audio tracks from the multicast PMT, as JSON
//   /proxy?url=<https://*.init7.net/...> GET proxy for the Init7 API (their API sends no CORS headers)
//   /stats                               counters and open feeds
'use strict';

var dgram = require('dgram');
var http = require('http');
var https = require('https');
var urlLib = require('url');
// ISRG Root X1 and X2 (Let's Encrypt), the roots of Init7's certificates. Old TVs' Node.js ships without them:
// api.tv.init7.net chains to X2 only. SHA-256: X1 96:BC:EC:06..., X2 69:72:9B:8E...
var INIT7_CA = [
  [
    '-----BEGIN CERTIFICATE-----',
    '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',
    '-----END CERTIFICATE-----',
  ].join('\n'),
  [
    '-----BEGIN CERTIFICATE-----',
    'MIICGzCCAaGgAwIBAgIQQdKd0XLq7qeAwSxs6S+HUjAKBggqhkjOPQQDAzBPMQsw',
    'CQYDVQQGEwJVUzEpMCcGA1UEChMgSW50ZXJuZXQgU2VjdXJpdHkgUmVzZWFyY2gg',
    'R3JvdXAxFTATBgNVBAMTDElTUkcgUm9vdCBYMjAeFw0yMDA5MDQwMDAwMDBaFw00',
    'MDA5MTcxNjAwMDBaME8xCzAJBgNVBAYTAlVTMSkwJwYDVQQKEyBJbnRlcm5ldCBT',
    'ZWN1cml0eSBSZXNlYXJjaCBHcm91cDEVMBMGA1UEAxMMSVNSRyBSb290IFgyMHYw',
    'EAYHKoZIzj0CAQYFK4EEACIDYgAEzZvVn4CDCuwJSvMWSj5cz3es3mcFDR0HttwW',
    '+1qLFNvicWDEukWVEYmO6gbf9yoWHKS5xcUy4APgHoIYOIvXRdgKam7mAHf7AlF9',
    'ItgKbppbd9/w+kHsOdx1ymgHDB/qo0IwQDAOBgNVHQ8BAf8EBAMCAQYwDwYDVR0T',
    'AQH/BAUwAwEB/zAdBgNVHQ4EFgQUfEKWrt5LSDv6kviejM9ti6lyN5UwCgYIKoZI',
    'zj0EAwMDaAAwZQIwe3lORlCEwkSHRhtFcP9Ymd70/aTSVaYgLXTWNLxBo1BfASdW',
    'tL4ndQavEi51mI38AjEAi/V3bNTIZargCyzuFJ0nN6T5U6VR5CmD1/iQMVtCnwr1',
    '/q4AaOeMSQ+2b1tbFfLn',
    '-----END CERTIFICATE-----',
  ].join('\n'),
];


var PORT = 8077;
var MAX_BACKLOG = 32 * 1024 * 1024;
var BUFFER_MS = 6000;
var BUFFER_BYTES = 24 * 1024 * 1024;
var IDLE_MS = 10000;
var HLS_START_SEGMENTS = 2;
var HLS_POLL_MS = 1000;
var HLS_TIMEOUT_MS = 8000;
var HLS_MAX_FAILURES = 10;
var HLS_RETRY_MS = 300;
var HLS_MAX_SEGMENT = 48 * 1024 * 1024;
var HLS_MAX_BACKLOG = 64 * 1024 * 1024;
var HLS_SEGMENT_TTL = 3000;
var HLS_PLAYLIST_TTL = 500;
var PROXY_MAX = 16 * 1024 * 1024;

var hlsAgent = new https.Agent({ keepAlive: true, ca: INIT7_CA });
var hlsCache = {}; // URL -> { waiters } while loading, then { body, finalUrl } until the TTL ends
var RELAY_VERSION = '0.1.11';
var stats = { started: Date.now(), version: RELAY_VERSION, node: process.version, clients: 0, requests: 0, packets: 0, bytes: 0, dropped: 0, lastError: null };

// Debug log, readable at /log (also from the LAN on DEBUG_PORT while the TV port is being debugged).
var logs = [];
function log(msg) {
  var d = new Date();
  logs.push(d.toTimeString().slice(0, 8) + '.' + ('00' + d.getMilliseconds()).slice(-3) + ' ' + msg);
  if (logs.length > 2000) logs.shift();
}
// An exception in a callback would otherwise kill TizenBrew's whole service (and with it this relay).
if (!process.__init7RelayGuard) {
  process.__init7RelayGuard = true;
  process.on('uncaughtException', function (e) {
    stats.lastError = 'uncaught: ' + (e && e.stack ? e.stack : e);
    log('UNCAUGHT ' + (e && e.stack ? e.stack : e));
  });
}
var feeds = {}; // '<group>:<port>' -> feed

// ---------------------------------------------------------------- Buffer helpers (Node 4 safe)

function allocFilled(size, fill) {
  var b = Buffer.alloc ? Buffer.alloc(size) : new Buffer(size);
  b.fill(fill);
  return b;
}
function bufferFrom(arr) {
  return Buffer.from && Buffer.from !== Uint8Array.from ? Buffer.from(arr) : new Buffer(arr);
}
// Buffer#slice is a view, like subarray, and returns a Buffer on every Node version.
function view(buf, start, end) {
  return buf.slice(start, end);
}
function keys(obj) {
  return Object.keys(obj);
}
function values(obj) {
  return Object.keys(obj).map(function (k) {
    return obj[k];
  });
}

// ---------------------------------------------------------------- relay-core (pure helpers)

function payload(buf) {
  if (buf[0] === 0x47) return buf;
  if ((buf[0] & 0xc0) === 0x80) return view(buf, 12 + (buf[0] & 0x0f) * 4);
  return buf;
}

function parseUdpPath(url, prefix) {
  var m = new RegExp('^/' + (prefix || 'udp') + '/(\\d{1,3}(?:\\.\\d{1,3}){3}):(\\d{1,5})(?:[/?]|$)').exec(url || '');
  if (!m) return null;
  var octets = m[1].split('.').map(Number);
  if (octets[0] < 224 || octets[0] > 239 || octets.some(function (o) { return o > 255; })) return null;
  var port = Number(m[2]);
  return port > 0 && port < 65536 ? { group: m[1], port: port } : null;
}

function allowedInit7Url(url, allowHttp) {
  var m = (allowHttp ? /^https?:\/\/([a-z0-9.-]+)(?::(?:443|80))?(?:[/?#]|$)/i : /^https:\/\/([a-z0-9.-]+)(?::443)?(?:[/?#]|$)/i).exec(url || '');
  return !!m && /(^|\.)init7\.net$/i.test(m[1]);
}

function queryParams(reqUrl) {
  var q = reqUrl.indexOf('?');
  var params = {};
  if (q < 0) return params;
  reqUrl.slice(q + 1).split('&').forEach(function (part) {
    var eq = part.indexOf('=');
    if (eq > 0) params[part.slice(0, eq)] = part.slice(eq + 1);
  });
  return params;
}

function parseHlsPath(reqUrl) {
  if (!/^\/hls\?/.test(reqUrl || '')) return null;
  var params = queryParams(reqUrl);
  var url;
  try {
    url = decodeURIComponent(params.url || '');
  } catch (e) {
    return null;
  }
  var track = params.track === undefined ? '0' : params.track;
  if (!allowedInit7Url(url) || !/^\d{1,2}$/.test(track)) return null;
  return { url: url, track: Number(track) };
}

function parsePlaylist(text, baseUrl) {
  var out = [];
  String(text).split('\n').forEach(function (raw) {
    var line = raw.trim();
    if (!line || line[0] === '#') return;
    var url = urlLib.resolve(baseUrl, line);
    if (allowedInit7Url(url)) out.push(url);
  });
  return out;
}

// `seen` is an object used as a set.
function newSegments(urls, seen, startCount) {
  if (!keys(seen).length) {
    urls.slice(0, Math.max(0, urls.length - startCount)).forEach(function (u) {
      seen[u] = true;
    });
  }
  var todo = urls.filter(function (u) {
    return !seen[u];
  });
  keys(seen).forEach(function (u) {
    if (urls.indexOf(u) < 0) delete seen[u];
  });
  todo.forEach(function (u) {
    seen[u] = true;
  });
  return todo;
}

var AUDIO_STREAM_TYPES = { 0x03: 'MP2', 0x04: 'MP2', 0x0f: 'AAC', 0x11: 'AAC', 0x81: 'AC-3', 0x87: 'E-AC-3' };
var AC3_CHANNELS = ['mono', 'dual mono', 'stereo', 'stereo', '5.1', '5.1', null, null];
var AC3_SERVICE = [null, 'music-effects', 'description', 'clear', null, null, null, null];
var ISO639_AUDIO_TYPE = [null, null, 'clear', 'description'];
var SUPPLEMENTARY_EDITORIAL = [null, 'description', 'clear', 'spoken-subtitles'];

function packetPayload(ts, i) {
  var p = i + 4;
  if (ts[i + 3] & 0x20) p += 1 + ts[p];
  return p < i + 188 ? view(ts, p, i + 188) : null;
}

function readSection(ts, start, pid) {
  var first = packetPayload(ts, start);
  if (!first) return null;
  var sec = view(first, 1 + first[0]);
  if (sec.length < 3) return null;
  var need = 3 + (((sec[1] & 0x0f) << 8) | sec[2]);
  for (var i = start + 188; sec.length < need && i + 188 <= ts.length; i += 188) {
    var pidHere = ((ts[i + 1] & 0x1f) << 8) | ts[i + 2];
    if (ts[i] !== 0x47 || pidHere !== pid || ts[i + 1] & 0x40) continue;
    var more = packetPayload(ts, i);
    if (more) sec = Buffer.concat([sec, more]);
  }
  return sec.length >= need ? view(sec, 0, need) : null;
}

function pmtPidFromPat(pat) {
  if (!pat || pat[0] !== 0x00) return -1;
  for (var q = 8; q + 4 <= pat.length - 4; q += 4) {
    if (((pat[q] << 8) | pat[q + 1]) !== 0) return ((pat[q + 2] & 0x1f) << 8) | pat[q + 3];
  }
  return -1;
}

function parsePmt(ts) {
  var pmtPid = -1;
  for (var i = 0; i + 188 <= ts.length; i += 188) {
    if (ts[i] !== 0x47 || !(ts[i + 1] & 0x40)) continue;
    var pid = ((ts[i + 1] & 0x1f) << 8) | ts[i + 2];
    if (pid === 0 && pmtPid < 0) {
      pmtPid = pmtPidFromPat(readSection(ts, i, 0));
    } else if (pid === pmtPid) {
      var pmt = readSection(ts, i, pid);
      if (pmt && pmt[0] === 0x02) return audioStreams(pmt);
    }
  }
  return null;
}

function audioStreams(pmt) {
  var end = pmt.length - 4;
  var out = [];
  for (var q = 12 + (((pmt[10] & 0x0f) << 8) | pmt[11]); q + 5 <= end; ) {
    var type = pmt[q];
    var esEnd = q + 5 + (((pmt[q + 3] & 0x0f) << 8) | pmt[q + 4]);
    var s = { pid: ((pmt[q + 1] & 0x1f) << 8) | pmt[q + 2], codec: AUDIO_STREAM_TYPES[type] || null, lang: '', purpose: null, channels: null };
    for (var d = q + 5; d + 2 <= esEnd; d += 2 + pmt[d + 1]) {
      var tag = pmt[d];
      var b = view(pmt, d + 2, d + 2 + pmt[d + 1]);
      if (tag === 0x0a && b.length >= 4) {
        s.lang = b.toString('binary', 0, 3);
        s.purpose = s.purpose || ISO639_AUDIO_TYPE[b[3]] || null;
      } else if ((tag === 0x6a || tag === 0x7a) && b.length >= 2 && b[0] & 0x80) {
        s.codec = tag === 0x6a ? 'AC-3' : 'E-AC-3';
        s.channels = AC3_CHANNELS[b[1] & 0x07];
        s.purpose = s.purpose || AC3_SERVICE[(b[1] >> 3) & 0x07];
      } else if (tag === 0x6a || tag === 0x7a) {
        s.codec = tag === 0x6a ? 'AC-3' : 'E-AC-3';
      } else if (tag === 0x7c) {
        s.codec = 'AAC';
      } else if (tag === 0x7f && b[0] === 0x06 && b.length >= 2) {
        s.purpose = SUPPLEMENTARY_EDITORIAL[(b[1] >> 2) & 0x1f] || s.purpose;
        if (b[1] & 0x01 && b.length >= 5) s.lang = b.toString('binary', 2, 5);
      }
    }
    if (s.codec) out.push(s);
    q = esEnd;
  }
  return out;
}

function crc32(buf) {
  var crc = 0xffffffff;
  for (var i = 0; i < buf.length; i++) {
    crc ^= buf[i] << 24;
    for (var k = 0; k < 8; k++) crc = crc & 0x80000000 ? (crc << 1) ^ 0x04c11db7 : crc << 1;
  }
  return crc >>> 0;
}

function rewritePmt(pmt, keepPid) {
  var audio = audioStreams(pmt).map(function (s) {
    return s.pid;
  });
  if (audio.indexOf(keepPid) < 0) return null;
  var drop = {};
  audio.forEach(function (pid) {
    if (pid !== keepPid) drop[pid] = true;
  });
  var end = pmt.length - 4;
  var start = 12 + (((pmt[10] & 0x0f) << 8) | pmt[11]);
  var parts = [view(pmt, 0, start)];
  for (var q = start; q + 5 <= end; ) {
    var esEnd = q + 5 + (((pmt[q + 3] & 0x0f) << 8) | pmt[q + 4]);
    if (!drop[((pmt[q + 1] & 0x1f) << 8) | pmt[q + 2]]) parts.push(view(pmt, q, esEnd));
    q = esEnd;
  }
  var body = Buffer.concat(parts);
  var sectionLength = body.length - 3 + 4;
  body[1] = (body[1] & 0xf0) | ((sectionLength >> 8) & 0x0f);
  body[2] = sectionLength & 0xff;
  var crc = crc32(body);
  return {
    section: Buffer.concat([body, bufferFrom([crc >>> 24, (crc >>> 16) & 0xff, (crc >>> 8) & 0xff, crc & 0xff])]),
    drop: drop,
  };
}

function psiPacket(header, section) {
  if (section.length > 183) return null;
  var p = allocFilled(188, 0xff);
  header.copy(p, 0, 0, 4);
  p[1] |= 0x40;
  p[3] = (p[3] & 0xcf) | 0x10;
  p[4] = 0;
  section.copy(p, 5);
  return p;
}

function createAudioFilter(keepPid) {
  var pmtPid = -1;
  var drop = null;
  var skipContinuation = false;
  return function (chunk) {
    var out = [];
    for (var i = 0; i + 188 <= chunk.length; i += 188) {
      if (chunk[i] !== 0x47) continue;
      var pid = ((chunk[i + 1] & 0x1f) << 8) | chunk[i + 2];
      var pusi = (chunk[i + 1] & 0x40) !== 0;
      if (pid === 0 && pusi && pmtPid < 0) pmtPid = pmtPidFromPat(readSection(chunk, i, 0));
      if (pid === pmtPid && pmtPid >= 0) {
        if (!pusi) {
          if (!skipContinuation) out.push(view(chunk, i, i + 188));
          continue;
        }
        var sec = readSection(chunk, i, pid);
        var rewritten = sec && sec[0] === 0x02 ? rewritePmt(sec, keepPid) : null;
        var packet = rewritten && psiPacket(view(chunk, i, i + 4), rewritten.section);
        skipContinuation = !!packet;
        if (packet) {
          drop = rewritten.drop;
          out.push(packet);
        } else {
          out.push(view(chunk, i, i + 188));
        }
        continue;
      }
      if (drop && drop[pid]) continue;
      out.push(view(chunk, i, i + 188));
    }
    return out.length === 1 ? out[0] : Buffer.concat(out);
  };
}

function backlog(res) {
  if (typeof res.writableLength === 'number') return res.writableLength;
  return (res.socket && res.socket.bufferSize) || 0;
}

function createStreamBuffer(maxMs, maxBytes) {
  var chunks = [];
  var start = 0;
  var bytes = 0;
  return {
    push: function (data, now) {
      chunks.push({ t: now, data: data });
      bytes += data.length;
      while (start < chunks.length - 1 && (now - chunks[start].t > maxMs || bytes > maxBytes)) {
        bytes -= chunks[start].data.length;
        start++;
      }
      if (start > 1024) {
        chunks = chunks.slice(start);
        start = 0;
      }
    },
    chunks: function () {
      return chunks.slice(start).map(function (c) {
        return c.data;
      });
    },
    bytes: function () {
      return bytes;
    },
    ms: function () {
      return chunks.length > start ? chunks[chunks.length - 1].t - chunks[start].t : 0;
    },
  };
}

// ---------------------------------------------------------------- multicast feeds

var CORS = { 'Access-Control-Allow-Origin': '*' };
function headers(extra) {
  var h = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-cache' };
  keys(extra || {}).forEach(function (k) {
    h[k] = extra[k];
  });
  return h;
}
function sendJson(res, status, obj) {
  res.writeHead(status, headers({ 'Content-Type': 'application/json' }));
  res.end(JSON.stringify(obj));
}

// Joins a multicast group. Binding to the group address keeps other groups on the same port out of the
// socket. GUESS: whether Tizen lets a web-app service join multicast at all is untested.
function joinGroup(sock, group, port, onError) {
  sock.bind({ port: port, address: group, exclusive: false }, function () {
    try {
      sock.addMembership(group);
    } catch (e) {
      onError(e);
    }
  });
}

function openFeed(group, port) {
  var key = group + ':' + port;
  var feed = feeds[key];
  if (feed) {
    clearTimeout(feed.idle);
    feed.idle = null;
    return feed;
  }
  values(feeds).forEach(function (other) {
    if (!other.clients.length) closeFeed(other);
  });
  var sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  feed = { key: key, group: group, sock: sock, buffer: createStreamBuffer(BUFFER_MS, BUFFER_BYTES), clients: [], idle: null };
  feeds[key] = feed;
  var opened = Date.now();
  feed.packets = 0;
  log('feed ' + key + ' join');
  feed.check = setTimeout(function () {
    log('feed ' + key + ': ' + feed.packets + ' packets after 4 s' + (feed.packets ? '' : ' (NO MULTICAST DATA)'));
  }, 4000);
  sock.on('message', function (buf) {
    stats.packets++;
    stats.bytes += buf.length;
    if (!feed.packets++) log('feed ' + key + ' first packet after ' + (Date.now() - opened) + ' ms');
    var data = payload(buf);
    feed.buffer.push(data, Date.now());
    feed.clients.slice().forEach(function (client) {
      client.send(data);
    });
  });
  sock.on('error', function (e) {
    stats.lastError = String(e);
    closeFeed(feed, 'error');
  });
  joinGroup(sock, group, port, function (e) {
    stats.lastError = 'addMembership: ' + e;
    closeFeed(feed, 'join failed');
  });
  return feed;
}

function closeFeed(feed, reason) {
  if (feeds[feed.key] !== feed) return;
  delete feeds[feed.key];
  clearTimeout(feed.idle);
  clearTimeout(feed.check);
  log('feed ' + feed.key + ' closed (' + (reason || 'idle') + '), ' + feed.packets + ' packets');
  try {
    feed.sock.dropMembership(feed.group);
  } catch (e) {
    // never joined
  }
  try {
    feed.sock.close();
  } catch (e) {
    // already closed
  }
  feed.clients.slice().forEach(function (client) {
    client.end(reason);
  });
}

function leaveFeed(feed, client) {
  var i = feed.clients.indexOf(client);
  if (i >= 0) feed.clients.splice(i, 1);
  if (feed.clients.length || feeds[feed.key] !== feed) return;
  var switched = values(feeds).some(function (f) {
    return f !== feed && f.clients.length;
  });
  if (switched) closeFeed(feed);
  else
    feed.idle = setTimeout(function () {
      closeFeed(feed);
    }, IDLE_MS);
}

function serveUdp(target, req, res) {
  var group = target.group;
  var audio = /[?&]audio=(\d{1,4})(?:&|$)/.exec(req.url);
  var filter = audio ? createAudioFilter(Number(audio[1])) : null;
  var feed = openFeed(group, target.port);
  var closed = false;
  var client;
  function close() {
    if (closed) return;
    closed = true;
    stats.clients--;
    leaveFeed(feed, client);
  }
  client = {
    send: function (chunk) {
      if (backlog(res) > MAX_BACKLOG) {
        stats.dropped++;
        stats.lastError = 'client too slow, dropped ' + group;
        close();
        res.destroy();
        return;
      }
      var data = filter ? filter(chunk) : chunk;
      if (data.length) res.write(data);
    },
    end: function () {
      close();
      res.end();
    },
  };
  stats.clients++;
  res.writeHead(200, headers({ 'Content-Type': 'video/mp2t', Connection: 'close' }));
  var recent = feed.buffer.chunks();
  if (recent.length) res.write(Buffer.concat(filter ? recent.map(filter) : recent));
  feed.clients.push(client);
  var entry = trackStream('udp ' + group, function () {
    close();
    res.destroy();
  });
  req.on('close', function () {
    untrackStream(entry);
    log('udp ' + group + ' client closed, feed packets so far ' + stats.packets);
    close();
  });
}

// Endless streams (/udp, /hls) currently open. Tizen's player does not let go of such a connection when the
// app switches channels: it waits, sometimes ~50 s, and blocks the new channel (and the app) meanwhile. So
// the app calls /stop before switching, which cuts every open stream from this side.
var activeStreams = [];
var minGen = 0;
function trackStream(name, cut) {
  var entry = { name: name, cut: cut };
  activeStreams.push(entry);
  return entry;
}
function untrackStream(entry) {
  var i = activeStreams.indexOf(entry);
  if (i >= 0) activeStreams.splice(i, 1);
}
function stopStreams() {
  var list = activeStreams.slice();
  activeStreams = [];
  list.forEach(function (e) {
    try {
      e.cut();
    } catch (err) {
      // already gone
    }
  });
  return list.length;
}

// ---------------------------------------------------------------- HTTPS fetch (HLS + API proxy)

// Certificate checks that fail when the TV's Node.js/OpenSSL can't build Init7's Let's Encrypt chain even
// with the bundled ISRG roots. Then the relay falls back to an unverified TLS connection for *.init7.net
// (still encrypted, but not authenticated). Init7 needs no login, so no credentials are at stake; the
// fallback is reported in /stats as tlsUnverified.
var CERT_ERRORS = /CERT|ISSUER|SELF_SIGNED|VERIFY|certificate/i;
var tlsUnverified = false;
var insecureAgent = new https.Agent({ keepAlive: true, rejectUnauthorized: false });

function errText(e) {
  return (e && (e.code ? e.code + ': ' : '') + (e.message || e)) || String(e);
}

// Init7's segment caches (*.cache.tv.init7.net) answer plain HTTP as well (checked 2026-11-29), which spares
// the TV's slow TLS. Access is by IP address anyway and the content is public TV.
function plainSegmentUrl(url) {
  return /^https:\/\/[a-z0-9-]+\.cache\.tv\.init7\.net\//i.test(url || '') ? 'http://' + url.slice(8) : url;
}

function fetchBuffer(url, maxBytes, cb, redirects, allowHttp) {
  fetchBufferOnce(url, maxBytes, function (err, body, finalUrl, info) {
    if (err && !tlsUnverified && /^https:/.test(url) && CERT_ERRORS.test(errText(err))) {
      stats.tlsError = errText(err);
      tlsUnverified = true;
      stats.tlsUnverified = true;
      fetchBufferOnce(url, maxBytes, cb, redirects, allowHttp);
      return;
    }
    cb(err, body, finalUrl, info);
  }, redirects, allowHttp);
}

function fetchBufferOnce(url, maxBytes, cb, redirects, allowHttp) {
  var done = false;
  function finish(err, body, info) {
    if (done) return;
    done = true;
    if (err) {
      stats.lastFetchError = errText(err) + ' (' + url.slice(0, 80) + ')';
      log('fetch error ' + stats.lastFetchError);
    }
    cb(err, body, url, info);
  }
  if (!allowedInit7Url(url, allowHttp)) return finish(new Error('host not allowed'));
  var opts = urlLib.parse(plainSegmentUrl(url));
  var lib = opts.protocol === 'http:' ? http : https;
  if (lib === https) {
    if (tlsUnverified) {
      opts.agent = insecureAgent;
      opts.rejectUnauthorized = false;
    } else {
      opts.agent = hlsAgent;
      opts.ca = INIT7_CA;
    }
    opts.servername = opts.hostname;
  }
  var req = lib.get(opts, function (r) {
    var left = redirects === undefined ? 3 : redirects;
    if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location && left > 0) {
      r.resume();
      done = true;
      fetchBuffer(urlLib.resolve(url, r.headers.location), maxBytes, cb, left - 1, allowHttp);
      return;
    }
    if (r.statusCode !== 200) {
      r.resume();
      finish(new Error('HTTP ' + r.statusCode), null, { status: r.statusCode });
      return;
    }
    var parts = [];
    var size = 0;
    r.on('data', function (d) {
      size += d.length;
      if (size > maxBytes) {
        finish(new Error('response too large'));
        req.abort();
      } else parts.push(d);
    });
    r.on('end', function () {
      finish(null, Buffer.concat(parts), { status: 200, type: r.headers['content-type'] });
    });
    r.on('error', finish);
  });
  req.setTimeout(HLS_TIMEOUT_MS, function () {
    finish(new Error('timeout'));
    req.abort();
  });
  req.on('error', finish);
}

function fetchShared(url, maxBytes, ttl, cb) {
  var entry = hlsCache[url];
  if (entry) {
    if (entry.waiters) entry.waiters.push(cb);
    else cb(null, entry.body, entry.finalUrl);
    return;
  }
  entry = { waiters: [cb] };
  hlsCache[url] = entry;
  fetchBuffer(url, maxBytes, function (err, body, finalUrl) {
    var waiters = entry.waiters;
    entry.waiters = null;
    entry.body = body;
    entry.finalUrl = finalUrl;
    if (err) delete hlsCache[url];
    else
      setTimeout(function () {
        if (hlsCache[url] === entry) delete hlsCache[url];
      }, ttl);
    waiters.forEach(function (w) {
      w(err, body, finalUrl);
    });
  });
}

// GET /m3u8?url=<playlist>: Init7's HLS playlist with every segment rewritten to /seg?url=..., so the TV's
// native HLS player paces itself and the relay only does what the TV can't: the TLS connection to Init7.
function serveM3u8(req, res) {
  var url;
  try {
    url = decodeURIComponent(queryParams(req.url).url || '');
  } catch (e) {
    url = '';
  }
  if (!allowedInit7Url(url)) return sendJson(res, 403, { error: 'host not allowed' });
  fetchShared(url, 1024 * 1024, HLS_PLAYLIST_TTL, function (err, body, finalUrl) {
    if (err) {
      log('m3u8 error ' + errText(err));
      return sendJson(res, 502, { error: errText(err) });
    }
    var out = String(body.toString('utf8'))
      .split('\n')
      .map(function (raw) {
        var line = raw.replace(/\r$/, '');
        if (!line || line[0] === '#') return line;
        var abs = urlLib.resolve(finalUrl, line.trim());
        // Segments from Init7's caches are also served over plain HTTP: the player fetches those itself.
        // (Through the relay's TLS, Node 4 on the TV managed only ~1 MB/s, too slow for a 9 Mbit/s channel.)
        var plain = plainSegmentUrl(abs);
        if (plain !== abs) return plain;
        return 'http://127.0.0.1:' + PORT + '/seg?url=' + encodeURIComponent(abs);
      })
      .join('\n');
    res.writeHead(200, headers({ 'Content-Type': 'application/vnd.apple.mpegurl' }));
    res.end(out);
  });
}

// GET /seg?url=<segment>: one HLS segment, streamed through (not buffered: Full HD segments are ~20 MB).
function serveSegment(req, res) {
  var url;
  try {
    url = decodeURIComponent(queryParams(req.url).url || '');
  } catch (e) {
    url = '';
  }
  if (!allowedInit7Url(url)) return sendJson(res, 403, { error: 'host not allowed' });
  var t0 = Date.now();
  var name = url.split('/').pop();
  var attempt = function (insecureRetry) {
    var opts = urlLib.parse(plainSegmentUrl(url));
    var lib = opts.protocol === 'http:' ? http : https;
    if (lib === https) {
      if (tlsUnverified) {
        opts.agent = insecureAgent;
        opts.rejectUnauthorized = false;
      } else {
        opts.agent = hlsAgent;
        opts.ca = INIT7_CA;
      }
      opts.servername = opts.hostname;
    }
    var up = lib.get(opts, function (r) {
      if (r.statusCode !== 200) {
        r.resume();
        log('seg ' + name + ' HTTP ' + r.statusCode);
        return sendJson(res, r.statusCode === 404 ? 404 : 502, { error: 'HTTP ' + r.statusCode });
      }
      var h = { 'Content-Type': 'video/mp2t' };
      if (r.headers['content-length']) h['Content-Length'] = r.headers['content-length'];
      res.writeHead(200, headers(h));
      r.pipe(res);
      r.on('end', function () {
        var ms = Date.now() - t0;
        if (ms > 2000) log('seg ' + name + ' slow: ' + ms + ' ms');
      });
    });
    up.setTimeout(HLS_TIMEOUT_MS, function () {
      up.abort();
    });
    up.on('error', function (e) {
      if (!insecureRetry && !tlsUnverified && CERT_ERRORS.test(errText(e))) {
        tlsUnverified = true;
        stats.tlsUnverified = true;
        stats.tlsError = errText(e);
        return attempt(true);
      }
      log('seg ' + name + ' error ' + errText(e));
      if (!res.headersSent) sendJson(res, 502, { error: errText(e) });
      else res.destroy();
    });
    req.on('close', function () {
      up.abort();
    });
  };
  attempt(false);
}

// GET /proxy?url=...: the Init7 API for the page, which TizenBrew serves from http://127.0.0.1:8081 and
// which Init7's CORS-less API would otherwise refuse. Only *.init7.net, GET only.
function serveProxy(req, res) {
  var url;
  try {
    url = decodeURIComponent(queryParams(req.url).url || '');
  } catch (e) {
    url = '';
  }
  if (!allowedInit7Url(url, true)) return sendJson(res, 403, { error: 'host not allowed' });
  fetchBuffer(
    url,
    PROXY_MAX,
    function (err, body, finalUrl, info) {
      if (err) return sendJson(res, (info && info.status) || 502, { error: errText(err) });
      res.writeHead(200, headers({ 'Content-Type': (info && info.type) || 'application/octet-stream' }));
      res.end(body);
    },
    3,
    true
  );
}

var hlsIds = 0;
function serveHls(target, req, res) {
  var id = 'hls#' + ++hlsIds;
  var seen = {};
  var open = true;
  var started = false;
  var filter = null;
  var failures = 0;
  var timer = null;
  var sent = 0;
  var t0 = Date.now();
  log(id + ' open track=' + target.track + ' ' + target.url.slice(0, 90) + ' range=' + (req.headers.range || '-') + ' ua=' + String(req.headers['user-agent'] || '').slice(0, 60));
  function stop(why) {
    if (!open) return;
    open = false;
    clearTimeout(timer);
    stats.clients--;
    log(id + ' closed (' + (why || 'client') + ') after ' + (Date.now() - t0) + ' ms, ' + sent + ' bytes');
  }
  function fail(text) {
    stats.lastError = 'hls: ' + text;
    log(id + ' FAIL ' + text);
    if (!started) res.writeHead(502, CORS);
    stop('fail');
    res.end();
  }
  function failed(err) {
    stats.lastError = 'hls: ' + errText(err);
    log(id + ' error ' + errText(err) + ' (failures ' + (failures + 1) + ')');
    if (++failures >= HLS_MAX_FAILURES) fail(errText(err));
    return open;
  }
  function send(segment) {
    if (!started) {
      if (target.track > 0) {
        var audio = parsePmt(segment);
        if (!audio || !audio[target.track]) return fail('audio track ' + target.track + ' not found');
        filter = createAudioFilter(audio[target.track].pid);
      }
      started = true;
      res.writeHead(200, headers({ 'Content-Type': 'video/mp2t', Connection: 'close' }));
    }
    var bl = backlog(res);
    if (bl > HLS_MAX_BACKLOG) {
      // The player reads only as fast as it plays: skip this segment (a short jump) instead of
      // dropping the connection, which stopped playback on the TV after ~15 s.
      stats.dropped++;
      log(id + ' skipped a segment, backlog ' + bl);
      return;
    }
    var data = filter ? filter(segment) : segment;
    sent += data.length;
    res.write(data);
    log(id + ' wrote ' + data.length + ' bytes (total ' + sent + ', backlog before ' + bl + ')');
  }
  function next(todo, retry) {
    if (!open) return;
    if (!todo.length) {
      timer = setTimeout(poll, HLS_POLL_MS);
      return;
    }
    var ts = Date.now();
    fetchShared(todo[0], HLS_MAX_SEGMENT, HLS_SEGMENT_TTL, function (err, segment) {
      if (!open) return;
      if (err) {
        if (!failed(err)) return;
        if (!retry) {
          timer = setTimeout(function () {
            next(todo, true);
          }, HLS_RETRY_MS);
          return;
        }
      } else {
        failures = 0;
        log(id + ' segment ' + todo[0].split('/').pop() + ' ' + segment.length + ' bytes in ' + (Date.now() - ts) + ' ms');
        send(segment);
      }
      next(todo.slice(1));
    });
  }
  var polls = 0;
  function poll() {
    polls++;
    fetchShared(target.url, 1024 * 1024, HLS_PLAYLIST_TTL, function (err, body, finalUrl) {
      if (!open) return;
      if (err) {
        if (failed(err)) timer = setTimeout(poll, HLS_POLL_MS);
        return;
      }
      var urls = parsePlaylist(body.toString('utf8'), finalUrl);
      if (!urls.length && !failed(new Error('empty playlist'))) return;
      var todo = newSegments(urls, seen, HLS_START_SEGMENTS);
      if (todo.length || polls % 10 === 1) log(id + ' playlist #' + polls + ': ' + urls.length + ' segments, ' + todo.length + ' new');
      next(todo);
    });
  }
  stats.clients++;
  var entry = trackStream(id, function () {
    stop('stopped by app');
    res.destroy();
  });
  req.on('close', function () {
    untrackStream(entry);
    stop('client closed');
  });
  res.on('finish', function () {
    log(id + ' response finished');
  });
  poll();
}

function describe(target, res) {
  var group = target.group;
  var feed = feeds[group + ':' + target.port];
  var known = feed && feed.buffer.bytes() ? parsePmt(Buffer.concat(feed.buffer.chunks().slice(0, 800))) : null;
  if (known) return sendJson(res, 200, { audio: known });
  var sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  var chunks = [];
  var size = 0;
  var done = false;
  var timer;
  function finish(result) {
    if (done) return;
    done = true;
    clearTimeout(timer);
    try {
      sock.dropMembership(group);
    } catch (e) {
      // never joined
    }
    try {
      sock.close();
    } catch (e) {
      // already closed
    }
    sendJson(res, 200, result);
  }
  timer = setTimeout(function () {
    finish({ audio: null, error: 'timeout' });
  }, 4000);
  sock.on('message', function (buf) {
    chunks.push(payload(buf));
    size += buf.length;
    if (chunks.length % 20 !== 0) return;
    var audio = parsePmt(Buffer.concat(chunks));
    if (audio) finish({ audio: audio });
    else if (size > 4e6) finish({ audio: null, error: 'no PMT found' });
  });
  sock.on('error', function (e) {
    finish({ audio: null, error: String(e) });
  });
  joinGroup(sock, group, target.port, function (e) {
    finish({ audio: null, error: 'addMembership: ' + e });
  });
}

// ---------------------------------------------------------------- HTTP server

function handle(req, res) {
  stats.requests++;
  if (!/^\/(stats|log|clientlog|seg|m3u8)/.test(req.url)) log(req.method + ' ' + req.url.slice(0, 140) + ' from ' + (req.socket && req.socket.remoteAddress));
  try {
    if (req.url.indexOf('/clientlog?') === 0) {
      var m = '';
      try {
        m = decodeURIComponent(queryParams(req.url).m || '');
      } catch (e) {
        m = '?';
      }
      log('app: ' + m.slice(0, 300));
      res.writeHead(204, CORS);
      return res.end();
    }
    if (req.url === '/log') {
      res.writeHead(200, headers({ 'Content-Type': 'text/plain; charset=utf-8' }));
      return res.end(logs.join('\n') + '\n');
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204, headers({ 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET' }));
      return res.end();
    }
    if (req.url === '/stats' || req.url.indexOf('/stats?') === 0) {
      var open = values(feeds).map(function (f) {
        return { channel: f.key, clients: f.clients.length, idle: !!f.idle, bufferedMs: f.buffer.ms(), bufferedBytes: f.buffer.bytes() };
      });
      var out = { now: Date.now(), feeds: open };
      keys(stats).forEach(function (k) {
        out[k] = stats[k];
      });
      return sendJson(res, 200, out);
    }
    if (req.url === '/stop' || req.url.indexOf('/stop?') === 0) {
      // gen: the app's stream generation. Older streams (Tizen's player reconnecting to a channel the app
      // already left, seen in the TV log) are refused from now on.
      var sg = /[?&]gen=(\d+)/.exec(req.url);
      if (sg) minGen = Math.max(minGen, Number(sg[1]));
      var n = stopStreams();
      if (n) log('stop: cut ' + n + ' open stream(s), gen ' + minGen);
      return sendJson(res, 200, { stopped: n });
    }
    var rg = /[?&]gen=(\d+)/.exec(req.url);
    if (rg && Number(rg[1]) < minGen && /^\/(udp\/|hls\?)/.test(req.url)) {
      log('refused stale stream (gen ' + rg[1] + ' < ' + minGen + ') ' + req.url.slice(0, 60));
      res.writeHead(410, CORS);
      return res.end();
    }
    if (req.url.indexOf('/shutdown') === 0) {
      sendJson(res, 200, { stopping: RELAY_VERSION });
      return setTimeout(shutdown, 100);
    }
    if (req.url.indexOf('/proxy?') === 0) return serveProxy(req, res);
    if (req.url.indexOf('/m3u8?') === 0) return serveM3u8(req, res);
    if (req.url.indexOf('/seg?') === 0) return serveSegment(req, res);
    var info = parseUdpPath(req.url, 'info');
    if (info) return describe(info, res);
    var hls = parseHlsPath(req.url);
    if (hls) return serveHls(hls, req, res);
    var udp = parseUdpPath(req.url);
    if (udp) return serveUdp(udp, req, res);
    res.writeHead(404, CORS);
    res.end();
  } catch (e) {
    stats.lastError = 'handler: ' + (e && e.stack ? e.stack : e);
    try {
      res.writeHead(500, CORS);
      res.end();
    } catch (e2) {
      // headers already sent
    }
  }
}

var server = http.createServer(handle);
var listenTries = 0;
function listen() {
  server.listen(PORT, '127.0.0.1', function () {
    if (typeof console !== 'undefined') console.log('[init7tv relay] ' + RELAY_VERSION + ' listening on 127.0.0.1:' + PORT + ' (node ' + process.version + ')');
  });
}
server.on('error', function (e) {
  stats.lastError = String(e);
  if (typeof console !== 'undefined') console.log('[init7tv relay] ' + e);
  // A relay from an earlier launch (maybe an older version) still holds the port in TizenBrew's service:
  // ask it to step down (relays from 0.1.2 on understand /shutdown), then take over.
  if (e && e.code === 'EADDRINUSE' && listenTries++ < 5) {
    http.get({ host: '127.0.0.1', port: PORT, path: '/shutdown?from=' + RELAY_VERSION }, function (r) {
      r.resume();
    }).on('error', function () {});
    setTimeout(listen, 1500);
  }
});
listen();

// GET /mcast-test?group=233.50.230.x (debug port only): joins the group for 3 s and reports what arrived.
function mcastTest(req, res) {
  var group = queryParams(req.url).group || '';
  if (!/^233\.50\.230\.\d{1,3}$/.test(group)) return sendJson(res, 400, { error: 'group must be 233.50.230.x' });
  var sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  var n = 0;
  var bytes = 0;
  var first = null;
  var t0 = Date.now();
  var result = { group: group };
  sock.on('message', function (buf) {
    if (!n++) first = Date.now() - t0;
    bytes += buf.length;
  });
  sock.on('error', function (e) {
    result.error = errText(e);
  });
  joinGroup(sock, group, 5000, function (e) {
    result.joinError = errText(e);
  });
  setTimeout(function () {
    try {
      sock.dropMembership(group);
    } catch (e) {
      // never joined
    }
    try {
      sock.close();
    } catch (e) {
      // closed
    }
    result.packets = n;
    result.bytes = bytes;
    result.firstPacketMs = first;
    log('mcast-test ' + group + ': ' + n + ' packets');
    sendJson(res, 200, result);
  }, 3000);
}

// Read-only diagnostics from the home network (http://<tv-ip>:8078/log and /stats), for debugging the
// port without a web inspector. Serves nothing else: no streams, no proxy.
var DEBUG_PORT = 8078;
var debugServer = http.createServer(function (req, res) {
  if (req.url === '/log' || req.url === '/stats') return handle(req, res);
  if (req.url.indexOf('/mcast-test?') === 0) return mcastTest(req, res);
  res.writeHead(404, CORS);
  res.end();
});
debugServer.on('error', function (e) {
  if (e && e.code === 'EADDRINUSE' && listenTries < 6) setTimeout(function () {
    try {
      debugServer.listen(DEBUG_PORT, '0.0.0.0');
    } catch (e2) {
      // give up
    }
  }, 2000);
});
debugServer.listen(DEBUG_PORT, '0.0.0.0');
log('relay ' + RELAY_VERSION + ' started, node ' + process.version);

// Stops this relay so that a newer one can take the port.
function shutdown() {
  log('shutdown requested');
  values(feeds).forEach(function (f) {
    closeFeed(f, 'relay replaced');
  });
  try {
    server.close();
    debugServer.close();
  } catch (e) {
    // not listening
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    payload: payload,
    parseUdpPath: parseUdpPath,
    parseHlsPath: parseHlsPath,
    parsePlaylist: parsePlaylist,
    newSegments: newSegments,
    parsePmt: parsePmt,
    crc32: crc32,
    rewritePmt: rewritePmt,
    createAudioFilter: createAudioFilter,
    createStreamBuffer: createStreamBuffer,
    server: server,
  };
}
