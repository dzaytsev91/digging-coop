const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

test('a stalled closing socket releases the shop and reconnects without replaying sales', async () => {
  const sockets = [], connections = [], timers = new Map();
  let tick;
  class Socket extends EventTarget {
    static OPEN = 1;
    readyState = 1;
    sent = [];
    constructor() { super(); sockets.push(this); }
    send(data) { this.sent.push(JSON.parse(data).type); }
    close() { this.readyState = 2; } // No close event from the transport.
    join() {
      this.dispatchEvent(new Event('open'));
      this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({type:'joined'})}));
    }
  }
  const client = vm.runInNewContext(fs.readFileSync(require.resolve('../coop.js'),'utf8')+'\nCoop', {
    WebSocket:Socket, URLSearchParams, performance,
    location:{search:'?room='+'a'.repeat(20),protocol:'http:',hostname:'localhost',host:'localhost'},
    document:{querySelector:()=>null},
    setInterval(fn) { tick = fn; }, clearInterval() {},
    setTimeout(fn,ms) { timers.set(fn,ms); return fn; }, clearTimeout(fn) { timers.delete(fn); }
  });
  const noop = () => {};
  client.connect('Miner',noop,noop,noop,online=>connections.push(online),noop);
  sockets[0].join();
  sockets[0].close();
  tick();
  assert.deepEqual(connections,[true,false]);
  await assert.rejects(client.action({type:'sell'}),/Связь/);
  const retry = [...timers.keys()].find(fn=>timers.get(fn)===350);
  retry();
  sockets[1].join();
  assert.deepEqual(connections,[true,false,true]);
  assert.deepEqual(sockets[1].sent,['join','ping']);
});
