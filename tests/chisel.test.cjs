const test = require('node:test')
const assert = require('node:assert/strict')
const game = require('../logic.js')
const soil = require('../terrain.js')
const down = {x:0,y:-1,z:0}
const all = {xMin:-13,xMax:13,yMin:-112,yMax:0,zMin:-13,zMax:13}
const gems = t => t.nearby(all).filter(o=>o.kimberlite)
function pool(seed=4) {
  const s = game.createGame(seed)
  const t = s.terrain, p = t.lava.channels[0][24]
  t.cut({...p,radius:1.35})
  t.excavate({...p,radius:.65,blast:true})
  const [flow] = t.lava.active.values()
  assert.equal(flow.id,0)
  return {s,t,flow}
}

test('the chisel is a permanent purchase and breaks rock slowly without battery power',()=>{
  const s=game.createGame(5)
  s.credits=179
  assert.equal(game.buyChisel(s),false)
  s.credits++
  assert.ok(game.buyChisel(s))
  assert.equal(s.credits,0)
  s.credits=200
  assert.equal(game.buyChisel(s),false)
  assert.equal(s.credits,200)
  const p=s.terrain.rocks[0]
  s.charge=0
  const result=game.excavate(s,{point:p,direction:down})
  assert.equal(result.status,'dug')
  const cut=s.terrain.cuts.at(-1)
  assert.equal(cut.chisel,true)
  assert.equal(cut.radius,.17)
  assert.equal(game.chiselTime,1.6)
  assert.equal(s.charge,0)
  const restored=game.restore(game.serialize(s))
  assert.ok(restored.chisel)
  assert.ok(restored.terrain.density(p.x,p.y,p.z)<0)
  assert.ok(restored.terrain.density(p.x+.3,p.y,p.z)>0)
  assert.equal(game.excavate(s,{point:{x:0,y:-112,z:0},direction:down}).status,'solid')
  assert.equal(game.excavate(s,{point:{x:0,y:0,z:0},direction:down}).status,'charge')
})

test('one deterministic roll per eruption, about thirty percent, independent of pool size',()=>{
  let found=0
  for(let seed=1;seed<=10000;seed++) if(soil.hasLavaDiamond(seed,0)) found++
  assert.ok(found>2850 && found<3150)
  const {t,flow}=pool(5)
  t.coolLava(flow.started+10000)
  assert.equal(gems(t).length,0)
})

test('the expanded diamond roll produces the same gem for a live miner and a joining peer',()=>{
  const {s,t,flow}=pool(3)
  t.coolLava(flow.started+10000)
  const [gem]=gems(t)
  assert.ok(gem)
  const peer=game.restore(game.serialize(s),undefined,{fromServer:true})
  assert.deepEqual(gems(peer.terrain),[gem])
  t.collect(gem.id)
  assert.deepEqual(gems(game.restore(game.serialize(s)).terrain),[])
})

test('a cooled diamond is hidden, exposed by small chips, then mined and sold once',()=>{
  const {s,t,flow}=pool()
  s.chisel=true
  s.charge=0
  assert.equal(gems(t).length,0)
  assert.equal(game.excavate(s,{lava:true,point:flow.cells[0],direction:down}).status,'lava')
  t.coolLava(flow.started+10000)
  const [gem]=gems(t)
  assert.equal(gems(t).length,1)
  assert.equal(gem.mineral,12)
  assert.equal(t.isExposed(gem),false)
  for(let i=0;i<12 && !t.isExposed(gem);i++){
    const origin={x:gem.x,y:gem.y+1,z:gem.z}
    const hit=game.traceGround(t,origin,down,2)
    assert.ok(hit)
    const result=game.excavate(s,{...hit,direction:down})
    assert.equal(result.status,'dug')
    assert.ok(t.basaltAt(hit.point.x,hit.point.y,hit.point.z)<0)
  }
  assert.ok(t.isExposed(gem))
  const restored=game.restore(game.serialize(s))
  const [same]=gems(restored.terrain)
  assert.deepEqual(same,gem)
  assert.ok(restored.terrain.isExposed(same))
  restored.cargo[0]=8
  assert.equal(game.excavate(restored,{deposit:same}).status,'full')
  restored.cargo.fill(0)
  assert.equal(game.excavate(restored,{deposit:same}).status,'ore')
  assert.equal(game.excavate(restored,{deposit:same}).status,'empty')
  assert.equal(game.exchange(restored),250)
  assert.equal(gems(game.restore(game.serialize(restored)).terrain).length,0)
})

test('blasting the kimberlite destroys the diamond without paying for it',()=>{
  const {s,t,flow}=pool()
  t.coolLava(flow.started+10000)
  const [gem]=gems(t)
  game.detonate(s,gem)
  assert.equal(gems(t).length,0)
  assert.equal(game.cargoValue(s),0)
})

test('a saved diamond position lets a single cooled pool contain a collectible test gem',()=>{
  const {s,t,flow}=pool(5)
  const {x,y,z}=flow.cells[0]
  t.coolLava(flow.started+10000)
  const saved=game.serialize(s)
  assert.equal(gems(t).length,0)
  saved.cuts.at(-1).diamond={x,y,z}
  const restored=game.restore(saved)
  const [gem]=gems(restored.terrain)
  assert.ok(gem)
  assert.deepEqual([gem.x,gem.y,gem.z],[x,y,z])
  restored.terrain.collect(gem.id)
  assert.equal(gems(game.restore(game.serialize(restored)).terrain).length,0)
})
