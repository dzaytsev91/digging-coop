'use strict';

function makeTerrainMeshes(scene, applySkyExposure) {
  const T = THREE;
  const { edge, layers, chunkSize, grid } = Soil;
  const spacing = 1 / grid;
  const chunks = new Map();
  const minerals = new Map();
  const rocks = new T.Group();
  scene.add(rocks);

  const grit = document.createElement('canvas');
  grit.width = grit.height = 128;
  const context = grit.getContext('2d');
  // Bake seamless mottling and small stone chips once into the existing grit map.
  const pixels = context.createImageData(128,128);
  function grain(x,z,step) {
    const u = x / step, v = z / step;
    const i = Math.floor(u), j = Math.floor(v), mask = 128 / step - 1;
    const a = u-i, b = v-j;
    const sample = (x,z) => Soil.noise(x & mask,z & mask,step,1539)-.5;
    return (sample(i,j)*(1-a)+sample(i+1,j)*a)*(1-b) +
      (sample(i,j+1)*(1-a)+sample(i+1,j+1)*a)*b;
  }
  for (let z=0;z<128;z++) for (let x=0;x<128;x++) {
    const tint = grain(x,z,16);
    const value = 199 + tint*44 + grain(x,z,8)*36 + grain(x,z,4)*38 + grain(x,z,1)*46;
    const offset = (z*128+x)*4;
    pixels.data[offset] = value+10;
    pixels.data[offset+1] = value-4;
    pixels.data[offset+2] = value-16-tint*22;
    pixels.data[offset+3] = 255;
  }
  context.putImageData(pixels,0,0);
  for (let i=0;i<320;i++) {
    const n = offset => Soil.noise(i,offset,0,1539);
    const x = n(1)*128, y = n(2)*128, size = .55 + n(3)**3*2.35;
    const tilt = n(4)*Math.PI;
    for (const dx of [0,x<64?128:-128]) for (const dy of [0,y<64?128:-128]) {
      if (x+dx < -4 || x+dx > 132 || y+dy < -4 || y+dy > 132) continue;
      for (let edge=0;edge<2;edge++) {
        context.fillStyle = edge ? (n(5)<.35?'#ad9278cc':'#ffefd2bf') : '#49302499';
        context.beginPath();
        context.ellipse(x+dx,y+dy-edge*size*.48,size,size*.62,tilt,0,Math.PI*2);
        context.fill();
      }
    }
  }
  const texture = new T.CanvasTexture(grit);
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  const dirtMaterial = new T.MeshLambertMaterial({ vertexColors: true, map: texture, side: T.DoubleSide });
  dirtMaterial.onBeforeCompile = shader => {
    shader.vertexShader = 'attribute float lampGlow; varying float wallGlow; varying vec3 soilPosition;\nvarying vec3 soilNormal;\n' +
      shader.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\nwallGlow = lampGlow * mix(.18, 1., smoothstep(4., 14., distance(cameraPosition, position))); soilPosition = position;\nsoilNormal = normal;');
    shader.fragmentShader = 'varying float wallGlow; varying vec3 soilPosition;\nvarying vec3 soilNormal;\n' +
      shader.fragmentShader.replace('#include <map_fragment>', `
        vec3 weights = pow(abs(normalize(soilNormal)), vec3(5.));
        weights /= weights.x + weights.y + weights.z;
        vec3 positionMeters = soilPosition * .73;
        vec4 grit = texture2D(map, positionMeters.yz) * weights.x
                  + texture2D(map, positionMeters.xz) * weights.y
                  + texture2D(map, positionMeters.xy) * weights.z;
        diffuseColor *= grit;
      `).replace('#include <emissivemap_fragment>', `
        #include <emissivemap_fragment>
        totalEmissiveRadiance += diffuseColor.rgb * vec3(12., 6., 2.) * wallGlow;
      `);
  };

  const cornerOffsets = [[0,0,0],[1,0,0],[0,1,0],[1,1,0],[0,0,1],[1,0,1],[0,1,1],[1,1,1]];
  // A fixed split shares face diagonals across neighboring cells and chunk boundaries.
  const tetrahedra = [[0,1,3,7],[0,3,2,7],[0,2,6,7],[0,6,4,7],[0,4,5,7],[0,5,1,7]];
  const palette = [0xc4946c, 0xb16e52, 0x90655a, 0x716686, 0x525e78].map(hex => new T.Color(hex));
  const color = new T.Color();
  function mineralGeometry(spec, index) {
    const geometry = new T.IcosahedronGeometry(1, 0);
    const attr = geometry.attributes.position;
    const colors = [];
    const pale = new T.Color(spec.color);
    const dark = new T.Color(spec.dark);
    const patina = spec.patina ? new T.Color(spec.patina) : null;
    for (let face = 0; face < attr.count / 3; face++) {
      const hue = Soil.noise(face, index, 5, 65);
      color.copy(dark).lerp(pale, 0.18 + hue * 0.82);
      if (patina && hue < 0.24) color.copy(patina).multiplyScalar(0.82 + hue);
      for (let i = face * 3; i < face * 3 + 3; i++) {
        const x = attr.getX(i), y = attr.getY(i), z = attr.getZ(i);
        const shape = 0.91 + Math.sin(x * 29 + y * 17 + z * 48 + index) * 0.16;
        attr.setXYZ(i, x * shape, y * shape, z * shape);
        const facet = (1.05 + y*.22) * (hue > .8 ? 1.28 : 1);
        colors.push(color.r*facet, color.g*facet, color.b*facet);
      }
    }
    geometry.computeVertexNormals();
    geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
    return geometry;
  }

  const oreGeometries = Soil.minerals.map(mineralGeometry);
  const oreMaterial = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.53, metalness: 0.15 });
  const capsuleGeometry = new T.CylinderGeometry(0.69, 0.69, 1.85, 8);
  const capsuleMaterial = new T.MeshStandardMaterial({
    color: 0xe8c176, roughness: 0.37, metalness: 0.28,
  });

  const gold = new T.MeshStandardMaterial({ color: 0xefbd58, roughness: 0.37, metalness: 0.22, emissive: 0x221404 });
  const wood = new T.MeshStandardMaterial({ color: 0x8e5732, roughness: 0.8 });
  const stoneGreen = new T.MeshStandardMaterial({ color: 0x48cb8c, roughness: 0.29, emissive: 0x062b1d });
  const steel = new T.MeshStandardMaterial({color:0x9ca5a8, roughness:0.62, metalness:0.28});
  const red = new T.MeshStandardMaterial({color:0xc53728, roughness:0.55});
  const rubber = new T.MeshStandardMaterial({color:0x382d28, roughness:0.93});
  [dirtMaterial, oreMaterial, capsuleMaterial, gold, wood, stoneGreen, steel, red, rubber].forEach(applySkyExposure);

  function treasureMesh(kind) {
    const cache = new T.Group();
    function part(geometry, material, x, y, z) {
      const component = new T.Mesh(geometry, material);
      component.position.set(x, y, z);
      cache.add(component);
      return component;
    }
    if (kind === 0) {
      const coin = new T.CylinderGeometry(0.52, 0.52, 0.095, 15);
      for (let i = 0; i < 6; i++) part(coin, gold, (i % 3 - 1) * 0.43, i * 0.07 - 0.2, i % 2 * 0.39 - 0.2);
    } else if (kind === 1) {
      part(new T.TorusGeometry(0.62, 0.15, 8, 24), gold, 0, 0, 0).rotation.x = -0.75;
    } else if (kind === 2) {
      part(new T.CylinderGeometry(0.69, 0.63, 0.23, 8), gold, 0, 0, 0);
      part(new T.OctahedronGeometry(0.49), stoneGreen, 0, 0.22, 0).scale.y = 0.65;
    } else if (kind === 3) {
      part(new T.BoxGeometry(1.47, 0.82, 0.94), wood, 0, -0.17, 0);
      part(new T.BoxGeometry(1.52, 0.32, 0.98), wood, 0, 0.38, 0);
      const strap = new T.BoxGeometry(0.13, 1.14, 0.95);
      for (const x of [-0.56, 0.56]) part(strap, gold, x, -0.02, 0.035);
      part(new T.BoxGeometry(0.32, 0.28, 0.10), gold, 0, 0.17, 0.49);
    } else if (kind === 4) {
      part(new T.CylinderGeometry(0.43,0.42,1.25,12),red,0,0,0).scale.z = 0.8;
      for (const y of [-0.64,0.64]) part(new T.CylinderGeometry(0.4,0.4,0.08,12),steel,0,y,0).scale.z = 0.8;
      part(new T.TorusGeometry(0.43,0.055,5,16),steel,0,0,0).rotation.x = 1.35;
    } else if (kind === 5) {
      part(new T.BoxGeometry(1.48,0.18,0.7),rubber,0,-0.43,0);
      part(new T.BoxGeometry(0.71,1.02,0.64),wood,-0.36,0.13,0);
      part(new T.SphereGeometry(0.46,10,7),wood,0.23,-0.18,0).scale.set(1.14,0.61,0.72);
      for (const y of [0.1,0.33]) part(new T.BoxGeometry(0.12,0.07,0.66),steel,0,y,0);
    } else if (kind === 6) {
      part(new T.TorusGeometry(0.32,0.1,6,14),wood,-0.47,0,0);
      part(new T.BoxGeometry(1.1,0.18,0.18),wood,0.34,0,0);
      for (const x of [0.47,0.77]) part(new T.BoxGeometry(0.16,0.28,0.18),wood,x,-0.16,0);
    } else if (kind === 7) {
      part(new T.TorusGeometry(0.55,0.25,6,6),steel,0,0,0);
    } else if (kind === 8) {
      part(new T.TorusGeometry(0.59,0.16,6,18,4.4),steel,0,0,0).rotation.z = 2.51;
    } else if (kind === 9) {
      part(new T.BoxGeometry(0.48,1.8,0.13),wood,0,0,0);
      part(new T.CylinderGeometry(0.48,0.48,0.21,16),steel,0,0,0.1).rotation.x = Math.PI/2;
      part(new T.BoxGeometry(0.06,0.37,0.04),rubber,0,0.15,0.22);
      part(new T.BoxGeometry(0.26,0.06,0.04),rubber,0.1,0,0.22);
    } else if (kind === 10) {
      part(new T.TorusGeometry(0.16,0.055,6,14),gold,0,0.56,0);
      part(new T.CylinderGeometry(0.24,0.55,0.85,16),gold,0,0,0);
      part(new T.CylinderGeometry(0.6,0.63,0.12,16),gold,0,-0.43,0);
      part(new T.SphereGeometry(0.16,10,8),steel,0,-0.56,0);
    } else if (kind === 11) {
      part(new T.CylinderGeometry(0.73,0.73,0.24,24),gold,0,0,0);
      part(new T.CylinderGeometry(0.62,0.62,0.04,24),rubber,0,0.13,0);
      for (const sign of [-1,1]) {
        part(new T.ConeGeometry(0.12,0.53,4),sign > 0 ? red : steel,0,0.19,sign*0.26).rotation.x = sign*Math.PI/2;
      }
    } else if (kind === 12) {
      for (const sign of [-1,1]) {
        part(new T.BoxGeometry(0.27,0.72,0.09),red,sign*0.16,0.45,0).rotation.z = -sign*0.36;
      }
      part(new T.CylinderGeometry(0.49,0.49,0.12,20),gold,0,-0.3,0).rotation.x = Math.PI/2;
      part(new T.TorusGeometry(0.38,0.035,5,20),wood,0,-0.3,0.06);
    } else if (kind === 13) {
      part(new T.SphereGeometry(0.34,14,10),steel,0,0.49,0).scale.set(0.84,1.21,0.32);
      part(new T.CylinderGeometry(0.054,0.093,1.12,8),steel,0,-0.34,0);
    }
    return cache;
  }

  const scrap = new T.DodecahedronGeometry(.92);
  function showMinerals(terrain, area) {
    const candidates = terrain.nearby(area);
    for (const deposit of candidates) {
      if (minerals.has(deposit.id) || !terrain.isExposed(deposit)) continue;
      const index = deposit.mineral;
      const capsule = deposit.capsule !== undefined;
      const treasure = deposit.treasure !== undefined;
      const hazard = deposit.hazard !== undefined;
      const mesh = hazard ? new T.Mesh(scrap,steel) : treasure ? treasureMesh(deposit.treasure) :
        new T.Mesh(capsule ? capsuleGeometry : oreGeometries[index], capsule ? capsuleMaterial : oreMaterial);
      mesh.position.set(deposit.x, deposit.y, deposit.z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const silhouette = capsule || treasure || hazard ? [1,1,1] : index >= 7 ? [0.86, 1.13, 0.90] : [1, 0.92, 0.93];
      mesh.scale.set(...silhouette).multiplyScalar(deposit.radius);
      mesh.rotation.set(Soil.noise(deposit.id, 0, 0, 42) * 3, deposit.id * 0.81 % 6.28, capsule ? 0.65 : -0.28);
      mesh.traverse(part => {
        if (!part.isMesh) return;
        part.castShadow = true;
        part.receiveShadow = true;
        part.userData.deposit = deposit;
      });
      mesh.updateMatrixWorld(true);
      minerals.set(deposit.id, mesh);
      rocks.add(mesh);
    }
  }

  function makeMesh(geometry) {
    const mesh = new T.Mesh(geometry, dirtMaterial);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  // Cache a soft pool of light on the rock, independent of the moving point-light budget.
  let lamps = [];
  const glowRadius = 3.6;
  function bakeGlow(mesh, terrain) {
    const geometry = mesh.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const nearby = lamps.filter(p => geometry.boundingBox.distanceToPoint(p) < glowRadius);
    const {position, normal} = geometry.attributes;
    const attr = geometry.attributes.lampGlow ?? new T.BufferAttribute(new Uint8Array(position.count),1,true);
    const glow = attr.array.fill(0);
    for (const p of nearby) {
      // Share visibility checks between vertices in the same 25 cm patch.
      const blocked = new Int8Array(32 ** 3);
      for (let i = 0; i < position.count; i++) {
        const x = p.x-position.getX(i), y = p.y-position.getY(i), z = p.z-position.getZ(i);
        const d2 = x*x + y*y + z*z;
        if (d2 >= glowRadius ** 2) continue;
        const facing = x*normal.getX(i) + y*normal.getY(i) + z*normal.getZ(i);
        if (facing <= 0) continue;
        const key = Math.floor(x*4)+16 + (Math.floor(y*4)+16)*32 + (Math.floor(z*4)+16)*1024;
        const distance = Math.sqrt(d2);
        if (!blocked[key]) {
          blocked[key] = -1;
          for (let step = .2; step < distance-.12; step += .2) {
            const t = step/distance;
            if (terrain.density(p.x-x*t,p.y-y*t,p.z-z*t) > .015) {
              blocked[key] = 1;
              break;
            }
          }
        }
        if (blocked[key] > 0) continue;
        const amount = (1-distance/glowRadius) ** 2 * (.4 + .6*facing/distance);
        glow[i] = Math.max(glow[i],Math.round(255*amount));
      }
    }
    attr.needsUpdate = true;
    geometry.setAttribute('lampGlow',attr);
  }

  function setLamps(points, terrain) {
    const key = p => [p.x,p.y,p.z].join(',');
    const oldKeys = new Set(lamps.map(key)), newKeys = new Set(points.map(key));
    const changed = lamps.filter(p => !newKeys.has(key(p))).concat(points.filter(p => !oldKeys.has(key(p))));
    lamps = points;
    if (!changed.length) return;
    for (const mesh of chunks.values()) {
      if (changed.some(p => mesh.geometry.boundingBox.distanceToPoint(p) < glowRadius)) bakeGlow(mesh,terrain);
    }
  }

  function replaceChunk(id, mesh, terrain) {
    const previous = chunks.get(id);
    if (previous) {
      scene.remove(previous);
      previous.geometry.dispose();
      chunks.delete(id);
    }
    if (mesh) {
      bakeGlow(mesh,terrain);
      chunks.set(id, mesh);
      scene.add(mesh);
    }
  }

  function buildFlat(x0, x1, z0, z1) {
    const geometry = new T.PlaneGeometry(x1 - x0, z1 - z0);
    geometry.rotateX(-Math.PI / 2);
    geometry.translate((x0 + x1) / 2, 0, (z0 + z1) / 2);
    const dirt = palette[0].clone().multiplyScalar(1.0);
    geometry.setAttribute('color', new T.Float32BufferAttribute(
      Array.from({length: 4}, () => [dirt.r, dirt.g, dirt.b]).flat(), 3));
    return makeMesh(geometry);
  }

  function build(terrain, col, row, line, edited) {
    const x0 = Math.max(-edge, col * chunkSize), x1 = Math.min(edge, (col + 1) * chunkSize);
    const y0 = Math.max(-layers, row * chunkSize), y1 = Math.min(0, (row + 1) * chunkSize);
    const z0 = Math.max(-edge, line * chunkSize), z1 = Math.min(edge, (line + 1) * chunkSize);
    if (x1 <= x0 || y1 <= y0 || z1 <= z0) return;
    if (!edited) {
      return row === -1 ? buildFlat(x0, x1, z0, z1) : undefined;
    }
    const width = (x1 - x0) * grid + 1, height = (y1 - y0) * grid + 1, length = (z1 - z0) * grid + 1;
    const count = width * height * length;
    const layerStride = width * height;
    const value = new Float32Array(count);
    let sample = 0;
    for (let k = 0; k < length; k++) {
      for (let j = 0; j < height; j++) {
        for (let i = 0; i < width; i++) value[sample++] = terrain.density(x0 + i * spacing, y0 + j * spacing, z0 + k * spacing);
      }
    }
    const positions = [], normals = [], colors = [], texcoords = [], triangles = [];
    const vertices = new Map();
    const offsets = cornerOffsets.map(([x, y, z]) => x + y * width + z * layerStride);

    function edgeVertex(first, last) {
      if (first > last) [first, last] = [last, first];
      const key = first * count + last;
      if (vertices.has(key)) return vertices.get(key);
      const t = value[first] / (value[first] - value[last]);
      const x = x0 + (first % width + ((last % width) - (first % width)) * t) * spacing;
      const yFirst = Math.floor(first / width) % height, yLast = Math.floor(last / width) % height;
      const y = y0 + (yFirst + (yLast - yFirst) * t) * spacing;
      const zFirst = Math.floor(first / layerStride), zLast = Math.floor(last / layerStride);
      const z = z0 + (zFirst + (zLast - zFirst) * t) * spacing;
      const eps = 0.055;
      const nx = terrain.density(x - eps, y, z) - terrain.density(x + eps, y, z);
      const ny = terrain.density(x, y - eps, z) - terrain.density(x, y + eps, z);
      const nz = terrain.density(x, y, z - eps) - terrain.density(x, y, z + eps);
      const len = Math.hypot(nx, ny, nz) || 1;
      const index = positions.length / 3;
      positions.push(x, y, z);
      normals.push(nx / len, ny / len, nz / len);
      const depth = -y + 0.37 * Math.sin(x * 1.1 + z * 0.8);
      const layer = Math.max(0,depth / 22);
      color.copy(palette[Math.min(4, Math.floor(layer))]);
      color.lerp(palette[Math.min(4, Math.ceil(layer))], layer % 1);
      const band = Math.sin(depth*8 + Math.cos(x*2-z*1.6)*.65);
      const fleck = 1 + (band*.13 + Math.max(0,band-.65)*.38) * Math.min(1, -y*3);
      const shade = Math.max(0.72, 1 + y * 0.025) * (0.91 + Math.max(0, ny / len) * 0.15);
      if (terrain.rockAt(x,y,z) >= -.045) {
        const vein = Math.sin(x*11+y*18+z*6+Math.sin(z*12)*.7);
        color.setHex(vein > .84 ? 0xb7c9cd : 0x65788a);
      }
      if (terrain.basaltAt(x,y,z) >= -.045) {
        const seam = Math.sin(17*x+12*z+9*y+Math.sin(23*z));
        color.setHex(seam>.89 ? 0x985139 : 0x423e48);
      }
      color.multiplyScalar(fleck * shade);
      colors.push(color.r, color.g, color.b);
      texcoords.push(x, z);
      vertices.set(key, index);
      return index;
    }

    function face(a, b, c, solid) {
      const i = a * 3, j = b * 3, k = c * 3;
      const ux = positions[j] - positions[i], uy = positions[j+1] - positions[i+1], uz = positions[j+2] - positions[i+2];
      const vx = positions[k] - positions[i], vy = positions[k+1] - positions[i+1], vz = positions[k+2] - positions[i+2];
      const sx = x0 + (solid % width) * spacing - positions[i];
      const sy = y0 + (Math.floor(solid / width) % height) * spacing - positions[i+1];
      const sz = z0 + Math.floor(solid / layerStride) * spacing - positions[i+2];
      const towardSoil = (uy * vz - uz * vy) * sx + (uz * vx - ux * vz) * sy + (ux * vy - uy * vx) * sz;
      if (towardSoil > 0) triangles.push(a, c, b);
      else triangles.push(a, b, c);
    }

    for (let k = 0; k < length - 1; k++) {
      for (let j = 0; j < height - 1; j++) {
        for (let i = 0; i < width - 1; i++) {
          const start = k * layerStride + j * width + i;
          const sign = value[start] > 0;
          if (offsets.every(offset => (value[start + offset] > 0) === sign)) continue;
          for (const tetra of tetrahedra) {
            const inside = [], outside = [];
            for (const corner of tetra) {
              const index = start + offsets[corner];
              (value[index] > 0 ? inside : outside).push(index);
            }
            if (inside.length === 0 || outside.length === 0) continue;
            if (inside.length === 2) {
              const a = edgeVertex(inside[0], outside[0]), b = edgeVertex(inside[0], outside[1]);
              const c = edgeVertex(inside[1], outside[0]), d = edgeVertex(inside[1], outside[1]);
              face(a, b, c, inside[0]);
              face(c, b, d, inside[0]);
            } else {
              const single = inside.length === 1 ? inside[0] : outside[0];
              const other = inside.length === 1 ? outside : inside;
              face(...other.map(index => edgeVertex(single, index)), inside[0]);
            }
          }
        }
      }
    }
    if (!triangles.length) return;
    const geometry = new T.BufferGeometry();
    geometry.setIndex(triangles);
    geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new T.Float32BufferAttribute(normals, 3));
    geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
    geometry.setAttribute('uv', new T.Float32BufferAttribute(texcoords, 2));
    return makeMesh(geometry);
  }

  const distantChunks = new Map();
  const dirtyChunks = new Map();
  const readyChunks = new Map();
  const chunk = value => Math.floor(value / chunkSize);

  function include(bounds, list, edited = true) {
    for (let x = chunk(bounds.xMin); x <= chunk(bounds.xMax); x++) {
      for (let y = chunk(bounds.yMin); y <= chunk(bounds.yMax); y++) {
        for (let z = chunk(bounds.zMin); z <= chunk(bounds.zMax); z++) list.set(x + ',' + y + ',' + z, [x, y, z, edited]);
      }
    }
  }

  function revealInChunk(terrain, [col, row, line]) {
    showMinerals(terrain, {
        xMin: col * chunkSize - 0.42, xMax: (col + 1) * chunkSize + 0.42,
        yMin: row * chunkSize - 0.42, yMax: (row + 1) * chunkSize + 0.42,
        zMin: line * chunkSize - 0.42, zMax: (line + 1) * chunkSize + 0.42,
    });
  }

  function update(terrain, area, viewer) {
    if (area) {
      for (const id of minerals.keys()) {
        if (terrain.collected.has(id)) collect({id});
      }
      include(area,dirtyChunks);
      for (const id of dirtyChunks.keys()) {
        distantChunks.delete(id);
        readyChunks.get(id)?.mesh?.geometry.dispose();
        readyChunks.delete(id);
      }
      return;
    }
    readyChunks.forEach(({mesh}) => mesh?.geometry.dispose());
    distantChunks.clear();
    readyChunks.clear();
    dirtyChunks.clear();
    chunks.forEach(mesh => { scene.remove(mesh); mesh.geometry.dispose(); });
    chunks.clear();
    minerals.clear();
    rocks.clear();
    const changed = new Map();
    include({ xMin: -edge, xMax: edge, yMin: -spacing, yMax: 0, zMin: -edge, zMax: edge }, changed,false);
    for (const edit of terrain.cuts) include(Soil.bounds(edit, 0.25),changed);
    changed.forEach((entry,id) => {
      if (viewer && entry[3] && distanceToChunk(entry,viewer)>6) {
        distantChunks.set(id,entry);
        return;
      }
      replaceChunk(id,build(terrain,...entry),terrain);
      if (entry[3]) revealInChunk(terrain,entry);
    });
  }

  function distanceToChunk([x,y,z],viewer) {
    return Math.hypot((x+.5)*chunkSize-viewer.x,(y+.5)*chunkSize-viewer.y,(z+.5)*chunkSize-viewer.z);
  }

  function drain(terrain, viewer) {
    // Live edits still swap atomically. Stream older, distant chunks separately
    // so a new dig never waits for the entire mine to finish loading.
    if (!dirtyChunks.size && distantChunks.size) {
      const deadline=performance.now()+5;
      do {
        let closest=Infinity, id;
        for (const [key,entry] of distantChunks) {
          const distance=distanceToChunk(entry,viewer);
          if (distance<closest) { closest=distance; id=key; }
        }
        const entry=distantChunks.get(id);
        distantChunks.delete(id);
        replaceChunk(id,build(terrain,...entry),terrain);
        revealInChunk(terrain,entry);
      } while (distantChunks.size && performance.now()<deadline);
      return !distantChunks.size;
    }
    if (!dirtyChunks.size) return false;
    const center = [viewer.x/chunkSize-0.5,viewer.y/chunkSize-0.5,viewer.z/chunkSize-0.5];
    const distance = ([x,y,z]) => (x-center[0])**2+(y-center[1])**2+(z-center[2])**2;
    const queue = [...dirtyChunks].sort((a,b) => distance(a[1])-distance(b[1]));
    const deadline = performance.now()+4;
    for (const [key,entry] of queue) {
      dirtyChunks.delete(key);
      readyChunks.set(key,{entry,mesh:build(terrain,...entry)});
      if (performance.now() >= deadline) break;
    }
    if (dirtyChunks.size) return false;
    for (const [id,{entry,mesh}] of readyChunks) {
      replaceChunk(id,mesh,terrain);
      revealInChunk(terrain,entry);
    }
    readyChunks.clear();
    return true;
  }

  function collect(deposit) {
    const mesh = minerals.get(deposit.id);
    if (!mesh) return;
    rocks.remove(mesh);
    minerals.delete(deposit.id);
  }

  const raycaster = new T.Raycaster();
  function aim(origin, direction, distance) {
    raycaster.set(origin, direction);
    raycaster.far = Math.min(Excavation.shovelReach,distance + 0.025);
    const hit = raycaster.intersectObjects(rocks.children, true)[0];
    return hit ? { point: hit.point, deposit: hit.object.userData.deposit } : null;
  }

  return { update, drain, pending: () => dirtyChunks.size > 0, collect, aim, setLamps };
}
