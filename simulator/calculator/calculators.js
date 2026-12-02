/* calculators.js — 61 circuit calculators for the NGSpice Realistic Circuit Simulator.
   Each calculator = inputs + a SPICE netlist template + closed-form formulas + "how to read the result from the simulator".
   Loaded BEFORE app.js.  Nothing here touches the DOM.

   Calculator object:
     id, cat, title, tags, desc
     inputs : [{k,label,unit,def, min?, max?, zero?, neg?, type?:'select', options?:[[label,value],…]}]
     net(p) : array of SPICE lines (no title, no analysis, no .control — app.js adds them)
     an(p)  : {kind:'op'} | {kind:'ac',lo,hi,ppd} | {kind:'tran',stop,step,uic}
     show   : signals for the simulator's print / plot line
     out    : [{k,label,unit,expr,calc(p,r),sim(m,p,r),tol?,atol?}]   r = values already calculated in the same calculator
     formula: [text lines]          lib:true  → netlist goes through the simulator's exNet() (555 timer library)
*/
(function (g) {
  'use strict';

  /* ---------------- maths helpers ---------------- */
  const PI = Math.PI, SQ2 = Math.SQRT2, W = 2 * PI, Vt = 0.02585;
  const n = x => String(+Number(x).toPrecision(10));                 // number -> SPICE text
  const par = (a, b) => a * b / (a + b);
  const dB = x => 20 * Math.log10(x);
  const deg = r => r * 180 / PI;
  const E12 = [1, 1.2, 1.5, 1.8, 2.2, 2.7, 3.3, 3.9, 4.7, 5.6, 6.8, 8.2];
  function stdUp(r) {                                                   // next E12 value (>= r)
    if (!(r > 0) || !isFinite(r)) return NaN;
    const d = Math.pow(10, Math.floor(Math.log10(r))), m = r / d;
    for (const e of E12) if (e >= m * (1 - 1e-9)) return +(e * d).toPrecision(3);
    return +(10 * d).toPrecision(3);
  }
  const DIODES = {
    si:    { Is: 1e-14,   N: 1,    name: 'Silicon (Is = 1e-14, N = 1)' },
    d4007: { Is: 2.52e-9, N: 1.75, name: '1N4007 (Is = 2.52n, N = 1.75)' },
    d4148: { Is: 4.35e-9, N: 1.9,  name: '1N4148 (Is = 4.35n, N = 1.9)' },
    schot: { Is: 1e-8,    N: 1.05, name: 'Schottky (Is = 10n, N = 1.05)' }
  };
  const dOpts = Object.keys(DIODES).map(k => [DIODES[k].name, k]);
  const vdAt = (I, Is, N) => I > 0 ? N * Vt * Math.log(I / Is + 1) : 0;
  function solveDiode(Vs, R, Is, N) {                                   // diode in series with R from Vs
    let Vd = 0.6;
    for (let k = 0; k < 500; k++) {
      const I = Math.max((Vs - Vd) / R, 0), nv = vdAt(I, Is, N);
      if (Math.abs(nv - Vd) < 1e-13) { Vd = nv; break; }
      Vd += 0.5 * (nv - Vd);
    }
    return { Vd, I: Math.max((Vs - Vd) / R, 0) };
  }
  const bjtIs = 1e-14;
  function bjtBias(Vth, Rth, Re, beta) {                                // NPN, Vbe from the exponential law, Ib = Ic / beta
    let Ib = Math.max((Vth - 0.65) / (Rth + (beta + 1) * Re), 0), Vbe = 0.65;
    for (let k = 0; k < 500; k++) {
      Vbe = Ib > 0 ? Vt * Math.log(beta * Ib / bjtIs + 1) : 0;
      const nI = Math.max((Vth - Vbe) / (Rth + (beta + 1) * Re), 0);
      if (Math.abs(nI - Ib) < 1e-16) { Ib = nI; break; }
      Ib += 0.6 * (nI - Ib);
    }
    return { Ib, Ic: beta * Ib, Ie: (beta + 1) * Ib, Vbe };
  }
  function nmos(Vgs, Vto, K, Vdd, Rd) {                                 // K = Kp·W/L, lambda = 0
    const Vov = Vgs - Vto;
    if (Vov <= 0) return { Id: 0, Vds: Vdd, region: 'cut-off' };
    let Id = 0.5 * K * Vov * Vov, Vds = Vdd - Id * Rd;
    if (Vds >= Vov) return { Id, Vds, region: 'saturation' };
    const a = K / 2, b = -(K * Vov + 1 / Rd), c = Vdd / Rd;
    Vds = (-b - Math.sqrt(b * b - 4 * a * c)) / (2 * a); Id = (Vdd - Vds) / Rd;
    return { Id, Vds, region: 'triode' };
  }

  /* ---------------- tiny builders ---------------- */
  const I = (k, label, unit, def, x) => Object.assign({ k, label, unit, def }, x || {});
  const O = (k, label, unit, calc, sim, expr, x) => Object.assign({ k, label, unit, calc, sim, expr }, x || {});
  const OP = { kind: 'op' };
  /* AC sweep whose grid contains f exactly: decades below / above f are integers */
  function acAround(f, others, ppd, pad) {
    const fs = [f].concat(others || []).filter(x => x > 0), lo = Math.min.apply(null, fs), hi = Math.max.apply(null, fs);
    pad = pad == null ? 1 : pad;
    const a = Math.max(1, Math.ceil(Math.log10(f / lo) - 1e-9) + pad), b = Math.max(1, Math.ceil(Math.log10(hi / f) - 1e-9) + pad);
    return { kind: 'ac', lo: f / Math.pow(10, a), hi: f * Math.pow(10, b), ppd: ppd || 100 };
  }
  const tran = (stop, uic) => ({ kind: 'tran', stop, step: stop / 1000, uic: !!uic });

  const C = [];
  const add = c => { C.push(c); return c; };

  /* =====================================================================================
     1. DC CIRCUITS
     ===================================================================================== */
  add({ id: 'ohm', cat: 'DC Circuits', title: "Ohm's Law & Power", tags: 'voltage current resistance watt power',
    desc: 'A DC source across one resistor: current, power and conductance.',
    inputs: [I('V', 'Source voltage V', 'V', 12), I('R', 'Resistance R', 'Ω', 470)],
    net: p => ['V1 in 0 DC ' + n(p.V), 'R1 in 0 ' + n(p.R)], an: () => OP, show: 'v(in) i(R1)',
    formula: ['I = V / R', 'P = V × I = V² / R = I² × R', 'G = 1 / R'],
    out: [
      O('I', 'Current I', 'A', p => p.V / p.R, m => m.i('R1'), 'V / R'),
      O('P', 'Power P', 'W', p => p.V * p.V / p.R, m => m.v('in') * m.i('R1'), 'V × V / R'),
      O('G', 'Conductance G', 'S', p => 1 / p.R, m => m.i('R1') / m.v('in'), '1 / R')
    ] });

  add({ id: 'series', cat: 'DC Circuits', title: 'Series Resistors', tags: 'series total resistance voltage drop kvl',
    desc: 'Three resistors in series: total resistance, current and the voltage across each resistor (KVL).',
    inputs: [I('V', 'Source voltage V', 'V', 12), I('R1', 'R1', 'Ω', 1000), I('R2', 'R2', 'Ω', 2200), I('R3', 'R3', 'Ω', 4700)],
    net: p => ['V1 in 0 DC ' + n(p.V), 'R1 in a ' + n(p.R1), 'R2 a b ' + n(p.R2), 'R3 b 0 ' + n(p.R3)], an: () => OP, show: 'v(in) v(a) v(b)',
    formula: ['Rtotal = R1 + R2 + R3', 'I = V / Rtotal', 'VRn = I × Rn', 'P = V × I'],
    out: [
      O('Rt', 'Total resistance', 'Ω', p => p.R1 + p.R2 + p.R3, m => m.v('in') / m.i('R1'), 'R1 + R2 + R3'),
      O('I', 'Current I', 'A', (p, r) => p.V / r.Rt, m => m.i('R1'), 'V / Rtotal'),
      O('V1', 'Voltage across R1', 'V', (p, r) => r.I * p.R1, m => m.v('in') - m.v('a'), 'I × R1'),
      O('V2', 'Voltage across R2', 'V', (p, r) => r.I * p.R2, m => m.v('a') - m.v('b'), 'I × R2'),
      O('V3', 'Voltage across R3', 'V', (p, r) => r.I * p.R3, m => m.v('b'), 'I × R3'),
      O('P', 'Total power', 'W', (p, r) => p.V * r.I, m => m.v('in') * m.i('R1'), 'V × I')
    ] });

  add({ id: 'parallel', cat: 'DC Circuits', title: 'Parallel Resistors', tags: 'parallel equivalent resistance current kcl',
    desc: 'Three resistors across one source: equivalent resistance and branch currents (KCL).',
    inputs: [I('V', 'Source voltage V', 'V', 12), I('R1', 'R1', 'Ω', 1000), I('R2', 'R2', 'Ω', 2200), I('R3', 'R3', 'Ω', 4700)],
    net: p => ['V1 in 0 DC ' + n(p.V), 'R1 in 0 ' + n(p.R1), 'R2 in 0 ' + n(p.R2), 'R3 in 0 ' + n(p.R3)], an: () => OP, show: 'v(in) i(R1) i(R2) i(R3)',
    formula: ['1/Req = 1/R1 + 1/R2 + 1/R3', 'In = V / Rn', 'Itotal = I1 + I2 + I3'],
    out: [
      O('Req', 'Equivalent resistance', 'Ω', p => 1 / (1 / p.R1 + 1 / p.R2 + 1 / p.R3), m => -m.v('in') / m.i('V1'), '1 / (1/R1 + 1/R2 + 1/R3)'),
      O('I1', 'Current in R1', 'A', p => p.V / p.R1, m => m.i('R1'), 'V / R1'),
      O('I2', 'Current in R2', 'A', p => p.V / p.R2, m => m.i('R2'), 'V / R2'),
      O('I3', 'Current in R3', 'A', p => p.V / p.R3, m => m.i('R3'), 'V / R3'),
      O('It', 'Total current', 'A', (p, r) => r.I1 + r.I2 + r.I3, m => -m.i('V1'), 'I1 + I2 + I3'),
      O('P', 'Total power', 'W', (p, r) => p.V * r.It, m => -m.v('in') * m.i('V1'), 'V × Itotal')
    ] });

  add({ id: 'divider', cat: 'DC Circuits', title: 'Voltage Divider', tags: 'divider vout resistor ratio',
    desc: 'Two series resistors split the input voltage; the output is taken across R2 (unloaded).',
    inputs: [I('Vin', 'Input voltage Vin', 'V', 12), I('R1', 'R1 (top)', 'Ω', 10000), I('R2', 'R2 (bottom)', 'Ω', 5000)],
    net: p => ['V1 in 0 DC ' + n(p.Vin), 'R1 in out ' + n(p.R1), 'R2 out 0 ' + n(p.R2)], an: () => OP, show: 'v(in) v(out) i(R1)',
    formula: ['Vout = Vin × R2 / (R1 + R2)', 'I = Vin / (R1 + R2)', 'ratio = R2 / (R1 + R2)'],
    out: [
      O('Vout', 'Output voltage Vout', 'V', p => p.Vin * p.R2 / (p.R1 + p.R2), m => m.v('out'), 'Vin × R2 / (R1 + R2)'),
      O('ratio', 'Division ratio', '', p => p.R2 / (p.R1 + p.R2), m => m.v('out') / m.v('in'), 'R2 / (R1 + R2)'),
      O('I', 'Divider current', 'A', p => p.Vin / (p.R1 + p.R2), m => m.i('R1'), 'Vin / (R1 + R2)'),
      O('P', 'Power drawn', 'W', (p, r) => p.Vin * r.I, m => m.v('in') * m.i('R1'), 'Vin × I')
    ] });

  add({ id: 'loadeddiv', cat: 'DC Circuits', title: 'Loaded Voltage Divider', tags: 'divider load loading error rl',
    desc: 'A load resistor on the divider output pulls Vout down. See the loading error.',
    inputs: [I('Vin', 'Input voltage Vin', 'V', 12), I('R1', 'R1 (top)', 'Ω', 10000), I('R2', 'R2 (bottom)', 'Ω', 10000), I('RL', 'Load RL', 'Ω', 10000)],
    net: p => ['V1 in 0 DC ' + n(p.Vin), 'R1 in out ' + n(p.R1), 'R2 out 0 ' + n(p.R2), 'RL out 0 ' + n(p.RL)], an: () => OP, show: 'v(in) v(out) i(RL)',
    formula: ['R2L = R2 ∥ RL', 'Vout = Vin × R2L / (R1 + R2L)', 'error % = (Vout − Vunloaded) / Vunloaded × 100'],
    out: [
      O('R2L', 'R2 ∥ RL', 'Ω', p => par(p.R2, p.RL), null, 'R2 × RL / (R2 + RL)'),
      O('Vout', 'Loaded Vout', 'V', (p, r) => p.Vin * r.R2L / (p.R1 + r.R2L), m => m.v('out'), 'Vin × R2L / (R1 + R2L)'),
      O('Vun', 'Unloaded Vout', 'V', p => p.Vin * p.R2 / (p.R1 + p.R2), null, 'Vin × R2 / (R1 + R2)'),
      O('err', 'Loading error', '%', (p, r) => (r.Vout - r.Vun) / r.Vun * 100, null, '(Vout − Vun) / Vun × 100'),
      O('IL', 'Load current', 'A', (p, r) => r.Vout / p.RL, m => m.i('RL'), 'Vout / RL')
    ] });

  add({ id: 'idiv', cat: 'DC Circuits', title: 'Current Divider', tags: 'current divider parallel branch',
    desc: 'A current source feeds two parallel resistors; the current splits inversely to resistance.',
    inputs: [I('Is', 'Source current Is', 'A', 0.01), I('R1', 'R1', 'Ω', 1000), I('R2', 'R2', 'Ω', 2200)],
    net: p => ['I1 0 a DC ' + n(p.Is), 'R1 a 0 ' + n(p.R1), 'R2 a 0 ' + n(p.R2)], an: () => OP, show: 'v(a) i(R1) i(R2)',
    formula: ['I1 = Is × R2 / (R1 + R2)', 'I2 = Is × R1 / (R1 + R2)', 'V = Is × (R1 ∥ R2)'],
    out: [
      O('I1', 'Current in R1', 'A', p => p.Is * p.R2 / (p.R1 + p.R2), m => m.i('R1'), 'Is × R2 / (R1 + R2)'),
      O('I2', 'Current in R2', 'A', p => p.Is * p.R1 / (p.R1 + p.R2), m => m.i('R2'), 'Is × R1 / (R1 + R2)'),
      O('V', 'Voltage across both', 'V', p => p.Is * par(p.R1, p.R2), m => m.v('a'), 'Is × R1 × R2 / (R1 + R2)'),
      O('P', 'Total power', 'W', (p, r) => p.Is * r.V, m => m.v('a') * (m.i('R1') + m.i('R2')), 'Is × V')
    ] });

  add({ id: 'wheat', cat: 'DC Circuits', title: 'Wheatstone Bridge', tags: 'bridge balance unknown resistor sensor',
    desc: 'Bridge output voltage and the R4 value that balances it (Vab = 0).',
    inputs: [I('Vs', 'Supply Vs', 'V', 10), I('R1', 'R1', 'Ω', 1000), I('R2', 'R2', 'Ω', 1000), I('R3', 'R3', 'Ω', 1000), I('R4', 'R4 (sensor)', 'Ω', 1100)],
    net: p => ['V1 in 0 DC ' + n(p.Vs), 'R1 in a ' + n(p.R1), 'R2 a 0 ' + n(p.R2), 'R3 in b ' + n(p.R3), 'R4 b 0 ' + n(p.R4)], an: () => OP, show: 'v(a) v(b)',
    formula: ['Va = Vs × R2 / (R1 + R2)', 'Vb = Vs × R4 / (R3 + R4)', 'Vab = Va − Vb', 'Balance: R1 × R4 = R2 × R3'],
    out: [
      O('Va', 'Voltage Va', 'V', p => p.Vs * p.R2 / (p.R1 + p.R2), m => m.v('a'), 'Vs × R2 / (R1 + R2)'),
      O('Vb', 'Voltage Vb', 'V', p => p.Vs * p.R4 / (p.R3 + p.R4), m => m.v('b'), 'Vs × R4 / (R3 + R4)'),
      O('Vab', 'Bridge output Vab', 'V', (p, r) => r.Va - r.Vb, m => m.v('a') - m.v('b'), 'Va − Vb', { atol: 1e-5 }),
      O('Rbal', 'R4 for balance', 'Ω', p => p.R2 * p.R3 / p.R1, null, 'R2 × R3 / R1')
    ] });

  add({ id: 'thev', cat: 'DC Circuits', title: 'Thevenin Equivalent', tags: 'thevenin norton equivalent load',
    desc: 'Replace the divider seen by the load with Vth in series with Rth, then find the load voltage and current.',
    inputs: [I('Vs', 'Source Vs', 'V', 12), I('R1', 'R1', 'Ω', 1000), I('R2', 'R2', 'Ω', 2000), I('RL', 'Load RL', 'Ω', 500)],
    net: p => ['V1 in 0 DC ' + n(p.Vs), 'R1 in a ' + n(p.R1), 'R2 a 0 ' + n(p.R2), 'RL a 0 ' + n(p.RL)], an: () => OP, show: 'v(a) i(RL)',
    formula: ['Vth = Vs × R2 / (R1 + R2)', 'Rth = R1 ∥ R2', 'IL = Vth / (Rth + RL)', 'VL = IL × RL', 'In (Norton) = Vth / Rth'],
    out: [
      O('Vth', 'Thevenin voltage Vth', 'V', p => p.Vs * p.R2 / (p.R1 + p.R2), null, 'Vs × R2 / (R1 + R2)'),
      O('Rth', 'Thevenin resistance Rth', 'Ω', p => par(p.R1, p.R2), null, 'R1 × R2 / (R1 + R2)'),
      O('In', 'Norton current', 'A', (p, r) => r.Vth / r.Rth, null, 'Vth / Rth'),
      O('IL', 'Load current IL', 'A', (p, r) => r.Vth / (r.Rth + p.RL), m => m.i('RL'), 'Vth / (Rth + RL)'),
      O('VL', 'Load voltage VL', 'V', (p, r) => r.IL * p.RL, m => m.v('a'), 'IL × RL')
    ] });

  add({ id: 'mpt', cat: 'DC Circuits', title: 'Maximum Power Transfer', tags: 'maximum power transfer matching efficiency source resistance',
    desc: 'A source with internal resistance drives a load. Power is largest when RL = Rs, but efficiency is then only 50 %.',
    inputs: [I('Vs', 'Source voltage Vs', 'V', 12), I('Rs', 'Source resistance Rs', 'Ω', 50), I('RL', 'Load RL', 'Ω', 50)],
    net: p => ['V1 in 0 DC ' + n(p.Vs), 'RS1 in out ' + n(p.Rs), 'RL out 0 ' + n(p.RL)], an: () => OP, show: 'v(in) v(out) i(RL)',
    formula: ['IL = Vs / (Rs + RL)', 'PL = IL² × RL', 'Pmax = Vs² / (4 × Rs)  at RL = Rs', 'η = RL / (Rs + RL)'],
    out: [
      O('IL', 'Load current', 'A', p => p.Vs / (p.Rs + p.RL), m => m.i('RL'), 'Vs / (Rs + RL)'),
      O('PL', 'Load power PL', 'W', (p, r) => r.IL * r.IL * p.RL, m => m.v('out') * m.i('RL'), 'IL² × RL'),
      O('Pmax', 'Maximum possible power', 'W', p => p.Vs * p.Vs / (4 * p.Rs), null, 'Vs² / (4 × Rs)'),
      O('eff', 'Efficiency η', '%', p => p.RL / (p.Rs + p.RL) * 100, m => m.v('out') / m.v('in') * 100, 'RL / (Rs + RL) × 100'),
      O('pct', 'PL as % of Pmax', '%', (p, r) => r.PL / r.Pmax * 100, null, 'PL / Pmax × 100')
    ] });

  add({ id: 'super', cat: 'DC Circuits', title: 'Superposition (Two Sources)', tags: 'superposition nodal two sources millman',
    desc: 'Two voltage sources feed a common node through R1 and R2, with R3 to ground. The node voltage is the sum of each source acting alone.',
    inputs: [I('V1', 'Source V1', 'V', 10, { neg: true }), I('V2', 'Source V2', 'V', 5, { neg: true }), I('R1', 'R1', 'Ω', 1000), I('R2', 'R2', 'Ω', 2000), I('R3', 'R3', 'Ω', 3000)],
    net: p => ['V1 a 0 DC ' + n(p.V1), 'V2 b 0 DC ' + n(p.V2), 'R1 a x ' + n(p.R1), 'R2 b x ' + n(p.R2), 'R3 x 0 ' + n(p.R3)], an: () => OP, show: 'v(x) i(R1) i(R2) i(R3)',
    formula: ['Vx(V1 alone) = V1 × (R2∥R3) / (R1 + R2∥R3)', 'Vx(V2 alone) = V2 × (R1∥R3) / (R2 + R1∥R3)', 'Vx = Vx(V1) + Vx(V2)'],
    out: [
      O('Va', 'Contribution of V1', 'V', p => p.V1 * par(p.R2, p.R3) / (p.R1 + par(p.R2, p.R3)), null, 'V1 × (R2∥R3) / (R1 + R2∥R3)'),
      O('Vb', 'Contribution of V2', 'V', p => p.V2 * par(p.R1, p.R3) / (p.R2 + par(p.R1, p.R3)), null, 'V2 × (R1∥R3) / (R2 + R1∥R3)'),
      O('Vx', 'Node voltage Vx', 'V', (p, r) => r.Va + r.Vb, m => m.v('x'), 'Vx(V1) + Vx(V2)'),
      O('I1', 'Current from V1', 'A', (p, r) => (p.V1 - r.Vx) / p.R1, m => m.i('R1'), '(V1 − Vx) / R1'),
      O('I2', 'Current from V2', 'A', (p, r) => (p.V2 - r.Vx) / p.R2, m => m.i('R2'), '(V2 − Vx) / R2'),
      O('I3', 'Current in R3', 'A', (p, r) => r.Vx / p.R3, m => m.i('R3'), 'Vx / R3')
    ] });

  add({ id: 'battery', cat: 'DC Circuits', title: 'Battery Internal Resistance', tags: 'battery cell internal resistance terminal voltage load regulation',
    desc: 'The terminal voltage of a real battery sags under load because of its internal resistance.',
    inputs: [I('Voc', 'Open-circuit voltage Voc', 'V', 12.6), I('Rint', 'Internal resistance', 'Ω', 0.05), I('RL', 'Load RL', 'Ω', 2)],
    net: p => ['V1 ocv 0 DC ' + n(p.Voc), 'RINT1 ocv term ' + n(p.Rint), 'RL term 0 ' + n(p.RL)], an: () => OP, show: 'v(ocv) v(term) i(RL)',
    formula: ['I = Voc / (Rint + RL)', 'Vterm = Voc − I × Rint', 'Ploss = I² × Rint', 'Pload = I² × RL'],
    out: [
      O('I', 'Load current', 'A', p => p.Voc / (p.Rint + p.RL), m => m.i('RL'), 'Voc / (Rint + RL)'),
      O('Vt', 'Terminal voltage', 'V', (p, r) => p.Voc - r.I * p.Rint, m => m.v('term'), 'Voc − I × Rint'),
      O('Pl', 'Power lost inside', 'W', (p, r) => r.I * r.I * p.Rint, m => (m.v('ocv') - m.v('term')) * m.i('RL'), 'I² × Rint'),
      O('Pload', 'Power in load', 'W', (p, r) => r.I * r.I * p.RL, m => m.v('term') * m.i('RL'), 'I² × RL'),
      O('sag', 'Voltage sag', '%', (p, r) => (p.Voc - r.Vt) / p.Voc * 100, m => (m.v('ocv') - m.v('term')) / m.v('ocv') * 100, '(Voc − Vterm) / Voc × 100')
    ] });

  add({ id: 'wire', cat: 'DC Circuits', title: 'Cable Voltage Drop', tags: 'wire cable voltage drop length loss copper awg',
    desc: 'Voltage lost in the supply and return wires between a source and its load.',
    inputs: [I('Vs', 'Supply voltage Vs', 'V', 12), I('RL', 'Load resistance RL', 'Ω', 6), I('L', 'One-way cable length', 'm', 5), I('rho', 'Wire resistance per metre', 'Ω/m', 0.02)],
    net: p => ['V1 in 0 DC ' + n(p.Vs), 'RW1 in a ' + n(p.L * p.rho), 'RL a b ' + n(p.RL), 'RW2 b 0 ' + n(p.L * p.rho)], an: () => OP, show: 'v(a) v(b) i(RL)',
    formula: ['Rwire = 2 × L × r', 'I = Vs / (RL + Rwire)', 'Vdrop = I × Rwire', 'Pwire = I² × Rwire'],
    out: [
      O('Rw', 'Wire resistance (go + return)', 'Ω', p => 2 * p.L * p.rho, null, '2 × L × r'),
      O('I', 'Current', 'A', (p, r) => p.Vs / (p.RL + r.Rw), m => m.i('RL'), 'Vs / (RL + Rwire)'),
      O('Vd', 'Voltage dropped in cable', 'V', (p, r) => r.I * r.Rw, m => m.v('in') - m.v('a') + m.v('b'), 'I × Rwire'),
      O('VL', 'Voltage at the load', 'V', (p, r) => p.Vs - r.Vd, m => m.v('a') - m.v('b'), 'Vs − Vdrop'),
      O('pc', 'Voltage drop', '%', (p, r) => r.Vd / p.Vs * 100, m => (m.v('in') - m.v('a') + m.v('b')) / m.v('in') * 100, 'Vdrop / Vs × 100'),
      O('Pw', 'Power lost in cable', 'W', (p, r) => r.I * r.I * r.Rw, m => (m.v('in') - m.v('a') + m.v('b')) * m.i('RL'), 'I² × Rwire')
    ] });

  add({ id: 'r2r', cat: 'DC Circuits', title: 'R-2R Ladder DAC (3-bit)', tags: 'dac r-2r ladder digital analog converter',
    desc: 'A 3-bit R-2R ladder turns a binary code into an analog voltage: Vout = Vref × code / 8. Choose each bit (0 or 1).',
    inputs: [I('Vref', 'Reference Vref', 'V', 5), I('R', 'Resistor R', 'Ω', 10000),
      I('b2', 'Bit 2 (MSB)', '', 1, { type: 'select', options: [['1', 1], ['0', 0]] }),
      I('b1', 'Bit 1', '', 0, { type: 'select', options: [['0', 0], ['1', 1]] }),
      I('b0', 'Bit 0 (LSB)', '', 1, { type: 'select', options: [['1', 1], ['0', 0]] })],
    net: p => ['Vb2 b2 0 DC ' + n(p.b2 * p.Vref), 'Vb1 b1 0 DC ' + n(p.b1 * p.Vref), 'Vb0 b0 0 DC ' + n(p.b0 * p.Vref),
      'R2b b2 n2 ' + n(2 * p.R), 'R1b b1 n1 ' + n(2 * p.R), 'R0b b0 n0 ' + n(2 * p.R), 'Rt n0 0 ' + n(2 * p.R), 'Ra n0 n1 ' + n(p.R), 'Rb n1 n2 ' + n(p.R)],
    an: () => OP, show: 'v(n2) v(n1) v(n0)',
    formula: ['code = 4 × b2 + 2 × b1 + b0', 'Vout = Vref × code / 2ⁿ   (n = 3 bits)', 'LSB step = Vref / 8'],
    out: [
      O('code', 'Digital code (decimal)', '', p => 4 * p.b2 + 2 * p.b1 + p.b0, null, '4·b2 + 2·b1 + b0', { int: true }),
      O('Vout', 'Analog output Vout', 'V', (p, r) => p.Vref * r.code / 8, m => m.v('n2'), 'Vref × code / 8'),
      O('lsb', 'LSB step', 'V', p => p.Vref / 8, null, 'Vref / 8'),
      O('fs', 'Full-scale output (code 7)', 'V', p => p.Vref * 7 / 8, null, 'Vref × 7 / 8')
    ] });

  /* =====================================================================================
     2. LED, ZENER AND DIODE APPLICATIONS
     ===================================================================================== */
  add({ id: 'led', cat: 'LED, Zener & Diode', title: 'LED Series Resistor', tags: 'led resistor current limiting forward voltage',
    desc: 'Pick the resistor that sets the LED current. The simulator uses the nearest higher E12 value and shows the real current.',
    inputs: [I('Vs', 'Supply voltage Vs', 'V', 5), I('Vf', 'LED forward voltage Vf', 'V', 2), I('If', 'Wanted LED current If', 'A', 0.01)],
    net: p => { const R = stdUp((p.Vs - p.Vf) / p.If), Is = 0.01 * Math.exp(-p.Vf / (2 * Vt)); return ['V1 in 0 DC ' + n(p.Vs), 'R1 in a ' + n(R), 'D1 a 0 LEDM', '.model LEDM D(Is=' + Is.toExponential(3) + ' N=2)']; },
    an: () => OP, show: 'v(a) i(R1)',
    formula: ['R = (Vs − Vf) / If', 'Use the next standard E12 value', 'Iactual = (Vs − Vd) / Rstd', 'PR = Iactual² × Rstd'],
    out: [
      O('R', 'Exact resistor value', 'Ω', p => (p.Vs - p.Vf) / p.If, null, '(Vs − Vf) / If'),
      O('Rs', 'Standard E12 value used', 'Ω', (p, r) => stdUp(r.R), m => m.v('in') > 0 ? (m.v('in') - m.v('a')) / m.i('R1') : NaN, 'next E12 ≥ R'),
      O('Ia', 'Actual LED current', 'A', (p, r) => { const Is = 0.01 * Math.exp(-p.Vf / (2 * Vt)); return solveDiode(p.Vs, r.Rs, Is, 2).I; }, m => m.i('R1'), '(Vs − Vd) / Rstd', { tol: 0.04 }),
      O('Pr', 'Resistor power', 'W', (p, r) => r.Ia * r.Ia * r.Rs, m => m.i('R1') * (m.v('in') - m.v('a')), 'Iactual² × Rstd', { tol: 0.06 }),
      O('Pl', 'LED power', 'W', (p, r) => r.Ia * p.Vf, m => m.i('R1') * m.v('a'), 'Iactual × Vf', { tol: 0.06 })
    ] });

  add({ id: 'zener', cat: 'LED, Zener & Diode', title: 'Zener Shunt Regulator', tags: 'zener regulator shunt voltage reference',
    desc: 'A series resistor and a zener diode hold the load at about Vz. Check the zener current: it must stay above zero.',
    inputs: [I('Vin', 'Input voltage Vin', 'V', 12), I('Rs', 'Series resistor Rs', 'Ω', 330), I('Vz', 'Zener voltage Vz', 'V', 5.1), I('RL', 'Load RL', 'Ω', 1000)],
    net: p => ['V1 in 0 DC ' + n(p.Vin), 'RS1 in z ' + n(p.Rs), 'DZ1 0 z ZD', 'RL z 0 ' + n(p.RL), '.model ZD D(Is=1n N=1 Bv=' + n(p.Vz) + ' Ibv=5m)'],
    an: () => OP, show: 'v(z) i(RS1) i(RL)',
    formula: ['If Vin × RL / (Rs + RL) > Vz the zener conducts:', 'Vout = Vz', 'Itotal = (Vin − Vz) / Rs', 'IL = Vz / RL', 'Iz = Itotal − IL'],
    out: [
      O('on', 'Zener conducting? (1 = yes)', '', p => (p.Vin * p.RL / (p.Rs + p.RL) > p.Vz) ? 1 : 0, null, 'Vin × RL/(Rs+RL) > Vz', { int: true }),
      O('Vout', 'Output voltage', 'V', (p, r) => r.on ? p.Vz : p.Vin * p.RL / (p.Rs + p.RL), m => m.v('z'), 'Vz  (or divider if off)', { tol: 0.04 }),
      O('It', 'Total current', 'A', (p, r) => (p.Vin - r.Vout) / p.Rs, m => m.i('RS1'), '(Vin − Vout) / Rs', { tol: 0.05 }),
      O('IL', 'Load current', 'A', (p, r) => r.Vout / p.RL, m => m.i('RL'), 'Vout / RL', { tol: 0.04 }),
      O('Iz', 'Zener current', 'A', (p, r) => r.It - r.IL, m => m.i('RS1') - m.i('RL'), 'Itotal − IL', { tol: 0.08, atol: 1e-4 }),
      O('Pz', 'Zener power', 'W', (p, r) => r.Vout * r.Iz, m => m.v('z') * (m.i('RS1') - m.i('RL')), 'Vout × Iz', { tol: 0.1, atol: 1e-3 })
    ] });

  add({ id: 'drop', cat: 'LED, Zener & Diode', title: 'Series Dropping Resistor', tags: 'dropping resistor series load voltage drop supply',
    desc: 'Run a load that needs less voltage than the supply (relay coil, small fan, lamp): find the series resistor and its power.',
    inputs: [I('Vs', 'Supply voltage Vs', 'V', 12), I('Vl', 'Load voltage needed', 'V', 5), I('Il', 'Load current', 'A', 0.05)],
    net: p => ['V1 in 0 DC ' + n(p.Vs), 'RD1 in a ' + n((p.Vs - p.Vl) / p.Il), 'RLOAD1 a 0 ' + n(p.Vl / p.Il)], an: () => OP, show: 'v(a) i(RD1)',
    formula: ['Rs = (Vs − Vload) / Iload', 'PRs = (Vs − Vload) × Iload', 'Rload = Vload / Iload'],
    out: [
      O('Rs', 'Dropping resistor Rs', 'Ω', p => (p.Vs - p.Vl) / p.Il, m => (m.v('in') - m.v('a')) / m.i('RD1'), '(Vs − Vload) / Iload'),
      O('Rstd', 'Nearest higher E12 value', 'Ω', (p, r) => stdUp(r.Rs), null, 'E12 ≥ Rs'),
      O('Pr', 'Power in Rs', 'W', p => (p.Vs - p.Vl) * p.Il, m => (m.v('in') - m.v('a')) * m.i('RD1'), '(Vs − Vload) × Iload'),
      O('Rl', 'Load resistance', 'Ω', p => p.Vl / p.Il, m => m.v('a') / m.i('RD1'), 'Vload / Iload'),
      O('Vl', 'Load voltage check', 'V', p => p.Vl, m => m.v('a'), 'Vload')
    ] });

  add({ id: 'pot', cat: 'LED, Zener & Diode', title: 'Potentiometer Divider', tags: 'potentiometer pot wiper volume control divider',
    desc: 'The wiper position splits the pot into two resistors. A load on the wiper pulls the output down.',
    inputs: [I('Vin', 'Input voltage Vin', 'V', 10), I('Rp', 'Pot total resistance', 'Ω', 10000), I('x', 'Wiper position (from ground end)', '%', 30, { min: 0.1, max: 99.9 }), I('RL', 'Load RL', 'Ω', 100000)],
    net: p => ['V1 in 0 DC ' + n(p.Vin), 'RPT1 in out ' + n(p.Rp * (1 - p.x / 100)), 'RPB1 out 0 ' + n(p.Rp * p.x / 100), 'RL out 0 ' + n(p.RL)], an: () => OP, show: 'v(out) i(RL)',
    formula: ['Rtop = Rp × (1 − x)    Rbottom = Rp × x', 'Vunloaded = Vin × x', 'Vout = Vin × (Rbottom ∥ RL) / (Rtop + Rbottom ∥ RL)'],
    out: [
      O('Vun', 'Unloaded output', 'V', p => p.Vin * p.x / 100, null, 'Vin × x'),
      O('Vout', 'Loaded output Vout', 'V', p => { const rb = par(p.Rp * p.x / 100, p.RL); return p.Vin * rb / (p.Rp * (1 - p.x / 100) + rb); }, m => m.v('out'), 'Vin × Rb∥RL / (Rt + Rb∥RL)'),
      O('err', 'Loading error', '%', (p, r) => (r.Vout - r.Vun) / r.Vun * 100, null, '(Vout − Vunloaded) / Vunloaded × 100'),
      O('P', 'Power in the pot', 'W', p => p.Vin * p.Vin / p.Rp, null, 'Vin² / Rp (unloaded)')
    ] });

  add({ id: 'diodeR', cat: 'LED, Zener & Diode', title: 'Diode + Resistor Current', tags: 'diode forward current silicon schottky vf bias',
    desc: 'A forward-biased diode in series with a resistor. The exact diode equation is solved; the quick 0.7 V estimate is shown for comparison.',
    inputs: [I('Vs', 'Supply voltage Vs', 'V', 5), I('R', 'Series resistor R', 'Ω', 1000), I('dt', 'Diode type', '', 'si', { type: 'select', options: dOpts })],
    net: p => { const d = DIODES[p.dt]; return ['V1 in 0 DC ' + n(p.Vs), 'R1 in a ' + n(p.R), 'D1 a 0 DM', '.model DM D(Is=' + d.Is.toExponential(3) + ' N=' + d.N + ')']; },
    an: () => OP, show: 'v(a) i(R1)',
    formula: ['Id = (Vs − Vd) / R', 'Vd = N × Vt × ln(Id / Is + 1)   (solved by iteration)', 'Quick estimate: Id ≈ (Vs − 0.7) / R'],
    out: [
      O('Id', 'Diode current Id', 'A', p => solveDiode(p.Vs, p.R, DIODES[p.dt].Is, DIODES[p.dt].N).I, m => m.i('R1'), '(Vs − Vd) / R', { tol: 0.03 }),
      O('Vd', 'Diode voltage Vd', 'V', p => solveDiode(p.Vs, p.R, DIODES[p.dt].Is, DIODES[p.dt].N).Vd, m => m.v('a'), 'N × Vt × ln(Id/Is + 1)', { tol: 0.03 }),
      O('Iq', 'Quick estimate (Vs − 0.7) / R', 'A', p => Math.max(p.Vs - 0.7, 0) / p.R, null, '(Vs − 0.7) / R'),
      O('Pd', 'Diode power', 'W', (p, r) => r.Id * r.Vd, m => m.i('R1') * m.v('a'), 'Id × Vd', { tol: 0.05 }),
      O('Pr', 'Resistor power', 'W', (p, r) => r.Id * r.Id * p.R, (m, p) => m.i('R1') * m.i('R1') * p.R, 'Id² × R', { tol: 0.05 })
    ] });

  /* =====================================================================================
     3. TRANSIENT: RC AND RL
     ===================================================================================== */
  add({ id: 'rcchg', cat: 'RC & RL Transient', title: 'RC Charging', tags: 'rc charge capacitor time constant tau transient',
    desc: 'A capacitor charges from 0 V through a resistor. The simulator runs a time-domain analysis.',
    inputs: [I('V', 'Source voltage V', 'V', 5), I('R', 'Resistance R', 'Ω', 1000), I('C', 'Capacitance C', 'F', 1e-6), I('t', 'Time t', 's', 0.002)],
    net: p => ['V1 in 0 DC ' + n(p.V), 'R1 in out ' + n(p.R), 'C1 out 0 ' + n(p.C) + ' IC=0'],
    an: p => tran(Math.max(5 * p.R * p.C, p.t * 1.05), true), show: 'v(out) i(R1)',
    formula: ['τ = R × C', 'Vc(t) = V × (1 − e^(−t/τ))', 'I(t) = (V / R) × e^(−t/τ)', 't(90 %) = τ × ln 10', 'E = ½ × C × Vc²'],
    out: [
      O('tau', 'Time constant τ', 's', p => p.R * p.C, null, 'R × C'),
      O('Vc', 'Capacitor voltage Vc(t)', 'V', (p, r) => p.V * (1 - Math.exp(-p.t / r.tau)), (m, p) => m.at('out', p.t), 'V × (1 − e^(−t/τ))', { tol: 0.02 }),
      O('It', 'Current I(t)', 'A', (p, r) => p.V / p.R * Math.exp(-p.t / r.tau), (m, p) => m.at('i(R1)', p.t), '(V/R) × e^(−t/τ)', { tol: 0.03 }),
      O('t90', 'Time to reach 90 %', 's', (p, r) => r.tau * Math.LN10, (m, p) => m.cross('out', 0.9 * p.V, 1), 'τ × ln 10', { tol: 0.03 }),
      O('t5', 'Settling time (5τ)', 's', (p, r) => 5 * r.tau, null, '5 × τ'),
      O('E', 'Energy stored at t', 'J', (p, r) => 0.5 * p.C * r.Vc * r.Vc, null, '½ × C × Vc²')
    ] });

  add({ id: 'rcdis', cat: 'RC & RL Transient', title: 'RC Discharging', tags: 'rc discharge capacitor decay time constant',
    desc: 'A charged capacitor discharges through a resistor.',
    inputs: [I('V0', 'Initial voltage V0', 'V', 10), I('R', 'Resistance R', 'Ω', 2200), I('C', 'Capacitance C', 'F', 1e-5), I('t', 'Time t', 's', 0.03)],
    net: p => ['C1 out 0 ' + n(p.C) + ' IC=' + n(p.V0), 'R1 out 0 ' + n(p.R)],
    an: p => tran(Math.max(5 * p.R * p.C, p.t * 1.05), true), show: 'v(out) i(R1)',
    formula: ['τ = R × C', 'Vc(t) = V0 × e^(−t/τ)', 'I(t) = Vc(t) / R', 't(10 %) = τ × ln 10', 'E lost = ½ × C × (V0² − Vc²)'],
    out: [
      O('tau', 'Time constant τ', 's', p => p.R * p.C, null, 'R × C'),
      O('Vc', 'Capacitor voltage Vc(t)', 'V', (p, r) => p.V0 * Math.exp(-p.t / r.tau), (m, p) => m.at('out', p.t), 'V0 × e^(−t/τ)', { tol: 0.02 }),
      O('It', 'Current I(t)', 'A', (p, r) => r.Vc / p.R, (m, p) => m.at('i(R1)', p.t), 'Vc / R', { tol: 0.03 }),
      O('t10', 'Time to fall to 10 %', 's', (p, r) => r.tau * Math.LN10, (m, p) => m.cross('out', 0.1 * p.V0, -1), 'τ × ln 10', { tol: 0.03 }),
      O('half', 'Half-life (to 50 %)', 's', (p, r) => r.tau * Math.LN2, (m, p) => m.cross('out', 0.5 * p.V0, -1), 'τ × ln 2', { tol: 0.03 }),
      O('E', 'Energy dissipated so far', 'J', (p, r) => 0.5 * p.C * (p.V0 * p.V0 - r.Vc * r.Vc), null, '½ × C × (V0² − Vc²)')
    ] });

  add({ id: 'rlrise', cat: 'RC & RL Transient', title: 'RL Current Rise', tags: 'rl inductor current rise time constant energy',
    desc: 'Current builds up in an inductor behind a resistor when a DC source is switched on.',
    inputs: [I('V', 'Source voltage V', 'V', 12), I('R', 'Resistance R', 'Ω', 100), I('L', 'Inductance L', 'H', 0.1), I('t', 'Time t', 's', 0.0005)],
    net: p => ['V1 in 0 DC ' + n(p.V), 'R1 in a ' + n(p.R), 'L1 a 0 ' + n(p.L) + ' IC=0'],
    an: p => tran(Math.max(5 * p.L / p.R, p.t * 1.05), true), show: 'i(L1) v(a)',
    formula: ['τ = L / R', 'I(t) = (V / R) × (1 − e^(−t/τ))', 'Ifinal = V / R', 'E = ½ × L × I²', 'VL(t) = V × e^(−t/τ)'],
    out: [
      O('tau', 'Time constant τ', 's', p => p.L / p.R, null, 'L / R'),
      O('It', 'Current I(t)', 'A', (p, r) => p.V / p.R * (1 - Math.exp(-p.t / r.tau)), (m, p) => m.at('i(L1)', p.t), '(V/R) × (1 − e^(−t/τ))', { tol: 0.02 }),
      O('If', 'Final current V/R', 'A', p => p.V / p.R, null, 'V / R'),
      O('VL', 'Inductor voltage VL(t)', 'V', (p, r) => p.V * Math.exp(-p.t / r.tau), (m, p) => m.at('a', p.t), 'V × e^(−t/τ)', { tol: 0.03 }),
      O('E', 'Energy in inductor', 'J', (p, r) => 0.5 * p.L * r.It * r.It, null, '½ × L × I²')
    ] });

  add({ id: 'rcdelay', cat: 'RC & RL Transient', title: 'RC Time Delay (Threshold)', tags: 'rc delay timer threshold time to reach voltage',
    desc: 'How long does an RC network take to reach a threshold voltage (for example, a logic input)?',
    inputs: [I('V', 'Supply voltage V', 'V', 5), I('R', 'Resistance R', 'Ω', 10000), I('C', 'Capacitance C', 'F', 1e-5), I('Vth', 'Threshold voltage', 'V', 3.3)],
    net: p => ['V1 in 0 DC ' + n(p.V), 'R1 in out ' + n(p.R), 'C1 out 0 ' + n(p.C) + ' IC=0'],
    an: p => tran(Math.max(5 * p.R * p.C, p.Vth < p.V ? -p.R * p.C * Math.log(1 - p.Vth / p.V) * 1.5 : 0), true), show: 'v(out)',
    formula: ['t = −R × C × ln(1 − Vth / V)', 'Vth must be lower than V', 'τ = R × C'],
    out: [
      O('tau', 'Time constant τ', 's', p => p.R * p.C, null, 'R × C'),
      O('td', 'Delay to threshold', 's', p => p.Vth < p.V ? -p.R * p.C * Math.log(1 - p.Vth / p.V) : NaN, (m, p) => m.cross('out', p.Vth, 1), '−R × C × ln(1 − Vth / V)', { tol: 0.03 }),
      O('n', 'Delay in time constants', 'τ', (p, r) => r.td / r.tau, null, 'td / τ'),
      O('Rn', 'R for 1 s delay (same C)', 'Ω', p => p.Vth < p.V ? 1 / (-p.C * Math.log(1 - p.Vth / p.V)) : NaN, null, '1 / (−C × ln(1 − Vth / V))')
    ] });

  /* =====================================================================================
     4. AC CIRCUITS
     ===================================================================================== */
  add({ id: 'xc', cat: 'AC Circuits', title: 'Capacitive Reactance', tags: 'capacitor reactance xc impedance current ac',
    desc: 'A sine source across a capacitor: reactance, current and reactive power.',
    inputs: [I('V', 'Source voltage (rms)', 'V', 10), I('f', 'Frequency f', 'Hz', 1000), I('C', 'Capacitance C', 'F', 1e-6)],
    net: p => ['V1 in 0 AC ' + n(p.V * SQ2), 'C1 in 0 ' + n(p.C)], an: p => acAround(p.f, [], 50, 1), show: 'v(in) i(V1)',
    formula: ['Xc = 1 / (2π f C)', 'I = V / Xc', 'Q = V × I  (var)', 'phase: current leads voltage by 90°'],
    out: [
      O('Xc', 'Reactance Xc', 'Ω', p => 1 / (W * p.f * p.C), (m, p) => m.mag('v(in)', p.f) / m.mag('i(V1)', p.f), '1 / (2π × f × C)'),
      O('I', 'Current (rms)', 'A', (p, r) => p.V / r.Xc, (m, p) => m.mag('i(V1)', p.f) / SQ2, 'V / Xc'),
      O('Q', 'Reactive power', 'var', (p, r) => p.V * r.I, (m, p) => m.mag('v(in)', p.f) * m.mag('i(V1)', p.f) / 2, 'V × I'),
      O('ph', 'Current phase vs voltage', '°', () => 90, (m, p) => m.zin(p.f).ph * -1, '+90°', { atol: 0.3 })
    ] });

  add({ id: 'xl', cat: 'AC Circuits', title: 'Inductive Reactance', tags: 'inductor reactance xl impedance current ac',
    desc: 'A sine source across an inductor: reactance, current and reactive power.',
    inputs: [I('V', 'Source voltage (rms)', 'V', 10), I('f', 'Frequency f', 'Hz', 1000), I('L', 'Inductance L', 'H', 0.01)],
    net: p => ['V1 in 0 AC ' + n(p.V * SQ2), 'L1 in x ' + n(p.L), 'RLW1 x 0 1m'], an: p => acAround(p.f, [], 50, 1), show: 'v(in) i(V1)',
    formula: ['XL = 2π f L', 'I = V / XL', 'Q = V × I  (var)', 'phase: current lags voltage by 90°'],
    out: [
      O('XL', 'Reactance XL', 'Ω', p => W * p.f * p.L, (m, p) => m.mag('v(in)', p.f) / m.mag('i(V1)', p.f), '2π × f × L'),
      O('I', 'Current (rms)', 'A', (p, r) => p.V / r.XL, (m, p) => m.mag('i(V1)', p.f) / SQ2, 'V / XL'),
      O('Q', 'Reactive power', 'var', (p, r) => p.V * r.I, (m, p) => m.mag('v(in)', p.f) * m.mag('i(V1)', p.f) / 2, 'V × I'),
      O('ph', 'Current phase vs voltage', '°', () => -90, (m, p) => -m.zin(p.f).ph, '−90°', { atol: 0.3 })
    ] });

  add({ id: 'zrl', cat: 'AC Circuits', title: 'Series RL Impedance', tags: 'rl impedance phase angle power factor series',
    desc: 'Resistor and inductor in series: impedance magnitude, phase angle and the voltage across each part.',
    inputs: [I('V', 'Source voltage (rms)', 'V', 10), I('f', 'Frequency f', 'Hz', 1000), I('R', 'Resistance R', 'Ω', 100), I('L', 'Inductance L', 'H', 0.01)],
    net: p => ['V1 in 0 AC ' + n(p.V * SQ2), 'R1 in a ' + n(p.R), 'L1 a 0 ' + n(p.L)], an: p => acAround(p.f, [], 50, 1), show: 'v(in) v(a) i(R1)',
    formula: ['XL = 2π f L', '|Z| = √(R² + XL²)', 'φ = atan(XL / R)', 'I = V / |Z|', 'PF = cos φ'],
    out: [
      O('XL', 'Inductive reactance XL', 'Ω', p => W * p.f * p.L, null, '2π × f × L'),
      O('Z', 'Impedance |Z|', 'Ω', (p, r) => Math.hypot(p.R, r.XL), (m, p) => m.zin(p.f).mag, '√(R² + XL²)'),
      O('ph', 'Phase angle φ', '°', (p, r) => deg(Math.atan2(r.XL, p.R)), (m, p) => m.zin(p.f).ph, 'atan(XL / R)', { atol: 0.2 }),
      O('I', 'Current (rms)', 'A', (p, r) => p.V / r.Z, (m, p) => m.mag('i(R1)', p.f) / SQ2, 'V / |Z|'),
      O('VR', 'Voltage across R (rms)', 'V', (p, r) => r.I * p.R, (m, p) => m.mag('i(R1)', p.f) * p.R / SQ2, 'I × R'),
      O('VL', 'Voltage across L (rms)', 'V', (p, r) => r.I * r.XL, (m, p) => m.mag('v(a)', p.f) / SQ2, 'I × XL'),
      O('PF', 'Power factor', '', (p, r) => Math.cos(r.ph * PI / 180), (m, p) => Math.cos(m.zin(p.f).ph * PI / 180), 'cos φ')
    ] });

  add({ id: 'zrc', cat: 'AC Circuits', title: 'Series RC Impedance', tags: 'rc impedance phase angle power factor series',
    desc: 'Resistor and capacitor in series: impedance magnitude, phase angle and the voltage across each part.',
    inputs: [I('V', 'Source voltage (rms)', 'V', 10), I('f', 'Frequency f', 'Hz', 1000), I('R', 'Resistance R', 'Ω', 100), I('C', 'Capacitance C', 'F', 1e-6)],
    net: p => ['V1 in 0 AC ' + n(p.V * SQ2), 'R1 in a ' + n(p.R), 'C1 a 0 ' + n(p.C)], an: p => acAround(p.f, [], 50, 1), show: 'v(in) v(a) i(R1)',
    formula: ['Xc = 1 / (2π f C)', '|Z| = √(R² + Xc²)', 'φ = −atan(Xc / R)', 'I = V / |Z|', 'PF = cos φ'],
    out: [
      O('Xc', 'Capacitive reactance Xc', 'Ω', p => 1 / (W * p.f * p.C), null, '1 / (2π × f × C)'),
      O('Z', 'Impedance |Z|', 'Ω', (p, r) => Math.hypot(p.R, r.Xc), (m, p) => m.zin(p.f).mag, '√(R² + Xc²)'),
      O('ph', 'Phase angle φ', '°', (p, r) => -deg(Math.atan2(r.Xc, p.R)), (m, p) => m.zin(p.f).ph, '−atan(Xc / R)', { atol: 0.2 }),
      O('I', 'Current (rms)', 'A', (p, r) => p.V / r.Z, (m, p) => m.mag('i(R1)', p.f) / SQ2, 'V / |Z|'),
      O('VR', 'Voltage across R (rms)', 'V', (p, r) => r.I * p.R, (m, p) => m.mag('i(R1)', p.f) * p.R / SQ2, 'I × R'),
      O('VC', 'Voltage across C (rms)', 'V', (p, r) => r.I * r.Xc, (m, p) => m.mag('v(a)', p.f) / SQ2, 'I × Xc'),
      O('PF', 'Power factor', '', (p, r) => Math.cos(r.ph * PI / 180), (m, p) => Math.cos(m.zin(p.f).ph * PI / 180), 'cos φ')
    ] });

  add({ id: 'zrlc', cat: 'AC Circuits', title: 'Series RLC Impedance & Resonance', tags: 'rlc series resonance impedance q factor bandwidth',
    desc: 'Series R, L and C: impedance and phase at your frequency, plus the resonant frequency, Q and bandwidth.',
    inputs: [I('V', 'Source voltage (rms)', 'V', 10), I('f', 'Frequency f', 'Hz', 1000), I('R', 'Resistance R', 'Ω', 10), I('L', 'Inductance L', 'H', 0.01), I('C', 'Capacitance C', 'F', 1e-6)],
    net: p => ['V1 in 0 AC ' + n(p.V * SQ2), 'R1 in a ' + n(p.R), 'L1 a b ' + n(p.L), 'C1 b 0 ' + n(p.C)],
    an: p => acAround(p.f, [1 / (W * Math.sqrt(p.L * p.C))], 200, 1), show: 'v(in) i(R1)',
    formula: ['X = 2πfL − 1 / (2πfC)', '|Z| = √(R² + X²)', 'φ = atan(X / R)', 'f0 = 1 / (2π√(LC))', 'Q = (1/R) × √(L/C)', 'BW = f0 / Q'],
    out: [
      O('X', 'Net reactance X', 'Ω', p => W * p.f * p.L - 1 / (W * p.f * p.C), null, '2πfL − 1/(2πfC)'),
      O('Z', 'Impedance |Z|', 'Ω', (p, r) => Math.hypot(p.R, r.X), (m, p) => m.zin(p.f).mag, '√(R² + X²)'),
      O('ph', 'Phase angle φ', '°', (p, r) => deg(Math.atan2(r.X, p.R)), (m, p) => m.zin(p.f).ph, 'atan(X / R)', { atol: 0.3 }),
      O('I', 'Current (rms)', 'A', (p, r) => p.V / r.Z, (m, p) => m.mag('i(R1)', p.f) / SQ2, 'V / |Z|'),
      O('f0', 'Resonant frequency f0', 'Hz', p => 1 / (W * Math.sqrt(p.L * p.C)), m => m.peak('i(R1)').f, '1 / (2π √(L × C))', { tol: 0.03 }),
      O('Q', 'Quality factor Q', '', (p, r) => Math.sqrt(p.L / p.C) / p.R, (m, p) => m.peak('i(R1)').f / m.bw('i(R1)').bw, '(1/R) × √(L/C)', { tol: 0.05 }),
      O('BW', 'Bandwidth', 'Hz', (p, r) => r.f0 / r.Q, m => m.bw('i(R1)').bw, 'f0 / Q', { tol: 0.05 })
    ] });

  add({ id: 'prlc', cat: 'AC Circuits', title: 'Parallel RLC Currents', tags: 'parallel rlc currents resonance anti-resonance',
    desc: 'R, L and C across one AC source: each branch current and the total current.',
    inputs: [I('V', 'Source voltage (rms)', 'V', 10), I('f', 'Frequency f', 'Hz', 1000), I('R', 'Resistance R', 'Ω', 1000), I('L', 'Inductance L', 'H', 0.01), I('C', 'Capacitance C', 'F', 1e-6)],
    net: p => ['V1 in 0 AC ' + n(p.V * SQ2), 'R1 in 0 ' + n(p.R), 'VIL in a DC 0', 'L1 a x ' + n(p.L), 'RLW1 x 0 1m', 'VIC in b DC 0', 'C1 b 0 ' + n(p.C)],
    an: p => acAround(p.f, [1 / (W * Math.sqrt(p.L * p.C))], 50, 1), show: 'i(R1) i(VIL) i(VIC) i(V1)',
    formula: ['IR = V / R', 'IL = V / (2π f L)', 'IC = V × 2π f C', 'Itotal = √(IR² + (IC − IL)²)', 'f0 = 1 / (2π√(LC))'],
    out: [
      O('IR', 'Resistor current IR (rms)', 'A', p => p.V / p.R, (m, p) => m.mag('i(R1)', p.f) / SQ2, 'V / R'),
      O('IL', 'Inductor current IL (rms)', 'A', p => p.V / (W * p.f * p.L), (m, p) => m.mag('i(VIL)', p.f) / SQ2, 'V / XL'),
      O('IC', 'Capacitor current IC (rms)', 'A', p => p.V * W * p.f * p.C, (m, p) => m.mag('i(VIC)', p.f) / SQ2, 'V × 2π f C'),
      O('It', 'Total current (rms)', 'A', (p, r) => Math.hypot(r.IR, r.IC - r.IL), (m, p) => m.mag('i(V1)', p.f) / SQ2, '√(IR² + (IC − IL)²)'),
      O('ph', 'Phase of total current', '°', (p, r) => deg(Math.atan2(r.IC - r.IL, r.IR)), (m, p) => -m.zin(p.f).ph, 'atan((IC − IL) / IR)', { atol: 0.3 }),
      O('f0', 'Resonant frequency f0', 'Hz', p => 1 / (W * Math.sqrt(p.L * p.C)), null, '1 / (2π √(L × C))')
    ] });

  add({ id: 'acpower', cat: 'AC Circuits', title: 'AC Power & Power Factor', tags: 'real reactive apparent power factor kw kva kvar',
    desc: 'An inductive load (R in series with L) on an AC supply: real, reactive and apparent power.',
    inputs: [I('V', 'Supply voltage (rms)', 'V', 230), I('f', 'Frequency f', 'Hz', 50), I('R', 'Load resistance R', 'Ω', 50), I('L', 'Load inductance L', 'H', 0.1)],
    net: p => ['V1 in 0 AC ' + n(p.V * SQ2), 'R1 in a ' + n(p.R), 'L1 a 0 ' + n(p.L)], an: p => acAround(p.f, [], 50, 1), show: 'v(in) i(R1)',
    formula: ['Z = √(R² + XL²)', 'I = V / Z', 'P = I² × R   (W)', 'Q = I² × XL   (var)', 'S = V × I   (VA)', 'PF = P / S = cos φ'],
    out: [
      O('Z', 'Impedance |Z|', 'Ω', p => Math.hypot(p.R, W * p.f * p.L), (m, p) => m.zin(p.f).mag, '√(R² + XL²)'),
      O('I', 'Current (rms)', 'A', (p, r) => p.V / r.Z, (m, p) => m.mag('i(R1)', p.f) / SQ2, 'V / |Z|'),
      O('P', 'Real power P', 'W', (p, r) => r.I * r.I * p.R, (m, p) => { const i = m.mag('i(R1)', p.f) / SQ2; return i * i * p.R; }, 'I² × R'),
      O('Q', 'Reactive power Q', 'var', (p, r) => r.I * r.I * W * p.f * p.L, (m, p) => { const i = m.mag('i(R1)', p.f) / SQ2; return i * i * Math.sqrt(Math.max(m.zin(p.f).mag ** 2 - p.R * p.R, 0)); }, 'I² × XL'),
      O('S', 'Apparent power S', 'VA', (p, r) => p.V * r.I, (m, p) => p.V * m.mag('i(R1)', p.f) / SQ2, 'V × I'),
      O('PF', 'Power factor', '', (p, r) => r.P / r.S, (m, p) => Math.cos(m.zin(p.f).ph * PI / 180), 'P / S')
    ] });

  add({ id: 'pfc', cat: 'AC Circuits', title: 'Power-Factor Correction Capacitor', tags: 'power factor correction capacitor kvar improve pf',
    desc: 'Size the parallel capacitor that raises a load\'s power factor to a target. The simulator checks the corrected circuit.',
    inputs: [I('V', 'Supply voltage (rms)', 'V', 230), I('f', 'Frequency f', 'Hz', 50), I('P', 'Real power P', 'W', 1000), I('pf1', 'Present power factor', '', 0.7, { max: 1 }), I('pf2', 'Target power factor', '', 0.95, { max: 1 })],
    net: p => { const Q1 = p.P * Math.tan(Math.acos(p.pf1)), Rl = p.V * p.V / p.P, Ll = p.V * p.V / (W * p.f * Q1), Cc = (p.P * (Math.tan(Math.acos(p.pf1)) - Math.tan(Math.acos(p.pf2)))) / (W * p.f * p.V * p.V);
      return ['V1 in 0 AC ' + n(p.V * SQ2), 'RLOAD1 in 0 ' + n(Rl), 'LLOAD1 in x ' + n(Ll), 'RLW1 x 0 1m', 'CCORR1 in 0 ' + n(Math.max(Cc, 1e-12))]; },
    an: p => acAround(p.f, [], 20, 1), show: 'v(in) i(V1)',
    formula: ['Q1 = P × tan(acos PF1)    Q2 = P × tan(acos PF2)', 'Qc = Q1 − Q2', 'C = Qc / (2π f V²)', 'I1 = P / (V × PF1)    I2 = P / (V × PF2)'],
    out: [
      O('Q1', 'Reactive power before', 'var', p => p.P * Math.tan(Math.acos(p.pf1)), null, 'P × tan(acos PF1)'),
      O('Qc', 'Capacitor reactive power Qc', 'var', p => p.P * (Math.tan(Math.acos(p.pf1)) - Math.tan(Math.acos(p.pf2))), null, 'P × (tan φ1 − tan φ2)'),
      O('C', 'Capacitor needed C', 'F', (p, r) => r.Qc / (W * p.f * p.V * p.V), null, 'Qc / (2π f V²)'),
      O('I1', 'Line current before', 'A', p => p.P / (p.V * p.pf1), null, 'P / (V × PF1)'),
      O('I2', 'Line current after', 'A', p => p.P / (p.V * p.pf2), (m, p) => m.mag('i(V1)', p.f) / SQ2, 'P / (V × PF2)', { tol: 0.02 }),
      O('pf', 'Power factor after (simulated)', '', p => p.pf2, (m, p) => Math.cos(m.zin(p.f).ph * PI / 180), 'target PF2', { tol: 0.02 })
    ] });

  add({ id: 'rms', cat: 'AC Circuits', title: 'Sine Wave: Peak, RMS & Average', tags: 'rms peak average sine waveform crest factor',
    desc: 'A sine source across a resistor. The simulator measures peak, peak-to-peak, RMS and average over whole cycles.',
    inputs: [I('Vp', 'Peak voltage Vp', 'V', 10), I('f', 'Frequency f', 'Hz', 1000), I('R', 'Load R', 'Ω', 1000)],
    net: p => ['V1 in 0 SIN(0 ' + n(p.Vp) + ' ' + n(p.f) + ')', 'R1 in 0 ' + n(p.R)], an: p => tran(4 / p.f, false), show: 'v(in) i(R1)',
    formula: ['Vrms = Vp / √2 = 0.7071 × Vp', 'Vavg (half-wave) = 2 × Vp / π', 'Vpp = 2 × Vp', 'P = Vrms² / R', 'Crest factor = Vp / Vrms = √2'],
    out: [
      O('Vrms', 'RMS voltage', 'V', p => p.Vp / SQ2, (m, p) => m.rms('in', 0, 4 / p.f), 'Vp / √2', { tol: 0.02 }),
      O('Vavg', 'Average of |v| (rectified)', 'V', p => 2 * p.Vp / PI, (m, p) => m.avgAbs('in', 0, 4 / p.f), '2 × Vp / π', { tol: 0.02 }),
      O('Vpp', 'Peak-to-peak', 'V', p => 2 * p.Vp, (m, p) => m.max('in', 0, 4 / p.f) - m.min('in', 0, 4 / p.f), '2 × Vp', { tol: 0.02 }),
      O('P', 'Average power in R', 'W', (p, r) => r.Vrms * r.Vrms / p.R, (m, p) => { const v = m.rms('in', 0, 4 / p.f); return v * v / p.R; }, 'Vrms² / R', { tol: 0.03 }),
      O('T', 'Period T', 's', p => 1 / p.f, null, '1 / f'),
      O('cf', 'Crest factor', '', () => SQ2, (m, p) => m.max('in', 0, 4 / p.f) / m.rms('in', 0, 4 / p.f), 'Vp / Vrms', { tol: 0.02 })
    ] });

  add({ id: 'xfmr', cat: 'AC Circuits', title: 'Transformer Turns Ratio', tags: 'transformer turns ratio primary secondary step-down step-up',
    desc: 'Two coupled inductors (k = 0.9999) form the transformer. Secondary voltage and currents follow the turns ratio.',
    inputs: [I('Vp', 'Primary voltage (rms)', 'V', 230), I('Np', 'Primary turns Np', '', 1000, { int: true }), I('Ns', 'Secondary turns Ns', '', 52, { int: true }), I('RL', 'Load RL', 'Ω', 10), I('f', 'Frequency f', 'Hz', 50)],
    net: p => { const Lp = 20, Ls = Lp * Math.pow(p.Ns / p.Np, 2); return ['V1 in 0 AC ' + n(p.Vp * SQ2), 'LP1 in x ' + n(Lp), 'RPW1 x 0 1m', 'LS1 out 0 ' + n(Ls), 'K1 LP1 LS1 0.9999', 'RL out 0 ' + n(p.RL)]; },
    an: p => acAround(p.f, [], 20, 1), show: 'v(in) v(out) i(V1) i(RL)',
    formula: ['Vs = Vp × Ns / Np', 'Is = Vs / RL', 'Ip = Is × Ns / Np', 'Pout = Vs × Is', 'Turns ratio a = Np / Ns'],
    out: [
      O('a', 'Turns ratio Np : Ns', '', p => p.Np / p.Ns, null, 'Np / Ns'),
      O('Vs', 'Secondary voltage Vs (rms)', 'V', p => p.Vp * p.Ns / p.Np, (m, p) => m.mag('v(out)', p.f) / SQ2, 'Vp × Ns / Np', { tol: 0.03 }),
      O('Is', 'Secondary current Is (rms)', 'A', (p, r) => r.Vs / p.RL, (m, p) => m.mag('i(RL)', p.f) / SQ2, 'Vs / RL', { tol: 0.03 }),
      O('Ip', 'Primary load current Ip (rms)', 'A', (p, r) => r.Is * p.Ns / p.Np, null, 'Is × Ns / Np'),
      O('Pout', 'Output power', 'W', (p, r) => r.Vs * r.Is, (m, p) => { const v = m.mag('v(out)', p.f) / SQ2, i = m.mag('i(RL)', p.f) / SQ2; return v * i; }, 'Vs × Is', { tol: 0.05 }),
      O('Rin', 'Load seen by the primary', 'Ω', (p, r) => p.RL * r.a * r.a, null, 'RL × a²')
    ] });

  add({ id: 'capdiv', cat: 'AC Circuits', title: 'Capacitive Voltage Divider', tags: 'capacitor divider series capacitors ac equivalent',
    desc: 'Two series capacitors divide an AC voltage; the smaller capacitor takes the larger share.',
    inputs: [I('V', 'Input voltage (rms)', 'V', 10), I('f', 'Frequency f', 'Hz', 1000), I('C1', 'C1 (top)', 'F', 1e-6), I('C2', 'C2 (bottom)', 'F', 2e-6)],
    net: p => ['V1 in 0 AC ' + n(p.V * SQ2), 'C1 in out ' + n(p.C1), 'C2 out 0 ' + n(p.C2), 'RB1 out 0 1G'], an: p => acAround(p.f, [], 20, 1), show: 'v(in) v(out)',
    formula: ['Ceq = C1 × C2 / (C1 + C2)', 'Vout = Vin × C1 / (C1 + C2)', 'Vc1 = Vin × C2 / (C1 + C2)', 'Ctotal(series) < smallest capacitor'],
    out: [
      O('Ceq', 'Series capacitance Ceq', 'F', p => p.C1 * p.C2 / (p.C1 + p.C2), null, 'C1 × C2 / (C1 + C2)'),
      O('Vout', 'Voltage across C2 (rms)', 'V', p => p.V * p.C1 / (p.C1 + p.C2), (m, p) => m.mag('v(out)', p.f) / SQ2, 'Vin × C1 / (C1 + C2)'),
      O('Vc1', 'Voltage across C1 (rms)', 'V', p => p.V * p.C2 / (p.C1 + p.C2), (m, p) => (m.mag('v(in)', p.f) - m.mag('v(out)', p.f)) / SQ2, 'Vin × C2 / (C1 + C2)'),
      O('I', 'Current (rms)', 'A', (p, r) => p.V * W * p.f * r.Ceq, (m, p) => m.mag('i(V1)', p.f) / SQ2, 'Vin × 2π f × Ceq')
    ] });

  /* =====================================================================================
     5. FILTERS AND FREQUENCY RESPONSE
     ===================================================================================== */
  add({ id: 'rclp', cat: 'Filters & Resonance', title: 'RC Low-Pass Filter', tags: 'rc low pass filter cutoff frequency bode',
    desc: 'A resistor and capacitor form a first-order low-pass filter: cut-off frequency and gain at a test frequency.',
    inputs: [I('R', 'Resistance R', 'Ω', 1591.5), I('C', 'Capacitance C', 'F', 1e-7), I('f', 'Test frequency f', 'Hz', 1000)],
    net: p => ['V1 in 0 DC 0 AC 1', 'R1 in out ' + n(p.R), 'C1 out 0 ' + n(p.C)], an: p => acAround(p.f, [1 / (W * p.R * p.C)], 100, 2), show: 'v(out)',
    formula: ['fc = 1 / (2π R C)', '|H| = 1 / √(1 + (f / fc)²)', 'Gain(dB) = 20 log10 |H|', 'φ = −atan(f / fc)', 'Rolloff: −20 dB per decade'],
    out: [
      O('fc', 'Cut-off frequency fc (−3 dB)', 'Hz', p => 1 / (W * p.R * p.C), m => m.cutoff('v(out)', 'lp'), '1 / (2π × R × C)', { tol: 0.02 }),
      O('H', 'Gain |H| at f', '', (p, r) => 1 / Math.sqrt(1 + Math.pow(p.f / r.fc, 2)), (m, p) => m.mag('v(out)', p.f), '1 / √(1 + (f/fc)²)'),
      O('dB', 'Gain at f', 'dB', (p, r) => dB(r.H), (m, p) => dB(m.mag('v(out)', p.f)), '20 × log10 |H|', { atol: 0.02 }),
      O('ph', 'Phase at f', '°', (p, r) => -deg(Math.atan(p.f / r.fc)), (m, p) => m.ph('v(out)', p.f), '−atan(f / fc)', { atol: 0.2 }),
      O('tau', 'Time constant τ', 's', p => p.R * p.C, null, 'R × C')
    ] });

  add({ id: 'rchp', cat: 'Filters & Resonance', title: 'RC High-Pass Filter', tags: 'rc high pass filter cutoff frequency bode coupling',
    desc: 'A series capacitor and a resistor to ground form a first-order high-pass filter.',
    inputs: [I('R', 'Resistance R', 'Ω', 1591.5), I('C', 'Capacitance C', 'F', 1e-7), I('f', 'Test frequency f', 'Hz', 1000)],
    net: p => ['V1 in 0 DC 0 AC 1', 'C1 in out ' + n(p.C), 'R1 out 0 ' + n(p.R)], an: p => acAround(p.f, [1 / (W * p.R * p.C)], 100, 2), show: 'v(out)',
    formula: ['fc = 1 / (2π R C)', '|H| = (f / fc) / √(1 + (f / fc)²)', 'φ = +90° − atan(f / fc)', 'Rolloff: +20 dB per decade below fc'],
    out: [
      O('fc', 'Cut-off frequency fc (−3 dB)', 'Hz', p => 1 / (W * p.R * p.C), m => m.cutoff('v(out)', 'hp'), '1 / (2π × R × C)', { tol: 0.02 }),
      O('H', 'Gain |H| at f', '', (p, r) => (p.f / r.fc) / Math.sqrt(1 + Math.pow(p.f / r.fc, 2)), (m, p) => m.mag('v(out)', p.f), '(f/fc) / √(1 + (f/fc)²)'),
      O('dB', 'Gain at f', 'dB', (p, r) => dB(r.H), (m, p) => dB(m.mag('v(out)', p.f)), '20 × log10 |H|', { atol: 0.02 }),
      O('ph', 'Phase at f', '°', (p, r) => 90 - deg(Math.atan(p.f / r.fc)), (m, p) => m.ph('v(out)', p.f), '90° − atan(f / fc)', { atol: 0.2 })
    ] });

  add({ id: 'rllp', cat: 'Filters & Resonance', title: 'RL Low-Pass Filter', tags: 'rl low pass filter cutoff inductor',
    desc: 'An inductor in series with the signal and a resistor to ground form a first-order low-pass filter.',
    inputs: [I('R', 'Resistance R', 'Ω', 100), I('L', 'Inductance L', 'H', 0.01), I('f', 'Test frequency f', 'Hz', 1000)],
    net: p => ['V1 in 0 DC 0 AC 1', 'L1 in out ' + n(p.L), 'R1 out 0 ' + n(p.R)], an: p => acAround(p.f, [p.R / (W * p.L)], 100, 2), show: 'v(out)',
    formula: ['fc = R / (2π L)', '|H| = 1 / √(1 + (f / fc)²)', 'φ = −atan(f / fc)', 'τ = L / R'],
    out: [
      O('fc', 'Cut-off frequency fc (−3 dB)', 'Hz', p => p.R / (W * p.L), m => m.cutoff('v(out)', 'lp'), 'R / (2π × L)', { tol: 0.02 }),
      O('H', 'Gain |H| at f', '', (p, r) => 1 / Math.sqrt(1 + Math.pow(p.f / r.fc, 2)), (m, p) => m.mag('v(out)', p.f), '1 / √(1 + (f/fc)²)'),
      O('dB', 'Gain at f', 'dB', (p, r) => dB(r.H), (m, p) => dB(m.mag('v(out)', p.f)), '20 × log10 |H|', { atol: 0.02 }),
      O('ph', 'Phase at f', '°', (p, r) => -deg(Math.atan(p.f / r.fc)), (m, p) => m.ph('v(out)', p.f), '−atan(f / fc)', { atol: 0.2 }),
      O('tau', 'Time constant τ', 's', p => p.L / p.R, null, 'L / R')
    ] });

  add({ id: 'rlhp', cat: 'Filters & Resonance', title: 'RL High-Pass Filter', tags: 'rl high pass filter cutoff inductor',
    desc: 'A series resistor with an inductor to ground form a first-order high-pass filter.',
    inputs: [I('R', 'Resistance R', 'Ω', 100), I('L', 'Inductance L', 'H', 0.01), I('f', 'Test frequency f', 'Hz', 1000)],
    net: p => ['V1 in 0 DC 0 AC 1', 'R1 in out ' + n(p.R), 'L1 out 0 ' + n(p.L)], an: p => acAround(p.f, [p.R / (W * p.L)], 100, 2), show: 'v(out)',
    formula: ['fc = R / (2π L)', '|H| = (f / fc) / √(1 + (f / fc)²)', 'φ = 90° − atan(f / fc)'],
    out: [
      O('fc', 'Cut-off frequency fc (−3 dB)', 'Hz', p => p.R / (W * p.L), m => m.cutoff('v(out)', 'hp'), 'R / (2π × L)', { tol: 0.02 }),
      O('H', 'Gain |H| at f', '', (p, r) => (p.f / r.fc) / Math.sqrt(1 + Math.pow(p.f / r.fc, 2)), (m, p) => m.mag('v(out)', p.f), '(f/fc) / √(1 + (f/fc)²)'),
      O('dB', 'Gain at f', 'dB', (p, r) => dB(r.H), (m, p) => dB(m.mag('v(out)', p.f)), '20 × log10 |H|', { atol: 0.02 }),
      O('ph', 'Phase at f', '°', (p, r) => 90 - deg(Math.atan(p.f / r.fc)), (m, p) => m.ph('v(out)', p.f), '90° − atan(f / fc)', { atol: 0.2 })
    ] });

  add({ id: 'rlcbp', cat: 'Filters & Resonance', title: 'Series RLC Band-Pass Filter', tags: 'band pass filter rlc resonance q bandwidth center frequency',
    desc: 'Output across R of a series RLC: centre frequency, Q, bandwidth and the two −3 dB frequencies.',
    inputs: [I('R', 'Resistance R', 'Ω', 10), I('L', 'Inductance L', 'H', 0.01), I('C', 'Capacitance C', 'F', 1e-6)],
    net: p => ['V1 in 0 DC 0 AC 1', 'L1 in a ' + n(p.L), 'C1 a b ' + n(p.C), 'R1 b 0 ' + n(p.R)],
    an: p => { const f0 = 1 / (W * Math.sqrt(p.L * p.C)); return { kind: 'ac', lo: f0 / 100, hi: f0 * 100, ppd: 200 }; }, show: 'v(b)',
    formula: ['f0 = 1 / (2π√(LC))', 'Q = (1/R) × √(L/C)', 'BW = R / (2π L) = f0 / Q', 'f1,2 = f0 × (√(1 + 1/4Q²) ∓ 1/2Q)', 'Gain at f0 = 1 (0 dB)'],
    out: [
      O('f0', 'Centre frequency f0', 'Hz', p => 1 / (W * Math.sqrt(p.L * p.C)), m => m.peak('v(b)').f, '1 / (2π √(L × C))', { tol: 0.02 }),
      O('Q', 'Quality factor Q', '', p => Math.sqrt(p.L / p.C) / p.R, (m, p, r) => m.peak('v(b)').f / m.bw('v(b)').bw, '(1/R) × √(L/C)', { tol: 0.05 }),
      O('BW', 'Bandwidth BW', 'Hz', p => p.R / (W * p.L), m => m.bw('v(b)').bw, 'R / (2π × L)', { tol: 0.05 }),
      O('f1', 'Lower −3 dB frequency', 'Hz', (p, r) => r.f0 * (Math.sqrt(1 + 1 / (4 * r.Q * r.Q)) - 1 / (2 * r.Q)), m => m.bw('v(b)').f1, 'f0 × (√(1+1/4Q²) − 1/2Q)', { tol: 0.04 }),
      O('f2', 'Upper −3 dB frequency', 'Hz', (p, r) => r.f0 * (Math.sqrt(1 + 1 / (4 * r.Q * r.Q)) + 1 / (2 * r.Q)), m => m.bw('v(b)').f2, 'f0 × (√(1+1/4Q²) + 1/2Q)', { tol: 0.04 }),
      O('Hp', 'Peak gain', '', () => 1, m => m.peak('v(b)').mag, '1', { tol: 0.02 })
    ] });

  add({ id: 'lclp', cat: 'Filters & Resonance', title: 'LC Low-Pass Filter (2nd order)', tags: 'lc low pass filter second order resonance q',
    desc: 'Series L and shunt C driving a load RL. Resonant frequency, Q and the exact gain at a test frequency.',
    inputs: [I('L', 'Inductance L', 'H', 0.001), I('C', 'Capacitance C', 'F', 1e-6), I('RL', 'Load RL', 'Ω', 50), I('f', 'Test frequency f', 'Hz', 2000)],
    net: p => ['V1 in 0 DC 0 AC 1', 'L1 in out ' + n(p.L), 'C1 out 0 ' + n(p.C), 'RL out 0 ' + n(p.RL)],
    an: p => acAround(p.f, [1 / (W * Math.sqrt(p.L * p.C))], 100, 1), show: 'v(out)',
    formula: ['f0 = 1 / (2π√(LC))', 'Z0 = √(L / C)', 'Q = RL / Z0', 'H(f) = 1 / (1 − ω²LC + jωL/RL)', 'Rolloff: −40 dB per decade'],
    out: [
      O('f0', 'Resonant frequency f0', 'Hz', p => 1 / (W * Math.sqrt(p.L * p.C)), null, '1 / (2π √(L × C))'),
      O('Z0', 'Characteristic impedance Z0', 'Ω', p => Math.sqrt(p.L / p.C), null, '√(L / C)'),
      O('Q', 'Quality factor Q', '', (p, r) => p.RL / r.Z0, null, 'RL / Z0'),
      O('Hf0', 'Gain at f0', '', (p, r) => r.Q, (m, p, r) => m.mag('v(out)', (1 / (W * Math.sqrt(p.L * p.C)))), 'Q', { tol: 0.03 }),
      O('H', 'Gain |H| at f', '', p => { const w = W * p.f; return 1 / Math.hypot(1 - w * w * p.L * p.C, w * p.L / p.RL); }, (m, p) => m.mag('v(out)', p.f), '1 / |1 − ω²LC + jωL/RL|'),
      O('dB', 'Gain at f', 'dB', (p, r) => dB(r.H), (m, p) => dB(m.mag('v(out)', p.f)), '20 × log10 |H|', { atol: 0.03 })
    ] });

  add({ id: 'actlp', cat: 'Filters & Resonance', title: 'Active Low-Pass Filter (op-amp)', tags: 'active filter op amp low pass inverting cutoff gain',
    desc: 'Inverting op-amp with a capacitor across the feedback resistor: DC gain −Rf/Rin and cut-off 1/(2π Rf Cf).',
    inputs: [I('Rin', 'Input resistor Rin', 'Ω', 1000), I('Rf', 'Feedback resistor Rf', 'Ω', 10000), I('Cf', 'Feedback capacitor Cf', 'F', 1.59e-8), I('f', 'Test frequency f', 'Hz', 1000)],
    net: p => ['V1 in 0 DC 0 AC 1', 'R1 in inv ' + n(p.Rin), 'RF1 inv out ' + n(p.Rf), 'CF1 inv out ' + n(p.Cf), 'E1 out 0 0 inv 100000'],
    an: p => acAround(p.f, [1 / (W * p.Rf * p.Cf)], 100, 2), show: 'v(out)',
    formula: ['DC gain = −Rf / Rin', 'fc = 1 / (2π Rf Cf)', '|H| = (Rf/Rin) / √(1 + (f/fc)²)', 'φ = 180° − atan(f / fc)'],
    out: [
      O('A0', 'DC gain magnitude Rf / Rin', '', p => p.Rf / p.Rin, (m, p) => m.mag('v(out)', m.fmin()), 'Rf / Rin', { tol: 0.02 }),
      O('fc', 'Cut-off frequency fc', 'Hz', p => 1 / (W * p.Rf * p.Cf), m => m.cutoff('v(out)', 'lp'), '1 / (2π × Rf × Cf)', { tol: 0.02 }),
      O('H', 'Gain |H| at f', '', (p, r) => r.A0 / Math.sqrt(1 + Math.pow(p.f / r.fc, 2)), (m, p) => m.mag('v(out)', p.f), 'A0 / √(1 + (f/fc)²)'),
      O('dB', 'Gain at f', 'dB', (p, r) => dB(r.H), (m, p) => dB(m.mag('v(out)', p.f)), '20 × log10 |H|', { atol: 0.03 })
    ] });

  add({ id: 'acthp', cat: 'Filters & Resonance', title: 'Active High-Pass Filter (op-amp)', tags: 'active filter op amp high pass inverting cutoff gain',
    desc: 'Inverting op-amp with a capacitor in series with the input resistor: pass-band gain −Rf/Rin and cut-off 1/(2π Rin Cin).',
    inputs: [I('Rin', 'Input resistor Rin', 'Ω', 1590), I('Rf', 'Feedback resistor Rf', 'Ω', 15900), I('Cin', 'Input capacitor Cin', 'F', 1e-7), I('f', 'Test frequency f', 'Hz', 1000)],
    net: p => ['V1 in 0 DC 0 AC 1', 'C1 in a ' + n(p.Cin), 'R1 a inv ' + n(p.Rin), 'RF1 inv out ' + n(p.Rf), 'E1 out 0 0 inv 100000'],
    an: p => acAround(p.f, [1 / (W * p.Rin * p.Cin)], 100, 2), show: 'v(out)',
    formula: ['Pass-band gain = −Rf / Rin', 'fc = 1 / (2π Rin Cin)', '|H| = (Rf/Rin) × (f/fc) / √(1 + (f/fc)²)'],
    out: [
      O('A0', 'Pass-band gain magnitude', '', p => p.Rf / p.Rin, (m, p) => m.mag('v(out)', m.fmax()), 'Rf / Rin', { tol: 0.03 }),
      O('fc', 'Cut-off frequency fc', 'Hz', p => 1 / (W * p.Rin * p.Cin), m => m.cutoff('v(out)', 'hp'), '1 / (2π × Rin × Cin)', { tol: 0.03 }),
      O('H', 'Gain |H| at f', '', (p, r) => r.A0 * (p.f / r.fc) / Math.sqrt(1 + Math.pow(p.f / r.fc, 2)), (m, p) => m.mag('v(out)', p.f), 'A0 × (f/fc) / √(1 + (f/fc)²)', { tol: 0.03 }),
      O('dB', 'Gain at f', 'dB', (p, r) => dB(r.H), (m, p) => dB(m.mag('v(out)', p.f)), '20 × log10 |H|', { atol: 0.05 })
    ] });

  add({ id: 'wien', cat: 'Filters & Resonance', title: 'Wien Bridge Network', tags: 'wien bridge oscillator frequency network gain one third',
    desc: 'The Wien network (equal R and C) peaks at f0 = 1/(2πRC) with a gain of exactly 1/3 and zero phase. An oscillator needs amplifier gain 3.',
    inputs: [I('R', 'Resistance R', 'Ω', 1591.5), I('C', 'Capacitance C', 'F', 1e-7)],
    net: p => ['V1 in 0 DC 0 AC 1', 'R1 in a ' + n(p.R), 'C1 a out ' + n(p.C), 'R2 out 0 ' + n(p.R), 'C2 out 0 ' + n(p.C)],
    an: p => { const f0 = 1 / (W * p.R * p.C); return { kind: 'ac', lo: f0 / 100, hi: f0 * 100, ppd: 200 }; }, show: 'v(out)',
    formula: ['f0 = 1 / (2π R C)', '|H(f0)| = 1/3', 'φ(f0) = 0°', 'Oscillation needs amplifier gain ≥ 3'],
    out: [
      O('f0', 'Oscillation frequency f0', 'Hz', p => 1 / (W * p.R * p.C), m => m.peak('v(out)').f, '1 / (2π × R × C)', { tol: 0.02 }),
      O('H', 'Peak gain', '', () => 1 / 3, m => m.peak('v(out)').mag, '1 / 3', { tol: 0.02 }),
      O('ph', 'Phase at f0', '°', () => 0, (m, p) => m.ph('v(out)', m.peak('v(out)').f), '0°', { atol: 0.5 }),
      O('Av', 'Amplifier gain needed', '', () => 3, null, '1 / |H|'),
      O('Rg', 'Feedback ratio Rf / Rg', '', () => 2, null, 'Av − 1')
    ] });

  /* =====================================================================================
     6. RECTIFIERS AND POWER SUPPLIES
     ===================================================================================== */
  add({ id: 'hwr', cat: 'Rectifiers & Power', title: 'Half-Wave Rectifier', tags: 'half wave rectifier average dc peak diode',
    desc: 'One diode and a load. Average (DC) and RMS output are measured over four whole cycles.',
    inputs: [I('Vp', 'AC peak voltage Vp', 'V', 10), I('f', 'Frequency f', 'Hz', 50), I('R', 'Load R', 'Ω', 1000)],
    net: p => ['V1 in 0 SIN(0 ' + n(p.Vp) + ' ' + n(p.f) + ')', 'D1 in out DX', 'R1 out 0 ' + n(p.R), '.model DX D(Is=1e-14 N=1)'],
    an: p => tran(4 / p.f, false), show: 'v(in) v(out)',
    formula: ['Vpk(out) = Vp − Vd', 'Vdc = Vpk / π', 'Vrms = Vpk / 2', 'Ripple factor = 1.21', 'PIV = Vp', 'Efficiency max = 40.6 %'],
    out: [
      O('Vd', 'Diode drop at peak Vd', 'V', p => solveDiode(p.Vp, p.R, 1e-14, 1).Vd, null, 'N × Vt × ln(Ipk/Is + 1)'),
      O('Vpk', 'Peak output Vpk', 'V', (p, r) => p.Vp - r.Vd, (m, p) => m.max('out', 0, 4 / p.f), 'Vp − Vd', { tol: 0.02 }),
      O('Vdc', 'DC (average) output Vdc', 'V', (p, r) => r.Vpk / PI, (m, p) => m.avg('out', 0, 4 / p.f), 'Vpk / π', { tol: 0.05 }),
      O('Vrms', 'RMS output', 'V', (p, r) => r.Vpk / 2, (m, p) => m.rms('out', 0, 4 / p.f), 'Vpk / 2', { tol: 0.05 }),
      O('Idc', 'DC load current', 'A', (p, r) => r.Vdc / p.R, (m, p) => m.avg('out', 0, 4 / p.f) / p.R, 'Vdc / R', { tol: 0.05 }),
      O('PIV', 'Peak inverse voltage (PIV)', 'V', p => p.Vp, (m, p) => m.max('in', 0, 4 / p.f) - m.min('out', 0, 4 / p.f), 'Vp', { tol: 0.03 })
    ] });

  add({ id: 'fwr', cat: 'Rectifiers & Power', title: 'Full-Wave Bridge Rectifier', tags: 'full wave bridge rectifier average dc peak diodes',
    desc: 'Four diodes make both half-cycles positive. The two conducting diodes drop about 1.3 V.',
    inputs: [I('Vp', 'AC peak voltage Vp', 'V', 10), I('f', 'Frequency f', 'Hz', 50), I('R', 'Load R', 'Ω', 1000)],
    net: p => ['V1 a b SIN(0 ' + n(p.Vp) + ' ' + n(p.f) + ')', 'RG1 b 0 1meg', 'D1 a p DX', 'D2 b p DX', 'D3 0 a DX', 'D4 0 b DX', 'R2 p 0 ' + n(p.R), '.model DX D(Is=1e-14 N=1)'],
    an: p => tran(4 / p.f, false), show: 'v(a) v(p)',
    formula: ['Vpk(out) = Vp − 2 × Vd', 'Vdc = 2 × Vpk / π', 'Vrms = Vpk / √2', 'Ripple factor = 0.482', 'Efficiency max = 81.2 %'],
    out: [
      O('Vd', 'One diode drop Vd', 'V', p => solveDiode(p.Vp - solveDiode(p.Vp, p.R, 1e-14, 1).Vd, p.R, 1e-14, 1).Vd, null, 'N × Vt × ln(Ipk/Is + 1)'),
      O('Vpk', 'Peak output Vpk', 'V', (p, r) => { let v = p.Vp - 2 * r.Vd; for (let k = 0; k < 20; k++) { v = p.Vp - 2 * (Vt * Math.log(v / p.R / 1e-14 + 1)); } return v; }, (m, p) => m.max('p', 0, 4 / p.f), 'Vp − 2 × Vd', { tol: 0.03 }),
      O('Vdc', 'DC (average) output Vdc', 'V', (p, r) => 2 * r.Vpk / PI, (m, p) => m.avg('p', 0, 4 / p.f), '2 × Vpk / π', { tol: 0.1 }),
      O('Vrms', 'RMS output', 'V', (p, r) => r.Vpk / SQ2, (m, p) => m.rms('p', 0, 4 / p.f), 'Vpk / √2', { tol: 0.06 }),
      O('Idc', 'DC load current', 'A', (p, r) => r.Vdc / p.R, (m, p) => m.avg('p', 0, 4 / p.f) / p.R, 'Vdc / R', { tol: 0.1 }),
      O('fr', 'Ripple frequency', 'Hz', p => 2 * p.f, null, '2 × f')
    ] });

  add({ id: 'fwrc', cat: 'Rectifiers & Power', title: 'Rectifier with Filter Capacitor', tags: 'filter capacitor ripple voltage power supply bridge smoothing',
    desc: 'Bridge rectifier plus reservoir capacitor. The ripple is measured in the last two cycles of a 10-cycle run.',
    inputs: [I('Vp', 'AC peak voltage Vp', 'V', 12), I('f', 'Frequency f', 'Hz', 50), I('R', 'Load R', 'Ω', 100), I('C', 'Filter capacitor C', 'F', 0.001)],
    net: p => ['V1 a b SIN(0 ' + n(p.Vp) + ' ' + n(p.f) + ')', 'RG1 b 0 1meg', 'D1 a p DX', 'D2 b p DX', 'D3 0 a DX', 'D4 0 b DX', 'C1 p 0 ' + n(p.C) + ' IC=0', 'R2 p 0 ' + n(p.R), '.model DX D(Is=1e-14 N=1)'],
    an: p => tran(10 / p.f, true), show: 'v(a) v(p)',
    formula: ['Vpk = Vp − 2 × Vd', 'Vripple(pp) ≈ Iload / (2 × f × C) ≈ Vpk / (2 f R C)', 'Vdc ≈ Vpk − Vripple / 2', 'r = Vripple / (2√3 × Vdc)'],
    out: [
      O('Vpk', 'Peak voltage on C', 'V', p => { let v = p.Vp - 1.3; for (let k = 0; k < 30; k++) v = p.Vp - 2 * Vt * Math.log(Math.max(v / p.R, 1e-9) * 4 / 1e-14 + 1); return v; }, (m, p) => m.max('p', 8 / p.f, 10 / p.f), 'Vp − 2 × Vd', { tol: 0.04 }),
      O('Vr', 'Ripple voltage (peak-to-peak)', 'V', (p, r) => r.Vpk / (2 * p.f * p.R * p.C), (m, p) => m.max('p', 8 / p.f, 10 / p.f) - m.min('p', 8 / p.f, 10 / p.f), 'Vpk / (2 × f × R × C)', { tol: 0.25 }),
      O('Vdc', 'DC output Vdc', 'V', (p, r) => r.Vpk - r.Vr / 2, (m, p) => m.avg('p', 8 / p.f, 10 / p.f), 'Vpk − Vr / 2', { tol: 0.05 }),
      O('r', 'Ripple factor', '%', (p, r) => r.Vr / (2 * Math.sqrt(3) * r.Vdc) * 100, null, 'Vr / (2√3 × Vdc) × 100'),
      O('Idc', 'DC load current', 'A', (p, r) => r.Vdc / p.R, (m, p) => m.avg('p', 8 / p.f, 10 / p.f) / p.R, 'Vdc / R', { tol: 0.05 }),
      O('Cn', 'C for 5 % ripple (pp / Vdc)', 'F', (p, r) => 1 / (2 * p.f * p.R * 0.05) * (r.Vpk / r.Vdc), null, 'Vpk / (2 f R × 0.05 × Vdc)')
    ] });

  add({ id: 'clip', cat: 'Rectifiers & Power', title: 'Biased Diode Clipper', tags: 'clipper limiter diode bias clipping waveform',
    desc: 'A series resistor and a diode to a bias voltage clip the positive peaks at Vbias + Vd.',
    inputs: [I('Vp', 'AC peak voltage Vp', 'V', 5), I('Vb', 'Bias voltage Vbias', 'V', 2), I('f', 'Frequency f', 'Hz', 1000), I('R', 'Series resistor R', 'Ω', 1000)],
    net: p => ['V1 in 0 SIN(0 ' + n(p.Vp) + ' ' + n(p.f) + ')', 'R1 in out ' + n(p.R), 'D1 out b DX', 'VB1 b 0 DC ' + n(p.Vb), '.model DX D(Is=1e-14 N=1)'],
    an: p => tran(4 / p.f, false), show: 'v(in) v(out)',
    formula: ['Positive clip level = Vbias + Vd', 'Negative peak passes: Vmin = −Vp (no load)', 'Vd = N × Vt × ln(Id / Is + 1)'],
    out: [
      O('Vd', 'Diode drop at the peak', 'V', p => p.Vp > p.Vb ? solveDiode(p.Vp - p.Vb, p.R, 1e-14, 1).Vd : 0, null, 'N × Vt × ln(Id/Is + 1)'),
      O('Vmax', 'Clipped positive peak', 'V', (p, r) => p.Vp > p.Vb + r.Vd ? p.Vb + r.Vd : p.Vp, (m, p) => m.max('out', 0, 4 / p.f), 'Vbias + Vd', { tol: 0.02 }),
      O('Vmin', 'Negative peak', 'V', p => -p.Vp, (m, p) => m.min('out', 0, 4 / p.f), '−Vp', { tol: 0.02 }),
      O('Vpp', 'Output peak-to-peak', 'V', (p, r) => r.Vmax - r.Vmin, (m, p) => m.max('out', 0, 4 / p.f) - m.min('out', 0, 4 / p.f), 'Vmax − Vmin', { tol: 0.02 }),
      O('Ipk', 'Peak diode current', 'A', (p, r) => Math.max(p.Vp - r.Vmax, 0) / p.R, null, '(Vp − Vmax) / R')
    ] });

  add({ id: 'dbl', cat: 'Rectifiers & Power', title: 'Voltage Doubler', tags: 'voltage doubler greinacher multiplier dc',
    desc: 'Two diodes and two capacitors charge the output to about twice the peak input (less two diode drops).',
    inputs: [I('Vp', 'AC peak voltage Vp', 'V', 5), I('f', 'Frequency f', 'Hz', 1000), I('C', 'Capacitors C1 = C2', 'F', 1e-5), I('RL', 'Load RL', 'Ω', 100000)],
    net: p => ['V1 in 0 SIN(0 ' + n(p.Vp) + ' ' + n(p.f) + ')', 'C1 in a ' + n(p.C) + ' IC=0', 'D1 0 a DX', 'D2 a out DX', 'C2 out 0 ' + n(p.C) + ' IC=0', 'RL out 0 ' + n(p.RL), '.model DX D(Is=1e-14 N=1)'],
    an: p => tran(40 / p.f, true), show: 'v(in) v(out)',
    formula: ['Vout(no load) = 2 × (Vp − Vd)', 'Vdc ≈ Vout − Iload / (f × C)', 'Output = 2 × Vp − 2 Vd', 'PIV per diode ≈ 2 × Vp'],
    out: [
      O('Vid', 'Ideal output 2 × Vp', 'V', p => 2 * p.Vp, null, '2 × Vp'),
      O('Vout', 'Output (no load, 2 × (Vp − Vd))', 'V', p => 2 * (p.Vp - 0.55), (m, p) => m.avg('out', 30 / p.f, 40 / p.f), '2 × (Vp − Vd)', { tol: 0.12 }),
      O('IL', 'Load current', 'A', (p, r) => r.Vout / p.RL, (m, p) => m.avg('out', 30 / p.f, 40 / p.f) / p.RL, 'Vout / RL', { tol: 0.12 }),
      O('PIV', 'Diode PIV', 'V', p => 2 * p.Vp, null, '2 × Vp')
    ] });

  /* =====================================================================================
     7. TRANSISTORS
     ===================================================================================== */
  add({ id: 'bjtfix', cat: 'Transistors', title: 'BJT Fixed-Bias Q-Point', tags: 'bjt transistor bias q point fixed base resistor npn',
    desc: 'NPN transistor biased through one base resistor. The Q-point is solved with the exponential Vbe law, as the simulator model does.',
    inputs: [I('Vcc', 'Supply Vcc', 'V', 12), I('Rb', 'Base resistor Rb', 'Ω', 470000), I('Rc', 'Collector resistor Rc', 'Ω', 2200), I('beta', 'Current gain β (Bf)', '', 100)],
    net: p => ['Vcc vcc 0 DC ' + n(p.Vcc), 'RB1 vcc b ' + n(p.Rb), 'RC1 vcc c ' + n(p.Rc), 'Q1 c b 0 QN', '.model QN NPN(Is=1e-14 Bf=' + n(p.beta) + ')'],
    an: () => OP, show: 'v(b) v(c) i(RB1) i(RC1)',
    formula: ['Ib = (Vcc − Vbe) / Rb', 'Ic = β × Ib', 'Vce = Vcc − Ic × Rc', 'Saturated if Vce < 0.2 V', 'P = Vce × Ic'],
    out: [
      O('Vbe', 'Base-emitter voltage Vbe', 'V', p => bjtBias(p.Vcc, p.Rb, 0, p.beta).Vbe, m => m.v('b'), 'Vt × ln(Ic/Is + 1)', { tol: 0.03 }),
      O('Ib', 'Base current Ib', 'A', p => bjtBias(p.Vcc, p.Rb, 0, p.beta).Ib, m => m.i('RB1'), '(Vcc − Vbe) / Rb', { tol: 0.02 }),
      O('Ic', 'Collector current Ic', 'A', (p, r) => p.beta * r.Ib, m => m.i('RC1'), 'β × Ib', { tol: 0.03 }),
      O('Vce', 'Collector-emitter voltage Vce', 'V', (p, r) => p.Vcc - r.Ic * p.Rc, m => m.v('c'), 'Vcc − Ic × Rc', { tol: 0.03 }),
      O('P', 'Transistor power', 'W', (p, r) => r.Vce * r.Ic, m => m.v('c') * m.i('RC1'), 'Vce × Ic', { tol: 0.05 })
    ] });

  add({ id: 'bjtvd', cat: 'Transistors', title: 'BJT Voltage-Divider Bias', tags: 'bjt voltage divider bias stable q point emitter resistor',
    desc: 'The popular four-resistor bias network. The Q-point barely depends on β.',
    inputs: [I('Vcc', 'Supply Vcc', 'V', 12), I('R1', 'R1 (top)', 'Ω', 47000), I('R2', 'R2 (bottom)', 'Ω', 10000), I('Rc', 'Collector resistor Rc', 'Ω', 2200), I('Re', 'Emitter resistor Re', 'Ω', 1000), I('beta', 'Current gain β (Bf)', '', 200)],
    net: p => ['Vcc vcc 0 DC ' + n(p.Vcc), 'R1 vcc b ' + n(p.R1), 'R2 b 0 ' + n(p.R2), 'RC1 vcc c ' + n(p.Rc), 'RE1 e 0 ' + n(p.Re), 'Q1 c b e QN', '.model QN NPN(Is=1e-14 Bf=' + n(p.beta) + ')'],
    an: () => OP, show: 'v(b) v(e) v(c) i(RC1)',
    formula: ['Vth = Vcc × R2 / (R1 + R2)    Rth = R1 ∥ R2', 'Ib = (Vth − Vbe) / (Rth + (β+1) × Re)', 'Ic = β × Ib    Ie = Ic + Ib', 'Vce = Vcc − Ic × Rc − Ie × Re'],
    out: [
      O('Vth', 'Thevenin base voltage', 'V', p => p.Vcc * p.R2 / (p.R1 + p.R2), null, 'Vcc × R2 / (R1 + R2)'),
      O('Ic', 'Collector current Ic', 'A', p => bjtBias(p.Vcc * p.R2 / (p.R1 + p.R2), par(p.R1, p.R2), p.Re, p.beta).Ic, m => m.i('RC1'), 'β × Ib', { tol: 0.03 }),
      O('Ib', 'Base current Ib', 'A', (p, r) => r.Ic / p.beta, (m, p) => m.i('RC1') / p.beta, 'Ic / β', { tol: 0.03 }),
      O('Vb', 'Base voltage Vb', 'V', (p, r) => r.Vth - r.Ib * par(p.R1, p.R2), m => m.v('b'), 'Vth − Ib × Rth', { tol: 0.02 }),
      O('Ve', 'Emitter voltage Ve', 'V', (p, r) => (r.Ic + r.Ib) * p.Re, m => m.v('e'), 'Ie × Re', { tol: 0.03 }),
      O('Vc', 'Collector voltage Vc', 'V', (p, r) => p.Vcc - r.Ic * p.Rc, m => m.v('c'), 'Vcc − Ic × Rc', { tol: 0.03 }),
      O('Vce', 'Collector-emitter voltage Vce', 'V', (p, r) => r.Vc - r.Ve, m => m.v('c') - m.v('e'), 'Vc − Ve', { tol: 0.03 })
    ] });

  add({ id: 'bjtsw', cat: 'Transistors', title: 'BJT as a Switch', tags: 'bjt switch saturation base resistor relay led driver',
    desc: 'Drive a load (LED, relay coil, lamp) with an NPN switch. Check that the base current drives it into saturation.',
    inputs: [I('Vcc', 'Supply Vcc', 'V', 5), I('Rc', 'Load resistance Rc', 'Ω', 330), I('Vin', 'Input high voltage', 'V', 5), I('Rb', 'Base resistor Rb', 'Ω', 4700), I('beta', 'Current gain β (Bf)', '', 100)],
    net: p => ['Vcc vcc 0 DC ' + n(p.Vcc), 'VIN1 in 0 DC ' + n(p.Vin), 'RB1 in b ' + n(p.Rb), 'RC1 vcc c ' + n(p.Rc), 'Q1 c b 0 QN', '.model QN NPN(Is=1e-14 Bf=' + n(p.beta) + ')'],
    an: () => OP, show: 'v(b) v(c) i(RB1) i(RC1)',
    formula: ['Ib = (Vin − 0.7) / Rb', 'Ic(sat) = (Vcc − 0.2) / Rc', 'Saturated if β × Ib ≥ Ic(sat)', 'Rb(max) = (Vin − 0.7) × β / (Ic(sat) × 2)   (forced β = β/2)'],
    out: [
      O('Ib', 'Base current Ib', 'A', p => (p.Vin - 0.7) / p.Rb, m => m.i('RB1'), '(Vin − 0.7) / Rb', { tol: 0.06 }),
      O('Ics', 'Collector current if saturated', 'A', p => (p.Vcc - 0.2) / p.Rc, null, '(Vcc − 0.2) / Rc'),
      O('sat', 'Saturated? (1 = yes)', '', (p, r) => (p.beta * r.Ib >= r.Ics) ? 1 : 0, (m, p) => (m.v('c') < 0.4) ? 1 : 0, 'β × Ib ≥ Ic(sat)', { int: true }),
      O('Ic', 'Collector current Ic', 'A', (p, r) => Math.min(p.beta * r.Ib, r.Ics), m => m.i('RC1'), 'min(β × Ib, Ic(sat))', { tol: 0.1 }),
      O('Vce', 'Collector-emitter voltage Vce', 'V', (p, r) => p.Vcc - r.Ic * p.Rc, m => m.v('c'), 'Vcc − Ic × Rc', { tol: 0.1, atol: 0.15 }),
      O('Rbm', 'Largest Rb for hard saturation', 'Ω', (p, r) => (p.Vin - 0.7) * p.beta / (r.Ics * 2), null, '(Vin − 0.7) × β / (2 × Ic(sat))')
    ] });

  add({ id: 'ef', cat: 'Transistors', title: 'Emitter Follower (Common Collector)', tags: 'emitter follower common collector buffer bjt dc bias',
    desc: 'The emitter follows the base about 0.65 V lower. Biased from a divider; Vcc to the collector.',
    inputs: [I('Vcc', 'Supply Vcc', 'V', 12), I('R1', 'R1 (top)', 'Ω', 100000), I('R2', 'R2 (bottom)', 'Ω', 100000), I('Re', 'Emitter resistor Re', 'Ω', 1000), I('beta', 'Current gain β (Bf)', '', 100)],
    net: p => ['Vcc vcc 0 DC ' + n(p.Vcc), 'R1 vcc b ' + n(p.R1), 'R2 b 0 ' + n(p.R2), 'Q1 vcc b e QN', 'RE1 e 0 ' + n(p.Re), '.model QN NPN(Is=1e-14 Bf=' + n(p.beta) + ')'],
    an: () => OP, show: 'v(b) v(e) i(RE1)',
    formula: ['Vth = Vcc × R2 / (R1 + R2)    Rth = R1 ∥ R2', 'Ib = (Vth − Vbe) / (Rth + (β+1) × Re)', 'Ve = (β + 1) × Ib × Re', 'Vce = Vcc − Ve', 'Av ≈ 1'],
    out: [
      O('Ie', 'Emitter current Ie', 'A', p => bjtBias(p.Vcc * p.R2 / (p.R1 + p.R2), par(p.R1, p.R2), p.Re, p.beta).Ie, m => m.i('RE1'), '(β+1) × Ib', { tol: 0.03 }),
      O('Vb', 'Base voltage Vb', 'V', (p, r) => { const b = bjtBias(p.Vcc * p.R2 / (p.R1 + p.R2), par(p.R1, p.R2), p.Re, p.beta); return p.Vcc * p.R2 / (p.R1 + p.R2) - b.Ib * par(p.R1, p.R2); }, m => m.v('b'), 'Vth − Ib × Rth', { tol: 0.02 }),
      O('Ve', 'Emitter voltage Ve', 'V', (p, r) => r.Ie * p.Re, m => m.v('e'), 'Ie × Re', { tol: 0.03 }),
      O('Vbe', 'Vb − Ve', 'V', (p, r) => r.Vb - r.Ve, m => m.v('b') - m.v('e'), 'Vb − Ve', { tol: 0.04 }),
      O('Vce', 'Collector-emitter voltage', 'V', (p, r) => p.Vcc - r.Ve, m => m.v('vcc') - m.v('e'), 'Vcc − Ve', { tol: 0.03 })
    ] });

  add({ id: 'ce', cat: 'Transistors', title: 'Common-Emitter Amplifier Gain', tags: 'common emitter amplifier gain gm bypass small signal ac',
    desc: 'Mid-band voltage gain of a voltage-divider-biased stage with a bypassed emitter: Av = −gm × (Rc ∥ RL).',
    inputs: [I('Vcc', 'Supply Vcc', 'V', 12), I('R1', 'R1 (top)', 'Ω', 47000), I('R2', 'R2 (bottom)', 'Ω', 10000), I('Rc', 'Collector resistor Rc', 'Ω', 2200), I('Re', 'Emitter resistor Re', 'Ω', 1000), I('RL', 'Load RL', 'Ω', 10000), I('beta', 'Current gain β (Bf)', '', 200)],
    net: p => ['Vcc vcc 0 DC ' + n(p.Vcc), 'Vin in 0 DC 0 AC 1', 'CIN1 in b 100u', 'R1 vcc b ' + n(p.R1), 'R2 b 0 ' + n(p.R2), 'RC1 vcc c ' + n(p.Rc), 'RE1 e 0 ' + n(p.Re), 'CE1 e 0 1000u', 'Q1 c b e QN', 'COUT1 c out 100u', 'RL out 0 ' + n(p.RL), '.model QN NPN(Is=1e-14 Bf=' + n(p.beta) + ')'],
    an: () => ({ kind: 'ac', lo: 10, hi: 1e5, ppd: 20 }), show: 'v(in) v(out) v(c)',
    formula: ['Ic from the bias network (see BJT voltage-divider bias)', 'gm = Ic / Vt   (Vt = 25.85 mV)', 'Av = −gm × (Rc ∥ RL)', 'Gain(dB) = 20 log10 |Av|'],
    out: [
      O('Ic', 'DC collector current Ic', 'A', p => bjtBias(p.Vcc * p.R2 / (p.R1 + p.R2), par(p.R1, p.R2), p.Re, p.beta).Ic, m => m.i('RC1'), 'from bias network', { tol: 0.03 }),
      O('gm', 'Transconductance gm', 'S', (p, r) => r.Ic / Vt, null, 'Ic / Vt'),
      O('Av', 'Voltage gain magnitude |Av|', '', (p, r) => r.gm * par(p.Rc, p.RL), m => m.mag('v(out)', 10000), 'gm × (Rc ∥ RL)', { tol: 0.04 }),
      O('dB', 'Gain', 'dB', (p, r) => dB(r.Av), m => dB(m.mag('v(out)', 10000)), '20 × log10 |Av|', { atol: 0.4 }),
      O('ph', 'Phase (inverting)', '°', () => 180, m => Math.abs(m.ph('v(out)', 10000)), '180°', { atol: 3 })
    ] });

  add({ id: 'nmos', cat: 'Transistors', title: 'NMOS Common-Source Bias', tags: 'mosfet nmos bias drain current vds transconductance square law',
    desc: 'NMOS with a fixed gate voltage and a drain resistor (λ = 0, level-1 model). The region is found automatically.',
    inputs: [I('Vdd', 'Supply Vdd', 'V', 10), I('Vgs', 'Gate voltage Vgs', 'V', 3), I('Rd', 'Drain resistor Rd', 'Ω', 2200), I('Vto', 'Threshold Vto', 'V', 1), I('Kp', 'Kp (μnCox)', 'A/V²', 1e-4), I('WL', 'W / L', '', 10)],
    net: p => ['Vdd vdd 0 DC ' + n(p.Vdd), 'Vg g 0 DC ' + n(p.Vgs), 'RD1 vdd d ' + n(p.Rd), 'M1 d g 0 0 NM W=' + n(p.WL * 1e-6) + ' L=1u', '.model NM NMOS(Vto=' + n(p.Vto) + ' Kp=' + n(p.Kp) + ' Lambda=0)'],
    an: () => OP, show: 'v(d) i(RD1)',
    formula: ['Vov = Vgs − Vto', 'Saturation: Id = ½ × Kp × (W/L) × Vov²', 'Vds = Vdd − Id × Rd (saturation if Vds ≥ Vov)', 'Triode: Id = Kp (W/L) (Vov Vds − Vds²/2)', 'gm = Kp × (W/L) × Vov'],
    out: [
      O('Vov', 'Overdrive Vov = Vgs − Vto', 'V', p => p.Vgs - p.Vto, null, 'Vgs − Vto'),
      O('Id', 'Drain current Id', 'A', p => nmos(p.Vgs, p.Vto, p.Kp * p.WL, p.Vdd, p.Rd).Id, m => m.i('RD1'), '½ × Kp × (W/L) × Vov²', { tol: 0.03 }),
      O('Vds', 'Drain-source voltage Vds', 'V', p => nmos(p.Vgs, p.Vto, p.Kp * p.WL, p.Vdd, p.Rd).Vds, m => m.v('d'), 'Vdd − Id × Rd', { tol: 0.03 }),
      O('reg', 'Region (1 = sat, 0 = triode)', '', p => nmos(p.Vgs, p.Vto, p.Kp * p.WL, p.Vdd, p.Rd).region === 'saturation' ? 1 : 0, (m, p) => (m.v('d') >= p.Vgs - p.Vto) ? 1 : 0, 'Vds ≥ Vov', { int: true }),
      O('gm', 'Transconductance gm', 'S', p => Math.max(p.Kp * p.WL * (p.Vgs - p.Vto), 0), null, 'Kp × (W/L) × Vov')
    ] });

  /* =====================================================================================
     8. OP-AMP CIRCUITS
     ===================================================================================== */
  add({ id: 'inv', cat: 'Op-Amp Circuits', title: 'Inverting Amplifier', tags: 'op amp inverting amplifier gain virtual ground',
    desc: 'Gain = −Rf / Rin. The inverting input is a virtual ground, so the input resistance equals Rin.',
    inputs: [I('Vin', 'Input voltage Vin', 'V', 0.5, { neg: true }), I('Rin', 'Input resistor Rin', 'Ω', 1000), I('Rf', 'Feedback resistor Rf', 'Ω', 10000)],
    net: p => ['V1 in 0 DC ' + n(p.Vin), 'R1 in inv ' + n(p.Rin), 'RF1 inv out ' + n(p.Rf), 'E1 out 0 0 inv 100000'], an: () => OP, show: 'v(in) v(inv) v(out)',
    formula: ['Av = −Rf / Rin', 'Vout = Av × Vin', 'Iin = Vin / Rin', 'Zin = Rin', 'Gain(dB) = 20 log10 |Av|'],
    out: [
      O('Av', 'Voltage gain Av', '', p => -p.Rf / p.Rin, m => m.v('out') / m.v('in'), '−Rf / Rin', { tol: 0.01 }),
      O('Vout', 'Output voltage Vout', 'V', (p, r) => r.Av * p.Vin, m => m.v('out'), 'Av × Vin', { tol: 0.01 }),
      O('Iin', 'Input current', 'A', p => p.Vin / p.Rin, m => m.i('R1'), 'Vin / Rin', { tol: 0.01 }),
      O('dB', 'Gain', 'dB', (p, r) => dB(Math.abs(r.Av)), m => dB(Math.abs(m.v('out') / m.v('in'))), '20 × log10 |Av|', { atol: 0.02 }),
      O('Vinv', 'Virtual ground voltage', 'V', () => 0, m => m.v('inv'), '≈ 0', { atol: 1e-4 })
    ] });

  add({ id: 'noninv', cat: 'Op-Amp Circuits', title: 'Non-Inverting Amplifier', tags: 'op amp non inverting amplifier gain',
    desc: 'Gain = 1 + Rf / Rg. Very high input resistance.',
    inputs: [I('Vin', 'Input voltage Vin', 'V', 0.5, { neg: true }), I('Rf', 'Feedback resistor Rf', 'Ω', 9000), I('Rg', 'Ground resistor Rg', 'Ω', 1000)],
    net: p => ['V1 in 0 DC ' + n(p.Vin), 'RF1 out inv ' + n(p.Rf), 'RG1 inv 0 ' + n(p.Rg), 'E1 out 0 in inv 100000'], an: () => OP, show: 'v(in) v(inv) v(out)',
    formula: ['Av = 1 + Rf / Rg', 'Vout = Av × Vin', 'Feedback fraction β = Rg / (Rf + Rg)', 'Gain(dB) = 20 log10 |Av|'],
    out: [
      O('Av', 'Voltage gain Av', '', p => 1 + p.Rf / p.Rg, m => m.v('out') / m.v('in'), '1 + Rf / Rg', { tol: 0.01 }),
      O('Vout', 'Output voltage Vout', 'V', (p, r) => r.Av * p.Vin, m => m.v('out'), 'Av × Vin', { tol: 0.01 }),
      O('beta', 'Feedback fraction', '', p => p.Rg / (p.Rf + p.Rg), m => m.v('inv') / m.v('out'), 'Rg / (Rf + Rg)', { tol: 0.01 }),
      O('dB', 'Gain', 'dB', (p, r) => dB(Math.abs(r.Av)), m => dB(Math.abs(m.v('out') / m.v('in'))), '20 × log10 |Av|', { atol: 0.02 })
    ] });

  add({ id: 'sum', cat: 'Op-Amp Circuits', title: 'Summing Amplifier', tags: 'op amp summing amplifier adder mixer dac',
    desc: 'Three inputs are added with individual weights: Vout = −Rf × (V1/R1 + V2/R2 + V3/R3).',
    inputs: [I('V1', 'Input V1', 'V', 1, { neg: true }), I('V2', 'Input V2', 'V', 2, { neg: true }), I('V3', 'Input V3', 'V', 0.5, { neg: true }), I('R1', 'R1', 'Ω', 10000), I('R2', 'R2', 'Ω', 10000), I('R3', 'R3', 'Ω', 20000), I('Rf', 'Feedback Rf', 'Ω', 10000)],
    net: p => ['V1 a 0 DC ' + n(p.V1), 'V2 b 0 DC ' + n(p.V2), 'V3 c 0 DC ' + n(p.V3), 'R1 a inv ' + n(p.R1), 'R2 b inv ' + n(p.R2), 'R3 c inv ' + n(p.R3), 'RF1 inv out ' + n(p.Rf), 'E1 out 0 0 inv 100000'], an: () => OP, show: 'v(a) v(b) v(c) v(out)',
    formula: ['Vout = −Rf × (V1/R1 + V2/R2 + V3/R3)', 'Equal resistors: Vout = −(V1 + V2 + V3)', 'Isum = V1/R1 + V2/R2 + V3/R3'],
    out: [
      O('Is', 'Summing current', 'A', p => p.V1 / p.R1 + p.V2 / p.R2 + p.V3 / p.R3, m => m.i('R1') + m.i('R2') + m.i('R3'), 'ΣVn / Rn', { tol: 0.01 }),
      O('Vout', 'Output voltage Vout', 'V', (p, r) => -p.Rf * r.Is, m => m.v('out'), '−Rf × Isum', { tol: 0.01 }),
      O('g1', 'Gain of input 1', '', p => -p.Rf / p.R1, null, '−Rf / R1'),
      O('g2', 'Gain of input 2', '', p => -p.Rf / p.R2, null, '−Rf / R2'),
      O('g3', 'Gain of input 3', '', p => -p.Rf / p.R3, null, '−Rf / R3')
    ] });

  add({ id: 'diff', cat: 'Op-Amp Circuits', title: 'Difference Amplifier', tags: 'op amp difference subtractor differential amplifier',
    desc: 'With R3 = R1 and R4 = Rf the output is Vout = (Rf / R1) × (V2 − V1).',
    inputs: [I('V1', 'Inverting input V1', 'V', 2, { neg: true }), I('V2', 'Non-inverting input V2', 'V', 1, { neg: true }), I('R1', 'R1 = R3', 'Ω', 10000), I('Rf', 'Rf = R4', 'Ω', 100000)],
    net: p => ['V1 a 0 DC ' + n(p.V1), 'V2 b 0 DC ' + n(p.V2), 'R1 a inv ' + n(p.R1), 'RF1 inv out ' + n(p.Rf), 'R3 b np ' + n(p.R1), 'R4 np 0 ' + n(p.Rf), 'E1 out 0 np inv 100000'], an: () => OP, show: 'v(a) v(b) v(out)',
    formula: ['Vout = (Rf / R1) × (V2 − V1)', 'Differential gain Ad = Rf / R1', 'Rin(diff) = 2 × R1'],
    out: [
      O('Ad', 'Differential gain Ad', '', p => p.Rf / p.R1, null, 'Rf / R1'),
      O('Vout', 'Output voltage Vout', 'V', (p, r) => r.Ad * (p.V2 - p.V1), m => m.v('out'), 'Ad × (V2 − V1)', { tol: 0.01 }),
      O('Vd', 'Input difference V2 − V1', 'V', p => p.V2 - p.V1, m => m.v('b') - m.v('a'), 'V2 − V1'),
      O('Rin', 'Differential input resistance', 'Ω', p => 2 * p.R1, null, '2 × R1')
    ] });

  add({ id: 'intg', cat: 'Op-Amp Circuits', title: 'Op-Amp Integrator', tags: 'op amp integrator ac gain frequency 90 degrees',
    desc: 'Inverting integrator Vout = −(1/RC)∫Vin dt. For a sine input the gain falls as 1 / (2π f R C) with +90° phase.',
    inputs: [I('R', 'Input resistor R', 'Ω', 10000), I('C', 'Feedback capacitor C', 'F', 1e-8), I('f', 'Test frequency f', 'Hz', 1000)],
    net: p => ['V1 in 0 DC 0 AC 1', 'R1 in inv ' + n(p.R), 'C1 inv out ' + n(p.C), 'E1 out 0 0 inv 100000'], an: p => acAround(p.f, [], 100, 2), show: 'v(out)',
    formula: ['|Av| = 1 / (2π f R C)', 'φ = +90° (inverting integrator)', 'Unity-gain frequency fu = 1 / (2π R C)', 'Vout(t) = −(1/RC) ∫ Vin dt'],
    out: [
      O('Av', 'Gain |Av| at f', '', p => 1 / (W * p.f * p.R * p.C), (m, p) => m.mag('v(out)', p.f), '1 / (2π × f × R × C)', { tol: 0.02 }),
      O('dB', 'Gain at f', 'dB', (p, r) => dB(r.Av), (m, p) => dB(m.mag('v(out)', p.f)), '20 × log10 |Av|', { atol: 0.05 }),
      O('ph', 'Phase at f', '°', () => 90, (m, p) => m.ph('v(out)', p.f), '+90°', { atol: 0.5 }),
      O('fu', 'Unity-gain frequency fu', 'Hz', p => 1 / (W * p.R * p.C), m => m.unity('v(out)'), '1 / (2π × R × C)', { tol: 0.03 })
    ] });

  add({ id: 'buf', cat: 'Op-Amp Circuits', title: 'Voltage Follower (Buffer)', tags: 'op amp voltage follower buffer unity gain loading',
    desc: 'A unity-gain buffer isolates a high-resistance source from a low-resistance load. Compare with connecting the source directly.',
    inputs: [I('Vs', 'Source voltage Vs', 'V', 5, { neg: true }), I('Rs', 'Source resistance Rs', 'Ω', 100000), I('RL', 'Load RL', 'Ω', 1000)],
    net: p => ['V1 s 0 DC ' + n(p.Vs), 'RS1 s inp ' + n(p.Rs), 'E1 out 0 inp out 100000', 'RL out 0 ' + n(p.RL)], an: () => OP, show: 'v(s) v(inp) v(out)',
    formula: ['Vout(buffer) = Vs  (gain = 1)', 'Without buffer: Vout = Vs × RL / (Rs + RL)', 'Load current = Vout / RL (supplied by the op-amp, not by the source)'],
    out: [
      O('Vout', 'Output with buffer', 'V', p => p.Vs, m => m.v('out'), 'Vs', { tol: 0.001 }),
      O('Vdir', 'Output without buffer', 'V', p => p.Vs * p.RL / (p.Rs + p.RL), null, 'Vs × RL / (Rs + RL)'),
      O('gain', 'Gain', '', () => 1, m => m.v('out') / m.v('s'), '1', { tol: 0.001 }),
      O('IL', 'Load current (from op-amp)', 'A', (p, r) => r.Vout / p.RL, m => m.i('RL'), 'Vout / RL', { tol: 0.01 }),
      O('Is', 'Current drawn from source', 'A', () => 0, m => m.i('RS1'), '≈ 0', { atol: 1e-9 })
    ] });

  /* =====================================================================================
     9. 555 TIMER
     ===================================================================================== */
  add({ id: 't555a', cat: '555 Timer', title: '555 Astable Oscillator', tags: '555 timer astable oscillator frequency duty cycle blinker clock',
    desc: 'Free-running 555. The simulator measures frequency and duty cycle from the output waveform (needs a few periods).',
    inputs: [I('Vcc', 'Supply Vcc', 'V', 5), I('R1', 'R1', 'Ω', 1000), I('R2', 'R2', 'Ω', 10000), I('C', 'Timing capacitor C', 'F', 1e-7)],
    lib: true,
    net: p => ['VCC vcc 0 DC ' + n(p.Vcc), 'X1 0 trig out vcc ctrl trig disch vcc NE555', 'R1 vcc disch ' + n(p.R1), 'R2 disch trig ' + n(p.R2), 'C1 trig 0 ' + n(p.C) + ' IC=0', 'C2 ctrl 0 10n', 'RLOAD1 out 0 10k'],
    an: p => tran(10 * 0.693 * (p.R1 + 2 * p.R2) * p.C, true), show: 'v(out) v(trig)',
    formula: ['f = 1.44 / ((R1 + 2 R2) × C)', 'T = 0.693 × (R1 + 2 R2) × C', 'thigh = 0.693 × (R1 + R2) × C', 'tlow = 0.693 × R2 × C', 'Duty = (R1 + R2) / (R1 + 2 R2)'],
    out: [
      O('th', 'Output HIGH time', 's', p => 0.693 * (p.R1 + p.R2) * p.C, (m, p) => m.freqInfo('out', p.Vcc / 2).high, '0.693 × (R1 + R2) × C', { tol: 0.12 }),
      O('tl', 'Output LOW time', 's', p => 0.693 * p.R2 * p.C, (m, p) => m.freqInfo('out', p.Vcc / 2).low, '0.693 × R2 × C', { tol: 0.12 }),
      O('T', 'Period T', 's', (p, r) => r.th + r.tl, (m, p) => m.freqInfo('out', p.Vcc / 2).period, 'thigh + tlow', { tol: 0.1 }),
      O('f', 'Frequency f', 'Hz', (p, r) => 1 / r.T, (m, p) => 1 / m.freqInfo('out', p.Vcc / 2).period, '1 / T', { tol: 0.1 }),
      O('duty', 'Duty cycle', '%', (p, r) => r.th / r.T * 100, (m, p) => { const q = m.freqInfo('out', p.Vcc / 2); return q.high / q.period * 100; }, '(R1 + R2) / (R1 + 2 R2) × 100', { tol: 0.06 })
    ] });

  add({ id: 't555m', cat: '555 Timer', title: '555 Monostable (One-Shot)', tags: '555 timer monostable one shot pulse width delay',
    desc: 'A short trigger makes the 555 output go HIGH for T = 1.1 × R × C.',
    inputs: [I('Vcc', 'Supply Vcc', 'V', 5), I('R', 'Timing resistor R', 'Ω', 10000), I('C', 'Timing capacitor C', 'F', 1e-7)],
    lib: true,
    net: p => ['VCC vcc 0 DC ' + n(p.Vcc), 'VTRIG1 trig 0 PULSE(' + n(p.Vcc) + ' 0 ' + n(0.1 * 1.1 * p.R * p.C) + ' 1u 1u ' + n(0.05 * 1.1 * p.R * p.C) + ' 1)', 'X1 0 trig out vcc ctrl thr thr vcc NE555', 'R1 vcc thr ' + n(p.R), 'C1 thr 0 ' + n(p.C) + ' IC=0', 'C2 ctrl 0 10n', 'RLOAD1 out 0 10k'],
    an: p => tran(4 * 1.1 * p.R * p.C, true), show: 'v(out) v(thr) v(trig)',
    formula: ['T = 1.1 × R × C', 'Capacitor charges to 2/3 Vcc, then the output falls', 'Trigger must be shorter than T'],
    out: [
      O('T', 'Output pulse width T', 's', p => 1.1 * p.R * p.C, (m, p) => m.pulse('out', p.Vcc / 2), '1.1 × R × C', { tol: 0.1 }),
      O('R1', 'R for a 1 ms pulse (same C)', 'Ω', p => 1e-3 / (1.1 * p.C), null, '1 ms / (1.1 × C)'),
      O('Vth', 'Threshold voltage (2/3 Vcc)', 'V', p => 2 * p.Vcc / 3, null, '2 × Vcc / 3')
    ] });

  g.CALCS = C;
  g.CALC_UTIL = { n, stdUp, DIODES, solveDiode, bjtBias, nmos, PI, Vt };
})(window);
