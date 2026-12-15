const assert = require('node:assert/strict')
const test = require('node:test')
const Soil = require('../terrain.js')
const Daylight = require('../daylight.js')

test('a sun-aligned shaft admits sunlight below 100 m and intact rock blocks it', () => {
  const aligned = Soil.create(5, [])
  const { direction } = Daylight.atTime(3 * 60_000)
  const openingZ = -9
  for (let distance = 0.1; distance < 110; distance += 0.85) {
    aligned.cut({x: -direction.x * distance, y: -direction.y * distance,
      z: openingZ - direction.z * distance, radius: 0.84})
  }
  const deep = {x: -direction.x * 105, y: -direction.y * 105, z: openingZ - direction.z * 105}
  assert.ok(deep.y < -100)
  assert.equal(Daylight.visibility(aligned, deep, direction), true)
  assert.equal(Daylight.visibility(Soil.create(5, []), deep, direction), false)
  assert.equal(Daylight.visibility(aligned, deep, Daylight.atTime(60_000).direction), false)
})

test('a roof blocks sun even in a shallow tunnel while the adjoining open mouth stays bright', () => {
  const sloped = Soil.create(5, [])
  for (let depth = 0.35; depth <= 3.8; depth += 0.6) sloped.cut({x: 0, y: -depth, z: 0, radius: 0.8})
  for (let x = 0.55; x <= 3; x += 0.55) sloped.cut({x, y: -3.4, z: 0, radius: 0.8})
  const { direction } = Daylight.atTime(3 * 60_000)
  assert.equal(Daylight.visibility(sloped, {x: 0, y: -3.4, z: 0}, direction), true)
  assert.equal(Daylight.visibility(sloped, {x: 2.75, y: -3.4, z: 0}, direction), false)
  const fill = Daylight.createDiffuseField(Soil.edge)
  fill.rebuild(sloped)
  const mouth = fill.exposureAt({x:0.25,y:-0.75,z:0.25})
  const aroundBend = fill.exposureAt({x:2.75,y:-3.25,z:0.25})
  assert.ok(mouth > aroundBend && aroundBend > 0)
  assert.equal(fill.exposureAt({x:6.25,y:-3.25,z:0.25}),0)
  assert.equal(fill.exposureAt({x:0.25,y:-12.25,z:0.25}),0)
  fill.rebuild(Soil.create(5, []))
  assert.equal(fill.exposureAt({x:0.25,y:-0.75,z:0.25}),0)
  assert.equal(fill.exposureAt({x:0,y:1,z:0}),1)
})

test('sunlight crosses the sky at an angle and turns off at night on a repeating clock', () => {
  const minute = 60_000
  const morning = Daylight.atTime(minute)
  const noon = Daylight.atTime(3 * minute)
  const evening = Daylight.atTime(5 * minute)
  const night = Daylight.atTime(7.5 * minute)
  assert.equal(Daylight.atTime(0).minuteOfDay, 6 * 60)
  assert.equal(Daylight.atTime(6 * minute).minuteOfDay, 18 * 60)
  assert.equal(night.minuteOfDay, 0)
  assert.deepEqual(Daylight.atTime(9 * minute), Daylight.atTime(0))
  assert.ok(morning.direction.x > 0.8 && evening.direction.x < -0.8)
  assert.ok(noon.direction.y > morning.direction.y && noon.direction.y < 1)
  assert.equal(noon.minuteOfDay, 12 * 60)
  assert.equal(noon.direct, 1)
  assert.equal(noon.moon, 0)
  assert.equal(night.direct, 0)
  assert.equal(night.ambient, 0)
  const clearTerrain = { density: () => -1 }
  assert.equal(Daylight.visibility(clearTerrain, {x: 0, y: 1, z: 0}, night.direction), false)
  assert.deepEqual(Daylight.atTime(10 * minute), morning)
})

test('an expedition starts at a bright 09:00 and keeps the two-to-one day and night cycle', () => {
  const minute = 60_000
  const start = Daylight.atElapsed(0)
  assert.equal(start.minuteOfDay, 9 * 60)
  assert.equal(start.direct, 1)
  assert.equal(start.ambient, 1)
  assert.equal(start.moon, 0)
  assert.equal(Daylight.atElapsed(6 * minute).minuteOfDay, 18 * 60)
  assert.equal(Daylight.atElapsed(9 * minute).minuteOfDay, 6 * 60)
  assert.deepEqual(Daylight.atElapsed(10.5 * minute), start)
})

test('moonlight moves across the night sky and is blocked by rock', () => {
  const minute = 60_000
  const rise = Daylight.atTime(6.375 * minute)
  const midnight = Daylight.atTime(7.5 * minute)
  const set = Daylight.atTime(8.625 * minute)
  assert.ok(rise.moonDirection.x > 0.8 && set.moonDirection.x < -0.8)
  assert.ok(midnight.moonDirection.y > rise.moonDirection.y)
  assert.ok(midnight.moon > 0)
  assert.equal(midnight.direct, 0)
  const shaft = Soil.create(5, [])
  const direction = midnight.moonDirection
  for (let distance = .1; distance < 6; distance += .6) {
    shaft.cut({x:-direction.x*distance,y:-direction.y*distance,z:-direction.z*distance,radius:.72})
  }
  const point = {x:-direction.x*5,y:-direction.y*5,z:-direction.z*5}
  assert.equal(Daylight.visibility(shaft,point,direction),true)
  assert.equal(Daylight.visibility(Soil.create(5, []),point,direction),false)
})

test('vertical skylight continues down an open shaft and stops at an intact roof', () => {
  const shaft = Soil.create(5, [])
  const field = Daylight.createDiffuseField(Soil.edge)
  const point = y => ({x:0.25,y,z:0.25})
  for (let d=0; d<105; d+=0.6) {
    if (d<48 || d>51) shaft.cut({...point(-d),radius:0.72})
  }
  field.rebuild(shaft)
  assert.ok(field.exposureAt(point(-12)) > field.exposureAt(point(-45)))
  assert.ok(field.exposureAt(point(-45)) > 0)
  assert.equal(field.exposureAt(point(-101)),0)
  for (let d=48; d<=51; d+=0.6) shaft.cut({...point(-d),radius:0.72})
  const area = {xMin:-1,xMax:1,zMin:-1,zMax:1,yMin:-52,yMax:-47}
  assert.equal(field.extendShafts(shaft,area),true)
  assert.equal(field.extendShafts(shaft,area),false)
  assert.ok(field.exposureAt(point(-101))>0)
  assert.equal(field.exposureAt({...point(-101),x:3}),0)
  field.rebuild(Soil.create(5, []))
  assert.equal(field.exposureAt(point(-101)),0)
})

test('shaft rim receives reflected light at 112 m only after the roof opens', () => {
  const field = Daylight.createDiffuseField(Soil.edge)
  let sealed = true
  const terrain = {density(x,y,z) {
    if (x !== .25 || z !== .25 || y < -112.5) return 1
    return sealed && y < -40 && y > -41 ? 1 : -1
  }}
  const center = (field.width / 2) * (field.width + 1)
  const rim = offset => field.data[(center + offset) * 4 + 2] * field.spacing
  field.rebuild(terrain)
  assert.equal(rim(1),40)
  sealed = false
  field.extendShafts(terrain,{xMin:.1,xMax:.4,zMin:.1,zMax:.4,yMin:-42,yMax:-39})
  for (const offset of [1,-1,field.width,-field.width]) assert.ok(rim(offset) >= 112)
  assert.equal(rim(2),0)
})
