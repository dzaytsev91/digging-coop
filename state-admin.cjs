'use strict';

const net = require('node:net');
const nightStart = 405000; // 21:00, 45 seconds into the three-minute night
const fs = require('node:fs');

function socketPath(file) {
  const path = fs.realpathSync(file.replace(/\.json$/,'.sqlite'));
  // Linux abstract sockets disappear even if the container is killed.
  if (process.platform==='linux') return '\0depth-'+require('node:crypto').createHash('sha256').update(path).digest('hex');
  return path+'.sock';
}

// Connecting only wakes the queue. The client always reads the committed result from SQLite.
function wake(file) {
  return new Promise(resolve=>{
    const socket = net.createConnection(socketPath(file));
    socket.setTimeout(500,()=>socket.destroy());
    socket.on('error',()=>socket.destroy());
    socket.on('close',()=>resolve());
  });
}

// These views intentionally omit session keys, private messages and replay receipts.
const schema = `
  CREATE VIEW IF NOT EXISTS room_state AS
    SELECT id AS room, json_extract(snapshot,'$.updatedAt') AS updated_at,
      json_extract(snapshot,'$.revision') AS revision,
      json_array_length(snapshot,'$.members') AS players,
      json_array_length(snapshot,'$.shared.cuts') AS cuts,
      json_extract(snapshot,'$.shared.found') AS capsules,
      json_extract(snapshot,'$.shared.won') AS won
    FROM rooms;
  DROP VIEW IF EXISTS player_state;
  CREATE VIEW player_state AS
    SELECT r.id AS room, m.value ->> '$[1].id' AS player, m.value ->> '$[1].name' AS name,
      m.value ->> '$[1].state.credits' AS credits, m.value ->> '$[1].state.debt' AS debt,
      m.value ->> '$[1].state.charge' AS charge,
      m.value ->> '$[1].state.lamps' AS lamps, m.value ->> '$[1].state.dynamite' AS dynamite,
      m.value ->> '$[1].state.record' AS record, m.value ->> '$[1].state.levels' AS levels,
      m.value ->> '$[1].state.cargo' AS cargo, m.value ->> '$[1].state.treasureCargo' AS treasures,
      m.value ->> '$[1].state.fuel' AS fuel,
      m.value ->> '$[1].pose' AS position
    FROM rooms r, json_each(r.snapshot,'$.members') m;
  CREATE TABLE IF NOT EXISTS state_edits (
    id INTEGER PRIMARY KEY, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    room TEXT NOT NULL, player TEXT NOT NULL, operation TEXT NOT NULL CHECK(operation IN ('add','set')),
    field TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount BETWEEN -9007199254740991 AND 9007199254740991),
    status TEXT NOT NULL DEFAULT 'pending', old_value INTEGER, new_value INTEGER, error TEXT, finished_at TEXT
  ) STRICT;
  CREATE INDEX IF NOT EXISTS pending_edits ON state_edits(id) WHERE status='pending';
`;

function corrected(state, {field,operation,amount}) {
  const rules = require('./logic.js');
  const limits = {credits:1000000, debt:Number.MAX_SAFE_INTEGER,
    charge:rules.capacity(state,'battery'), lamps:125000, dynamite:1000000};
  const next = {...state};
  let target = next, key = field, max;
  if (Object.hasOwn(limits,field)) {
    max = limits[field];
  } else if (field.startsWith('levels.') && Object.hasOwn(rules.upgrades,field.slice(7))) {
    key = field.slice(7);
    max = rules.upgrades[key].costs.length;
    target = next.levels = {...state.levels};
  } else if (/^(cargo|treasureCargo)\.(0|[1-9]\d*)$/.test(field)) {
    const [bag,index] = field.split('.');
    key = Number(index);
    if (key >= state[bag].length) return {error:'Нет такого предмета'};
    target = next[bag] = [...state[bag]];
    max = bag === 'cargo' ? rules.capacity(state,'bag') : state.terrain.treasures.length;
  } else return {error:'Недоступное поле'};
  const before = target[key];
  const after = operation === 'add' ? before+amount : amount;
  const min = 0;
  if (!Number.isSafeInteger(after) || after<min || after>max) return {error:'Допустимо от '+min+' до '+max};
  target[key] = after;
  if (rules.cargoCount(next)>rules.capacity(next,'bag')) return {error:'Недостаточно места в рюкзаке'};
  if (next.charge>rules.capacity(next,'battery')) return {error:'Сначала уменьшите заряд'};
  if (field==='levels.jetpack') next.fuel = rules.jetpackStats(next).seconds;
  return {next,before,after};
}

function watchEdits(db,rooms,saveRoom,push,file,pollMs) {
  db.exec(schema);
  const pending = db.prepare("SELECT * FROM state_edits WHERE status='pending' ORDER BY id LIMIT 1");
  const finish = db.prepare(`UPDATE state_edits SET status=?,old_value=?,new_value=?,error=?,finished_at=CURRENT_TIMESTAMP
    WHERE id=? AND status='pending'`);
  function apply(edit) {
    const room = rooms.get(edit.room);
    if (room && edit.player==='@room' && edit.field==='night' && edit.operation==='set') {
      const now = performance.now();
      const elapsed = room.dayStartedAt === null ? 0 : Math.round(now-room.dayStartedAt);
      if (!finish.run('applied',elapsed,nightStart,null,edit.id).changes) return;
      room.pendingNight = nightStart;
      // Clients take their clock from the join snapshot and automatically resume.
      for (const member of room.players.values()) member.socket?.close(1012,'Room clock updated');
      return;
    }
    const player = room && [...room.players.values()].find(p=>p.id===edit.player);
    const previous = player?.state;
    const {next,before,after,error} = player ? corrected(previous,edit) : {error:'Комната или игрок не найдены'};
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = finish.run(error?'rejected':'applied',before??null,after??null,error??null,edit.id);
      if (!result.changes) {
        db.exec('ROLLBACK');
        return;
      }
      if (next) {
        player.state = next;
        saveRoom(room);
      }
      db.exec('COMMIT');
    } catch (err) {
      if (player) player.state = previous;
      db.exec('ROLLBACK');
      throw err;
    }
    if (next) push(player,edit.field);
  }
  function drain() {
    try {
      for (let i=0;i<8;i++) {
        const edit = pending.get();
        if (!edit) break;
        apply(edit);
      }
    } catch (err) {
      if (err.errcode !== 5) console.error('Could not apply state edit:',err.message);
    }
  }
  const timer = setInterval(drain,pollMs).unref();
  const path = socketPath(file);
  let stopped = false;
  const listener = net.createServer(socket=>{
    socket.on('error',()=>socket.destroy());
    if (!stopped) drain();
    socket.end();
  });
  listener.on('error',err=>console.warn('Admin queue using polling:',err.message));
  listener.listen(path,()=>{
    if (!stopped && process.platform!=='linux') fs.chmodSync(path,0o600);
  }).unref();
  return ()=>{
    stopped = true;
    clearInterval(timer);
    listener.close();
  };
}

async function main([command,room,player,field,value,...rest]) {
  const {DatabaseSync} = require('node:sqlite');
  const file = (process.env.COOP_DATA_FILE || '').replace(/\.json$/,'.sqlite');
  if (!file || !require('node:fs').existsSync(file)) throw Error('Укажите существующую базу в COOP_DATA_FILE');
  if (command==='night' && room && !player) {
    command='set';
    player='@room';
    field='night';
    value=String(nightStart);
  }
  const write = command==='add' || command==='set';
  const db = new DatabaseSync(file,{readOnly:!write});
  try {
    db.exec('PRAGMA busy_timeout=2000');
    if (command==='rooms') return db.prepare('SELECT * FROM room_state ORDER BY updated_at DESC').all();
    if (command==='players' && room) return db.prepare('SELECT * FROM player_state WHERE room=?').all(room);
    if (command==='history' && room) return db.prepare('SELECT * FROM state_edits WHERE room=? ORDER BY id DESC LIMIT 25').all(room);
    if (!write || !room || !player || !field || !/^-?\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || rest.length)
      throw Error('rooms | players ROOM | history ROOM | night ROOM | add|set ROOM PLAYER FIELD NUMBER');
    const {lastInsertRowid:id} = db.prepare('INSERT INTO state_edits(room,player,operation,field,amount) VALUES(?,?,?,?,?)')
      .run(room,player,command,field,Number(value));
    const query = db.prepare('SELECT * FROM state_edits WHERE id=?');
    await wake(file);
    for (let i=0;i<60;i++) {
      if (i) await new Promise(resolve=>setTimeout(resolve,100));
      const row = query.get(id);
      if (row.status==='rejected') throw Error('#'+id+' '+row.error);
      if (row.status==='applied') return row;
    }
    throw Error('Правка #'+id+' в очереди. Проверьте history перед повтором.');
  } finally { db.close(); }
}

if (require.main===module) main(process.argv.slice(2)).then(result=>console.log(JSON.stringify(result,null,2)))
  .catch(err=>{console.error(err.message);process.exitCode=1;});
module.exports = {watchEdits};
