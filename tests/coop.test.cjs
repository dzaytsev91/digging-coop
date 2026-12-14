const assert = require('node:assert/strict')
const test = require('node:test')
const { WebSocket } = require('ws')
const { createCoopServer } = require('../coop-server.cjs')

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
    one.send({type:'join',room:id})
    const first = await one.next('joined')
    const two = await open(base)
    two.send({type:'join',room:id})
    const second = await two.next('joined')
    assert.notEqual(first.player.id,second.player.id)

    const pose = { x: 0.5, y: 0.14, z: 2, yaw: 0, pitch: -0.8, fuel: 0 }
    one.send({type:'pose',pose})
    let roster = await two.next('players')
    if (!roster.players.some(player => player.z === 2)) roster = await two.next('players')
    assert.equal(roster.players.find(player=>player.id===first.player.id).z,2)
    one.send({type:'action',id:10,action:{type:'dig',pose}})
    const dug = await one.next('result')
    assert.equal(dug.id,10)
    assert.equal(dug.result.status,'dug')
    assert.equal(dug.player.charge,47)
    const synced = await two.next('change')
    assert.equal(synced.change.revision,1)
    assert.ok(synced.change.cut.radius>0)
    two.send({type:'ping',id:8})
    assert.equal((await two.next('pong')).id,8)
    two.socket.close()
    const reconnected = await open(pagesOrigin)
    reconnected.send({type:'join',room:id,token:second.token})
    const restored = await reconnected.next('joined')
    assert.equal(restored.player.id,second.player.id)
    assert.equal(restored.player.charge,48)
    assert.deepEqual(restored.snapshot.cuts,[synced.change.cut])
  } finally {
    for (const client of clients) client.socket.terminate()
    await new Promise(resolve => server.close(resolve))
  }
})
