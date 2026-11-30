/* seg7.js — slanted 7-segment LCD digits (like the display of the UNI-T UT33C+ photo).  Load BEFORE ngspice.js / dmm.js / live-effects.js.

   window.SEG7 = { holder(p, text, opts), fill(el, text), cells(text, n) }

   holder(p, text, opts)  returns the SVG markup of one digit display (a <g>):
        p      the part (its id is written as data-fx so live-effects.js can update the digits every frame; no id = static picture)
        text   what to show: digits, '.', '-', and the words OL / SHORT / ... ; only the number (or word) is drawn, a unit after it is ignored
        opts   x, y, w, h   the box of the display in local coordinates (digits are right-aligned inside it)
               n            number of digit cells (default 5); a '.' does not use a cell, a '-' does
               uw           optional maximum width of one cell
               on, off      colour of a lit segment / of an unlit (ghost) segment, any SVG colour or var(--x)
               slant        slant of the digits in degrees (default 5, measured from the UT33C+ photo)
               bold         segment thickness as a fraction of the digit height (default 0.11)
               dw           width of a digit as a fraction of its cell (default 0.76)
               gap          gap between segments as a fraction of the thickness (default 0.12)
               (unlit segments are invisible by default: pass off to show faint "ghost" segments, like the real LCD and the Ammeter / Voltmeter)
               sign         1 = the FIRST cell is the minus-sign cell of a 3 3/4 digit LCD: only its middle bar is ghosted (default 0)
   fill(el, text)         called by live-effects.js (data-role="seg") when the reading changes: redraws the digits of el
   cells(text, n)         [ { c: character, dp: bool } ] the cells that would be drawn (for tests) */
(function () {
  'use strict';

  /* segments:  a = top, b = top right, c = bottom right, d = bottom, e = bottom left, f = top left, g = middle */
  const GLYPH = {
    '0': 'abcdef', '1': 'bc', '2': 'abged', '3': 'abgcd', '4': 'fgbc', '5': 'afgcd', '6': 'afgedc', '7': 'abc', '8': 'abcdefg', '9': 'abcfgd',
    '-': 'g', '_': 'd', ' ': '',
    O: 'abcdef', L: 'def', S: 'afgcd', H: 'bcefg', R: 'eg', T: 'defg', E: 'adefg', F: 'aefg', A: 'abcefg', C: 'adef', U: 'bcdef',
    P: 'abefg', N: 'ceg', I: 'ef', B: 'cdefg', D: 'bcdeg', G: 'acdef', Y: 'bcdfg'
  };

  /* text -> cells.  A '.' lights the dot of the cell before it.  Only the number (or the word) is kept: '3.30 mV' -> '3.30'. */
  function cells(text, n) {
    let s = String(text == null ? '' : text).trim();
    const num = /^[-+]?(\d+\.?\d*|\.\d+)/.exec(s);
    if (num) s = num[0].replace(/^\+/, '');
    else { const w = /^[A-Za-z\- ]+/.exec(s); s = w ? w[0].trim().toUpperCase() : ''; }
    const out = [];
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (c === '.') { if (out.length && !out[out.length - 1].dp) out[out.length - 1].dp = true; else out.push({ c: ' ', dp: true }); continue; }
      if (GLYPH[c] !== undefined) out.push({ c, dp: false });
    }
    n = n || 5;
    return out.length > n ? out.slice(out.length - n) : out;                 /* too long: the left digits fall off */
  }

  const f1 = (v) => (Math.round(v * 100) / 100).toString();
  const hseg = (x1, x2, y, t) => `${f1(x1)},${f1(y)} ${f1(x1 + t / 2)},${f1(y - t / 2)} ${f1(x2 - t / 2)},${f1(y - t / 2)} ${f1(x2)},${f1(y)} ${f1(x2 - t / 2)},${f1(y + t / 2)} ${f1(x1 + t / 2)},${f1(y + t / 2)}`;
  const vseg = (y1, y2, x, t) => `${f1(x)},${f1(y1)} ${f1(x + t / 2)},${f1(y1 + t / 2)} ${f1(x + t / 2)},${f1(y2 - t / 2)} ${f1(x)},${f1(y2)} ${f1(x - t / 2)},${f1(y2 - t / 2)} ${f1(x - t / 2)},${f1(y1 + t / 2)}`;

  /* the 7 polygons of one digit of size gw x h (origin = top left of the digit) */
  function polys(gw, h, t, gp) {
    const g = t * gp, ym = h / 2, x1 = t / 2 + g, x2 = gw - t / 2 - g;
    return {
      a: hseg(x1, x2, t / 2, t), g: hseg(x1, x2, ym, t), d: hseg(x1, x2, h - t / 2, t),
      f: vseg(t / 2 + g, ym - g, t / 2, t), b: vseg(t / 2 + g, ym - g, gw - t / 2, t),
      e: vseg(ym + g, h - t / 2 - g, t / 2, t), c: vseg(ym + g, h - t / 2 - g, gw - t / 2, t)
    };
  }

  /* markup of the digits (without the outer <g>) */
  function body(text, o) {
    const n = Math.max(1, o.n | 0 || 5), x = +o.x || 0, y = +o.y || 0, w = +o.w || 40, h = +o.h || 14;
    let cw = w / n; if (o.uw && +o.uw > 0) cw = Math.min(cw, +o.uw);
    const gw = cw * (+o.dw > 0 ? +o.dw : 0.76), t = Math.max(0.6, h * (o.bold || 0.11)), P = polys(gw, h, t, o.gap == null ? 0.12 : +o.gap), list = cells(text, n);
    const k = Math.tan((o.slant == null ? 5 : +o.slant) * Math.PI / 180);
    const on = o.on || '#1b1f1a', off = o.off || 'none';
    const right = x + w;                                                      /* digits are right-aligned */
    let s = `<g transform="matrix(1 0 ${f1(-k)} 1 ${f1(k * (y + h / 2))} 0)">`;
    for (let i = 0; i < n; i++) {
      const cell = list[i - (n - list.length)], x0 = right - (n - i) * cw, lit = cell ? GLYPH[cell.c] : '';
      s += `<g transform="translate(${f1(x0)} ${f1(y)})">`;
      const signCell = i === 0 && +o.sign > 0 && n > 1;                    /* minus-sign cell: ghost only the middle bar, no decimal point */
      'abcdefg'.split('').forEach((q) => { s += `<polygon points="${P[q]}" fill="${lit.indexOf(q) >= 0 ? on : (signCell && q !== 'g' ? 'none' : off)}"/>`; });
      const dd = t * 0.95, dx = gw + (cw - gw) * 0.5 - dd * 0.1;
      s += `<rect x="${f1(dx)}" y="${f1(h - dd)}" width="${f1(dd)}" height="${f1(dd)}" fill="${cell && cell.dp ? on : (signCell ? 'none' : off)}"/></g>`;
    }
    return s + '</g>';
  }

  const ATTR = ['x', 'y', 'w', 'h', 'n', 'uw', 'on', 'off', 'slant', 'bold', 'dw', 'gap', 'sign'];
  const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

  function holder(p, text, opts) {
    const o = opts || {}, t = String(text == null ? '' : text);
    let a = ''; ATTR.forEach((k) => { if (o[k] != null) a += ` data-s7${k}="${esc(o[k])}"`; });
    const fx = p && p.id ? ` data-fx="${p.id}" data-role="seg"` : '';
    return `<g${fx}${a} data-s7t="${esc(t)}" pointer-events="none">${body(t, o)}</g>`;
  }

  /* live update: only redraws when the text really changed (live-effects.js calls this every frame) */
  function fill(el, text) {
    if (!el || !el.getAttribute) return;
    const t = String(text == null ? '' : text);
    if (el.getAttribute('data-s7t') === t) return;
    const o = {}; ATTR.forEach((k) => { const v = el.getAttribute('data-s7' + k); if (v != null) o[k] = v; });
    el.setAttribute('data-s7t', t);
    el.innerHTML = body(t, o);
  }

  window.SEG7 = { holder, fill, cells };
})();
