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

    function rebuild(terrain) {
      data.fill(0);
      steps.fill(0);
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
      if (column < 0 || column >= width || row < 0 || row >= width || layer >= layers) return 0;
      return data[4 * (column + width * row + layerSize * layer)] / 255;
    }

    return { spacing, width, layers, data, rebuild, exposureAt };
  }

  return { atTime, atElapsed, visibility, createDiffuseField };
})();

if (typeof module !== 'undefined') module.exports = Daylight;
