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
  assert.equal(t.lava.contact({...p,y:Math.max(...flow.cells.map(q=>q.y))+.3},flow.started+8500),false)
  const loaded = game.restore(game.serialize(state))
  const ground = loaded.terrain
  assert.equal(ground.lava.active.size,1)
  assert.equal(ground.coolLava(flow.started+9999).length,0)
  assert.equal(ground.coolLava(flow.started+10000).filter(c=>!c.trail).length,1)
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

test('lava drops down a shaft and pools on the floor before rising', () => {
  const makeLava = require('../lava.js')
  const t = makeLava(5,game.noise,(x,y,z)=>Math.max(source.y-4-y,Math.abs(x-source.x)-2,Math.abs(z-source.z)-2))
  const source=t.channels[0][40]
  const edit={...source,radius:.4}
  t.open(edit)
  const {cells} = edit.flow
  assert.ok(cells.length>60)
  assert.ok(cells.every(p=>p.y < source.y-3))
  assert.ok(cells.every(p=>Math.hypot(p.x-source.x,p.z-source.z)<1.8))
  assert.ok(cells.every((p,i)=>!i || p.y>=cells[i-1].y))
  assert.ok(t.contact(cells[0],edit.flow.started+3000))
  assert.equal(t.contact(source,edit.flow.started+8500),false)
})

test('lava fills the low side of a step and never crosses a closed wall', () => {
  const makeLava = require('../lava.js')
  const t=makeLava(5,game.noise,(x,y,z)=>{
    const dx=x-source.x
    return Math.max(.09-Math.abs(dx-.875),source.y-(dx<-.4?1.2:.26)-y)
  })
  const source=t.channels[0][40]
  const edit={...source,radius:.4}
  t.open(edit)
  const {cells}=edit.flow
  assert.ok(cells.every(p=>p.x<source.x+.875))
  const low=cells.filter(p=>p.y<source.y-.5)
  assert.ok(low.length>10)
  assert.ok(Math.max(...low.map(p=>p.delay))<Math.min(...cells.filter(p=>p.y>source.y).map(p=>p.delay)))
})

test('opening a drain before cooling redirects the pool without resetting its timer', () => {
  const makeLava = require('../lava.js')
  let drain=false
  const t=makeLava(5,game.noise,(x,y,z)=>source.y-(drain && x>source.x+.3 ? 3 : .18)-y)
  const source=t.channels[0][40]
  t.open({...source,radius:.4})
  const [first]=t.active.values()
  drain=true
  const edit={...source,x:source.x+.45,radius:.5}
  t.open(edit)
  const [next]=t.active.values()
  assert.equal(next.started,first.started)
  assert.ok(next.cells.some(p=>p.y<source.y-2.5))
  assert.ok(edit.redirects.length)
  const other=makeLava(5,game.noise,()=>1)
  other.apply({flow:first})
  other.apply(JSON.parse(JSON.stringify(edit)))
  assert.deepEqual([...other.active.values()],[next])
})

test('the breach is visible immediately and ordinary pools fill in under two seconds', () => {
  const makeLava = require('../lava.js')
  for (const width of [.15,.65,2]) {
    const t=makeLava(5,game.noise,(x,y,z)=>Math.max(source.y-.15-y,
      Math.abs(x-source.x)-width,Math.abs(z-source.z)-width))
    const source=t.channels[0][40]
    const edit={...source,radius:.4}
    t.open(edit)
    const {cells,started}=edit.flow
    assert.equal(cells[0].delay,0)
    assert.ok(Math.max(...cells.map(p=>p.delay))<1800)
    assert.ok(t.ray({...source,y:source.y+.8},{x:0,y:-1,z:0},1,started)<.8)
  }
})

test('lava spreads into both side pockets before freezing and never piles above the breach', () => {
  const makeLava = require('../lava.js')
  const t = makeLava(5,game.noise,(x,y,z)=>{
    const dx=Math.abs(x-source.x), dz=Math.abs(z-source.z)
    return Math.max(source.y-(dx>.5 ? 1.2 : .1)-y, dz-(dx>.5 ? 1.4 : .15))
  })
  const source=t.channels[0][40]
  const edit={...source,radius:.4}
  t.open(edit)
  const {cells}=edit.flow
  assert.ok(cells.every(p=>p.y<=source.y))
  for (const sign of [-1,1]) {
    const pocket=cells.filter(p=>(p.x-source.x)*sign>.5)
    assert.ok(pocket.some(p=>p.y<source.y-1))
    assert.ok(pocket.some(p=>p.y<source.y-.75 && Math.abs(p.z-source.z)>=.75))
    assert.ok(pocket.every(p=>p.y<source.y-.75))
    assert.ok(pocket.every(p=>p.y<=source.y-1 || pocket.some(q=>
      p.x===q.x && p.z===q.z && Math.abs(p.y-q.y-.22)<.001)))
  }
})

test('a narrow opening cannot form a vertical lava pillar above its source', () => {
  const makeLava = require('../lava.js')
  const t=makeLava(5,game.noise,(x,y,z)=>Math.max(source.y-.1-y,Math.hypot(x-source.x,z-source.z)-.4))
  const source=t.channels[0][40]
  const edit={...source,radius:.4}
  t.open(edit)
  assert.ok(edit.flow.cells.every(p=>p.y===source.y))
})

test('a shallow lip carries an immediate trickle to the lower basin without a frozen ridge', () => {
  const makeLava=require('../lava.js')
  const t=makeLava(5,game.noise,(x,y,z)=>{
    const dx=x-source.x
    return source.y+(dx>.35 && dx<.65 ? .06 : dx>.65 ? -.8 : -.1)-y
  })
  const source=t.channels[0][40]
  const edit={...source,radius:.4}
  t.open(edit)
  const {cells,streams}=edit.flow
  assert.ok(cells.some(p=>p.x>source.x+.7 && p.y<source.y-.5))
  assert.ok(cells.every(p=>p.y<=source.y))
  assert.ok(streams.some(p=>p.delay===0 && p.x===source.x && p.z===source.z))
})

test('lava drains down a long staircase and coats the upper ledge', () => {
  const makeLava=require('../lava.js')
  const t=makeLava(5,game.noise,(x,y,z)=>{
    const dx=x-source.x
    const depth=.1+Math.min(5,Math.max(0,Math.floor(dx+.5)))*.88
    return Math.max(source.y-depth-y, Math.abs(z-source.z)-.65)
  })
  const source=t.channels[0][40]
  const edit={...source,radius:.4}
  t.open(edit)
  const {cells,streams,started}=edit.flow
  assert.ok(cells.length>5)
  assert.ok(cells.every(p=>p.x>source.x+4 && p.y<source.y-4))
  assert.ok(streams.some(p=>p.x>source.x+2 && p.y<source.y-1))
  assert.equal(t.contact(source,started+8500),true)
  assert.equal(t.contact(cells[0],started+8500),true)
  assert.ok(Number.isFinite(t.ray({...cells[0],y:cells[0].y+.5},{x:0,y:-1,z:0},1,started+8500)))
})

test('a thick stream advances slowly, drains in midair and coats the floor', () => {
  const makeLava=require('../lava.js')
  const t=makeLava(5,game.noise,(x,y,z)=>Math.max(Math.abs(z-source.z)-.8,
    source.y-.1-.88*Math.min(5,Math.max(0,Math.floor(x-source.x+.5)))-y))
  const source=t.channels[0][40]
  const edit={...source,radius:.4}
  t.open(edit)
  const {cells,streams,started}=edit.flow
  assert.ok(streams.some(p=>p.delay===0))
  assert.ok(cells[0].delay>3200 && cells[0].delay<5100)
  const edge={...source,z:source.z+.30}
  assert.ok(t.contact(edge,started+6200))
  assert.ok(Number.isFinite(t.ray({...edge,y:edge.y+.5},{x:0,y:-1,z:0},1,started+6200)))
  assert.equal(t.contact(source,started+8500),true)
  assert.ok(t.contact(cells[0],started+9800))
  assert.ok(streams.every(p=>p.grounded || (p.until>p.delay && p.until<10000)))
})

test('a shallow pocket fills to its rim and spills into the lower tunnel', () => {
  const makeLava=require('../lava.js')
  const t=makeLava(5,game.noise,(x,y,z)=>{
    const dx=x-source.x
    const depth=dx<.4 ? .33 : dx<.8 ? .06 : 3.2
    return Math.max(source.y-depth-y,Math.abs(z-source.z)-.8)
  })
  const source=t.channels[0][40]
  const edit={...source,radius:.4}
  t.open(edit)
  const {cells,streams,started}=edit.flow
  assert.ok(cells.length>12)
  assert.ok(cells.every(p=>p.y<source.y-2.5))
  assert.ok(streams.some(p=>p.x>source.x+.4 && p.y>=source.y-.1))
  assert.ok(streams.every(p=>p.y<=source.y+.12))
  assert.ok(t.contact(source,started+3000))
  assert.ok(streams.some(p=>p.grounded && p.y<source.y-.1))
})

test('supported lava leaves shovel-proof basalt along its path, but falls leave no floating rock', () => {
  const state=game.createGame(5), t=state.terrain
  const floor={x:-3,y:-5,z:0}, air={x:0,y:-4,z:0}, pool={x:3,y:-7,z:0}
  for (const p of [floor,air,pool]) t.cut({...p,radius:1,blast:true})
  const flow={id:99,started:100,...floor,cells:[{...pool,delay:1500}],streams:[
    {...floor,delay:0,grounded:true},{...air,delay:300,until:8100}]}
  t.cut({...floor,radius:.4,flow})
  t.coolLava(10100)
  const restored=game.restore(JSON.parse(JSON.stringify(game.serialize(state))))
  for (const terrain of [t,restored.terrain]) {
    assert.ok(terrain.basaltAt(floor.x,floor.y,floor.z)>0)
    assert.ok(terrain.basaltAt(pool.x,pool.y,pool.z)>0)
    assert.ok(terrain.density(air.x,air.y,air.z)<0)
  }
  assert.equal(game.excavate(restored,{point:floor,direction:{x:0,y:-1,z:0}}).status,'basalt')
  game.detonate(restored,floor)
  assert.ok(restored.terrain.basaltAt(floor.x,floor.y,floor.z)<0)
})

test('new lava keeps its increased width through cooling while old saves retain their shape', () => {
  const makeLava=require('../lava.js')
  const t=makeLava(5,game.noise,(x,y,z)=>Math.max(source.y-.1-y,Math.hypot(x-source.x,z-source.z)-.2))
  const source=t.channels[0][40]
  const edit={...source,radius:.4}
  t.open(edit)
  const {flow}=edit
  const side={...source,x:source.x+.35}
  const hit=t.ray({...side,y:side.y+.8},{x:0,y:-1,z:0},1,flow.started+2000)
  assert.ok(Number.isFinite(hit))
  const crust={...source,crust:flow.id}
  t.apply(crust)
  assert.ok(t.field(crust,side.x,side.y,side.z)>0)
  const legacy=makeLava(5,game.noise,()=>1)
  legacy.apply({flow:{id:flow.id,cells:flow.cells}})
  legacy.apply(crust)
  assert.ok(legacy.field(crust,side.x,side.y,side.z)<0)
})
