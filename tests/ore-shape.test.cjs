const test = require('node:test')
const assert = require('node:assert/strict')
const Soil = require('../terrain.js')

test('neighbouring stones form a slanted bed and have stable, elongated silhouettes', () => {
  const terrain = Soil.create(5,[])
  const a = terrain.depositAt(0,0,0), b = terrain.depositAt(1,0,0)
  const shape = Soil.oreShape(a)
  assert.deepEqual(shape,Soil.oreShape({...a}))
  assert.ok(Math.abs(shape.yaw-Soil.oreShape(b).yaw)<.4)
  assert.ok(Math.abs(shape.tilt-Soil.oreShape(b).tilt)<.25)
  assert.ok(shape.length>shape.width*1.6 && shape.length>shape.height*2.7)
})

test('the exposed tip can be mined beyond the old sphere, but the air next to it cannot', () => {
  const terrain = Soil.create(5,[])
  const ore = terrain.depositAt(0,0,0)
  const {yaw,tilt,length} = Soil.oreShape(ore)
  const dx = Math.cos(yaw), dz = -Math.sin(yaw)
  const offset = length*.76
  const origin = {x:ore.x+dx*offset*Math.cos(tilt),y:1,z:ore.z+dz*offset*Math.cos(tilt)}
  assert.ok(Math.hypot(origin.x-ore.x,origin.z-ore.z)>1.28*ore.radius)
  const down = {x:0,y:-1,z:0}
  const distance = Soil.oreContact(ore,origin,down)
  assert.ok(distance>1 && distance<2)
  assert.equal(Soil.oreContact(ore,{x:ore.x-dz*length,y:1,z:ore.z+dx*length},down),Infinity)
  assert.equal(terrain.isExposed(ore),false)
  terrain.cut({x:origin.x,y:1-distance,z:origin.z,radius:.085,blast:false})
  assert.ok(terrain.density(ore.x,ore.y,ore.z)>0)
  assert.equal(terrain.isExposed(ore),true)
})
