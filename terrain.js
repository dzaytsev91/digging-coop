'use strict';

const Soil = (() => {
  const size = 26;
  const edge = size / 2;
  const layers = 113;
  const chunkSize = 2;
  const minerals = [
    { key: 'stone', name: 'Камень', value: 4, color: '#b7b1a3', dark: '#635f5b' },
    { key: 'coal', name: 'Уголь', value: 7, color: '#665f70', dark: '#25232e' },
    { key: 'copper', name: 'Медь', value: 12, color: '#ffac76', dark: '#874d3b', patina: '#579886' },
    { key: 'iron', name: 'Железо', value: 20, color: '#b28a79', dark: '#614450' },
    { key: 'silver', name: 'Серебро', value: 32, color: '#e1ebff', dark: '#7185a6' },
    { key: 'gold', name: 'Золото', value: 54, color: '#ffce55', dark: '#9e621f' },
    { key: 'platinum', name: 'Платина', value: 82, color: '#d3e2d7', dark: '#55756c' },
    { key: 'ruby', name: 'Рубин', value: 115, color: '#f55278', dark: '#802240' },
    { key: 'opal', name: 'Опал', value: 140, color: '#96f6f1', dark: '#4895a7', patina: '#da9cd4' },
    { key: 'amethyst', name: 'Аметист', value: 164, color: '#bd8bfc', dark: '#673894' },
    { key: 'sapphire', name: 'Сапфир', value: 188, color: '#688bff', dark: '#313b99' },
    { key: 'emerald', name: 'Изумруд', value: 224, color: '#6be198', dark: '#256957' },
    { key: 'diamond', name: 'Алмаз', value: 300, color: '#bfeffb', dark: '#6485a9' },
  ];

  const treasureKinds = [
    { key: 'coins', name: 'Старинные монеты', value: 110, color: '#f0ce84', radius: 0.26 },
    { key: 'ring', name: 'Золотое кольцо', value: 255, color: '#ffd56c', radius: 0.25 },
    { key: 'brooch', name: 'Брошь с изумрудом', value: 380, color: '#8de7bf', radius: 0.29 },
    { key: 'chest', name: 'Сундук с монетами', value: 590, color: '#dfa765', radius: 0.43 },
  ];
  const caches = [
    [5,0], [14,1], [24,0], [35,1], [46,2], [57,3], [68,1], [79,2], [90,3], [101,2], [109,3],
  ];

  const bands = [
    { depth: 0, ores: [0] },
    { depth: 10, ores: [0, 1] },
    { depth: 30, ores: [1, 2] },
    { depth: 50, ores: [1, 2, 3] },
    { depth: 70, ores: [2, 3, 4] },
    { depth: 80, ores: [3, 4, 5] },
    { depth: 88, ores: [4, 5, 6] },
    { depth: 96, ores: [5, 6, 7] },
    { depth: 104, ores: [6, 7, 8, 9] },
    { depth: 108, ores: [7, 10, 11, 12] },
  ];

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

  function bounds(edit, padding = 0) {
    const reach = edit.radius + padding;
    return {
      xMin: edit.x - reach, xMax: edit.x + reach,
      yMin: edit.y - reach, yMax: edit.y + reach,
      zMin: edit.z - reach, zMax: edit.z + reach,
    };
  }

  function depositChance(depth) {
    const base = depth === 0 ? 0.13 : depth < 30 ? 0.28 : 0.22;
    return base * 1.9771375;
  }

  function create(seed, capsules) {
    const cuts = [];
    const collected = new Set();
    const buckets = new Map();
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
      const { ores } = bandAtDepth(depth);
      const chance = depositChance(depth);
      const early = earlyMinerals.filter(ore => depth < ore.usualDepth);
      const coalLayer = depth >= 10 && depth < 20;
      const coalShare = 0.80 / (1 - early.reduce((sum, ore) => sum + ore.chance, 0));
      for (let z = -11; z < 12; z++) {
        for (let x = -11; x < 12; x++) {
          const roll = noise(x, depth, z, seed);
          const starterVein = depth < 2 && x >= -2 && x <= 2 && z >= -1 && z <= 2;
          const guideVein = (z === 0 || z === 2) && x >= -1 && x < ores.length - 1;
          if (roll >= chance && !starterVein && !guideVein) continue;
          const mix = noise(x, depth, z, seed ^ 0x7f4a7c13);
          const index = guideVein ? x + 1 :
            mix < 0.49 ? ores.length - 1 : Math.floor((mix - 0.49) / 0.51 * ores.length);
          const rare = earlyMineralAt(noise(x, depth, z, seed ^ 0x2be2a5c9), early);
          const ordinary = coalLayer ? (mix < coalShare ? 1 : 0) : ores[index];
          addDeposit(x, depth, z, { mineral: rare ?? ordinary });
        }
      }
    }
    capsules.forEach(({x, depth, z}, capsule) => addDeposit(x, depth, z, { capsule }));
    caches.forEach(([depth, treasure], index) => {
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

    function depositAt(x, depth, z) {
      if (x < -edge || x >= edge || z < -edge || z >= edge || depth < 0 || depth >= layers) return undefined;
      const deposit = deposits.get(idAt(x, depth, z));
      return deposit && !collected.has(deposit.id) ? deposit : undefined;
    }

    const chunk = value => Math.floor(value / chunkSize);
    const key = (x, y, z) => x + ',' + y + ',' + z;
    function cut(edit) {
      cuts.push(edit);
      // Include a margin so normals sampled across chunk borders see the same cavity.
      const area = bounds(edit, 0.22);
      for (let x = chunk(area.xMin); x <= chunk(area.xMax); x++) {
        for (let y = chunk(area.yMin); y <= chunk(area.yMax); y++) {
          for (let z = chunk(area.zMin); z <= chunk(area.zMax); z++) {
            const id = key(x, y, z);
            if (!buckets.has(id)) buckets.set(id, []);
            buckets.get(id).push(edit);
          }
        }
      }
      return area;
    }

    function bedrock(x, y, z) {
      return Math.max(Math.abs(x) - 11.8, Math.abs(z) - 11.8, 1 - layers - y);
    }

    function density(x, y, z) {
      if (y > 0) return -y;
      if (Math.abs(x) >= edge + 0.001 || Math.abs(z) >= edge + 0.001 || y < -layers) return -0.00001;
      let solid = -y;
      const edits = buckets.get(key(chunk(x), chunk(y), chunk(z)));
      if (!edits || bedrock(x, y, z) >= 0.04) return solid;
      for (const edit of edits) {
        const dx = x - edit.x, dy = y - edit.y, dz = z - edit.z;
        if (Math.abs(dx) > edit.radius + 0.2 || Math.abs(dy) > edit.radius + 0.2 ||
            Math.abs(dz) > edit.radius + 0.2) continue;
        let distance;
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
        solid = Math.min(solid, distance) - blend * blend / 0.96;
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
      return density(x, y, z) < 0 ||
        directions.some(([dx, dy, dz]) => density(x + dx * radius, y + dy * radius, z + dz * radius) < -0.015);
    }

    return { cuts, collected, treasures, detectorTargets, idAt, coordinates, depositAt, nearby, isExposed, density, bedrock, cut, collect, migrate };
  }

  return { size, edge, layers, chunkSize, minerals, treasureKinds, bandAtDepth, bodySamples, bodyIntersects, resumeNearExcavation, depositChance, bounds, noise, create };
})();

if (typeof module !== 'undefined') module.exports = Soil;
