/* calculator.js — page logic for calculator/calculator.html
   Window 1 = the live NGSpice simulator (iframe: index.html?embed=1)
   Window 2 = 60+ calculators defined in calculators.js (window.CALCS)

   For every calculation:
     1. the textbook formulas are evaluated  (Calculated column)
     2. the sample circuit is written into the simulator, the simulator is run, and the answers are
        read back from the simulator's own result object  (Simulated column)
     3. both are compared (Δ and ✓ / ✗)
*/
(function () {
  'use strict';
  var CALCS = window.CALCS || [], U = window.CALC_UTIL || {};
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var store = function (k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) {} return null; };

  if (!CALCS.length) { $('#cTitle').textContent = 'calculators.js did not load'; return; }

  /* =========================================================  number parsing / formatting  */
  var PFX = { G: 1e9, M: 1e6, k: 1e3, K: 1e3, m: 1e-3, u: 1e-6, 'µ': 1e-6, 'μ': 1e-6, U: 1e-6, n: 1e-9, N: 1e-9, p: 1e-12, P: 1e-12, f: 1e-15 };
  var UNIT_RE = /^(ohms?|Ω|V|A|F|H|Hz|W|S|s|%|°|deg|var)$/i;
  function parseVal(txt) {
    var m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*(.*?)\s*$/.exec(String(txt));
    if (!m) return NaN;
    var v = parseFloat(m[1]), rest = m[2];
    if (rest === '') return v;
    if (/^meg/i.test(rest)) { var r2 = rest.slice(3); return (r2 === '' || UNIT_RE.test(r2)) ? v * 1e6 : NaN; }
    var c = rest.charAt(0);
    if (PFX[c] != null) { var r3 = rest.slice(1); if (r3 === '' || UNIT_RE.test(r3)) return v * PFX[c]; }
    if (UNIT_RE.test(rest)) return v;
    return NaN;
  }
  var SI = [[1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p'], [1e-15, 'f']];
  var NOPFX = { '': 1, '%': 1, '°': 1, 'dB': 1 };
  function sig(v, d) { var s = (+v.toPrecision(d)).toString(); if (/e/.test(s)) s = (+v.toPrecision(d)).toExponential().replace('e+', 'e'); return s; }
  function fmt(v, unit, d) {
    d = d || 5; unit = unit || '';
    if (typeof v === 'string') return v;
    if (v == null || !isFinite(v)) return '—';
    if (v === 0 || Math.abs(v) < 1e-18) return '0' + (unit && !NOPFX[unit] ? ' ' + unit : unit ? ' ' + unit : '');
    if (NOPFX[unit] || Math.abs(v) >= 1e12 || Math.abs(v) < 1e-15) return sig(v, d) + (unit ? ' ' + unit : '');
    var a = Math.abs(v), k;
    for (k = 0; k < SI.length; k++) if (a >= SI[k][0] * (1 - 1e-12)) break;
    if (k === SI.length) k = SI.length - 1;
    return sig(v / SI[k][0], d) + ' ' + SI[k][1] + unit;
  }
  function toText(v) {                                  // number -> short editable text (4.7k, 100n …)
    if (v === 0) return '0';
    var a = Math.abs(v), k;
    if (a >= 1e12 || a < 1e-15) return sig(v, 6);
    for (k = 0; k < SI.length; k++) if (a >= SI[k][0] * (1 - 1e-12)) break;
    var x = +(v / SI[k][0]).toPrecision(6), p = SI[k][1] === 'µ' ? 'u' : SI[k][1];
    if (SI[k][0] === 1e6) p = 'M';
    return x + p;
  }

  /* =========================================================  state  */
  var cur = null;                  // current calculator
  var values = {};                 // id -> {k: text}
  var simState = 'loading', simReady = false, simBusy = false, simSeq = 0, simTimer = 0, lastNet = '';
  var cat = 'All', query = '';
  var frame = $('#simFrame');

  /* =========================================================  list / search / chips  */
  var cats = ['All'];
  CALCS.forEach(function (c) { if (cats.indexOf(c.cat) < 0) cats.push(c.cat); });
  $('#countBadge').textContent = CALCS.length + ' calculators';
  $('#search').placeholder = 'Search ' + CALCS.length + ' calculators…';

  function buildPicker() {
    var h = '';
    cats.slice(1).forEach(function (ct) {
      h += '<optgroup label="' + esc(ct) + '">';
      CALCS.forEach(function (c, i) { if (c.cat === ct) h += '<option value="' + c.id + '">' + (i + 1) + '. ' + esc(c.title) + '</option>'; });
      h += '</optgroup>';
    });
    $('#exPick').innerHTML = h;
  }
  function buildChips() {
    $('#chips').innerHTML = cats.map(function (c) { return '<button type="button" class="chip' + (c === cat ? ' on' : '') + '" data-c="' + esc(c) + '">' + esc(c) + '</button>'; }).join('');
  }
  function buildList() {
    var q = query.trim().toLowerCase(), words = q ? q.split(/\s+/) : [], h = '', last = '', n = 0;
    CALCS.forEach(function (c, i) {
      if (cat !== 'All' && c.cat !== cat) return;
      var hay = (c.title + ' ' + c.cat + ' ' + (c.tags || '') + ' ' + (c.desc || '')).toLowerCase();
      if (words.some(function (w) { return hay.indexOf(w) < 0; })) return;
      if (c.cat !== last) { h += '<div class="lcat">' + esc(c.cat) + '</div>'; last = c.cat; }
      h += '<button type="button" class="lrow' + (cur && cur.id === c.id ? ' on' : '') + '" data-id="' + c.id + '"><span class="no">' + (i + 1) + '</span><span>' + esc(c.title) + '</span></button>';
      n++;
    });
    $('#lrows').innerHTML = n ? h : '<div class="lnone">No calculator matches “' + esc(query) + '”.</div>';
  }
  $('#search').addEventListener('input', function (e) { query = e.target.value; buildList(); });
  $('#chips').addEventListener('click', function (e) { var b = e.target.closest('.chip'); if (!b) return; cat = b.dataset.c; buildChips(); buildList(); });
  $('#lrows').addEventListener('click', function (e) { var b = e.target.closest('.lrow'); if (!b) return; select(b.dataset.id, true); $('#listPanel').classList.remove('open'); $('#bBrowse').setAttribute('aria-expanded', 'false'); });
  $('#bBrowse').addEventListener('click', function () { var o = $('#listPanel').classList.toggle('open'); this.setAttribute('aria-expanded', o ? 'true' : 'false'); });
  $('#exPick').addEventListener('change', function (e) { select(e.target.value, true); });
  function step(d) { var i = CALCS.indexOf(cur) + d; i = (i + CALCS.length) % CALCS.length; select(CALCS[i].id, true); }
  $('#bPrev').addEventListener('click', function () { step(-1); });
  $('#bNext').addEventListener('click', function () { step(1); });

  /* =========================================================  form  */
  function curValues() { return values[cur.id] || (values[cur.id] = {}); }
  function defaults(c) { var o = {}; c.inputs.forEach(function (f) { o[f.k] = f.type === 'select' ? String(f.def) : toText(f.def); }); return o; }
  function buildForm() {
    var vals = curValues(), h = '';
    cur.inputs.forEach(function (f) {
      var id = 'f_' + f.k, v = vals[f.k] != null ? vals[f.k] : (f.type === 'select' ? String(f.def) : toText(f.def));
      h += '<div class="fld"><label for="' + id + '">' + esc(f.label) + '</label><div class="fin">';
      if (f.type === 'select') {
        h += '<select id="' + id + '" data-k="' + f.k + '">' + f.options.map(function (o) { return '<option value="' + o[1] + '"' + (String(o[1]) === String(v) ? ' selected' : '') + '>' + esc(o[0]) + '</option>'; }).join('') + '</select>';
      } else {
        h += '<input id="' + id + '" data-k="' + f.k + '" type="text" inputmode="text" spellcheck="false" value="' + esc(v) + '">' + (f.unit ? '<span class="u">' + esc(f.unit) + '</span>' : '');
      }
      h += '</div><div class="fmsg" id="m_' + f.k + '"></div></div>';
    });
    $('#form').innerHTML = h;
  }
  function readParams() {
    var p = {}, ok = true, vals = curValues();
    cur.inputs.forEach(function (f) {
      var el = $('#f_' + f.k), msg = $('#m_' + f.k), raw = el.value, v, err = '';
      vals[f.k] = raw;
      if (f.type === 'select') { v = parseFloat(raw); if (isNaN(v)) v = raw; }
      else {
        v = parseVal(raw);
        if (isNaN(v)) err = 'Not a number';
        else if (!f.neg && f.def !== 0 && !f.zero && v <= 0) err = 'Must be greater than 0';
        else if (!f.neg && v < 0) err = 'Must not be negative';
        else if (f.min != null && v < f.min) err = 'Minimum is ' + f.min;
        else if (f.max != null && v > f.max) err = 'Maximum is ' + f.max;
      }
      if (f.type !== 'select') { el.classList.toggle('bad', !!err); el.setAttribute('aria-invalid', err ? 'true' : 'false'); msg.textContent = err; }
      if (err) ok = false;
      p[f.k] = v;
    });
    return ok ? p : null;
  }

  /* =========================================================  formulas  */
  function calcAll(p) {
    var r = {}, rows = [];
    cur.out.forEach(function (o) {
      var v;
      try { v = o.calc(p, r); } catch (e) { v = NaN; }
      r[o.k] = v; rows.push({ o: o, calc: v });
    });
    return { r: r, rows: rows };
  }

  /* =========================================================  netlist  */
  function buildNet(c, p, w) {
    var an = c.an(p), L = ['* ' + c.title + ' — NGSpice Circuit Calculator'];
    L = L.concat(c.net(p));
    if (an.kind === 'ac') L.push('.ac dec ' + an.ppd + ' ' + U.n(an.lo) + ' ' + U.n(an.hi));
    else if (an.kind === 'tran') L.push('.tran ' + U.n(an.step) + ' ' + U.n(an.stop) + (an.uic ? ' uic' : ''));
    else L.push('.op');
    L.push('.control', 'run', (an.kind === 'op' ? 'print ' : 'plot ') + c.show, '.endc');
    if (c.lib && w && typeof w.exNet === 'function') return w.exNet(L);
    L.push('.end');
    return L.join('\n');
  }

  /* =========================================================  simulator window access  */
  function simWin() {
    try {
      var w = frame.contentWindow;
      if (w && w.document && w.document.readyState !== 'loading' && typeof w.loadText === 'function' && typeof w.runSimUI === 'function') return w;
    } catch (e) { }
    return null;
  }
  var EMBED_CSS = 'html,body{overflow:hidden!important;height:100%!important}body{display:flex!important;flex-direction:column!important}' +
    'header.top,footer.site-footer,aside.side,#rzSide,#compPanel,#rzPal{display:none!important}' +
    '.work{display:grid!important;grid-template-columns:minmax(0,1fr)!important;flex:1 1 auto!important;min-height:0!important;height:auto!important;max-height:none!important;padding:6px!important;margin:0!important;gap:0!important;overflow:auto!important}' +
    '.work>.center{width:auto!important;max-width:none!important;min-width:0!important;height:100%!important;min-height:0!important}';
  function setPill(t, cls) { var p = $('#simStatus'); p.textContent = t; p.className = 'pill' + (cls ? ' ' + cls : ''); }
  function themeIntoFrame() {
    try {
      var d = frame.contentDocument, t = document.documentElement.getAttribute('data-theme') || (matchMedia('(prefers-color-scheme:dark)').matches ? 'dark' : 'light');
      d.documentElement.setAttribute('data-theme', t);
    } catch (e) { }
  }
  function prepFrame() {
    try {
      var d = frame.contentDocument;
      if (!d.getElementById('calcEmbedFix')) { var st = d.createElement('style'); st.id = 'calcEmbedFix'; st.textContent = EMBED_CSS; d.head.appendChild(st); }
      themeIntoFrame();
    } catch (e) { }
  }
  function whyUnreachable() {
    if (location.protocol === 'file:') return 'This page was opened as a local file (file://). Browsers block one page from reading another page there. Start a small web server in the project folder (python -m http.server), then open http://localhost:8000/calculator/calculator.html — or deploy the project.';
    try { var w = frame.contentWindow; void w.document; return 'The simulator page loaded but did not finish starting. Wait a moment, press ▶ Simulate, or reload.'; }
    catch (e) { return 'The browser blocked access to the simulator window (different origin). Open this page from the same site as simulator/index.html.'; }
  }
  function waitSim(cb) {
    var t0 = Date.now(), shown = false, iv = setInterval(function () {
      var w = simWin();
      if (w) { clearInterval(iv); prepFrame(); simReady = true; simState = 'ready'; $('#offline').hidden = true; setPill('Simulator ready'); cb(); }
      else if (!shown && (Date.now() - t0 > 12000 || location.protocol === 'file:')) {
        shown = true; simReady = false; simState = 'off'; $('#offline').hidden = false; $('#offlineMsg').textContent = whyUnreachable(); setPill('Simulator unreachable', 'bad'); renderSimResults(null);
      } else if (Date.now() - t0 > 120000) clearInterval(iv);     // keep retrying quietly for 2 minutes; recovers by itself
    }, 200);
  }

  /* =========================================================  measurement object m (built from the simulator's RES)  */
  function makeM(R, an) {
    var C = R.C, byName = {};
    (R.tr || []).forEach(function (t) { byName[t.name.toLowerCase()] = t; });
    function tr(name) {
      var s = String(name).toLowerCase().replace(/\s+/g, '');
      if (s.indexOf('(') < 0) s = 'v(' + s + ')';
      if (s === 'v(0)' || s === 'v(gnd)') return { f: function () { return 0; } };
      var t = byName[s]; if (!t) throw new Error('signal ' + s + ' is not in the simulator result');
      return t;
    }
    var acc = function (arr) { return function (k) { return k < 0 ? 0 : arr[k]; }; };
    var m = {}, opx = R.op && R.op.x;
    m.v = function (n) { return tr('v(' + String(n).replace(/^v\(|\)$/gi, '') + ')').f(acc(opx)); };
    m.i = function (n) { return tr('i(' + String(n).replace(/^i\(|\)$/gi, '') + ')').f(acc(opx)); };

    /* ---- transient ---- */
    var T = R.tran && R.tran.t, XS = R.tran && R.tran.X, cache = {};
    function ts(name) {
      if (!R.tran) throw new Error('no transient result');
      var k = String(name).toLowerCase(); if (cache[k]) return cache[k];
      var t = tr(name), out = new Array(XS.length);
      for (var j = 0; j < XS.length; j++) out[j] = t.f(acc(XS[j]));
      return (cache[k] = out);
    }
    function lerp(y, j, t) { var a = T[j], b = T[j + 1]; return b === a ? y[j] : y[j] + (y[j + 1] - y[j]) * (t - a) / (b - a); }
    m.at = function (name, t) {
      var y = ts(name), n = T.length; if (t <= T[0]) return y[0]; if (t >= T[n - 1]) return y[n - 1];
      var lo = 0, hi = n - 1; while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (T[mid] <= t) lo = mid; else hi = mid; }
      return lerp(y, lo, t);
    };
    function win(name, t0, t1) {                           // samples of the window with interpolated end points
      var y = ts(name), n = T.length, a = t0 == null ? T[0] : Math.max(t0, T[0]), b = t1 == null ? T[n - 1] : Math.min(t1, T[n - 1]), X = [a], Y = [m.at(name, a)];
      for (var j = 0; j < n; j++) if (T[j] > a && T[j] < b) { X.push(T[j]); Y.push(y[j]); }
      X.push(b); Y.push(m.at(name, b)); return { X: X, Y: Y };
    }
    function integ(w, f) { var s = 0; for (var j = 0; j < w.X.length - 1; j++) s += 0.5 * (f(w.Y[j]) + f(w.Y[j + 1])) * (w.X[j + 1] - w.X[j]); return s; }
    m.avg = function (n, a, b) { var w = win(n, a, b); return integ(w, function (v) { return v; }) / (w.X[w.X.length - 1] - w.X[0]); };
    m.avgAbs = function (n, a, b) { var w = win(n, a, b); return integ(w, Math.abs) / (w.X[w.X.length - 1] - w.X[0]); };
    m.rms = function (n, a, b) { var w = win(n, a, b); return Math.sqrt(integ(w, function (v) { return v * v; }) / (w.X[w.X.length - 1] - w.X[0])); };
    m.max = function (n, a, b) { return Math.max.apply(null, win(n, a, b).Y); };
    m.min = function (n, a, b) { return Math.min.apply(null, win(n, a, b).Y); };
    function crossings(name, level, dir) {                 // all crossing times (dir 1 rising, -1 falling, 0 both)
      var y = ts(name), out = [];
      for (var j = 0; j < y.length - 1; j++) {
        var a = y[j] - level, b = y[j + 1] - level;
        if (a === 0 && b === 0) continue;
        if ((a < 0 && b >= 0 && dir >= 0) || (a > 0 && b <= 0 && dir <= 0)) out.push({ t: T[j] + (T[j + 1] - T[j]) * (0 - a) / (b - a), up: b > a });
      }
      return out;
    }
    m.cross = function (n, level, dir) { var c = crossings(n, level, dir || 0); return c.length ? c[0].t : NaN; };
    m.pulse = function (n, level) {
      var c = crossings(n, level, 0), i = 0; while (i < c.length && !c[i].up) i++;
      return (i + 1 < c.length) ? c[i + 1].t - c[i].t : NaN;
    };
    m.freqInfo = function (n, level) {
      var c = crossings(n, level, 0), ups = [], hi = [], per = [];
      for (var i = 0; i < c.length; i++) if (c[i].up) ups.push(i);
      var from = ups.length > 3 ? 1 : 0;                    // skip the start-up cycle when there is enough data
      for (var k = from; k + 1 < ups.length; k++) {
        var a = c[ups[k]], b = c[ups[k + 1]], fall = null;
        for (var q = ups[k] + 1; q < ups[k + 1]; q++) if (!c[q].up) { fall = c[q]; break; }
        if (!fall) continue; per.push(b.t - a.t); hi.push(fall.t - a.t);
      }
      if (!per.length) return { high: NaN, low: NaN, period: NaN };
      var av = function (z) { return z.reduce(function (s, v) { return s + v; }, 0) / z.length; }, P = av(per), H = av(hi);
      return { high: H, low: P - H, period: P };
    };

    /* ---- AC ---- */
    var A = R.ac;
    function cx(name, j) { var t = tr(name); return { re: t.f(acc(A.re[j])), im: t.f(acc(A.im[j])) }; }
    function logIdx(f) {                                    // grid index (fractional) of f
      var F = A.f, n = F.length; if (f <= F[0]) return 0; if (f >= F[n - 1]) return n - 1;
      var lo = 0, hi = n - 1; while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (F[mid] <= f) lo = mid; else hi = mid; }
      return lo + Math.log(f / F[lo]) / Math.log(F[lo + 1] / F[lo]);
    }
    function cAt(name, f) {
      if (!A) throw new Error('no AC result');
      var x = logIdx(f), j = Math.floor(x + 1e-9), t = x - j;
      if (t < 1e-6 || j >= A.f.length - 1) return cx(name, Math.min(j, A.f.length - 1));
      var a = cx(name, j), b = cx(name, j + 1); return { re: a.re + (b.re - a.re) * t, im: a.im + (b.im - a.im) * t };
    }
    m.mag = function (n, f) { var z = cAt(n, f); return Math.hypot(z.re, z.im); };
    m.ph = function (n, f) { var z = cAt(n, f); return Math.atan2(z.im, z.re) * 180 / Math.PI; };
    m.zin = function (f) {
      var v = cAt('v(in)', f), i = cAt('i(V1)', f), a = -i.re, b = -i.im, d = a * a + b * b;
      var re = (v.re * a + v.im * b) / d, im = (v.im * a - v.re * b) / d;
      return { mag: Math.hypot(re, im), ph: Math.atan2(im, re) * 180 / Math.PI };
    };
    m.fmin = function () { return A.f[0]; };
    m.fmax = function () { return A.f[A.f.length - 1]; };
    function magArr(name) { var o = []; for (var j = 0; j < A.f.length; j++) { var z = cx(name, j); o.push(Math.hypot(z.re, z.im)); } return o; }
    function crossF(F, M, level, from, to, up) {             // log-f / log-magnitude interpolation of a level crossing
      var step = to >= from ? 1 : -1;
      for (var j = from; j !== to; j += step) {
        var a = M[j], b = M[j + step];
        if ((up && a < level && b >= level) || (!up && a > level && b <= level)) {
          var la = Math.log(a), lb = Math.log(b), t = (Math.log(level) - la) / (lb - la);
          return Math.exp(Math.log(F[j]) + (Math.log(F[j + step]) - Math.log(F[j])) * t);
        }
      }
      return NaN;
    }
    m.peak = function (n) {
      var M = magArr(n), F = A.f, k = 0; for (var j = 1; j < M.length; j++) if (M[j] > M[k]) k = j;
      var f = F[k], mg = M[k];
      if (k > 0 && k < M.length - 1) {                       // parabola through the three points (log f, ln mag)
        var x0 = Math.log(F[k - 1]), x1 = Math.log(F[k]), x2 = Math.log(F[k + 1]), y0 = Math.log(M[k - 1]), y1 = Math.log(M[k]), y2 = Math.log(M[k + 1]);
        var d = (x0 - x1) * (x0 - x2) * (x1 - x2);
        var a = (x2 * (y1 - y0) + x1 * (y0 - y2) + x0 * (y2 - y1)) / d, b = (x2 * x2 * (y0 - y1) + x1 * x1 * (y2 - y0) + x0 * x0 * (y1 - y2)) / d;
        if (a < 0) { var xp = -b / (2 * a); if (xp > x0 && xp < x2) { f = Math.exp(xp); mg = Math.exp(a * xp * xp + b * xp + (y1 - a * x1 * x1 - b * x1)); } }
      }
      return { f: f, mag: mg, idx: k };
    };
    m.bw = function (n) {
      var M = magArr(n), F = A.f, pk = m.peak(n), lv = pk.mag / Math.SQRT2, f1 = crossF(F, M, lv, pk.idx, 0, true), f2 = crossF(F, M, lv, pk.idx, M.length - 1, false);
      return { f1: f1, f2: f2, bw: f2 - f1 };
    };
    m.cutoff = function (n, kind) {
      var M = magArr(n), F = A.f;
      if (kind === 'hp') { var ref = M[M.length - 1]; return crossF(F, M, ref / Math.SQRT2, M.length - 1, 0, false); }
      return crossF(F, M, M[0] / Math.SQRT2, 0, M.length - 1, false);
    };
    m.unity = function (n) { var M = magArr(n); return crossF(A.f, M, 1, 0, M.length - 1, false); };
    return m;
  }

  /* =========================================================  run the simulator  */
  function simulate(calc, p, seq, done) {
    var w = simWin();
    if (!w) { done({ off: true }); return; }
    var net;
    try { net = buildNet(calc, p, w); } catch (e) { done({ err: 'Could not build the netlist: ' + e.message }); return; }
    lastNet = net; $('#net').textContent = net;
    setPill('Simulating…', 'busy'); simBusy = true;
    setTimeout(function () {                                  // let the pill repaint first
      if (seq !== simSeq) { simBusy = false; return; }
      var res = { net: net }, t0 = performance.now();
      try {
        prepFrame();
        w.loadText(net, calc.title);
        w.runSimUI();
        var R = w.eval('RES');
        if (!R) res.err = 'The simulator returned no result';
        else if (R.errs && R.errs.length) res.err = R.errs[0];
        else { res.R = R; res.m = makeM(R, calc.an(p)); res.warn = R.warn || []; }
      } catch (e) { res.err = 'Simulator error: ' + (e && e.message || e); }
      res.ms = performance.now() - t0; simBusy = false; done(res);
    }, 30);
  }

  /* =========================================================  results table  */
  var lastCalc = null, lastSim = null;
  function judge(o, c, s) {
    if (typeof c !== 'number' || typeof s !== 'number' || !isFinite(c) || !isFinite(s)) return 'na';
    if (o.int) return Math.round(c) === Math.round(s) ? 'ok' : 'bad';
    var tol = o.tol != null ? o.tol : 0.01, at = o.atol != null ? o.atol : 1e-12, d = Math.abs(s - c);
    return d <= Math.max(tol * Math.abs(c), at) ? 'ok' : 'bad';
  }
  function renderTable() {
    var rows = lastCalc.rows, simVals = lastSim && lastSim.vals ? lastSim.vals : null, h = '', nOk = 0, nBad = 0, nCmp = 0;
    rows.forEach(function (row, i) {
      var o = row.o, c = row.calc, s = simVals ? simVals[i] : undefined, st = 'na', dl = '', scell;
      if (!o.sim) scell = '<td class="num mut">—</td>';
      else if (!lastSim) scell = '<td class="num pend">…</td>';
      else if (lastSim.manual) scell = '<td class="num mut">—</td>';
      else if (lastSim.err || lastSim.off) scell = '<td class="num mut">n/a</td>';
      else if (s && s.err) scell = '<td class="num mut" title="' + esc(s.err) + '">n/a</td>';
      else {
        var sv = s.v; scell = '<td class="num">' + esc(fmt(sv, o.unit)) + '</td>';
        st = judge(o, c, sv);
        if (typeof c === 'number' && typeof sv === 'number' && isFinite(c) && isFinite(sv)) {
          var ab = sv - c; dl = Math.abs(c) > 1e-30 ? (Math.abs(ab / c) * 100 < 0.0005 ? '0 %' : (ab / c * 100 >= 0 ? '+' : '−') + sig(Math.abs(ab / c) * 100, 3) + ' %') : fmt(ab, o.unit, 3);
        }
        if (st === 'ok') nOk++; else if (st === 'bad') nBad++;
        if (st !== 'na') nCmp++;
      }
      h += '<tr class="' + (st === 'bad' ? 'bad' : '') + '"><td>' + esc(o.label) + '</td><td class="fx">' + esc(o.expr || '') + '</td><td class="num">' + esc(fmt(c, o.unit)) + '</td>' + scell +
        '<td class="num mut">' + esc(dl) + '</td><td class="st ' + st + '" title="' + (st === 'ok' ? 'Simulator agrees' : st === 'bad' ? 'Simulator differs from the formula' : 'Not simulated') + '">' + (st === 'ok' ? '✓' : st === 'bad' ? '✗' : '·') + '</td></tr>';
    });
    $('#resBody').innerHTML = h;
    var sum = $('#rsum'); sum.className = 'rsum';
    if (!lastSim) sum.textContent = 'Calculated — simulating…';
    else if (lastSim.manual) sum.textContent = 'Calculated. Press “Calculate & simulate” to compare with the simulator.';
    else if (lastSim.off) { sum.className = 'rsum warn'; sum.textContent = 'Formulas calculated. The simulator window is not reachable, so there is nothing to compare.'; }
    else if (lastSim.err) { sum.className = 'rsum bad'; sum.textContent = 'Formulas calculated. Simulator problem: ' + lastSim.err; }
    else if (!nCmp) sum.textContent = 'Calculated and simulated. Nothing to compare for this calculator.';
    else if (!nBad) { sum.className = 'rsum ok'; sum.textContent = '✓ Simulator agrees with the formulas (' + nOk + ' of ' + nCmp + ' compared results) · ' + Math.round(lastSim.ms) + ' ms' + (lastSim.warn && lastSim.warn.length ? ' · note: ' + lastSim.warn[0] : ''); }
    else { sum.className = 'rsum bad'; sum.textContent = '✗ ' + nBad + ' of ' + nCmp + ' results differ from the simulator. Non-linear circuits can differ slightly; check the netlist below.'; }
  }
  function renderSimResults(res) {
    if (!lastCalc) return;
    if (!res) { lastSim = { off: true }; renderTable(); return; }
    if (res.off || res.err) { lastSim = res; renderTable(); if (res.err) setPill('Error', 'bad'); return; }
    var vals = lastCalc.rows.map(function (row) {
      if (!row.o.sim) return { v: undefined };
      try { return { v: row.o.sim(res.m, lastCalc.p, lastCalc.r) }; } catch (e) { return { err: e.message }; }
    });
    lastSim = { vals: vals, ms: res.ms, warn: res.warn, net: res.net };
    renderTable();
    setPill('Simulated ✓ ' + Math.round(res.ms) + ' ms', 'ok');
  }

  /* =========================================================  worked steps / formulas  */
  function renderDetails(p, ca) {
    $('#formulas').innerHTML = (cur.formula || []).map(function (f) { return '<li>' + esc(f) + '</li>'; }).join('');
    var pv = cur.inputs.filter(function (f) { return f.type !== 'select'; }).map(function (f) { return f.label + ' = ' + fmt(p[f.k], f.unit); });
    var h = '<li>Inputs: ' + esc(pv.join(' · ') || '—') + '</li>';
    ca.rows.forEach(function (row) { h += '<li><b>' + esc(row.o.label) + '</b> = ' + esc(row.o.expr || '') + ' = <b>' + esc(fmt(row.calc, row.o.unit)) + '</b></li>'; });
    $('#steps').innerHTML = h;
  }

  /* =========================================================  main actions  */
  function recalc(thenSim) {
    var p = readParams();
    if (!p) { $('#rsum').className = 'rsum bad'; $('#rsum').textContent = 'Fix the highlighted inputs first.'; return; }
    var ca = calcAll(p);
    lastCalc = { rows: ca.rows, p: p, r: ca.r }; lastSim = null;
    renderDetails(p, ca); renderTable();
    try { lastNet = buildNet(cur, p, simWin()); $('#net').textContent = lastNet; } catch (e) { }
    if (thenSim) runSim(p);
    else if ($('#auto').checked) { clearTimeout(simTimer); simTimer = setTimeout(function () { runSim(p); }, 450); }
    else { lastSim = { manual: true }; renderTable(); }
  }
  function runSim(p) {
    p = p || readParams(); if (!p) return;
    var seq = ++simSeq, calc = cur;
    if (simState === 'loading') return;                       // recalc(true) runs again as soon as the simulator is ready
    if (!simReady) { renderSimResults(null); return; }
    simulate(calc, p, seq, function (res) { if (seq !== simSeq || calc !== cur) return; renderSimResults(res); });
  }
  function select(id, run) {
    var c = CALCS.filter(function (x) { return x.id === id; })[0] || CALCS[0];
    cur = c; clearTimeout(simTimer);
    $('#cCat').textContent = c.cat; $('#cIdx').textContent = (CALCS.indexOf(c) + 1) + ' / ' + CALCS.length;
    $('#cTitle').textContent = c.title; $('#cDesc').textContent = c.desc || '';
    document.title = c.title + ' – NGSpice Circuit Calculator';
    $('#exPick').value = c.id;
    buildForm(); buildList();
    try { history.replaceState(null, '', '#' + c.id); } catch (e) { }
    store('calcLast', c.id);
    recalc(!!run);
  }
  $('#form').addEventListener('input', function () { recalc(false); });
  $('#form').addEventListener('change', function () { recalc(false); });
  $('#form').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); recalc(true); } });
  $('#bRun').addEventListener('click', function () { recalc(true); });
  $('#bSim').addEventListener('click', function () { recalc(true); });
  $('#bReset').addEventListener('click', function () { values[cur.id] = defaults(cur); buildForm(); recalc(true); });
  $('#bCopy').addEventListener('click', function () {
    var done = function (ok) { $('#copyMsg').textContent = ok ? 'Copied ✓' : 'Select the text and press Ctrl+C'; setTimeout(function () { $('#copyMsg').textContent = ''; }, 2200); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(lastNet).then(function () { done(true); }, function () { done(false); });
    else done(false);
  });

  /* =========================================================  header: view switch / theme  */
  function setView(v) {
    $('#wrap').dataset.view = v;
    $$('#viewSeg button').forEach(function (b) { b.classList.toggle('on', b.dataset.v === v); });
    store('calcView', v); sizeWatch();
  }
  $('#viewSeg').addEventListener('click', function (e) { var b = e.target.closest('button[data-v]'); if (b) setView(b.dataset.v); });
  function applyTheme(t) {
    if (t) document.documentElement.setAttribute('data-theme', t);
    var dark = (document.documentElement.getAttribute('data-theme') || (matchMedia('(prefers-color-scheme:dark)').matches ? 'dark' : 'light')) === 'dark';
    $('#bTheme').textContent = dark ? '☀️' : '🌙'; themeIntoFrame();
  }
  $('#bTheme').addEventListener('click', function () {
    var c = document.documentElement.getAttribute('data-theme'), dark = c === 'dark' || (!c && matchMedia('(prefers-color-scheme:dark)').matches), n = dark ? 'light' : 'dark';
    store('theme', n); applyTheme(n);
  });
  var savedTheme = store('theme'); if (savedTheme === 'dark' || savedTheme === 'light') document.documentElement.setAttribute('data-theme', savedTheme);

  /* =========================================================  resizable gutter  */
  (function () {
    var g = $('#gutter'), wrap = $('#wrap'), drag = false;
    function setW(px) {
      var r = wrap.getBoundingClientRect(), pct = Math.max(25, Math.min(75, (px - r.left) / r.width * 100));
      wrap.style.setProperty('--lw', pct.toFixed(1) + '%'); store('calcSplit', pct.toFixed(1)); sizeWatch();
    }
    var sv = parseFloat(store('calcSplit')); if (sv >= 25 && sv <= 75) wrap.style.setProperty('--lw', sv + '%');
    g.addEventListener('pointerdown', function (e) { drag = true; g.setPointerCapture(e.pointerId); g.classList.add('drag'); wrap.classList.add('dragging'); e.preventDefault(); });
    g.addEventListener('pointermove', function (e) { if (drag) setW(e.clientX); });
    var end = function () { drag = false; g.classList.remove('drag'); wrap.classList.remove('dragging'); };
    g.addEventListener('pointerup', end); g.addEventListener('pointercancel', end);
    g.addEventListener('dblclick', function () { wrap.style.setProperty('--lw', '50%'); store('calcSplit', '50'); sizeWatch(); });
    g.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      var cs = parseFloat(getComputedStyle(wrap).getPropertyValue('--lw')) || 50, r = wrap.getBoundingClientRect();
      setW(r.left + (cs + (e.key === 'ArrowLeft' ? -3 : 3)) / 100 * r.width); e.preventDefault();
    });
  })();

  /* calculator window width -> collapse the list into a drop-down when narrow */
  function sizeWatch() {
    var w = $('#winCalc'), px = w.getBoundingClientRect().width;
    w.classList.toggle('narrow', px < 760); w.classList.toggle('tiny', px < 560);
    if (px >= 760) { $('#listPanel').classList.remove('open'); $('#bBrowse').setAttribute('aria-expanded', 'false'); }
  }
  if (window.ResizeObserver) new ResizeObserver(sizeWatch).observe($('#winCalc')); else window.addEventListener('resize', sizeWatch);

  /* =========================================================  start  */
  buildPicker(); buildChips();
  var sv = store('calcView'); if (sv === 'sim' || sv === 'calc' || sv === 'both') setView(sv);
  applyTheme();
  var startId = (location.hash || '').replace(/^#/, '') || store('calcLast') || CALCS[0].id;
  select(startId, false);
  sizeWatch();

  if (/^https?:$/.test(location.protocol) || location.protocol === 'file:') {
    setPill('Loading simulator…', 'busy');
    frame.addEventListener('load', function () { if (frame.src === 'about:blank' || frame.getAttribute('src') === 'about:blank') return; waitSim(function () { recalc(true); }); });
    frame.src = '../simulator/index.html?embed=1';
  }
  window.addEventListener('hashchange', function () { var id = location.hash.replace(/^#/, ''); if (id && cur && id !== cur.id && CALCS.some(function (c) { return c.id === id; })) select(id, true); });
  window.addEventListener('storage', function (e) { if (e.key === 'theme') { var t = e.newValue; if (t) applyTheme(t); } });
})();
