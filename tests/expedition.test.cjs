const assert = require('node:assert/strict')
const test = require('node:test')
const game = require('../logic.js')

test('new expeditions have over 100 m of diggable ground and a deep final objective', () => {
  const state = game.createGame(17)
  assert.ok(state.terrain.bedrock(0, -104, 0) < 0)
  assert.ok(game.capsules.at(-1).depth >= 100)
})

test('credits buy placeable lamps and a wider shovel', () => {
  const state = game.createGame(17)
  const point = { x: 0.5, y: 0, z: 0.5 }
  const direction = { x: 0, y: -1, z: 0 }
  game.excavate(state, { point, direction })
  const starting = state.terrain.cuts[0].radius
  assert.ok(starting < 0.5)
  assert.equal(game.buyLamp(state), false)
  state.cargo[game.minerals.findIndex(mineral => mineral.key === 'gold')] = 2
  game.exchange(state)
  assert.equal(game.buyLamp(state), true)
  assert.equal(game.mountLamp(state, { x: 0.5, y: -0.15, z: 0.5 }), true)
  assert.equal(game.mountLamp(state, { x: 0.5, y: -0.15, z: 0.5 }), false)
  assert.equal(game.buy(state, 'radius'), true)
  game.excavate(state, { point: { ...point, x: 1.5 }, direction })
  assert.ok(state.terrain.cuts[1].radius > starting && state.terrain.cuts[1].radius < starting * 1.15)
  const reopened = game.restore(JSON.parse(JSON.stringify(game.serialize(state))))
  assert.equal(reopened.placedLamps.length, 1)
  assert.equal(reopened.lamps, 0)
  assert.equal(reopened.terrain.cuts.length, 2)
})

test('undercutting an isolated pillar removes its rock and mounted lamp across saves', () => {
  const state = game.createGame(5)
  const {terrain} = state
  for (const y of [-.25,-.65]) {
    for (let index=0;index<12;index++) {
      const angle = index * Math.PI/6
      terrain.cut({x:.98*Math.cos(angle),y,z:.98*Math.sin(angle),radius:.64})
    }
  }
  state.lamps = 2
  const intoPillar = {x:-1,y:0,z:0}
  assert.equal(game.mountLamp(state,{x:.7,y:-.18,z:0},intoPillar),false)
  assert.equal(state.lamps,2)
  const side = game.traceGround(terrain,{x:.7,y:-.18,z:0},intoPillar,1)
  assert.equal(game.mountLamp(state,side.point,intoPillar),true)
  assert.ok(terrain.density(0,-.18,0)>0)
  const saved = game.restore(JSON.parse(JSON.stringify(game.serialize(state))))
  assert.deepEqual(saved.placedLamps,state.placedLamps)

  state.levels.radius = 2
  const radius = game.shovelRadius(state)
  const result = game.excavate(state,{point:{x:0,y:-1.03+radius*.33,z:0},direction:{x:0,y:-1,z:0}})
  assert.equal(result.lampsChanged,true)
  const cut = terrain.cuts.at(-1)
  assert.ok(cut.collapsed.length>0)
  assert.ok(terrain.density(0,-.18,0)<0)
  assert.ok(terrain.density(0,-2.5,0)>0)
  assert.equal(state.placedLamps.length,0)
  saved.terrain.cut(cut)
  assert.equal(saved.terrain.density(0,-.18,0),terrain.density(0,-.18,0))
  const reopened = game.restore(JSON.parse(JSON.stringify(game.serialize(state))))
  assert.ok(reopened.terrain.density(0,-.18,0)<0)
  assert.equal(reopened.placedLamps.length,0)
})

test('undermined ore disappears after a cut, replay and loading an older shaft', () => {
  const state = game.createGame(5)
  const ore = state.terrain.depositAt(0, 1, 0)
  const {x, y, z} = ore
  const edit = {x, y, z, radius: 0.6}
  state.terrain.excavate(edit)
  assert.equal(state.terrain.depositAt(0, 1, 0), undefined)
  assert.equal(game.excavate(state, {deposit: ore}).status, 'empty')
  assert.equal(game.cargoCount(state), 0)
  const peer = game.createGame(5)
  peer.terrain.cut(JSON.parse(JSON.stringify(edit)))
  assert.ok(peer.terrain.collected.has(ore.id))
  const restored = game.restore({version: 7, seed: 5, cuts: [{x, y, z, radius: 0.6}]})
  assert.equal(restored.terrain.depositAt(0, 1, 0), undefined)
})

test('a long floating pillar falls across chunk boundaries, including on old saves', () => {
  const state = game.createGame(5)
  const {terrain} = state
  for (let y = -0.25; y > -4.6; y -= 0.5) {
    for (let i = 0; i < 12; i++) {
      const angle = i * Math.PI / 6
      terrain.cut({x: Math.cos(angle), y, z: Math.sin(angle), radius: 0.64})
    }
  }
  assert.ok(terrain.density(0,-0.5,0) > 0)
  const end = {x: 0, y: -4.7, z: 0, radius: 0.86}
  const old = JSON.parse(JSON.stringify(game.serialize(state)))
  old.cuts.push({...end})
  terrain.excavate(end)
  for (const ground of [terrain, game.restore(old).terrain, game.restore(game.serialize(state)).terrain]) {
    assert.ok(ground.density(0,-0.5,0) < 0)
    assert.ok(ground.density(0,-3.5,0) < 0)
    assert.ok(ground.density(0,-6,0) > 0)
  }
})
