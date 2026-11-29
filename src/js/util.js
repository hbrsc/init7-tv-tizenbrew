// Remote key codes and small helpers (Samsung Tizen remote).

export const KEY = {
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
export const KEY_ALIASES = { 27: 10009, 8: 10009, 461: 10009, 33: 427, 34: 428, 71: 458, 73: 457, 82: 403, 65: 404, 66: 406 };
export function esc(s) {
  return String(s == null ? '' : s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
}

export function hhmm(ms) {
  const d = new Date(ms);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

export function day(ms) {
  return new Date(ms).toLocaleDateString('de-CH', { weekday: 'short', day: '2-digit', month: '2-digit' });
}

export function progress(p, t = Date.now()) {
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
export function langName(code) {
  return LANG_NAMES[String(code || '').toLowerCase()] || (code ? String(code).toUpperCase() : 'Unbekannt');
}

// Tracks that should never become the remembered default language.
export function isRealLanguage(code) {
  const c = String(code || '').toLowerCase();
  return !!c && !['nar', 'qad', 'mul', 'qaa', 'und'].includes(c);
}
