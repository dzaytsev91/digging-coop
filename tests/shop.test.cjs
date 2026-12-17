const assert = require('node:assert/strict')
const test = require('node:test')
const game = require('../logic.js')

test('speed and radius are separate purchases, with a slow starting shovel', () => {
  const state = game.createGame(5)
  state.credits = 200
  const startingTime = game.shovelTime(state)
  const radius = game.shovelRadius(state)
  assert.ok(game.buy(state, 'speed'))
  assert.ok(game.shovelTime(state) < startingTime)
  assert.equal(game.shovelRadius(state), radius)
  const time = game.shovelTime(state)
  assert.ok(game.buy(state, 'radius'))
  assert.ok(game.shovelRadius(state) > radius)
  assert.equal(game.shovelTime(state), time)
})

test('recharge costs rubles and a capacity purchase does not refill the battery', () => {
  const state = game.createGame(5)
  state.credits = 100
  state.charge = 7
  assert.ok(game.buy(state, 'battery'))
  assert.equal(state.charge, 7)
  const balance = state.credits
  assert.ok(game.recharge(state))
  assert.equal(state.charge, game.capacity(state, 'battery'))
  assert.equal(state.credits, balance - 10)
  assert.equal(game.recharge(state), false)
})

test('an emergency charge creates a debt on an empty battery and sales repay it first', () => {
  const state = game.createGame(5)
  state.charge = 0
  assert.equal(game.recharge(state), false)
  assert.ok(game.recharge(state, true))
  assert.equal(state.debt, 8)
  state.cargo[1] = 6
  game.exchange(state)
  assert.equal(state.debt, 0)
  assert.equal(state.credits, 12 - 8)
})

test('old shovel levels migrate to independent upgrades without reseting the balance', () => {
  const state = game.restore({version: 4, seed: 5, credits: 89, charge: 7, levels: { drill: 2 }})
  assert.equal(state.levels.speed, 2)
  assert.equal(state.levels.radius, 2)
  assert.equal(state.credits, 89)
  assert.equal(state.charge, 7)
})

test('buying jetpacks improves thrust and saved expeditions retain their underground location', () => {
  const state = game.createGame(5)
  state.credits = 500
  state.record = 22
  assert.equal(game.jetpackStats(state).thrust, 0)
  assert.ok(game.buy(state, 'jetpack'))
  const basic = game.jetpackStats(state)
  assert.ok(game.buy(state, 'jetpack'))
  assert.ok(game.jetpackStats(state).thrust > basic.thrust)
  assert.ok(game.jetpackStats(state).seconds > basic.seconds)
  state.position = {x: 0.5, y: -7.2, z: 1.5, yaw: 2, pitch: 0.1}
  state.fuel = 1.32
  const loaded = game.restore(JSON.parse(JSON.stringify(game.serialize(state))))
  assert.deepEqual(loaded.position, state.position)
  assert.equal(loaded.fuel, 1.32)
})

test('older geometry-only saves continue near their most recent cut instead of spawning at base', () => {
  const cuts = Array.from({length: 8}, (_, i) => ({x: 2.5, y: -i * 0.7, z: -2.5, radius: 0.84}))
  const state = game.restore({version: 3, seed: 5, cuts, record: 5})
  assert.ok(state.position.y < -3)
  assert.ok(Math.abs(state.position.x - 2.5) < 0.7)
  assert.ok(Math.abs(state.position.z + 2.5) < 0.7)
})

test('saving in flight above 25 m preserves position and vertical velocity', () => {
  const position = {x: 1, y: 58, z: -2, yaw: 2, pitch: 0.1, vy: -11}
  const state = game.restore({version: 6, seed: 5, position})
  assert.deepEqual(state.position, position)
})

test('recharge scales with capacity and only the unpaid amount becomes debt', () => {
  const state = game.createGame(5)
  for (const [level, price] of [8,11,14,18,24,32].entries()) {
    state.levels.battery = level
    state.charge = 1
    state.credits = price - 1
    assert.equal(game.rechargePrice(state), price)
    assert.equal(game.recharge(state,true), false)
    state.credits++
    assert.ok(game.recharge(state))
    assert.equal(state.credits, 0)
    assert.equal(state.charge, game.capacity(state,'battery'))
    state.credits = 5
    state.charge = 0
    assert.ok(game.recharge(state,true))
    assert.equal(state.debt, price - 5)
    assert.equal(state.credits, 0)
    state.debt = 0
  }
})

test('a top-up bills only missing energy, with a one ruble minimum', () => {
  const state = game.createGame(5)
  state.levels.battery = 2
  state.charge = 57
  state.credits = 5
  assert.equal(game.rechargePrice(state),5)
  assert.equal(game.fullRechargePrice(state),14)
  assert.ok(game.recharge(state))
  assert.equal(state.credits,0)
  assert.equal(game.rechargePrice(state),0)
  state.charge--
  assert.equal(game.rechargePrice(state),1)
})
