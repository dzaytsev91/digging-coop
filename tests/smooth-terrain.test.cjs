const assert = require('node:assert/strict')
const test = require('node:test')
const { createGame, excavate, serialize, restore, upgrades } = require('../logic.js')

test('a surface cut is rounded and can be offset within the old grid', () => {
  const state = createGame(123)
  const { terrain } = state
  const point = { x: 0.31, y: 0, z: 0.27 }
  assert.ok(terrain.density(point.x, -0.23, point.z) > 0)
  assert.equal(excavate(state, { point, direction: { x: 0, y: -1, z: 0 } }).status, 'dug')
  assert.ok(terrain.density(point.x, -0.23, point.z) < 0)
  assert.ok(terrain.density(point.x + 0.57, -0.23, point.z + 0.57) > 0)
  assert.ok(terrain.density(point.x, -1.42, point.z) > 0)
  assert.equal(state.charge, upgrades.battery.values[0] - 1)
})

test('a buried stone is revealed by a cut and collectible separately', () => {
  const state = createGame(123)
  const deposit = state.terrain.depositAt(0, 1, 0)
  const { x, y, z } = deposit
  assert.equal(state.terrain.isExposed(deposit), false)
  const result = excavate(state, {
    point: { x, y: y + 0.54, z },
    direction: { x: 0, y: -1, z: 0 },
  })
  assert.equal(result.status, 'dug')
  assert.equal(state.terrain.isExposed(deposit), true)
  assert.equal(excavate(state, { deposit }).status, 'ore')
  assert.equal(excavate(state, { deposit }).status, 'empty')
  assert.equal(state.cargo[0], 1)
  const restored = restore(JSON.parse(JSON.stringify(serialize(state))))
  assert.equal(restored.terrain.depositAt(0, 1, 0), undefined)
  assert.ok(restored.terrain.density(x, y + 0.45, z) < 0)
})

test('old saves keep mined areas and collected capsule progress', () => {
  const state = createGame(123)
  const removed = [state.terrain.idAt(0, 0, 0), state.terrain.idAt(0, 5, 0)]
  const restored = restore({ version: 1, seed: 123, removed, credits: 21, charge: 12 })
  assert.ok(restored.terrain.density(0.5, -0.5, 0.5) < 0)
  assert.equal(restored.terrain.depositAt(0, 5, 0), undefined)
  assert.deepEqual(restored.found, [true, false, false])
  assert.equal(restored.credits, 21)
  assert.equal(restored.charge, 12)
})

test('a ground strike collects freed ore once, without rewarding a save replay', () => {
  const state = createGame(5)
  const ore = state.terrain.depositAt(0,1,0)
  const {x,y,z} = ore
  const charge = state.charge
  const hit = excavate(state,{point:{x,y:y+0.37*0.33,z},direction:{x:0,y:-1,z:0}})
  assert.equal(hit.status,'dug')
  assert.equal(state.cargo[ore.mineral],1)
  assert.equal(state.charge,charge-1)
  assert.equal(excavate(state,{deposit:ore}).status,'empty')
  const saved = restore(JSON.parse(JSON.stringify(serialize(state))))
  assert.deepEqual(saved.cargo,state.cargo)
  assert.equal(saved.terrain.depositAt(0,1,0),undefined)
})

test('direct mineral hits cut soil and give the target priority in the last slot', () => {
  const state = createGame(5)
  const ore = state.terrain.depositAt(0,1,0)
  const {x,y,z} = ore
  state.terrain.cut({x,y:y+0.5,z,radius:0.41})
  state.levels.radius = 5
  state.cargo[2] = 7
  const charge = state.charge
  assert.ok(state.terrain.density(x,y,z)>0)
  const hit = excavate(state,{deposit:ore})
  assert.equal(hit.status,'ore')
  assert.ok(hit.area)
  assert.ok(state.terrain.density(x,y,z)<0)
  assert.equal(state.terrain.cuts.length,2)
  assert.equal(state.charge,charge-1)
  assert.equal(state.cargo[ore.mineral],1)
  assert.equal(state.cargo.reduce((a,b)=>a+b),8)
  const peer = createGame(5)
  state.terrain.cuts.forEach(edit => peer.terrain.cut(edit))
  assert.deepEqual(peer.terrain.collected,state.terrain.collected)
  assert.equal(peer.cargo.reduce((a,b)=>a+b),0)
})
