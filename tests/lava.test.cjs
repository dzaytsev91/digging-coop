const test = require('node:test')
const assert = require('node:assert/strict')
const game = require('../logic.js')

test('a breached channel spills into connected space, cools once and survives reloads', () => {
  const state = game.createGame(5)
  const t = state.terrain
  assert.ok(t.lava.channels.length > 5)
  assert.ok(t.lava.channels.every(c => c.every(p=>p.y<=-20)))
  const origin = t.lava.channels[0][24]
  t.cut({...origin,radius:1.35})
  assert.equal(t.lava.active.size,0)
  t.excavate({...origin,radius:.65,blast:true})
  const [flow] = t.lava.active.values()
  assert.ok(flow.cells.length>4)
  for(const p of flow.cells) {
    assert.ok(Math.hypot(p.x-flow.x,p.z-flow.z)<=2)
    assert.ok(t.density(p.x,p.y,p.z)<0)
  }
  const p = flow.cells[0]
  assert.equal(t.lava.contact(p,flow.started+2500),true)
  assert.equal(t.lava.contact({...p,y:p.y+1},flow.started+2500),false)
  const loaded = game.restore(game.serialize(state))
  const ground = loaded.terrain
  assert.equal(ground.lava.active.size,1)
  assert.equal(ground.coolLava(flow.started+9999).length,0)
  assert.equal(ground.coolLava(flow.started+10000).length,1)
  assert.equal(ground.lava.active.size,0)
  assert.ok(ground.density(p.x,p.y,p.z)>0)
  assert.equal(game.excavate(loaded,{point:p,direction:{x:0,y:-1,z:0}}).status,'basalt')
  const restored = game.restore(game.serialize(loaded))
  assert.ok(restored.terrain.density(p.x,p.y,p.z)>0)
  game.detonate(restored,p)
  assert.ok(restored.terrain.density(p.x,p.y,p.z)<0)
  assert.equal(restored.terrain.lava.active.size,0)
})

test('leaving lava resets exposure and death only empties the backpack', () => {
  const s = game.createGame(5)
  s.cargo[0]=4
  s.treasureCargo[1]=1
  s.credits=56
  const actor = {}
  assert.equal(game.lavaExposure(actor,true,100),false)
  assert.equal(game.lavaExposure(actor,false,3000),false)
  assert.equal(game.lavaExposure(actor,true,4000),false)
  assert.equal(game.lavaExposure(actor,true,6999),false)
  assert.equal(game.lavaExposure(actor,true,7000),true)
  game.lavaDeath(s)
  assert.equal(game.cargoCount(s)+game.treasureValue(s),0)
  assert.equal(s.credits,56)
  assert.equal(s.position.y,game.spawn.y)
})

test('hot lava blocks the shovel ray and cannot be removed before cooling', () => {
  const state = game.createGame(5)
  const t = state.terrain
  const p = t.lava.channels[0][24]
  t.excavate({...p,radius:1,blast:true})
  const [flow] = t.lava.active.values()
  const direction = {x:0,y:-1,z:0}
  const hit = game.traceGround(t,{x:p.x,y:p.y+.92,z:p.z},direction,2,flow.started+2500)
  assert.ok(hit.lava)
  assert.equal(game.excavate(state,{...hit,direction}).status,'lava')
  assert.equal(state.charge,48)
  assert.equal(game.detonate(state,p).cut,undefined)
  assert.equal(t.lava.active.size,1)
  t.coolLava(flow.started+10000)
  const frozen = game.traceGround(t,{x:p.x,y:p.y+.92,z:p.z},direction,2)
  assert.equal(game.excavate(state,{...frozen,direction}).status,'basalt')
  assert.equal(state.charge,48)
})

test('the shallow test channel opens on a new dig only and stays spent after a blast', () => {
  const g = game.createGame(600674333)
  const p={x:-2.5,y:-4.92,z:-1.5}
  g.terrain.cut({...p,y:-4.6,radius:.35,shovel:true,strata:true})
  const saved = game.restore(game.serialize(g))
  assert.equal(saved.terrain.lava.active.size,0)
  game.excavate(saved,{point:p,direction:{x:0,y:-1,z:0}})
  const [flow] = saved.terrain.lava.active.values()
  assert.equal(flow.id,0)
  saved.terrain.coolLava(flow.started+10000)
  game.detonate(saved,p)
  const after = game.restore(game.serialize(saved))
  assert.equal(after.terrain.lava.active.size,0)
  assert.ok(after.terrain.density(p.x,p.y,p.z)<0)
})
