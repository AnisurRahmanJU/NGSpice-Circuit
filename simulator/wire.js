/* wire.js — AWG wire properties and resistance helpers.
   The schematic grid is treated as 10 mm per grid unit by default.
   Change WIRE_MM_PER_GRID if your drawing scale uses another physical length. */
(function (global) {
  'use strict';
  const AREA_MM2 = {
    10:5.261,11:4.172,12:3.309,13:2.624,14:2.081,15:1.652,16:1.309,
    17:1.038,18:0.823,19:0.653,20:0.518,21:0.410,22:0.326,23:0.258,
    24:0.205,25:0.162,26:0.129,27:0.102,28:0.0810,29:0.0642,30:0.0509
  };
  global.WIRE_AWG = AREA_MM2;
  global.WIRE_MM_PER_GRID = 10;
  global.wirePropertiesHTML = function (wire) {
    const selected = wire && wire.awg != null ? Number(wire.awg) : 20;
    const options = ['<option value="0">Ideal wire (0 Ω)</option>'];
    Object.keys(AREA_MM2).map(Number).sort((a,b)=>a-b).forEach(awg => {
      const area = AREA_MM2[awg];
      options.push(`<option value="${awg}" ${selected===awg?'selected':''}>AWG ${awg} (${awg===30?'0.0509':area.toFixed(3)} mm²)</option>`);
    });
    return `<div class="field">Wire gauge (AWG)<select id="wireAwg">${options.join('')}</select></div>
      <p class="hint">Wire resistance is included in the NGSpice netlist. New and legacy wires default to AWG 20 copper. Length is estimated from the schematic grid at 10 mm per grid unit; change AWG in this panel.</p>`;
  };
  document.addEventListener('change', function (event) {
    if (event.target && event.target.id === 'wireAwg') {
      const api = global.WIRE_API;
      if (api && typeof api.setAWG === 'function') api.setAWG(event.target.value);
    }
  });
})(window);
