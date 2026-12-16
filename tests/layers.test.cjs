const assert = require('node:assert/strict')
const test = require('node:test')
const game = require('../logic.js')

test('ordinary minerals dominate their usual depth bands, with occasional deeper ores', () => {
  const { terrain } = game.createGame(17)
  const expected = [
    [0, 10, ['stone']],
    [10, 30, ['stone', 'coal']],
    [30, 50, ['coal', 'copper']],
    [50, 70, ['coal', 'copper', 'iron']],
    [70, 80, ['copper', 'iron', 'silver']],
    [80, 88, ['iron', 'silver', 'gold']],
    [88, 96, ['silver', 'gold', 'platinum']],
    [96, 104, ['gold', 'platinum', 'ruby']],
    [104, 108, ['platinum', 'ruby', 'opal', 'amethyst']],
    [108, 112, ['ruby', 'sapphire', 'emerald', 'diamond']],
  ]
  for (const [minimum, maximum, keys] of expected) {
    for (let depth = minimum; depth < maximum; depth++) {
      const deposits = terrain.nearby({ xMin: -11, xMax: 11, yMin: -depth - 0.99, yMax: -depth, zMin: -11, zMax: 11 })
        .filter(deposit => deposit.mineral !== undefined)
      const actual = deposits.map(deposit => game.minerals[deposit.mineral].key)
      assert.ok(keys.every(key => actual.includes(key)), 'Missing ordinary minerals at ' + depth + ' m')
      assert.ok(actual.filter(key => keys.includes(key)).length > actual.length * .90)
      assert.ok(actual.every(key => keys.includes(key) || expected.some(([start,,deeper]) =>
        start > depth && deeper.includes(key))))
    }
  }
})

test('shallow coal and gold are rare, while coal dominates the 10–20 m layer', () => {
  const counts = [[0,0,0],[0,0,0]]
  for (const seed of [5,17,42,271,841,1024,2091,7713]) {
    const {terrain} = game.createGame(seed)
    for (let band = 0; band < counts.length; band++) {
      const deposits = terrain.nearby({xMin:-11,xMax:12,yMin:-10*(band+1)+.01,yMax:-10*band,zMin:-11,zMax:12})
      for (const deposit of deposits) {
        if (deposit.mineral === undefined) continue
        counts[band][0]++
        if (deposit.mineral === 1) counts[band][1]++
        if (deposit.mineral === 5) counts[band][2]++
      }
    }
  }
  const [[surfaceTotal,surfaceCoal,surfaceGold],[coalLayerTotal,coalLayerCoal]] = counts
  assert.ok(Math.abs(surfaceCoal/surfaceTotal-.02)<.005)
  assert.ok(surfaceGold > 0 && surfaceGold/surfaceTotal < .002)
  assert.ok(Math.abs(coalLayerCoal/coalLayerTotal-.80)<.025)
})

test('the first shovel strike takes one second and each paid upgrade reduces it', () => {
  const state = game.createGame(17)
  assert.equal(game.shovelTime(state), 1)
  assert.equal(game.buy(state, 'speed'), false)
  state.record = 108
  for (const seconds of [0.94, 0.88, 0.82, 0.74, 0.65]) {
    state.credits = game.upgrades.speed.costs[state.levels.speed]
    assert.equal(game.buy(state, 'speed'), true)
    assert.equal(game.shovelTime(state), seconds)
  }
})

test('cargo from before mineral bands preserves its mineral types and quantities', () => {
  const state = game.restore({version: 3, seed: 17, cargo: [2, 1, 1]})
  for (const [key, amount] of [['copper', 2], ['amethyst', 1], ['opal', 1]]) {
    assert.equal(state.cargo[game.minerals.findIndex(mineral => mineral.key === key)], amount)
  }
  assert.equal(game.cargoCount(state), 4)
})

test('mineral density drops by 30 percent each ten metres and stone thins out', () => {
  const counts = Array(12).fill(0)
  const stones = Array(12).fill(0)
  for (let seed=1; seed<=20; seed++) {
    const {terrain} = game.createGame(seed)
    for (let band=0; band<12; band++) {
      const area = {xMin:-11,xMax:11,zMin:-11,zMax:11,yMin:-band*10-9.99,yMax:-band*10}
      for (const item of terrain.nearby(area)) {
        if (item.mineral === undefined) continue
        counts[band]++
        if (item.mineral === 0) stones[band]++
      }
    }
  }
  assert.ok(stones[0] > stones[1] && stones[1] > stones[2] && stones[2] > 0)
  assert.equal(stones[3], 0)
  counts[11] *= 5 // Only two diggable metres in the last band.
  for (let band=1; band<counts.length; band++) {
    const ratio = counts[band] / counts[band-1]
    assert.ok(Math.abs(ratio - 0.7) < 0.08, 'band ' + band + ': ' + ratio)
  }
})
