'use strict';

function makeWorld(container, seed) {
  const T = THREE;
  const scene = new T.Scene();
  scene.fog = new T.FogExp2(0xb59076, 0.0048);
  const camera = new T.PerspectiveCamera(67, 1, 0.045, 180);
  camera.rotation.order = 'YXZ';
  scene.add(camera);

  const mobile = matchMedia('(pointer: coarse)').matches;
  const pixelBudget = mobile ? 900_000 : 2_050_000;
  const renderer = new T.WebGLRenderer({ antialias: !mobile, powerPreference: 'high-performance' });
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
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, mobile ? 1.15 : 1.35,
      Math.sqrt(pixelBudget / Math.max(1,width*height))) * resolutionScale);
    renderer.setSize(width, height);
  };
  window.addEventListener('resize', resize);
  resize();

  let daylight = Daylight.atElapsed(0);
  const skyDirection = new T.Vector3().copy(daylight.direction);
  const moonDirection = new T.Vector3().copy(daylight.moonDirection);
  const lightDirection = skyDirection.clone();
  const dayFog = new T.Color(0xb59076);
  const nightFog = new T.Color(0x0b1628);
  const sunlightColor = new T.Color(0xffe1b5);
  const moonlightColor = new T.Color(0xabc6ff);
  const daylightSky = new T.Color(0xffe6c6);
  const moonlightSky = new T.Color(0x8ca9d8);
  const daylightGround = new T.Color(0x7d625e);
  const moonlightGround = new T.Color(0x394659);
  // Bake both the lunar relief and the hidden crater chains once at startup.
  const lunarCanvas = document.createElement('canvas');
  lunarCanvas.width = lunarCanvas.height = 512;
  const lunar = lunarCanvas.getContext('2d');
  const gradient = lunar.createRadialGradient(186,154,30,256,256,260);
  gradient.addColorStop(0,'#ffffff');
  gradient.addColorStop(.8,'#d7e5fa');
  gradient.addColorStop(1,'#94aecf');
  lunar.fillStyle = gradient;
  lunar.fillRect(0,0,512,512);
  let sample = 0;
  const lunarNoise = () => Soil.noise(sample++,17,3,1871);
  function crater(x,y,r,shade) {
    const relief = lunar.createRadialGradient(x+r*.26,y+r*.28,0,x,y,r);
    relief.addColorStop(0,'#a4b7ce');
    relief.addColorStop(.55,'#7186a4');
    relief.addColorStop(.76,'#354762');
    relief.addColorStop(.86,'#fff');
    relief.addColorStop(1,'rgba(226,237,255,0)');
    lunar.fillStyle = relief;
    lunar.globalAlpha = shade;
    lunar.fillRect(x-r,y-r,2*r,2*r);
  }
  for (const [x,y,r] of [[121,129,53],[166,82,21],[358,137,37],[408,100,14],
    [295,408,61],[219,443,19],[109,360,25],[418,338,32],[77,179,13]]) {
    crater(x,y,r,.34);
    for (let i=0;i<16;i++) {
      const angle = lunarNoise()*Math.PI*2, distance = r*(.92+lunarNoise()*.8);
      crater(x+distance*Math.cos(angle),y+distance*Math.sin(angle),2+lunarNoise()*6,.22);
    }
  }
  for (let i=0;i<760;i++) {
    crater(lunarNoise()*512,lunarNoise()*512,1.3+Math.pow(lunarNoise(),4)*9,.12+.28*lunarNoise());
  }

  // Irregular pits trace each stroke, using the same rim and shadow as nearby impacts.
  lunar.translate(191,301);
  lunar.scale(.81,.81);
  lunar.rotate(-.14);
  const chains = [
    [[-96,-15],[-68,-15]], [[-82,-15],[-82,15]],
    [[-59,-15],[-59,15],[-45,15],[-41,10],[-42,4],[-46,0],[-59,0]], [[-33,-15],[-33,15]],
    [[-9,15],[-9,-15],[10,-15]],
    [[40,-15],[20,-15],[20,15],[40,15]], [[20,0],[36,0]],
    [[51,-15],[51,15],[74,-15],[74,15]], [[56,-25],[61,-22],[68,-25]],
  ];
  for (const chain of chains) {
    for (let i=1;i<chain.length;i++) {
      const [x,y] = chain[i-1], dx = chain[i][0]-x, dy = chain[i][1]-y;
      const steps = Math.ceil(Math.hypot(dx,dy)/5.5);
      for (let j=i===1 ? 0 : 1;j<=steps;j++) {
        crater(x+dx*j/steps+lunarNoise()*2-1,y+dy*j/steps+lunarNoise()*2-1,
          4.1+lunarNoise()*1.7,.39+.23*lunarNoise());
      }
    }
  }
  for (let i=0;i<115;i++) {
    crater(lunarNoise()*248-130,lunarNoise()*88-44,1.5+4*lunarNoise(),.13+.2*lunarNoise());
  }
  const moonMap = new T.CanvasTexture(lunarCanvas);
  moonMap.colorSpace = T.SRGBColorSpace;
  const sky = new T.Mesh(
    new T.SphereGeometry(130, 32, 16),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      uniforms: {
        sun: { value: skyDirection },
        moon: { value: moonDirection },
        moonMap: { value: moonMap },
        direct: { value: daylight.direct },
        ambient: { value: daylight.ambient },
        moonlight: { value: daylight.moon },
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
        uniform vec3 moon;
        uniform sampler2D moonMap;
        uniform float direct;
        uniform float ambient;
        uniform float moonlight;
        void main() {
          vec3 ray = normalize(direction);
          float t = smoothstep(-.105, .69, ray.y);
          vec3 base = mix(vec3(.88,.52,.28), vec3(.16,.36,.41), t);
          float sunDot = max(0., dot(ray, sun));
          float moonDot = max(0., dot(ray, moon));
          float clouds = sin(ray.x*35. + sin(ray.z*18.)*2.) * sin(ray.z*27.+ray.y*36.);
          base += smoothstep(.49,.92,clouds) * smoothstep(.14,.28,ray.y) *
            (1.-smoothstep(.3,.55,ray.y)) * vec3(.10,.066,.044);
          vec3 night = vec3(.0018,.004,.012) + moonlight * pow(moonDot, 28.) * vec3(.027,.047,.09);
          if (moonlight > 0. && moonDot > .987) {
            vec3 right = normalize(cross(moon, vec3(0.,1.,0.)));
            vec3 up = cross(right, moon);
            vec2 disc = vec2(dot(ray,right), dot(ray,up)) / .15;
            float edge = 1. - smoothstep(.985,1.,length(disc));
            vec3 surface = texture2D(moonMap, .5 + .5 * disc).rgb;
            night = mix(night, surface * vec3(.85,.94,1.1), edge * moonlight);
          }
          base = mix(night, base, ambient);
          base += direct * (pow(sunDot, 100.) * vec3(.34,.20,.085) +
            pow(sunDot, 900.) * vec3(.38,.24,.085) +
            smoothstep(.99965,.99987,sunDot) * vec3(3.2,2.1,1.08));
          // A distant opening covers only a few pixels. Lift the visible sky alone.
          float deep = smoothstep(8., 65., -cameraPosition.y);
          base *= 1. + 4. * ambient * deep;
          base += vec3(.14,.28,.52) * deep * (1. - ambient);
          gl_FragColor = vec4(base, 1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }),
  );
  scene.add(sky);

  const hemisphere = new T.HemisphereLight(0xffe6c6, 0x7d625e, 0);
  scene.add(hemisphere);
  const diffuseField = Daylight.createDiffuseField(Soil.edge);
  const skyTexture = new T.DataTexture(diffuseField.data,diffuseField.width,diffuseField.width * diffuseField.layers);
  skyTexture.magFilter = skyTexture.minFilter = T.LinearFilter;
  skyTexture.needsUpdate = true;
  let skyFieldDirty = true;
  let lastSkyField = -Infinity;

  function applySkyExposure(material) {
    const compile = material.onBeforeCompile;
    material.customProgramCacheKey = () => compile.toString() + ':sky-exposure';
    material.onBeforeCompile = shader => {
      compile.call(material,shader);
      shader.uniforms.skyDay = sky.material.uniforms.ambient;
      shader.uniforms.skyExposure = {value:skyTexture};
      shader.vertexShader = 'varying vec3 skyExposurePosition;\n' + shader.vertexShader.replace(
        '#include <project_vertex>',
        'skyExposurePosition = (modelMatrix * vec4(transformed, 1.)).xyz;\n#include <project_vertex>',
      );
      shader.fragmentShader = `
        varying vec3 skyExposurePosition;
        uniform sampler2D skyExposure;
        uniform float skyDay;
        float sampleSkyExposure(vec3 point, out float shaft) {
          shaft = 0.;
          if (point.y >= 0.) return 1.;
          vec2 horizontal = (point.xz + ${Soil.edge.toFixed(1)}) / ${diffuseField.spacing.toFixed(1)};
          float width = ${diffuseField.width.toFixed(1)};
          float layers = ${diffuseField.layers.toFixed(1)};
          float depth = -point.y / ${diffuseField.spacing.toFixed(1)};
          if (any(lessThan(horizontal, vec2(0.))) ||
              any(greaterThanEqual(horizontal, vec2(width)))) return 0.;
          vec2 uv = clamp(horizontal, vec2(.5), vec2(width - .5)) / width;
          if (depth > 10.) {
            vec2 openDepth = texture2D(skyExposure, vec2(floor(horizontal) + .5) / vec2(width,width*layers)).gb * 255.;
            vec2 clear = smoothstep(vec2(0.), vec2(1.), openDepth - depth + .5);
            shaft = smoothstep(10., 18., depth) * max(clear.x, .45 * clear.y) * .34 / (1. - point.y * .018);
          }
          if (depth >= layers) return shaft;
          float slice = clamp(depth - .5, 0., layers - 1.);
          float lower = floor(slice);
          float upper = min(lower + 1., layers - 1.);
          float a = texture2D(skyExposure, vec2(uv.x, (uv.y + lower) / layers)).r;
          float b = texture2D(skyExposure, vec2(uv.x, (uv.y + upper) / layers)).r;
          return max(shaft, mix(a, b, fract(slice)));
        }
      ` + shader.fragmentShader.replace('#include <lights_fragment_end>', `
        #include <lights_fragment_end>
        vec3 airSide = skyExposurePosition + inverseTransformDirection(normal, viewMatrix) * .32;
        float shaft;
        float exposure = sampleSkyExposure(airSide, shaft);
        float bounce = min(.72, 2.4 * exposure);
        reflectedLight.indirectDiffuse *= mix(exposure, bounce, smoothstep(0., 2., -airSide.y));
        reflectedLight.indirectDiffuse += diffuseColor.rgb * (shaft * (3.4 + skyDay * 4.8));
      `);
    };
    return material;
  }

  const skyLight = new T.DirectionalLight(sunlightColor, 0);
  skyLight.target.position.set(0, -55, 0);
  skyLight.castShadow = true;
  skyLight.shadow.mapSize.setScalar(mobile ? 1024 : 2048);
  skyLight.shadow.bias = -0.00015;
  skyLight.shadow.normalBias = 0.045;
  Object.assign(skyLight.shadow.camera, { left: -30, right: 30, near: 1, far: 182 });
  scene.add(skyLight, skyLight.target);

  function material(color, props = {}) {
    return applySkyExposure(new T.MeshLambertMaterial({ color, ...props }));
  }

  function box(parent, width, height, depth, x, y, z, mat) {
    const mesh = new T.Mesh(new T.BoxGeometry(width, height, depth), mat);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }

  const sand = material(0xb8754f);
  const dark = material(0x35443f);
  const teal = material(0x427b72);
  const cream = material(0xe4c390);
  const amber = material(0xf4af4c, { emissive: 0x533513 });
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
  landscape.material.shadowSide = T.DoubleSide;
  landscape.name = 'Surrounding landscape';
  landscape.rotation.x = -Math.PI / 2;
  scene.add(landscape);
  box(scene, 57, 1.6, 15, 0, -0.82, -20.5, sand);
  box(scene, 57, 1.6, 15, 0, -0.82, 20.5, sand);
  box(scene, 16, 1.6, 26, -21, -0.82, 0, sand);
  box(scene, 16, 1.6, 26, 21, -0.82, 0, sand);

  // Timber grain runs along the local X axis of each board.
  const grain = document.createElement('canvas');
  grain.width = 512;
  grain.height = 96;
  const wood = grain.getContext('2d');
  wood.fillStyle = '#eddac0';
  wood.fillRect(0,0,512,96);
  let grainSeed = 17;
  function noise() {
    grainSeed = (grainSeed * 16807) % 2147483647;
    return grainSeed / 2147483647;
  }
  for (let i=0;i<620;i++) {
    wood.strokeStyle = i%3 ? '#46271524' : '#fff3cb55';
    const x = noise()*620-110, y = noise()*96;
    wood.beginPath();
    wood.moveTo(x,y);
    wood.quadraticCurveTo(x+60,y+noise()*7-3,x+noise()*200,y+noise()*3);
    wood.stroke();
  }
  for (let i=1;i<=5;i++) {
    wood.beginPath();
    wood.ellipse(142,56,i*6,i*1.6,0,0,Math.PI*2);
    wood.strokeStyle = '#4f301944';
    wood.stroke();
  }
  const grainMap = new T.CanvasTexture(grain);
  grainMap.colorSpace = T.SRGBColorSpace;
  const timber = new T.MeshLambertMaterial({map:grainMap});
  const hardware = new T.MeshLambertMaterial();
  const glow = new T.MeshBasicMaterial();
  for (const mat of [timber,hardware]) {
    mat.onBeforeCompile = shader => {
      shader.uniforms.campDay = sky.material.uniforms.ambient;
      shader.fragmentShader = 'uniform float campDay;\n' + shader.fragmentShader.replace(
        '#include <lights_fragment_end>',
        '#include <lights_fragment_end>\nreflectedLight.indirectDiffuse += diffuseColor.rgb * (.035 + .38 * campDay);'
      );
    };
  }
  const iron = 0x394040, rust = 0x99533a, brass = 0xe9aa55, pine = 0xeab579, oak = 0xa26442;
  const cube = new T.BoxGeometry();
  // Batch repeated parts per building to keep draw calls independent of board count.
  function building(x,z) {
    const group = new T.Group();
    group.position.set(x,0,z);
    group.rotation.y = -Math.PI/2;
    scene.add(group);
    const batches = new Map();
    function part(w,h,d,x,y,z,color,angle=0,mat=timber) {
      const obj = new T.Object3D();
      obj.position.set(x,y,z);
      obj.scale.set(w,h,d);
      obj.rotation.z = angle;
      if (!batches.has(mat)) batches.set(mat,[]);
      batches.get(mat).push({obj,color});
      return obj;
    }
    function finish() {
      for (const [mat,parts] of batches) {
        const mesh = new T.InstancedMesh(cube,mat,parts.length);
        parts.forEach(({obj,color},i)=>{
          obj.updateMatrix();
          mesh.setMatrixAt(i,obj.matrix);
          mesh.setColorAt(i,new T.Color(color));
        });
        group.add(mesh);
      }
    }
    return {group,part,finish};
  }

  const signs = [];
  function updateSigns() {
    for (const draw of signs) draw();
  }

  function plaque(base,key,w,h,y,z) {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 192;
    const c = canvas.getContext('2d');
    const map = new T.CanvasTexture(canvas);
    map.colorSpace = T.SRGBColorSpace;
    function draw() {
      c.fillStyle = '#263934';
      c.fillRect(0,0,1024,192);
      c.strokeStyle = '#d8a967';
      c.lineWidth = 5;
      c.strokeRect(12,12,1000,168);
      c.fillStyle = '#ffe1a0';
      c.font = 'bold 113px Georgia, serif';
      c.textAlign = 'center';
      c.direction = document.documentElement.dir;
      c.fillText(I18n.t(key).toLocaleUpperCase(I18n.locale),512,135,800);
      for (const x of [63,961]) {
        c.save();
        c.translate(x,96);
        c.rotate(Math.PI/4);
        c.fillRect(-18,-18,36,36);
        c.restore();
      }
      for (let i=0;i<2100;i++) {
        c.fillStyle = i%2 ? '#f3dbad21' : '#27180942';
        c.fillRect(noise()*1024,noise()*192,noise()*13,noise()*3);
      }
      map.needsUpdate = true;
    }
    signs.push(draw);
    draw();
    base.part(w+.09,h+.08,.09,0,y,z,oak);
    const face = new T.Mesh(new T.PlaneGeometry(w,h),new T.MeshBasicMaterial({map}));
    face.position.set(0,y,z+.048);
    base.group.add(face);
  }

  const station = building(16.1,4.7);
  const cabin = station.part;
  cabin(6.6,.24,4.8,0,.12,0,0x806950,0,hardware);
  cabin(5.96,2.77,3.8,0,1.6,-.25,0x50342b);
  for (let i=0;i<16;i++) {
    const tint = [0xc1875a,0xd39860,0xb87b4c,0xc88955][i%4];
    cabin(6,.166,3.86,0,.31+i*.173,-.25,tint);
  }
  for (let i=0;i<10;i++) cabin(6-i*.6,.092,3.84,0,3.04+i*.096,-.25,oak);
  for (const side of [-1,1]) {
    const a = -side*.31;
    cabin(3.64,.15,4.92,side*1.69,3.51,-.14,iron,a,hardware);
    for (let i=0;i<17;i++) cabin(3.65,.055,.05,side*1.69,3.603,i*.30-2.54,rust,a,hardware);
    cabin(3.68,.22,.15,side*1.69,3.51,2.36,pine,a);
    for (const z of [-2.13,1.7]) cabin(3,.21,.23,side*2.95,1.56,z,oak,Math.PI/2);
    cabin(2.94,.18,.2,side*2.95,1.56,2.17,oak,Math.PI/2);
    cabin(1.02,.13,.16,side*2.65,2.68,2.17,pine,-a*2.5);
    cabin(.86,.12,.8,side*.18,.28,2.04,oak);
  }
  cabin(6.55,.19,.3,0,3,2.12,oak);
  cabin(.42,1.55,.43,1.98,3.79,-.85,rust,0,hardware);
  cabin(.57,.14,.56,1.98,4.54,-.85,iron,0,hardware);
  for (const x of [-1.76,1.76]) {
    cabin(1.62,1.36,.1,x,1.68,1.74,oak);
    cabin(1.42,1.16,.06,x,1.68,1.82,0xffc270,0,glow);
    for (const dx of [-.7,0,.7]) cabin(.067,1.22,.11,x+dx,1.68,1.89,iron);
    for (const dy of [-.59,0,.59]) cabin(1.46,.064,.11,x,1.68+dy,1.89,iron);
    cabin(1.8,.11,.38,x,1.02,1.86,pine);
  }
  cabin(1.42,2.45,.15,0,1.43,1.77,pine);
  for (let i=0;i<7;i++) cabin(2.31,.167,.1,(i-3)*.172,1.39,1.87,0x47655c,Math.PI/2);
  for (const y of [.48,2.33]) cabin(1.21,.1,.07,0,y,1.96,iron);
  cabin(.76,.55,.08,0,1.89,1.95,iron);
  cabin(.66,.44,.05,0,1.89,2.01,0xffcb81,0,glow);
  cabin(.18,.07,.14,.4,1.25,2,brass,0,hardware);
  plaque(station,'station',2.92,.52,3.16,2.41);
  station.finish();

  const kiosk = building(Excavation.shop.x,Excavation.shop.z);
  const stall = kiosk.part;
  stall(2.44,.15,1.35,0,.08,0,iron);
  stall(2.2,1,.91,0,.62,0,oak);
  for (let i=0;i<13;i++) {
    stall(2.29,.168,.1,0,.21+i*.173,-.58,i%2 ? oak : 0xbc8357);
    stall(.91,.16,.085,(i-6)*.173,.63,.49,i%2 ? 0xb4784f : 0xd19256,Math.PI/2);
    stall(.087,.055,1.85,(i-6)*.212,2.47,.01,rust,0,hardware).rotation.x=.12;
  }
  stall(2.82,.12,1.88,0,2.42,.01,iron,0,hardware).rotation.x=.12;
  stall(2.89,.16,.15,0,2.31,.94,pine);
  for (const s of [-1,1]) {
    for (const z of [-.56,.54]) {
      stall(2.31,.15,.17,s*1.12,1.21,z,oak,Math.PI/2);
      for (const y of [.23,1.08,2.18]) stall(.18,.095,.2,s*1.12,y,z,iron,0,hardware);
    }
    stall(1.16,.105,.07,s*.52,.64,.568,pine,s*.66);
    stall(.59,.1,.13,s*.93,2.08,.54,pine,s*.83);
    for (const y of [.33,.96]) stall(.048,.048,.03,s*.93,y,.614,iron,0,hardware);
  }
  stall(2.46,.11,1.32,0,1.16,.1,pine);
  stall(2.37,.08,.105,0,.19,.55,oak);
  stall(2.12,.065,.37,0,1.69,-.35,pine);
  // Strapped supply crates and tins on the back shelf.
  for (let i=0;i<4;i++) {
    const x = -.76+i*.5, y = i%2 ? 1.37 : 1.87;
    stall(.41,.29,.29,x,y,-.35,i%2 ? 0x59766a : 0xd09255);
    for (const s of [-1,1]) stall(.036,.31,.31,x+s*.13,y,-.35,iron,0,hardware);
    stall(.11,.065,.02,x,y,-.2,brass,0,hardware);
    for (const s of [-1,1]) {
      const ty = i%2 ? 1.85 : 1.345;
      stall(.135,.235,.14,x+s*.085,ty,-.33,i%2 ? rust : 0x74928a,0,hardware);
      stall(.14,.035,.15,x+s*.085,ty+.11,-.33,brass,0,hardware);
    }
  }
  // Mechanical till, brass keys and a shallow tray of ore.
  stall(.45,.1,.36,.61,1.27,.31,iron,0,hardware);
  stall(.39,.23,.17,.61,1.41,.22,0x487068,0,hardware);
  stall(.29,.094,.02,.61,1.45,.312,0xbef2bf,0,glow);
  for (let i=0;i<5;i++) for (const z of [.365,.445]) stall(.045,.03,.044,.47+i*.07,1.332,z,brass,0,hardware);
  stall(.61,.084,.34,-.53,1.26,.32,oak);
  for (let i=0;i<9;i++) stall(.11,.116,.113,-.77+i%5*.119,1.34,.24+Math.floor(i/5)*.136,
    [0x47635f,0xea9d45,0x94babb][i%3],i*.8,hardware).rotation.x=i;
  plaque(kiosk,'supplies',2.34,.4,2.47,1.04);
  const shopLamps = [-.84,.84].map(x => {
    stall(.039,.28,.039,x,2.17,.77,iron,0,hardware);
    stall(.23,.054,.21,x,2.08,.77,iron,0,hardware);
    stall(.14,.183,.14,x,1.97,.77,0xffdf9a,0,glow);
    stall(.19,.035,.19,x,1.865,.77,iron,0,hardware);
    const light = new T.PointLight(0xffd69a,2.8,5,1.15);
    light.position.set(x,1.94,.69);
    kiosk.group.add(light);
    return light;
  });
  kiosk.finish();

  // Tapered timber headframe with a hoist wheel and signal beacon.
  const tower = building(14.5,-4.5);
  const beam = tower.part;
  for (const s of [-1,1]) {
    for (const t of [-1,1]) {
      beam(8.13,.19,.19,s*.84,4,t*.84,oak,Math.PI/2+s*.085).rotation.y=-s*t*Math.PI/4;
      beam(.44,.45,.44,s*1.32,.22,t*1.32,iron,0,hardware);
    }
    for (let i=0;i<5;i++) {
      const r = 1.32-.192*i;
      beam(r*2+.23,.15,.18,0,i*1.6,s*r,pine);
      beam(r*2+.23,.15,.18,s*r,i*1.6,0,pine).rotation.y=Math.PI/2;
      for (const t of [-1,1]) {
        const width = 2*r-.192, angle = t*Math.atan2(1.6,width);
        const length = Math.hypot(width,1.6);
        beam(length,.105,.093,0,i*1.6+.8,s*(r-.096),oak,angle).rotation.x=-s*.12;
        const cross = beam(length,.105,.093,s*(r-.096),i*1.6+.8,0,oak,angle);
        cross.rotation.order='YXZ';
        cross.rotation.y=Math.PI/2;
        cross.rotation.x=-s*.12;
      }
    }
  }
  beam(2.46,.24,1.84,0,8,0,oak);
  const wheel = new T.Mesh(new T.TorusGeometry(.79,.09,6,24),material(rust));
  wheel.position.set(0,8.75,.18);
  tower.group.add(wheel);
  for (let i=0;i<6;i++) beam(1.58,.075,.09,0,8.75,.18,brass,i*Math.PI/6,hardware);
  beam(.29,.29,1.03,0,8.75,0,iron,0,hardware);
  for (const s of [-1,1]) beam(1.45,.14,.12,s*.45,8.42,.51,pine,-s*.77);
  beam(.09,2.1,.09,-1.06,9.1,0,iron,0,hardware);
  beam(.21,.23,.21,-1.06,10.15,0,0xff5425,0,glow);
  tower.finish();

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

  const scenery = [];
  scene.traverse(object => {
    if (!object.isMesh || object === sky) return;
    object.castShadow = true;
    object.receiveShadow = true;
    scenery.push(object);
  });
  scene.updateMatrixWorld(true);
  const shopLampPositions = shopLamps.map(light => light.getWorldPosition(new T.Vector3()));
  const terrainMeshes = makeTerrainMeshes(scene,applySkyExposure);
  let terrain;
  let shadowDirty = true;
  let lastShadow = -Infinity;

  function updateDaylight(milliseconds) {
    const previous = daylight;
    daylight = Daylight.atElapsed(milliseconds);
    skyDirection.copy(daylight.direction);
    moonDirection.copy(daylight.moonDirection);
    sky.material.uniforms.direct.value = daylight.direct;
    sky.material.uniforms.ambient.value = daylight.ambient;
    sky.material.uniforms.moonlight.value = daylight.moon;
    scene.fog.color.copy(nightFog).lerp(dayFog, daylight.ambient);
    const sunlit = daylight.direct > 0;
    const sourceDirection = sunlit ? skyDirection : moonDirection;
    skyLight.intensity = sunlit ? 3.15 * daylight.direct : 0.44 * daylight.moon;
    skyLight.color.copy(sunlit ? sunlightColor : moonlightColor);
    hemisphere.intensity = 0.62 * daylight.ambient + 0.14 * daylight.moon;
    hemisphere.color.copy(moonlightSky).lerp(daylightSky,daylight.ambient);
    hemisphere.groundColor.copy(moonlightGround).lerp(daylightGround,daylight.ambient);
    amber.emissiveIntensity = daylight.ambient;

    if (skyLight.intensity > 0 && (lastShadow === -Infinity || (!previous.direct && !previous.moon) ||
        lightDirection.dot(sourceDirection) < Math.cos(Math.PI / 180))) {
      lightDirection.copy(sourceDirection);
      skyLight.position.copy(skyLight.target.position).addScaledVector(lightDirection, 90);
      const verticalSpan = 24 * lightDirection.y + 57 * Math.hypot(lightDirection.x, lightDirection.z);
      skyLight.shadow.camera.top = verticalSpan;
      skyLight.shadow.camera.bottom = -verticalSpan;
      skyLight.shadow.camera.updateProjectionMatrix();
      shadowDirty = true;
    }
    return daylight.minuteOfDay;
  }

  function updateGround(nextTerrain, area, viewer) {
    terrain = nextTerrain;
    terrainMeshes.update(terrain, area, viewer);
    if (!area || area.yMax > -diffuseField.spacing * diffuseField.layers) skyFieldDirty = true;
    else if (!skyFieldDirty && diffuseField.extendShafts(terrain,area)) skyTexture.needsUpdate = true;
    if (!area) shadowDirty = true;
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

  const thrown = new Map();
  const stick = new T.Group();
  const wrapper = new T.MeshBasicMaterial({color:0xe54228,fog:false});
  const stripe = new T.MeshBasicMaterial({color:0xffdf99,fog:false});
  const cord = new T.MeshBasicMaterial({color:0xff1426,fog:false,toneMapped:false});
  const tip = new T.MeshBasicMaterial({color:0xffca51,fog:false,toneMapped:false});
  const casing = new T.Mesh(new T.CylinderGeometry(.057,.057,.39,12),wrapper);
  stick.add(casing);
  const band = new T.CylinderGeometry(.059,.059,.027,12);
  for (const y of [-.125,.125]) {
    const ring = new T.Mesh(band,stripe);
    ring.position.y = y;
    stick.add(ring);
  }
  const curve = new T.QuadraticBezierCurve3(new T.Vector3(0,.19,0),
    new T.Vector3(-.005,.3,0),new T.Vector3(-.099,.325,0));
  stick.add(new T.Mesh(new T.TubeGeometry(curve,10,.013,6,false),cord));
  const spark = new T.Mesh(new T.IcosahedronGeometry(.022,0),tip);
  spark.position.copy(curve.v2);
  spark.name = 'spark';
  stick.add(spark);
  // One draw per active spill. The same cell centres and delays drive collision.
  const pools = new Map();
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let tremorX = 0, tremorY = 0;
  const lavaShape = new T.SphereGeometry(1,12,8);
  function makePool(flow) {
    const geometry = lavaShape.clone();
    const parts = flow.cells.concat(flow.streams ?? []);
    geometry.setAttribute('drain',new T.InstancedBufferAttribute(
      Float32Array.from(parts,p=>(p.until ?? 0)/1000),1));
    geometry.setAttribute('arrival',new T.InstancedBufferAttribute(
      Float32Array.from(parts,p=>p.delay/1000),1));
    const material = new T.ShaderMaterial({
      uniforms:{age:{value:0},opacity:{value:1}},side:T.DoubleSide,
      transparent:true,forceSinglePass:true,
      vertexShader:`
        attribute float arrival;
        attribute float drain;
        uniform float age;
        varying vec3 surface;
        void main() {
          float jet = step(.001,drain);
          float front = (age-arrival)/mix(.16,.24,jet);
          float fill = smoothstep(0.,1.,front+(arrival==0. ? .6 : 0.));
          fill *= 1.-jet*smoothstep(drain-1.4,drain,age);
          float still = (1.-jet)*smoothstep(5.,9.5,age);
          // Keep the cooling skin just outside the triangulated rock during the fade.
          vec3 local = position*vec3(.32,.20,.32)*fill*(1.+.08*still);
          local *= mix(1.,1.125,jet);
          local.y = min(local.y,.15*fill+.066*still);
          surface = (instanceMatrix*vec4(local,1.)).xyz;
          surface.y += (1.-still)*fill*.012*sin(6.*surface.x+age*3.)*sin(8.*surface.z-age*2.);
          gl_Position = projectionMatrix*viewMatrix*vec4(surface,1.);
        }`,
      fragmentShader:`
        uniform float age;
        uniform float opacity;
        varying vec3 surface;
        float hash(vec2 p) {
          vec3 q=fract(p.xyx*vec3(.1031,.11369,.13787));
          q+=dot(q,q.yzx+19.19);
          return fract((q.x+q.y)*q.z);
        }
        float grain(vec2 p) {
          vec2 b=floor(p),f=fract(p);
          f=f*f*(3.-2.*f);
          return mix(mix(hash(b),hash(b+vec2(1,0)),f.x),
                     mix(hash(b+vec2(0,1)),hash(b+1.),f.x),f.y);
        }
        void main() {
          float cool=smoothstep(4.,10.,age);
          vec2 p=surface.xz+surface.y*vec2(.51,-.47);
          float t=.18*(age-.1*pow(max(0.,age-5.),2.));
          p+=vec2(.12*grain(p*4.+t),.19*grain(p*3.-t));
          float n=grain(p*5.+vec2(t,-t))+.28*grain(p*13.-t)+.12*grain(p*37.);
          float edge=abs(n-.69);
          float fissure=1.-smoothstep(.01,.08,edge);
          float heat=(1.-smoothstep(.03,.46,edge))*(1.-cool);
          vec3 stone=vec3(.042,.024,.027)*(.5+grain(p*50.));
          vec3 color=mix(stone,vec3(1.,.064,.004),smoothstep(.03,.58,heat));
          color+=vec3(1.,.46,.018)*pow(heat,3.)+vec3(1.,.56,.055)*fissure*(1.-cool);
          gl_FragColor=vec4(color,opacity);
          #include <colorspace_fragment>
        }`
    });
    const mesh=new T.InstancedMesh(geometry,material,parts.length);
    const matrix=new T.Matrix4();
    const scale=flow.scale ?? 1;
    parts.forEach((p,i)=>mesh.setMatrixAt(i,matrix.makeScale(scale,scale,scale).setPosition(p.x,p.y,p.z)));
    mesh.frustumCulled=false;
    mesh.userData.lava = terrain.lava;
    scene.add(mesh);
    return mesh;
  }

  function showLava(active,now) {
    tremorX = tremorY = 0;
    for (const flow of active.values()) {
      if (!pools.has(flow)) pools.set(flow,makePool(flow));
      const age = Math.max(0,(now-flow.started)/1000);
      pools.get(flow).material.uniforms.age.value = Math.min(10,age);
      if (age < .68 && !reducedMotion.matches) {
        const distance = Math.hypot(camera.position.x-flow.x,camera.position.y-flow.y,camera.position.z-flow.z);
        const strength = (1-T.MathUtils.smoothstep(distance,2,9)) * (1-age/.68)**2;
        tremorX += strength*(.007*Math.sin(79*age+.7)+.003*Math.sin(143*age));
        tremorY += strength*(.013*Math.cos(88*age)+.005*Math.sin(157*age));
      }
    }
    for (const [flow,mesh] of pools) {
      if (active.get(flow.id) === flow) continue;
      const {age,opacity} = mesh.material.uniforms;
      const redirected = active.has(flow.id);
      if (!redirected) age.value = 10;
      // The physics changes in one tick, but terrain meshes are built over several
      // frames. Cover the old hole until the whole batch has been swapped in.
      if (terrain.lava === mesh.userData.lava && !mesh.userData.fadeStart) {
        if (!redirected && terrainMeshes.pending()) continue;
        mesh.userData.fadeStart = now;
      }
      if (mesh.userData.fadeStart) {
        opacity.value = 1 - T.MathUtils.smoothstep(now-mesh.userData.fadeStart,0,redirected ? 450 : 1200);
        if (opacity.value > 0) continue;
      }
      scene.remove(mesh);
      mesh.geometry.dispose();
      mesh.material.dispose();
      mesh.dispose();
      pools.delete(flow);
    }
  }

  function showThrows(flights,now) {
    for (const [id,mesh] of thrown) {
      if (!flights.some(item=>item.id===id)) {
        scene.remove(mesh);
        thrown.delete(id);
      }
    }
    for (const flight of flights) {
      let mesh = thrown.get(flight.id);
      if (!mesh) {
        mesh = stick.clone();
        mesh.userData.spark = mesh.getObjectByName('spark');
        scene.add(mesh);
        thrown.set(flight.id,mesh);
      }
      mesh.position.copy(flight);
      const age = Math.max(0,now-flight.started)/1000;
      const resting = !flight.vx && !flight.vy && !flight.vz;
      if (resting) mesh.rotation.set(0,.42,-Math.PI/2,'YXZ');
      else mesh.rotation.set(age*5,age*3,age*4,'YXZ');
      mesh.userData.spark.scale.setScalar(1.1 + .35*Math.sin(age*35) + .18*Math.sin(age*79));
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
  const bulbs = new T.MeshBasicMaterial({ color: 0xffe6a5, fog: false });
  const lampLights = Array.from({length: 6}, () => {
    const light = new T.PointLight(0xffdfaa, 0, 9.5, 0.82);
    scene.add(light);
    return light;
  });
  const fixturesList = [];

  // One depth-tested batch keeps even subpixel bulbs visible down a long shaft.
  const halos = new T.Points(new T.BufferGeometry(), new T.ShaderMaterial({
    transparent: true, depthWrite: false, blending: T.AdditiveBlending,
    vertexShader: `
      varying float strength;
      void main() {
        vec4 eye = modelViewMatrix * vec4(position, 1.);
        float d = length(eye.xyz);
        strength = smoothstep(2., 12., d);
        eye.xyz *= 1. - .135 / max(.2, d);
        gl_Position = projectionMatrix * eye;
        gl_PointSize = clamp(280. / max(1., d), 23., 70.);
      }`,
    fragmentShader: `
      varying float strength;
      void main() {
        float r = length(gl_PointCoord - .5) * 2.;
        float halo = pow(max(0., 1. - r), 2.);
        float core = 1. - smoothstep(.08, .28, r);
        gl_FragColor = vec4(vec3(1., .63, .22) * halo * .85 + vec3(1., .89, .61) * core, strength);
      }`,
  }));
  halos.frustumCulled = false;
  halos.visible = false;
  scene.add(halos);
  let halosDirty = false;


  function addLamp(point) {
    const fixture = new T.Group();
    fixture.position.set(point.x, point.y, point.z);
    const globe = new T.Mesh(new T.SphereGeometry(0.081, 12, 8), bulbs);
    globe.scale.y = 1.28;
    fixture.add(globe);
    box(fixture, 0.19, 0.035, 0.19, 0, -0.104, 0, teal);
    box(fixture, 0.125, 0.022, 0.125, 0, 0.103, 0, dark);
    if (point.anchor) {
      const support = new T.Vector3(point.anchor.x-point.x,point.anchor.y-point.y,point.anchor.z-point.z);
      const length = support.length();
      const bracket = box(fixture,0.06,length,0.06,support.x/2,support.y/2,support.z/2,dark);
      bracket.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),support.normalize());
    }
    fixture.traverse(part => {
      if (!part.isMesh || part === globe) return;
      part.castShadow = true;
      part.receiveShadow = true;
    });
    fixtures.add(fixture);
    fixturesList.push(fixture);
    halosDirty = true;
    shadowDirty = true;
  }

  function setLamps(points) {
    fixtures.traverse(object => { if (object.isMesh) object.geometry.dispose(); });
    fixtures.clear();
    fixturesList.length = 0;
    halosDirty = true;
    shadowDirty = true;
    for (const point of points) addLamp(point);
  }

  function applyLampLighting() {
    if (halosDirty) {
      terrainMeshes.setLamps(fixturesList.map(fixture => fixture.position),terrain);
      halos.geometry.dispose();
      halos.geometry = new T.BufferGeometry().setFromPoints(fixturesList.map(fixture => fixture.position));
      halos.visible = fixturesList.length > 0;
      halosDirty = false;
    }
    const nearest = fixturesList
      .map(fixture => ({ position: fixture.position, distance: fixture.position.distanceToSquared(camera.position) }))
      .sort((a, b) => a.distance - b.distance);
    if (pools.size) {
      for (const [flow,mesh] of pools) {
        const heat = 1-T.MathUtils.smoothstep(mesh.material.uniforms.age.value,0,10);
        if (!heat) continue;
        if (mesh.userData.fadeStart) continue;
        // Follow the moving front until the pool actually reaches the floor.
        let pool = flow.cells[0] ?? flow;
        const elapsed = mesh.material.uniforms.age.value*1000;
        if (pool.delay>elapsed) {
          pool = flow;
          for (const p of flow.streams ?? []) {
            if (p.delay<=elapsed && p.delay>=(pool.delay ?? 0)) pool=p;
          }
        }
        const position = new T.Vector3(pool.x,pool.y+.42,pool.z);
        nearest.push({position,distance:position.distanceToSquared(camera.position),
          heat});
      }
      nearest.sort((a,b)=>a.distance-b.distance);
    }
    lampLights.forEach((light, index) => {
      const fixture = nearest[index];
      light.color.setHex(fixture?.heat ? 0xff5412 : 0xffdfaa);
      light.intensity = fixture?.heat ? 5*fixture.heat : fixture ? 5.3 : 0;
      if (fixture) light.position.copy(fixture.position);
    });
  }

  // Camera-space tools. The chisel stays planted while the hammer arcs onto its cap.
  const kit = new T.Group(), hammer = new T.Group(), chisel = new T.Group();
  camera.add(kit);
  kit.add(hammer,chisel);
  const forged = material(0x536372), edgeSteel = material(0xb4c3cd);
  const grip = material(0x392c28), ash = material(0xb8753b), collar = material(0xe4a343);
  function turned(parent,top,bottom,length,y,finish) {
    const part = new T.Mesh(new T.CylinderGeometry(top,bottom,length,10),finish);
    part.position.y = y;
    parent.add(part);
    return part;
  }
  const cap = new T.Vector3(.13,-.17,-.60);
  const axis = new T.Vector3(-.105,.124,-.36).normalize();
  chisel.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),axis);
  turned(chisel,.034,.04,.035,.0175,edgeSteel);
  turned(chisel,.021,.024,.30,.18,forged);
  turned(chisel,.036,.034,.135,.116,grip);
  turned(chisel,.057,.055,.018,.052,collar);
  turned(chisel,.026,.037,.026,.19,collar);
  turned(chisel,.004,.022,.068,.36,edgeSteel);

  turned(hammer,.024,.03,.43,-.197,ash);
  turned(hammer,.031,.034,.20,-.327,grip);
  for (const y of [-.42,-.23,-.075]) turned(hammer,.034,.034,.014,y,collar);
  const head = new T.Group();
  hammer.add(head);
  head.rotation.x = -Math.PI/2;
  turned(head,.068,.063,.17,0,forged);
  for (const side of [-1,1]) {
    turned(head,.06,.06,.036,.095*side,edgeSteel);
    turned(head,.062,.062,.012,.077*side,grip);
  }
  box(hammer,.067,.024,.06,0,.065,0,ash);
  const hit = cap.clone().addScaledVector(axis,-.113);
  const rest = new T.Vector3(.34,-.065,-.52);
  const raised = new T.Vector3(.38,.095,-.42);
  function animateChisel({progress,kick,sway}) {
    const lift = T.MathUtils.smoothstep(progress,0,.76);
    const strike = Math.max(T.MathUtils.smoothstep(progress,.76,1),kick*kick);
    const narrow = Math.min(1,camera.aspect/.95);
    kit.scale.set(narrow,.84+.16*narrow,1);
    kit.position.y = sway*.006;
    chisel.position.copy(cap).addScaledVector(axis,kick*.026);
    hammer.position.copy(rest).lerp(raised,lift).lerp(hit,strike);
    hammer.rotation.set(.16-.74*lift+.91*strike,.66-.4*strike,.48-.32*lift+.37*strike,'YXZ');
    // Match the face normal at contact, independent of the viewing angle.
    hammer.rotation.x = T.MathUtils.lerp(hammer.rotation.x,.32,strike);
  }

  const heldTool = new T.Group();
  camera.add(heldTool);
  const shaft = new T.Mesh(new T.CylinderGeometry(0.026, 0.033, 0.74, 8), material(0x9b6443));
  shaft.position.y = -0.16;
  heldTool.add(shaft);
  const bladeMat = material(0x86928e, {vertexColors:true});
  const bladeShape = new T.Shape();
  bladeShape.moveTo(-0.15, 0.11);
  bladeShape.lineTo(0.15, 0.11);
  bladeShape.quadraticCurveTo(0.18, 0.0, 0.12, -0.13);
  bladeShape.quadraticCurveTo(0, -0.27, -0.12, -0.13);
  bladeShape.quadraticCurveTo(-0.18, 0.0, -0.15, 0.11);
  const blade = new T.Mesh(new T.ExtrudeGeometry(bladeShape, {
    depth: 0.025, bevelEnabled: true, bevelSize: 0.022, bevelThickness: 0.013, bevelSegments: 2,
  }), bladeMat);
  // Highlight the bevel and shade the steel without a separate material pass.
  const bladeVertices = blade.geometry.attributes.position;
  const finish = [];
  for (let i=0;i<bladeVertices.count;i++) {
    const x = bladeVertices.getX(i), y = bladeVertices.getY(i), z = bladeVertices.getZ(i);
    const shine = z > .037 ? .68 - y*1.55 + x*1.3 : z > .025 ? 1.65 : .47;
    finish.push(shine*.88,shine,shine*1.16);
  }
  blade.geometry.setAttribute('color',new T.Float32BufferAttribute(finish,3));
  blade.position.y = 0.27;
  blade.rotation.z = Math.PI;
  heldTool.add(blade);
  box(heldTool, 0.064, 0.2, 0.047, 0, 0.22, 0.014, dark);
  heldTool.traverse(object => { if (object.isMesh) object.receiveShadow = true; });
  const toolColors = [0x899490, 0xa5ad9b, 0x7d9caa, 0xc3bb87, 0x6bb2a0, 0xc2d7cc];
  const idleGrip = new T.Vector3(0.40, -0.29, -0.72);
  const strikingGrip = new T.Vector3(0.20, -0.39, -0.97);

  function animateShovel({progress, kick, sway}) {
    const brace = T.MathUtils.smoothstep(progress, 0, 0.35);
    const drive = T.MathUtils.smoothstep(progress, 0.35, 1);
    const returnStroke = T.MathUtils.smoothstep(kick, 0, 1);
    const lift = 4 * kick * (1 - kick);
    heldTool.position.copy(idleGrip);
    heldTool.position.y -= 0.075 * brace;
    heldTool.position.z += 0.11 * brace;
    heldTool.position.lerp(strikingGrip, drive);
    heldTool.position.x += sway * 0.015 * (1 - drive);
    heldTool.position.lerp(strikingGrip, returnStroke);
    heldTool.position.y += lift * 0.12;
    if (mobile) {
      const narrow = Math.min(1,camera.aspect / .95);
      heldTool.scale.setScalar(.68 + .32*narrow);
      heldTool.position.x *= narrow;
      heldTool.position.y -= .12*(1-narrow);
    }
    const pitch = T.MathUtils.lerp(-0.56 + 0.31 * brace, -1.80, drive);
    heldTool.rotation.set(T.MathUtils.lerp(pitch, -1.80, returnStroke) + 0.22 * lift, -0.11, 0.11);
  }

  const detector = new T.Group();
  detector.name = 'Металлоискатель';
  camera.add(detector);
  detector.visible = false;
  detector.scale.setScalar(0.42);
  detector.rotation.set(-0.2, 0.34, 0.28);
  const detectorDark = material(0x243b37, {emissive: 0x14241f});
  const coil = new T.Mesh(new T.TorusGeometry(0.129, 0.016, 8, 28), detectorDark);
  coil.rotation.x = -1.03;
  coil.scale.set(1,1.22,1);
  coil.position.set(0,0.22,-0.41);
  detector.add(coil);
  box(detector, 0.027, 0.038, 0.57, 0, 0.085, -0.15, dark).rotation.x = 0.34;
  box(detector, 0.145, 0.13, 0.21, 0, 0.115, 0.035, detectorDark);
  box(detector, 0.139, 0.103, 0.012, 0, 0.122, 0.143, dark);
  const screen = document.createElement('canvas');
  screen.width = 320;
  screen.height = 220;
  const meter = screen.getContext('2d');
  const meterTexture = new T.CanvasTexture(screen);
  meterTexture.encoding = T.sRGBEncoding;
  const display = new T.Mesh(new T.PlaneGeometry(0.126, 0.087),
    new T.MeshBasicMaterial({map: meterTexture, toneMapped: false}));
  display.position.set(0, 0.122, 0.15);
  detector.add(display);

  let lastLevel = 0;
  function drawSignal(strength) {
    const level = Math.ceil(strength / 10);
    if (level === lastLevel) return;
    lastLevel = level;
    meter.fillStyle = '#0c211f';
    meter.fillRect(0, 0, screen.width, screen.height);
    for (let i = 0; i < 10; i++) {
      const x = 18 + i * 29;
      const height = 36 + i * 13;
      const color = i < 4 ? '#ff9966' : i < 7 ? '#ffda70' : '#83ffc0';
      meter.fillStyle = i < level ? color : '#294942';
      meter.fillRect(x, 176 - height, 23, height);
      meter.fillStyle = '#72968a';
      meter.fillRect(x, 187, 23, 4);
    }
    meterTexture.needsUpdate = true;
  }

  const shadowProbe = new T.Raycaster();
  const shadowOrigin = new T.Vector3();
  const shadowHits = [];
  shadowProbe.far = 182;

  function isLit(point) {
    if (fixturesList.some(fixture => fixture.position.distanceToSquared(point) < 9 ** 2)) return true;
    if (shopLampPositions.some(position => position.distanceToSquared(point) < 3.5 ** 2)) return true;
    if (hemisphere.intensity * diffuseField.exposureAt(point) >= (point.y < -10 ? 0.05 : 0.062)) return true;
    if (skyLight.intensity <= 0.03 || !Daylight.visibility(terrain, point, lightDirection)) return false;
    shadowProbe.set(shadowOrigin.copy(point).addScaledVector(lightDirection, 0.055), lightDirection);
    shadowHits.length = 0;
    shadowProbe.intersectObjects(scenery, false, shadowHits);
    return shadowHits.length === 0;
  }

  const visitors = new Map();
  const uniforms = [0x498979,0xc0a16b,0x707bb0,0x9a675f];
  let remotePlayers = [];

  function drawNameplate(plate, name) {
    if (plate.userData.nickname === name) return;
    plate.userData.nickname = name;
    const map = plate.material.map;
    const {width,height} = map.image;
    const ctx = map.image.getContext('2d');
    ctx.clearRect(0,0,width,height);
    ctx.font = 'bold 53px system-ui, sans-serif';
    const textWidth = Math.min(ctx.measureText(name).width,width - 52);
    ctx.fillStyle = 'rgba(13,24,21,0.90)';
    ctx.beginPath();
    ctx.roundRect((width-textWidth)/2 - 20,12,textWidth+40,height-24,16);
    ctx.fill();
    ctx.fillStyle = '#f0f8e9';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(name,width/2,height/2,textWidth);
    map.needsUpdate = true;
  }

  function makeNameplate(name) {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 100;
    const map = new T.CanvasTexture(canvas);
    map.colorSpace = T.SRGBColorSpace;
    const plate = new T.Sprite(new T.SpriteMaterial({
      map, fog: false, depthWrite: false, toneMapped: false,
    }));
    plate.position.y = 1.90;
    plate.scale.set(1.4,0.273,1);
    drawNameplate(plate,name);
    return plate;
  }

  function updatePlayers(players) {
    remotePlayers = players;
    const present = new Set(players.map(player => player.id));
    for (const [id,avatar] of visitors) {
      if (present.has(id)) continue;
      scene.remove(avatar);
      shadowDirty = true;
      const {material: labelMaterial} = avatar.userData.nameplate;
      labelMaterial.map.dispose();
      labelMaterial.dispose();
      avatar.traverse(part => {
        if (part.isMesh) part.geometry.dispose();
      });
      visitors.delete(id);
    }
    for (const player of players) {
      const existing = visitors.get(player.id);
      if (existing) {
        drawNameplate(existing.userData.nameplate,player.name);
        continue;
      }
      const avatar = new T.Group();
      const colors = uniforms[Number.parseInt(player.id.slice(0,2),16) % uniforms.length];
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
      avatar.traverse(part => {
        if (!part.isMesh) return;
        part.castShadow = true;
        part.receiveShadow = true;
      });
      avatar.userData.nameplate = makeNameplate(player.name);
      avatar.add(avatar.userData.nameplate);
      scene.add(avatar);
      visitors.set(player.id,avatar);
      shadowDirty = true;
    }
  }

  function animatePlayers(dt) {
    const amount = 1 - Math.exp(-dt*23);
    for (const player of remotePlayers) {
      const avatar = visitors.get(player.id);
      if (!avatar) continue;
      const angle = player.yaw-avatar.rotation.y;
      const turn = Math.atan2(Math.sin(angle),Math.cos(angle));
      if (Math.hypot(player.x-avatar.position.x,player.y-avatar.position.y,player.z-avatar.position.z) > 0.02 ||
          Math.abs(turn) > 0.04) shadowDirty = true;
      avatar.position.x += (player.x-avatar.position.x)*amount;
      avatar.position.y += (player.y-avatar.position.y)*amount;
      avatar.position.z += (player.z-avatar.position.z)*amount;
      avatar.rotation.y += turn*amount;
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
    animatePlayers(frame.dt);
    const now = performance.now();
    if (hemisphere.intensity > 0 && skyFieldDirty && now-lastSkyField >= 150) {
      diffuseField.rebuild(terrain);
      skyTexture.needsUpdate = true;
      skyFieldDirty = false;
      lastSkyField = now;
    }
    if (skyLight.intensity > 0 && shadowDirty && (built || now-lastShadow >= 145)) {
      renderer.shadowMap.needsUpdate = true;
      shadowDirty = false;
      lastShadow = now;
    }
    applyLampLighting();
    detector.visible = frame.detectorStrength > 0;
    if (detector.visible) {
      drawSignal(frame.detectorStrength);
      const offset = Math.min(0.22, camera.aspect * 0.15);
      detector.position.set(-offset, -0.26 + frame.sway * 0.008, -0.58).multiplyScalar(detector.scale.x);
    }
    kit.visible = frame.tool && !!frame.chisel;
    heldTool.visible = frame.tool && !frame.chisel;
    if (kit.visible) animateChisel(frame);
    else animateShovel(frame);
    blade.scale.setScalar(0.87 + frame.toolLevel * 0.13);
    bladeMat.color.setHex(toolColors[frame.toolLevel]);
    const exposed = frame.target && frame.targetLit;
    impactRing.visible = exposed && !frame.target.deposit && !frame.target.lava;
    if (impactRing.visible) {
      const { point, normal } = frame.target;
      impactRing.position.copy(point).addScaledVector(normal, 0.016);
      impactRing.quaternion.setFromUnitVectors(ringNormal, normal);
      impactRing.scale.setScalar(1 - 0.24 * frame.kick);
    }
    animateDust(frame.dt);
    // Shift only the rendered frame. Aim, movement and network poses stay unchanged.
    const projection = camera.projectionMatrix.elements;
    const x = projection[8], y = projection[9];
    if (frame.tool) {
      projection[8] += tremorX/camera.aspect;
      projection[9] += tremorY;
    }
    renderer.render(scene, camera);
    projection[8] = x;
    projection[9] = y;
  }

  return { camera, render, updateSigns, showLava, showThrows, aimDeposit: terrainMeshes.aim, updateGround, updateDaylight, collectDeposit, isLit, burst, updatePlayers, setLamps, addLamp };
}
