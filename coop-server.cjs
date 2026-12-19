'use strict';

const http = require('node:http');
const {isIP} = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {WebSocketServer, WebSocket} = require('ws');
const {files: assets} = require('./web-assets.cjs');
const rules = require('./logic.js');

const contents = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8' };
const spawn = {...rules.spawn, fuel: 0};
const roomClockIdleMs = 30_000;

function json(response, status, value) {
  response.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Connection':'close'});
  response.end(JSON.stringify(value));
}

function poseOf(value) {
  if (!value || !['x','y','z','yaw','pitch'].every(key => Number.isFinite(value[key]))) return null;
  if (Math.abs(value.x) > 24 || Math.abs(value.z) > 24 || value.y < -114 || value.y > 230 ||
      Math.abs(value.yaw) > 10000 || Math.abs(value.pitch) > 1.57) return null;
  return {x:value.x,y:value.y,z:value.z,yaw:value.yaw,pitch:value.pitch,
    vy:Number.isFinite(value.vy) ? Math.min(13,Math.max(-13,value.vy)) : 0};
}

function aim(terrain, pose, range, depositId) {
  const cp = Math.cos(pose.pitch);
  const direction = {x:-Math.sin(pose.yaw)*cp,y:Math.sin(pose.pitch),z:-Math.cos(pose.yaw)*cp};
  const origin = {x:pose.x,y:pose.y+1.54,z:pose.z};
  function at(distance) {
    return {x:origin.x+direction.x*distance,y:origin.y+direction.y*distance,z:origin.z+direction.z*distance};
  }
  const ground = rules.traceGround(terrain,origin,direction,range);
  if (Number.isInteger(depositId)) {
    const padding = range + 1;
    const deposit = terrain.nearby({xMin:origin.x-padding,xMax:origin.x+padding,yMin:origin.y-padding,yMax:origin.y+padding,
      zMin:origin.z-padding,zMax:origin.z+padding}).find(ore => ore.id === depositId);
    if (!deposit || !terrain.isExposed(deposit)) return null;
    const dx = deposit.x-origin.x, dy = deposit.y-origin.y, dz = deposit.z-origin.z;
    const t = dx*direction.x+dy*direction.y+dz*direction.z;
    const deviationSquared = Math.max(0,dx*dx+dy*dy+dz*dz-t*t);
    const hitRadiusSquared = (deposit.radius*1.28)**2;
    if (t <= 0 || deviationSquared > hitRadiusSquared) return null;
    const contact = Math.max(0,t-Math.sqrt(hitRadiusSquared-deviationSquared));
    if (contact > range || (ground?.lava && contact > ground.distance) || t > (ground?.distance ?? range) + deposit.radius) return null;
    return {deposit,point:at(contact),direction};
  }
  return ground ? {point:ground.point,direction,lava:ground.lava} : null;
}

function countryDatabase(filename) {
  if (!filename) return;
  try {
    const reader = new (require('mmdb-lib').Reader)(fs.readFileSync(filename));
    return ip => reader.get(ip)?.country?.iso_code;
  } catch {
    console.warn('Country database unavailable, using browser languages');
  }
}

function createCoopServer({dataFile, allowedOrigins = [], idleMs = 20_000, editPollMs = 200,
  trustedProxy, countryFor} = {}) {
  const rooms = new Map();
  const chatLimit = 50;
  const dirtyRooms = new Set();
  let saveTimer, database, writeRoom;
  function roomFrom(id, seed, saved = {}) {
    const shared = rules.restore(saved.shared ?? {version:7,seed,charge:48});
    const room = {id,shared, chat:(saved.chat ?? []).slice(-chatLimit), players:new Map(), revision:saved.revision ?? 0,rosterDirty:true,
      updatedAt:saved.updatedAt ?? Date.now(),dayStartedAt:null,emptySince:null};
    for (const [token,entry] of saved.members ?? []) {
      room.players.set(token,{id:entry.id,name:entry.name,state:rules.restore(entry.state,shared.terrain),
        pose:entry.pose,pendingBlast:entry.pendingBlast,lastDig:entry.lastDig ?? 0,digReceipts:new Map(entry.digReceipts ?? [])});
    }
    return room;
  }
  if (dataFile) {
    const { DatabaseSync } = require('node:sqlite');
    const legacy = dataFile.endsWith('.json') ? dataFile : null;
    const databasePath = legacy ? legacy.slice(0,-5)+'.sqlite' : dataFile;
    fs.closeSync(fs.openSync(databasePath,'a',0o600));
    database = new DatabaseSync(databasePath);
    database.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; CREATE TABLE IF NOT EXISTS rooms (id TEXT PRIMARY KEY, snapshot TEXT NOT NULL)');
    writeRoom = database.prepare('INSERT INTO rooms (id,snapshot) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET snapshot=excluded.snapshot');
    let rows = database.prepare('SELECT id,snapshot FROM rooms').all();
    if (!rows.length && legacy && fs.existsSync(legacy)) {
      rows = JSON.parse(fs.readFileSync(legacy,'utf8')).map(([id,saved]) => ({id,snapshot:JSON.stringify(saved)}));
      database.exec('BEGIN');
      try {
        for (const {id,snapshot} of rows) writeRoom.run(id,snapshot);
        database.exec('COMMIT');
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    }
    for (const {id,snapshot} of rows) {
      const saved = JSON.parse(snapshot);
      rooms.set(id,roomFrom(id,saved.shared.seed,saved));
    }
  }
  const playerState = player => {
    const {terrain,placedLamps,found,won,...progress} = player.state;
    return {...progress,id:player.id,name:player.name,blast:player.pendingBlast};
  };

  function saveRoom(room) {
    writeRoom.run(room.id,JSON.stringify({
      shared:rules.serialize(room.shared),chat:room.chat,revision:room.revision,updatedAt:room.updatedAt,
      members:[...room.players].map(([token,player]) => [token, {
        id:player.id,name:player.name,pose:player.pose,state:{version:7,...playerState(player)},
        pendingBlast:player.pendingBlast,lastDig:player.lastDig,digReceipts:[...player.digReceipts],
      }]),
    }));
  }

  const edits = database && require('./state-admin.cjs').watchEdits(database,rooms,saveRoom,(player,field)=>{
    send(player.socket,{type:'account',field,player:playerState(player)});
  },dataFile,editPollMs);

  function flush() {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (!dirtyRooms.size) return;
    database.exec('BEGIN');
    try {
      for (const room of dirtyRooms) {
        saveRoom(room);
      }
      database.exec('COMMIT');
      dirtyRooms.clear();
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
  }

  function persist(room) {
    room.updatedAt = Date.now();
    if (!database) return;
    dirtyRooms.add(room);
    if (!saveTimer) saveTimer = setTimeout(() => {
      try { flush(); } catch (error) {
        console.error('Could not save co-op sessions:',error.message);
        persist(room);
      }
    },750).unref();
  }

  function roster(room) {
    return [...room.players.values()].filter(player => player.socket?.readyState === WebSocket.OPEN)
      .map(player => ({...player.pose,id:player.id,name:player.name,record:player.state.record}));
  }

  function chooseName(room, player, requested) {
    const activeNames = new Set([...room.players.values()]
      .filter(other => other !== player && other.socket?.readyState === WebSocket.OPEN)
      .map(other => other.name.toLowerCase()));
    const base = requested || player?.name || 'Игрок '+(room.players.size+1);
    let name = base;
    for (let suffix = 2; activeNames.has(name.toLowerCase()); suffix++) name = base+' ('+suffix+')';
    return name;
  }

  function send(socket, value) {
    if (socket?.readyState !== WebSocket.OPEN) return;
    // A single snapshot can exceed the normal slow-reader budget while
    // deflating or draining. Keep the same limit for additional traffic.
    if (socket.bufferedAmount > 512 * 1024 + (socket.snapshotBytes ?? 0)) {
      socket.terminate();
      return;
    }
    const data = JSON.stringify(value);
    if (value.type !== 'joined' && value.type !== 'synced') return socket.send(data);
    if (socket.snapshotBytes) return socket.terminate();
    socket.snapshotBytes = Buffer.byteLength(data);
    socket.send(data, () => { socket.snapshotBytes = 0; });
  }

  function broadcast(room, value) {
    for (const player of room.players.values()) send(player.socket,value);
  }

  function snapshot(room) {
    const {shared} = room;
    return { flights:shared.flights, serverNow:Date.now(), chat:room.chat, revision:room.revision, seed:shared.seed, cuts:shared.terrain.cuts,
      collected:[...shared.terrain.collected], lamps:shared.placedLamps, found:shared.found,
      won:shared.won, players:roster(room), dayElapsedMs:performance.now()-room.dayStartedAt };
  }

  function edit(room,change) {
    room.revision++;
    broadcast(room,{type:'change',change:{...change,revision:room.revision}});
    persist(room);
  }

  function updatePose(room, player, bodyValue) {
    const pose = poseOf(bodyValue);
    if (!pose) return false;
    // Do not let a late underground pose undo the respawn while the result is in flight.
    if (player.pendingBlast) {
      if (bodyValue.blastAck !== player.pendingBlast.hazardId) return false;
      player.pendingBlast = undefined;
      persist(room);
    }
    const previous = player.pose;
    const moved = ['x','y','z','yaw','pitch','vy'].some(key => Math.abs(previous[key]-pose[key]) > 0.0001);
    player.pose = pose;
    player.state.position = pose;
    player.state.record = Math.max(player.state.record,-pose.y);
    const tank = rules.jetpackStats(player.state).seconds;
    const fuel = Number.isFinite(bodyValue.fuel) ? Math.max(0,Math.min(tank,bodyValue.fuel)) : player.state.fuel;
    if (moved || Math.abs(fuel-player.state.fuel)>0.01) {
      room.rosterDirty = true;
      persist(room);
    }
    player.state.fuel = fuel;
    return true;
  }

  function act(room, player, action, digTime) {
    const state = player.state;
    const shared = room.shared;
    if (action.pose && !updatePose(room,player,action.pose)) return {status:'position'};
    if (action.type === 'dig') {
      const target = aim(shared.terrain,player.pose,rules.shovelReach,action.depositId);
      if (!target) return {status:'empty'};
      const interval = rules.usesChisel(state,target) ? rules.chiselTime : rules.shovelTime(state);
      if (digTime - player.lastDig < interval*1000 - 120) return {status:'waiting'};
      player.lastDig = digTime;
      state.found = shared.found;
      state.placedLamps = shared.placedLamps;
      const result = rules.excavate(state,target,{predicting:!player.supportsHazards});
      if (result.status === 'blast') {
        player.pose = state.position;
        room.rosterDirty = true;
        const {hazardId,index,bill,paid} = result;
        player.pendingBlast = {hazardId,index,bill,paid};
      }
      if (result.area) {
        edit(room,{cut:shared.terrain.cuts.at(-1),collected:target.deposit?.id,hazardId:result.hazardId,
          lamps:result.lampsChanged ? shared.placedLamps : undefined});
      } else if (['capsule','treasure','blast'].includes(result.status)) {
        if (result.status === 'capsule') shared.won = state.won;
        edit(room,{collected:target.deposit.id,found:shared.found,won:shared.won});
      }
      return {...result,point:target.point};
    }
    if (action.type === 'throw') {
      if (!action.pose || shared.flights.length >= 32) return {status:'unavailable'};
      const flight = rules.throwDynamite(state,player.pose);
      if (!flight) return {status:'unavailable'};
      flight.id = crypto.randomUUID();
      shared.flights.push(flight);
      edit(room,{flight});
      return {status:'ok'};
    }
    if (action.type === 'lamp') {
      const target = aim(shared.terrain,player.pose,4.65);
      if (!target || target.point.y >= 0) return {status:'position'};
      state.placedLamps = shared.placedLamps;
      if (!rules.mountLamp(state,target.point,target.direction)) return {status:'lamp'};
      edit(room,{lamp:shared.placedLamps.at(-1)});
      return {status:'ok'};
    }
    if (action.type === 'rescue') {
      rules.rescue(state);
      player.pose = state.position;
      room.rosterDirty = true;
      persist(room);
      return {status:'ok'};
    }
    const {x,y,z} = player.pose;
    if (y < -0.20 || y > 1.0 || x > rules.shop.x - 0.3 ||
      Math.hypot(x-rules.shop.counterX,z-rules.shop.counterZ)>1.65) return {status:'shop'};
    let changed = false;
    switch (action.type) {
      case 'sell': changed = rules.exchange(state)>0; break;
      case 'sell-treasures': changed = rules.exchangeTreasures(state)>0; break;
      case 'buy': changed = typeof action.item === 'string' && rules.buy(state,action.item,action.targetLevel); break;
      case 'buy-chisel': changed = rules.buyChisel(state); break;
      case 'buy-dynamite': changed = rules.buyDynamite(state); break;
      case 'buy-lamp': changed = rules.buyLamp(state); break;
      case 'recharge': changed = rules.recharge(state,true); break;
    }
    if (changed) persist(room);
    return {status:changed ? 'ok' : 'unavailable'};
  }

  function applyAction(room, player, action, digTime = Date.now()) {
    const id = action.type === 'dig' && typeof action.digId === 'string' &&
      /^[a-f0-9]{32}$/.test(action.digId) ? action.digId : null;
    if (id && player.digReceipts.has(id)) return player.digReceipts.get(id);
    const result = act(room,player,action,digTime);
    if (id) {
      player.digReceipts.set(id,result);
      if (player.digReceipts.size > 24) player.digReceipts.delete(player.digReceipts.keys().next().value);
      persist(room);
    }
    return result;
  }

  function syncDigs(room, player, actions) {
    const valid = actions.slice(0,20).filter(action => action?.type === 'dig' &&
      typeof action.digId === 'string' && /^[a-f0-9]{32}$/.test(action.digId) &&
      Number.isFinite(action.age) && action.age >= 0);
    valid.sort((a,b) => b.age - a.age);
    const youngest = valid.at(-1)?.age ?? 0;
    const anchor = Date.now() - Math.min(youngest, 5500);
    let rejected = 0;
    for (const action of valid) {
      const gap = action.age - youngest;
      const result = gap <= 5500 ? applyAction(room,player,action,anchor-gap) : null;
      if (result?.status === 'blast') break;
      if (!['dug','ore','capsule','treasure'].includes(result?.status)) rejected++;
    }
    return rejected;
  }

  function country(request) {
    if (!countryFor) return null;
    let ip = request.socket.remoteAddress;
    // Caddy appends the actual peer. Never trust a client-supplied forwarding chain.
    if (trustedProxy && ip === trustedProxy) ip = request.headers['x-forwarded-for']?.split(',').at(-1).trim();
    if (!ip || !isIP(ip)) return null;
    if (ip.startsWith('::ffff:') && isIP(ip.slice(7)) === 4) ip = ip.slice(7);
    try {
      const code = countryFor(ip);
      return typeof code === 'string' && /^[A-Z]{2}$/.test(code) ? code : null;
    } catch { return null; }
  }

  const staticCache = new Map();
  const server = http.createServer((request,response) => {
    const url = new URL(request.url,'http://localhost');
    if (url.pathname === '/country' && request.method === 'GET') {
      const origin = request.headers.origin;
      if (origin && allowedOrigins.includes(origin)) {
        response.setHeader('Access-Control-Allow-Origin',origin);
        response.setHeader('Vary','Origin');
      } else if (origin && origin !== 'https://' + request.headers.host && origin !== 'http://' + request.headers.host) {
        return json(response,403,{country:null});
      }
      return json(response,200,{country:country(request)});
    }
    const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    if (!['GET','HEAD'].includes(request.method) || !assets.has(file)) return json(response,404,{error:'Не найдено'});
    try {
      if (!staticCache.has(file)) staticCache.set(file,fs.readFileSync(path.join(__dirname,file)));
      const asset = staticCache.get(file);
      response.writeHead(200,{'Content-Type':contents[path.extname(file)] ?? 'text/plain',
        'Content-Length':asset.length,'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'});
      response.end(request.method === 'HEAD' ? undefined : asset);
    } catch {
      json(response,404,{error:'Не найдено'});
    }
  });

  const hub = new WebSocketServer({noServer:true,maxPayload:8192,perMessageDeflate:{
    threshold:4096,serverNoContextTakeover:true,clientNoContextTakeover:true,zlibDeflateOptions:{level:3},
  }});
  server.on('upgrade',(request,socket,head) => {
    socket.on('error', () => socket.destroy());
    let permitted = false;
    try {
      const origin = new URL(request.headers.origin);
      permitted = ['https:','http:'].includes(origin.protocol) &&
        (origin.host === request.headers.host || allowedOrigins.includes(origin.origin));
    } catch {}
    const status = request.url !== '/ws' ? '404 Not Found' : !permitted ? '403 Forbidden' :
      hub.clients.size >= 225 ? '503 Service Unavailable' : null;
    if (status) return socket.end('HTTP/1.1 ' + status + '\r\nConnection: close\r\n\r\n');
    hub.handleUpgrade(request,socket,head,connection => hub.emit('connection',connection));
  });

  hub.on('connection',socket => {
    let room, player, created = false;
    let budgetAt = Date.now(), messages = 0;
    const deadline = setTimeout(() => socket.close(1008,'Join required'),12000).unref();
    socket.lastActivity = performance.now();
    socket.on('error',() => socket.terminate());
    socket.on('close',() => {
      clearTimeout(deadline);
      if (player?.socket === socket) {
        player.socket = null;
        player.hotSince = undefined;
        if (![...room.players.values()].some(member => member.socket?.readyState === WebSocket.OPEN)) {
          room.emptySince = performance.now();
        }
        room.rosterDirty = true;
        persist(room);
      }
    });

    socket.on('message',(data,binary) => {
      if (binary) return socket.close(1003,'JSON only');
      const now = Date.now();
      if (now-budgetAt > 1000) { budgetAt = now; messages = 0; }
      if (++messages > 90) return socket.close(1008,'Too many messages');
      let message;
      try { message = JSON.parse(data); } catch { return socket.close(1007,'Invalid JSON'); }
      if (!message || typeof message !== 'object') return socket.close(1007,'Invalid message');
      socket.lastActivity = performance.now();
      const error = (text) => send(socket,{type:'error',error:text});
      if (message.type === 'ping' && Number.isSafeInteger(message.id)) {
        return send(socket,{type:'pong',id:message.id});
      }
      if (!player && message.type === 'history' && Array.isArray(message.sessions)) {
        const history = [];
        for (const session of message.sessions.slice(0,40)) {
          const found = rooms.get(session?.id);
          const member = found?.players.get(session?.token);
          if (!member) continue;
          history.push({id:found.id,updatedAt:found.updatedAt,record:member.state.record,
            cuts:found.shared.terrain.cuts.length});
        }
        return send(socket,{type:'history',rooms:history.sort((a,b) => b.updatedAt-a.updatedAt)});
      }
      if (!player && !created && message.type === 'create') {
        if (rooms.size >= 24) return error('Достигнут предел комнат');
        const id = crypto.randomBytes(10).toString('hex');
        const createdRoom = roomFrom(id,crypto.randomInt(2**30));
        rooms.set(id,createdRoom);
        created = true;
        persist(createdRoom);
        return send(socket,{type:'created',id});
      }
      if (!player && message.type === 'join') {
        room = rooms.get(message.room);
        if (!room) return error('Комната не найдена');
        const rawNickname = message.nickname ?? '';
        if (typeof rawNickname !== 'string') return error('Ник должен быть текстом');
        const nickname = rawNickname.normalize().trim().replace(/\s+/gu,' ');
        if (nickname.length > 24 || /[\p{Cc}\u202A-\u202E\u2066-\u2069]/u.test(nickname)) {
          return error('Выбери ник до 24 видимых символов');
        }
        let token = message.token;
        player = room.players.get(token);
        if ((!player || player.socket?.readyState !== WebSocket.OPEN) && roster(room).length >= 8) {
          player = undefined;
          return error('Комната заполнена');
        }
        if (!player) {
          if (room.players.size >= 128) return error('Достигнут предел профилей комнаты');
          token = crypto.randomBytes(20).toString('hex');
          player = {id:crypto.randomBytes(5).toString('hex'),name:chooseName(room,null,nickname),
            state:rules.createGame(room.shared.seed,room.shared.terrain),pose:{...spawn},lastDig:0,digReceipts:new Map()};
          room.players.set(token,player);
          persist(room);
        } else {
          const name = chooseName(room,player,nickname);
          if (player.name !== name) {
            player.name = name;
            persist(room);
          }
        }
        const joinedAt = performance.now();
        if (room.pendingNight) {
          room.dayStartedAt = joinedAt-room.pendingNight;
          room.nightUntil = joinedAt+135000;
          delete room.pendingNight;
        } else if (room.dayStartedAt === null ||
            (joinedAt >= (room.nightUntil ?? 0) && room.emptySince !== null &&
              (message.resumeClock === false || joinedAt-room.emptySince >= roomClockIdleMs))) {
          room.dayStartedAt = joinedAt;
        }
        room.emptySince = null;
        player.socket?.close(4000,'Session continued in another tab');
        player.socket = socket;
        player.supportsHazards = message.hazards === true;
        room.rosterDirty = true;
        clearTimeout(deadline);
        return send(socket,{type:'joined',token,player:playerState(player),snapshot:snapshot(room)});
      }
      if (!player || player.socket !== socket) return error('Войди в комнату');
      if (message.type === 'chat') {
        const reject = error => send(socket,{type:'chatError',error});
        if (typeof message.text !== 'string' || message.text.length > 240) return reject('До 240 символов в сообщении');
        const text = message.text.normalize().replace(/\s+/gu,' ').replace(/[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu,'').trim();
        if (!text) return reject('Введите сообщение');
        player.chatTimes = (player.chatTimes ?? []).filter(time => now - time < 3000);
        if (player.chatTimes.length >= 5) return reject('Слишком часто. Повторите через пару секунд');
        player.chatTimes.push(now);
        const entry = {type:'chat',seq:(room.chat.at(-1)?.seq ?? 0)+1,from:player.id,name:player.name,text};
        room.chat.push(entry);
        if (room.chat.length > chatLimit) room.chat.shift();
        persist(room);
        return broadcast(room,entry);
      }
      if (message.type === 'pose') return updatePose(room,player,message.pose);
      if (message.type === 'syncDigs' && Array.isArray(message.actions)) {
        const rejected = syncDigs(room,player,message.actions);
        return send(socket,{type:'synced',rejected,snapshot:snapshot(room),player:playerState(player)});
      }
      if (message.type === 'action' && Number.isSafeInteger(message.id) && message.action?.type) {
        const result = applyAction(room,player,message.action);
        return send(socket,{type:'result',id:message.id,result,player:playerState(player)});
      }
    });
  });
  const updates = setInterval(() => {
    for (const room of rooms.values()) {
      const {shared} = room;
      for (let i=shared.flights.length-1;i>=0;i--) {
        const flight = shared.flights[i];
        if (!rules.advanceThrow(shared.terrain,flight,Date.now())) continue;
        shared.flights.splice(i,1);
        const {cut,lampsChanged} = rules.detonate(shared,flight);
        const {id,x,y,z} = flight;
        edit(room,{explosion:{id,x,y,z},cut,lamps:lampsChanged ? shared.placedLamps : undefined});
      }
      const terrain = shared.terrain;
      if (terrain.lava.active.size) {
        const now = Date.now();
        for (const player of room.players.values()) {
          if (!player.socket || player.pendingBlast) continue;
          if (!rules.lavaExposure(player,terrain.lava.contact(player.pose,now,1.55),now)) continue;
          player.hotSince = undefined;
          rules.lavaDeath(player.state);
          player.pose = player.state.position;
          player.pendingBlast = {lava:true,hazardId:-now,index:0,bill:0,paid:0};
          room.rosterDirty = true;
          persist(room);
          send(player.socket,{type:'account',field:'lava',player:playerState(player)});
        }
        for (const cut of terrain.coolLava(now)) edit(room,{cut});
      }
      if (!room.rosterDirty) continue;
      room.rosterDirty = false;
      broadcast(room,{type:'players',players:roster(room)});
    }
  },50).unref();
  const heartbeat = setInterval(() => {
    const now = performance.now();
    for (const socket of hub.clients) {
      if (now-socket.lastActivity >= idleMs) socket.terminate();
    }
  },Math.min(250,idleMs)).unref();
  server.on('close',() => {edits?.();clearInterval(updates);clearInterval(heartbeat);hub.close();});
  server.shutdown = async () => {
    // Disconnect handlers mark rooms dirty. Let them finish before the final SQLite flush.
    const disconnected = new Promise(resolve => hub.once('close',resolve));
    for (const socket of hub.clients) socket.terminate();
    await Promise.all([disconnected,new Promise(resolve => server.close(resolve))]);
    try { flush(); } finally { database?.close(); }
  };
  return server;
}

if (require.main === module) {
  const dataFile = process.env.COOP_DATA_FILE ?? path.join(__dirname,'.coop-state.json');
  const port = Number(process.env.COOP_PORT ?? 8762);
  const allowedOrigins = (process.env.COOP_ALLOWED_ORIGINS ?? '').split(',').map(origin=>origin.trim()).filter(Boolean);
  const host = process.env.COOP_HOST ?? '127.0.0.1';
  const server = createCoopServer({dataFile,allowedOrigins, trustedProxy:process.env.COOP_TRUSTED_PROXY,
    countryFor:countryDatabase(process.env.COOP_COUNTRY_DB)});
  server.listen(port,host,()=>console.log('Глубинный сигнал · http://'+host+':'+port));
  for (const signal of ['SIGINT','SIGTERM']) process.once(signal, () => server.shutdown().catch(console.error));
}

module.exports = { createCoopServer };
