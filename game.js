'use strict';

(async () => {
  const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map(element => [element.id, element]));
  const rules = Excavation;
  const {t} = I18n;
  const chance = Math.round(Soil.bonusDiamondChance * 100) + '%';
  await I18n.start({chance,price:rules.dynamitePrice}, languageChanged);
  for (const label of document.querySelectorAll('[data-bonus-chance]')) label.textContent = chance;
  const depthFormatter = () => new Intl.NumberFormat(I18n.locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  let formatDepth = depthFormatter();
  const capsuleName = index => t(['echo','tide','beacon'][index]);
  const upgradeUnits = {jetpack:'velocity',speed:'interval',radius:'meters',battery:'units',bag:'slots'};
  const keys = new Set();
  const touch = matchMedia('(pointer: coarse)').matches;
  const stick = {id:null, x:0, y:0};
  if (touch) {
    const journal = document.querySelector('.mission');
    journal.append(ui.stratum,ui.record,ui['field-clock']);
    ui['inventory-items'].after(journal);
  }
  const spawn = rules.spawn;
  let state = Coop.room ? rules.createGame(5) : load();
  let world;
  try {
    world = makeWorld(ui.view, state.seed);
  } catch (error) {
    ui.play.disabled = true;
    const warning = document.querySelector('.intro-panel p');
    warning.dataset.i18n = 'hardware';
    warning.textContent = t('hardware');
    console.error(error);
    return;
  }
  world.updateGround(state.terrain);
  world.setLamps(state.placedLamps);

  const camera = world.camera;
  const player = { ...spawn, vy: 0, ...state.position, grounded: false };
  const ray = new THREE.Vector3();
  const lastClear = { ...player };
  let yaw = state.position?.yaw ?? 0;
  let pitch = state.position?.pitch ?? -0.385;
  let screen = 'intro';
  let digging = false;
  let digRequested = false;
  let swing = null;
  let noticeUntil = 0;
  let knownMinerals = Coop.room ? null : new Set(state.discovered);
  const discoveries = [];
  let discoveryUntil = 0;

  function checkDiscoveries(keys) {
    if (!knownMinerals) knownMinerals = new Set(keys);
    for (const key of keys) {
      if (knownMinerals.has(key)) continue;
      knownMinerals.add(key);
      const ore = rules.minerals.find(item => item.key === key);
      if (ore) discoveries.push(ore);
    }
  }

  function showDiscovery(now) {
    if (now < discoveryUntil) return;
    const ore = discoveries.shift();
    ui.discovery.hidden = !ore;
    if (!ore) return;
    ui.discovery.style.setProperty('--ore',ore.color);
    ui['discovery-name'].textContent = t(ore.key);
    ui.discovery.animate([{opacity:0,translate:'0 -8px'},{opacity:1,translate:'0 0',offset:.09},
      {opacity:1,offset:.83},{opacity:0}],{duration:3500});
    discoveryUntil = now + 3500;
  }
  let kick = 0;
  let stride = 0;
  let target = null;
  let mouseDrag = null;
  let muted = false;
  let audio;
  let fieldEffects;
  let lastDetectorPing = -Infinity;
  let lastSaved = 0;
  let previousTime = performance.now();
  let dayStartedAt = null;
  let lastHud = 0;
  let minuteOnHud = -1;
  let lockAcquired = false;
  let chatEscapeDown = false;
  let coopPlayer = null;
  let coopName = '';
  let rosterText = '';
  let lastPlayers = [], lastPing = null;
  let coopOnline = false;
  let rescuePending = false;
  let enteringRoom = false;
  let graceUntil = 0;
  let graceTimer;
  let hasPredictedDigs = false;
  let reconnectAnchor;
  let revision = -1;
  let digPending = false;
  let victorySeen = false;
  let blastAck;
  let serverOffset = 0;
  const heat = {};
  const pendingShopButtons = new Set();

  if (state.terrain.cuts.length || state.terrain.collected.size || state.position) ui.play.textContent = t('continue');
  ui.cut.hidden = true;

  function load() {
    try {
      const saved = localStorage.getItem(rules.storageKey) ?? localStorage.getItem(rules.legacyStorageKey);
      return rules.restore(JSON.parse(saved));
    } catch {
      return rules.createGame();
    }
  }

  function save() {
    if (Coop.room) return;
    try {
      const {x, y, z, vy} = player;
      state.position = {x, y, z, yaw, pitch, vy};
      localStorage.setItem(rules.storageKey, JSON.stringify(rules.serialize(state)));
      lastSaved = performance.now();
    } catch {
      // The game remains playable when browser storage is unavailable.
    }
  }

  function positionForRoom() {
    return {blastAck, x:player.x, y:player.y, z:player.z, vy:player.vy, yaw, pitch, fuel:state.fuel};
  }

  function accountFromRoom(account) {
    for (const key of ['credits','debt','cargo','treasureCargo','levels','charge','lamps']) state[key] = account[key];
    if (account.discovered) {
      state.discovered = account.discovered;
      checkDiscoveries(account.discovered);
    }
    state.dynamite = account.dynamite ?? 0;
    state.chisel = account.chisel === true;
    state.record = Math.max(state.record, account.record);
    state.digCount = account.digCount ?? 0;
    state.mineralsMined = account.mineralsMined ?? 0;
    state.partialStats = account.partialStats ?? true;
  }

  function roomAccount(account,field) {
    if (account.id !== coopPlayer) return;
    accountFromRoom(account);
    if (field === 'lava' && account.blast) showBlast(account.blast);
    if (field === 'levels.jetpack') state.fuel = account.fuel;
    drawHud();
    if (screen === 'shop') drawShop();
    if (screen === 'inventory') openBag();
    if (screen === 'evacuation') drawRescue();
  }

  function roomPlayers(players) {
    lastPlayers = players;
    const others = players.filter(other => other.id !== coopPlayer);
    world.updatePlayers(others);
    ui['coop-roster'].hidden = !Coop.room;
    const display = others.map(other => [other.name, formatDepth.format(Math.max(0,-other.y)) + ' ' + t('meters')]);
    const signature = JSON.stringify(display);
    if (signature === rosterText) return;
    rosterText = signature;
    const entries = display.map(([nameText, depthText]) => {
      const row = document.createElement('div');
      const name = document.createElement('span');
      const depth = document.createElement('span');
      name.textContent = nameText;
      depth.textContent = depthText;
      row.append(name,depth);
      return row;
    });
    ui['coop-players'].replaceChildren(...entries);
    if (!entries.length) ui['coop-players'].textContent = t('alone');
  }

  function roomPing(ping) {
    lastPing = ping;
    ui['coop-ping'].textContent = ping === null ? '—' : ping + ' ' + t('ms');
    ui['coop-ping'].dataset.quality = ping > 180 ? 'slow' : '';
  }

  function sameCut(a,b) {
    return b && (!a.diamond && !b.diamond || JSON.stringify(a.diamond) === JSON.stringify(b.diamond)) &&
      (!a.redirects && !b.redirects || JSON.stringify(a.redirects) === JSON.stringify(b.redirects)) && a.crust === b.crust && a.flow?.started === b.flow?.started && !!a.blast === !!b.blast && !!a.chisel === !!b.chisel && !!a.shovel === !!b.shovel && !!a.legacy === !!b.legacy && (a.collapsed?.length ?? 0) === (b.collapsed?.length ?? 0) &&
      (!a.collapsed?.length || a.collapsed.every((id,index) => id === b.collapsed[index])) &&
      ['x','y','z','radius'].every(key => Math.abs(a[key]-b[key]) < 0.0001);
  }

  function mergeRoomTerrain(snapshot) {
    const terrain = state.terrain;
    const collected = new Set(snapshot.collected);
    if (revision < 0 || state.seed !== snapshot.seed ||
        !terrain.cuts.every((cut,index) => sameCut(cut,snapshot.cuts[index])) ||
        [...terrain.collected].some(id => !collected.has(id))) return false;
    for (const cut of snapshot.cuts.slice(terrain.cuts.length)) {
      world.updateGround(terrain,terrain.cut(cut));
    }
    for (const id of collected) {
      if (terrain.collected.has(id)) continue;
      terrain.collect(id);
      world.collectDeposit({id});
    }
    state.found = snapshot.found;
    state.won = snapshot.won;
    if (JSON.stringify(state.placedLamps) !== JSON.stringify(snapshot.lamps)) {
      state.placedLamps = snapshot.lamps;
      world.setLamps(state.placedLamps);
    }
    return true;
  }

  function roomSnapshot(snapshot, account, rejectedDigs) {
    // Capture clock skew before restoring cuts and building the terrain meshes.
    const offset = Date.now() - (snapshot.serverNow ?? Date.now());
    serverOffset = offset;
    if (Number.isFinite(snapshot.dayElapsedMs)) dayStartedAt = performance.now()-snapshot.dayElapsedMs;
    const firstJoin = !coopPlayer;
    coopName = account.name;
    if (!coopPlayer || rescuePending) {
      coopPlayer = account.id;
      const position = account.position ?? spawn;
      Object.assign(player, position, {grounded: false});
      Object.assign(lastClear, player);
      yaw = position.yaw ?? 0;
      pitch = position.pitch ?? -0.385;
      state.fuel = account.fuel;
    }
    if (revision !== snapshot.revision || hasPredictedDigs) {
      const hadPrediction = hasPredictedDigs;
      hasPredictedDigs = false;
      if (!mergeRoomTerrain(snapshot)) {
        const localFuel = state.fuel;
        state = rules.restore({version:7,...account,seed:snapshot.seed, cuts:snapshot.cuts,
          collected:snapshot.collected, placedLamps:snapshot.lamps, found:snapshot.found, won:snapshot.won}, undefined, {fromServer:true});
        state.fuel = localFuel;
        world.updateGround(state.terrain, undefined, player);
        world.setLamps(state.placedLamps);
      }
      revision = snapshot.revision;
      if (hadPrediction && reconnectAnchor && collides(player.x,player.y,player.z) &&
          !collides(reconnectAnchor.x,reconnectAnchor.y,reconnectAnchor.z)) {
        Object.assign(player,reconnectAnchor);
        Object.assign(lastClear,player);
      }
      if (hadPrediction && rejectedDigs) notify(t('rejected'));
    }
    state.flights = (snapshot.flights ?? []).map(item => ({...item,started:item.started+offset}));
    accountFromRoom(account);
    if (account.blast) showBlast(account.blast);
    if (rescuePending) {
      rescuePending = false;
      show('pause');
    }
    for (const message of snapshot.chat ?? []) receiveChat(message,firstJoin);
    roomPlayers(snapshot.players);
  }

  function roomChange(change) {
    if (change.revision <= revision) return;
    if (change.cut?.flow) serverOffset = Math.min(serverOffset,Date.now()-change.cut.flow.started);
    if (change.cut) world.updateGround(state.terrain,state.terrain.cut(change.cut));
    if (change.flight) state.flights.push({...change.flight,started:Date.now()});
    if (change.explosion) {
      state.flights = state.flights.filter(item=>item.id!==change.explosion.id);
      explosionEffect(change.explosion);
    }
    if (change.collected !== undefined) {
      state.terrain.collect(change.collected);
      world.collectDeposit({id:change.collected});
    }
    if (change.hazardId !== undefined) {
      state.terrain.collect(change.hazardId);
      world.collectDeposit({id:change.hazardId});
    }
    if (change.found) state.found = change.found;
    if (change.lamp) {
      state.placedLamps.push(change.lamp);
      world.addLamp(change.lamp);
    }
    if (change.lamps) {
      state.placedLamps = change.lamps;
      world.setLamps(state.placedLamps);
    }
    if (change.won) state.won = true;
    revision = change.revision;
    if (screen === 'shop') drawShop();
  }

  function roomConnection(online, reason) {
    reason = I18n.error(reason);
    const wasOnline = coopOnline;
    coopOnline = online;
    ui['chat-send'].disabled = !online;
    ui['chat-status'].hidden = online;
    if (!online) ui['chat-status'].textContent = reason || t('draft');
    if (screen === 'evacuation') drawRescue();
    if (!online && wasOnline && !reason) {
      reconnectAnchor = {...player};
      graceUntil = performance.now() + 5000;
      clearTimeout(graceTimer);
      graceTimer = setTimeout(() => {
        graceUntil = 0;
        if (coopOnline) return;
        roomPlayers([]);
        roomPing(null);
        ui.resume.disabled = true;
        if (screen === 'play') notify(t('lost'));
      },5000);
    }
    if (online || reason) {
      clearTimeout(graceTimer);
      graceUntil = 0;
      if (online) reconnectAnchor = null;
      else {
        roomPlayers([]);
        roomPing(null);
        if (screen === 'play') notify(reason);
      }
    }
    if (reason) enteringRoom = false;
    ui.play.disabled = !online && enteringRoom;
    ui.nickname.disabled = enteringRoom || online;
    ui.resume.disabled = !online && !canDig();
    ui['coop-status'].textContent = online ? t('shared') + ' · ' + coopName :
      (reason ?? t('reconnecting'));
    // The reconnect snapshot has already restored both inventories.
    if (screen === 'shop') drawShop();
    if (online && enteringRoom) {
      enteringRoom = false;
      begin();
    }
  }

  function canDig() {
    return !Coop.room || coopOnline || performance.now() < graceUntil;
  }

  function enterRoom() {
    if (!Coop.room || coopOnline) {
      begin();
      return;
    }
    if (enteringRoom) return;
    const nickname = ui.nickname.value.trim();
    try { localStorage.setItem('depth-signal-nickname',nickname); } catch {}
    enteringRoom = true;
    ui.play.disabled = true;
    ui.nickname.disabled = true;
    ui['coop-status'].textContent = t('joining');
    initAudio();
    Coop.connect(nickname,roomSnapshot,roomChange,roomPlayers,roomConnection,roomPing,receiveChat,roomAccount);
  }

  async function roomAction(type, extra = {}) {
    try {
      const {result, player:account} = await Coop.action({type,...extra,pose:positionForRoom()});
      if (account) {
        accountFromRoom(account);
        // The last dig can finish after the station has opened.
        if (screen === 'shop' && ['dig','throw','lamp'].includes(type)) drawShop();
      }
      return result;
    } catch (error) {
      notify(I18n.error(error.message));
      return null;
    }
  }

  async function purchase(type, local, extra) {
    if (!Coop.room) {
      const ok = local();
      if (ok) playTradeSound(type);
      return ok;
    }
    const result = await roomAction(type,extra);
    if (result?.status === 'ok' && extra?.item === 'jetpack') state.fuel = rules.jetpackStats(state).seconds;
    if (result?.status === 'shop') notify(t('approach'));
    if (result?.status === 'ok') playTradeSound(type);
    return result?.status === 'ok';
  }

  function playTradeSound(type) {
    if (muted || audio?.state !== 'running') return;
    if (type === 'sell' || type === 'sell-treasures') fieldEffects?.sale();
    else fieldEffects?.purchase();
  }

  function notify(message) {
    ui.notice.textContent = message;
    noticeUntil = performance.now() + 2200;
  }

  function sound(freq, duration, type = 'triangle') {
    if (muted || !audio || audio.state !== 'running') return;
    const oscillator = audio.createOscillator();
    const volume = audio.createGain();
    const now = audio.currentTime;
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(freq, now);
    oscillator.frequency.exponentialRampToValueAtTime(type === 'triangle' ? freq * 1.52 : freq * 0.32, now + duration);
    volume.gain.setValueAtTime(0.055, now);
    volume.gain.exponentialRampToValueAtTime(0.001, now + duration);
    oscillator.connect(volume).connect(audio.destination);
    oscillator.start();
    oscillator.stop(now + duration);
  }

  function initAudio() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || muted) return;
    try {
      audio ??= new Audio();
      fieldEffects ??= makeFieldEffects(audio);
      audio.resume().catch(() => {});
    } catch {
      // Audio is optional.
    }
  }

  function show(next) {
    chatEscapeDown = false;
    screen = next;
    fieldEffects?.thrust(0);
    eyeOffset = gait = 0;
    keys.clear();
    resetStick();
    digging = false;
    digRequested = false;
    swing = null;
    mouseDrag = null;
    ui.hud.hidden = next !== 'play';
    for (const overlay of ['intro', 'pause', 'evacuation', 'shop', 'inventory', 'ending', 'chat']) ui[overlay].hidden = overlay !== next;
    if (next !== 'play') {
      lavaTipFrame = 0;
      lockAcquired = false;
      if (document.pointerLockElement === ui.view) document.exitPointerLock();
    }
    if (next === 'pause') {
      ui.results.hidden = !missionComplete();
      ui.resume.focus({ preventScroll: true });
    }
    if (next === 'inventory') ui['close-bag'].focus({ preventScroll: true });
    if (next === 'shop') ui['close-shop'].focus({ preventScroll: true });
    if (next === 'ending') ui.continue.focus({ preventScroll: true });
  }

  function begin() {
    if (!canDig()) return;
    dayStartedAt ??= performance.now();
    initAudio();
    show('play');
    orient();
    drawHud();
    save();
    if (touch || !ui.view.requestPointerLock) return;
    try {
      ui.view.requestPointerLock()?.catch(() => { lockAcquired = false; });
    } catch {
      lockAcquired = false;
    }
  }

  function shopDistance() {
    return Math.hypot(player.x - rules.shop.counterX, player.z - rules.shop.counterZ);
  }

  function stationInReach() {
    return player.y >= -0.20 && player.y <= 1.0 && shopDistance() <= 1.55 && player.x <= rules.shop.x - 0.3;
  }

  function openStation() {
    if (!stationInReach()) {
      notify(t('approach'));
      return;
    }
    drawShop();
    show('shop');
  }

  function cargoItems() {
    return rules.minerals.flatMap((ore, index) => {
      const amount = state.cargo[index];
      return amount ? [{ore, amount}] : [];
    });
  }

  function valuableItems() {
    return rules.treasures.flatMap((ore, index) => {
      const amount = state.treasureCargo[index];
      return amount ? [{ore, amount}] : [];
    });
  }

  function openBag() {
    ui['inventory-summary'].textContent = rules.cargoCount(state) + ' / ' + rules.capacity(state, 'bag') +
      ' ' + t('slots') + ' · ' + t('lamps') + ' ' + state.lamps + ' · ' + t('dynamite') + ' ' + state.dynamite +
      (state.chisel ? ' · ' + t('tools') : '');
    ui['inventory-items'].replaceChildren(...[...cargoItems(), ...valuableItems()].map(({ore, amount}) => {
      const row = document.createElement('div');
      row.className = 'inventory-entry';
      const name = document.createElement('span');
      name.textContent = t(ore.key);
      name.style.color = ore.color;
      const count = document.createElement('b');
      count.textContent = '× ' + amount;
      row.append(name, count);
      return row;
    }));
    if (!ui['inventory-items'].children.length) ui['inventory-items'].textContent = t('emptyBag');
    show('inventory');
  }

  function drawShop() {
    const offline = !!Coop.room && !coopOnline;
    ui['shop-status'].hidden = !offline;
    ui['shop-status'].textContent = offline ? ui['coop-status'].textContent : '';
    const value = rules.cargoValue(state);
    ui['shop-credits'].textContent = state.credits;
    ui['shop-debt'].hidden = !state.debt;
    ui['shop-debt'].textContent = t('debt') + ' · ' + state.debt + ' ₽';
    ui.sell.textContent = value ? t('sell',{price:value}) : t('sellSamples');
    ui.sell.disabled = !value;
    ui.samples.replaceChildren(...cargoItems().map(({ore, amount}) => {
      const sample = document.createElement('span');
      sample.style.color = ore.color;
      sample.textContent = t(ore.key) + ' × ' + amount;
      return sample;
    }));
    if (!ui.samples.children.length) ui.samples.textContent = t('noOre');
    const valuable = rules.treasureValue(state);
    ui['treasure-trade'].hidden = !valuable;
    ui['sell-treasures'].disabled = !valuable;
    ui['sell-treasures'].textContent = t('sell',{price:valuable});
    ui['sell-treasures'].setAttribute('aria-label', t('sellFinds',{price:valuable}));
    ui['treasure-samples'].replaceChildren(...valuableItems().map(({ore, amount}) => {
      const label = document.createElement('span');
      label.style.color = ore.color;
      label.textContent = t(ore.key) + ' × ' + amount;
      return label;
    }));

    const full = state.charge === rules.capacity(state, 'battery');
    const chargePrice = rules.rechargePrice(state);
    const emergency = state.charge === 0 && state.credits < chargePrice;
    ui['shop-charge'].textContent = t('charge') + ' ' + state.charge + '/' + rules.capacity(state, 'battery') +
      (emergency ? ' · ' + t('deduct') : '');
    ui.recharge.disabled = full || (state.credits < chargePrice && !emergency);
    ui.recharge.textContent = full ? t('full') : emergency ? t('credit') + ' · ' + chargePrice + ' ₽' :
      t('refill',{price:chargePrice});
    ui.upgrades.replaceChildren(...Object.entries(rules.upgrades).map(([item, upgrade]) => {
      const row = document.createElement('div');
      row.className = 'upgrade';
      const text = document.createElement('div');
      const name = document.createElement('strong');
      const info = document.createElement('small');
      const button = document.createElement('button');
      const level = state.levels[item];
      const max = upgrade.costs.length;
      const targetLevel = level + 1;
      const price = upgrade.costs[level];
      name.textContent = t(item) + ' · ' + level + '/' + max;
      button.type = 'button';
      button.className = 'secondary';
      const arrow = document.documentElement.dir === 'rtl' ? ' ← ' : ' → ';
      const range = value => value(level) + (price === undefined ? '' : arrow + value(targetLevel));
      info.textContent = range(n => upgrade.values[n].toLocaleString(I18n.locale)) + ' ' + t(upgradeUnits[item]);
      if (item === 'battery') info.textContent += ' · ' + t('fullCost') + ' ' + range(n => rules.fullRechargePrice(state,n)) + ' ₽';
      if (item === 'jetpack') {
        const duration = n => (rules.jetpackStats(state,n).seconds / rules.jetpackBurnRate)
          .toLocaleString(I18n.locale, { maximumFractionDigits: 1 });
        info.textContent += ' · ' + t('flight') + ' ' + range(duration) + ' ' + t('sec');
      }
      button.disabled = price === undefined || state.credits < price;
      button.textContent = price === undefined ? t('max') : price.toLocaleString(I18n.locale) + ' ₽';
      button.setAttribute('aria-label', t(item) + (price === undefined ? '' : ', ' + t('level',{level:targetLevel})) + ', ' + button.textContent);
      button.addEventListener('click', async () => {
        button.disabled = true;
        if (!await purchase('buy', () => rules.buy(state,item,targetLevel), {item,targetLevel})) {
          drawShop();
          return;
        }
        save();
        drawShop();
        ui['close-shop'].focus({ preventScroll: true });
      });
      text.append(name, info);
      row.append(text,button);
      return row;
    }));
    ui['buy-lamp'].textContent = t('buy',{price:rules.lampPrice});
    ui['buy-lamp'].disabled = state.credits < rules.lampPrice;
    ui['shop-lamps'].textContent = state.lamps;
    ui['shop-dynamite'].textContent = state.dynamite;
    ui['buy-dynamite'].disabled = state.credits < rules.dynamitePrice;
    ui['buy-chisel'].disabled = state.chisel || state.credits < rules.chiselPrice;
    ui['buy-chisel'].textContent = state.chisel ? t('owned') : t('buy',{price:rules.chiselPrice});
    if (offline) {
      for (const button of ui.shop.querySelectorAll('button:not(#close-shop)')) button.disabled = true;
    }
    for (const id of pendingShopButtons) ui[id].disabled = true;
  }

  function directionTo(x, z) {
    const dx = x - player.x;
    const dz = z - player.z;
    if (Math.hypot(dx, dz) < 0.6) return t('below');
    const bearing = Math.atan2(-dx, -dz) - yaw;
    const relative = Math.atan2(Math.sin(bearing), Math.cos(bearing));
    if (Math.abs(relative) < Math.PI / 6) return t('ahead');
    if (Math.abs(relative) > 5 * Math.PI / 6) return t('behind');
    return relative > 0 ? t('left') : t('right');
  }

  let previousSignals = '';
  function drawHud() {
    const depth = Math.max(0, -player.y);
    state.record = Math.max(state.record, depth);
    ui.depth.textContent = formatDepth.format(depth);
    const band = rules.bandAtDepth(depth);
    const layerLabel = band.ores.map(index => t(rules.minerals[index].key)).join(' · ');
    ui.stratum.textContent = layerLabel;
    ui.record.textContent = t('record') + ' ' + formatDepth.format(state.record) + ' ' + t('meters');
    ui['lamps-count'].textContent = state.lamps;
    ui['dynamite-count'].textContent = state.dynamite;
    ui['throw-dynamite'].disabled = !state.dynamite;
    ui.credits.textContent = state.credits;
    ui.battery.max = rules.capacity(state, 'battery');
    ui.battery.value = state.charge;
    ui['charge-count'].textContent = state.charge + '/' + ui.battery.max;
    ui['cargo-count'].textContent = rules.cargoCount(state) + '/' + rules.capacity(state, 'bag');
    const tank = rules.jetpackStats(state).seconds;
    ui['fuel-meter'].hidden = !tank;
    if (tank) {
      ui.fuel.max = tank;
      ui.fuel.value = state.fuel;
      ui['fuel-count'].textContent = Math.ceil(100 * state.fuel / tank) + '%';
    }
    if (touch) {
      ui['touch-jetpack'].hidden = !tank;
      ui['touch-lamp'].hidden = !state.lamps;
      ui['lamp-stock'].textContent = state.lamps;
      ui['throw-dynamite'].hidden = !state.dynamite;
    }
    const signals = state.found.join(',');
    if (signals !== previousSignals) {
      previousSignals = signals;
      ui.signals.replaceChildren(...rules.capsules.map((_, index) => {
        const marker = document.createElement('span');
        marker.className = state.found[index] ? 'signal-tag found' : 'signal-tag';
        marker.textContent = capsuleName(index) + (state.found[index] ? ' ✓' : '');
        return marker;
      }));
    }
    const complete = missionComplete();
    ui.objective.textContent = complete ? t('complete') : t('find');
    ui.signal.textContent = complete ? t('linked') :
      t('detector');
    ui.prompt.textContent = stationInReach() ? (touch ? '' : 'E · ' + t('shop')) :
      state.charge === 0 && !rules.usesChisel(state,target) ? t('out') :
        !world.isLit(camera.position) ? (state.lamps ? (touch ? t('place') : 'L · ' + t('place')) :
          t('dark')) :
          depth < 0.2 && shopDistance() < 7 ? t('supplies') + ' · ' + Math.ceil(shopDistance()) + ' ' + t('meters') + ' · ' +
            directionTo(rules.shop.counterX, rules.shop.counterZ) : '';
    ui['touch-station'].hidden = !stationInReach();
  }

  const { bodySamples, bodyIntersects, stepUp, verticalContact } = Soil;
  function collides(x, y, z) {
    const onPad = Math.abs(x - spawn.x) < 1.58 && Math.abs(z - spawn.z) < 1.15;
    if (onPad && y < spawn.y - 0.005 && y + 1.66 > 0 && y > -0.12) return true;
    if (Math.max(Math.abs(x), Math.abs(z)) > rules.edge && y < 0) return true;
    if (Math.abs(x - rules.shop.x) < 0.68 && Math.abs(z - rules.shop.z) < 1.31 && y < 2.36 && y + 1.68 > 0) return true;
    if (x > 13.95 && x < 18.30 && z > 1.50 && z < 7.90 && y < 3.2) return true;
    return bodyIntersects(state.terrain, x, y, z);
  }

  function fitPosition(x, y, z) {
    if (collides(x, y, z)) return false;
    Object.assign(player, {x, y, z});
    return true;
  }

  function rescueOverlap() {
    if (!collides(player.x, player.y, player.z)) return;
    for (const radius of [0.06, 0.14, 0.25, 0.42]) {
      for (const lift of [0, 0.09, 0.22, -0.10]) {
        for (const [x, z] of bodySamples) {
          if (fitPosition(player.x + x * radius, player.y + lift, player.z + z * radius)) return;
        }
      }
    }
    if (Math.hypot(lastClear.x - player.x, lastClear.y - player.y, lastClear.z - player.z) < 0.75) {
      fitPosition(lastClear.x, lastClear.y, lastClear.z);
    }
    player.vy = 0;
  }

  function stepAcross(dx, dz, thrusting) {
    const x = THREE.MathUtils.clamp(player.x + dx, -23, 23);
    const z = THREE.MathUtils.clamp(player.z + dz, -23, 23);
    if (fitPosition(x, player.y, z)) return;
    if (player.grounded || thrusting) {
      const step = player.grounded && stepUp(collides,player,x,z);
      const next = step || (Math.abs(x)<22.9 && Math.abs(z)<22.9 && Soil.deflectStep(collides,player,dx,dz));
      if (next) {
        Object.assign(player,next);
        return;
      }
    }
    if (dx) fitPosition(x, player.y, player.z);
    if (dz) fitPosition(player.x, player.y, z);
  }

  function lift(dt) {
    const jetpack = rules.jetpackStats(state);
    const thrusting = jetpack.thrust > 0 && keys.has('Jetpack') && state.fuel > 0;
    fieldEffects?.thrust(!muted && thrusting ? state.levels.jetpack : 0);
    if (thrusting) {
      const burnTime = Math.min(dt,state.fuel / rules.jetpackBurnRate);
      const liftSpeed = Math.min(jetpack.speed,player.vy + (jetpack.thrust-rules.gravity) * burnTime);
      player.vy = Math.max(-13,liftSpeed - rules.gravity * (dt-burnTime));
      state.fuel = Math.max(0,state.fuel - burnTime * rules.jetpackBurnRate);
      return true;
    }
    if (player.grounded && !keys.has('Jetpack')) state.fuel = Math.min(jetpack.seconds, state.fuel + dt * 2.6);
    if (player.grounded && keys.has('Space')) player.vy = 5.3;
    player.vy = Math.max(-13, player.vy - rules.gravity * dt);
    return false;
  }

  let eyeOffset = 0;
  let gait = 0;
  function move(dt) {
    // A cooling pool can rise above the feet between two frames.
    if (state.terrain.basaltAt(player.x,player.y+.06,player.z)>0) {
      for (let lift=.1;lift<=3;lift+=.1) {
        if (fitPosition(player.x,player.y+lift,player.z)) break;
      }
    }
    rescueOverlap();
    const {x:startX,y:startY,z:startZ,grounded:wasGrounded} = player;
    const forward = Number(keys.has('KeyW')) - Number(keys.has('KeyS')) - stick.y;
    const strafe = Number(keys.has('KeyD')) - Number(keys.has('KeyA')) + stick.x;
    const walk = Math.hypot(forward, strafe);
    const speed = 3.55 * dt / Math.max(1, walk);
    const dx = (strafe * Math.cos(yaw) - forward * Math.sin(yaw)) * speed;
    const dz = (-forward * Math.cos(yaw) - strafe * Math.sin(yaw)) * speed;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.052));
    const thrusting = lift(dt);
    for (let i = 0; i < steps && walk; i++) stepAcross(dx / steps, dz / steps, thrusting);
    const verticalSteps = Math.max(1, Math.ceil(Math.abs(player.vy * dt) / 0.055));
    const dy = player.vy * dt / verticalSteps;
    player.grounded = false;
    for (let i = 0; i < verticalSteps; i++) {
      const contact = verticalContact(collides, player, dy);
      if (contact.blocked && thrusting && dy > 0) {
        const slide = Soil.glideUp(state.terrain,collides,player,dy);
        if (slide) {
          Object.assign(player,slide);
          continue;
        }
      }
      player.y = contact.y;
      if (contact.blocked) {
        player.grounded = contact.grounded;
        player.vy = 0;
        break;
      }
    }
    const distance = Math.hypot(player.x-startX,player.z-startZ);
    const stepping = wasGrounded && distance>0 && !keys.has('Space') && !keys.has('Jetpack');
    if (stepping && !player.grounded && player.vy<=0) {
      const floor = Soil.followGround(collides,player,Math.min(.15,.06+distance));
      if (floor !== null) {
        player.y = floor;
        player.grounded = true;
        player.vy = 0;
      }
    }
    // Smooth only the view. Collision, saved pose and the server's aim use the real feet.
    if (stepping && player.grounded) eyeOffset += startY-player.y;
    eyeOffset = THREE.MathUtils.clamp(eyeOffset*Math.exp(-dt*12),-.19,.12);
    const walking = distance>0 && player.grounded;
    if (walking) stride += distance * 3.38;
    gait += ((walking ? Math.sin(stride) : 0)-gait)*(1-Math.exp(-dt*20));
    if (!collides(player.x, player.y, player.z)) Object.assign(lastClear, player);
    if (keys.has('ArrowLeft')) yaw += dt * 1.65;
    if (keys.has('ArrowRight')) yaw -= dt * 1.65;
    if (keys.has('ArrowUp')) pitch += dt * 1.45;
    if (keys.has('ArrowDown')) pitch -= dt * 1.45;
    return gait;
  }

  function orient(bob = 0) {
    pitch = THREE.MathUtils.clamp(pitch, -1.555, 1.5699);
    camera.rotation.set(pitch, yaw, 0);
    camera.position.set(player.x, player.y + 1.54 + eyeOffset + bob, player.z);
  }

  const aimOrigin = new THREE.Vector3();
  function aim(pickMinerals = true) {
    camera.getWorldDirection(ray);
    const start = aimOrigin.set(player.x, player.y + 1.54, player.z);
    const range = pickMinerals ? rules.shovelReach : 4.65;
    const ground = rules.traceGround(state.terrain, start, ray, range, Date.now()-serverOffset);
    if (pickMinerals) {
      const deposit = world.aimDeposit(start, ray, ground?.clearDistance ?? range);
      if (deposit) return deposit;
    }
    if (!ground) return null;

    if (ground.lava) return {point:new THREE.Vector3().copy(ground.point),direction:ray,kind:5,lava:true};
    const { density, bedrock } = state.terrain;
    const point = new THREE.Vector3().copy(ground.point);
    const {x, y, z} = point;
    const e = 0.07;
    const normal = new THREE.Vector3(density(x-e,y,z) - density(x+e,y,z),
      density(x,y-e,z) - density(x,y+e,z), density(x,y,z-e) - density(x,y,z+e)).normalize();
    if (!normal.lengthSq()) normal.copy(ray).negate();
    return { point, normal, direction: ray, kind: state.terrain.basaltAt(x,y,z) >= -.012 ? 4 : bedrock(x, y, z) > -0.025 ? 2 : state.terrain.rockAt(x,y,z) >= -.012 ? 3 : 1 };
  }

  function label(target) {
    if (!target) return '';
    if (target.deposit) {
      const { mineral, capsule, treasure } = target.deposit;
      if (target.deposit.kimberlite) return state.chisel ? t('extract') : t('needChisel');
      if (target.deposit.hazard !== undefined) return t('rust');
      if (treasure !== undefined) return t(rules.treasures[treasure].key);
      return capsule === undefined ? t(rules.minerals[mineral].key) : t('capsule',{name:capsuleName(capsule)});
    }
    if (target.lava) return t('lava');
    if (target.kind === 4) return t('cooled') + ' · ' + (state.chisel ? t('chisel') : t('needTools'));
    if (target.kind === 3) return t('rock') + ' · ' + (state.chisel ? t('chisel') : t('needTools'));
    return target.kind === 2 ? t('bedrock') : t('soil');
  }

  const incidents = [
    ['shell','arm'], ['mine','toss'], ['cell','ears'], ['core','teeth'], ['chargeBomb','legs'],
  ];
  function showBlast(result) {
    if (blastAck === result.hazardId) return;
    blastAck = result.hazardId;
    resetAtSurface();
    orient();
    if (result.lava) {
      heat.hotSince = undefined;
      ui.hud.classList.remove('burning');
      ui['lava-warning'].hidden = true;
      notify(t('lavaDeath'));
      ui.view.animate([{filter:'sepia(1) saturate(5)'},{filter:'none'}],{duration:700});
      drawHud();
      save();
      return;
    }
    const [item, injury] = incidents[result.index];
    const due = result.bill - result.paid;
    ui['blast-title'].textContent = t('dug',{item:t(item)});
    ui['blast-story'].textContent = t(injury) + ' ' + t('respawn');
    ui['blast-bill'].textContent = t('bill') + ' · ' + result.bill.toLocaleString(I18n.locale) + ' ₽';
    ui['blast-payment'].textContent = due ? t('paid',{paid:result.paid,due}) : t('settled');
    const card = ui['blast-report'];
    card.hidden = false;
    for (const effect of card.getAnimations()) effect.cancel();
    const fade = card.animate([{opacity:1},{opacity:0}],{delay:10500,duration:600});
    fade.onfinish = () => { card.hidden = true; };
    ui.view.animate([{filter:'sepia(1) brightness(1.7)'},{filter:'none'}],{duration:480});
    if (!muted && audio?.state === 'running') fieldEffects?.blast();
    drawHud();
    save();
  }

  async function dig(target) {
    if (!target || digPending || !canDig()) return;
    let result;
    const predicting = Coop.room && !coopOnline;
    const chip = rules.usesChisel(state,target);
    const stone = target.kind === 2 || target.kind === 3 || target.kind === 4;
    const soundLocally = Coop.room && !target.lava && !predicting && !target.deposit && (stone || state.charge > 0);
    if (Coop.room && !predicting) {
      digPending = true;
      if (soundLocally && !muted && audio?.state === 'running') {
        if (chip) fieldEffects?.chip();
        else if (stone) fieldEffects?.rock();
        else fieldEffects?.dig();
      }
      result = await roomAction('dig',{depositId:target.deposit?.id});
      digPending = false;
      if (!result) return;
    } else {
      result = rules.excavate(state, target, {predicting});
      if (predicting && ['dug','ore','treasure','capsule','queued'].includes(result.status)) {
        Coop.queueDig({type:'dig',depositId:target.deposit?.id,pose:positionForRoom()});
        hasPredictedDigs = true;
      }
    }
    const messages = { chisel:t('getTools'), lava:t('lava'), basalt:t('basalt') + ' · ' + t('needTools'), rock: t('rock') + ' · ' + t('needTools'), solid: t('hard'), charge: t('out'),
      full: t('packed') };
    if (!soundLocally && (result.status === 'rock' || result.status === 'basalt' || result.status === 'solid') &&
        !muted && audio?.state === 'running') fieldEffects?.rock();
    if (messages[result.status]) {
      notify(messages[result.status]);
      return;
    }
    if (!['dug','ore','treasure','capsule','blast'].includes(result.status)) return;
    if (!Coop.room || predicting) {
      if (result.area) world.updateGround(state.terrain, result.area);
      if (target.deposit) world.collectDeposit(target.deposit);
      if (result.lampsChanged) world.setLamps(state.placedLamps);
    }
    if (result.status === 'blast') {
      world.collectDeposit({id:result.hazardId});
      showBlast(result);
      return;
    }
    const position = result.point ? new THREE.Vector3().copy(result.point) : target.point;
    world.burst(position);
    if (!muted && audio?.state === 'running') {
      if (result.status === 'dug') {
        if (!soundLocally) chip ? fieldEffects?.chip() : fieldEffects?.dig();
      }
      else fieldEffects?.pick(result.status !== 'ore' || result.index >= 2);
    }
    if (!Coop.room) checkDiscoveries(state.discovered);
    const picked = result.picked ?? (result.status === 'ore' ? [result.index] : []);
    if (picked.length || result.overflow) {
      const counts = new Map();
      for (const index of picked) counts.set(index, (counts.get(index) ?? 0) + 1);
      const lines = [...counts].map(([index, count]) => '+' + count + ' · ' + t(rules.minerals[index].key));
      if (result.overflow) lines.push(t('overflow') + ' · ' + result.overflow);
      notify(lines.join('  /  '));
    }
    if (result.status === 'treasure') {
      const find = rules.treasures[result.index];
      notify('+1 · ' + t(find.key));
    }
    if (result.status === 'capsule') {
      notify(t('gotCapsule',{name:capsuleName(result.index)}));
    }
    drawHud();
    save();
  }

  let throwing = false;
  async function throwDynamite() {
    if (screen !== 'play' || throwing) return;
    if (!state.dynamite) return notify(t('getBomb',{price:rules.dynamitePrice}));
    if (Coop.room) {
      if (!coopOnline) return notify(t('wait'));
      throwing = true;
      const result = await roomAction('throw');
      throwing = false;
      if (result?.status !== 'ok') return notify(t('failedThrow'));
    } else {
      const flight = rules.throwDynamite(state,positionForRoom());
      flight.id = String(flight.started) + '-' + Math.random();
      state.flights.push(flight);
      save();
    }
    drawHud();
  }

  function explosionEffect(point) {
    const distance = camera.position.distanceTo(point);
    if (distance > 35) return;
    world.burst(point);
    world.burst(point);
    if (distance < 7) kick = Math.max(kick,.65);
    if (!muted && audio?.state === 'running') fieldEffects?.blast();
  }

  function updateThrows() {
    const now = Date.now();
    for (let i=state.flights.length-1;i>=0;i--) {
      const flight = state.flights[i];
      if (!rules.advanceThrow(state.terrain,flight,now) || Coop.room) continue;
      state.flights.splice(i,1);
      const {area,lampsChanged} = rules.detonate(state,flight);
      if (area) world.updateGround(state.terrain,area);
      if (lampsChanged) world.setLamps(state.placedLamps);
      explosionEffect(flight);
      save();
    }
    const countdown = ui['throw-timer'];
    const nearby = state.flights.find(item=>camera.position.distanceToSquared(item)<144);
    if (nearby) {
      const seconds = Math.max(0,rules.fuseMs-(now-nearby.started))/1000;
      const text = t('dynamite') + ' · ' + formatDepth.format(seconds) + ' ' + t('sec');
      if (countdown.textContent !== text) countdown.textContent = text;
    }
    if (countdown.hidden === !!nearby) countdown.hidden = !nearby;
    world.showThrows(state.flights,now);
  }

  async function installLamp() {
    if (!state.lamps) {
      notify(t('getLamp'));
      return;
    }
    const hit = aim(false);
    if (!hit?.normal || hit.point.y >= 0) {
      notify(t('aim'));
      return;
    }
    if (Coop.room) {
      const result = await roomAction('lamp');
      if (result?.status === 'ok') {
        sound(340, 0.2);
        notify(t('placed'));
      } else if (result) notify(t('another'));
      return;
    }
    if (!rules.mountLamp(state,hit.point,hit.direction)) {
      notify(t('another'));
      return;
    }
    world.addLamp(state.placedLamps.at(-1));
    sound(340, 0.2);
    notify(t('placed'));
    drawHud();
    save();
  }

  function startDigging() {
    digging = true;
    digRequested = true;
  }

  function swingAt(now) {
    const chip = rules.usesChisel(state,target);
    // A quick shovel swing cannot be redirected into a slow hammer strike.
    if (swing && swing.chip !== chip) swing = null;
    if (swing && now >= swing.ends) {
      if (digPending) return 1;
      swing = null;
      kick = 1;
      dig(target);
    }
    if (!swing && (digging || digRequested) && target && canDig()) {
      digRequested = false;
      swing = { chip, start: now, ends: now + (chip ? rules.chiselTime : rules.shovelTime(state)) * 1000 };
    }
    if (!target) digRequested = false;
    return swing ? (now - swing.start) / (swing.ends - swing.start) : 0;
  }

  function updateDetector(now) {
    const signal = rules.detectTreasure(state, camera.position, ray);
    if (!signal) lastDetectorPing = -Infinity;
    if (signal && !muted && audio?.state === 'running' &&
      now - lastDetectorPing >= rules.detectorInterval(signal.distance,signal.facing,signal.capsule) * 1000) {
      fieldEffects?.detectorPing(signal.strength,signal.capsule);
      lastDetectorPing = now;
    }
    return signal?.strength ?? 0;
  }

  // Only a nearby live flow starts the lesson. Pause its reading time during danger or menus.
  let lavaTipPending = false, lavaTipSeen = false, lavaTipLeft = 0, lavaTipFrame = 0;
  function updateLavaTip(nearby, hot) {
    if (lavaTipSeen && !lavaTipLeft) return;
    if (nearby && screen === 'play' && !document.hidden) lavaTipPending = true;
    if (!lavaTipPending) return;
    const tip = ui['lava-tip'];
    const busy = touch && innerHeight >= innerWidth &&
      (!ui['chat-preview'].hidden || performance.now() < noticeUntil || !ui['update-banner'].hidden);
    if (hot || busy || screen !== 'play' || document.hidden || !ui.discovery.hidden || !ui['blast-report'].hidden) {
      tip.hidden = true;
      lavaTipFrame = 0;
      return;
    }
    if (!lavaTipSeen) {
      lavaTipSeen = true;
      const key = 'depth-signal-lava-tip:' + (coopPlayer ?? 'solo');
      try {
        if (localStorage.getItem(key)) return;
        localStorage.setItem(key,'1');
      } catch { /* Keep the in-memory flag when storage is disabled. */ }
      lavaTipLeft = 9000;
    }
    if (tip.hidden) {
      ui['lava-tip-text'].textContent = state.chisel
        ? t('chip')
        : t('toolTip',{price:rules.chiselPrice});
    }
    const now = performance.now();
    if (lavaTipFrame) lavaTipLeft = Math.max(0,lavaTipLeft - (now-lavaTipFrame));
    lavaTipFrame = now;
    tip.hidden = !lavaTipLeft;
    if (lavaTipLeft < 450) tip.style.opacity = lavaTipLeft / 450;
  }

  function updateLava() {
    const terrain = state.terrain, now = Date.now()-serverOffset;
    const warning = ui['lava-warning'];
    const hot = terrain.lava.active.size > 0 && terrain.lava.contact(player,now,1.55);
    if (hot !== (heat.hotSince !== undefined)) ui.hud.classList.toggle('burning',hot);
    const dead = rules.lavaExposure(heat,hot,now);
    let left = 0;
    if (dead && !Coop.room) {
      rules.lavaDeath(state);
      showBlast({lava:true,hazardId:-now});
    } else {
      for (const f of terrain.lava.active.values()) {
        if (hot || Math.hypot(player.x-f.x,player.y-f.y,player.z-f.z)<5 ||
            f.cells.some(p=>Math.hypot(player.x-p.x,player.y-p.y,player.z-p.z)<4))
          left = Math.max(left,Math.ceil((f.started+10000-now)/1000));
      }
      warning.hidden = !left;
      if (left) {
        const message = hot ? t('burn') + '\n' + t('death') + ' ' +
          Math.max(0,Math.ceil((3000-(now-(heat.hotSince ?? now)))/1000)) + ' ' + t('sec') :
          t('cool') + ' ' + Math.min(10,left) + ' ' + t('sec');
        if (warning.textContent !== message) warning.textContent = message;
      }
    }
    updateLavaTip(left > 0,hot);
    if (!Coop.room) for (const cut of terrain.coolLava(now)) {
      world.updateGround(terrain,Soil.bounds(cut,.22));
      save();
    }
    world.showLava(terrain.lava.active,now);
  }

  function tick(now) {
    const dt = Math.min(0.045, (now - previousTime) / 1000);
    previousTime = now;
    updateThrows();
    updateLava();
    const minute = world.updateDaylight(dayStartedAt === null ? 0 : Math.max(0,now-dayStartedAt));
    if (minute !== minuteOnHud) {
      minuteOnHud = minute;
      const hours = String(Math.floor(minute / 60)).padStart(2, '0');
      const minutes = String(minute % 60).padStart(2, '0');
      ui['field-clock'].textContent = hours + ':' + minutes;
    }
    let sway = 0;
    let progress = 0;
    let targetLit = false;
    let detectorStrength = 0;
    if (screen === 'intro') {
      camera.position.set(-7.9, 3.45, 9.6);
      camera.rotation.set(-0.15, -0.92, 0);
    }
    if (screen === 'play') {
      sway = move(dt);
      orient(sway * 0.012);
      if (Coop.room) Coop.pose(positionForRoom());
      target = aim();
      detectorStrength = updateDetector(now);
      progress = swingAt(now);
      targetLit = !!target && (target.lava || world.isLit(target.point));
      ui.target.textContent = targetLit ? label(target) : '';
      ui.cut.hidden = !swing;
      if (swing) ui.cut.firstElementChild.style.width = progress * 100 + '%';
      if (discoveries.length || !ui.discovery.hidden) showDiscovery(now);
      ui.notice.hidden = now > noticeUntil;
      if (!victorySeen && missionComplete() && player.grounded && !digPending && !document.hidden &&
          heat.hotSince === undefined && ui['blast-report'].hidden && (!Coop.room || coopOnline)) {
        try { victorySeen = localStorage.getItem(victoryKey()) === '1'; } catch {}
        if (!victorySeen) showResults();
      }
      if (now - lastHud >= 100) {
        drawHud();
        lastHud = now;
        const previous = state.position;
        if (now - lastSaved > 1200 && (!previous ||
          Math.hypot(player.x - previous.x, player.y - previous.y, player.z - previous.z) > 0.10)) save();
      }
    }
    world.render({ dt, progress, chisel: rules.usesChisel(state,target), detectorStrength, targetLit, toolLevel: state.levels.radius, target: screen === 'play' ? target : null, tool: screen === 'play', sway, kick });
    kick = Math.max(0, kick - dt * 5.5);
    requestAnimationFrame(tick);
  }

  ui.play.addEventListener('click', enterRoom);
  ui.resume.addEventListener('click', begin);
  ui['close-shop'].addEventListener('click', begin);
  ui['close-bag'].addEventListener('click', begin);
  ui['open-bag'].addEventListener('click', openBag);
  function bindShopButton(id, type, local) {
    ui[id].addEventListener('click', async () => {
      pendingShopButtons.add(id);
      ui[id].disabled = true;
      try {
        if (await purchase(type,local)) save();
      } finally {
        pendingShopButtons.delete(id);
        drawShop();
      }
    });
  }

  bindShopButton('recharge','recharge',() => rules.recharge(state,true));
  bindShopButton('buy-chisel','buy-chisel',() => rules.buyChisel(state));
  bindShopButton('buy-dynamite','buy-dynamite',() => rules.buyDynamite(state));
  ui['throw-dynamite'].addEventListener('click',throwDynamite);
  bindShopButton('buy-lamp','buy-lamp',() => rules.buyLamp(state));
  bindShopButton('sell-treasures','sell-treasures',() => rules.exchangeTreasures(state)>0);
  bindShopButton('sell','sell',() => rules.exchange(state)>0);

  ui.continue.addEventListener('click', begin);
  ui.sound.addEventListener('click', () => {
    muted = !muted;
    ui.sound.setAttribute('aria-pressed', String(muted));
    ui.sound.textContent = muted ? t('soundOff') : t('soundOn');
    if (!muted) initAudio();
    else fieldEffects?.thrust(0);
  });

  function missionComplete() {
    return state.won && !hasPredictedDigs;
  }

  function victoryKey() {
    return 'depth-signal-victory:' + (Coop.room ? Coop.room + ':' + coopPlayer : 'solo:' + state.seed);
  }

  function showResults() {
    if (!missionComplete()) return;
    const count = value => value.toLocaleString(I18n.locale);
    state.record = Math.max(state.record, -player.y);
    ui['result-depth'].textContent = formatDepth.format(state.record) + ' ' + t('meters');
    ui['result-digs'].textContent = count(state.digCount);
    ui['result-ores'].textContent = count(state.mineralsMined);
    for (const id of ['result-digs','result-ores']) ui[id].parentElement.hidden = state.partialStats && !state.digCount;
    for (const id of ['result-note','result-discoveries','result-total']) ui[id].hidden = !state.partialStats;
    if (state.partialStats) {
      // Early shovel cuts predate the shovel flag. Ignore blasts, cooled lava and migrated cells.
      const total = state.terrain.cuts.filter(c => !c.blast && c.crust === undefined && !c.legacy).length;
      ui['result-total'].querySelector('dd').textContent = count(total);
      ui['result-discoveries'].querySelector('dd').textContent = count(state.discovered.length);
    }
    if (!victorySeen) sound(530, 0.6);
    victorySeen = true;
    try { localStorage.setItem(victoryKey(), '1'); } catch {}
    show('ending');
  }

  ui.results.addEventListener('click', showResults);

  function drawRescue() {
    const offline = Coop.room && !coopOnline;
    ui['rescue-confirm'].disabled = rescuePending || offline;
    ui['rescue-cancel'].disabled = rescuePending && !offline;
    ui['rescue-status'].hidden = !offline && !rescuePending;
    ui['rescue-status'].textContent = offline ? t('waiting') : t('returning');
  }

  ui.rescue.addEventListener('click', () => {
    ui['reset-confirm'].hidden = true;
    show('evacuation');
    drawRescue();
    ui['rescue-cancel'].focus();
  });
  ui['rescue-cancel'].addEventListener('click', () => show('pause'));
  ui['rescue-confirm'].addEventListener('click', async () => {
    if (rescuePending || (Coop.room && !coopOnline)) return;
    if (Coop.room) {
      rescuePending = true;
      drawRescue();
      const result = await roomAction('rescue');
      // A lost reply is resolved by the authoritative position on reconnect.
      if (!result && !coopOnline) return;
      rescuePending = false;
      if (result?.status !== 'ok') {
        drawRescue();
        ui['rescue-status'].hidden = false;
        ui['rescue-status'].textContent = t('failedReturn');
        return;
      }
    } else {
      rules.rescue(state);
    }
    resetAtSurface();
    begin();
    notify(t('returned'));
  });

  function resetAtSurface() {
    digging = digRequested = false;
    swing = null;
    eyeOffset = gait = 0;
    keys.clear();
    resetStick();
    Object.assign(player, spawn, {grounded: false});
    Object.assign(lastClear, player);
    yaw = spawn.yaw;
    pitch = spawn.pitch;
    target = null;
  }

  ui.reset.addEventListener('click', () => {
    ui['reset-confirm'].hidden = false;
    ui['reset-no'].focus();
  });
  ui['reset-no'].addEventListener('click', () => {
    ui['reset-confirm'].hidden = true;
    ui.reset.focus();
  });
  ui['reset-yes'].addEventListener('click', () => {
    blastAck = undefined;
    ui['blast-report'].hidden = true;
    victorySeen = false;
    try { localStorage.removeItem(victoryKey()); } catch {}
    state = rules.createGame(state.seed);
    knownMinerals = new Set();
    discoveries.length = discoveryUntil = 0;
    ui.discovery.hidden = true;
    dayStartedAt = null;
    world.updateGround(state.terrain);
    world.setLamps(state.placedLamps);
    ui['reset-confirm'].hidden = true;
    ui.play.textContent = t('play');
    target = null;
    noticeUntil = 0;
    Object.assign(player, spawn, { vy: 0, grounded: false });
    Object.assign(lastClear, spawn);
    yaw = 0;
    pitch = -0.385;
    save();
    show('intro');
    ui.play.focus();
  });

  let unread = 0;
  let lastChatSeq = 0;
  const chatInput = ui['chat-input'];
  const chatLog = ui['chat-log'];
  const preview = ui['chat-preview'];

  function receiveChat(message, history = false) {
    if (message.type === 'chatError') {
      ui['chat-status'].textContent = I18n.error(message.error);
      ui['chat-status'].hidden = false;
      return;
    }
    if (message.seq !== undefined) {
      if (message.seq <= lastChatSeq) return;
      lastChatSeq = message.seq;
    }
    const mine = message.from === coopPlayer;
    const atBottom = chatLog.scrollHeight - chatLog.scrollTop - chatLog.clientHeight < 32;
    const row = document.createElement('div');
    const name = document.createElement('b');
    name.textContent = mine ? t('you') + ' (' + message.name + ')' : message.name;
    if (mine) {
      name.className = 'chat-self';
      name.dataset.name = message.name;
    }
    row.append(name,document.createTextNode('  ' + message.text));
    chatLog.append(row);
    if (chatLog.childElementCount > 50) chatLog.firstElementChild.remove();
    if (mine || atBottom) chatLog.scrollTop = chatLog.scrollHeight;
    if (history) return;
    const recent = document.createElement('div');
    recent.className = 'chat-new';
    const line = row.cloneNode(true);
    line.className = 'chat-line';
    if (mine) line.firstElementChild.textContent = t('you');
    recent.append(line);
    preview.append(recent);
    if (preview.childElementCount > 3) preview.firstElementChild.remove();
    preview.hidden = false;
    const fade = recent.animate([{opacity:1}, {opacity:0}], {
      delay:5000, duration:600, easing:'ease-out', fill:'forwards',
    });
    fade.onfinish = () => {
      recent.remove();
      preview.hidden = !preview.childElementCount;
    };
    if (mine || screen === 'chat') return;
    ui['chat-count'].textContent = ++unread > 99 ? '99+' : String(unread);
    ui['chat-count'].hidden = false;
  }

  function openChat() {
    if (!Coop.room || screen !== 'play') return;
    show('chat');
    unread = 0;
    ui['chat-count'].hidden = true;
    chatLog.scrollTop = chatLog.scrollHeight;
    chatInput.focus({preventScroll:true});
  }

  function closeChat() {
    chatInput.blur();
    if (canDig()) begin();
    else show('pause');
  }

  ui['open-chat'].addEventListener('click',openChat);
  ui['close-chat'].addEventListener('click',closeChat);
  ui['chat-form'].addEventListener('submit', event => {
    event.preventDefault();
    const text = chatInput.value.trim();
    if (!text || screen !== 'chat') return;
    if (Coop.chat(text)) {
      chatInput.value = '';
      ui['chat-status'].hidden = true;
    } else {
      ui['chat-status'].textContent = t('retry');
      ui['chat-status'].hidden = false;
    }
    chatInput.focus({preventScroll:true});
  });

  const movement = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
  document.addEventListener('keydown', event => {
    const escape = event.key === 'Escape' || event.code === 'Escape';
    if (escape && (event.repeat || event.isComposing)) return;
    if (screen === 'chat') {
      if (escape) {
        event.preventDefault();
        // Reacquiring pointer lock while Esc is down can immediately trigger pause.
        chatEscapeDown = true;
      }
      return;
    }
    if (screen === 'play' && Coop.room && event.key === 'Enter' && !event.repeat) {
      event.preventDefault();
      openChat();
      return;
    }
    if (event.code === 'Tab' && !event.repeat && (screen === 'play' || screen === 'inventory')) {
      event.preventDefault();
      if (screen === 'play') openBag();
      else begin();
      return;
    }
    if (escape) {
      if (screen === 'play') show('pause');
      else if (screen === 'shop' || screen === 'inventory') show('pause');
      else if (screen === 'evacuation' && !rescuePending) show('pause');
      return;
    }
    if (screen !== 'play') return;
    const code = event.code;
    if (movement.has(code)) {
      event.preventDefault();
      keys.add(code);
    }
    if (event.repeat) return;
    if (code === 'KeyE') openStation();
    if (code === 'KeyR') notify(t('stuck'));
    if (code === 'ShiftLeft' || code === 'ShiftRight') {
      keys.add('Jetpack');
      if (!rules.jetpackStats(state).thrust) notify(t('getPack'));
    }
    if (code === 'KeyL') installLamp();
    if (code === 'KeyG') throwDynamite();
    if (code === 'KeyF') startDigging();
  });
  document.addEventListener('keyup', event => {
    if (chatEscapeDown && (event.key === 'Escape' || event.code === 'Escape')) {
      event.preventDefault();
      chatEscapeDown = false;
      if (screen === 'chat') closeChat();
      return;
    }
    keys.delete(event.code);
    if (event.code === 'ShiftLeft' || event.code === 'ShiftRight') keys.delete('Jetpack');
    if (event.code === 'KeyF') digging = false;
  });
  document.addEventListener('pointerlockchange', () => {
    if (document.pointerLockElement === ui.view) {
      if (screen !== 'play') document.exitPointerLock();
      else lockAcquired = true;
    } else if (lockAcquired && screen === 'play') {
      show('pause');
    }
  });
  document.addEventListener('pointerlockerror', () => { lockAcquired = false; });
  window.addEventListener('blur', () => {
    chatEscapeDown = false;
    if (screen === 'play') show('pause');
  });
  window.addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      save();
      if (screen === 'play') show('pause');
    }
  });

  ui.view.addEventListener('contextmenu', event => event.preventDefault());
  ui.view.addEventListener('pointerdown', event => {
    if (screen !== 'play') return;
    if (event.pointerType === 'touch' || (event.button === 2 && document.pointerLockElement !== ui.view)) {
      mouseDrag = { id: event.pointerId, x: event.clientX, y: event.clientY };
      ui.view.setPointerCapture(event.pointerId);
      return;
    }
    if (event.button === 0 && event.pointerType !== 'touch') startDigging();
  });
  document.addEventListener('pointermove', event => {
    if (screen !== 'play') return;
    if (document.pointerLockElement === ui.view) {
      yaw -= event.movementX * 0.0028;
      pitch -= event.movementY * 0.0028;
    } else if (event.pointerId === mouseDrag?.id) {
      yaw -= (event.clientX - mouseDrag.x) * 0.004;
      pitch -= (event.clientY - mouseDrag.y) * 0.004;
      mouseDrag.x = event.clientX;
      mouseDrag.y = event.clientY;
    }
  });
  function release(event) {
    if (event.pointerId === mouseDrag?.id) mouseDrag = null;
    if (event.pointerType !== 'touch' && event.button === 0) digging = false;
  }
  document.addEventListener('pointerup', release);
  document.addEventListener('pointercancel', release);

  function resetStick() {
    if (stick.id === null) return;
    Object.assign(stick,{id:null,x:0,y:0});
    ui.stick.firstElementChild.style.transform = '';
  }
  function steer(event) {
    if (event.pointerId !== stick.id) return;
    const dx = event.clientX - stick.cx, dy = event.clientY - stick.cy;
    const distance = Math.hypot(dx,dy);
    const scale = Math.min(1,Math.max(0,(distance-5)/(stick.radius-5))) / (distance || 1);
    stick.x = dx*scale;
    stick.y = dy*scale;
    ui.stick.firstElementChild.style.transform =
      'translate('+stick.x*stick.radius+'px,'+stick.y*stick.radius+'px)';
  }
  ui.stick.addEventListener('pointerdown',event=>{
    if (stick.id !== null || screen !== 'play') return;
    const rect = ui.stick.getBoundingClientRect();
    Object.assign(stick,{id:event.pointerId,cx:rect.left+rect.width/2,cy:rect.top+rect.height/2,radius:rect.width*.31});
    ui.stick.setPointerCapture(stick.id);
    steer(event);
  });
  ui.stick.addEventListener('pointermove',steer);
  ui.stick.addEventListener('lostpointercapture',event=>{
    if (stick.id === event.pointerId) resetStick();
  });

  function touchHold(button, start, stop) {
    let owner = null;
    button.addEventListener('pointerdown', event => {
      if (owner !== null || screen !== 'play') return;
      event.preventDefault();
      owner = event.pointerId;
      button.setPointerCapture(owner);
      start(event);
    });
    button.addEventListener('lostpointercapture', event=>{
      if (owner !== event.pointerId) return;
      owner = null;
      release(event);
      stop();
    });
  }
  touchHold(ui['touch-jump'], () => keys.add('Space'), () => keys.delete('Space'));
  touchHold(ui['touch-dig'], event => {
    if (!mouseDrag) mouseDrag = {id:event.pointerId,x:event.clientX,y:event.clientY};
    startDigging();
  }, () => { digging = false; });
  ui['touch-station'].addEventListener('click', openStation);
  ui['touch-lamp'].addEventListener('click', installLamp);
  touchHold(ui['touch-jetpack'], () => keys.add('Jetpack'), () => keys.delete('Jetpack'));
  ui['touch-pause'].addEventListener('click', () => show('pause'));

  function languageChanged() {
    formatDepth = depthFormatter();
    if (!world) return;
    world.updateSigns();
    previousSignals = rosterText = '';
    ui.sound.textContent = t(muted ? 'soundOff' : 'soundOn');
    const started = state.terrain.cuts.length || state.terrain.collected.size || state.position;
    ui.play.textContent = t(Coop.room ? 'enter' : started ? 'continue' : 'play');
    ui['room-history'].open = false;
    ui['room-history-list'].textContent = t('loading');
    ui['pause-link'].hidden = true;
    if (!coopOnline && !enteringRoom) ui['coop-status'].textContent = '';
    for (const name of chatLog.querySelectorAll('.chat-self')) name.textContent = t('you') + ' (' + name.dataset.name + ')';
    if (Coop.room && coopOnline) {
      roomPlayers(lastPlayers);
      roomPing(lastPing);
      ui['coop-status'].textContent = t('shared') + ' · ' + coopName;
    }
    if (screen === 'pause') drawHud();
  }

  if (Coop.room) {
    ui['open-chat'].hidden = false;
    ui.play.textContent = t('enter');
    ui['nickname-field'].hidden = false;
    try { ui.nickname.value = localStorage.getItem('depth-signal-nickname') ?? ''; } catch {}
    ui.nickname.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      enterRoom();
    });
    ui.reset.hidden = true;
    ui['copy-invite'].hidden = false;
    ui['pause-invite'].hidden = false;
    ui['exit-room'].hidden = false;
    ui['coop-status'].hidden = false;
    ui['pause'].querySelector('p').dataset.i18n = 'share';
    ui['pause'].querySelector('p').textContent = t('share');
  } else if (Coop.enabled) {
    ui['create-room'].hidden = false;
    ui['room-history'].hidden = false;
    ui['room-history-list'].textContent = t('loading');
    const refreshHistory = async () => {
      try {
        const rooms = await Coop.history();
        const links = rooms.map(({id, updatedAt, record, cuts}) => {
          const link = document.createElement('a');
          link.href = '?room=' + id;
          const date = new Date(updatedAt).toLocaleDateString(I18n.locale);
          link.textContent = t('shaft') + ' ' + id.slice(-5).toUpperCase() + ' · ' + date +
            ' · ' + formatDepth.format(record) + ' ' + t('meters') + ' · ' + t('cuts') + ' ' + cuts;
          return link;
        });
        ui['room-history-list'].replaceChildren(...links);
        if (!links.length) ui['room-history-list'].textContent = t('noMines');
      } catch {
        ui['room-history-list'].textContent = t('failedLoad');
      }
    };
    ui['room-history'].addEventListener('toggle', () => {
      if (ui['room-history'].open) refreshHistory();
    });
    ui['create-room'].addEventListener('click', async () => {
      ui['create-room'].disabled = true;
      try {
        await Coop.create();
      } catch (error) {
        ui['coop-status'].hidden = false;
        ui['coop-status'].textContent = I18n.error(error.message);
        ui['create-room'].disabled = false;
      }
    });
  }
  async function copyRoom(status) {
    status.hidden = false;
    try {
      await navigator.clipboard.writeText(location.href);
      status.textContent = t('copied');
    } catch {
      status.textContent = location.href;
    }
  }
  ui['copy-invite'].addEventListener('click', () => copyRoom(ui['coop-status']));
  ui['pause-invite'].addEventListener('click', () => copyRoom(ui['pause-link']));

  const updateBanner = ui['update-banner'];
  let announced = document.querySelector('meta[name="game-release"]').content;
  let checking = false;

  function newerRelease(version) {
    const current = announced.split('.').map(Number);
    const next = version.split('.').map(Number);
    for (let i = 0; i < Math.max(current.length,next.length); i++) {
      const diff = (next[i] ?? 0) - (current[i] ?? 0);
      if (diff) return diff > 0;
    }
    return false;
  }

  async function checkRelease() {
    if (checking || document.hidden || location.protocol === 'file:') return;
    checking = true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      // Read the published client, since the coop server may deploy at a different time.
      const response = await fetch('index.html?check=' + Date.now(), {cache:'no-store',signal:controller.signal});
      if (!response.ok) return;
      const html = await response.text();
      const version = html.match(/<meta name="game-release" content="(\d+(?:\.\d+)+)"/)?.[1];
      if (!version || !newerRelease(version) || document.hidden || enteringRoom || rescuePending ||
          digPending || (coopPlayer && !coopOnline)) return;
      announced = version;
      ui['update-version'].textContent = version;
      updateBanner.hidden = false;
    } catch {
      // An unavailable version check must not interrupt the game.
    } finally {
      clearTimeout(timeout);
      checking = false;
    }
  }

  ui['update-now'].addEventListener('click', () => {
    save();
    const url = new URL(location.href);
    url.searchParams.set('v', announced);
    location.replace(url.href);
  });
  ui['update-later'].addEventListener('click', () => { updateBanner.hidden = true; });
  document.addEventListener('visibilitychange', checkRelease);
  window.addEventListener('online', checkRelease);
  setInterval(checkRelease, 60000);
  checkRelease();

  requestAnimationFrame(tick);
})();
