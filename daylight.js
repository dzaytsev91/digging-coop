'use strict';

const Daylight = (() => {
  const dayDuration = 6 * 60_000;
  const nightDuration = dayDuration / 2;
  const cycleDuration = dayDuration + nightDuration;
  const maxElevation = 80 * Math.PI / 180;
  const moonElevation = 57 * Math.PI / 180;
  const maxTraceDistance = 128;

  function fade(low, high, value) {
    const t = Math.max(0, Math.min(1, (value - low) / (high - low)));
    return t * t * (3 - 2 * t);
  }

  function atTime(milliseconds) {
    const elapsed = ((milliseconds % cycleDuration) + cycleDuration) % cycleDuration;
    const halfTurns = elapsed < dayDuration ? elapsed / dayDuration :
      1 + (elapsed - dayDuration) / nightDuration;
    const angle = halfTurns * Math.PI;
    const arc = Math.sin(angle);
    const direction = {x: Math.cos(angle), y: arc * Math.sin(maxElevation), z: -arc * Math.cos(maxElevation)};
    const moonDirection = {x: -direction.x, y: -arc * Math.sin(moonElevation), z: -arc * Math.cos(moonElevation)};
    return {
      direction,
      direct: fade(0.01, 0.48, direction.y),
      ambient: fade(-0.12, 0.35, direction.y),
      moonDirection,
      moon: fade(0, 0.42, moonDirection.y),
      minuteOfDay: Math.floor((6 + 12 * halfTurns) * 60) % 1440,
    };
  }

  function atElapsed(milliseconds) {
    // Start the first day in full morning light and give it the full day duration.
    const morning = dayDuration / 4;
    const phase = milliseconds < dayDuration ? morning + (dayDuration - morning) * milliseconds / dayDuration : milliseconds;
    return atTime(phase);
  }

  function visibility(terrain, point, light) {
    if (light.y <= 0) return false;
    if (point.y >= 0) return true;
    const escape = -point.y / light.y;
    if (escape > maxTraceDistance) return false;
    for (let distance = 0.085; distance < escape; distance += 0.14) {
      if (terrain.density(point.x + light.x * distance, point.y + light.y * distance,
        point.z + light.z * distance) > 0.014) return false;
    }
    return true;
  }

  function createDiffuseField(edge) {
    const spacing = 0.5;
    const width = Math.round(edge * 2 / spacing);
    const layers = 20;
    const layerSize = width * width;
    const data = new Uint8Array(layerSize * layers * 4);
    const steps = new Int8Array(layerSize * layers);
    const queue = new Int32Array(steps.length);

    // Green in the first slice stores the unobstructed depth in half metres.
    // Excavation only removes soil, so resume at the previous obstruction.
    const frontier = new Uint16Array(layerSize);
    const samplesPerMetre = 8;
    const samplesPerLayer = samplesPerMetre * spacing;
    let indexedTerrain;
    function extendShafts(terrain, area) {
      const first = v => Math.max(0, Math.floor((v + edge) / spacing));
      const last = v => Math.min(width - 1, Math.floor((v + edge) / spacing));
      const x0 = area ? first(area.xMin) : 0, x1 = area ? last(area.xMax) : width - 1;
      const z0 = area ? first(area.zMin) : 0, z1 = area ? last(area.zMax) : width - 1;
      let changed = false;
      for (let z=z0; z<=z1; z++) for (let x=x0; x<=x1; x++) {
        const i = x + width*z;
        let step = frontier[i];
        if (area && -(step+1)/samplesPerMetre > area.yMax) continue;
        const px = (x+0.5)*spacing-edge, pz = (z+0.5)*spacing-edge;
        while (step < 255*samplesPerLayer && terrain.density(px,-(step+1)/samplesPerMetre,pz) <= 0) step++;
        frontier[i] = step;
        const depth = Math.floor(step/samplesPerLayer);
        if (data[i*4+1] !== depth) changed = true;
        data[i*4+1] = depth;
      }
      // Blue stores the deepest adjacent open column for soft light on the shaft rim.
      if (changed) {
        for (let z=Math.max(0,z0-1); z<=Math.min(width-1,z1+1); z++) {
          for (let x=Math.max(0,x0-1); x<=Math.min(width-1,x1+1); x++) {
            const i = (x + width*z)*4;
            data[i+2] = Math.max(x ? data[i-3] : 0, x+1<width ? data[i+5] : 0,
              z ? data[i-width*4+1] : 0, z+1<width ? data[i+width*4+1] : 0);
          }
        }
      }
      return changed;
    }

    function rebuild(terrain) {
      data.fill(0);
      steps.fill(0);
      if (indexedTerrain !== terrain) {
        indexedTerrain = terrain;
        frontier.fill(0);
      }
      extendShafts(terrain);
      let end = 0;
      function visit(x, y, z, step) {
        const index = x + width * z + layerSize * y;
        if (steps[index] > 0) return;
        const brightness = Math.round(215 * (1 - (step - 1) / layers));
        // Give the rock beside an air cell the same incoming light, but only pass it along through air.
        data[index * 4] = Math.max(data[index * 4], brightness);
        if (steps[index] === -1) return;
        const solid = terrain.density((x + 0.5) * spacing - edge,
          -(y + 0.5) * spacing,(z + 0.5) * spacing - edge) > 0.014;
        if (solid && step === 1) {
          data[index * 4] = 0;
        }
        steps[index] = solid ? -1 : step;
        if (!solid) queue[end++] = index;
      }

      for (let z = 0; z < width; z++) {
        for (let x = 0; x < width; x++) visit(x, 0, z, 1);
      }
      for (let cursor = 0; cursor < end; cursor++) {
        const index = queue[cursor];
        const step = steps[index] + 1;
        if (step > layers) continue;
        const x = index % width;
        const z = Math.floor(index / width) % width;
        const y = Math.floor(index / layerSize);
        if (x > 0) visit(x - 1, y, z, step);
        if (x < width - 1) visit(x + 1, y, z, step);
        if (z > 0) visit(x, y, z - 1, step);
        if (z < width - 1) visit(x, y, z + 1, step);
        if (y > 0) visit(x, y - 1, z, step);
        if (y < layers - 1) visit(x, y + 1, z, step);
      }
    }

    function exposureAt({x,y,z}) {
      if (y >= 0) return 1;
      const column = Math.floor((x + edge) / spacing);
      const row = Math.floor((z + edge) / spacing);
      const layer = Math.floor(-y / spacing);
      if (column < 0 || column >= width || row < 0 || row >= width) return 0;
      const i = column + width * row;
      const diffuse = layer < layers ? data[4 * (i + layerSize * layer)] / 255 : 0;
      const open = data[4*i+1] * spacing;
      return Math.max(diffuse, -y <= open ? 0.32 / (1 - y * 0.024) : 0);
    }

    return { spacing, width, layers, data, rebuild, extendShafts, exposureAt };
  }

  return { atTime, atElapsed, visibility, createDiffuseField };
})();

if (typeof module !== 'undefined') module.exports = Daylight;
