/* wire.js — AWG copper wire properties and resistance helpers.
   The schematic grid is treated as 10 mm per grid unit by default.
   Resistance uses copper resistivity ρ = 1.68e-8 Ω·m at 20°C. */
(function (global) {
  'use strict';
  const COPPER_RESISTIVITY = 1.68e-8;
  const DEFAULT_AWG = 20;
  const AREA_MM2 = {
    10:5.261,11:4.172,12:3.309,13:2.624,14:2.081,15:1.652,16:1.309,
    17:1.038,18:0.823,19:0.653,20:0.518,21:0.410,22:0.326,23:0.258,
    24:0.205,25:0.162,26:0.129,27:0.102,28:0.0810,29:0.0642,30:0.0509
  };
  global.WIRE_AWG = AREA_MM2;
  global.WIRE_DEFAULT_AWG = DEFAULT_AWG;
  global.WIRE_COPPER_RESISTIVITY = COPPER_RESISTIVITY;
  global.WIRE_MM_PER_GRID = 10;

  global.wireLengthMeters = function (wire) {
    if (!wire || !Array.isArray(wire.pts) || wire.pts.length < 2) return 0;
    let gridLength = 0;
    for (let i = 0; i + 1 < wire.pts.length; i++) {
      const a = wire.pts[i], b = wire.pts[i + 1];
      gridLength += Math.hypot(Number(b[0]) - Number(a[0]), Number(b[1]) - Number(a[1]));
    }
    return gridLength * (global.WIRE_MM_PER_GRID || 10) / 1000;
  };

  global.wireResistanceOhms = function (wire) {
    const awg = Number(wire && wire.awg != null ? wire.awg : DEFAULT_AWG);
    const area = AREA_MM2[awg] || AREA_MM2[DEFAULT_AWG];
    const length = global.wireLengthMeters(wire);
    return COPPER_RESISTIVITY * length / (area * 1e-6);
  };

  global.wirePropertiesHTML = function (wire) {
    const selected = wire && wire.awg != null ? Number(wire.awg) : DEFAULT_AWG;
    const length = global.wireLengthMeters(wire);
    const resistance = global.wireResistanceOhms(wire);
    const options = [];
    Object.keys(AREA_MM2).map(Number).sort((a,b)=>a-b).forEach(awg => {
      const area = AREA_MM2[awg];
      options.push(`<option value="${awg}" ${selected===awg?'selected':''}>AWG ${awg} (${awg===30?'0.0509':area.toFixed(3)} mm²)</option>`);
    });
    return `<div class="field">Wire gauge (AWG)<select id="wireAwg">${options.join('')}</select></div>
      <p class="hint">Material: copper (ρ = 1.68 × 10⁻⁸ Ω·m, 20°C). Default: AWG ${DEFAULT_AWG}. Estimated length: ${length.toFixed(3)} m. Wire resistance: <b>${resistance.toFixed(6)} Ω</b>. The resistance is included in the NGSpice netlist.</p>`;
  };
  document.addEventListener('change', function (event) {
    if (event.target && event.target.id === 'wireAwg') {
      const api = global.WIRE_API;
      if (api && typeof api.setAWG === 'function') api.setAWG(event.target.value);
    }
  });
})(window);
