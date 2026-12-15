const assert = require('node:assert/strict')
const test = require('node:test')
const { bodyIntersects, stepUp, verticalContact } = require('../terrain.js')

const collisionFor = terrain => (x, y, z) => bodyIntersects(terrain, x, y, z)

test('a steep shaft wall slides the player into the shaft without grounding them', () => {
  const terrain = { density: (x, y) => -x - (y + 3) * 0.1 }
  const player = { x: 0.179, y: -3.1, z: 0 }
  const collides = collisionFor(terrain)
  assert.equal(collides(player.x, player.y, player.z), false)
  assert.equal(collides(player.x, player.y - 0.04, player.z), true)
  const contact = verticalContact(terrain, collides, player, -0.04)
  assert.equal(contact.grounded, false)
  assert.equal(contact.blocked, false)
  assert.ok(Math.abs(contact.x - player.x - 0.024) < 1e-9)
  assert.equal(contact.y, player.y - 0.04)
  assert.equal(collides(contact.x, contact.y, contact.z), false)
})

test('broad ground and a solid platform stop a fall and allow refuelling', () => {
  const terrain = { density: (x, y) => -4 - y }
  const player = { x: 0, y: -4.04, z: 0 }
  const ground = verticalContact(terrain, collisionFor(terrain), player, -0.04)
  assert.equal(ground.grounded, true)
  assert.equal(ground.blocked, true)
  assert.equal(ground.y, player.y)
  const platform = verticalContact(terrain, (x, y) => y < 0.14, { x: 0, y: 0.14, z: 0 }, -0.04)
  assert.equal(platform.grounded, true)
  assert.equal(platform.blocked, true)
})

test('a ceiling stops upwards movement and an enclosed snag gives no footing', () => {
  const terrain = { density: () => -1 }
  const player = { x: 0, y: -3, z: 0 }
  const ceiling = verticalContact(terrain, (x, y) => y > player.y, player, 0.04)
  assert.equal(ceiling.grounded, false)
  assert.equal(ceiling.blocked, true)
  const snag = { density: (x, y) => Math.abs(x) > 0.085 && y < -2.985 ? 0.05 : -1 }
  const snagged = verticalContact(snag, collisionFor(snag), player, -0.04)
  assert.equal(snagged.grounded, false)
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
  assert.deepEqual(ledge, {x: 0.05, y: 0.18, z: 0})
  assert.equal(stepUp((x, y) => y < x * 0.6 || x > 0.024 && x < 0.042, player, 0.05, 0), null)
})
