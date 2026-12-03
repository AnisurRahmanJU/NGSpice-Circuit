/* wire.js — AWG wire properties and resistance helpers.
   The schematic grid is treated as 10 mm per grid unit by default.
   Change WIRE_MM_PER_GRID if your drawing scale uses another physical length. */
(function (global) {
  'use strict';
  const AREA_MM2 = {
    10:5.26,11:4.17,12:3.31,13:2.62,14:2.08,15:1.65,16:1.31,
    17:1.04,18:0.823,19:0.653,20:0.518,21:0.410,22:0.326,23:0.258,
    24:0.205,25:0.162,26:0.129,27:0.102,28:0.081,29:0.0642,30:0.0509
  };
  /* Reference Ω/m values supplied for the simulator. Keep this table shared by
     the properties panel and NGSpice netlist so the DMM measures the same R. */
  const OHM_PER_M = {
    10:0.00328,11:0.00413,12:0.00521,13:0.00657,14:0.00829,15:0.01045,
    16:0.01317,17:0.01661,18:0.02095,19:0.02642,20:0.03331,21:0.04200,
    22:0.05296,23:0.06679,24:0.08422,25:0.10620,26:0.13390,27:0.16890,
    28:0.21290,29:0.26850,30:0.33860
  };
  const DEFAULT_AWG = 20;
  global.WIRE_AWG = AREA_MM2;
  global.WIRE_OHM_PER_M = OHM_PER_M;
  global.WIRE_DEFAULT_AWG = DEFAULT_AWG;
  global.WIRE_MM_PER_GRID = 10;
  global.wireLengthM = function (wire) {
    if (!wire || !Array.isArray(wire.pts) || wire.pts.length < 2) return 0;
    let mm = 0;
    for (let i=0;i+1<wire.pts.length;i++) mm += Math.hypot(wire.pts[i+1][0]-wire.pts[i][0], wire.pts[i+1][1]-wire.pts[i][1]) * global.WIRE_MM_PER_GRID;
    return mm / 1000;
  };
  global.wireResistance = function (wire) {
    /* No AWG selected = ideal wire. A physical resistance is enabled only
       when the user explicitly chooses a gauge in Wire Properties. */
    if (!wire || wire.awg == null) return 0;
    const raw = Number(wire.awg);
    const awg = raw >= 10 && raw <= 30 ? raw : null;
    const perM = awg == null ? 0 : OHM_PER_M[awg];
    return perM ? perM * global.wireLengthM(wire) : 0;
  };
  global.wirePropertiesHTML = function (wire) {
    const rawSelected = wire && wire.awg != null ? Number(wire.awg) : 0;
    const selected = rawSelected >= 10 && rawSelected <= 30 ? rawSelected : 0;
    const options = ['<option value="0" '+(selected===0?'selected':'')+'>Ideal connection (0 Ω)</option>'];
    Object.keys(AREA_MM2).map(Number).sort((a,b)=>a-b).forEach(awg => {
      const area = AREA_MM2[awg];
      options.push(`<option value="${awg}" ${selected===awg?'selected':''}>AWG ${awg} (${awg===30?'0.0509':area.toString()} mm² · ${OHM_PER_M[awg]} Ω/m)</option>`);
    });
    const length = global.wireLengthM(wire), resistance = global.wireResistance(wire);
    return `<div class="field">Wire gauge (AWG)<select id="wireAwg">${options.join('')}</select></div>
      <p class="hint">Length: ${length.toFixed(3)} m · Resistance: <b>${resistance < 1 ? (resistance*1000).toFixed(3)+' mΩ' : resistance.toFixed(6)+' Ω'}</b><br>New wires are ideal connections by default. Select AWG 10–30 to enable physical resistance in NGSpice and DMM Ω / continuity measurements. Grid scale: 10 mm per grid unit.</p>`;
  };
  document.addEventListener('change', function (event) {
    if (event.target && event.target.id === 'wireAwg') {
      const api = global.WIRE_API;
      if (api && typeof api.setAWG === 'function') api.setAWG(event.target.value);
    }
  });
})(window);
