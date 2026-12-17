'use strict';

const Coop = (() => {
  const requestId = new URLSearchParams(location.search).get('room');
  const room = /^[a-f0-9]{20}$/.test(requestId ?? '') ? requestId : null;
  const configuredSocket = document.querySelector('meta[name="coop-socket"]')?.content.trim();
  const served = location.protocol === 'https:' || location.protocol === 'http:';
  const socketUrl = configuredSocket || (served && !location.hostname.endsWith('.github.io')
    ? (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws'
    : null);
  const enabled = !!socketUrl;
  const ready = socket => socket?.readyState === WebSocket.OPEN;
  const send = (socket, message) => socket.send(JSON.stringify(message));
  const pending = new Map();
  const unsyncedDigs = new Map();
  const tokenPrefix = 'depth-signal-room:';
  let active, token, lastPose, ping;
  let abortConnection;
  let online = false;
  let counter = 0;
  let lastPoseAt = -Infinity;

  function connect(nickname, onSnapshot, onChange, onPlayers, onConnection, onPing, onChat, onAccount) {
    if (!socketUrl) {
      onConnection(false, 'Для кооператива нужен адрес WebSocket-сервера');
      return;
    }
    const tokenKey = tokenPrefix + room;
    for (const storageName of ['sessionStorage','localStorage']) {
      try { token ??= window[storageName].getItem(tokenKey) ?? undefined; } catch {}
    }
    let backoff = 350;
    let stopped = false;
    let hasJoined = false;
    let smoothed;

    function start() {
      if (stopped) return;
      const socket = new WebSocket(socketUrl);
      active = socket;
      let handshake = setTimeout(() => { if (active === socket) abortConnection(); },10000);
      let pingTimer;
      let syncing = [];
      let rejectedDigs = 0;

      function finishJoin(message) {
        clearTimeout(handshake);
        if (unsyncedDigs.size) {
          syncing = [...unsyncedDigs.keys()];
          const now = performance.now();
          const actions = [...unsyncedDigs.values()].map(({action,at}) => ({...action,age:now-at}));
          send(socket,{type:'syncDigs',actions});
          handshake = setTimeout(abortConnection,5000);
          return;
        }
        online = true;
        backoff = 350;
        smoothed = undefined;
        lastPose = undefined;
        lastPoseAt = -Infinity;
        onSnapshot(message.snapshot,message.player,rejectedDigs);
        onConnection(true);
        measure();
        pingTimer = setInterval(measure,1800);
      }

      function measure() {
        if (!online || active !== socket) return;
        // A proxy restart can leave the socket closing without a close event.
        if (!ready(socket)) return abortConnection();
        const now = performance.now();
        if (ping) {
          if (now - ping.at > 4000) abortConnection();
          return;
        }
        ping = {id:++counter,at:now};
        send(socket,{type:'ping',id:ping.id});
      }

      socket.addEventListener('open',() => send(socket,{type:'join',room,token,nickname,hazards:true,resumeClock:hasJoined}));
      socket.addEventListener('message', event => {
        if (active !== socket) return;
        const message = JSON.parse(event.data);
        switch (message.type) {
          case 'joined':
            hasJoined = true;
            token = message.token;
            for (const storageName of ['sessionStorage','localStorage']) {
              try { window[storageName].setItem(tokenKey,token); } catch {}
            }
            finishJoin(message);
            break;
          case 'synced':
            for (const id of syncing) unsyncedDigs.delete(id);
            syncing = [];
            rejectedDigs += message.rejected;
            finishJoin(message);
            break;
          case 'chat':
          case 'chatError': onChat?.(message); break;
          case 'change': if (online) onChange(message.change); break;
          case 'account': if (online) onAccount?.(message.player,message.field); break;
          case 'players': if (online) onPlayers(message.players); break;
          case 'result': {
            const request = pending.get(message.id);
            if (!request) break;
            clearTimeout(request.timer);
            pending.delete(message.id);
            if (request.digId) unsyncedDigs.delete(request.digId);
            request.resolve(message);
            break;
          }
          case 'pong':
            if (ping?.id === message.id) {
              const measured = performance.now()-ping.at;
              smoothed = smoothed === undefined ? measured : smoothed*0.68+measured*0.32;
              ping = undefined;
              onPing(Math.max(1,Math.round(smoothed)));
            }
            break;
          case 'error':
            if (!online) {
              stopped = true;
              onConnection(false,message.error);
              socket.close();
            }
            break;
        }
      });
      function disconnected(event) {
        clearTimeout(handshake);
        clearInterval(pingTimer);
        if (active !== socket) return;
        active = undefined;
        online = false;
        ping = undefined;
        for (const [id, request] of pending) {
          clearTimeout(request.timer);
          if (request.digId) request.resolve({result:{status:'queued'}});
          else request.reject(new Error('Связь с комнатой потеряна'));
          pending.delete(id);
        }
        if (event.code === 4000) {
          stopped = true;
          onConnection(false,'Комната уже открыта в другой вкладке');
        } else if (!stopped) {
          onConnection(false);
          setTimeout(start,backoff);
          backoff = Math.min(5000,backoff*2);
        }
      }
      abortConnection = () => {
        disconnected({code:1006});
        socket.close();
      };
      socket.addEventListener('close',disconnected);
    }
    start();
  }

  function request(data, expected) {
    return new Promise((resolve,reject) => {
      const socket = new WebSocket(socketUrl);
      const timeout = setTimeout(() => {
        socket.close();
        reject(new Error('Сервер кооператива не ответил'));
      },9500);
      socket.addEventListener('open',() => send(socket,data));
      socket.addEventListener('message',event => {
        const message = JSON.parse(event.data);
        if (message.type !== expected && message.type !== 'error') return;
        clearTimeout(timeout);
        socket.close();
        if (message.type === 'error') return reject(new Error(message.error));
        resolve(message);
      });
      socket.addEventListener('error',() => {
        clearTimeout(timeout);
        reject(new Error('Не удалось подключиться к серверу кооператива'));
      });
    });
  }

  async function create() {
    const message = await request({type:'create'},'created');
    location.search = '?room=' + message.id;
  }

  async function history() {
    const sessions = new Map();
    for (const storageName of ['localStorage','sessionStorage']) {
      try {
        const storage = window[storageName];
        for (let index = 0; index < storage.length; index++) {
          const key = storage.key(index);
          if (!key?.startsWith(tokenPrefix)) continue;
          const id = key.slice(tokenPrefix.length);
          const token = storage.getItem(key);
          if (/^[a-f0-9]{20}$/.test(id) && /^[a-f0-9]{40}$/.test(token)) sessions.set(id,{id,token});
        }
      } catch {}
    }
    if (!sessions.size) return [];
    return (await request({type:'history',sessions:[...sessions.values()]},'history')).rooms;
  }

  function queueDig(data) {
    if (unsyncedDigs.size >= 20) return null;
    const digId = Array.from(crypto.getRandomValues(new Uint32Array(4)),
      value => value.toString(16).padStart(8,'0')).join('');
    const action = {...data,digId};
    unsyncedDigs.set(digId,{action,at:performance.now()});
    return action;
  }

  function action(data) {
    const replayable = data.type === 'dig';
    if (online && !ready(active)) {
      const queued = replayable && queueDig(data);
      abortConnection?.();
      if (queued) return Promise.resolve({result:{status:'queued'}});
    }
    if (!online || !ready(active)) return Promise.reject(new Error('Связь с комнатой потеряна'));
    const action = replayable ? queueDig(data) : data;
    if (!action) return Promise.reject(new Error('Ждём подтверждения раскопок'));
    return new Promise((resolve,reject) => {
      const id = ++counter;
      const timer = setTimeout(() => {
        abortConnection?.();
      },action.digId ? 2000 : 6500);
      pending.set(id,{resolve,reject,timer,digId:action.digId});
      send(active,{type:'action',id,action});
    });
  }

  function chat(text) {
    if (!online || !ready(active)) return false;
    send(active,{type:'chat',text});
    return true;
  }

  function pose(position) {
    const now = performance.now();
    const elapsed = now-lastPoseAt;
    if (!online || !ready(active) || elapsed < 50 || active.bufferedAmount > 8192) return;
    const changed = !lastPose || ['x','y','z','yaw','pitch','fuel'].some(key =>
      Math.abs(lastPose[key]-position[key])>0.004);
    if (!changed && elapsed<1000) return;
    lastPoseAt = now;
    lastPose = position;
    send(active,{type:'pose',pose:position});
  }

  return { room, enabled, connect, create, history, action, queueDig, pose, chat };
})();
