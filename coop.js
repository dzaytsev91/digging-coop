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
  const tokenPrefix = 'depth-signal-room:';
  let active, token, lastPose, ping;
  let online = false;
  let counter = 0;
  let lastPoseAt = -Infinity;

  function connect(nickname, onSnapshot, onChange, onPlayers, onConnection, onPing) {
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
    let smoothed;

    function start() {
      if (stopped) return;
      const socket = new WebSocket(socketUrl);
      active = socket;
      let handshake = setTimeout(() => socket.close(),10000);
      let pingTimer;

      function measure() {
        if (!online || !ready(socket)) return;
        const now = performance.now();
        if (ping) {
          if (now - ping.at > 7000) socket.close();
          return;
        }
        ping = {id:++counter,at:now};
        send(socket,{type:'ping',id:ping.id});
      }

      socket.addEventListener('open',() => send(socket,{type:'join',room,token,nickname}));
      socket.addEventListener('message', event => {
        if (active !== socket) return;
        const message = JSON.parse(event.data);
        switch (message.type) {
          case 'joined':
            token = message.token;
            for (const storageName of ['sessionStorage','localStorage']) {
              try { window[storageName].setItem(tokenKey,token); } catch {}
            }
            clearTimeout(handshake);
            online = true;
            backoff = 350;
            smoothed = undefined;
            lastPose = undefined;
            lastPoseAt = -Infinity;
            onSnapshot(message.snapshot,message.player);
            onConnection(true);
            measure();
            pingTimer = setInterval(measure,1800);
            break;
          case 'change': onChange(message.change); break;
          case 'players': onPlayers(message.players); break;
          case 'result': {
            const request = pending.get(message.id);
            if (!request) break;
            clearTimeout(request.timer);
            pending.delete(message.id);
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
      socket.addEventListener('close', event => {
        clearTimeout(handshake);
        clearInterval(pingTimer);
        if (active !== socket) return;
        online = false;
        ping = undefined;
        onPing(null);
        for (const [id, request] of pending) {
          clearTimeout(request.timer);
          request.reject(new Error('Связь с комнатой потеряна'));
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
      });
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

  function action(data) {
    if (!online || !ready(active)) return Promise.reject(new Error('Связь с комнатой потеряна'));
    return new Promise((resolve,reject) => {
      const id = ++counter;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error('Сервер не подтвердил действие. Состояние обновится при переподключении'));
        active?.close();
      },6500);
      pending.set(id,{resolve,reject,timer});
      send(active,{type:'action',id,action:data});
    });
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

  return { room, enabled, connect, create, history, action, pose };
})();
