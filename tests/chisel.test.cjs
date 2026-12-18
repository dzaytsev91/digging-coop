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

test('every flow gets a diamond with a thirty percent chance of one extra',()=>{
  let doubles=0
  for(let seed=1;seed<=10000;seed++){
    const count=soil.lavaDiamondCount(seed,0)
    assert.ok(count===1 || count===2)
    if(count===2) doubles++
  }
  assert.ok(doubles>2850 && doubles<3150)
  for(const seed of [1,3,4,5,6,7,13]){
    const {t,flow}=pool(seed)
    t.coolLava(flow.started+10000)
    assert.equal(gems(t).length,soil.lavaDiamondCount(seed,0))
  }
})

test('two miners see the same pair and collecting either gem leaves the other in place',()=>{
  const {s,t,flow}=pool(3)
  t.coolLava(flow.started+10000)
  const pair=gems(t)
  assert.equal(pair.length,2)
  const [a,b]=pair
  assert.notEqual(a.id,b.id)
  assert.ok(Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z)>.4)
  for(const [first,other] of [[a,b],[b,a]]){
    const peer=game.restore(game.serialize(s),undefined,{fromServer:true})
    assert.deepEqual(gems(peer.terrain),pair)
    peer.terrain.collect(first.id)
    const saved=game.restore(game.serialize(peer))
    assert.deepEqual(gems(saved.terrain),[other])
    saved.terrain.collect(other.id)
    assert.deepEqual(gems(game.restore(game.serialize(saved)).terrain),[])
  }
})

test('a one-cell pool still holds two distinct diamonds on a bonus roll',()=>{
  const t=game.createGame(3).terrain
  const p={x:1,y:-22,z:1}
  t.cut({...p,radius:.35,flow:{...p,id:0,started:0,cells:[p],streams:[]}})
  t.coolLava(10000)
  const [a,b]=gems(t)
  assert.ok(a && b)
  assert.ok(Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z)>=a.radius+b.radius)
  for(const gem of [a,b]) assert.ok(t.basaltAt(gem.x,gem.y,gem.z)>0)
})

test('a surface diamond protrudes from basalt, stays attached and takes one chisel hit',()=>{
  const {s,t,flow}=pool(22)
  assert.equal(gems(t).length,0)
  t.coolLava(flow.started+10000)
  const [gem]=gems(t)
  assert.ok(gem)
  assert.equal(gems(t).length,1)
  assert.ok(t.isExposed(gem))
  assert.ok(t.density(gem.x,gem.y,gem.z)<0)
  assert.ok(t.basaltAt(gem.x,gem.y-gem.radius*.75,gem.z)>0)
  const hit=game.traceGround(t,{x:gem.x,y:gem.y+.3,z:gem.z},down,1)
  assert.ok(hit && hit.point.y<gem.y && hit.point.y>gem.y-.1)
  const peer=game.restore(game.serialize(s),undefined,{fromServer:true})
  assert.deepEqual(gems(peer.terrain),[gem])
  assert.equal(game.excavate(s,{deposit:gem}).status,'chisel')
  s.chisel=true
  assert.equal(game.excavate(s,{deposit:gem}).status,'ore')
  assert.equal(s.cargo[gem.mineral],1)
  assert.deepEqual(gems(game.restore(game.serialize(s)).terrain),[])
})

test('surface diamonds use each of the six faces and stay attached to the crust',()=>{
  const centre={x:1,y:-22,z:1}
  const faces=[[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]
  for(const [i,seed] of [7,8,22,58,1,21].entries()){
    const s=game.createGame(seed),t=s.terrain
    t.cut({...centre,radius:1,flow:{...centre,id:0,started:0,cells:[centre],streams:[]}})
    t.coolLava(10000)
    const [gem]=gems(t)
    const [dx,dy,dz]=faces[i]
    const projection=(gem.x-centre.x)*dx+(gem.y-centre.y)*dy+(gem.z-centre.z)*dz
    assert.ok(projection > (dy ? .2 : .32))
    assert.ok(t.isExposed(gem))
    assert.ok(t.basaltAt(gem.x-dx*.1,gem.y-dy*.1,gem.z-dz*.1)>0)
    assert.deepEqual(gems(game.restore(game.serialize(s)).terrain),[gem])
  }
})

test('a blocked bottom face keeps the diamond beneath the pool instead of moving it to the top',()=>{
  const t=game.createGame(58).terrain
  const p={x:1,y:-22,z:1}
  t.cut({...p,y:p.y+.15,radius:.3,flow:{...p,id:0,started:0,cells:[p],streams:[]}})
  t.coolLava(10000)
  const [gem]=gems(t)
  assert.ok(gem.y<p.y && t.basaltAt(gem.x,gem.y,gem.z)>0)
  assert.equal(t.isExposed(gem),false)
  t.cut({...p,y:p.y-.45,radius:.38,shovel:true,strata:true})
  assert.ok(t.isExposed(gem))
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
  assert.equal(gems(t).length,1)
  saved.cuts.at(-1).diamond={x,y,z}
  const restored=game.restore(saved)
  const [gem]=gems(restored.terrain)
  assert.ok(gem)
  assert.deepEqual([gem.x,gem.y,gem.z],[x,y,z])
  restored.terrain.collect(gem.id)
  assert.equal(gems(game.restore(game.serialize(restored)).terrain).length,0)
})
