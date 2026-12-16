'use strict';

const Soil = (() => {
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
    { key: 'stone', name: 'Камень', value: 1, color: '#b7b1a3', dark: '#635f5b' },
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

  function bodyIntersects(terrain, x, y, z) {
    for (const [height, radius] of bodyProfile) {
      if (y + height >= 0) break;
      for (const [dx, dz] of bodySamples) {
        if (terrain.density(x + dx * radius, y + height, z + dz * radius) > 0.012) return true;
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
    for (const rise of [0.03, 0.06, 0.09, 0.18, 0.30]) {
      const nextY = y + rise;
      if (collides(nextX, nextY, nextZ)) continue;
      if (clearMovement(collides, x, y, z, dx, rise, dz) ||
          (clearMovement(collides, x, y, z, 0, rise, 0) &&
           clearMovement(collides, x, nextY, z, dx, 0, dz))) {
        return {x: nextX, y: nextY, z: nextZ};
      }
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

  const directions = [
    [1,0,0], [-1,0,0], [0,1,0], [0,-1,0], [0,0,1], [0,0,-1],
    [0.577,0.577,0.577], [-0.577,0.577,0.577], [0.577,0.577,-0.577], [-0.577,0.577,-0.577],
    [0.577,-0.577,0.577], [-0.577,-0.577,0.577], [0.577,-0.577,-0.577], [-0.577,-0.577,-0.577],
  ];

  function noise(x, depth, z, seed) {
    let n = Math.imul(x + 99, 374761393) ^ Math.imul(depth + 17, 668265263) ^
      Math.imul(z + 71, 1274126177) ^ seed;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  }

  // Each outline is a broken slab seen from above. The middle two rings bound a seam.
  const oreProfiles = [
    [[-1,-.28],[-.64,-.94],[.49,-1],[1,-.38],[.88,.6],[.26,.98],[-.9,.61]],
    [[-1,.17],[-.8,-.81],[.14,-1],[.91,-.6],[1,.29],[.58,.78],[-.4,1]],
    [[-1,-.43],[-.4,-1],[.59,-.76],[1,.03],[.72,.92],[-.43,.75],[-.92,.5]],
    [[-1,-.09],[-.84,-.64],[.25,-1],[.95,-.5],[1,.54],[-.12,.91],[-.68,.7]],
  ].map((outline,variant) => {
    const points = [], faces = [], n = outline.length;
    for (const [i,[x,z]] of outline.entries()) {
      const chip = noise(i,variant,7,17);
      const seam = .46*noise(i,variant,8,31)-.24;
      const bevel = .58+.38*chip;
      points.push([x*(.96-.19*chip),-.83-.17*chip,z*.81],
        [x,seam-.055,z], [x*(.96+.07*chip),seam-.04+.22*chip,z*.96],
        [x*bevel,.49+.49*chip,z*(1.46-bevel)]);
    }
    const bottom = points.push([-.12,-1,0])-1;
    const top = points.push([.48-variant*.27,1,.23-variant*.13])-1;
    for (let i=0;i<n;i++) {
      const a=i*4, b=((i+1)%n)*4;
      faces.push([bottom,a,b,0],[top,b+3,a+3,4]);
      for (let j=0;j<3;j++) {
        faces.push([a+j,a+j+1,b+j,j+1],[b+j,a+j+1,b+j+1,j+1]);
      }
    }
    return {points,faces};
  });

  const shapes = new WeakMap();
  function oreShape(ore) {
    if (shapes.has(ore)) return shapes.get(ore);
    const {x,y,z,id,radius:r} = ore;
    const variation = n => noise(id,n,1,307);
    const bed = Math.floor(-y);
    const shape = {
      variant: Math.floor(variation(0)*oreProfiles.length),
      yaw: .52*Math.sin(bed*.53+x*.18+z*.12)+.23*(variation(1)-.5),
      tilt: .15*Math.cos(bed*.47+x*.26-z*.16)+.12*(variation(2)-.5),
      length: r*(1.84+.48*variation(3)), width: r*(.67+.27*variation(4)),
      height: r*(.42+.18*variation(5)),
    };
    shapes.set(ore,shape);
    return shape;
  }

  // Match the renderer's YZX rotation so an exposed rim is a valid target on both peers.
  function oreVertices(ore) {
    const shape = oreShape(ore);
    if (shape.vertices) return shape.vertices;
    const {yaw,tilt,length,height,width,variant} = shape;
    const c=Math.cos(yaw), s=Math.sin(yaw), u=Math.cos(tilt), v=Math.sin(tilt);
    shape.vertices = oreProfiles[variant].points.map(([x,y,z]) => {
      const along = x*length*u-y*height*v;
      return [ore.x+along*c+z*width*s, ore.y+x*length*v+y*height*u, ore.z-along*s+z*width*c];
    });
    return shape.vertices;
  }

  function oreContact(ore, origin, direction) {
    const vertices = oreVertices(ore);
    const {x:dx,y:dy,z:dz} = direction;
    let nearest = Infinity;
    // Ray/triangle intersection on demand, only for the one stone selected by the player.
    for (const [a,b,c] of oreProfiles[oreShape(ore).variant].faces) {
      const [x,y,z] = vertices[a];
      const ex=vertices[b][0]-x, ey=vertices[b][1]-y, ez=vertices[b][2]-z;
      const fx=vertices[c][0]-x, fy=vertices[c][1]-y, fz=vertices[c][2]-z;
      const px=dy*fz-dz*fy, py=dz*fx-dx*fz, pz=dx*fy-dy*fx;
      const det=ex*px+ey*py+ez*pz;
      if (det<1e-10) continue;
      const tx=origin.x-x, ty=origin.y-y, tz=origin.z-z;
      const u=(tx*px+ty*py+tz*pz)/det;
      if (u<-.00001 || u>1.00001) continue;
      const qx=ty*ez-tz*ey, qy=tz*ex-tx*ez, qz=tx*ey-ty*ex;
      const v=(dx*qx+dy*qy+dz*qz)/det;
      if (v<-.00001 || u+v>1.00001) continue;
      const t=(fx*qx+fy*qy+fz*qz)/det;
      if (t>=0) nearest=Math.min(nearest,t);
    }
    return nearest;
  }

  function bounds(edit, padding = 0) {
    const reach = edit.radius + padding;
    const area = {
      xMin: edit.x - reach, xMax: edit.x + reach,
      yMin: edit.y - reach, yMax: edit.y + reach,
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

  function depositChance(depth) {
    return 0.6643182 * 0.7 ** Math.floor(depth / 10);
  }

  function create(seed, capsules) {
    const cuts = [];
    const collected = new Set();
    const buckets = new Map();
    const collapsed = new Set();
    // Each boulder stays inside its four-metre cell, so a density query needs one lookup.
    const rocks = [], rockCells = [];
    for (let d=1; d<=27; d++) for (let i=-2; i<=2; i++) for (let k=-2; k<=2; k++) {
      if (noise(i,d,k,seed ^ 2053) > .68) continue;
      const jitter = salt => (noise(i,d,k,seed ^ salt)-.5)*1.4;
      const rock = {x:i*4+jitter(511),y:-d*4+jitter(353),z:k*4+jitter(787),
        radius:.76+.42*noise(i,d,k,seed ^ 997)};
      rockCells[d*25+(i+2)*5+k+2] = rock;
      rocks.push(rock);
    }
    function rockAt(x,y,z) {
      if (y > -2 || Math.abs(x) >= 10 || Math.abs(z) >= 10) return -Infinity;
      const p = rockCells[Math.round(-y/4)*25+(Math.round(x/4)+2)*5+Math.round(z/4)+2];
      if (!p) return -Infinity;
      const dx=x-p.x, dy=y-p.y, dz=z-p.z;
      return p.radius - Math.sqrt(dx*dx+dy*dy+dz*dz);
    }
    const support = supportGraph(density);
    let indexedCuts = 0;
    const deposits = new Map();
    const treasures = [];
    const detectorTargets = [];
    const idAt = (x, depth, z) => (depth * size + z + edge) * size + x + edge;
    function coordinates(id) {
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

    for (let depth = 0; depth < layers - 1; depth++) {
      const band = bandAtDepth(depth);
      // The old vein footprint fixes deposit IDs in existing rooms, independent of the new mix.
      const veinLength = depth < 10 ? 1 : depth < 50 ? 2 : depth < 104 ? 3 : 4;
      // Count guaranteed deposits towards the layer budget, even in the deepest bands.
      const guaranteed = depth < 2 ? 20 : veinLength;
      const cells = 23 * 23;
      const chance = (depositChance(depth) * cells - guaranteed) / (cells - guaranteed);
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
          addDeposit(x, depth, z, { mineral: rare ?? ordinaryMineral(band,mix) });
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
        // A narrow slab can be clear even when the former round core touches a wall.
        if (!attached || !oreVertices(ore).some(([px,py,pz])=>density(px,py,pz)>0)) {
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

    function cut(edit, onLoose) {
      cuts.push(edit);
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
      return bounds(edit, 0.22);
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
            Math.round(-y * grid))))) return -0.125;
      let solid = -y;
      const edits = buckets.get(key(chunk(x), chunk(y), chunk(z)));
      if (!edits || bedrock(x, y, z) >= 0.04) return solid;
      let rock;
      for (const edit of edits) {
        const dx = x - edit.x, dy = y - edit.y, dz = z - edit.z;
        if (Math.abs(dx) > edit.radius + 0.2 || Math.abs(dy) > edit.radius + 0.2 ||
            Math.abs(dz) > edit.radius + 0.2) continue;
        let distance;
        if (edit.blast) {
          solid = Math.min(solid,Math.sqrt(dx*dx+dy*dy+dz*dz)-edit.radius);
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
        solid = edit.shovel ? Math.min(solid, Math.max(carved, rock ??= rockAt(x,y,z))) : carved;
      }
      return Math.min(-y, Math.max(solid, bedrock(x, y, z)));
    }

    function collect(id) {
      if (id < layers * size * size || treasures.some(treasure => treasure.id === id)) collected.add(id);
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
          }
        }
      }
      return result;
    }

    function isExposed(deposit) {
      const { x, y, z, radius } = deposit;
      if (deposit.mineral !== undefined) {
        if (density(x,y,z)<0) return true;
        return oreVertices(deposit).some(([px,py,pz])=>density(px,py,pz)<-.005);
      }
      return density(x, y, z) < 0 ||
        directions.some(([dx, dy, dz]) => density(x + dx * radius, y + dy * radius, z + dz * radius) < -0.015);
    }

    return { cuts, rocks, rockAt, collected, treasures, hazards, detectorTargets, idAt, coordinates, depositAt, nearby, isExposed, density, bedrock, cut, excavate, settle, collect, migrate };
  }

  return { oreProfiles, oreShape, oreContact, size, edge, layers, chunkSize, grid, minerals, treasureKinds, bandAtDepth, bodySamples, bodyIntersects, stepUp, followGround, verticalContact, resumeNearExcavation, depositChance, bounds, noise, create };
})();

if (typeof module !== 'undefined') module.exports = Soil;
