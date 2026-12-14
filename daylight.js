'use strict';

const Daylight = (() => {
  function unit(x, y, z) {
    const length = Math.hypot(x, y, z);
    return { x: x / length, y: y / length, z: z / length };
  }

  const skyFill = unit(0.31, 1, 0.19);
  const dayDuration = 6 * 60_000;
  const nightDuration = 2 * 60_000;
  const cycleDuration = dayDuration + nightDuration;
  const maxElevation = 80 * Math.PI / 180;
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
    return {
      direction,
      direct: fade(0.01, 0.48, direction.y),
      ambient: fade(-0.12, 0.35, direction.y),
      minuteOfDay: Math.floor((6 + 12 * halfTurns) * 60) % 1440,
    };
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

  function beamLength(terrain, x, z, direction) {
    if (direction.y <= 0) return 0;
    const start = 0.15;
    for (let distance = start; distance <= maxTraceDistance; distance += 0.16) {
      if (terrain.density(x - direction.x * distance, -direction.y * distance,
        z - direction.z * distance) > 0.014) return Math.max(0, distance - 0.14);
    }
    return maxTraceDistance;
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

  return { atTime, skyFill, visibility, beamLength, openings };
})();

if (typeof module !== 'undefined') module.exports = Daylight;
