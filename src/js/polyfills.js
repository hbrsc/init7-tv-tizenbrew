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
export const polyfilled = true;
