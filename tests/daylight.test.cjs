const assert = require('node:assert/strict')
const test = require('node:test')
const Soil = require('../terrain.js')
const Daylight = require('../daylight.js')

test('a sun-aligned shaft admits sunlight below 100 m and intact rock blocks it', () => {
  const aligned = Soil.create(5, [])
  const { direction } = Daylight
  for (let distance = 0.1; distance < 110; distance += 0.85) {
    aligned.cut({x: -direction.x * distance, y: -direction.y * distance,
      z: -direction.z * distance, radius: 0.84})
  }
  const deep = {x: -direction.x * 105, y: -direction.y * 105, z: -direction.z * 105}
  assert.equal(Daylight.visibility(aligned, deep, direction), true)
  assert.equal(Daylight.visibility(Soil.create(5, []), deep, direction), false)
  assert.ok(Daylight.beamLength(aligned, 0, 0) > 105)
})

test('a roof blocks sun even in a shallow tunnel while the adjoining open mouth stays bright', () => {
  const sloped = Soil.create(5, [])
  for (let depth = 0.35; depth <= 3.8; depth += 0.6) sloped.cut({x: 0, y: -depth, z: 0, radius: 0.8})
  for (let x = 0.55; x <= 3; x += 0.55) sloped.cut({x, y: -3.4, z: 0, radius: 0.8})
  assert.equal(Daylight.visibility(sloped, {x: 0, y: -3.4, z: 0}, Daylight.direction), true)
  assert.equal(Daylight.visibility(sloped, {x: 2.75, y: -3.4, z: 0}, Daylight.direction), false)
})

test('ordinary mineral deposit probability is 15 percent higher in every depth band', () => {
  for (const [depth, base] of [[0, 0.13], [1, 0.28], [29, 0.28], [30, 0.22], [100, 0.22]]) {
    assert.ok(Math.abs(Soil.depositChance(depth) / base - 1.15) < 1e-10)
  }
})
