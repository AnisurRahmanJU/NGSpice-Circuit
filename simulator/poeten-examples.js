/* potentiometer-examples.js — "Potentiometer circuits" topic: 8 examples that use the potentiometer (potentiometer.js).
   Load AFTER ngspice.js and potentiometer.js (index.html does it).  Nothing in ngspice.js has to change: this file adds the topic to
   TOPICS, gives the examples the same header / .control block / OFF power switch / auto .ic as every other example, and adds the topic
   to the Topic drop-down.

   The potentiometer has 3 pins and is a subcircuit whose NAME holds the setting (see potentiometer.js):
        XRV1 A W B POT_10K_500        linear (B) taper, 10 kohm, knob at 50.0 %        POTA_10K_500 = audio (A) taper
   Resistance A-W = Rtotal * f(knob),  W-B = Rtotal * (1 - f(knob)).  Turn the knob with the MOUSE WHEEL while the pointer is over the part.

   Examples (numbers continue after the last existing example):
        Potentiometer as a voltage divider     wiper voltage = Vin x knob position
        Potentiometer as a rheostat            A + wiper used as a variable resistor, ammeter reads the current
        LED brightness control                 rheostat in series with a resistor and an LED
        Lamp dimmer                            rheostat in series with a 12 V bulb
        Loaded voltage divider                 the load pulls the wiper voltage down (unloaded vs 1 k load)
        Volume control (audio taper)           A-taper pot on a 1 kHz signal: 50 % knob = 20 % of the signal
        Adjustable low-pass filter             pot + capacitor: the knob moves the cut-off frequency
        Bridge balanced with a potentiometer   voltmeter between the two dividers reads 0 V only at the balance point                     */
(function () {
  'use strict';
  if (typeof TOPICS === 'undefined' || typeof exNet !== 'function') return;     /* ngspice.js not loaded */

  var TOPIC_NAME = 'Potentiometer circuits';
  if (TOPICS.some(function (t) { return t.topic === TOPIC_NAME; })) return;     /* already added */

  var E = function (title, desc, lines, plot) { return { title: title, desc: desc, net: exNet(lines), plot: plot }; };
  var LED = '.model RED_LED D(Is=1e-19 N=1.6 Rs=2.5 Cjo=20p)';

  var items = [
    E('Potentiometer as a voltage divider',
      'The two ends of the potentiometer are connected across the supply (A = ground, B = +12 V) and the wiper W is the output. The wiper voltage is Vin x knob position: ' +
      '50 % gives 6 V, 25 % gives 3 V, 75 % gives 9 V (voltmeter RVM1 reads it; its 10 Mohm hardly loads the 10 k track). Turn the power switch ON, put the mouse pointer on the ' +
      'potentiometer and turn the MOUSE WHEEL (up = clockwise = higher voltage; Shift = fine steps). A potentiometer used like this is the volume, brightness or set-point control of many circuits. Plot v(in), v(w).',
      ['* Potentiometer as a voltage divider', 'V1 vsw 0 DC 12', 'RSWM1 vsw in 1m',
       'XRV1 0 w in POT_10K_500', 'RVM1 w 0 10meg',
       '.tran 1m 50m'],
      'v(in) v(w)'),

    E('Potentiometer as a rheostat',
      'Only two terminals are used: A and the wiper W, and the unused end B is tied to the wiper. The part is now a variable resistor R = 1 k x knob position, in series with R1 = 100 ohm. ' +
      'At 50 % the pot is 500 ohm, so the ammeter reads 12 V / 600 ohm = 20 mA. Turn the wheel clockwise: R grows to 1 k and the current falls to 10.9 mA; turn it anticlockwise to 0 % ' +
      'and only R1 and the 10 mohm wiper contact are left, 120 mA. R1 protects the supply (never wire a rheostat to 0 ohm). Turn the power switch ON. Plot i(VAM1), v(b).',
      ['* Potentiometer as a rheostat (variable resistor)', 'V1 vsw 0 DC 12', 'RSWM1 vsw in 1m',
       'VAM1 in a DC 0', 'R1 a b 100', 'XRV1 b 0 0 POT_1K_500',
       '.tran 1m 50m'],
      'i(VAM1) v(b)'),

    E('LED brightness control',
      'A 1 k potentiometer used as a rheostat (wiper tied to A, so the resistance is the part W-B and it FALLS when the knob is turned clockwise) is in series with R1 = 220 ohm and a red LED on 5 V. ' +
      'The knob is at 30 %: the pot is 700 ohm and the LED current is only about 3.5 mA, a dim glow. Turn the wheel clockwise: the pot resistance falls and the LED gets brighter; ' +
      'at 100 % only R1 limits the current (about 15 mA, below the 20 mA burn-out limit of the LED). R1 must stay: without it the LED burns when the knob reaches the end. Turn the power switch ON. Plot v(a), v(b), i(V1).',
      ['* LED brightness control with a potentiometer', 'V1 vsw 0 DC 5', 'RSWM1 vsw in 1m',
       'XRV1 in in a POT_1K_300', 'R1 a b 220', 'D1 b 0 RED_LED', LED,
       '.tran 1m 50m'],
      'v(a) v(b) i(V1)'),

    E('Lamp dimmer',
      'A 50 ohm potentiometer, again used as a rheostat that falls when turned clockwise (wiper tied to A), is in series with a 12 V / 6 W bulb (24 ohm). ' +
      'At 100 % the pot is only the 10 mohm contact and the bulb gets almost the full 12 V. At 50 % the pot is 25 ohm and the bulb gets about 5.9 V, at 0 % it is 50 ohm and the bulb gets 3.9 V ' +
      'and glows weakly. Turn the power switch ON, then turn the mouse wheel over the potentiometer and watch the bulb. A rheostat wastes the power as heat in the pot, which is why real dimmers use triacs. Plot v(lamp), i(V1).',
      ['* Lamp dimmer with a potentiometer', 'V1 vsw 0 DC 12', 'RSWM1 vsw in 1m',
       'XRV1 in in lamp POT_50_500', 'RBULB1 lamp 0 24 Vmax=12 Pmax=7',
       '.tran 1m 50m'],
      'v(lamp) i(V1)'),

    E('Loaded voltage divider',
      'Two identical 10 k potentiometers are on the same 10 V supply with the knob at 50 %. XRV1 is unloaded and its wiper (voltmeter RVM1) is at 5 V. ' +
      'XRV2 drives a 1 k load RL1: the load is in parallel with the lower 5 k half of the track (5 k || 1 k = 833 ohm), so the wiper falls to only 1.43 V. ' +
      'A divider is accurate only when the load is much larger than the potentiometer (at least 10 times). Turn the power switch ON and turn the wheel over XRV2: the voltage is no longer proportional to the knob. Plot v(w1), v(w2).',
      ['* Loaded voltage divider: the load pulls the wiper voltage down', 'V1 vsw 0 DC 10', 'RSWM1 vsw in 1m',
       'XRV1 0 w1 in POT_10K_500', 'RVM1 w1 0 10meg',
       'XRV2 0 w2 in POT_10K_500', 'RL1 w2 0 1k',
       '.tran 1m 50m'],
      'v(w1) v(w2)'),

    E('Volume control (audio taper)',
      'A 1 kHz, 1 V sine wave goes to a 10 k AUDIO (logarithmic, "A") taper potentiometer: ground on terminal A, signal on terminal B, output on the wiper W, loaded by 100 k. ' +
      'An audio taper follows the hearing of the ear: at 50 % of the rotation the track gives only 20 % of the signal (about 0.2 V peak, -14 dB), and the last half of the turn does most of the work. ' +
      'A linear (B) taper would give 0.5 V. Turn the power switch ON and turn the wheel: the output grows slowly at first, then fast. Change Taper to "B - linear" in the Properties panel to compare. Plot v(in), v(out).',
      ['* Volume control with an audio-taper potentiometer', 'V1 vsw 0 SIN(0 1 1k)', 'RSWM1 vsw in 1m',
       'XRV1 0 out in POTA_10K_500', 'R1 out 0 100k',
       '.tran 20u 4m'],
      'v(in) v(out)'),

    E('Adjustable low-pass filter',
      'R1 = 100 ohm, a 10 k potentiometer used as a rheostat (resistance W-B = 10 k x (1 - knob), it falls when the knob is turned clockwise) and C1 = 100 nF make a low-pass filter. ' +
      'The cut-off frequency is fc = 1 / (2 pi R C): at 50 % the pot is 5 k, R = 5.1 k and fc = 312 Hz; at 100 % only R1 is left and fc = 15.9 kHz; at 0 % the pot is 10 k and fc = 156 Hz. ' +
      'Run the AC Sweep Analysis, turn the wheel over the potentiometer and run it again: the corner of the curve moves. Turn the power switch ON. Plot vdb(out).',
      ['* Adjustable low-pass filter with a potentiometer', 'V1 vsw 0 SIN(0 1 1k) AC 1', 'RSWM1 vsw in 1m',
       'R1 in a 100', 'XRV1 a a out POT_10K_500', 'C1 out 0 100n',
       '.ac dec 20 10 100k'],
      'vdb(out)'),

    E('Bridge balanced with a potentiometer',
      'R1 = R2 = 1 k make a fixed divider that holds node a at exactly half of the 10 V supply (5 V). A 2 k potentiometer is the second divider (A = ground, B = supply, wiper = node b). ' +
      'Voltmeter RVM1 between a and b reads the difference: it is 0 V only when the knob is at exactly 50 % (balance). One wheel notch (2 %) moves node b by 0.2 V; with Shift each step is 0.2 % = 20 mV, ' +
      'so the knob can be tuned to the null. Bridges like this measure unknown resistors and sensors (the position of the knob tells the value). Turn the power switch ON. Plot v(a), v(b).',
      ['* Bridge balanced with a potentiometer', 'V1 vsw 0 DC 10', 'RSWM1 vsw in 1m',
       'R1 in a 1k', 'R2 a 0 1k', 'XRV1 0 b in POT_2K_500', 'RVM1 a b 10meg',
       '.tran 1m 50m'],
      'v(a) v(b)')
  ];

  /* ---- the same steps ngspice.js gives every other example ---- */
  var EXA = typeof EX_AUTHOR === 'string' ? EX_AUTHOR : '* Author Md. Anisur Rahman';
  var last = 0; TOPICS.forEach(function (t) { t.items.forEach(function (it) { if (it.n > last) last = it.n; }); });

  items.forEach(function (it, i) {
    it.n = last + 1 + i;                                                         /* continuous numbering */
    if (typeof EX_PLOT === 'object') EX_PLOT[it.title] = it.plot;                /* default plot traces */
    delete it.plot;
    var ls = String(it.net).split('\n'), fi = ls.findIndex(function (l) { return l.trim(); });
    var title = (ls[fi] || '').replace(/^\*+\s*/, '').trim() || it.title;
    ls.splice(fi + 1, 0, EXA, '.title ' + title);                                /* title + author lines */
    it.net = ls.join('\n');
    try {                                                                        /* .control / run / plot / print block */
      var c = typeof ctlInsert === 'function' ? ctlInsert(String(it.net).replace(/\s+$/, '').split('\n'), typeof exVec === 'function' ? exVec(it) : it.plot) : null;
      if (c) it.net = c.join('\n') + '\n';
    } catch (e) { /* keep the plain netlist */ }
    it.net = String(it.net).split('\n').map(function (l) {                      /* the power switch starts OFF (1G) */
      return /^\s*RSWM\w*\s/i.test(l) ? l.replace(/(\S+)(\s*)$/, function (m, v, sp) { return /^1m$/i.test(v) ? '1G' + sp : m; }) : l;
    }).join('\n');
    try { if (typeof autoIC === 'function') it.net = autoIC(it.net); } catch (e) { /* keep */ }
  });

  TOPICS.push({ topic: TOPIC_NAME, items: items });

  /* ---- Topic drop-down ---- */
  try {
    var sel = document.getElementById('topic');
    if (sel) sel.add(new Option((TOPICS.length) + '. ' + TOPIC_NAME + ' (' + items.length + ')', TOPICS.length - 1));
  } catch (e) { /* ignore */ }
})();
