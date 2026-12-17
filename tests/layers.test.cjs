const assert = require('node:assert/strict')
const test = require('node:test')
const game = require('../logic.js')

test('sale values preserve relative prices for shared ores and reward late gems', () => {
  const values = Object.fromEntries(game.minerals.map(m=>[m.key,m.value]))
  assert.deepEqual(['stone','coal','iron','copper','silver','gold','platinum','diamond'].map(k=>values[k]),
    [2,2,5,10,20,50,100,250])
  const gems = ['platinum','ruby','opal','amethyst','sapphire','emerald','diamond'].map(k=>values[k])
  assert.ok(gems.every((price,i)=>!i || price>gems[i-1]))
})

test('ordinary ores follow depth bands and deeper soil pays more per volume', () => {
  const depths = [0,3,9,10,20,30,40,50,60,70,80,90,96,104,108]
  const totals = [0,0,0,0]
  for (const depth of depths) {
    const band = game.bandAtDepth(depth)
    assert.equal(band.depth,depth)
    assert.equal(band.weights.length,band.ores.length)
    assert.equal(band.weights.reduce((a,b)=>a+b),100)
  }
  for (let seed=1;seed<=12;seed++) {
    const {terrain} = game.createGame(seed)
    for (const ore of terrain.nearby({xMin:-11,xMax:12,yMin:-111.99,yMax:0,zMin:-11,zMax:12})) {
      if (ore.mineral===undefined) continue
      const d = Math.floor(-ore.y)
      assert.ok(game.bandAtDepth(d).ores.includes(ore.mineral) ||
        depths.some(start=>start>d && game.bandAtDepth(start).ores.includes(ore.mineral)))
      totals[Math.floor(d/28)] += game.minerals[ore.mineral].value
    }
  }
  assert.ok(totals.every((v,i)=>!i || v>totals[i-1]),totals.join(','))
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
  assert.ok(Math.abs(coalLayerCoal/coalLayerTotal-1.6/1.84)<.025)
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

test('base density matches the expedition budget and stone thins out', () => {
  const counts = Array(12).fill(0)
  const stones = Array(12).fill(0)
  for (let seed=1; seed<=20; seed++) {
    const {terrain} = game.createGame(seed)
    for (let band=0; band<12; band++) {
      const area = {xMin:-11,xMax:11,zMin:-11,zMax:11,yMin:-band*10-9.99,yMax:-band*10}
      for (const item of terrain.nearby(area)) {
        if (item.mineral === undefined || item.id >= game.layers * (2*game.edge)**2) continue
        counts[band]++
        if (item.mineral === 0) stones[band]++
      }
    }
  }
  assert.ok(stones[0] > stones[1] && stones[1] > stones[2] && stones[2] > 0)
  assert.equal(stones[3], 0)
  const target = [.6643,.465,.37,.40,.36,.30,.24,.19,.16,.14,.125,.12]
  for (const [band,chance] of target.entries()) {
    const cells = 20 * 529 * (band === 11 ? 2 : 10)
    assert.ok(Math.abs(counts[band]/cells-chance)<.012, 'band '+band)
  }
})

test('each layer doubles only stone and coal, with separately collectible extra deposits', () => {
  const state = game.createGame(5)
  const t = state.terrain
  let extra
  for (let d=0; d<30; d++) {
    const original = game.minerals.map(()=>0)
    for (let z=-11; z<=11; z++) for (let x=-11; x<=11; x++) {
      const ore = t.depositAt(x,d,z)
      if (ore?.mineral !== undefined) original[ore.mineral]++
    }
    const all = t.nearby({xMin:-11,xMax:11.99,zMin:-11,zMax:11.99,yMin:-d-.99,yMax:-d})
    const counts = game.minerals.map(()=>0)
    for (const ore of all) if (ore.mineral !== undefined) counts[ore.mineral]++
    assert.deepEqual(counts,original.map((n,i)=>i<2 ? n*2 : n))
    assert.equal(new Set(all.map(item=>item.id)).size,all.length)
    extra ??= all.find(item=>item.mineral===0 && item.id>=2*game.layers*(2*game.edge)**2)
  }
  t.collect(extra.id)
  assert.ok(game.restore(game.serialize(state)).terrain.collected.has(extra.id))
})

test('old tunnels exclude added exposed ore and retain original hazards', () => {
  const t = game.createGame(5).terrain
  assert.deepEqual(t.hazards.map(o=>o.id),[8593,21416,36751,51829,69430])
  const ore = t.depositAt(-5,100,-2)
  assert.ok(ore)
  const cut = {x:ore.x,y:ore.y+.42,z:ore.z,radius:.4}
  const old = game.restore({version:7,seed:5,cuts:[cut]})
  assert.equal(old.terrain.depositAt(-5,100,-2),undefined)
  t.cut(cut)
  assert.ok(t.isExposed(ore))
  const current = game.restore(game.serialize({...game.createGame(5),terrain:t}))
  assert.equal(current.terrain.depositAt(-5,100,-2).id,ore.id)
})
