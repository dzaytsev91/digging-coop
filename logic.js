'use strict';

const Excavation = (() => {
  const soil = typeof module === 'undefined' ? Soil : require('./terrain.js');
  const { size, edge, layers, minerals, treasureKinds: treasures, bandAtDepth, noise } = soil;
  const storageKey = 'depth-signal-v6';
  const legacyStorageKey = 'depth-signal-v1';
  const capsules = [
    { x: 0, depth: 18, z: 0, name: 'Эхо' },
    { x: 2, depth: 53, z: -2, name: 'Прилив' },
    { x: -3, depth: 104, z: 2, name: 'Маяк' },
  ];
  const formerCapsules = [{ x: 0, depth: 5, z: 0 }, { x: 2, depth: 14, z: -2 }, { x: -3, depth: 25, z: 2 }];
  const lampPrice = 8;
  const baseRechargePrice = 8;
  const spawn = { x: 0.5, y: 0.14, z: 4.7, yaw: 0, pitch: -0.385, vy: 0 };
  const shop = { x: 4.9, z: 2.1, counterX: 3.75, counterZ: 2.1 };
  const gravity = 16;
  const jetpackBurnRate = 1.3;
  const flight = [
    { thrust: 0, speed: 0, seconds: 0 },
    { thrust: 24, speed: 2.45, seconds: 2.8 },
    { thrust: 27, speed: 3.25, seconds: 4.8 },
    { thrust: 31, speed: 4.15, seconds: 7.5 },
    { thrust: 36, speed: 5.35, seconds: 8.6 },
    { thrust: 43, speed: 7, seconds: 10 },
  ].map(level => level.thrust ? {...level,thrust:gravity + (level.thrust-gravity) * 0.7} : level);
  const legacyCargo = ['copper', 'amethyst', 'opal'];
  const upgrades = {
    jetpack: { name: 'Реактивный ранец', costs: [80, 320, 1000, 2900, 6400], values: flight.map(level => level.speed), unit: 'м/с' },
    speed: { name: 'Скорость лопаты', costs: [72, 260, 800, 2400, 5600], values: [1, 0.94, 0.88, 0.82, 0.74, 0.65], unit: 'с/взмах' },
    radius: { name: 'Радиус лопаты', costs: [96, 350, 1050, 3100, 6900], values: [0.37, 0.42, 0.47, 0.52, 0.57, 0.75], unit: 'м' },
    battery: { name: 'Аккумулятор', costs: [72, 280, 880, 2700, 6100], values: [48, 65, 85, 110, 145, 190], unit: 'ед. заряда' },
    bag: { name: 'Рюкзак', costs: [64, 230, 700, 2100, 4900], values: [8, 12, 17, 24, 33, 45], unit: 'мест' },
  };

  function createGame(seed = Math.floor(Math.random() * 2 ** 31), sharedTerrain) {
    return {
      seed, discovered:[], chisel:false, dynamite:0, flights:[], terrain: sharedTerrain ?? soil.create(seed, capsules), credits: 0, debt: 0, cargo: minerals.map(() => 0), treasureCargo: treasures.map(() => 0),
      found: [false, false, false], levels: { jetpack: 0, speed: 0, radius: 0, battery: 0, bag: 0 },
      charge: upgrades.battery.values[0], position: null, fuel: 0, lamps: 0, placedLamps: [], record: 0, won: false,
      digCount: 0, mineralsMined: 0, partialStats: false,
    };
  }

  const capacity = (state, item) => upgrades[item].values[state.levels[item]];
  const cargoCount = state => state.cargo.reduce((sum, amount) => sum + amount, 0);
  const cargoValue = state => state.cargo.reduce((sum, amount, index) => sum + amount * minerals[index].value, 0);

  const treasureValue = state => state.treasureCargo.reduce((sum, amount, index) => sum + amount * treasures[index].value, 0);

  const capsuleRange = 6.072;
  const artifactRange = 5.4648;
  const shovelReach = 3.21425;

  function traceGround(terrain, origin, direction, range, now=Date.now()) {
    const hot = terrain.lava?.active.size ? terrain.lava.ray(origin,direction,range,now) : Infinity;
    range = Math.min(range,hot);
    const {x,y,z} = origin;
    const solidAt = distance => terrain.density(
      x + direction.x * distance, y + direction.y * distance, z + direction.z * distance,
    ) > 0;
    for (let previous = 0; previous < range;) {
      const distance = Math.min(previous + 0.04, range);
      if (solidAt(distance)) {
        let low = previous;
        let high = distance;
        for (let step = 0; step < 6; step++) {
          const middle = (low + high) / 2;
          if (solidAt(middle)) high = middle;
          else low = middle;
        }
        const point = {x:x + direction.x * high,y:y + direction.y * high,z:z + direction.z * high};
        return { point, distance: high, clearDistance: low };
      }
      previous = distance;
    }
    if (Number.isFinite(hot)) return {lava:true,distance:hot,clearDistance:hot,
      point:{x:x+direction.x*hot,y:y+direction.y*hot,z:z+direction.z*hot}};
    return null;
  }

  function detectTreasure(state, origin, aim) {
    let nearest = null;
    let distance = capsuleRange;
    for (const find of state.terrain.detectorTargets) {
      if (state.terrain.collected.has(find.id)) continue;
      const measured = Math.hypot(find.x - origin.x, find.y - origin.y, find.z - origin.z);
      if (measured >= distance || (find.capsule === undefined && measured >= artifactRange)) continue;
      nearest = find;
      distance = measured;
    }
    if (!nearest) return null;
    const dx = nearest.x - origin.x, dy = nearest.y - origin.y, dz = nearest.z - origin.z;
    const facing = distance > 0.001 ? (dx * aim.x + dy * aim.y + dz * aim.z) / distance : 1;
    const aimStrength = Math.max(0, Math.min(1, (facing + 0.15) / 1.15));
    const capsule = nearest.capsule !== undefined;
    const closeness = 1 - distance / (capsule ? capsuleRange : artifactRange);
    const strength = Math.round(100 * (0.12 + closeness * 0.35 + aimStrength * (0.38 + closeness * 0.15)));
    return { distance, strength, facing, capsule };
  }

  function detectorInterval(distance, facing = 1, capsule = false) {
    const detectorRange = capsule ? capsuleRange : artifactRange;
    const range = Math.max(0, Math.min(detectorRange, distance)) / detectorRange;
    const offTarget = Math.sqrt((1 - Math.max(-1, Math.min(1, facing))) / 2);
    return 0.16 + 0.94 * range ** 1.08 + 0.9 * offTarget;
  }

  function blast(state, item) {
    state.terrain.collect(item.id);
    state.cargo.fill(0);
    state.treasureCargo.fill(0);
    state.lamps = 0;
    state.dynamite = 0;
    state.position = {...spawn};
    const bill = 50 + Math.floor(Math.random() * 151);
    const paid = Math.min(state.credits,bill);
    state.credits -= paid;
    state.debt += bill - paid;
    return {status:'blast', hazardId:item.id, index:item.hazard, bill, paid};
  }

  function lavaExposure(actor,hot,now) {
    if (!hot) { actor.hotSince = undefined; return false; }
    actor.hotSince ??= now;
    return now-actor.hotSince >= 3000;
  }

  function lavaDeath(state) {
    state.cargo.fill(0);
    state.treasureCargo.fill(0);
    state.position = {...spawn};
  }

  const chiselPrice = 180, chiselTime = 1.6, chipRadius = .17;
  function buyChisel(state) {
    if (state.chisel || state.credits < chiselPrice) return false;
    state.credits -= chiselPrice;
    state.chisel = true;
    return true;
  }

  function usesChisel(state,target) {
    if (!state.chisel || !target || target.lava) return false;
    if (target.deposit) return !!target.deposit.kimberlite;
    if (!target.point) return false;
    if (target.kind !== undefined) return target.kind === 3 || target.kind === 4;
    const {x,y,z} = target.point, t = state.terrain;
    return t.bedrock(x,y,z) < -.025 && (t.basaltAt(x,y,z) >= -.012 || t.rockAt(x,y,z) >= -.012);
  }

  function excavate(state, target, {predicting = false} = {}) {
    const terrain = state.terrain;
    const { deposit, point, direction } = target;
    if (deposit && (terrain.collected.has(deposit.id) || !terrain.isExposed(deposit))) return { status: 'empty' };
    if (target.lava || ((deposit || point) && terrain.lava.contact(deposit || point,Date.now()))) return {status:'lava'};
    const chipping = usesChisel(state,target);
    if (deposit?.kimberlite && !chipping) return {status:'chisel'};
    if (!chipping && point && !deposit && terrain.basaltAt(point.x,point.y,point.z)>=-.012) return {status:'basalt'};
    if (point && terrain.bedrock(point.x, point.y, point.z) >= -0.025 && !deposit) return { status: 'solid' };
    if (!chipping && !deposit && point && terrain.rockAt(point.x,point.y,point.z) >= -.012) return {status:'rock'};
    if (!chipping && !state.charge) return { status: 'charge' };

    if (!deposit && (!point || !direction)) return { status: 'empty' };
    let slots = capacity(state, 'bag') - cargoCount(state);
    if ((chipping || deposit?.mineral !== undefined) && !slots) return { status: 'full' };
    if (!chipping) state.charge--;
    if (deposit) {
      if (deposit.hazard !== undefined) {
        return predicting ? {status:'queued'} : blast(state, deposit);
      }
      terrain.collect(deposit.id);
      if (deposit.capsule !== undefined) {
        const index = deposit.capsule;
        state.found[index] = true;
        state.won = state.found.every(Boolean);
        return { status: 'capsule', index };
      }
      if (deposit.treasure !== undefined) {
        const index = deposit.treasure;
        state.treasureCargo[index]++;
        return { status: 'treasure', index };
      }
    }

    const radius = chipping ? chipRadius : shovelRadius(state);
    const inset = radius * 0.33;
    const edit = deposit ? {x:deposit.x, y:deposit.y, z:deposit.z, radius} : {
      x: point.x + direction.x * inset,
      y: point.y + direction.y * inset,
      z: point.z + direction.z * inset,
      radius,
    };
    if (chipping) edit.chisel = true;
    else edit.shovel = true;
    edit.strata = true;
    const picked = [];
    let overflow = 0;
    function takeOre(ore) {
      if (slots <= 0) {
        overflow++;
        return;
      }
      slots--;
      state.cargo[ore.mineral]++;
      picked.push(ore.mineral);
    }
    // Reserve the aimed mineral first. Only the live strike awards loose ore, never a replay.
    if (deposit) takeOre(deposit);
    // Only a live strike that uncovers the centre can trigger a buried item.
    // Rebuilding saved cuts and predicting offline digs never charge a player.
    const buried = !predicting && terrain.hazards.find(item => !terrain.collected.has(item.id) &&
      Math.hypot(item.x-edit.x,item.y-edit.y,item.z-edit.z) <= radius+.24 &&
      terrain.density(item.x,item.y,item.z) > 0);
    const area = terrain.excavate(edit, takeOre);
    state.digCount++;
    state.mineralsMined += picked.length;
    const lampsChanged = removeUnsupportedLamps(state);
    if (buried && terrain.density(buried.x,buried.y,buried.z) <= 0) {
      return {...blast(state,buried),area,lampsChanged};
    }
    for (const index of picked) {
      const key = minerals[index].key;
      if (!state.discovered.includes(key)) state.discovered.push(key);
    }
    return { status: deposit ? 'ore' : 'dug', index: deposit?.mineral, area, lampsChanged, picked, overflow };
  }

  function shovelRadius(state) {
    return capacity(state, 'radius');
  }

  const jetpackStats = (state, level = state.levels.jetpack) => flight[level];

  function shovelTime(state) {
    return capacity(state, 'speed');
  }

  function buyLamp(state) {
    if (state.credits < lampPrice) return false;
    state.credits -= lampPrice;
    state.lamps++;
    return true;
  }

  function lampAnchor(terrain, point) {
    for (const axis of ['x','y','z']) {
      for (const offset of [-0.38,0.38]) {
        const anchor = {...point,[axis]:point[axis]+offset};
        if (terrain.density(anchor.x,anchor.y,anchor.z) > 0.025) return anchor;
      }
    }
    return null;
  }

  function removeUnsupportedLamps(state) {
    let removed = false;
    for (let index=state.placedLamps.length-1;index>=0;index--) {
      const lamp = state.placedLamps[index];
      const anchor = lamp.anchor ?? lampAnchor(state.terrain,lamp);
      if (anchor && state.terrain.density(anchor.x,anchor.y,anchor.z) > 0.025) continue;
      state.placedLamps.splice(index,1);
      removed = true;
    }
    return removed;
  }

  const dynamitePrice = 50;
  const fuseMs = 3000;
  const blastRadius = 1.5;
  function buyDynamite(state) {
    if (state.credits < dynamitePrice) return false;
    state.credits -= dynamitePrice;
    state.dynamite++;
    return true;
  }

  function throwDynamite(state, pose, started = Date.now()) {
    if (!state.dynamite) return null;
    state.dynamite--;
    const speed = 7, horizontal = 1.495 * speed * Math.cos(pose.pitch);
    return {started, step:0, x:pose.x, y:pose.y+1.54, z:pose.z,
      vx:-Math.sin(pose.yaw)*horizontal, vy:speed*Math.sin(pose.pitch), vz:-Math.cos(pose.yaw)*horizontal};
  }

  // Fixed simulation steps keep the flight independent of frame rate and network latency.
  function advanceThrow(terrain, ball, now) {
    const elapsed = Math.min(fuseMs,now-ball.started);
    const end = Math.floor(elapsed*120/1000);
    const density = (x,y,z) => Math.abs(x)>edge || Math.abs(z)>edge ? -y : terrain.density(x,y,z);
    // Discontinuous density at a cut edge should not override the local slope.
    const gradient = (a,b,center) => Math.abs(a-b)<.1 ? a-b :
      2*(Math.abs(a-center)<Math.abs(b-center) ? a-center : center-b);
    while (ball.step < end) {
      ball.step++;
      ball.vy -= gravity/120;
      const steps = Math.min(16,Math.max(1,Math.ceil(Math.hypot(ball.vx,ball.vy,ball.vz)/6)));
      const dt = 1/(120*steps);
      for (let i=0; i<steps; i++) {
        const x=ball.x+ball.vx*dt, y=ball.y+ball.vy*dt, z=ball.z+ball.vz*dt;
        const foot = y-.055;
        const bottom = density(x,foot,z);
        const top = ball.vy>0 ? density(x,y+.055,z) : -Infinity;
        if (Math.max(bottom,top)<=0) {
          ball.x=x; ball.y=y; ball.z=z;
          continue;
        }
        // Remove only the inward component. Gravity keeps pulling along the slope.
        const h = top>bottom ? y+.055 : foot;
        const e = .035, penetration = Math.max(bottom,top);
        let nx = gradient(density(x-e,h,z),density(x+e,h,z),penetration);
        let ny = gradient(density(x,h-e,z),density(x,h+e,z),penetration);
        let nz = gradient(density(x,h,z-e),density(x,h,z+e),penetration);
        const length = Math.hypot(nx,ny,nz);
        if (length<1e-6) {
          ball.vx=ball.vy=ball.vz=0;
          break;
        }
        nx/=length; ny/=length; nz/=length;
        const inward = Math.min(0,ball.vx*nx+ball.vy*ny+ball.vz*nz);
        ball.vx-=nx*inward; ball.vy-=ny*inward; ball.vz-=nz*inward;
        const speed = Math.hypot(ball.vx,ball.vy,ball.vz);
        const friction = Math.max(0,1-(.24*Math.max(0,ny)*-inward)/Math.max(speed,1e-6));
        const drag = friction / (1 + 4*Math.max(0,ny)*dt);
        ball.vx*=drag; ball.vy*=drag; ball.vz*=drag;
        // Keep a small clearance on curved surfaces and retry gravity next step.
        const push = Math.min(.055,penetration*2*e/length+.0001);
        const px=x+nx*push, py=y+ny*push, pz=z+nz*push;
        if (density(px,h+ny*push,pz)<=0) {
          ball.x=px; ball.y=py; ball.z=pz;
        } else {
          // A sharp lip can invalidate the tangent. Keep moving along its free axes.
          if (density(x,ball.y+h-y,ball.z)<=0) ball.x=x;
          if (density(ball.x,ball.y+h-y,z)<=0) ball.z=z;
          if (density(ball.x,h,ball.z)<=0) ball.y=y;
        }
      }
    }
    return elapsed >= fuseMs;
  }

  function detonate(state, {x,y,z}) {
    const terrain = state.terrain;
    if (y > blastRadius || terrain.bedrock(x,y,z) > blastRadius) return {};
    if (terrain.lava.contact({x,y,z},Date.now())) return {};
    const cut = {x,y,z,radius:blastRadius,blast:true};
    const area = terrain.excavate(cut);
    return {area,cut,lampsChanged:removeUnsupportedLamps(state)};
  }

  function mountLamp(state, hit, direction) {
    if (!state.lamps || hit.y >= 0 || state.terrain.lava.contact(hit,Date.now())) return false;
    const along = distance => ({
      x:hit.x+direction.x*distance,y:hit.y+direction.y*distance,z:hit.z+direction.z*distance,
    });
    const point = direction ? along(-0.18) : {x:hit.x,y:hit.y,z:hit.z};
    const anchor = direction ? along(0.13) : lampAnchor(state.terrain,point);
    if (!anchor || state.terrain.density(anchor.x,anchor.y,anchor.z) <= 0.025 ||
        state.terrain.density(point.x,point.y,point.z) > 0) return false;
    if (state.placedLamps.some(lamp => Math.hypot(lamp.x - point.x, lamp.y - point.y, lamp.z - point.z) < 0.75)) return false;
    state.lamps--;
    state.placedLamps.push({...point,anchor});
    return true;
  }

  function creditSale(state, value) {
    const repayment = Math.min(value, state.debt);
    state.debt -= repayment;
    state.credits += value - repayment;
    return value;
  }

  function exchange(state) {
    const value = cargoValue(state);
    state.cargo.fill(0);
    return creditSale(state, value);
  }

  function exchangeTreasures(state) {
    const value = treasureValue(state);
    state.treasureCargo.fill(0);
    return creditSale(state, value);
  }

  function rescue(state) {
    state.cargo.fill(0);
    state.treasureCargo.fill(0);
    state.charge = 0;
    state.position = {...spawn};
  }

  function fullRechargePrice(state, level = state.levels.battery) {
    const capacities = upgrades.battery.values;
    return Math.round(baseRechargePrice * capacities[level] / capacities[0]);
  }

  function rechargePrice(state) {
    const limit = capacity(state, 'battery');
    return Math.ceil(fullRechargePrice(state) * (limit - state.charge) / limit);
  }

  function recharge(state, allowDebt = false) {
    const limit = capacity(state, 'battery');
    if (state.charge >= limit) return false;
    const price = rechargePrice(state);
    const shortfall = Math.max(0, price - state.credits);
    if (shortfall && (!allowDebt || state.charge !== 0)) return false;
    state.credits -= price - shortfall;
    state.debt += shortfall;
    state.charge = limit;
    return true;
  }

  function buy(state, item, target) {
    if (!Object.hasOwn(upgrades,item)) return false;
    const level = state.levels[item];
    if (target !== undefined && target !== level + 1) return false;
    const cost = upgrades[item].costs[level];
    if (cost === undefined || state.credits < cost) return false;
    state.credits -= cost;
    state.levels[item] = level + 1;
    if (item === 'jetpack') state.fuel = jetpackStats(state).seconds;
    return true;
  }

  function serialize(state) {
    const { terrain, ...progress } = state;
    return { version: 7, oreVersion: 2, ...progress, cuts: terrain.cuts, collected: [...terrain.collected] };
  }

  function restore(data, sharedTerrain, {fromServer=false} = {}) {
    if (![1, 2, 3, 4, 5, 6, 7].includes(data?.version) || !Number.isInteger(data.seed)) return createGame();
    const migrateOre = !sharedTerrain && !fromServer && !data.oreVersion && (data.cuts?.length || data.removed?.length);
    const additions = migrateOre ? [] : undefined;
    const state = createGame(data.seed, migrateOre ? soil.create(data.seed,capsules,additions) : sharedTerrain);
    const bounded = (value, max) => Number.isInteger(value) ? Math.min(max, Math.max(0, value)) : 0;
    for (const item of Object.keys(upgrades)) state.levels[item] = bounded(data.levels?.[item], upgrades[item].costs.length);
    if (data.version < 5) {
      state.levels.speed = bounded(data.levels?.drill, 3);
      state.levels.radius = state.levels.speed;
    }
    const validId = id => Number.isInteger(id) && id >= 0 && id < 3 * size * size * layers;
    if (data.version === 1 && Array.isArray(data.removed)) {
      for (const id of new Set(data.removed.filter(id => validId(id) && id < size * size * layers))) state.terrain.migrate(id);
    }
    if (data.version >= 2) {
      if (Array.isArray(data.collected)) {
        for (const id of data.collected.filter(validId)) state.terrain.collect(id);
      }
      if (Array.isArray(data.cuts)) {
        for (const edit of data.cuts) {
          if (!edit || ![edit.x, edit.y, edit.z, edit.radius].every(Number.isFinite)) continue;
          const limit = edit.blast ? edge + blastRadius : edge;
          if (Math.abs(edit.x) > limit || Math.abs(edit.z) > limit || edit.y < -layers || edit.y > (edit.blast ? blastRadius : 1) ||
              (edit.chisel ? edit.radius !== chipRadius : edit.radius < 0.3) || edit.radius > (edit.crust !== undefined ? 2.1 : edit.blast ? blastRadius : 1.45)) continue;
          state.terrain.cut(edit);
        }
      }
    }
    // Server snapshots already include the collapsed cells. Leave the support
    // graph lazy until a local excavation actually needs it.
    if (!sharedTerrain && !fromServer) state.terrain.settle();
    if (data.version < 3) {
      const previousFinds = new Set((data.version === 1 ? data.removed : data.collected) || []);
      formerCapsules.forEach(({x, depth, z}, index) => {
        if (!previousFinds.has(state.terrain.idAt(x, depth, z)) && data.found?.[index] !== true) return;
        const moved = capsules[index];
        state.terrain.collect(state.terrain.idAt(moved.x, moved.depth, moved.z));
      });
    }
    // Never materialize new deposits in previously opened tunnels.
    if (additions) {
      for (const ore of additions) {
        if (state.terrain.isExposed(ore)) state.terrain.collect(ore.id);
      }
    }
    state.credits = bounded(data.credits, 1000000);
    state.treasureCargo = treasures.map((_, index) => bounded(data.treasureCargo?.[index], state.terrain.treasures.length));
    state.debt = bounded(data.debt, Number.MAX_SAFE_INTEGER);
    state.lamps = bounded(data.lamps, 125000);
    state.chisel = data.chisel === true;
    state.dynamite = bounded(data.dynamite, 1000000);
    if (!sharedTerrain && Array.isArray(data.flights)) {
      state.flights = data.flights.filter(b => b && ['x','y','z','vx','vy','vz','started','step'].every(k => Number.isFinite(b[k])) &&
        b.step >= 0 && b.step <= 360 && Math.abs(b.vy) <= 64 && typeof b.id === 'string').map(b => ({...b}));
    }
    if (Array.isArray(data.placedLamps)) {
      state.placedLamps = data.placedLamps.filter(point => point && [point.x, point.y, point.z].every(Number.isFinite) &&
        Math.abs(point.x) <= edge && Math.abs(point.z) <= edge && point.y >= -layers && point.y <= 1)
        .map(lamp => {
          const point = {x:lamp.x,y:lamp.y,z:lamp.z};
          const anchor = lamp.anchor;
          if (anchor && [anchor.x,anchor.y,anchor.z].every(Number.isFinite) &&
              Math.hypot(anchor.x-point.x,anchor.y-point.y,anchor.z-point.z) <= 0.4) {
            point.anchor = {x:anchor.x,y:anchor.y,z:anchor.z};
          } else {
            const support = lampAnchor(state.terrain,point);
            if (support) point.anchor = support;
          }
          return point;
        });
      removeUnsupportedLamps(state);
    }
    const position = data.position;
    if (position && [position.x, position.y, position.z, position.yaw, position.pitch].every(Number.isFinite) &&
        Math.abs(position.x) <= 23 && Math.abs(position.z) <= 23 && position.y >= -layers - 1 && position.y <= 256) {
      const vy = Number.isFinite(position.vy) ? Math.min(13, Math.max(-13, position.vy)) : undefined;
      state.position = {x: position.x, y: position.y, z: position.z, yaw: position.yaw, pitch: position.pitch};
      if (vy !== undefined) state.position.vy = vy;
    } else {
      state.position = soil.resumeNearExcavation(state.terrain);
    }
    const maximumFuel = jetpackStats(state).seconds;
    state.fuel = Number.isFinite(data.fuel) ? Math.min(maximumFuel, Math.max(0, data.fuel)) : maximumFuel;
    state.charge = bounded(data.charge, capacity(state, 'battery'));
    state.record = Number.isFinite(data.record) ? Math.max(0, Math.min(layers, data.record)) : 0;
    state.found = capsules.map(({x, depth, z}) => !state.terrain.depositAt(x, depth, z));
    state.won = state.found.every(Boolean);
    state.digCount = bounded(data.digCount, Number.MAX_SAFE_INTEGER);
    state.mineralsMined = bounded(data.mineralsMined, Number.MAX_SAFE_INTEGER);
    // Historical cuts have no owner and collected IDs include destroyed deposits.
    state.partialStats = data.partialStats === true || data.digCount == null || data.mineralsMined == null;
    let remaining = capacity(state, 'bag');
    state.cargo = minerals.map(({key}, index) => {
      const previousIndex = data.version < 4 ? legacyCargo.indexOf(key) : index;
      const amount = bounded(data.cargo?.[previousIndex], remaining);
      if (amount || (Array.isArray(data.discovered) && data.discovered.includes(key))) state.discovered.push(key);
      remaining -= amount;
      return amount;
    });
    return state;
  }

  return { chiselPrice, chiselTime, buyChisel, usesChisel, lavaExposure, lavaDeath, dynamitePrice, fuseMs, buyDynamite, throwDynamite, advanceThrow, detonate, edge, layers, storageKey, legacyStorageKey, capsules, minerals, treasures, bandAtDepth, upgrades, shop, spawn, noise, createGame, rescue,
    capacity, cargoCount, cargoValue, treasureValue, detectTreasure, detectorInterval, shovelReach, traceGround, shovelRadius, shovelTime, jetpackStats, gravity, jetpackBurnRate, excavate, exchange, exchangeTreasures, recharge, rechargePrice, fullRechargePrice, buy, lampPrice, buyLamp, mountLamp, serialize, restore };
})();

if (typeof module !== 'undefined') module.exports = Excavation;
