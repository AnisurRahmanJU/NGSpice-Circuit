/* resistor-color.js — Resistor COLOR CODE in the Properties panel.  Load AFTER ngspice.js / realistic-com.js, BEFORE live-effects.js.

   Nothing is added to ngspice.js or realistic-com.js: this file hooks the Inspector (inspect) and the realistic drawing (RC.draw) from the outside,
   the same way dmm.js and potentiometer.js do.

   Select a resistor: under "Resistance" a new "Color code" block appears (layout copied from the resistor colour-code app):

        Number of bands   3 / 4 / 5 / 6
        big result        1 kΩ  ±5%      (and the min .. max range of the tolerance)
        colour table      NAME | 1st | 2nd | (3rd) | MUL | TOL | (TCR)       click a colour box = that band changes, the resistance follows

        bands   digits           multiplier           tolerance                  temp. coefficient (6 bands only)
        3       2                x                    (none = ±20 %)
        4       2                x                    ±1 .. ±10 %
        5       3                x                    ±0.05 .. ±10 %
        6       3                x                    ±0.05 .. ±10 %             250 / 100 / 50 / 15 / 25 / 20 / 10 / 5 / 1 ppm per K

        digit colours   black 0, brown 1, red 2, orange 3, yellow 4, green 5, blue 6, violet 7, grey 8, white 9
        multiplier      black x1 ... white x1G,  gold x0.1,  silver x0.01
        tolerance       brown ±1, red ±2, green ±0.5, blue ±0.25, violet ±0.1, grey ±0.05, gold ±5, silver ±10 %

   The other direction works too: type a value in "Resistance" (4.7k, 220, 1meg ...) and the bands, the big result and the realistic resistor on
   the canvas follow.  The resistance itself is the normal netlist value (R1 a b 4.7k); only the band count (p.nb), the tolerance (p.tol) and the
   temperature coefficient (p.tc) are kept on the part (they are drawn / shown, NGSpice does not need them).  Defaults: 4 bands, ±5 % (gold).
   A value that does not fit the colour code (above 99 GΩ, a parameter like {R}, ...) shows grey bands and a hint; nothing is changed until a colour is clicked.

   Public API:  window.RCC = { state(part), bands(part), value(digits, mulExp), format(ohm), set(part, patch) } */
(function () {
  'use strict';
  if (typeof SYMS === 'undefined' || typeof S === 'undefined' || !SYMS.R) return;     /* ngspice.js not loaded */

  const $id = (i) => document.getElementById(i);
  const esc = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

  /* ---------- the colour code: index 0..9 = digit colours, 10 = gold, 11 = silver ---------- */
  const COL = [
    { k: 'Black',  c: '#15171a', t: '#ffffff', tc: 250 },
    { k: 'Brown',  c: '#7a431d', t: '#ffffff', tol: 1,    tc: 100 },
    { k: 'Red',    c: '#d12f2f', t: '#ffffff', tol: 2,    tc: 50 },
    { k: 'Orange', c: '#f08a1c', t: '#201100', tc: 15 },
    { k: 'Yellow', c: '#f2d21f', t: '#201a00', tc: 25 },
    { k: 'Green',  c: '#2e9d46', t: '#ffffff', tol: 0.5,  tc: 20 },
    { k: 'Blue',   c: '#2f64d1', t: '#ffffff', tol: 0.25, tc: 10 },
    { k: 'Violet', c: '#8a45c8', t: '#ffffff', tol: 0.1,  tc: 5 },
    { k: 'Grey',   c: '#8a8f96', t: '#ffffff', tol: 0.05, tc: 1 },
    { k: 'White',  c: '#f4f4f4', t: '#222222' },
    { k: 'Gold',   c: '#d4af37', t: '#2a2000', tol: 5 },
    { k: 'Silver', c: '#c4c8ce', t: '#222222', tol: 10 }
  ];
  const TOLS = [1, 2, 0.5, 0.25, 0.1, 0.05, 5, 10], TCS = [250, 100, 50, 15, 25, 20, 10, 5, 1];
  const mulExp = (i) => (i <= 9 ? i : i === 10 ? -1 : -2);                       /* colour index -> power of ten */
  const mulIdx = (e) => (e >= 0 ? e : e === -1 ? 10 : 11);
  const MULLAB = ['×1', '×10', '×100', '×1k', '×10k', '×100k', '×1M', '×10M', '×100M', '×1G', '×0.1', '×0.01'];
  const GREY = '#8a8f96';

  /* ---------- value <-> bands ---------- */
  const pw = (e) => Math.pow(10, e);
  const clean = (x) => +x.toPrecision(6);
  const value = (dg, me) => clean(dg.reduce((a, d) => a * 10 + d, 0) * pw(me));    /* digits + multiplier exponent -> ohm */

  function format(v) {                                                            /* 4700 -> "4.7 kΩ" */
    if (!(v >= 0) || !isFinite(v)) return '–';
    const U = [[1e9, 'GΩ'], [1e6, 'MΩ'], [1e3, 'kΩ'], [1, 'Ω']];
    for (let i = 0; i < U.length; i++) if (v >= U[i][0] * (1 - 1e-9)) return +(v / U[i][0]).toPrecision(4) + ' ' + U[i][1];
    return +v.toPrecision(3) + ' Ω';
  }
  const tolText = (t) => '±' + t + '%';

  /* the colour-code state of a resistor part */
  function state(p) {
    let nb = Math.round(+(p && p.nb)); if (!(nb >= 3 && nb <= 6)) nb = 4;
    const nd = nb >= 5 ? 3 : 2;
    let tol = +(p && p.tol); if (!TOLS.includes(tol)) tol = 5;
    if (nb === 3) tol = 20;                                                       /* no tolerance band = ±20 % */
    let tc = +(p && p.tc); if (!TCS.includes(tc)) tc = 100;
    const v = typeof num === 'function' ? num(p && p.v) : NaN;
    const o = { nb, nd, tol, tc, v, ok: false, dg: [], me: 0, val: NaN, exact: false };
    if (isFinite(v) && v > 0) {
      const e = Math.floor(Math.log10(v) + 1e-9);
      let me = Math.max(-2, Math.min(9, e - (nd - 1))), d = Math.round(v / pw(me));
      if (d >= pw(nd) && me < 9) { me++; d = Math.round(v / pw(me)); }
      if (d > 0 && d < pw(nd)) {
        let s = String(d); while (s.length < nd) s = '0' + s;
        o.dg = s.split('').map(Number); o.me = me; o.ok = true; o.val = value(o.dg, me);
        o.exact = Math.abs(o.val - v) / v < 1e-6;
      }
    }
    return o;
  }

  /* the bands, left to right: [{ r: role, i: colour index }]  (null when the value is outside the colour code) */
  function bands(p) {
    const s = p && p.nb !== undefined && p.dg ? p : state(p);
    if (!s.ok) return null;
    const out = s.dg.map((d, i) => ({ r: 'd' + (i + 1), i: d }));
    out.push({ r: 'mul', i: mulIdx(s.me) });
    if (s.nb >= 4) out.push({ r: 'tol', i: COL.findIndex((c) => c.tol === s.tol) });
    if (s.nb === 6) out.push({ r: 'tc', i: COL.findIndex((c) => c.tc === s.tc) });
    return out;
  }

  /* ---------- drawing (local coordinates of the realistic resistor: body x -13..13, y -4.6..4.6) ---------- */
  const GEO = {
    3: { x: [-8.5, -4, 0.5], w: 2.4 },
    4: { x: [-8.5, -4, 0.5, 7.5], w: 2.4 },                                       /* = the old fixed look: 3 bands + gold */
    5: { x: [-10, -6.4, -2.8, 0.8, 7.8], w: 2.2 },
    6: { x: [-10.4, -7.4, -4.4, -1.4, 4.6, 7.8], w: 2 }
  };
  function bandRects(p) {
    const s = state(p), g = GEO[s.nb], b = bands(s);
    return g.x.map((x, i) => `<rect x="${x}" y="-4.6" width="${g.w}" height="9.2" fill="${b && b[i] ? COL[b[i].i].c : GREY}"/>`).join('');
  }
  /* realistic view: swap the three fixed bands + gold of realistic-com.js for the bands of the colour code */
  (function hookRC() {
    const RC = window.RC; if (!RC || RC.rccHooked || typeof RC.draw !== 'function') return;
    const draw = RC.draw;
    RC.draw = function (p) {
      const svg = draw.apply(this, arguments);
      if (!p || p.t !== 'R' || typeof svg !== 'string') return svg;
      const gloss = '<rect x="-13" y="-4.6" width="26" height="9.2" rx="1" fill="url(#rc-gloss)" opacity=".7"';   /* the LAST rect of the resistor (the body also has an earlier gloss) */
      const at = svg.lastIndexOf(gloss); if (at < 0) return svg;                   /* unknown drawing: leave it alone */
      const old = /<rect x="[-\d.]+" y="-4\.6" width="2\.4" height="9\.2" fill="[^"]*"\/>/g;
      return svg.slice(0, at).replace(old, '') + bandRects(p) + svg.slice(at);
    };
    RC.rccHooked = true;
  })();

  /* big preview of the resistor for the Properties panel */
  function preview(p) {
    return '<svg class="rcc-pv" viewBox="-34 -10 68 20" role="img" aria-label="Resistor with its color code bands">' +
      '<path d="M-33 0H-16M16 0H33" stroke="#9aa0a8" stroke-width="1.5" stroke-linecap="round" fill="none"/>' +
      '<rect x="-13" y="-4.6" width="26" height="9.2" rx="1" fill="#d9bb86" stroke="rgba(0,0,0,.45)" stroke-width=".7"/>' +
      '<rect x="-18.5" y="-6.5" width="7" height="13" rx="3.2" fill="#d9bb86" stroke="rgba(0,0,0,.5)" stroke-width=".8"/>' +
      '<rect x="11.5" y="-6.5" width="7" height="13" rx="3.2" fill="#d9bb86" stroke="rgba(0,0,0,.5)" stroke-width=".8"/>' +
      bandRects(p) + '<rect x="-13" y="-4.6" width="26" height="4.2" rx="1" fill="#fff" opacity=".2"/></svg>';
  }

  /* ---------- the Properties block ---------- */
  function table(s) {
    const cols = [['d1', '1st'], ['d2', '2nd']];
    if (s.nd === 3) cols.push(['d3', '3rd']);
    cols.push(['mul', 'MUL']);
    if (s.nb >= 4) cols.push(['tol', 'TOL']);
    if (s.nb === 6) cols.push(['tc', 'TCR']);
    const cur = {}, b = bands(s);
    if (b) b.forEach((q) => { cur[q.r] = q.i; });
    const has = (r, i) => (r[0] === 'd' ? i <= 9 : r === 'mul' ? true : r === 'tol' ? COL[i].tol !== undefined : COL[i].tc !== undefined);
    const lab = (r, i) => (r[0] === 'd' ? String(i) : r === 'mul' ? MULLAB[i] : r === 'tol' ? tolText(COL[i].tol) : String(COL[i].tc));
    let h = '<table class="rcc-t"><thead><tr><th>NAME</th>' + cols.map((c) => `<th>${c[1]}</th>`).join('') + '</tr></thead><tbody>';
    COL.forEach((c, i) => {
      h += `<tr><th class="rcc-n" style="color:${i === 9 ? 'var(--mut)' : (c.c === '#15171a' ? 'var(--ink)' : c.c)}">${c.k}</th>`;
      cols.forEach((q) => {
        if (!has(q[0], i)) { h += '<td></td>'; return; }
        const on = cur[q[0]] === i;
        h += `<td><button type="button" class="rcc-b${on ? ' on' : ''}" data-rcc="${q[0]}" data-ci="${i}" style="background:${c.c};color:${c.t}" title="${esc(c.k)}: ${esc(lab(q[0], i))}" aria-pressed="${on}">${esc(lab(q[0], i))}</button></td>`;
      });
      h += '</tr>';
    });
    return h + '</tbody></table>';
  }

  function inner(p) {
    const s = state(p), b = bands(s);
    const names = b ? b.map((q) => COL[q.i].k.toLowerCase()).join(' · ') : '';
    const tolPart = s.nb === 3 ? '±20%' : tolText(s.tol);
    const lo = s.ok ? format(s.val * (1 - s.tol / 100)) : '', hi = s.ok ? format(s.val * (1 + s.tol / 100)) : '';
    let h = preview(p);
    h += `<div class="rcc-res"><span class="rcc-big">${s.ok ? esc(format(s.val)) : '—'}</span><span class="rcc-tol">${s.ok ? tolPart : ''}</span></div>`;
    if (s.ok) h += `<div class="rcc-sub">${esc(names)}${s.nb === 6 ? ' · ' + s.tc + ' ppm/K' : ''}<br>${esc(lo)} … ${esc(hi)}</div>`;
    h += `<label class="rcc-nb">Number of bands<select id="rccNb">${[3, 4, 5, 6].map((n) => `<option value="${n}" ${n === s.nb ? 'selected' : ''}>${n} Bands</option>`).join('')}</select></label>`;
    h += '<div class="rcc-click">Click Color Box</div>' + table(s);
    if (!s.ok) h += '<p class="hint rcc-warn">This value is outside the color code (0.01 Ω … 99 GΩ) or is not a plain number. Click a color to set a new value.</p>';
    else if (!s.exact) h += `<p class="hint rcc-warn">${s.nd} digits: the bands show the nearest value, ${esc(format(s.val))}. Use ${s.nd === 2 ? '5 or 6 bands' : 'a different value'} for ${esc(String(p.v))}.</p>`;
    else h += `<p class="hint">Click a color box to set a band; the resistance in the field above follows. Or type the resistance and the bands follow.</p>`;
    return h;
  }
  const block = (p) => `<div class="rcc" id="rcc"><div class="rcc-h">Color code</div>${inner(p)}</div>`;

  /* the styles (theme variables of styles.css, so it follows light / dark) */
  (function css() {
    if ($id('rccCss')) return;
    const st = document.createElement('style'); st.id = 'rccCss';
    st.textContent = `
#pProp .rcc{margin:2px 0 12px;padding:10px 10px 8px;border:1px solid var(--line);border-radius:9px;background:var(--panel)}
#pProp .rcc-h{font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--mut);margin-bottom:4px}
#pProp .rcc-pv{display:block;width:100%;max-height:74px;margin:2px 0 4px}
#pProp .rcc-res{display:flex;align-items:baseline;justify-content:center;gap:12px;margin:2px 0 0}
#pProp .rcc-big{font-size:26px;font-weight:700;color:var(--ink);letter-spacing:-.01em}
#pProp .rcc-tol{font-size:15px;font-weight:600;color:var(--accent)}
#pProp .rcc-sub{text-align:center;font-size:11px;color:var(--mut);margin:1px 0 8px;line-height:1.45}
#pProp .rcc-nb{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;color:var(--mut);margin:4px 0 8px}
#pProp .rcc-nb select{width:auto;min-width:96px;padding:5px 8px;border:1px solid var(--line);border-radius:7px;background:var(--panel);color:var(--ink);font:600 13px ui-monospace,Menlo,Consolas,monospace}
#pProp .rcc-click{text-align:center;font-weight:700;font-size:12px;color:#fff;background:var(--accent);border-radius:7px;padding:5px 0;margin:0 0 7px}
#pProp .rcc-t{width:100%;border-collapse:separate;border-spacing:3px 3px;table-layout:fixed}
#pProp .rcc-t th{font-size:9.5px;font-weight:700;color:var(--mut);text-align:center;padding:0}
#pProp .rcc-t th.rcc-n{text-align:left;font-size:9.5px;letter-spacing:.02em;text-transform:uppercase;width:19%;overflow:hidden;text-overflow:ellipsis}
#pProp .rcc-t td{padding:0;text-align:center}
#pProp .rcc-b{display:block;width:100%;height:22px;padding:0;border:1px solid rgba(0,0,0,.35);border-radius:5px;font:700 10px ui-monospace,Menlo,Consolas,monospace;cursor:pointer;box-shadow:inset 0 1px 0 rgba(255,255,255,.28),0 1px 1px rgba(0,0,0,.25);white-space:nowrap;overflow:hidden}
#pProp .rcc-b:hover{filter:brightness(1.12)}
#pProp .rcc-b.on{outline:2.5px solid var(--accent);outline-offset:1px;box-shadow:0 0 0 1px #fff,0 0 8px var(--accent)}
#pProp .rcc-warn{color:var(--warn)}
html.ng-guest #pProp .rcc-b,html.ng-guest #pProp #rccNb{cursor:not-allowed}`;
    document.head.appendChild(st);
  })();

  /* ---------- write a change to the part ---------- */
  const outputOn = () => (typeof SIMLIVE !== 'undefined' && SIMLIVE) || (typeof ANIM !== 'undefined' && ANIM.on);
  const guest = () => document.documentElement.classList.contains('ng-guest');
  const sel = () => { const ids = [...S.sel]; if (ids.length !== 1 || S.selW) return null; const p = S.M.parts.find((q) => q.id === ids[0]); return p && p.t === 'R' ? p : null; };

  /* patch = { nb, tol, tc }  and / or  { dg, me } (new digits + multiplier exponent -> new resistance) */
  function set(p, patch) {
    if (!p || p.t !== 'R') return;
    const was = outputOn();
    mutate(() => {
      if (patch.nb) p.nb = patch.nb;
      if (patch.tol !== undefined) p.tol = patch.tol;
      if (patch.tc !== undefined) p.tc = patch.tc;
      if (patch.dg) p.v = typeof eng === 'function' ? eng(value(patch.dg, patch.me), true) : String(value(patch.dg, patch.me));
    }, 'rcc' + p.id, false);
    if (was && patch.dg) setTimeout(() => { if (window.CIRC) window.CIRC.rerun = true; try { const b = $id('bRunSim'); if (b) b.click(); } finally { if (window.CIRC) window.CIRC.rerun = false; } }, 40);
  }

  function clickBand(p, role, ci) {
    const s = state(p);
    if (role === 'tol') { if (s.nb >= 4 && COL[ci].tol !== undefined) set(p, { tol: COL[ci].tol }); return; }
    if (role === 'tc') { if (COL[ci].tc !== undefined) set(p, { tc: COL[ci].tc }); return; }
    const dg = s.ok ? s.dg.slice() : (s.nd === 3 ? [1, 0, 0] : [1, 0]), me = s.ok ? s.me : (s.nd === 3 ? 1 : 2);
    if (role === 'mul') set(p, { dg, me: mulExp(ci) });
    else if (ci <= 9) { dg[+role[1] - 1] = ci; set(p, { dg, me }); }
  }

  function refresh(p) { const box = $id('rcc'); if (box && p) box.innerHTML = '<div class="rcc-h">Color code</div>' + inner(p); }

  /* ---------- Inspector ---------- */
  const baseInspect = window.inspect;
  window.inspect = function () {
    baseInspect.apply(this, arguments);
    try {
      const p = sel(); if (!p) return;
      const P = $id('pProp'), fv = $id('fV'), fld = fv && fv.closest ? fv.closest('.field') : null;
      if (P.querySelector('#rcc')) return;
      if (fld) fld.insertAdjacentHTML('afterend', block(p));
      else { const head = P.querySelector('.ph'); if (head) head.insertAdjacentHTML('afterend', block(p)); }
    } catch (e) { /* inspector extras are optional */ }
  };

  const PP = $id('pProp');
  PP.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('.rcc-b'); if (!b || guest()) return;
    const p = sel(); if (!p) return;
    clickBand(p, b.getAttribute('data-rcc'), +b.getAttribute('data-ci'));
  });
  PP.addEventListener('change', (e) => {
    if (e.target.id !== 'rccNb' || guest()) return;
    const p = sel(); if (p) set(p, { nb: +e.target.value });
  });
  PP.addEventListener('input', (e) => {                                          /* the resistance was typed: the bands follow */
    if (e.target.id !== 'fV') return;
    const p = sel(); if (p) setTimeout(() => refresh(p), 0);
  });
  PP.addEventListener('change', (e) => {
    if (e.target.id !== 'fV') return;
    const p = sel(); if (p) setTimeout(() => { refresh(p); try { draw(); } catch (err) { /* ignore */ } }, 0);
  });

  window.RCC = { state, bands: (p) => bands(p), value, format, set };
  try { if (window.RC && window.RC.on) draw(); } catch (e) { /* ignore */ }
})();
