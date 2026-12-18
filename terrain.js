'use strict';

const Soil = (() => {
  const lavaFactory = typeof module === 'undefined' ? makeLava : require('./lava.js');
  const size = 26;
  const edge = size / 2;
  const layers = 113;
  const chunkSize = 2;
  const supportStep = 0.25;
  const supportWidth = size / supportStep;
  const supportDepth = layers / supportStep;
  const supportLayer = supportWidth ** 2;
  const supportId = (x,y,z) => x + supportWidth*z + supportLayer*y;

  // Older saves store 25 cm cells. New collapses use the exact sample grid of the mesh.
  const grid = 8;
  const width = size * grid + 1;
  const bottom = layers * grid;
  const fineBase = supportLayer * supportDepth;
  const cellLimit = fineBase + width * width * (bottom + 1);
  const fineId = (column, depth) => fineBase + column * (bottom + 1) + depth;

  function supportCenter(id) {
    if (id >= fineBase) {
      const column = Math.floor((id - fineBase) / (bottom + 1));
      return {
        x: (column % width) / grid - edge,
        y: -((id - fineBase) % (bottom + 1)) / grid,
        z: Math.floor(column / width) / grid - edge,
      };
    }
    return {
      x: (id % supportWidth + 0.5) * supportStep - edge,
      y: -(Math.floor(id/supportLayer) + 0.5) * supportStep,
      z: (Math.floor(id/supportWidth) % supportWidth + 0.5) * supportStep - edge,
    };
  }

  // Store solid vertical runs only in columns touched by digging. An untouched
  // column reaches bedrock, as does the bottom run of every edited column.
  function supportGraph(density) {
    const columns = new Map();
    const neighbors = [-1, 1, -width, width];

    function update(area) {
      const first = Math.max(1, Math.ceil(-area.yMax * grid));
      const last = Math.min(bottom, Math.floor(-area.yMin * grid));
      if (first > last) return;
      const x0 = Math.max(1, Math.ceil((area.xMin + edge) * grid));
      const z0 = Math.max(1, Math.ceil((area.zMin + edge) * grid));
      const x1 = Math.min(width - 2, Math.floor((area.xMax + edge) * grid));
      const z1 = Math.min(width - 2, Math.floor((area.zMax + edge) * grid));
      for (let z = z0; z <= z1; z++) {
        for (let x = x0; x <= x1; x++) {
          const column = x + z * width;
          const previous = columns.get(column) ?? [{first: 1, last: bottom}];
          const runs = [];
          for (const run of previous) {
            let start = run.first;
            for (let d = Math.max(first, start); d <= Math.min(last, run.last); d++) {
              if (density(x / grid - edge, -d / grid, z / grid - edge) > 0) continue;
              if (start < d) runs.push({column, first: start, last: d - 1});
              start = d + 1;
            }
            if (start <= run.last) runs.push({column, first: start, last: run.last});
          }
          if (runs.length !== 1 || runs[0].first !== 1) columns.set(column, runs);
        }
      }
    }

    function detach() {
      const queue = [];
      for (const runs of columns.values()) {
        for (const run of runs) {
          run.supported = run.last === bottom || neighbors.some(offset => !columns.has(run.column + offset));
          if (run.supported) queue.push(run);
        }
      }
      for (let i = 0; i < queue.length; i++) {
        const run = queue[i];
        for (const offset of neighbors) {
          const adjacent = columns.get(run.column + offset);
          if (!adjacent) continue;
          for (const other of adjacent) {
            if (other.supported || other.last < run.first || other.first > run.last) continue;
            other.supported = true;
            queue.push(other);
          }
        }
      }
      const cells = [];
      for (const [column, runs] of columns) {
        for (let i = runs.length - 1; i >= 0; i--) {
          const run = runs[i];
          if (run.supported) continue;
          for (let d = run.first; d <= run.last; d++) cells.push(fineId(column, d));
          runs.splice(i, 1);
        }
      }
      return cells;
    }

    return {update, detach};
  }

  const minerals = [
    { key: 'stone', name: 'Камень', value: 2, color: '#b7b1a3', dark: '#635f5b' },
    { key: 'coal', name: 'Уголь', value: 2, color: '#665f70', dark: '#25232e' },
    { key: 'copper', name: 'Медь', value: 10, color: '#ffac76', dark: '#874d3b', patina: '#579886' },
    { key: 'iron', name: 'Железо', value: 5, color: '#b28a79', dark: '#614450' },
    { key: 'silver', name: 'Серебро', value: 20, color: '#e1ebff', dark: '#7185a6' },
    { key: 'gold', name: 'Золото', value: 50, color: '#ffce55', dark: '#9e621f' },
    { key: 'platinum', name: 'Платина', value: 100, color: '#d3e2d7', dark: '#55756c' },
    { key: 'ruby', name: 'Рубин', value: 120, color: '#f55278', dark: '#802240' },
    { key: 'opal', name: 'Опал', value: 140, color: '#96f6f1', dark: '#4895a7', patina: '#da9cd4' },
    { key: 'amethyst', name: 'Аметист', value: 160, color: '#bd8bfc', dark: '#673894' },
    { key: 'sapphire', name: 'Сапфир', value: 185, color: '#688bff', dark: '#313b99' },
    { key: 'emerald', name: 'Изумруд', value: 215, color: '#6be198', dark: '#256957' },
    { key: 'diamond', name: 'Алмаз', value: 250, color: '#bfeffb', dark: '#6485a9' },
  ];

  const treasureKinds = [
    { key: 'coins', name: 'Старинные монеты', value: 110, color: '#f0ce84', radius: 0.26 },
    { key: 'ring', name: 'Золотое кольцо', value: 255, color: '#ffd56c', radius: 0.25 },
    { key: 'brooch', name: 'Брошь с изумрудом', value: 380, color: '#8de7bf', radius: 0.29 },
    { key: 'chest', name: 'Сундук с монетами', value: 590, color: '#dfa765', radius: 0.43 },
    { key: 'can', name: 'Мятая банка колы', value: 2, color: '#ed7060', radius: 0.26 },
    { key: 'boot', name: 'Старый ботинок', value: 1, color: '#c08863', radius: 0.32 },
    { key: 'key', name: 'Ржавый ключ', value: 5, color: '#c59b72', radius: 0.24 },
    { key: 'nut', name: 'Тяжёлая гайка', value: 3, color: '#acb7bd', radius: 0.23 },
    { key: 'horseshoe', name: 'Подкова', value: 7, color: '#c1cace', radius: 0.29 },
    { key: 'watch', name: 'Сломанные часы', value: 9, color: '#dcc796', radius: 0.25 },
    { key: 'bell', name: 'Латунный колокольчик', value: 25, color: '#dfa65e', radius: 0.26 },
    { key: 'compass', name: 'Карманный компас', value: 45, color: '#9dcbbf', radius: 0.27 },
    { key: 'medal', name: 'Бронзовая медаль', value: 65, color: '#d79156', radius: 0.25 },
    { key: 'spoon', name: 'Серебряная ложка', value: 85, color: '#d6e0e5', radius: 0.28 },
  ];
  const caches = [
    [5,0], [14,1], [24,0], [35,1], [46,2], [57,3], [68,1], [79,2], [90,3], [101,2], [109,3],
    [8,4], [11,5], [20,10], [28,7], [33,11], [40,8], [49,12], [60,9], [73,13], [85,6], [98,4],
  ];

  // Keep the original inventory indices (copper 2, iron 3). Weights are percentages
  // of ordinary deposits, after rolling for an occasional out-of-layer find.
  const bands = [
    { depth: 0, ores: [0], weights: [100] },
    { depth: 3, ores: [0,3], weights: [82,18] },
    { depth: 9, ores: [0,3,2], weights: [60,35,5] },
    { depth: 10, ores: [0,1,3,2], weights: [4,80,10,6] },
    { depth: 20, ores: [0,1,3,2,4], weights: [2,47,27,18,6] },
    { depth: 30, ores: [3,2,4,5], weights: [52,34,10,4] },
    { depth: 40, ores: [3,2,4,5], weights: [29,36,26,9] },
    { depth: 50, ores: [2,4,5,6], weights: [39,44,13,4] },
    { depth: 60, ores: [2,4,5,6], weights: [20,38,33,9] },
    { depth: 70, ores: [4,5,6,12], weights: [35,42,20,3] },
    { depth: 80, ores: [4,5,6,12], weights: [16,37,39,8] },
    { depth: 90, ores: [5,6,7,12], weights: [29,44,12,15] },
    { depth: 96, ores: [6,7,8,12], weights: [40,25,15,20] },
    { depth: 104, ores: [7,8,9,12], weights: [30,24,23,23] },
    { depth: 108, ores: [7,10,11,12], weights: [18,24,25,33] },
  ];

  function ordinaryMineral(band, roll) {
    let remaining = roll * 100;
    for (let i=0;i<band.weights.length;i++) {
      remaining -= band.weights[i];
      if (remaining < 0) return band.ores[i];
    }
    return band.ores.at(-1);
  }

  // Chances per mineral deposit, in hundredths of a percent, above its usual layer.
  const earlyMinerals = [
    [1,200], [2,45], [3,20], [4,10], [5,8], [6,4], [7,2],
    [8,2], [9,1], [10,1], [11,1], [12,1],
  ].map(([mineral,weight]) => ({
    mineral, chance: weight / 10_000, usualDepth: bands.find(band => band.ores.includes(mineral)).depth,
  }));

  function earlyMineralAt(roll, candidates) {
    for (const {mineral,chance} of candidates) {
      if (roll < chance) return mineral;
      roll -= chance;
    }
    return undefined;
  }

  function bandAtDepth(depth) {
    return bands.findLast(band => depth >= band.depth) ?? bands[0];
  }

  const bodySamples = [[0,0], [1,0], [-1,0], [0,1], [0,-1],
    [0.707,0.707], [-0.707,0.707], [0.707,-0.707], [-0.707,-0.707]];
  const bodyProfile = [[0.04, 0.10], [0.21, 0.20], [0.44, 0.21], [0.66, 0.21],
    [0.89, 0.21], [1.12, 0.21], [1.34, 0.21], [1.55, 0.17], [1.67, 0.11]];

  function bodyIntersects(terrain, x, y, z, contact) {
    for (const [height, radius] of bodyProfile) {
      if (y + height >= 0) break;
      for (const [dx, dz] of bodySamples) {
        const px = x + dx * radius, py = y + height, pz = z + dz * radius;
        if (terrain.density(px, py, pz) > 0.012) {
          if (contact) Object.assign(contact,{x:px,y:py,z:pz});
          return true;
        }
      }
    }
    return false;
  }

  function clearMovement(collides, x, y, z, dx, dy, dz) {
    const steps = Math.ceil(Math.hypot(dx, dy, dz) / 0.02);
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      if (collides(x + dx * t, y + dy * t, z + dz * t)) return false;
    }
    return true;
  }

  function stepUp(collides, {x, y, z}, nextX, nextZ) {
    const dx = nextX - x;
    const dz = nextZ - z;
    for (const rise of [0.03, 0.06, 0.09, 0.14, 0.20, 0.26, 0.33]) {
      const nextY = y + rise;
      if (collides(nextX, nextY, nextZ)) continue;
      if (clearMovement(collides, x, y, z, dx, rise, dz) ||
          (clearMovement(collides, x, y, z, 0, rise, 0) &&
           clearMovement(collides, x, nextY, z, dx, 0, dz))) {
        const landing = {x: nextX, y: nextY, z: nextZ};
        landing.y = followGround(collides, landing, rise) ?? nextY;
        return landing;
      }
    }
    return null;
  }

  // Project the requested stride onto shallow detours along a wall.
  function deflectStep(collides, {x,y,z}, dx, dz) {
    for (const turn of [.4,-.4,.75,-.75]) {
      const scale = 1 / (1 + turn * turn);
      const sx = (dx - turn * dz) * scale;
      const sz = (dz + turn * dx) * scale;
      if (clearMovement(collides,x,y,z,sx,0,sz)) return {x:x+sx,z:z+sz};
    }
    return null;
  }

  // Sweep down in small increments so a thin lip cannot be skipped.
  function followGround(collides, {x,y,z}, drop) {
    let clear = y;
    const steps = Math.ceil(drop / .02);
    for (let i=1;i<=steps;i++) {
      let blocked = y - drop*i/steps;
      if (!collides(x,blocked,z)) {
        clear = blocked;
        continue;
      }
      for (let j=0;j<5;j++) {
        const mid = (clear+blocked)/2;
        if (collides(x,mid,z)) blocked=mid;
        else clear=mid;
      }
      return clear;
    }
    return null;
  }

  // Redirect a blocked powered ascent along the wall. Only accept swept paths
  // shorter than the thrust step, so sliding never adds speed or crosses a lip.
  function glideUp(terrain, collides, {x,y,z}, dy) {
    const contact = {};
    if (dy <= 0 || !bodyIntersects(terrain,x,y+dy,z,contact)) return null;
    const {x:a,y:b,z:c} = contact, e = .04;
    const nx = terrain.density(a-e,b,c)-terrain.density(a+e,b,c);
    const nz = terrain.density(a,b,c-e)-terrain.density(a,b,c+e);
    const length = Math.hypot(nx,nz);
    if (length >= .006) {
      for (const rise of [.92,.72,.44,.24]) {
        const side = dy * Math.sqrt(1-rise*rise) / length;
        const sx = nx*side, sy = dy*rise, sz = nz*side;
        if (clearMovement(collides,x,y,z,sx,sy,sz)) return {x:x+sx,y:y+sy,z:z+sz};
      }
    }
    // A flat lip has no useful normal. Look just past it, but only move one
    // short step along a clear route. A continuous ceiling still blocks flight.
    const headroom = Math.max(.035,dy);
    for (const reach of [.09,.18]) {
      for (const [ux,uz] of bodySamples) {
        const sx = ux*reach, sz = uz*reach;
        if ((!ux && !uz) || terrain.density(a+sx,b-dy+headroom,c+sz) > .012 ||
            collides(x+sx,y+headroom,z+sz)) continue;
        if (clearMovement(collides,x,y,z,sx,0,sz) &&
            clearMovement(collides,x+sx,y,z+sz,0,headroom,0)) {
          const step = Math.min(dy*.8,reach);
          if (!collides(x+ux*step,y,z+uz*step)) return {x:x+ux*step,y,z:z+uz*step};
        }
      }
    }
    return null;
  }

  function verticalContact(collides, {x, y, z}, dy) {
    const blocked = collides(x, y + dy, z);
    return {y: blocked ? y : y + dy, grounded: blocked && dy < 0, blocked};
  }

  function resumeNearExcavation(terrain) {
    const latest = terrain.cuts.at(-1);
    if (!latest) return null;
    const {x, y, z} = latest;
    for (let feet = y - latest.radius + 0.12; feet < Math.min(-0.2, y + 1.65); feet += 0.10) {
      for (const spread of [0, 0.17, 0.34, 0.51, 0.68]) {
        for (const [dx, dz] of bodySamples) {
          const px = x + dx * spread, pz = z + dz * spread;
          if (!bodyIntersects(terrain, px, feet, pz)) return {x: px, y: feet, z: pz, yaw: 0, pitch: -0.65, vy: 0};
        }
      }
    }
    return {x, y: 0.14, z, yaw: 0, pitch: -0.65, vy: 0};
  }

  const faces = [[1,0,0], [-1,0,0], [0,1,0], [0,-1,0], [0,0,1], [0,0,-1]];
  const directions = [
    ...faces,
    [0.577,0.577,0.577], [-0.577,0.577,0.577], [0.577,0.577,-0.577], [-0.577,0.577,-0.577],
    [0.577,-0.577,0.577], [-0.577,-0.577,0.577], [0.577,-0.577,-0.577], [-0.577,-0.577,-0.577],
  ];

  function noise(x, depth, z, seed) {
    let n = Math.imul(x + 99, 374761393) ^ Math.imul(depth + 17, 668265263) ^
      Math.imul(z + 71, 1274126177) ^ seed;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  }

  // Keep the original IDs stable even when new lava channels are added.
  const lavaGemBase = layers * size * size + 1024, bonusGemBase = lavaGemBase + 1024;
  const bonusDiamondChance = .30;
  const lavaDiamondCount = (seed,id) => noise(id,88,66,seed ^ 0x7d09ab) < bonusDiamondChance ? 2 : 1;
  const diamond = minerals.findIndex(ore => ore.key === 'diamond');

  function bounds(edit, padding = 0) {
    const reach = edit.radius + padding;
    const area = {
      xMin: edit.x - reach, xMax: edit.x + reach,
      yMin: edit.y - (edit.crustHeight ?? edit.radius) - padding,
      yMax: edit.y + (edit.crustHeight ?? edit.radius) + padding,
      zMin: edit.z - reach, zMax: edit.z + reach,
    };
    const extra = supportStep/2 + padding;
    if (Array.isArray(edit.collapsed)) for (const id of edit.collapsed) {
      if (!Number.isInteger(id) || id < 0 || id >= cellLimit) continue;
      const {x,y,z} = supportCenter(id);
      area.xMin = Math.min(area.xMin,x-extra); area.xMax = Math.max(area.xMax,x+extra);
      area.yMin = Math.min(area.yMin,y-extra); area.yMax = Math.max(area.yMax,y+extra);
      area.zMin = Math.min(area.zMin,z-extra); area.zMax = Math.max(area.zMax,z+extra);
    }
    return area;
  }

  // Base cells per ten-metre band, before the extra stone and coal grid.
  const oreRates = [.6643182, .6643182 * .7, .37, .40, .36, .30, .24, .19, .16, .14, .125, .12];
  function depositChance(depth) {
    return oreRates[Math.min(oreRates.length-1, Math.floor(depth / 10))];
  }

  function legacyChance(depth) {
    return 0.6643182 * 0.7 ** Math.floor(depth / 10);
  }

  function create(seed, capsules, additions) {
    const cuts = [];
    const collected = new Set();
    const buckets = new Map();
    const collapsed = new Set();
    // Index tilted slabs in every four-metre cell they overlap.
    const rocks = [], rockCells = [];
    for (let d=1; d<=27; d++) for (let i=-2; i<=2; i++) for (let k=-2; k<=2; k++) {
      if (noise(i,d,k,seed ^ 2053) > .68) continue;
      const jitter = salt => (noise(i,d,k,seed ^ salt)-.5)*1.4;
      const rock = {x:i*4+jitter(511),y:-d*4+jitter(353),z:k*4+jitter(787),
        radius:.76+.42*noise(i,d,k,seed ^ 997)};
      const angle = Math.PI*noise(0,d,0,seed ^ 901) + .22*jitter(991);
      rock.cos = Math.cos(angle);
      rock.sin = Math.sin(angle);
      rock.slope = .24*(noise(0,d,0,seed ^ 327)-.5);
      rocks.push(rock);
      const span = 2.7*rock.radius + .2;
      for (let u=Math.round((rock.x-span)/4); u<=Math.round((rock.x+span)/4); u++)
        for (let v=Math.round((rock.z-span)/4); v<=Math.round((rock.z+span)/4); v++)
          (rockCells[d*49+(u+3)*7+v+3] ??= []).push(rock);
    }
    const ridge = t => Math.abs(t-Math.round(t))-.25;
    function rockAt(x,y,z,oldCut=false) {
      if (y > -2 || Math.abs(x) > edge || Math.abs(z) > edge) return -Infinity;
      const candidates = rockCells[Math.round(-y/4)*49+(Math.round(x/4)+3)*7+Math.round(z/4)+3];
      if (!candidates) return -Infinity;
      let solid = -Infinity;
      for (const p of candidates) {
        const dx=x-p.x, dy=y-p.y, dz=z-p.z, r=p.radius;
        const u=dx*p.cos+dz*p.sin, v=dz*p.cos-dx*p.sin;
        const h=dy-u*p.slope;
        if (Math.abs(h)>.8 || Math.abs(v)>1.45*r || Math.abs(u)>2.55*r) continue;
        // Intersect fractured ends, bevels and uneven bedding planes.
        const chip = .44*ridge(1.7*u+.8*v+p.x)+.21*ridge(3*v-1.1*h);
        const face = .46*r-Math.abs(h+.11*ridge(u+2*v))+.18*ridge(1.2*u-.6*v+p.z);
        let slab = Math.min(face,2.25*r-Math.abs(u),2.1*r-Math.abs(u+.29*v)+chip,
          .88*r-Math.abs(v-.09*u)+chip,1.74*r-.55*Math.abs(u)-Math.abs(v)-.6*Math.abs(h)+chip);
        // Old shovel strokes already cleared everything outside the former sphere.
        if (oldCut) slab=Math.min(slab,r-Math.sqrt(dx*dx+dy*dy+dz*dz));
        solid=Math.max(solid,slab);
      }
      return solid;
    }
    const lava = lavaFactory(seed,noise,density);
    const support = supportGraph(density);
    let indexedCuts = 0;
    const deposits = new Map();
    const extras = new Map();
    const lavaGems = new Map();
    const extraBase = 2 * layers * size * size;
    const treasures = [];
    const detectorTargets = [];
    const idAt = (x, depth, z) => (depth * size + z + edge) * size + x + edge;
    function coordinates(id) {
      if (id >= extraBase) id -= extraBase;
      return {
        x: id % size - edge,
        depth: Math.floor(id / (size * size)),
        z: Math.floor(id / size) % size - edge,
      };
    }

    function addDeposit(x, depth, z, type) {
      const id = idAt(x, depth, z);
      const capsule = type.capsule !== undefined;
      const centerOffset = (axis) => (noise(x, depth, z, seed ^ axis) - 0.5) * 0.43;
      const shallow = depth === 0;
      const deposit = {
        id, ...type, x: x + 0.5 + (capsule ? 0 : centerOffset(11)),
        y: shallow ? -0.43 + centerOffset(28) * 0.14 : -depth - 0.5 + (capsule ? 0 : centerOffset(28) * 0.34),
        z: z + 0.5 + (capsule ? 0 : centerOffset(47)),
        radius: capsule ? 0.33 : shallow ? 0.25 : 0.24 + 0.10 * noise(x, depth, z, seed ^ 71),
      };
      deposits.set(id, deposit);
      if (capsule) detectorTargets.push(deposit);
    }

    const pending = [];
    for (let depth = 0; depth < layers - 1; depth++) {
      const band = bandAtDepth(depth);
      // The old vein footprint fixes deposit IDs in existing rooms, independent of the new mix.
      const veinLength = depth < 10 ? 1 : depth < 50 ? 2 : depth < 104 ? 3 : 4;
      // Count guaranteed deposits towards the layer budget, even in the deepest bands.
      const guaranteed = depth < 2 ? 20 : veinLength;
      const cells = 23 * 23;
      const chance = (depositChance(depth) * cells - guaranteed) / (cells - guaranteed);
      const previous = (legacyChance(depth) * cells - guaranteed) / (cells - guaranteed);
      const veinZ = noise(0,depth,0,seed ^ 731) < 0.5 ? -6 : 6;
      const veinX = Math.floor(noise(0,depth,0,seed ^ 439) * (24 - veinLength)) - 11;
      const early = earlyMinerals.filter(ore => depth < ore.usualDepth);
      for (let z = -11; z < 12; z++) {
        for (let x = -11; x < 12; x++) {
          const roll = noise(x, depth, z, seed);
          const starterVein = depth < 2 && x >= -2 && x <= 2 && z >= -1 && z <= 2;
          const guideVein = depth >= 2 && z === veinZ && x >= veinX && x < veinX + veinLength;
          if (roll >= chance && !starterVein && !guideVein) continue;
          const mix = noise(x, depth, z, seed ^ 0x7f4a7c13);
          const rare = guideVein ? undefined : earlyMineralAt(noise(x, depth, z, seed ^ 0x2be2a5c9), early);
          const mineral = rare ?? ordinaryMineral(band,mix);
          if (roll >= previous && !starterVein && !guideVein) pending.push({x,depth,z,mineral});
          else addDeposit(x,depth,z,{mineral});
        }
      }
    }
    capsules.forEach(({x, depth, z}, capsule) => addDeposit(x, depth, z, { capsule }));
    // Append to preserve the IDs of existing finds. 22 × 1.05 = 23.1 per shaft.
    const roomCaches = [...caches, [16,11]];
    if (seed % 10 === 0) roomCaches.push([64,12]);
    roomCaches.forEach(([depth, treasure], index) => {
      const spread = index === 0 ? 2 : 5;
      const x = Math.floor(noise(index, depth, 15, seed) * (spread * 2 + 1)) - spread;
      const z = Math.floor(noise(index, depth, 23, seed) * (spread * 2 + 1)) - spread;
      const point = {
        id: layers * size * size + index, x: x + 0.5, y: -depth - 0.5, z: z + 0.5,
        radius: treasureKinds[treasure].radius, treasure,
      };
      treasures.push(point);
      detectorTargets.push(point);
      deposits.set(idAt(x, depth, z), point);
    });

    // Only use empty cells, keeping all existing ore, cache and capsule IDs intact.
    const hazards = [];
    const startKind = Math.floor(noise(13, 27, 38, seed) * 5);
    [12,31,54,76,102].forEach((depth, index) => {
      const start = Math.floor(noise(index, depth, 95, seed) * 121);
      for (let offset = 0; offset < 121; offset++) {
        const cell = (start + offset) % 121;
        const x = cell % 11 - 5, z = Math.floor(cell / 11) - 5;
        const id = idAt(x, depth, z);
        if (deposits.has(id)) continue;
        const item = {id, hazard:(startKind + index) % 5, radius:.26, x:x+.5, y:-depth-.5, z:z+.5};
        hazards.push(item);
        detectorTargets.push(item);
        deposits.set(id,item);
        break;
      }
    });

    // Place additions after hazards so old mine locations never move.
    const addedIds = additions && new Set();
    for (const {x,depth,z,mineral} of pending) {
      const id = idAt(x,depth,z);
      if (deposits.has(id)) continue;
      addDeposit(x,depth,z,{mineral});
      if (additions) {
        additions.push(deposits.get(id));
        addedIds.add(id);
      }
    }

    // Keep base cells and treasure IDs stable. Shift a second grid by a different
    // whole-cell offset per layer so extra finds also reach sparse parts of the mine.
    const shifted = (v, d, salt) => (v + 11 + Math.floor(23 * noise(0,d,0,seed ^ salt))) % 23 - 11;
    for (const ore of deposits.values()) {
      if (ore.mineral !== 0 && ore.mineral !== 1) continue;
      const cell = coordinates(ore.id);
      const d = cell.depth;
      const x = shifted(cell.x,d,1349), z = shifted(cell.z,d,679);
      const id = extraBase + idAt(x,d,z);
      // Original pieces sit near cell centres. Offset the new ones towards corners.
      const offset = salt => .01 + .04 * noise(x,d,z,seed ^ salt);
      const y = d === 0 ? -.38-.12*noise(x,d,z,seed ^ 913) : -d-.27-.46*noise(x,d,z,seed ^ 913);
      extras.set(id,{id,mineral:ore.mineral,x:x+offset(743),z:z+offset(159),y,
        radius:.21+.035*noise(x,d,z,seed ^ 643)});
      if (addedIds?.has(ore.id)) additions.push(extras.get(id));
    }

    function depositAt(x, depth, z) {
      if (x < -edge || x >= edge || z < -edge || z >= edge || depth < 0 || depth >= layers) return undefined;
      const deposit = deposits.get(idAt(x, depth, z));
      return deposit && !collected.has(deposit.id) ? deposit : undefined;
    }

    const chunk = Math.floor;
    // One-metre collision buckets keep repeated foot probes local in heavily dug rooms.
    const bucketWidth = size + 8;
    const key = (x, y, z) => x + bucketWidth * (z + bucketWidth * y);
    const cellAt = (x,y,z) => supportId(Math.floor((x+edge)/supportStep),
      Math.floor(-y/supportStep),Math.floor((z+edge)/supportStep));

    function removeLooseOre(area, onLoose) {
      for (const ore of nearby(area)) {
        if (ore.mineral === undefined) continue;
        const {x, y, z, radius} = ore;
        if (density(x, y, z) > 0) continue;
        // Test within the irregular stone, so a nearby wall across a gap cannot hold it up.
        const reach = radius * 0.75;
        const attached = directions.some(([dx, dy, dz]) =>
          density(x + dx * reach, y + dy * reach, z + dz * reach) > 0);
        if (!attached) {
          collect(ore.id);
          onLoose?.(ore);
        }
      }
    }

    function collapse(cells) {
      for (const id of cells) {
        if (Number.isInteger(id) && id >= 0 && id < cellLimit) collapsed.add(id);
      }
    }

    function placeLavaDiamonds(edit, cells) {
      const channel = edit.crust;
      const pinned = edit.diamond;
      const placed = pinned && [pinned.x,pinned.y,pinned.z].every(Number.isFinite) &&
        Math.abs(pinned.x-edit.x)<=edit.radius && Math.abs(pinned.z-edit.z)<=edit.radius &&
        Math.abs(pinned.y-edit.y)<=edit.crustHeight;
      // The surface roll is separate from the face and the bonus diamond roll.
      const roll = noise(channel,17,31,seed ^ 0x4912ace);
      const start = Math.floor(noise(channel,42,8,seed ^ 0x183f) * cells.length);
      const first = placed ? pinned : diamondPosition(start,roll >= .30 && roll < .55);
      add(lavaGemBase + channel,first);
      if (lavaDiamondCount(seed,channel) === 2) {
        const next = Math.floor(noise(channel,26,93,seed ^ 0x271f) * cells.length);
        const exposed = noise(channel,56,19,seed ^ 0x9a71) < .25;
        add(bonusGemBase + channel,diamondPosition(next,exposed,first));
      }

      function add(id,{x,y,z}) {
        lavaGems.set(id,{id,x,y,z,radius:.15,mineral:diamond,kimberlite:true});
      }

      function diamondPosition(index,exposed,avoid) {
        // Choose the face before looking for room. A broad top or an obstructed
        // underside must not skew this roll. Give each diamond its own direction.
        const side = noise(channel,219,avoid ? 95 : 32,Math.imul(seed,0x9e3779b1));
        const [dx,dy,dz] = faces[Math.floor(side*faces.length)];
        const apart = p => !avoid || Math.hypot(p.x-avoid.x,p.y-avoid.y,p.z-avoid.z) >= .35;
        let buried,covered;
        for (let i=0; i<cells.length; i++) {
          const cell = cells[(index+i)%cells.length];
          const {x,y,z} = cell;
          if (!avoid || Math.hypot(x-avoid.x,z-avoid.z) >= .45) buried ??= cell;
          if (!exposed) {
            if (buried) return buried;
            continue;
          }
          // The pool consists of flattened ellipsoids. Reject seams inside the pool.
          const radius = lava.field(edit,x,y,z) * (dy ? 1 : 1.6);
          const at = d => ({x:x+dx*d,y:y+dy*d,z:z+dz*d});
          const edge = at(radius);
          if (Math.abs(lava.field(edit,edge.x,edge.y,edge.z)) > .001) continue;
          const point = at(radius+.045), clear = at(radius+.245);
          if (apart(point) && density(point.x,point.y,point.z) < -.02 &&
              density(clear.x,clear.y,clear.z) < -.06) return point;
          // Soil against this side hides the gem until that face is uncovered.
          const inset = at(radius-.035);
          if (!covered && apart(inset)) covered = inset;
        }
        if (covered || buried) return covered || buried;
        // Even a single cell has at least 32 cm of basalt on either side.
        const {x,y,z} = cells[index];
        return {x:x+(x>=avoid.x ? .31 : -.31),y,z};
      }
    }

    function cut(edit, onLoose) {
      cuts.push(edit);
      // Keep the pool cells before apply retires the flow, then test the indexed crust.
      const pool = edit.crust !== undefined && !edit.trail && lava.active.get(edit.crust)?.cells;
      lava.apply(edit);
      // Include a margin so normals sampled across chunk borders see the same cavity.
      const area = bounds(edit, 0.22);
      const brush = edit.collapsed?.length ? bounds({...edit,collapsed:undefined},0.22) : area;
      for (let x = chunk(brush.xMin); x <= chunk(brush.xMax); x++) {
        for (let y = chunk(brush.yMin); y <= chunk(brush.yMax); y++) {
          for (let z = chunk(brush.zMin); z <= chunk(brush.zMax); z++) {
            const id = key(x, y, z);
            if (!buckets.has(id)) buckets.set(id, []);
            buckets.get(id).push(edit);
          }
        }
      }
      if (Array.isArray(edit.collapsed)) collapse(edit.collapsed);
      if (pool?.length) placeLavaDiamonds(edit,pool);
      if (edit.blast) {
        for (const ore of nearby(bounds(edit,.6))) {
          if (ore.mineral !== undefined &&
              Math.hypot(ore.x-edit.x,ore.y-edit.y,ore.z-edit.z) <= edit.radius+ore.radius) collect(ore.id);
        }
      }
      removeLooseOre(bounds(edit, 0.65), onLoose);
      return area;
    }

    function settle(onLoose) {
      if (indexedCuts === cuts.length) return;
      for (; indexedCuts < cuts.length; indexedCuts++) support.update(bounds(cuts[indexedCuts], 0.22));
      const cells = support.detach();
      if (!cells.length) return;
      const edit = cuts.at(-1);
      edit.collapsed = (edit.collapsed ?? []).concat(cells);
      collapse(cells);
      removeLooseOre(bounds(edit, 0.65), onLoose);
    }

    function excavate(edit, onLoose) {
      cut(edit, onLoose);
      settle(onLoose);
      lava.open(edit);
      return bounds(edit, 0.22);
    }

    function coolLava(now) {
      const cooled = [];
      for (const f of lava.active.values()) {
        if (now-f.started < 10000) continue;
        // Index a long trail in local pieces so a diagonal stream does not
        // force the entire enclosing volume to be rebuilt on cooling.
        const tiles=new Map();
        for (const p of f.streams ?? []) {
          if (!p.grounded) continue;
          const id=[p.x,p.y,p.z].map(v=>Math.floor(v/3)).join(',');
          if (!tiles.has(id)) tiles.set(id,[]);
          tiles.get(id).push({x:p.x,y:p.y,z:p.z});
        }
        for (const points of [...tiles.values(),f.cells]) {
          const range=axis=>{
            const values=points.map(p=>p[axis]);
            const lo=Math.min(...values), hi=Math.max(...values);
            return {centre:(lo+hi)/2,half:(hi-lo)/2};
          };
          const x=range('x'), y=range('y'), z=range('z');
          const edit={x:x.centre,y:y.centre,z:z.centre,crust:f.id,
            radius:Math.max(x.half,z.half)+.35,crustHeight:y.half+.36};
          if (points!==f.cells) edit.trail=points;
          cut(edit);
          cooled.push(edit);
        }
      }
      return cooled;
    }

    function basaltAt(x,y,z) {
      if (!lava.hasCrust) return -Infinity;
      const local = buckets.get(key(chunk(x),chunk(y),chunk(z)));
      let value = -Infinity;
      if (local) for (const edit of local) {
        if (edit.crust !== undefined) value = Math.max(value,lava.field(edit,x,y,z));
        else if ((edit.blast || edit.chisel) && value > -Infinity) value = Math.min(value,Math.hypot(x-edit.x,y-edit.y,z-edit.z)-edit.radius);
      }
      return value;
    }

    function bedrock(x, y, z) {
      return Math.max(Math.abs(x) - 11.8, Math.abs(z) - 11.8, 1 - layers - y);
    }

    function density(x, y, z) {
      if (y > 0) return -y;
      if (Math.abs(x) >= edge + 0.001 || Math.abs(z) >= edge + 0.001 || y < -layers) return -0.00001;
      if (collapsed.size && Math.abs(x) < edge && Math.abs(z) < edge && y > -layers &&
          (collapsed.has(cellAt(x,y,z)) || collapsed.has(fineId(
            Math.round((x + edge) * grid) + width * Math.round((z + edge) * grid),
            Math.round(-y * grid))))) return Math.max(-.125,basaltAt(x,y,z));
      let solid = -y;
      const edits = buckets.get(key(chunk(x), chunk(y), chunk(z)));
      if (!edits || bedrock(x, y, z) >= 0.04) return solid;
      let rock, oldRock, basalt = -Infinity;
      for (const edit of edits) {
        const dx = x - edit.x, dy = y - edit.y, dz = z - edit.z;
        if (Math.abs(dx) > edit.radius + 0.2 || Math.abs(dy) > (edit.crustHeight ?? edit.radius) + 0.2 ||
            Math.abs(dz) > edit.radius + 0.2) continue;
        if (edit.crust !== undefined) {
          basalt = Math.max(basalt,lava.field(edit,x,y,z));
          solid = Math.max(solid,basalt);
          continue;
        }
        let distance;
        if (edit.blast || edit.chisel) {
          const cavity = Math.sqrt(dx*dx+dy*dy+dz*dz)-edit.radius;
          solid = Math.min(solid,cavity);
          basalt = Math.min(basalt,cavity);
          continue;
        }
        if (edit.legacy) {
          const qx = Math.abs(dx) - 0.46, qy = Math.abs(dy) - 0.46, qz = Math.abs(dz) - 0.46;
          distance = Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) +
            Math.min(Math.max(qx, qy, qz), 0) - 0.115;
        } else {
          const ripple = 0.017 * Math.sin(x * 9 + y * 5) * Math.sin(z * 8 - y * 6) +
            0.011 * Math.cos(x * 6 + z * 9 + y * 6);
          distance = Math.sqrt(dx * dx + dy * dy + dz * dz) - edit.radius + ripple;
        }
        // Smooth minimum softens the creases where successive brush strokes overlap.
        const blend = Math.max(0, 0.24 - Math.abs(solid - distance));
        const carved = Math.min(solid, distance) - blend * blend / 0.96;
        // Never refill a previous explosion or a tunnel from a pre-rock save.
        if (edit.shovel) {
          const barrier = edit.strata ? (rock ??= rockAt(x,y,z)) : (oldRock ??= rockAt(x,y,z,true));
          solid = Math.min(solid, Math.max(carved, barrier, basalt));
        } else solid = carved;
      }
      return Math.min(-y, Math.max(solid, bedrock(x, y, z)));
    }

    function collect(id) {
      const lavaGem = (id >= lavaGemBase && id < lavaGemBase + lava.channels.length) ||
        (id >= bonusGemBase && id < bonusGemBase + lava.channels.length);
      if (id < layers * size * size || lavaGem || extras.has(id) || treasures.some(treasure => treasure.id === id)) collected.add(id);
    }

    function migrate(id) {
      const {x, depth, z} = coordinates(id);
      cut({ x: x + 0.5, y: -depth - 0.5, z: z + 0.5, radius: 0.87, legacy: true });
      collect(id);
    }

    function nearby(area) {
      const result = [];
      const xMin = Math.max(-edge, Math.floor(area.xMin));
      const xMax = Math.min(edge - 1, Math.floor(area.xMax));
      const zMin = Math.max(-edge, Math.floor(area.zMin));
      const zMax = Math.min(edge - 1, Math.floor(area.zMax));
      const dMin = Math.max(0, Math.floor(-area.yMax));
      const dMax = Math.min(layers - 1, Math.floor(-area.yMin));
      for (let d = dMin; d <= dMax; d++) {
        for (let z = zMin; z <= zMax; z++) {
          for (let x = xMin; x <= xMax; x++) {
            const deposit = depositAt(x, d, z);
            if (deposit) result.push(deposit);
            const extra = extras.get(extraBase + idAt(x,d,z));
            if (extra && !collected.has(extra.id)) result.push(extra);
          }
        }
      }
      for (const gem of lavaGems.values()) {
        if (!collected.has(gem.id) && gem.x>=area.xMin && gem.x<=area.xMax &&
            gem.y>=area.yMin && gem.y<=area.yMax && gem.z>=area.zMin && gem.z<=area.zMax) result.push(gem);
      }
      return result;
    }

    function isExposed(deposit) {
      const { x, y, z, radius } = deposit;
      return density(x, y, z) < 0 ||
        directions.some(([dx, dy, dz]) => density(x + dx * radius, y + dy * radius, z + dz * radius) < -0.015);
    }

    return { cuts, lava, coolLava, basaltAt, rocks, rockAt, collected, treasures, hazards, detectorTargets, idAt, coordinates, depositAt, nearby, isExposed, density, bedrock, cut, excavate, settle, collect, migrate };
  }

  return { size, edge, layers, chunkSize, grid, minerals, treasureKinds, bandAtDepth, bodySamples, bodyIntersects, stepUp, deflectStep, followGround, glideUp, verticalContact, resumeNearExcavation, depositChance, bonusDiamondChance, lavaDiamondCount, bounds, noise, create };
})();

if (typeof module !== 'undefined') module.exports = Soil;
