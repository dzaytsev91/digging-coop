'use strict';

const Daylight = (() => {
  function unit(x, y, z) {
    const length = Math.hypot(x, y, z);
    return { x: x / length, y: y / length, z: z / length };
  }

  const direction = unit(-0.095, 1, -0.06);
  const skyFill = unit(0.31, 1, 0.19);

  function visibility(terrain, point, light = direction) {
    if (point.y >= 0) return true;
    const escape = -point.y / light.y;
    for (let distance = 0.085; distance < escape; distance += 0.14) {
      if (terrain.density(point.x + light.x * distance, point.y + light.y * distance,
        point.z + light.z * distance) > 0.014) return false;
    }
    return true;
  }

  function beamLength(terrain, x, z, depthLimit = 113) {
    const start = 0.15;
    for (let distance = start; distance <= depthLimit; distance += 0.16) {
      if (terrain.density(x - direction.x * distance, -direction.y * distance,
        z - direction.z * distance) > 0.014) return Math.max(0, distance - 0.14);
    }
    return depthLimit;
  }

  function openings(terrain, spacing) {
    const candidates = new Map();
    for (const edit of terrain.cuts) {
      if (edit.y + edit.radius < -0.15) continue;
      const radius = edit.radius + 0.08;
      for (let x = Math.ceil((edit.x - radius) / spacing); x <= Math.floor((edit.x + radius) / spacing); x++) {
        for (let z = Math.ceil((edit.z - radius) / spacing); z <= Math.floor((edit.z + radius) / spacing); z++) {
          const px = x * spacing, pz = z * spacing;
          if (terrain.density(px, -0.10, pz) < -0.035) candidates.set(x + ',' + z, { x: px, z: pz });
        }
      }
    }
    return candidates.values();
  }

  return { direction, skyFill, visibility, beamLength, openings };
})();

if (typeof module !== 'undefined') module.exports = Daylight;
