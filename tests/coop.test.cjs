const assert = require('node:assert/strict')
const test = require('node:test')
const { once } = require('node:events')
const { WebSocket } = require('ws')
const { createCoopServer } = require('../coop-server.cjs')
const { mkdtemp, writeFile, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')

function connect(url, origin) {
  const socket = new WebSocket(url, {origin})
  const inbox = []
  socket.on('message', raw => inbox.push(JSON.parse(raw)))
  const open = new Promise((resolve, reject) => {
    socket.once('open', resolve)
    socket.once('error', reject)
  })
  async function next(type) {
    for (let index = 0; index < 70; index++) {
      const match = inbox.findIndex(message => message.type === type)
      if (match >= 0) return inbox.splice(match, 1)[0]
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    assert.fail('Missing WebSocket message ' + type)
  }
  return {socket, open, next, send: message => socket.send(JSON.stringify(message))}
}

test('WebSocket rooms push excavation and presence, keep balances personal, and resume with the same token', async () => {
  const pagesOrigin = 'https://owner.github.io'
  const server = createCoopServer({allowedOrigins:[pagesOrigin]})
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = 'http://127.0.0.1:' + server.address().port
  const url = base.replace('http:', 'ws:') + '/ws'
  const clients = []
  const open = async origin => {
    const client = connect(url, origin)
    clients.push(client)
    await client.open
    return client
  }
  try {
    await assert.rejects(open('https://unrelated.example'), /403/)
    assert.equal((await fetch(base+'/.coop-state.json')).status,404)
    const one = await open(pagesOrigin)
    one.send({type:'create'})
    const {id} = await one.next('created')
    one.send({type:'join',room:id,nickname:'  Шахтёр  '})
    const first = await one.next('joined')
    assert.equal(first.player.name,'Шахтёр')
    assert.ok(first.snapshot.dayElapsedMs >= 0 && first.snapshot.dayElapsedMs < 1000)
    const two = await open(base)
    two.send({type:'join',room:id,nickname:'Шахтёр',resumeClock:false})
    const second = await two.next('joined')
    assert.ok(second.snapshot.dayElapsedMs >= first.snapshot.dayElapsedMs)
    assert.notEqual(first.player.id,second.player.id)
    assert.equal(second.player.name,'Шахтёр (2)')
    assert.ok(second.snapshot.players.some(player => player.name === 'Шахтёр'))

    const pose = { x: 0.5, y: 0.14, z: 2, yaw: 0, pitch: -0.7, fuel: 0 }
    one.send({type:'pose',pose})
    let roster = await two.next('players')
    if (!roster.players.some(player => player.z === 2)) roster = await two.next('players')
    assert.equal(roster.players.find(player=>player.id===first.player.id).z,2)
    const aimAt = distance => ({...pose,pitch:-Math.asin((pose.y+1.54)/distance)})
    one.send({type:'action',id:9,action:{type:'dig',pose:aimAt(3.22)}})
    const distant = await one.next('result')
    assert.equal(distant.result.status,'empty')
    assert.equal(distant.player.charge,48)
    one.send({type:'action',id:10,action:{type:'dig',pose:aimAt(3.21)}})
    const dug = await one.next('result')
    assert.equal(dug.id,10)
    assert.equal(dug.result.status,'dug')
    assert.equal(dug.player.charge,47)
    assert.equal(dug.player.digCount,1)
    assert.equal(dug.player.mineralsMined,dug.result.picked.length)
    const synced = await two.next('change')
    assert.equal(synced.change.revision,1)
    assert.ok(synced.change.cut.radius>0)
    two.send({type:'ping',id:8})
    assert.equal((await two.next('pong')).id,8)
    two.socket.close()
    const reconnected = await open(pagesOrigin)
    reconnected.send({type:'join',room:id,token:second.token,nickname:'Геолог',resumeClock:true})
    const restored = await reconnected.next('joined')
    assert.ok(restored.snapshot.dayElapsedMs >= second.snapshot.dayElapsedMs)
    assert.equal(restored.player.id,second.player.id)
    assert.equal(restored.player.name,'Геолог')
    assert.equal(restored.player.charge,48)
    assert.deepEqual(restored.snapshot.cuts,[synced.change.cut])
    await Promise.all([one,reconnected].map(({socket}) => {
      const closed = once(socket,'close')
      socket.close()
      return closed
    }))
    const resumedAlone = await open(pagesOrigin)
    resumedAlone.send({type:'join',room:id,token:first.token,resumeClock:true})
    const sameDay = await resumedAlone.next('joined')
    assert.ok(sameDay.snapshot.dayElapsedMs >= restored.snapshot.dayElapsedMs)
    const closed = once(resumedAlone.socket,'close')
    resumedAlone.socket.close()
    await closed

    const newSession = await open(pagesOrigin)
    newSession.send({type:'join',room:id,token:first.token,resumeClock:false})
    const newMorning = await newSession.next('joined')
    assert.ok(newMorning.snapshot.dayElapsedMs < sameDay.snapshot.dayElapsedMs)
    assert.equal(newMorning.player.id,first.player.id)
    assert.deepEqual(newMorning.snapshot.cuts,[synced.change.cut])

  } finally {
    for (const client of clients) client.socket.terminate()
    await new Promise(resolve => server.close(resolve))
  }
})

test('silent clients disappear from the roster and can resume again with their token', async () => {
  const server = createCoopServer({idleMs:220})
  const clients = []
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  const origin = 'http://127.0.0.1:'+server.address().port
  const open = async () => {
    const client = connect(origin.replace('http:','ws:')+'/ws',origin)
    clients.push(client)
    await client.open
    return client
  }
  let pulse
  try {
    const one = await open()
    one.send({type:'create'})
    const {id} = await one.next('created')
    one.send({type:'join',room:id})
    const first = await one.next('joined')
    pulse = setInterval(() => one.send({type:'ping',id:1}),40)
    const two = await open()
    two.send({type:'join',room:id})
    const second = await two.next('joined')
    assert.ok(second.snapshot.players.some(player => player.id === first.player.id))
    await new Promise(resolve => two.socket.once('close',resolve))
    let remaining
    do { remaining = (await one.next('players')).players } while (remaining.some(player => player.id === second.player.id))
    assert.deepEqual(remaining.map(player => player.id),[first.player.id])
    const reconnected = await open()
    reconnected.send({type:'join',room:id,token:second.token})
    assert.equal((await reconnected.next('joined')).player.id,second.player.id)
  } finally {
    clearInterval(pulse)
    for (const client of clients) client.socket.terminate()
    await server.shutdown()
  }
})

test('reconnection replays buffered strikes in order and never charges twice', async () => {
  const server = createCoopServer()
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  const origin = 'http://127.0.0.1:'+server.address().port
  const url = origin.replace('http:','ws:')+'/ws'
  const first = connect(url,origin)
  let resumed
  try {
    await first.open
    first.send({type:'create'})
    const {id} = await first.next('created')
    first.send({type:'join',room:id})
    const {token} = await first.next('joined')
    first.socket.terminate()
    resumed = connect(url,origin)
    await resumed.open
    resumed.send({type:'join',room:id,token})
    await resumed.next('joined')
    const position = {x:.5,y:.14,z:2,yaw:0,pitch:-1}
    const firstDig = {type:'dig',digId:'a'.repeat(32),age:1100,pose:position}
    const secondDig = {type:'dig',digId:'b'.repeat(32),age:100,pose:{...position,x:1.75}}
    resumed.send({type:'syncDigs',actions:[secondDig,firstDig]})
    const replay = await resumed.next('synced')
    assert.equal(replay.rejected,0)
    assert.equal(replay.player.charge,46)
    assert.equal(replay.snapshot.cuts.length,2)
    assert.ok(replay.snapshot.cuts[0].x < replay.snapshot.cuts[1].x)
    resumed.send({type:'syncDigs',actions:[firstDig,secondDig]})
    const repeated = await resumed.next('synced')
    assert.equal(repeated.player.charge,46)
    assert.equal(repeated.snapshot.cuts.length,2)
  } finally {
    first.socket.terminate()
    resumed?.socket.terminate()
    await server.shutdown()
  }
})

test('SQLite imports older rooms and keeps excavation and private history after a restart', async () => {
  const directory = await mkdtemp(join(tmpdir(),'depth-history-'))
  const dataFile = join(directory,'rooms.json')
  const id = 'a'.repeat(20)
  await writeFile(dataFile,JSON.stringify([[id,{shared:{version:7,seed:42}}]]))
  const savedDig = {type:'dig',digId:'c'.repeat(32),pose:{x:0.5,y:0.14,z:2,yaw:0,pitch:-1.02}}
  let server, client, token, playerId
  const start = async () => {
    server = createCoopServer({dataFile})
    await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
    const origin = 'http://127.0.0.1:'+server.address().port
    client = connect(origin.replace('http:','ws:')+'/ws',origin)
    await client.open
  }
  try {
    await start()
    client.send({type:'join',room:id,nickname:'а'.repeat(25)})
    assert.match((await client.next('error')).error,/24/)
    client.send({type:'join',room:id,nickname:'Крот'})
    const joined = await client.next('joined')
    token = joined.token
    playerId = joined.player.id
    assert.deepEqual(joined.snapshot.chat,[])
    client.send({type:'chat',text:'Копаем вместе'})
    const chat = await client.next('chat')
    client.send({type:'action',id:1,action:savedDig})
    assert.equal((await client.next('result')).result.status,'dug')
    await server.shutdown()
    server = undefined
    await start()
    client.send({type:'history',sessions:[{id,token:'incorrect'}]})
    assert.deepEqual((await client.next('history')).rooms,[])
    client.send({type:'history',sessions:[{id,token}]})
    assert.deepEqual((await client.next('history')).rooms.map(room => [room.id,room.cuts]),[[id,1]])
    client.send({type:'join',room:id,token})
    const restored = await client.next('joined')
    assert.equal(restored.player.id,playerId)
    assert.equal(restored.player.name,'Крот')
    assert.deepEqual(restored.snapshot.chat,[chat])
    assert.equal(restored.player.charge,47)
    assert.equal(restored.snapshot.cuts.length,1)
    client.send({type:'syncDigs',actions:[{...savedDig,age:0}]})
    const retried = await client.next('synced')
    assert.equal(retried.rejected,0)
    assert.equal(retried.player.charge,47)
    assert.equal(retried.player.digCount,1)
    assert.equal(retried.player.partialStats,false)
    assert.equal(retried.snapshot.cuts.length,1)
    client.send({type:'action',id:2,action:{type:'rescue',pose:{...savedDig.pose,y:-8}}})
    const rescued = await client.next('result')
    assert.equal(rescued.result.status,'ok')
    assert.equal(rescued.player.charge,0)
    assert.equal(rescued.player.position.y,0.14)
    await server.shutdown()
    server = undefined
    await start()
    client.send({type:'join',room:id,token})
    const surface = await client.next('joined')
    assert.equal(surface.player.charge,0)
    assert.equal(surface.player.position.y,0.14)
    assert.equal(surface.snapshot.players[0].y,0.14)
    assert.equal(surface.snapshot.cuts.length,1)
  } finally {
    if (server) await server.shutdown()
    await rm(directory,{recursive:true,force:true})
  }
})

test('legacy landing messages cannot cause damage or teleport a player', async () => {
  const server = createCoopServer()
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  const base = 'http://127.0.0.1:' + server.address().port
  const clients = [1,2].map(() => connect(base.replace('http:', 'ws:') + '/ws',base))
  try {
    await Promise.all(clients.map(c => c.open))
    const [one,two] = clients
    one.send({type:'create'})
    const {id} = await one.next('created')
    for (const c of clients) {
      c.send({type:'join',room:id})
      assert.equal((await c.next('joined')).player.health,undefined)
    }
    const action = {type:'land',height:14,digId:'1'.repeat(32),pose:{...require('../logic.js').spawn,y:-14}}
    one.send({type:'action',id:1,action})
    const {player} = await one.next('result')
    assert.equal(player.health,undefined)
    one.send({type:'syncDigs',actions:[{...action,age:10}]})
    assert.equal((await one.next('synced')).player.health,undefined)
    two.send({type:'syncDigs',actions:[]})
    assert.equal((await two.next('synced')).snapshot.players.find(p=>p.id===player.id).y,-14)
  } finally {
    clients.forEach(c => c.socket.terminate())
    await server.shutdown()
  }
})

test('a direct ore strike syncs its soil cut and awards only the miner, once', async () => {
  const server = createCoopServer()
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  const base = 'http://127.0.0.1:' + server.address().port
  const clients = [1,2].map(() => connect(base.replace('http:', 'ws:') + '/ws',base))
  try {
    await Promise.all(clients.map(c => c.open))
    const [miner,peer] = clients
    miner.send({type:'create'})
    const {id} = await miner.next('created')
    for (const c of clients) c.send({type:'join',room:id})
    const {snapshot} = await miner.next('joined')
    await peer.next('joined')
    const game = require('../logic.js')
    const terrain = game.createGame(snapshot.seed).terrain
    const ore = terrain.depositAt(0,0,0)
    const pose = {x:ore.x,y:0,z:ore.z,yaw:0,pitch:-1.569}
    const actions = [
      {type:'dig',digId:'a'.repeat(32),age:1100,pose},
      {type:'dig',digId:'b'.repeat(32),age:100,pose,depositId:ore.id},
    ]
    miner.send({type:'syncDigs',actions})
    const result = await miner.next('synced')
    assert.equal(result.rejected,0)
    assert.equal(result.player.charge,46)
    assert.equal(result.player.cargo[ore.mineral],1)
    for (let i=0;i<2;i++) {
      const {change} = await peer.next('change')
      terrain.cut(change.cut)
      if (i===1) assert.equal(change.collected,ore.id)
    }
    assert.ok(terrain.density(ore.x,ore.y,ore.z)<0)
    assert.ok(terrain.collected.has(ore.id))
    peer.send({type:'syncDigs',actions:[]})
    const observer = (await peer.next('synced')).player
    assert.equal(game.cargoCount(observer),0)
    assert.equal(observer.digCount,0)
    assert.equal(observer.mineralsMined,0)
    miner.send({type:'syncDigs',actions})
    const replay = await miner.next('synced')
    assert.equal(replay.snapshot.cuts.length,2)
    assert.deepEqual(replay.player.cargo,result.player.cargo)
    assert.equal(replay.player.digCount,2)
    assert.equal(replay.player.mineralsMined,game.cargoCount(result.player))
  } finally {
    clients.forEach(c => c.socket.terminate())
    await server.shutdown()
  }
})

test('chat messages use the joined nickname and stay inside their room', async () => {
  const server = createCoopServer()
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  const origin = 'http://127.0.0.1:'+server.address().port
  const clients = [1,2,3].map(() => connect(origin.replace('http:','ws:')+'/ws',origin))
  try {
    await Promise.all(clients.map(c => c.open))
    const [one,two,other] = clients
    for (const c of [one,other]) c.send({type:'create'})
    const {id} = await one.next('created')
    const separate = (await other.next('created')).id
    for (const c of clients) c.send({type:'join',room:c===other ? separate : id,nickname:c===one ? 'Лена' : 'Игорь'})
    const [author] = await Promise.all(clients.map(c => c.next('joined')))
    for (const text of ['   ','a'.repeat(241),42]) {
      one.send({type:'chat',text})
      await one.next('chatError')
    }
    one.send({type:'chat',room:separate,name:'Игорь',text:'  Нашла\nзолото!  '})
    const sent = await one.next('chat')
    assert.equal(sent.name,'Лена')
    assert.equal(sent.from,author.player.id)
    assert.equal(sent.text,'Нашла золото!')
    assert.deepEqual(await two.next('chat'),sent)
    other.send({type:'chat',text:'Другая шахта'})
    assert.equal((await other.next('chat')).text,'Другая шахта')
    two.send({type:'chat',text:'<b>Иду!</b>'})
    assert.equal((await one.next('chat')).text,'<b>Иду!</b>')
    for (let i=0;i<5;i++) one.send({type:'chat',text:'спам'})
    assert.ok((await one.next('chatError')).error)
    for (const c of [one,other]) c.send({type:'syncDigs',actions:[]})
    const history = (await one.next('synced')).snapshot.chat
    assert.deepEqual(history.slice(0,2).map(m => m.text),['Нашла золото!','<b>Иду!</b>'])
    assert.deepEqual((await other.next('synced')).snapshot.chat.map(m => m.text),['Другая шахта'])
  } finally {
    clients.forEach(c => c.socket.terminate())
    await server.shutdown()
  }
})

test('a shared hazard disappears for both players and replay bills the digger only once', async () => {
  const game = require('../logic.js')
  const shared = game.createGame(42)
  const item = shared.terrain.hazards[0]
  shared.terrain.cut({x:item.x,y:item.y+.48,z:item.z,radius:.4})
  const directory = await mkdtemp(join(tmpdir(),'depth-hazard-'))
  const dataFile = join(directory,'rooms.json')
  const id = 'a'.repeat(20)
  await writeFile(dataFile,JSON.stringify([[id,{shared:game.serialize(shared)}]]))
  const server = createCoopServer({dataFile})
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  const base = 'http://127.0.0.1:' + server.address().port
  const clients = [1,2].map(() => connect(base.replace('http:', 'ws:') + '/ws',base))
  try {
    await Promise.all(clients.map(c => c.open))
    for (const c of clients) {
      c.send({type:'join',room:id,hazards:true})
      await c.next('joined')
    }
    const [miner,peer] = clients
    const pose = {x:item.x,y:item.y+.48-1.54,z:item.z,yaw:0,pitch:-1.569}
    const action = {type:'dig',digId:'d'.repeat(32),age:100,pose,depositId:item.id}
    miner.send({type:'action',id:1,action})
    const first = await miner.next('result')
    assert.equal(first.result.status,'blast')
    assert.ok(first.result.bill>=50 && first.result.bill<=200)
    assert.equal(first.player.debt,first.result.bill)
    assert.equal((await peer.next('change')).change.collected,item.id)
    miner.send({type:'pose',pose})
    miner.send({type:'syncDigs',actions:[action]})
    const replay = await miner.next('synced')
    assert.equal(replay.player.debt,first.result.bill)
    assert.deepEqual(replay.player.position,game.spawn)
    assert.equal(replay.player.blast.hazardId,item.id)
    miner.send({type:'pose',pose:{...game.spawn,blastAck:item.id}})
    miner.send({type:'syncDigs',actions:[]})
    assert.equal((await miner.next('synced')).player.blast,undefined)
    peer.send({type:'syncDigs',actions:[]})
    const other = await peer.next('synced')
    assert.equal(other.player.debt,0)
    assert.ok(other.snapshot.collected.includes(item.id))
  } finally {
    clients.forEach(c => c.socket.terminate())
    await server.shutdown()
    await rm(directory,{recursive:true,force:true})
  }
})

test('two miners share one timed throw and a reconnect sees the same crater', async () => {
  const game = require('../logic.js')
  const directory = await mkdtemp(join(tmpdir(),'depth-throw-'))
  const dataFile = join(directory,'rooms.json')
  const id = 'a'.repeat(20), token = 'b'.repeat(40)
  const pose = {...game.spawn,x:3,z:2.1,y:0}
  const state = {...game.serialize(game.createGame(5)),credits:100,position:pose}
  const members = [[token,{id:'miner',name:'Miner',pose,state}]]
  await writeFile(dataFile,JSON.stringify([[id,{shared:{version:7,seed:5},members}]]))
  const server = createCoopServer({dataFile})
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  const base = 'http://127.0.0.1:' + server.address().port
  const clients = [1,2].map(() => connect(base.replace('http:', 'ws:') + '/ws',base))
  try {
    await Promise.all(clients.map(c => c.open))
    const [miner,peer] = clients
    miner.send({type:'join',room:id,token})
    peer.send({type:'join',room:id})
    await miner.next('joined')
    await peer.next('joined')
    miner.send({type:'action',id:1,action:{type:'buy-dynamite',pose}})
    const purchase = await miner.next('result')
    assert.equal(purchase.player.credits,50)
    assert.equal(purchase.player.dynamite,1)
    miner.send({type:'action',id:2,action:{type:'throw',pose:game.spawn}})
    assert.equal((await miner.next('result')).player.dynamite,0)
    const {flight} = (await peer.next('change')).change
    assert.ok(flight.id)
    miner.send({type:'action',id:3,action:{type:'throw',pose:game.spawn}})
    assert.equal((await miner.next('result')).result.status,'unavailable')
    peer.send({type:'syncDigs',actions:[]})
    const before = (await peer.next('synced')).snapshot
    assert.equal(before.flights[0].id,flight.id)
    assert.equal(before.cuts.length,0)
    await new Promise(resolve=>setTimeout(resolve,2850))
    const {change} = await peer.next('change')
    assert.equal(change.explosion.id,flight.id)
    assert.equal(change.cut.radius,1.5)
    assert.equal(change.cut.blast,true)
    peer.send({type:'syncDigs',actions:[]})
    const after = (await peer.next('synced')).snapshot
    assert.equal(after.flights.length,0)
    assert.deepEqual(after.cuts,[change.cut])
  } finally {
    clients.forEach(c => c.socket.terminate())
    await server.shutdown()
    await rm(directory,{recursive:true,force:true})
  }
})

test('private SQLite edits update the live player once, survive restart and never expose sessions', async () => {
  const {DatabaseSync} = require('node:sqlite')
  const directory = await mkdtemp(join(tmpdir(),'depth-edit-'))
  const dataFile = join(directory,'rooms.sqlite')
  let server, db, origin
  const clients = []
  async function start() {
    server = createCoopServer({dataFile})
    await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
    origin = 'http://127.0.0.1:' + server.address().port
    const client = connect(origin.replace('http:', 'ws:') + '/ws',origin)
    clients.push(client)
    await client.open
    return client
  }
  try {
    const miner = await start()
    miner.send({type:'create'})
    const {id} = await miner.next('created')
    miner.send({type:'join',room:id})
    const {player,token} = await miner.next('joined')
    const peer = connect(origin.replace('http:', 'ws:') + '/ws',origin)
    clients.push(peer)
    await peer.open
    peer.send({type:'join',room:id})
    const other = await peer.next('joined')
    db = new DatabaseSync(dataFile)
    const enqueue = db.prepare('INSERT INTO state_edits(room,player,operation,field,amount) VALUES(?,?,?,?,?)')
    const read = db.prepare('SELECT * FROM player_state WHERE room=? AND player=?')
    enqueue.run(id,player.id,'add','credits',10000)
    const live = await miner.next('account')
    assert.equal(live.player.credits,10000)
    assert.equal(read.get(id,player.id).credits,10000)
    assert.equal(read.get(id,other.player.id).credits,0)
    assert.equal(JSON.stringify(read.all(id,player.id)).includes(token),false)
    assert.equal((await fetch(origin+'/state-admin.cjs')).status,404)
    miner.send({type:'action',id:10,action:{type:'add',field:'credits',amount:500}})
    assert.equal((await miner.next('result')).player.credits,10000)
    enqueue.run(id,player.id,'set','health',101)
    enqueue.run(id,player.id,'set','__proto__',1)
    enqueue.run(id,player.id,'add','credits',-50)
    assert.equal((await miner.next('account')).player.credits,9950)
    assert.deepEqual(db.prepare('SELECT status FROM state_edits ORDER BY id').all().map(row=>row.status),
      ['applied','rejected','rejected','applied'])
    miner.socket.terminate()
    peer.socket.terminate()
    await server.shutdown()
    server = null
    const again = await start()
    again.send({type:'join',room:id,token})
    assert.equal((await again.next('joined')).player.credits,9950)
    assert.equal(db.prepare('SELECT count(*) AS n FROM state_edits').get().n,4)
    enqueue.run(id,other.player.id,'set','levels.bag',1)
    enqueue.run(id,other.player.id,'add','cargo.0',12)
    enqueue.run(id,other.player.id,'set','levels.bag',0)
    enqueue.run(id,player.id,'set','credits',81)
    assert.equal((await again.next('account')).player.credits,81)
    assert.equal(db.prepare('SELECT status FROM state_edits WHERE id=7').get().status,'rejected')
    const offline = read.get(id,other.player.id)
    assert.equal(JSON.parse(offline.levels).bag,1)
    assert.equal(JSON.parse(offline.cargo)[0],12)
  } finally {
    clients.forEach(c=>c.socket.terminate())
    db?.close()
    await server?.shutdown()
    await rm(directory,{recursive:true,force:true})
  }
})

test('admin CLI wakes the server even when the fallback poll is delayed', async () => {
  const directory = await mkdtemp(join(tmpdir(),'edit-'))
  const dataFile = join(directory,'rooms.sqlite')
  const server = createCoopServer({dataFile,editPollMs:60000})
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const host = '127.0.0.1:'+server.address().port
  const client = connect('ws://'+host+'/ws','http://'+host)
  try {
    await client.open
    client.send({type:'create'})
    const {id} = await client.next('created')
    client.send({type:'join',room:id})
    const {player} = await client.next('joined')
    const run = require('node:util').promisify(require('node:child_process').execFile)
    const {stdout} = await run(process.execPath,[require.resolve('../state-admin.cjs'),'add',id,player.id,'credits','42'],
      {env:{...process.env,COOP_DATA_FILE:dataFile},timeout:3000})
    assert.equal(JSON.parse(stdout).new_value,42)
    assert.equal((await client.next('account')).player.credits,42)
  } finally {
    client.socket.terminate()
    await server.shutdown()
    await rm(directory,{recursive:true,force:true})
  }
})

test('the server rejects skipped upgrades and saves sequential purchases at zero depth', async () => {
  const rules = require('../logic.js')
  const directory = await mkdtemp(join(tmpdir(),'shop-'))
  const dataFile = join(directory,'rooms.json')
  const id = 'a'.repeat(20), token = 'b'.repeat(40)
  const pose = {...rules.spawn,x:3,z:2.1}
  const account = rules.createGame(5)
  const costs = rules.upgrades.speed.costs
  const price = costs.slice(0,3).reduce((a,b)=>a+b,0)
  account.credits = price
  const members = [[token,{id:'miner',name:'Miner',pose,state:rules.serialize(account)}]]
  await writeFile(dataFile,JSON.stringify([[id,{shared:{version:7,seed:5},members}]]))
  let server, client
  async function start() {
    server = createCoopServer({dataFile})
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
    const host = '127.0.0.1:'+server.address().port
    client = connect('ws://'+host+'/ws','http://'+host)
    await client.open
    client.send({type:'join',room:id,token})
    return (await client.next('joined')).player
  }
  try {
    assert.equal((await start()).record,0)
    for (const [index,targetLevel] of [3,1,2,3].entries()) {
      client.send({type:'action',id:index+1,action:{type:'buy',item:'speed',targetLevel,pose,price:1}})
      const {player} = await client.next('result')
      assert.equal(player.levels.speed,index)
      assert.equal(player.credits,price-costs.slice(0,index).reduce((a,b)=>a+b,0))
    }
    await server.shutdown()
    const saved = await start()
    assert.equal(saved.levels.speed,3)
    assert.equal(saved.credits,0)
  } finally {
    client?.socket.terminate()
    await server?.shutdown()
    await rm(directory,{recursive:true,force:true})
  }
})

test('night command advances just the selected room through a normal night', async () => {
  const directory = await mkdtemp(join(tmpdir(),'clock-'))
  const dataFile = join(directory,'rooms.sqlite')
  const server = createCoopServer({dataFile})
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const host = '127.0.0.1:'+server.address().port
  const clients = []
  async function enter(room,token) {
    const c = connect('ws://'+host+'/ws','http://'+host)
    clients.push(c)
    await c.open
    if (!room) {
      c.send({type:'create'})
      room = (await c.next('created')).id
    }
    c.send({type:'join',room,token,resumeClock:false})
    return {room,c,...await c.next('joined')}
  }
  try {
    const a=await enter(), b=await enter()
    const run = require('node:util').promisify(require('node:child_process').execFile)
    await run(process.execPath,[require.resolve('../state-admin.cjs'),'night',a.room],
      {env:{...process.env,COOP_DATA_FILE:dataFile},timeout:3000})
    const after=await enter(a.room,a.token)
    const sky=require('../daylight.js').atElapsed(after.snapshot.dayElapsedMs)
    assert.equal(sky.minuteOfDay,21*60)
    assert.ok(sky.moon>0)
    assert.equal(after.player.id,a.player.id)
    b.c.send({type:'syncDigs',actions:[]})
    assert.ok((await b.c.next('synced')).snapshot.dayElapsedMs<5000)
  } finally {
    clients.forEach(c=>c.socket.terminate())
    await server.shutdown()
    await rm(directory,{recursive:true,force:true})
  }
})

test('large rooms negotiate compression and stay connected during the initial roster push', async () => {
  const directory=await mkdtemp(join(tmpdir(),'large-room-'))
  const dataFile=join(directory,'rooms.json'), room='a'.repeat(20)
  const shared={version:7,seed:5,cuts:[{x:0,y:-4,z:0,radius:.4,shovel:true,legacyPadding:"x".repeat(540000)}],
    collected:[],placedLamps:[]}
  await writeFile(dataFile,JSON.stringify([[room,{shared}]]))
  const server=createCoopServer({dataFile})
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const base='http://127.0.0.1:'+server.address().port
  const client=connect(base.replace('http:', 'ws:')+'/ws',base)
  try {
    await client.open
    assert.match(client.socket.extensions,/permessage-deflate/)
    client.send({type:'join',room})
    const {snapshot}=await client.next('joined')
    assert.ok(JSON.stringify(snapshot).length>512*1024)
    await client.next('players')
    client.send({type:'ping',id:1})
    assert.equal((await client.next('pong')).id,1)
  } finally {
    client.socket.terminate()
    await server.shutdown()
    await rm(directory,{force:true,recursive:true})
  }
})

test('a purchased chisel chips an early lava pool for both miners and respects its cooldown', async () => {
  const game = require('../logic.js')
  const directory = await mkdtemp(join(tmpdir(),'depth-chisel-'))
  const dataFile = join(directory,'rooms.json')
  const id = 'c'.repeat(20), token = 'd'.repeat(40)
  const shared = game.createGame(4), t = shared.terrain, p = t.lava.channels[0][24]
  t.cut({...p,radius:1.35})
  t.excavate({...p,radius:.65,blast:true})
  const [flow] = t.lava.active.values()
  t.coolLava(flow.started+10000)
  const pose = {...game.spawn,x:3.75,y:0,z:2.1}
  const state = {...game.serialize(game.createGame(4)),credits:180,charge:0,position:pose}
  const members = [[token,{id:'miner',name:'Miner',pose,state}]]
  await writeFile(dataFile,JSON.stringify([[id,{shared:game.serialize(shared),members}]]))
  const server = createCoopServer({dataFile})
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const base='http://127.0.0.1:'+server.address().port
  const clients=[1,2].map(()=>connect(base.replace('http:','ws:')+'/ws',base))
  try {
    await Promise.all(clients.map(c=>c.open))
    const [miner,peer]=clients
    miner.send({type:'join',room:id,token})
    peer.send({type:'join',room:id})
    await miner.next('joined')
    await peer.next('joined')
    miner.send({type:'action',id:1,action:{type:'buy-chisel',pose}})
    const purchase=await miner.next('result')
    assert.equal(purchase.player.chisel,true)
    assert.equal(purchase.player.credits,0)
    const cell=flow.cells[0]
    const strike={type:'dig',pose:{x:cell.x,y:cell.y+1-1.54,z:cell.z,yaw:0,pitch:-1.569}}
    miner.send({type:'action',id:2,action:strike})
    const response=await miner.next('result')
    assert.equal(response.result.status,'dug')
    assert.equal(response.player.charge,0)
    assert.equal(response.player.digCount,1)
    const {change}=await peer.next('change')
    assert.equal(change.cut.chisel,true)
    assert.equal(change.cut.radius,.17)
    miner.send({type:'action',id:3,action:strike})
    assert.equal((await miner.next('result')).result.status,'waiting')
  } finally {
    clients.forEach(c=>c.socket.terminate())
    await server.shutdown()
    await rm(directory,{recursive:true,force:true})
  }
})

test('the last capsule wins for both players immediately and survives a rejoin', async () => {
  const game = require('../logic.js')
  const directory = await mkdtemp(join(tmpdir(),'depth-victory-'))
  const dataFile = join(directory,'rooms.json'), room = 'e'.repeat(20)
  const shared = game.createGame(123), t = shared.terrain
  for (const {x,depth,z} of game.capsules.slice(0,2)) t.collect(t.idAt(x,depth,z))
  const {x,depth,z} = game.capsules.at(-1)
  const last = t.depositAt(x,depth,z)
  t.cut({x:last.x,y:last.y+.48,z:last.z,radius:.76})
  await writeFile(dataFile,JSON.stringify([[room,{shared:game.serialize(shared)}]]))
  const server = createCoopServer({dataFile})
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const base = 'http://127.0.0.1:'+server.address().port
  const clients = [1,2,3].map(()=>connect(base.replace('http:','ws:')+'/ws',base))
  try {
    await Promise.all(clients.map(c=>c.open))
    const [miner,peer,rejoin] = clients
    for (const c of [miner,peer]) {
      c.send({type:'join',room})
      assert.equal((await c.next('joined')).snapshot.won,false)
    }
    const pose = {x:last.x,y:last.y+1-1.54,z:last.z,yaw:0,pitch:-1.569}
    miner.send({type:'action',id:1,action:{type:'dig',pose,depositId:last.id}})
    assert.equal((await miner.next('result')).result.status,'capsule')
    for (const c of [miner,peer]) {
      const {change} = await c.next('change')
      assert.deepEqual(change.found,[true,true,true])
      assert.equal(change.won,true)
    }
    rejoin.send({type:'join',room})
    const {snapshot,player} = await rejoin.next('joined')
    assert.equal(snapshot.won,true)
    assert.equal(player.partialStats,false)
    assert.equal(player.digCount,0)
  } finally {
    clients.forEach(c=>c.socket.terminate())
    await server.shutdown()
    await rm(directory,{recursive:true,force:true})
  }
})
