'use strict';

const Daylight = (() => {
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

  return { atTime, visibility };
})();

if (typeof module !== 'undefined') module.exports = Daylight;
