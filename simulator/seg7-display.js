/* seg7-display.js — 7-segment LED display parts: Common Anode and Common Cathode (black body, soft green digit light).
   Load AFTER ngspice.js / realistic-com.js / live-effects.js, BEFORE seg7-example.js (index.html does it).

   Nothing is changed in ngspice.js: this file registers the parts from the outside (SYMS, PAL, CELLS, CMODELS, SWM_TABLE, typeFor, RC, inspect).

   ------------------------------------------------------------------------------------------------------------------------------------
   THE DISPLAYS  (10 pins, same pin-out as the datasheet picture: the two COM pins are joined inside the part)

        top row    :  g   f  COM  a   b                                  XDISP1 a b c d e f g dp com1 com2 SEG7CC
        bottom row :  e   d  COM  c  dp                                  XDISP2 a b c d e f g dp com1 com2 SEG7CA

        SEG7CA  common ANODE    : COM = +  (every segment LED has its anode on COM)   -> a segment lights when its pin is pulled LOW
        SEG7CC  common CATHODE  : COM = -  (every segment LED has its cathode on COM) -> a segment lights when its pin is driven HIGH

        .subckt SEG7CC A B C D E F G DP COM1 COM2        8 green LEDs (model SEG7_LED, 2.2 V at 10 mA) + the 1 mohm link COM1 - COM2
        DA A COM1 SEG7_LED   ...   DDP DP COM1 SEG7_LED  RCOM COM1 COM2 1m

   There is NO resistor inside: every segment needs its own series resistor (a 330 ohm resistor gives about 8 mA from 5 V).
   Each segment glows with the real current of its LED (about 10 mA = full light); the display is dark while the circuit has no power.

   ------------------------------------------------------------------------------------------------------------------------------------
   THE COUNTER  CD4017 (support part for the 555 examples): decade counter, ten outputs Q0 ... Q9, one of them high at a time

        XU1 clk rst vdd vss q0 q1 q2 q3 q4 q5 q6 q7 q8 q9 CD4017

        CLK  rising edge = next output       RST  high = back to Q0 at once       Q9 -> RST makes a 9-step counter, Q6 -> RST a 6-step counter ...
        It is a simplified model: CLK INHIBIT and CARRY OUT are not modelled.
        Inside: every clock edge adds one fixed packet of charge to a storage capacitor (a staircase voltage, 0 ... ~0.6 VDD);
        ten voltage windows (voltage-controlled switches S) decide which output is high.  Everything is proportional to VDD, so it
        works from 3 V to 15 V.  Both the staircase and the windows are real netlist lines (.subckt CD4017), nothing is hidden.

   ------------------------------------------------------------------------------------------------------------------------------------
   ------------------------------------------------------------------------------------------------------------------------------------
   THE DECODERS  DEC7_<characters>  (diode matrix, used by the 7-segment examples)

        XDEC1 i1 i2 ... in a b c d e f g DEC7_123456789        n inputs + 7 segment lines;  input k high -> character k is written on a ... g

        Inside: one 1N4148-type diode from input k to every segment line that character k needs (a diode OR per segment line), a 100 kohm
        pull-down on every input and on every segment line.  The lit segment lines are high (about VIN - 0.6 V), so use the decoder with a
        COMMON CATHODE display and one series resistor per segment.  Only one input should be high at a time.
        SEG7D.decoder('DEC7_ABCDEFGHI') adds the cell on demand (seg7-example.js calls it); the letters B, D, R, T, N, Q are drawn in lower case (b d r t n q).
        The palette part DEC7_ABCDEFGHIJLNOPQRSTUV = Decoder A-U, 20 inputs: A b C d E F G H I J L n O p q r S t u U  (V in the name = small u, U = capital U).

   THE MATRIX DECODER  DEC7M_<characters>  (for two counters: the AND gates are inside, the counters connect with plain wires)

        XDEC1 c0 c1 c2 c3 c4 r0 r1 r2 r3 a b c d e f g DEC7M_VABCUEFGHDJLNOIQRSTP        5 column + 4 row inputs + 7 segment lines
        Characters are listed row by row: character m is written while column input (m mod 5) AND row input (m div 5) are both high.
        Inside: one voltage-controlled switch per character (row line -> character line, controlled by its column line = an AND gate),
        then the same diode matrix as DEC7_.

   Public API:  window.SEG7D = { GLYPH, glyph(ch), decoder(name), levels(part), CELLS: [...] }
        GLYPH     the segment letters that make each character:  GLYPH['5'] = 'acdfg',  GLYPH['A'] = 'abcefg'  (digits 0-9, letters A b C c d E F G H h I J L n o P q r S t U y O)   */
(function () {
  'use strict';
  if (typeof SYMS === 'undefined' || typeof S === 'undefined' || typeof CELLS === 'undefined' || typeof SWM_TABLE === 'undefined') return;   /* ngspice.js not loaded */
  if (SYMS.SEG7CC) return;                                                                                                                    /* already added */

  const $id = (i) => document.getElementById(i);
  const esc = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const SEGS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp'];

  /* ---------------------------------------------------------------- which segments make which character */
  const GLYPH = {
    '0': 'abcdef', '1': 'bc', '2': 'abdeg', '3': 'abcdg', '4': 'bcfg', '5': 'acdfg', '6': 'acdefg', '7': 'abc', '8': 'abcdefg', '9': 'abcdfg',
    A: 'abcefg', b: 'cdefg', C: 'adef', c: 'deg', d: 'bcdeg', E: 'adefg', F: 'aefg', G: 'acdef', H: 'bcefg', h: 'cefg', I: 'ef', J: 'bcde',
    L: 'def', n: 'ceg', o: 'cdeg', O: 'abcdef', P: 'abefg', p: 'abefg', q: 'abcfg', r: 'eg', S: 'acdfg', t: 'defg', u: 'cde', U: 'bcdef', y: 'bcdfg', '-': 'g', '_': 'd', ' ': ''
  };
  const glyph = (ch) => (GLYPH[ch] !== undefined ? GLYPH[ch] : '');

  /* ---------------------------------------------------------------- the netlist cells */
  /* segment LED: green, 2.2 V at 10 mA  (Is from Vf = N * Vt * ln(I / Is), N = 2)  - the same colour table the LED part uses */
  const VF = 2.2, IS = 0.01 * Math.exp(-VF / (2 * 0.02585));
  const ISs = (+IS.toPrecision(3)).toExponential(2).replace('e-', 'e-');
  const LEDMODEL = '.model SEG7_LED D(Is=' + ISs + ' N=2)';
  SWM_TABLE['seg7_led'] = { type: 'd', p: { is: +IS.toPrecision(3), n: 2 } };

  const dispCell = (anode) => ['A B C D E F G DP COM1 COM2'].concat(
    SEGS.map((s) => { const S_ = s.toUpperCase(); return 'D' + S_ + ' ' + (anode ? 'COM1 ' + S_ : S_ + ' COM1') + ' SEG7_LED'; }),
    ['RCOM COM1 COM2 1m']);
  CELLS.SEG7CA = dispCell(true);
  CELLS.SEG7CC = dispCell(false);
  CMODELS.SEG7CA = [LEDMODEL];
  CMODELS.SEG7CC = [LEDMODEL];

  /* decade counter: staircase of charge packets + ten voltage windows.  rho = Cs / (Cs + Cp) = 0.95 ; the level after n clocks is VDD * (1 - rho^n) */
  const RHO = 0.95, NST = 10, RT = 1e6;
  const lvl = (n) => 1 - Math.pow(RHO, n);
  const thr = (k) => (lvl(k) + lvl(k + 1)) / 2;                       /* threshold between state k and k + 1, as a fraction of VDD */
  const num5 = (v) => String(+v.toPrecision(5));
  function counterCell() {
    const q = []; for (let k = 0; k < NST; k++) q.push('Q' + k);
    const L = ['CLK RST VDD VSS ' + q.join(' ')];
    L.push('RH1 VDD HALF 100k', 'RH2 HALF VSS 100k');                                             /* HALF = VDD / 2 : the logic threshold of CLK and RST */
    L.push('SB PU VDD HALF CLK CD4017_SW', 'SA PU VS CLK HALF CD4017_SW');                       /* CLK low: charge pump cap Cp from VDD;  CLK high: share it with the storage cap */
    L.push('CP PU VSS 100n IC=0', 'CS VS VSS 1.9u IC=0');
    L.push('SR VS VSS RST HALF CD4017_SW', 'SWR VS VSS VS T9 CD4017_SW');                         /* RST high or the 10th clock: empty the storage cap */
    for (let k = 0; k < NST; k++) L.push('RL' + k + ' ' + (k ? 'T' + (k - 1) : 'VSS') + ' T' + k + ' ' + num5((thr(k) - (k ? thr(k - 1) : 0)) * RT));
    L.push('RLT T9 VDD ' + num5((1 - thr(NST - 1)) * RT));                                        /* threshold ladder T0 ... T9 */
    for (let k = 0; k < NST; k++) {
      if (k) L.push('SL' + k + ' VDD M' + k + ' VS T' + (k - 1) + ' CD4017_SW');                  /* staircase above the lower threshold ... */
      L.push('SH' + k + ' ' + (k ? 'M' + k : 'VDD') + ' Q' + k + ' T' + k + ' VS CD4017_SW');     /* ... and below the upper one: output k is high */
      L.push('RQ' + k + ' Q' + k + ' VSS 10k');
    }
    return L;
  }
  CELLS.CD4017 = counterCell();
  CMODELS.CD4017 = ['.model CD4017_SW SW(Vt=0 Vh=0.02 Ron=10 Roff=1G)'];
  SWM_TABLE['cd4017_sw'] = { type: 'sw', p: { vt: 0, vh: 0.02, ron: 10, roff: 1e9 } };

  /* ---------------------------------------------------------------- text helpers */
  const mono = 'font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace"';
  const txt = (x, y, s, sz, c, a, b, extra) => `<text x="${x}" y="${y}" text-anchor="${a || 'middle'}" font-size="${sz}" ${b ? 'font-weight="700"' : ''} fill="${c}" stroke="none" ${mono}${extra ? ' ' + extra : ''}>${esc(s)}</text>`;

  /* ---------------------------------------------------------------- digit geometry (local coordinates, 1 grid = 10 px) */
  const DG = { x0: -32, y0: -42, w: 50, h: 84, t: 9 };
  const f2 = (n) => +n.toFixed(2);
  const pts = (a) => a.map((p) => f2(p[0]) + ',' + f2(p[1])).join(' ');
  const POLY = (function () {
    const { x0, y0, w, h, t } = DG, g = t * 0.12, ym = h / 2, xa = t / 2 + g + t / 2 * 0.0, x1 = t / 2 + g, x2 = w - t / 2 - g;
    const hs = (xa_, xb, y) => [[xa_, y], [xa_ + t / 2, y - t / 2], [xb - t / 2, y - t / 2], [xb, y], [xb - t / 2, y + t / 2], [xa_ + t / 2, y + t / 2]];
    const vs = (ya, yb, x) => [[x, ya], [x + t / 2, ya + t / 2], [x + t / 2, yb - t / 2], [x, yb], [x - t / 2, yb - t / 2], [x - t / 2, ya + t / 2]];
    const sh = (poly) => poly.map((p) => [p[0] + x0, p[1] + y0]);
    void xa;
    return {
      a: pts(sh(hs(x1, x2, t / 2))), g: pts(sh(hs(x1, x2, ym))), d: pts(sh(hs(x1, x2, h - t / 2))),
      f: pts(sh(vs(t / 2 + g, ym - g, t / 2))), b: pts(sh(vs(t / 2 + g, ym - g, w - t / 2))),
      e: pts(sh(vs(ym + g, h - t / 2 - g, t / 2))), c: pts(sh(vs(ym + g, h - t / 2 - g, w - t / 2)))
    };
  })();
  const DP = { cx: DG.x0 + DG.w + 9, cy: DG.y0 + DG.h - 4, r: 4.3 };

  /* ---------------------------------------------------------------- colours: black body, soft green light (easy on the eyes) */
  const ON = [93, 240, 140], OFF = [22, 38, 28];                     /* realistic: lit / unlit segment */
  const SON = [34, 214, 91], SOFF = [150, 162, 172];                 /* schematic: lit / ghost segment (the ghost is drawn at low opacity) */
  const rgb = (a, b, t) => 'rgb(' + [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t)).join(',') + ')';
  const GLOW = '#3df07f';

  /* smoothed brightness of every segment of every display, filled by the frame loop below (survives a redraw of the canvas) */
  const LIT = new Map();
  const litOf = (p, s) => { const o = p && p.id ? LIT.get(p.id) : null; return o && o[s] ? o[s] : 0; };

  /* the lit pattern of a segment polygon, per view */
  const segFill = (mode, b) => mode === 's' ? { f: rgb(SOFF, SON, b), o: (0.3 + 0.7 * b).toFixed(2) } : { f: rgb(OFF, ON, b), o: '1' };

  /* the 8 segment shapes (+ glow copies in the realistic view).  data-s7s = segment name, read by the frame loop */
  function digitSVG(p, mode) {
    let g = '';
    if (mode === 'r') {                                              /* soft glow under the digit */
      g += `<g filter="url(#s7-blur)" pointer-events="none">`;
      SEGS.forEach((s) => {
        const b = litOf(p, s);
        g += s === 'dp' ? `<circle data-s7g="dp" cx="${DP.cx}" cy="${DP.cy}" r="${DP.r + 1}" fill="${GLOW}" opacity="${(b * 0.9).toFixed(2)}"/>`
          : `<polygon data-s7g="${s}" points="${POLY[s]}" fill="${GLOW}" opacity="${(b * 0.9).toFixed(2)}"/>`;
      });
      g += '</g>';
    }
    SEGS.forEach((s) => {
      const c = segFill(mode, litOf(p, s));
      g += s === 'dp' ? `<circle data-s7s="dp" cx="${DP.cx}" cy="${DP.cy}" r="${DP.r}" fill="${c.f}" opacity="${c.o}"/>`
        : `<polygon data-s7s="${s}" points="${POLY[s]}" fill="${c.f}" opacity="${c.o}"/>`;
    });
    return `<g data-s7="${p && p.id ? p.id : ''}" data-s7m="${mode}">${g}</g>`;
  }

  /* ---------------------------------------------------------------- 7-segment drawings */
  const PX = { g: -40, f: -20, com1: 0, a: 20, b: 40 };              /* pin x on the top row (px) */
  const TOP = [['g', -40], ['f', -20], ['com1', 0], ['a', 20], ['b', 40]], BOT = [['e', -40], ['d', -20], ['com2', 0], ['c', 20], ['dp', 40]];
  void PX;
  const kind = (p) => (p && p.t === 'SEG7CA' ? 'CA' : 'CC');
  const kindName = (p) => (kind(p) === 'CA' ? 'COMMON ANODE' : 'COMMON CATHODE');

  /* schematic symbol: box with the digit inside, pin names, "COMMON ANODE / CATHODE" */
  function symDisplay(p) {
    let g = `<path d="${TOP.map((q) => 'M' + q[1] + ' -80V-64').join('')}${BOT.map((q) => 'M' + q[1] + ' 64V80').join('')}" ${STY}/>`;
    g += `<rect x="-52" y="-64" width="104" height="128" rx="3" ${FIL}stroke="var(--sym)" stroke-width="2"/>`;
    g += digitSVG(p, 's');
    TOP.forEach((q) => { g += txt(q[1], -56, q[0] === 'com1' ? 'COM' : q[0], 8, q[0] === 'com1' ? '#e8890c' : 'var(--mut)', 'middle', 1); });
    BOT.forEach((q) => { g += txt(q[1], 61, q[0] === 'com2' ? 'COM' : q[0], 8, q[0] === 'com2' ? '#e8890c' : 'var(--mut)', 'middle', 1); });
    g += txt(0, -47, kindName(p), 7, 'var(--mut)', 'middle', 1);
    return g;
  }

  /* realistic part: black plastic body, recessed dark window, silver legs, soft green digit with glow */
  function realDisplay(p) {
    let g = '';
    g += `<rect x="-47" y="-58" width="104" height="132" rx="8" fill="#000" opacity=".18"/>`;
    [TOP, BOT].forEach((row, r) => row.forEach((q) => {                                             /* legs */
      const y0 = r ? 62 : -62, y1 = r ? 80 : -80;
      g += `<path d="M${q[1]} ${y0}V${y1}" stroke="#5d646d" stroke-width="3.8" stroke-linecap="round" fill="none"/><path d="M${q[1]} ${y0}V${y1}" stroke="#e3e8ee" stroke-width="1.5" stroke-linecap="round" fill="none"/>`;
    }));
    g += `<rect x="-50" y="-64" width="100" height="128" rx="7" fill="url(#s7-body)" stroke="#000" stroke-width="1.2"/>`;
    g += `<path d="M-43-62H43" stroke="#fff" stroke-width="1.1" opacity=".13" stroke-linecap="round"/>`;
    g += `<rect x="-43" y="-53" width="86" height="106" rx="4" fill="#07090a" stroke="#1b1f22" stroke-width="1.2"/>`;
    g += digitSVG(p, 'r');
    g += `<rect x="-43" y="-53" width="86" height="106" rx="4" fill="url(#s7-glass)" pointer-events="none"/>`;
    TOP.forEach((q) => { g += txt(q[1], -56.2, q[0] === 'com1' ? 'COM' : q[0], 6.4, '#9aa6a0', 'middle', 1); });
    BOT.forEach((q) => { g += txt(q[1], 61.6, q[0] === 'com2' ? 'COM' : q[0], 6.4, '#9aa6a0', 'middle', 1); });
    g += txt(0, 0, kindName(p) + '   7-SEG', 4.6, '#7d8a83', 'middle', 1, 'transform="translate(47 0) rotate(90)"');
    g += `<circle cx="-44" cy="-58" r="1.6" fill="#2c3136" stroke="#000" stroke-width=".4"/>`;
    return g;
  }

  /* ---------------------------------------------------------------- CD4017 drawings */
  const QY = (k) => -90 + 20 * k;                                    /* y of output Qk (px) */
  function symCounter() {
    let g = `<path d="M-50-10H-40M-50 10H-40M40 ${QY(0)}H50${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((k) => 'M40 ' + QY(k) + 'H50').join('')}M0-110V-100M0 110V100" ${STY}/>`;
    g += `<rect x="-40" y="-100" width="80" height="200" rx="4" ${FIL}stroke="var(--sym)" stroke-width="2"/>`;
    g += txt(-36, -7, 'CLK', 8.5, 'var(--mut)', 'start') + txt(-36, 13, 'RST', 8.5, 'var(--mut)', 'start');
    for (let k = 0; k < 10; k++) g += txt(36, QY(k) + 3, 'Q' + k, 8.5, 'var(--mut)', 'end');
    g += txt(0, -88, 'VDD', 8.5, 'var(--mut)') + txt(0, 96, 'VSS', 8.5, 'var(--mut)');
    g += txt(-2, -6, 'CD4017', 11, 'var(--sym)', 'middle', 1, 'transform="rotate(-90 -2 -6)"') + txt(-14, 2, 'DECADE COUNTER', 6.5, 'var(--mut)', 'middle', 1, 'transform="rotate(-90 -14 2)"');
    g += `<path d="M-40-12L-32-10L-40-8" fill="none" stroke="var(--sym)" stroke-width="1.6" stroke-linejoin="round"/>`;
    return g;
  }
  function realCounter() {
    let g = `<rect x="-35" y="-96" width="76" height="206" rx="6" fill="#000" opacity=".18"/>`;
    const leg = (x0, x1, y) => `<path d="M${x0} ${y}H${x1}" stroke="#5d646d" stroke-width="3.6" stroke-linecap="round" fill="none"/><path d="M${x0} ${y}H${x1}" stroke="#e3e8ee" stroke-width="1.4" stroke-linecap="round" fill="none"/>`;
    g += leg(-50, -33, -10) + leg(-50, -33, 10);
    for (let k = 0; k < 10; k++) g += leg(33, 50, QY(k));
    g += `<path d="M0-110V-98M0 110V98" stroke="#5d646d" stroke-width="3.6" stroke-linecap="round" fill="none"/><path d="M0-110V-98M0 110V98" stroke="#e3e8ee" stroke-width="1.4" stroke-linecap="round" fill="none"/>`;
    g += `<rect x="-36" y="-100" width="72" height="200" rx="5" fill="url(#s7-body)" stroke="#000" stroke-width="1.2"/>`;
    g += `<path d="M-30-97H30" stroke="#fff" stroke-width="1.1" opacity=".13" stroke-linecap="round"/>`;
    g += `<path d="M-8-100A8 8 0 0 0 8-100" fill="#050607" stroke="#2c3136" stroke-width="1"/>`;          /* pin-1 end notch */
    g += `<circle cx="-27" cy="-88" r="2.4" fill="#1c2024" stroke="#2c3136" stroke-width=".7"/>`;
    g += txt(0, 0, 'CD4017BE', 9, '#c9d1cc', 'middle', 1, 'transform="rotate(-90)"');
    g += txt(14, 0, 'DECADE COUNTER / DIVIDER', 5.2, '#7d8a83', 'middle', 1, 'transform="rotate(-90 14 0)"');
    for (let k = 0; k < 10; k++) g += txt(29, QY(k) + 2.2, 'Q' + k, 6, '#9aa6a0', 'end', 1);
    g += txt(-29, -7.8, 'CLK', 6, '#9aa6a0', 'start', 1) + txt(-29, 12.2, 'RST', 6, '#9aa6a0', 'start', 1);
    g += txt(0, -90, 'VDD', 6, '#9aa6a0', 'middle', 1) + txt(0, 96, 'VSS', 6, '#9aa6a0', 'middle', 1);
    return g;
  }

  /* gradients / filter: put into the on-screen defs AND into RC.defs() so the SVG / PNG export has them too */
  const DEFS = '<linearGradient id="s7-body" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#34383d"/><stop offset=".12" stop-color="#1a1c1f"/><stop offset=".6" stop-color="#0e0f11"/><stop offset="1" stop-color="#050506"/></linearGradient>' +
    '<linearGradient id="s7-glass" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".09"/><stop offset=".45" stop-color="#fff" stop-opacity=".02"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>' +
    '<filter id="s7-blur" x="-25%" y="-25%" width="150%" height="150%"><feGaussianBlur stdDeviation="2.8"/></filter>';
  (function addDefs() {
    const RC = window.RC; if (!RC || typeof RC.defs !== 'function' || RC.defs.s7Hooked) return;
    const base = RC.defs;
    RC.defs = function () { return base.apply(this, arguments).replace(/<\/defs>\s*$/, DEFS + '</defs>'); };
    RC.defs.s7Hooked = true;
    const el = $id('rcDefs'); if (el) el.innerHTML = RC.defs();
  })();

  /* the realistic drawing goes through RC: RC.has() / RC.draw() read their own table, so wrap both */
  const MINE = { SEG7CA: realDisplay, SEG7CC: realDisplay, CD4017: realCounter };
  (function hookRC() {
    const RC = window.RC; if (!RC || RC.s7Hooked) return;
    const has = RC.has, draw = RC.draw;
    RC.has = function (k) { return MINE[k] ? true : has.apply(this, arguments); };
    RC.draw = function (p) { return p && MINE[p.t] ? MINE[p.t](p) : draw.apply(this, arguments); };
    RC.s7Hooked = true;
  })();

  /* ---------------------------------------------------------------- part registration */
  const DISP_ORDER = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp', 'com1', 'com2'];
  const DISP_PINS = [['g', -4, -8], ['f', -2, -8], ['com1', 0, -8], ['a', 2, -8], ['b', 4, -8], ['e', -4, 8], ['d', -2, 8], ['com2', 0, 8], ['c', 2, 8], ['dp', 4, 8]];
  SYMS.SEG7CA = {
    pre: 'XDISP', fmt: 'X', order: DISP_ORDER, sub: 1, pins: DISP_PINS, bb: [-5, -8, 5, 8], lw: 62, ib: [-60, -92, 60, 92],
    def: 'SEG7CA', name: 'Common Anode 7-Segment Display', cat: 'Displays', draw: symDisplay, lbl: () => 'Common anode (COM = +)'
  };
  SYMS.SEG7CC = {
    pre: 'XDISP', fmt: 'X', order: DISP_ORDER, sub: 1, pins: DISP_PINS, bb: [-5, -8, 5, 8], lw: 62, ib: [-60, -92, 60, 92],
    def: 'SEG7CC', name: 'Common Cathode 7-Segment Display', cat: 'Displays', draw: symDisplay, lbl: () => 'Common cathode (COM = -)'
  };
  const CNT_ORDER = ['clk', 'rst', 'vdd', 'vss', 'q0', 'q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q7', 'q8', 'q9'];
  const CNT_PINS = [['clk', -5, -1], ['rst', -5, 1], ['vdd', 0, -11], ['vss', 0, 11]].concat(CNT_ORDER.slice(4).map((n, k) => [n, 5, -9 + 2 * k]));
  SYMS.CD4017 = {
    pre: 'XU', fmt: 'X', order: CNT_ORDER, sub: 1, pins: CNT_PINS, bb: [-5, -11, 5, 11], lw: 64, ib: [-58, -120, 58, 120],
    def: 'CD4017', name: 'CD4017 Decade Counter', cat: 'ICs', draw: symCounter, lbl: () => 'decade counter'
  };

  /* the netlist text of these subcircuits turns back into the parts */
  if (typeof window.typeFor === 'function' && !window.typeFor.s7Hooked) {
    const base = window.typeFor;
    const t = function (e, mods) {
      try {
        if (e && e.k === 'X' && e.pins) {
          const nm = String(e.tail || '').trim().split(/\s+/)[0].toUpperCase();
          if ((nm === 'SEG7CA' || nm === 'SEG7CC') && e.pins.length === 10) return nm;
          if (nm === 'CD4017' && e.pins.length === 14) return 'CD4017';
          const dk = decKey(nm, e.pins.length); if (dk) return dk;
          const mk = matKey(nm, e.pins.length); if (mk) return mk;
        }
      } catch (err) { /* fall through */ }
      return base(e, mods);
    };
    t.s7Hooked = true;
    for (const k in base) { if (/Hooked$/.test(k) && base[k]) t[k] = base[k]; }                   /* keep the markers of the hooks below us */
    window.typeFor = t;
  }

  /* palette: the counter after the 555 (ICs), the two displays in their own "Displays" group right behind the ICs */
  function addPalette() {
    try {
      if (typeof PAL === 'undefined' || PAL.some((q) => q.k === 'SEG7CC')) return;
      const at = PAL.findIndex((q) => q.k === 'NE555');
      const ins = [{ k: 'CD4017', g: 'ICs' }, { k: 'SEG7CA', g: 'Displays' }, { k: 'SEG7CC', g: 'Displays' }];
      PAL.splice(at < 0 ? PAL.length : at + 1, 0, ...ins);
      const q = $id('psearch'); if (typeof buildPalette === 'function') buildPalette(q ? q.value : '');
    } catch (e) { /* palette is optional */ }
  }
  addPalette();
  window.addEventListener('load', addPalette);

  /* ---------------------------------------------------------------- live light: every segment follows the current of its own LED */
  let RSd = null, devMap = null;
  const devsOf = (R) => { if (RSd !== R) { RSd = R; devMap = new Map(); R.C.devs.forEach((d) => devMap.set(String(d.nm).toLowerCase(), d)); } return devMap; };
  function frameVec(R) {                                              /* the solver frame that is on screen (same choice live-effects.js made this frame) */
    const sel = window.FXSEL || { k: 'op', i: -1 };
    if (sel.k === 'tran' && R.tran && R.tran.X && R.tran.X[sel.i]) return R.tran.X[sel.i];
    if (sel.k === 'dc' && R.dc && R.dc.X && R.dc.X[sel.i]) return R.dc.X[sel.i];
    return R.op.x;
  }
  /* current (A) through every segment LED of part p in solver vector x (0 when the circuit is dead) */
  function currents(p, R, x) {
    const out = {}; SEGS.forEach((s) => { out[s] = 0; });
    if (!R || !x) return out;
    const M = devsOf(R), V = (i) => (i < 0 ? 0 : x[i]);
    SEGS.forEach((s) => {
      const d = M.get((p.n + '.d' + s).toLowerCase()); if (!d || d.t !== 'D') return;
      const vt = 0.02585 * d.nf, v = V(d.a) - V(d.b);
      out[s] = Math.max(0, d.is * (Math.exp(Math.min(v / vt, 80)) - 1));
    });
    return out;
  }
  const bright = (i) => (i > 2e-5 ? 1 - Math.exp(-i / 0.004) : 0);   /* about 10 mA = full light (same curve as the LED part) */
  const isDisp = (p) => p && (p.t === 'SEG7CA' || p.t === 'SEG7CC');
  const cache = new WeakMap();                                        /* group element -> its segment elements */
  const fmI = (i) => (i < 5e-5 ? '0' : (i * 1000).toFixed(i < 0.01 ? 2 : 1)) + (i < 5e-5 ? '' : ' mA');
  let lastT = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - lastT) / 1000 || 0); lastT = now;
    try {
      const parts = S.M.parts.filter(isDisp); if (!parts.length) return;
      const R = window.CR ? window.CR() : null, on = !!(R && R.op && R.C && !(R.errs && R.errs.length)), x = on ? frameVec(R) : null;
      const I = new Map();
      parts.forEach((p) => {
        let st = LIT.get(p.id); if (!st) { st = {}; SEGS.forEach((s) => { st[s] = 0; }); LIT.set(p.id, st); }
        const cur = on ? currents(p, R, x) : null; I.set(p.id, cur);
        SEGS.forEach((s) => {
          const g = cur ? bright(cur[s]) : 0, c = st[s];
          st[s] = c + (g - c) * (1 - Math.exp(-dt / (g > c ? 0.03 : 0.05)));
          if (st[s] < 0.004) st[s] = 0; else if (st[s] > 0.996) st[s] = 1;
        });
      });
      document.querySelectorAll('#scene [data-s7]').forEach((gr) => {
        const st = LIT.get(gr.getAttribute('data-s7')); if (!st) return;
        let c = cache.get(gr);
        if (!c) {
          c = { m: gr.getAttribute('data-s7m'), seg: {}, glow: {}, last: {} };
          gr.querySelectorAll('[data-s7s]').forEach((el) => { c.seg[el.getAttribute('data-s7s')] = el; });
          const par = gr.parentNode; if (par) par.querySelectorAll('[data-s7g]').forEach((el) => { c.glow[el.getAttribute('data-s7g')] = el; });
          cache.set(gr, c);
        }
        SEGS.forEach((s) => {
          const b = st[s], q = Math.round(b * 200); if (c.last[s] === q) return; c.last[s] = q;
          const e = c.seg[s]; if (e) { const k = segFill(c.m, b); e.setAttribute('fill', k.f); e.setAttribute('opacity', k.o); }
          const w = c.glow[s]; if (w) w.setAttribute('opacity', (b * 0.9).toFixed(2));
        });
      });
      const rd = $id('s7Cur');                                         /* Properties panel: live current of each segment of the selected display */
      if (rd) { const p = parts.find((q) => S.sel && S.sel.has(q.id)), cur = p ? I.get(p.id) : null; if (p) { const t = SEGS.map((s) => s + ' ' + (cur ? fmI(cur[s]) : '0')).join('   '); if (rd.textContent !== t) rd.textContent = t; } }
    } catch (e) { /* the light must never stop the frame loop */ }
  }
  requestAnimationFrame(frame);

  /* ---------------------------------------------------------------- inspector */
  const baseInspect = window.inspect;
  window.inspect = function () {
    baseInspect.apply(this, arguments);
    try {
      const ids = [...S.sel]; if (ids.length !== 1 || S.selW) return;
      const p = S.M.parts.find((q) => q.id === ids[0]); if (!p || !(isDisp(p) || p.t === 'CD4017')) return;
      const P = $id('pProp'), head = P.querySelector('.ph'); if (!head) return;
      const fv = $id('fV'); if (fv) { fv.readOnly = true; if (fv.parentNode && fv.parentNode.firstChild) fv.parentNode.firstChild.textContent = 'Subcircuit (fixed)'; }
      let h;
      if (isDisp(p)) {
        const ca = p.t === 'SEG7CA';
        h = `<p class="hint" style="margin-top:0"><b>${ca ? 'Common ANODE' : 'Common CATHODE'}</b> 7-segment display, green LEDs (about 2.2 V at 10 mA). Pins a, b, c, d, e, f, g and dp (decimal point) are the 8 segments; the two COM pins are joined inside and ${ca ? 'go to the + supply. A segment lights when its pin is pulled LOW (a series resistor to ground, a switch, a transistor ...)' : 'go to ground. A segment lights when its pin is driven HIGH (a series resistor from +V, a switch, a logic output ...)'}.</p>
          <p class="hint"><b>Every segment needs its own series resistor</b> (about 330 Ω from 5 V gives 8 mA); there is no resistor inside the display. Segment current now:</p>
          <code class="code" id="s7Cur" style="white-space:normal">a 0   b 0   c 0   d 0   e 0   f 0   g 0   dp 0</code>
          <p class="hint">Netlist form: ${esc(p.n)} a b c d e f g dp com1 com2 ${esc(p.v)}</p>`;
      } else {
        h = `<p class="hint" style="margin-top:0"><b>CD4017 decade counter</b>: every rising edge on CLK moves the single high output one step on (Q0 → Q1 → … → Q9 → Q0). RST high returns to Q0 at once. Connect output Qn to RST to count only n steps (Q9 → RST = 9 steps). VDD / VSS = supply (3 V to 15 V). Simplified model: CLK INHIBIT and CARRY OUT are not modelled.</p>
          <p class="hint">Netlist form: ${esc(p.n)} clk rst vdd vss q0 q1 q2 q3 q4 q5 q6 q7 q8 q9 ${esc(p.v)}</p>`;
      }
      head.insertAdjacentHTML('afterend', h);
    } catch (e) { /* inspector extras are optional */ }
  };

  /* ---------------------------------------------------------------- diode-matrix decoders  DEC7_<characters> */
  const DEC_DIODE = '.model DEC7_D D(Is=2.52n N=1.75)';
  SWM_TABLE['dec7_d'] = { type: 'd', p: { is: 2.52e-9, n: 1.75 } };
  const DEC_CASE = { B: 'b', D: 'd', R: 'r', T: 't', N: 'n', Q: 'q', P: 'p', V: 'u' };         /* letters that a 7-segment display only draws in lower case */
  const decGlyph = (ch) => glyph(DEC_CASE[ch] || ch);
  const decLabel = (ch) => (DEC_CASE[ch] || ch);                              /* the character as the display draws it (b d n p q r t u) */
  function decoder(name) {
    const nm = String(name || '').toUpperCase(), m = /^DEC7_(.+)$/.exec(nm);
    if (!m) return null;
    if (CELLS[nm]) return nm;                                                    /* already registered */
    const chars = m[1].split(''), ins = chars.map((c, k) => 'I' + (k + 1)), SL = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
    const L = [ins.concat(SL).join(' ')];
    ins.forEach((i) => L.push('R' + i + ' ' + i + ' 0 100k'));                   /* an open input is low */
    SL.forEach((s) => L.push('RP' + s + ' ' + s + ' 0 100k'));                   /* an unlit segment line is low */
    chars.forEach((c, k) => decGlyph(c).split('').forEach((s) => { L.push('D' + (k + 1) + s.toUpperCase() + ' I' + (k + 1) + ' ' + s.toUpperCase() + ' DEC7_D'); }));
    CELLS[nm] = L;
    CMODELS[nm] = [DEC_DIODE];
    return nm;
  }
  ['DEC7_123456789', 'DEC7_ABCDEFGHI', 'DEC7_G12345', 'DEC7_9876543210', 'DEC7_FHBRSDE'].forEach((n) => decoder(n));   /* the ones the examples use */

  /* ---------------------------------------------------------------- decoder PARTS  (palette + schematic + realistic drawing) */
  const DEC_LIST = [
    ['DEC7_123456789', 'Decoder 1-9 to 7-segment'], ['DEC7_0123456789', 'Decoder 0-9 to 7-segment'], ['DEC7_ABCDEFGHIJLNOPQRSTUV', 'Decoder A-U to 7-segment (A b C d E F G H I J L n O p q r S t u U)'],
    ['DEC7_G12345', 'Decoder G 1-5 to 7-segment (lift)'], ['DEC7_9876543210', 'Decoder 9-0 to 7-segment (countdown)'], ['DEC7_FHBRSDE', 'Decoder F H b r S d E to 7-segment (washer)']
  ];
  const DEC_SEG = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  const decChars = (nm) => String(nm).slice(5).split('');
  function decGeom(nm) {
    const n = decChars(nm).length, rows = Math.max(n, 7);
    const inY = (k) => -(n - 1) + 2 * k, outY = (k) => -6 + 2 * k;          /* grid units, 1 unit = 10 px */
    return { n, rows, H: rows * 10 + 4, inY, outY };
  }
  function symDecoder(p) {
    const nm = p.t, G = decGeom(nm), ch = decChars(nm);
    let g = `<path d="${ch.map((c, k) => 'M-50 ' + G.inY(k) * 10 + 'H-40').join('')}${DEC_SEG.map((c, k) => 'M40 ' + G.outY(k) * 10 + 'H50').join('')}" ${STY}/>`;
    g += `<rect x="-40" y="${-G.H}" width="80" height="${2 * G.H}" rx="4" ${FIL}stroke="var(--sym)" stroke-width="2"/>`;
    ch.forEach((c, k) => { g += txt(-36, G.inY(k) * 10 + 3, 'IN' + (k + 1) + ' = ' + decLabel(c), 8, 'var(--mut)', 'start'); });
    DEC_SEG.forEach((c, k) => { g += txt(36, G.outY(k) * 10 + 3, c, 8.5, 'var(--mut)', 'end'); });
    g += txt(0, 0, 'DECODER', 10, 'var(--sym)', 'middle', 1, 'transform="rotate(-90)"') + txt(14, 0, nm, 5.5, 'var(--mut)', 'middle', 1, 'transform="rotate(-90 14 0)"');
    return g;
  }
  function realDecoder(p) {
    const nm = p.t, G = decGeom(nm), ch = decChars(nm);
    const leg = (x0, x1, y) => `<path d="M${x0} ${y}H${x1}" stroke="#5d646d" stroke-width="3.6" stroke-linecap="round" fill="none"/><path d="M${x0} ${y}H${x1}" stroke="#e3e8ee" stroke-width="1.4" stroke-linecap="round" fill="none"/>`;
    let g = `<rect x="-35" y="${-G.H + 4}" width="76" height="${2 * G.H}" rx="6" fill="#000" opacity=".18"/>`;
    ch.forEach((c, k) => { g += leg(-50, -33, G.inY(k) * 10); });
    DEC_SEG.forEach((c, k) => { g += leg(33, 50, G.outY(k) * 10); });
    g += `<rect x="-36" y="${-G.H}" width="72" height="${2 * G.H}" rx="5" fill="url(#s7-body)" stroke="#000" stroke-width="1.2"/>`;
    g += `<path d="M-30 ${-G.H + 3}H30" stroke="#fff" stroke-width="1.1" opacity=".13" stroke-linecap="round"/>`;
    g += `<path d="M-8 ${-G.H}A8 8 0 0 0 8 ${-G.H}" fill="#050607" stroke="#2c3136" stroke-width="1"/>`;
    g += txt(0, 0, 'XDEC1', 9, '#c9d1cc', 'middle', 1, 'transform="rotate(-90)"');
    g += txt(13, 0, nm, 5.2, '#7d8a83', 'middle', 1, 'transform="rotate(-90 13 0)"');
    ch.forEach((c, k) => { g += txt(-29, G.inY(k) * 10 + 2.2, decLabel(c), 6.5, '#9aa6a0', 'start', 1); });
    DEC_SEG.forEach((c, k) => { g += txt(29, G.outY(k) * 10 + 2.2, c, 6, '#9aa6a0', 'end', 1); });
    return g;
  }
  function registerDecPart(name, title) {
    const nm = String(name || '').toUpperCase();
    if (!/^DEC7_.+$/.test(nm)) return null;
    if (SYMS[nm]) return nm;
    decoder(nm);                                                              /* netlist cell + diode model */
    const G = decGeom(nm), ch = decChars(nm);
    const order = ch.map((c, k) => 'i' + (k + 1)).concat(DEC_SEG);
    const pins = ch.map((c, k) => ['i' + (k + 1), -5, G.inY(k)]).concat(DEC_SEG.map((c, k) => [c, 5, G.outY(k)]));
    SYMS[nm] = {
      pre: 'XDEC', fmt: 'X', order, sub: 1, pins, bb: [-5, -G.rows, 5, G.rows], lw: 64, ib: [-58, -G.H - 12, 58, G.H + 12],
      def: nm, name: title || ('Decoder ' + nm.slice(5) + ' to 7-segment'), cat: 'ICs', draw: symDecoder, lbl: () => nm
    };
    MINE[nm] = realDecoder;
    return nm;
  }
  function decKey(nm, npins) {                                                /* netlist -> part: DEC7_<chars> with n + 7 pins */
    nm = String(nm || '').toUpperCase();
    if (!/^DEC7_.+$/.test(nm) || npins !== nm.length - 5 + 7) return null;
    return registerDecPart(nm);
  }
  DEC_LIST.forEach((d) => registerDecPart(d[0], d[1]));
  function addDecPalette() {
    try {
      if (typeof PAL === 'undefined') return;
      const ins = DEC_LIST.map((d) => d[0]).filter((k) => !PAL.some((q) => q.k === k)).map((k) => ({ k, g: 'ICs' }));
      if (ins.length) {
        let at = PAL.findIndex((q) => q.k === 'CD4017'); if (at < 0) at = PAL.findIndex((q) => q.k === 'NE555');
        PAL.splice(at < 0 ? PAL.length : at + 1, 0, ...ins);
      }
      const q = $id('psearch'); if (typeof buildPalette === 'function') buildPalette(q ? q.value : '');
    } catch (e) { /* palette is optional */ }
  }
  addDecPalette();
  window.addEventListener('load', addDecPalette);

  /* ---------------------------------------------------------------- matrix decoders  DEC7M_<characters>  (5 column x R row inputs, two-counter decoder)
     Character m is written while column input (m mod 5) AND row input (m div 5) are both high.  Each character has one voltage-controlled switch
     (row line -> character line, closed while its column line is high: a real AND gate), then the same diode matrix as DEC7_.
     All the AND wiring stays inside the part, so the two counters connect to it with plain wires (no net labels). */
  const MAT_COLS = 5;
  const MAT_SW = '.model DEC7M_SW SW(Vt=2.5 Vh=0.5 Ron=10 Roff=1G)';
  SWM_TABLE['dec7m_sw'] = { type: 'sw', p: { vt: 2.5, vh: 0.5, ron: 10, roff: 1e9 } };
  const matChars = (nm) => String(nm).slice(6).split('');
  const matRows = (nm) => Math.ceil(matChars(nm).length / MAT_COLS);
  function matrixDecoder(name) {
    const nm = String(name || '').toUpperCase(), m = /^DEC7M_(.+)$/.exec(nm);
    if (!m) return null;
    if (CELLS[nm]) return nm;
    const chars = m[1].split(''), R = Math.ceil(chars.length / MAT_COLS), SL = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
    const cs = [], rs = [];
    for (let i = 0; i < MAT_COLS; i++) cs.push('C' + i);
    for (let i = 0; i < R; i++) rs.push('R' + i);
    const L = [cs.concat(rs, SL).join(' ')];
    chars.forEach((c, k) => { L.push('SM' + (k + 1) + ' R' + Math.floor(k / MAT_COLS) + ' K' + (k + 1) + ' C' + (k % MAT_COLS) + ' 0 DEC7M_SW'); });   /* AND: row and column */
    chars.forEach((c, k) => L.push('RK' + (k + 1) + ' K' + (k + 1) + ' 0 100k'));                  /* an unselected character line is low */
    SL.forEach((s) => L.push('RP' + s + ' ' + s + ' 0 100k'));
    chars.forEach((c, k) => decGlyph(c).split('').forEach((s) => { L.push('D' + (k + 1) + s.toUpperCase() + ' K' + (k + 1) + ' ' + s.toUpperCase() + ' DEC7_D'); }));
    CELLS[nm] = L;
    CMODELS[nm] = [DEC_DIODE, MAT_SW];
    return nm;
  }
  function matGeom(nm) {
    const R = matRows(nm), n = MAT_COLS + R, rows = Math.max(n, 7);
    return { n, R, rows, H: rows * 10 + 4, inY: (k) => -(n - 1) + 2 * k, outY: (k) => -6 + 2 * k };
  }
  const matIn = (k) => (k < MAT_COLS ? 'c' + k : 'r' + (k - MAT_COLS));
  function symMatrix(p) {
    const nm = p.t, G = matGeom(nm);
    let g = `<path d="${Array.from({ length: G.n }, (c, k) => 'M-50 ' + G.inY(k) * 10 + 'H-40').join('')}${DEC_SEG.map((c, k) => 'M40 ' + G.outY(k) * 10 + 'H50').join('')}" ${STY}/>`;
    g += `<rect x="-40" y="${-G.H}" width="80" height="${2 * G.H}" rx="4" ${FIL}stroke="var(--sym)" stroke-width="2"/>`;
    for (let k = 0; k < G.n; k++) g += txt(-36, G.inY(k) * 10 + 3, (k < MAT_COLS ? 'COL ' + k : 'ROW ' + (k - MAT_COLS)), 8, 'var(--mut)', 'start');
    DEC_SEG.forEach((c, k) => { g += txt(36, G.outY(k) * 10 + 3, c, 8.5, 'var(--mut)', 'end'); });
    g += txt(0, 0, 'DECODER', 10, 'var(--sym)', 'middle', 1, 'transform="rotate(-90)"') + txt(14, 0, 'ROW AND COL', 5.5, 'var(--mut)', 'middle', 1, 'transform="rotate(-90 14 0)"');
    return g;
  }
  function realMatrix(p) {
    const nm = p.t, G = matGeom(nm);
    const leg = (x0, x1, y) => `<path d="M${x0} ${y}H${x1}" stroke="#5d646d" stroke-width="3.6" stroke-linecap="round" fill="none"/><path d="M${x0} ${y}H${x1}" stroke="#e3e8ee" stroke-width="1.4" stroke-linecap="round" fill="none"/>`;
    let g = `<rect x="-35" y="${-G.H + 4}" width="76" height="${2 * G.H}" rx="6" fill="#000" opacity=".18"/>`;
    for (let k = 0; k < G.n; k++) g += leg(-50, -33, G.inY(k) * 10);
    DEC_SEG.forEach((c, k) => { g += leg(33, 50, G.outY(k) * 10); });
    g += `<rect x="-36" y="${-G.H}" width="72" height="${2 * G.H}" rx="5" fill="url(#s7-body)" stroke="#000" stroke-width="1.2"/>`;
    g += `<path d="M-30 ${-G.H + 3}H30" stroke="#fff" stroke-width="1.1" opacity=".13" stroke-linecap="round"/>`;
    g += `<path d="M-8 ${-G.H}A8 8 0 0 0 8 ${-G.H}" fill="#050607" stroke="#2c3136" stroke-width="1"/>`;
    g += txt(0, 0, 'XDEC1', 9, '#c9d1cc', 'middle', 1, 'transform="rotate(-90)"');
    g += txt(13, 0, 'ROW AND COL', 5.2, '#7d8a83', 'middle', 1, 'transform="rotate(-90 13 0)"');
    for (let k = 0; k < G.n; k++) g += txt(-29, G.inY(k) * 10 + 2.2, (k < MAT_COLS ? 'C' + k : 'R' + (k - MAT_COLS)), 6.5, '#9aa6a0', 'start', 1);
    DEC_SEG.forEach((c, k) => { g += txt(29, G.outY(k) * 10 + 2.2, c, 6, '#9aa6a0', 'end', 1); });
    return g;
  }
  function registerMatPart(name, title) {
    const nm = String(name || '').toUpperCase();
    if (!/^DEC7M_.+$/.test(nm)) return null;
    if (SYMS[nm]) return nm;
    matrixDecoder(nm);
    const G = matGeom(nm);
    const ins = Array.from({ length: G.n }, (c, k) => matIn(k));
    const order = ins.concat(DEC_SEG);
    const pins = ins.map((c, k) => [c, -5, G.inY(k)]).concat(DEC_SEG.map((c, k) => [c, 5, G.outY(k)]));
    SYMS[nm] = {
      pre: 'XDEC', fmt: 'X', order, sub: 1, pins, bb: [-5, -G.rows, 5, G.rows], lw: 64, ib: [-58, -G.H - 12, 58, G.H + 12],
      def: nm, name: title || ('Matrix decoder ' + nm.slice(6) + ' to 7-segment'), cat: 'ICs', draw: symMatrix, lbl: () => 'row AND column'
    };
    MINE[nm] = realMatrix;
    return nm;
  }
  function matKey(nm, npins) {                                                /* netlist -> part: DEC7M_<chars> with 5 + rows + 7 pins */
    nm = String(nm || '').toUpperCase();
    if (!/^DEC7M_.+$/.test(nm) || npins !== MAT_COLS + matRows(nm) + 7) return null;
    return registerMatPart(nm);
  }
  const MAT_LIST = [['DEC7M_VABCUEFGHDJLNOIQRSTP', 'Matrix decoder A-U (5 column + 4 row inputs, for two CD4017 counters)']];
  MAT_LIST.forEach((d) => registerMatPart(d[0], d[1]));
  function addMatPalette() {
    try {
      if (typeof PAL === 'undefined') return;
      const ins = MAT_LIST.map((d) => d[0]).filter((k) => !PAL.some((q) => q.k === k)).map((k) => ({ k, g: 'ICs' }));
      if (ins.length) { let at = PAL.findIndex((q) => q.k === 'DEC7_FHBRSDE'); if (at < 0) at = PAL.length - 1; PAL.splice(at + 1, 0, ...ins); }
      const q = $id('psearch'); if (typeof buildPalette === 'function') buildPalette(q ? q.value : '');
    } catch (e) { /* palette is optional */ }
  }
  addMatPalette();
  window.addEventListener('load', addMatPalette);

  window.SEG7D = { GLYPH, glyph, decoder, matrixDecoder, levels: (p) => { const st = p && LIT.get(p.id); return st ? Object.assign({}, st) : null; }, CELLS: ['SEG7CA', 'SEG7CC', 'CD4017'], registerDecPart, registerMatPart, thr, lvl };
})();
