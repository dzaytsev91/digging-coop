'use strict';

function makeWorld(container, seed) {
  const T = THREE;
  const scene = new T.Scene();
  scene.fog = new T.FogExp2(0xb59076, 0.0048);
  const camera = new T.PerspectiveCamera(67, 1, 0.045, 180);
  camera.rotation.order = 'YXZ';
  scene.add(camera);

  const renderer = new T.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  let resolutionScale = 1;
  let slowFrames = 0, fastFrames = 0;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.13;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.domElement.setAttribute('aria-hidden', 'true');
  container.append(renderer.domElement);
  const resize = () => {
    const { clientWidth: width, clientHeight: height } = container;
    camera.aspect = width / Math.max(1, height);
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.35,
      Math.sqrt(2_050_000 / Math.max(1,width*height))) * resolutionScale);
    renderer.setSize(width, height);
  };
  window.addEventListener('resize', resize);
  resize();

  let daylight = Daylight.atTime(Date.now());
  const sunDirection = new T.Vector3().copy(daylight.direction);
  const skyDirection = sunDirection.clone();
  const dayFog = new T.Color(0xb59076);
  const nightFog = new T.Color(0x020306);
  const sky = new T.Mesh(
    new T.SphereGeometry(130, 32, 16),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      uniforms: {
        sun: { value: skyDirection },
        direct: { value: daylight.direct },
        ambient: { value: daylight.ambient },
      },
      vertexShader: `
        varying vec3 direction;
        void main() {
          direction = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        }`,
      fragmentShader: `
        varying vec3 direction;
        uniform vec3 sun;
        uniform float direct;
        uniform float ambient;
        void main() {
          vec3 ray = normalize(direction);
          float t = smoothstep(-.105, .69, ray.y);
          vec3 base = mix(vec3(.88,.52,.28), vec3(.16,.36,.41), t);
          float sunDot = max(0., dot(ray, sun));
          float clouds = sin(ray.x*35. + sin(ray.z*18.)*2.) * sin(ray.z*27.+ray.y*36.);
          base += smoothstep(.49,.92,clouds) * smoothstep(.14,.28,ray.y) *
            (1.-smoothstep(.3,.55,ray.y)) * vec3(.10,.066,.044);
          base = mix(vec3(.00015,.00024,.0005), base, ambient);
          base += direct * (pow(sunDot, 100.) * vec3(.34,.20,.085) +
            pow(sunDot, 900.) * vec3(.38,.24,.085) +
            smoothstep(.99965,.99987,sunDot) * vec3(3.2,2.1,1.08));
          gl_FragColor = vec4(base, 1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }),
  );
  scene.add(sky);

  const hemisphere = new T.HemisphereLight(0xffe6c6, 0x7d625e, 0);
  scene.add(hemisphere);

  function daylightSource(direction, tint, intensity, resolution) {
    const light = new T.DirectionalLight(tint, intensity);
    light.target.position.set(0, -55, 0);
    light.position.copy(light.target.position).addScaledVector(direction, 90);
    light.castShadow = true;
    light.shadow.mapSize.set(resolution, resolution);
    light.shadow.bias = -0.00006;
    light.shadow.normalBias = 0.026;
    Object.assign(light.shadow.camera, { left: -28, right: 28, top: 28, bottom: -28, near: 1, far: 182 });
    light.shadow.camera.updateProjectionMatrix();
    scene.add(light, light.target);
    return light;
  }

  const sunLight = daylightSource(sunDirection, 0xffe1b5, 0, 2048);
  const fillLight = daylightSource(Daylight.skyFill, 0xb9dcec, 0, 1024);
  function material(color, props = {}) {
    return new T.MeshLambertMaterial({ color, ...props });
  }

  function box(parent, width, height, depth, x, y, z, mat) {
    const mesh = new T.Mesh(new T.BoxGeometry(width, height, depth), mat);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }

  const sand = material(0xb8754f);
  const concrete = material(0x756953);
  const dark = material(0x35443f);
  const teal = material(0x427b72);
  const cream = material(0xe4c390);
  const amber = material(0xf4af4c, { emissive: 0x533513 });
  const windowMat = material(0x527c72);
  const groundGeometry = new T.PlaneGeometry(178, 178, 78, 78);
  const landscapeVertices = groundGeometry.attributes.position;
  for (let i = 0; i < landscapeVertices.count; i++) {
    const x = landscapeVertices.getX(i);
    const z = landscapeVertices.getY(i);
    const distance = Math.max(Math.abs(x), Math.abs(z));
    const hills = Math.max(0, Math.min(1, (distance - 21) / 19));
    const elevation = Math.sin(x * 0.106 + Math.cos(z * 0.08)) * Math.cos(z * 0.107) * 7 +
      Math.sin(z * 0.13 - x * 0.09) * 2.3;
    landscapeVertices.setZ(i, -1.65 + elevation * hills);
  }
  // Scenery surrounds the excavation. A continuous plane here would cover the shaft at 1.65 m.
  const sourceIndices = groundGeometry.index.array;
  const surrounding = [];
  for (let i = 0; i < sourceIndices.length; i += 3) {
    const triangle = [sourceIndices[i], sourceIndices[i + 1], sourceIndices[i + 2]];
    const outside = [axis => landscapeVertices.getX(axis), axis => landscapeVertices.getY(axis)]
      .some(coord => triangle.every(index => coord(index) <= -Soil.edge) ||
        triangle.every(index => coord(index) >= Soil.edge));
    if (outside) surrounding.push(...triangle);
  }
  groundGeometry.setIndex(surrounding);
  groundGeometry.computeVertexNormals();
  const landscape = new T.Mesh(groundGeometry, material(0xa66a52, { flatShading: true }));
  landscape.name = 'Surrounding landscape';
  landscape.rotation.x = -Math.PI / 2;
  scene.add(landscape);
  box(scene, 57, 1.6, 15, 0, -0.82, -20.5, sand);
  box(scene, 57, 1.6, 15, 0, -0.82, 20.5, sand);
  box(scene, 16, 1.6, 26, -21, -0.82, 0, sand);
  box(scene, 16, 1.6, 26, 21, -0.82, 0, sand);

  // The station stays outside the diggable perimeter.
  const station = new T.Group();
  station.position.set(16.1, 0, 4.7);
  station.rotation.y = -Math.PI / 2;
  scene.add(station);
  box(station, 7.5, 0.24, 5.3, 0, 0.1, 0, concrete);
  box(station, 6, 2.9, 3.8, 0, 1.65, -0.25, teal);
  box(station, 6.4, 0.25, 4.2, 0, 3.12, -0.25, cream);
  box(station, 1.25, 2.32, 0.14, 0.95, 1.39, 1.69, dark);
  box(station, 1.6, 1.05, 0.12, -1.37, 1.91, 1.7, cream);
  box(station, 1.36, 0.84, 0.13, -1.37, 1.91, 1.77, windowMat);
  box(station, 0.05, 0.85, 0.14, -1.37, 1.91, 1.84, dark);
  box(station, 0.1, 0.25, 0.08, 0.53, 1.28, 1.8, amber);
  for (let i = 0; i < 13; i++) {
    box(station, 0.055, 2.68, 0.075, (i - 6) * 0.44, 1.62, -2.17, dark);
  }

  const signCanvas = document.createElement('canvas');
  signCanvas.width = 512;
  signCanvas.height = 96;
  const signContext = signCanvas.getContext('2d');
  signContext.fillStyle = '#273e35';
  signContext.fillRect(0, 0, 512, 96);
  signContext.fillStyle = '#efd593';
  signContext.textAlign = 'center';
  signContext.font = 'bold 53px system-ui';
  signContext.fillText('ГЕОСТАНЦИЯ', 256, 65);
  const signTexture = new T.CanvasTexture(signCanvas);
  signTexture.colorSpace = T.SRGBColorSpace;
  box(station, 3.1, 0.56, 0.06, 0, 2.8, 1.71, material(0xffffff, { map: signTexture }));

  const kiosk = new T.Group();
  kiosk.position.set(Excavation.shop.x, 0, Excavation.shop.z);
  kiosk.rotation.y = -Math.PI / 2;
  scene.add(kiosk);
  box(kiosk, 2.45, 0.18, 1.65, 0, 0.10, 0, concrete);
  box(kiosk, 2.27, 1.02, 0.88, 0, 0.63, -0.02, teal);
  box(kiosk, 2.54, 0.10, 1.19, 0, 1.18, 0.18, cream);
  for (const x of [-1.03, 1.03]) {
    box(kiosk, 0.12, 2.23, 0.12, x, 1.20, -0.37, dark);
    box(kiosk, 0.12, 2.23, 0.12, x, 1.20, 0.51, dark);
  }
  box(kiosk, 2.68, 0.16, 1.87, 0, 2.37, 0.03, teal);
  box(kiosk, 0.37, 0.22, 0.25, 0.63, 1.34, 0.25, dark);
  box(kiosk, 0.27, 0.13, 0.04, 0.63, 1.39, 0.39, windowMat);
  box(kiosk, 0.15, 0.17, 0.17, -0.73, 1.33, 0.2, amber);

  const banner = document.createElement('canvas');
  banner.width = 512;
  banner.height = 96;
  const bannerContext = banner.getContext('2d');
  bannerContext.fillStyle = '#294f46';
  bannerContext.fillRect(0, 0, 512, 96);
  bannerContext.fillStyle = '#ffe4ad';
  bannerContext.font = 'bold 51px system-ui';
  bannerContext.textAlign = 'center';
  bannerContext.fillText('СНАБЖЕНИЕ', 256, 65);
  const bannerTexture = new T.CanvasTexture(banner);
  bannerTexture.colorSpace = T.SRGBColorSpace;
  box(kiosk, 2.32, 0.43, 0.065, 0, 2.13, 0.85, material(0xffffff, { map: bannerTexture }));

  const mast = new T.Group();
  mast.position.set(14.5, 0, -4.5);
  scene.add(mast);
  for (const x of [-0.62, 0.62]) {
    box(mast, 0.13, 8.3, 0.15, x, 4.15, 0, dark);
    box(mast, 0.18, 0.19, 0.7, x, 0.12, 0, concrete);
  }
  for (let i = 1; i < 8; i++) {
    box(mast, 1.3, 0.09, 0.1, 0, i, 0, cream);
    box(mast, 1.54, 0.065, 0.09, 0, i + 0.49, 0, dark).rotation.z = (i % 2 ? 1 : -1) * 0.68;
  }
  box(mast, 0.18, 2.25, 0.18, 0, 9.1, 0, dark);
  box(mast, 0.34, 0.25, 0.34, 0, 10.1, 0, amber);
  box(mast, 3.4, 0.09, 0.16, 0, 8.65, 0, cream);
  box(mast, 2.7, 0.07, 0.15, 0, 9.35, 0, cream);

  const padX = 0.5;
  const padZ = 4.7;
  box(scene, 2.8, 0.13, 1.95, padX, 0.065, padZ, dark);
  for (let i = 0; i < 11; i++) {
    box(scene, 2.64, 0.018, 0.03, padX, 0.136, padZ - 0.8 + i * 0.16, teal);
  }
  for (const x of [-12.35, 12.35]) {
    for (const z of [-12.35, 12.35]) {
      box(scene, 0.1, 0.74, 0.1, x, 0.37, z, dark);
      box(scene, 0.22, 0.13, 0.22, x, 0.65, z, amber);
      box(scene, 0.5, 0.032, 0.13, x, 0.016, z, cream);
      box(scene, 0.13, 0.032, 0.5, x, 0.016, z, cream);
    }
  }

  const rockGeometry = new T.IcosahedronGeometry(1, 0);
  const rocks = [material(0x9c5e46), material(0xa47358), material(0x765957)];
  const plantMat = material(0x707a4e);
  for (let i = 0; i < 155; i++) {
    const n = offset => Excavation.noise(i, offset, 0, seed);
    const x = n(3) * 55 - 27.5;
    const z = n(7) * 53 - 26.5;
    if (Math.max(Math.abs(x), Math.abs(z)) < Soil.edge || (x > 12 && x < 20 && z > 0 && z < 9)) continue;
    const size = n(2) * 0.55 + 0.09;
    const rock = new T.Mesh(rockGeometry, rocks[i % rocks.length]);
    rock.position.set(x, size * 0.23, z);
    rock.rotation.set(n(8), n(9) * 6.28, n(10));
    rock.scale.set(size, size * 0.53, size * 0.77);
    scene.add(rock);
    if (i % 4 === 0) {
      for (let blade = -1; blade <= 1; blade++) {
        const stem = box(scene, 0.048, 0.36 + size, 0.035, x + blade * 0.13, 0.17, z + 0.2, plantMat);
        stem.rotation.z = blade * 0.4;
      }
    }
  }

  scene.traverse(object => {
    if (!object.isMesh || object === sky) return;
    object.castShadow = true;
    object.receiveShadow = true;
  });

  const terrainMeshes = makeTerrainMeshes(scene);
  const beamMaterial = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    blending: T.AdditiveBlending,
    uniforms: { brightness: { value: 0 } },
    vertexShader: `
      varying vec2 beamUV;
      void main() {
        beamUV = uv;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      varying vec2 beamUV;
      uniform float brightness;
      void main() {
        float core = pow(max(0., 1. - abs(2. * beamUV.x - 1.)), 2.2);
        float envelope = smoothstep(0., .08, beamUV.y) * (1. - smoothstep(.93, 1., beamUV.y));
        gl_FragColor = vec4(1., .78, .44, core * envelope * .057 * brightness);
      }`,
  });
  const sheetsPerRay = 3;
  const maxBeams = 180;
  const beamMesh = new T.InstancedMesh(new T.PlaneGeometry(1, 1), beamMaterial, maxBeams * sheetsPerRay);
  beamMesh.count = 0;
  beamMesh.frustumCulled = false;
  beamMesh.renderOrder = 2;
  scene.add(beamMesh);
  const beamTransform = new T.Object3D();
  const beamAlignment = new T.Quaternion();
  const beamTwist = new T.Quaternion();
  const up = new T.Vector3(0, 1, 0);
  let terrain;
  let daylightDirty = true, shadowDirty = true;
  let lastShadow = -Infinity;
  let rays = [];
  let skyOpenings;

  function updateDaylight(milliseconds) {
    const previous = daylight;
    daylight = Daylight.atTime(milliseconds);
    skyDirection.copy(daylight.direction);
    sky.material.uniforms.direct.value = daylight.direct;
    sky.material.uniforms.ambient.value = daylight.ambient;
    beamMaterial.uniforms.brightness.value = daylight.direct;
    scene.fog.color.copy(nightFog).lerp(dayFog, daylight.ambient);
    sunLight.intensity = 2.45 * daylight.direct;
    fillLight.intensity = 0.52 * daylight.ambient;
    hemisphere.intensity = 0.13 * daylight.ambient;
    amber.emissiveIntensity = daylight.ambient;
    if (daylight.ambient > 0 && previous.ambient === 0) shadowDirty = true;
    beamMesh.visible = daylight.direct > 0;
    if (!beamMesh.visible) return daylight.minuteOfDay;

    if (previous.direct === 0 || daylightDirty && lastShadow === -Infinity ||
        sunDirection.dot(skyDirection) < Math.cos(Math.PI / 180)) {
      sunDirection.copy(skyDirection);
      sunLight.position.copy(sunLight.target.position).addScaledVector(sunDirection, 90);
      const verticalSpan = 18 * sunDirection.y + 57 * Math.hypot(sunDirection.x, sunDirection.z);
      sunLight.shadow.camera.top = verticalSpan;
      sunLight.shadow.camera.bottom = -verticalSpan;
      sunLight.shadow.camera.updateProjectionMatrix();
      daylightDirty = true;
      shadowDirty = true;
    }
    return daylight.minuteOfDay;
  }

  function updateGround(nextTerrain, area) {
    terrain = nextTerrain;
    terrainMeshes.update(terrain, area);
    if (!area || area.yMax >= -0.15) {
      skyOpenings = undefined;
      daylightDirty = true;
    } else if (daylight.direct > 0 && rays.some(ray => touchesBeam(area,ray))) {
      daylightDirty = true;
    }
    shadowDirty = true;
  }

  function touchesBeam(area, ray) {
    const near = Math.max(0,-area.yMax / sunDirection.y);
    if (ray.length+0.38 < near) return false;
    const far = Math.max(near,-area.yMin / sunDirection.y);
    const x0 = ray.x - sunDirection.x*near, x1 = ray.x - sunDirection.x*far;
    const z0 = ray.z - sunDirection.z*near, z1 = ray.z - sunDirection.z*far;
    return Math.max(x0,x1)>=area.xMin && Math.min(x0,x1)<=area.xMax &&
      Math.max(z0,z1)>=area.zMin && Math.min(z0,z1)<=area.zMax;
  }

  function rebuildDaylight() {
    let count = 0;
    rays = [];
    daylightDirty = false;
    skyOpenings ??= [...Daylight.openings(terrain, 0.42)];
    beamAlignment.setFromUnitVectors(up, sunDirection);
    for (const {x, z} of skyOpenings) {
      if (count >= maxBeams * sheetsPerRay) break;
      const length = Daylight.beamLength(terrain, x, z, sunDirection);
      rays.push({x,z,length});
      if (length < 0.7) continue;
      beamTransform.position.set(x, 0, z).addScaledVector(sunDirection, -length * 0.5);
      beamTransform.scale.set(0.52, length, 1);
      for (let sheet = 0; sheet < sheetsPerRay; sheet++) {
        beamTwist.setFromAxisAngle(up, sheet * Math.PI / sheetsPerRay);
        beamTransform.quaternion.copy(beamAlignment).multiply(beamTwist);
        beamTransform.updateMatrix();
        beamMesh.setMatrixAt(count++, beamTransform.matrix);
      }
    }
    beamMesh.count = count;
    beamMesh.instanceMatrix.needsUpdate = true;
  }

  function collectDeposit(deposit) {
    terrainMeshes.collect(deposit);
    shadowDirty = true;
  }

  const impactRing = new T.Mesh(
    new T.RingGeometry(0.145, 0.161, 30),
    new T.MeshBasicMaterial({ color: 0xffe6ab, transparent: true, opacity: 0.65, side: T.DoubleSide }),
  );
  const ringNormal = new T.Vector3(0, 0, 1);
  scene.add(impactRing);

  const dustGeometry = new T.IcosahedronGeometry(0.044, 0);
  const dustMat = [material(0xc68a5d), material(0xe6b578), material(0x8e5846)];
  const dust = [];
  function burst(point) {
    for (let i = 0; i < 11; i++) {
      const chip = new T.Mesh(dustGeometry, dustMat[i % 3]);
      chip.scale.setScalar(0.5 + Math.random() * 0.85);
      chip.position.copy(point);
      const toward = camera.position.clone().sub(chip.position).normalize();
      chip.position.addScaledVector(toward, 0.08);
      const velocity = toward.multiplyScalar(1.8);
      velocity.add(new T.Vector3((Math.random() - 0.5) * 3, Math.random() * 2, (Math.random() - 0.5) * 3));
      dust.push({ chip, velocity, life: 0.38 + Math.random() * 0.28 });
      scene.add(chip);
    }
  }

  function animateDust(dt) {
    for (let i = dust.length - 1; i >= 0; i--) {
      const bit = dust[i];
      bit.life -= dt;
      bit.velocity.y -= 9 * dt;
      bit.chip.position.addScaledVector(bit.velocity, dt);
      bit.chip.rotation.x += 3 * dt;
      bit.chip.rotation.z += 6 * dt;
      if (bit.life <= 0) {
        scene.remove(bit.chip);
        dust.splice(i, 1);
      }
    }
  }

  const fixtures = new T.Group();
  scene.add(fixtures);
  const bulbs = new T.MeshBasicMaterial({ color: 0xffe6a5 });
  const lampLights = Array.from({length: 6}, () => {
    const light = new T.PointLight(0xffdfaa, 0, 9.5, 0.82);
    scene.add(light);
    return light;
  });
  const fixturesList = [];

  function addLamp(point) {
    const fixture = new T.Group();
    fixture.position.set(point.x, point.y, point.z);
    const globe = new T.Mesh(new T.SphereGeometry(0.081, 12, 8), bulbs);
    globe.scale.y = 1.28;
    fixture.add(globe);
    box(fixture, 0.19, 0.035, 0.19, 0, -0.104, 0, teal);
    box(fixture, 0.125, 0.022, 0.125, 0, 0.103, 0, dark);
    fixtures.add(fixture);
    fixturesList.push(fixture);
  }

  function setLamps(points) {
    fixtures.traverse(object => { if (object.isMesh) object.geometry.dispose(); });
    fixtures.clear();
    fixturesList.length = 0;
    for (const point of points) addLamp(point);
  }

  function applyLampLighting() {
    const nearest = fixturesList
      .map(fixture => ({ position: fixture.position, distance: fixture.position.distanceToSquared(camera.position) }))
      .filter(fixture => fixture.distance < 19 ** 2)
      .sort((a, b) => a.distance - b.distance);
    lampLights.forEach((light, index) => {
      const fixture = nearest[index];
      light.intensity = fixture ? 5.3 : 0;
      if (fixture) light.position.copy(fixture.position);
    });
  }

  const heldTool = new T.Group();
  camera.add(heldTool);
  const shaft = new T.Mesh(new T.CylinderGeometry(0.026, 0.033, 0.74, 8), material(0x9b6443));
  shaft.position.y = -0.16;
  heldTool.add(shaft);
  const bladeMat = material(0x86928e);
  const bladeShape = new T.Shape();
  bladeShape.moveTo(-0.15, 0.11);
  bladeShape.lineTo(0.15, 0.11);
  bladeShape.quadraticCurveTo(0.18, 0.0, 0.12, -0.13);
  bladeShape.quadraticCurveTo(0, -0.27, -0.12, -0.13);
  bladeShape.quadraticCurveTo(-0.18, 0.0, -0.15, 0.11);
  const blade = new T.Mesh(new T.ExtrudeGeometry(bladeShape, {
    depth: 0.025, bevelEnabled: true, bevelSize: 0.022, bevelThickness: 0.013, bevelSegments: 2,
  }), bladeMat);
  blade.position.y = 0.27;
  blade.rotation.z = Math.PI;
  heldTool.add(blade);
  box(heldTool, 0.064, 0.2, 0.047, 0, 0.22, 0.014, dark);
  heldTool.traverse(object => { if (object.isMesh) object.receiveShadow = true; });
  const toolColors = [0x899490, 0xa5ad9b, 0x7d9caa, 0xc3bb87, 0x6bb2a0, 0xc2d7cc];
  const detector = new T.Group();
  detector.name = 'Металлоискатель';
  camera.add(detector);
  detector.position.y = -0.91;
  detector.rotation.set(-0.2, 0.34, 0.28);
  const detectorDark = material(0x243b37);
  const coil = new T.Mesh(new T.TorusGeometry(0.129, 0.016, 8, 28), detectorDark);
  coil.rotation.x = -1.03;
  coil.scale.set(1,1.22,1);
  coil.position.set(0,0.22,-0.41);
  detector.add(coil);
  box(detector, 0.027, 0.038, 0.57, 0, 0.085, -0.15, dark).rotation.x = 0.34;
  box(detector, 0.145, 0.13, 0.21, 0, 0.115, 0.035, detectorDark);
  box(detector, 0.139, 0.103, 0.012, 0, 0.122, 0.143, dark);
  const detectorDisplay = document.createElement('canvas');
  detectorDisplay.width = 256;
  detectorDisplay.height = 176;
  const displayContext = detectorDisplay.getContext('2d');
  const displayTexture = new T.CanvasTexture(detectorDisplay);
  displayTexture.encoding = T.sRGBEncoding;
  const display = new T.Mesh(new T.PlaneGeometry(0.126, 0.087), new T.MeshBasicMaterial({
    map: displayTexture, toneMapped: false,
  }));
  display.position.set(0, 0.122, 0.15);
  detector.add(display);
  const detectorColors = ['#ff6e61', '#f4cb65', '#8affaa'];
  const distanceLabels = ['ДАЛЕКО', 'СРЕДНЕ', 'БЛИЗКО'];
  const aimLabels = ['ПОВЕРНИСЬ', 'УТОЧНИ', 'ТОЧНО'];
  const localSignal = new T.Vector3();
  const inverseLook = new T.Quaternion();
  let lastDisplay = '';

  function drawDetector(signal) {
    let direction = null;
    if (signal && signal.aimBand < 2) {
      localSignal.set(signal.dx, signal.dy, signal.dz)
        .applyQuaternion(inverseLook.copy(camera.quaternion).invert());
      const step = Math.PI / 4;
      if (Math.hypot(localSignal.x, localSignal.y) > signal.distance * 0.05) {
        direction = Math.round(Math.atan2(-localSignal.y, localSignal.x) / step);
      }
    }
    const distance = signal ? (Math.round(signal.distance * 2) / 2).toFixed(1).replace('.', ',') : '';
    const reading = signal ? [signal.distanceBand, signal.aimBand, distance, direction].join('/') : 'idle';
    if (reading === lastDisplay) return;
    lastDisplay = reading;

    const ctx = displayContext;
    ctx.fillStyle = '#0a1914';
    ctx.fillRect(0, 0, 256, 176);
    ctx.font = 'bold 24px monospace';
    ctx.fillStyle = signal ? detectorColors[signal.distanceBand] : '#a6bfaf';
    ctx.fillText(signal ? distanceLabels[signal.distanceBand] : 'ПОИСК', 14, 33);
    if (signal) ctx.fillText(distance + ' м', 155, 33);
    detectorColors.forEach((color, index) => {
      ctx.fillStyle = signal && index === signal.distanceBand ? color : '#254136';
      ctx.fillRect(14 + index * 78, 46, 72, 15);
    });

    if (signal) {
      const color = detectorColors[signal.aimBand];
      ctx.strokeStyle = color;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(51, 117, 33, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = color;
      if (direction === null) {
        ctx.font = 'bold 33px sans-serif';
        ctx.fillText(signal.aimBand === 2 ? '+' : '↶', 38, 129);
      } else {
        ctx.save();
        ctx.translate(51, 117);
        ctx.rotate(direction * Math.PI / 4);
        ctx.beginPath();
        ctx.moveTo(20, 0);
        ctx.lineTo(-14, -15);
        ctx.lineTo(-7, 0);
        ctx.lineTo(-14, 15);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      ctx.font = 'bold 22px monospace';
      ctx.fillText(aimLabels[signal.aimBand], 97, 112);
      for (let index = 0; index < 3; index++) {
        ctx.fillStyle = index <= signal.aimBand ? color : '#254136';
        ctx.fillRect(98 + index * 45, 127, 37, 10);
      }
    }
    displayTexture.needsUpdate = true;
  }

  function isLit(point) {
    return (daylight.direct > 0.015 && Daylight.visibility(terrain, point, sunDirection)) ||
      (daylight.ambient > 0.04 && Daylight.visibility(terrain, point, Daylight.skyFill)) ||
      fixturesList.some(fixture => fixture.position.distanceToSquared(point) < 9 ** 2);
  }

  const visitors = new Map();
  const uniforms = [0x498979,0xc0a16b,0x707bb0,0x9a675f];
  let remotePlayers = [];

  function updatePlayers(players) {
    remotePlayers = players;
    const present = new Set(players.map(player => player.id));
    for (const [id,avatar] of visitors) {
      if (present.has(id)) continue;
      scene.remove(avatar);
      avatar.traverse(part => {
        if (part.isMesh) part.geometry.dispose();
      });
      visitors.delete(id);
    }
    for (const player of players) {
      if (visitors.has(player.id)) continue;
      const avatar = new T.Group();
      const colors = uniforms[(Number(player.name.split(' ').at(-1)) || 0) % uniforms.length];
      const uniform = material(colors);
      const helmet = material(0xffc971);
      box(avatar,0.44,0.58,0.26,0,1.05,0,uniform);
      box(avatar,0.34,0.37,0.31,0,1.52,0,helmet);
      box(avatar,0.29,0.13,0.035,0,1.52,-0.17,dark);
      box(avatar,0.33,0.42,0.15,0,1.07,0.20,dark);
      for (const side of [-1,1]) {
        box(avatar,0.16,0.61,0.17,side*0.12,0.39,0,dark);
        box(avatar,0.105,0.46,0.13,side*0.28,1.01,0,uniform);
      }
      avatar.position.set(player.x,player.y,player.z);
      avatar.rotation.y = player.yaw;
      avatar.traverse(part => { if (part.isMesh) part.receiveShadow = true; });
      scene.add(avatar);
      visitors.set(player.id,avatar);
    }
  }

  function animatePlayers(dt) {
    const amount = 1 - Math.exp(-dt*23);
    for (const player of remotePlayers) {
      const avatar = visitors.get(player.id);
      if (!avatar) continue;
      avatar.position.x += (player.x-avatar.position.x)*amount;
      avatar.position.y += (player.y-avatar.position.y)*amount;
      avatar.position.z += (player.z-avatar.position.z)*amount;
      const angle = player.yaw-avatar.rotation.y;
      avatar.rotation.y += Math.atan2(Math.sin(angle),Math.cos(angle))*amount;
    }
  }

  function adjustResolution(dt) {
    if (dt > 0.028) {slowFrames++; fastFrames = 0;}
    else if (dt < 0.019) {fastFrames++; slowFrames = Math.max(0,slowFrames-1);}
    else {slowFrames = Math.max(0,slowFrames-1); fastFrames = 0;}
    const next = slowFrames >= 28 ? Math.max(0.65,resolutionScale-0.13) :
      fastFrames >= 180 ? Math.min(1,resolutionScale+0.07) : resolutionScale;
    if (next === resolutionScale) return;
    resolutionScale = next;
    slowFrames = fastFrames = 0;
    resize();
  }

  function render(frame) {
    sky.position.copy(camera.position);
    adjustResolution(frame.dt);
    const built = terrainMeshes.drain(terrain,camera.position);
    if (built) shadowDirty = true;
    const now = performance.now();
    const updateBeams = daylight.direct > 0 && daylightDirty;
    if (daylight.ambient > 0 && (built || now-lastShadow >= 145) && (shadowDirty || updateBeams)) {
      if (updateBeams) rebuildDaylight();
      renderer.shadowMap.needsUpdate = shadowDirty;
      shadowDirty = false;
      lastShadow = now;
    }
    applyLampLighting();
    heldTool.visible = frame.tool;
    const searching = frame.tool && frame.detector !== null;
    detector.position.x = -0.22;
    detector.position.z = -0.58;
    detector.position.y = T.MathUtils.lerp(detector.position.y, searching ? -0.26 : -0.91, Math.min(1, frame.dt * 8));
    detector.visible = detector.position.y > -0.82;
    if (detector.visible) drawDetector(searching ? frame.detector : null);
    const windup = Math.sin(Math.PI * frame.progress);
    heldTool.position.set(0.40 + frame.sway * 0.018, -0.25 - windup * 0.10 + frame.kick * 0.12,
      -0.73 + windup * 0.13 - frame.kick * 0.16);
    heldTool.rotation.set(-0.35 + windup * 0.35 - frame.kick * 0.65, -0.36, -0.53 + frame.kick * 0.3);
    blade.scale.setScalar(0.87 + frame.toolLevel * 0.13);
    bladeMat.color.setHex(toolColors[frame.toolLevel]);
    const exposed = frame.target && frame.targetLit;
    impactRing.visible = exposed && !frame.target.deposit;
    if (impactRing.visible) {
      const { point, normal } = frame.target;
      impactRing.position.copy(point).addScaledVector(normal, 0.016);
      impactRing.quaternion.setFromUnitVectors(ringNormal, normal);
      impactRing.scale.setScalar(1 - 0.24 * frame.kick);
    }
    animateDust(frame.dt);
    animatePlayers(frame.dt);
    renderer.render(scene, camera);
  }

  return { camera, render, aimDeposit: terrainMeshes.aim, updateGround, updateDaylight, collectDeposit, isLit, burst, updatePlayers, setLamps, addLamp };
}
