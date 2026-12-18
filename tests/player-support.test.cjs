const assert = require('node:assert/strict')
const test = require('node:test')
const { bodyIntersects, stepUp, verticalContact } = require('../terrain.js')

const collisionFor = terrain => (x, y, z) => bodyIntersects(terrain, x, y, z)

test('a blocked descent restores footing without horizontal movement', () => {
  const terrain = { density: (x, y) => -x - (y + 3) * 0.1 }
  const player = { x: 0.179, y: -3.1, z: 0 }
  const collides = collisionFor(terrain)
  assert.equal(collides(player.x, player.y, player.z), false)
  assert.equal(collides(player.x, player.y - 0.04, player.z), true)
  const contact = verticalContact(collides, player, -0.04)
  assert.deepEqual(contact, {y: player.y, grounded: true, blocked: true})
  assert.equal(collides(player.x, contact.y, player.z), false)
})

test('broad ground and a solid platform stop a fall and allow refuelling', () => {
  const terrain = { density: (x, y) => -4 - y }
  const player = { x: 0, y: -4.04, z: 0 }
  const ground = verticalContact(collisionFor(terrain), player, -0.04)
  assert.equal(ground.grounded, true)
  assert.equal(ground.blocked, true)
  assert.equal(ground.y, player.y)
  const platform = verticalContact((x, y) => y < 0.14, { x: 0, y: 0.14, z: 0 }, -0.04)
  assert.equal(platform.grounded, true)
  assert.equal(platform.blocked, true)
})

test('a ceiling stops upwards movement and a tight landing still allows jumping', () => {
  const player = { x: 0, y: -3, z: 0 }
  const ceiling = verticalContact((x, y) => y > player.y, player, 0.04)
  assert.equal(ceiling.grounded, false)
  assert.equal(ceiling.blocked, true)
  const snag = { density: (x, y) => Math.abs(x) > 0.085 && y < -2.985 ? 0.05 : -1 }
  const snagged = verticalContact(collisionFor(snag), player, -0.04)
  assert.equal(snagged.grounded, true)
  assert.equal(snagged.blocked, true)
})

test('a player wedged between a lip and an overhang can step diagonally into clear space', () => {
  const player = { x: 0, y: 0, z: 0 }
  const collides = (x, y) => y < x * 0.6 || y > 0.035 + x * 1.5
  assert.equal(collides(0.05, 0), true)
  assert.equal(collides(0, 0.09), true)
  const position = stepUp(collides, player, 0.05, 0)
  assert.ok(position)
  assert.equal(position.x, 0.05)
  assert.ok(position.y > 0)
  assert.equal(collides(position.x, position.y), false)
  const ledge = stepUp((x, y) => x > 0.01 && y < 0.15, player, 0.05, 0)
  assert.ok(ledge.x === .05 && ledge.z === 0 && ledge.y >= .15 && ledge.y < .152)
  assert.equal(stepUp((x, y) => y < x * 0.6 || x > 0.024 && x < 0.042, player, 0.05, 0), null)
})

test('a short step down finds the closest safe footing but leaves a ledge open', () => {
  const { followGround } = require('../terrain.js')
  const player = {x:1,y:0,z:0}
  const floor = (x,y) => y < -.047
  const y = followGround(floor,player,.09)
  assert.ok(y>=-.047 && y<-.044)
  assert.equal(followGround((x,y)=>y<-.18,player,.09),null)
  const lip = followGround((x,y)=>y<-.03 && y>-.07,player,.10)
  assert.ok(lip !== null && lip>=-.03 && lip<-.029)
  assert.equal(followGround(()=>false,player,.10),null)
  assert.deepEqual(player,{x:1,y:0,z:0})
})

test('running over uneven lips keeps the feet on the first supporting surface', () => {
  const player = {x:0,y:0,z:0}
  for (const height of [.095,.19,.23,.315]) {
    const floor = (x,y) => y < (x > .02 ? height : 0)
    const step = stepUp(floor,player,.05,0)
    assert.ok(step && step.y >= height && step.y < height+.002)
  }
  assert.equal(stepUp((x,y)=>x>.02 && y<.36,player,.05,0),null)
})

test('running can deflect around a slanted edge without crossing a wall', () => {
  const { deflectStep } = require('../terrain.js')
  const player = {x:0,y:0,z:0}
  for (const side of [-1,1]) {
    const wall = (x,y,z)=>x+side*z*2>.012
    const next = deflectStep(wall,player,.05,0)
    assert.ok(next && next.x>.02 && next.z*side<0 && Math.hypot(next.x,next.z)<=.05)
    assert.ok(!wall(next.x,0,next.z))
  }
  assert.equal(deflectStep(x=>x>.001,player,.05,0),null)
})

test('jetpack glides past ridges on either shoulder without crossing solid terrain', () => {
  const { glideUp } = require('../terrain.js')
  for (const [nx,nz] of [[1,0],[-1,0],[.6,-.8],[-.8,-.6]]) {
    const terrain={density:(x,y,z)=>x*nx+z*nz-.22+Math.min(.16,Math.max(0,(y+4)*.68))}
    const collides=collisionFor(terrain)
    const p={x:0,y:-5.75,z:0}
    assert.ok(!collides(p.x,p.y,p.z))
    for (let i=0;i<42;i++) {
      const next = collides(p.x,p.y+.04,p.z) ? glideUp(terrain,collides,p,.04) : {...p,y:p.y+.04}
      assert.ok(next)
      assert.ok(next.y>p.y && next.y<=p.y+.04)
      assert.ok(Math.hypot(next.x-p.x,next.z-p.z)<=.04)
      assert.ok(!collides(next.x,next.y,next.z))
      Object.assign(p,next)
    }
    assert.ok(p.y>-4.55 && p.x*nx+p.z*nz<-.1)
  }
})

test('jetpack cannot pass through a ceiling, a sealed lip or a thin side wall', () => {
  const { glideUp } = require('../terrain.js')
  const p={x:0,y:-4,z:0}
  const ceiling={density:(x,y)=>y+2.33}
  assert.equal(glideUp(ceiling,collisionFor(ceiling),p,.04),null)
  const slope={density:(x,y)=>x-.21+Math.max(0,y+2.40)}
  const wall=(x,y,z)=>x<-.001 || bodyIntersects(slope,x,y,z)
  assert.equal(glideUp(slope,wall,p,.05),null)
  assert.deepEqual(p,{x:0,y:-4,z:0})
})

test('jetpack eases around a short flat lip but cannot cross a thin obstacle', () => {
  const { glideUp } = require('../terrain.js')
  const terrain={density:(x,y)=>x<.045 && y>-2.32 ? .1 : -.1}
  const collides=collisionFor(terrain)
  const p={x:0,y:-4,z:0}
  assert.ok(collides(p.x,p.y+.04,p.z))
  const wall=(x,y,z)=>x>.014 && x<.027 || collides(x,y,z)
  assert.equal(glideUp(terrain,wall,p,.04),null)
  for (let i=0;i<8 && collides(p.x,p.y+.04,p.z);i++) {
    const next=glideUp(terrain,collides,p,.04)
    assert.ok(next && next.x>p.x && next.x-p.x<=.04)
    assert.ok(!collides(next.x,next.y,next.z))
    Object.assign(p,next)
  }
  assert.ok(!collides(p.x,p.y+.04,p.z))
})
