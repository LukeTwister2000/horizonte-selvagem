import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { POIS, getTerrainHeight, riverX, WATER_LEVEL } from '../core/terrain.js';
import { createRadialTexture, createSignTexture } from './textures.js';
import { applyFresnelRimShader } from './shaders.js';

export class Structures {
  constructor(scene, renderUniforms = null) {
    this.scene = scene;
    this.renderUniforms = renderUniforms;
    this.stations = new Map();
    this.animated = [];
    this.smoke = [];
    this.fireflies = [];
    this.blenderLoaded = {
      stations: false,
      cabin: false,
      watchtower: false,
      radioTower: false,
      campfire: false,
    };
    this.materials = {
      wood: new THREE.MeshStandardMaterial({ color: 0x4a3524, roughness: 0.88 }),
      woodLight: new THREE.MeshStandardMaterial({ color: 0x766044, roughness: 0.82 }),
      woodDark: new THREE.MeshStandardMaterial({ color: 0x2a241c, roughness: 0.93 }),
      metal: new THREE.MeshStandardMaterial({ color: 0x455852, roughness: 0.28, metalness: 0.86 }),
      metalDark: new THREE.MeshStandardMaterial({ color: 0x17221f, roughness: 0.46, metalness: 0.68 }),
      concrete: new THREE.MeshStandardMaterial({ color: 0x77796e, roughness: 0.94 }),
      roof: new THREE.MeshStandardMaterial({ color: 0x273a32, roughness: 0.56, metalness: 0.35 }),
      glass: new THREE.MeshPhysicalMaterial({ color: 0x9fc4bc, roughness: 0.1, metalness: 0.12, clearcoat: 0.88 }),
      window: new THREE.MeshStandardMaterial({ color: 0xffd38a, emissive: 0xffb95e, emissiveIntensity: 1.9, roughness: 0.3 }),
      rope: new THREE.MeshStandardMaterial({ color: 0x7b6e52, roughness: 1 }),
    };
    if (this.renderUniforms) {
      for (const key of ['wood', 'woodLight', 'woodDark', 'metal', 'metalDark', 'concrete', 'roof']) {
        applyFresnelRimShader(this.materials[key], this.renderUniforms, {
          rimStrength: key.startsWith('metal') ? 0.46 : 0.26,
          rimPower: 3.3,
        });
      }
    }
  }

  prepareBlenderMesh(root, cloneMaterials = false) {
    const seen = new Set();
    root.traverse((obj) => {
      if (!obj.isMesh) return;
      obj.castShadow = !/glass|window/i.test(obj.material?.name ?? '');
      obj.receiveShadow = true;
      if (cloneMaterials && obj.material) {
        obj.material = obj.material.clone();
      }
      const mat = obj.material;
      if (!mat || seen.has(mat.uuid)) return;
      seen.add(mat.uuid);
      if (/chrome|steel|metal|brass|aluminum/i.test(mat.name)) {
        mat.envMapIntensity = 1.25;
      }
      if (this.renderUniforms && !/glass|window|beacon|screen|aviation|ember/i.test(mat.name)) {
        applyFresnelRimShader(mat, this.renderUniforms, {
          rimStrength: /chrome|steel|metal/i.test(mat.name) ? 0.46 : 0.25,
          rimPower: 3.2,
        });
      }
    });
  }

  hideProceduralMeshes(group, keepPredicate = () => false) {
    for (const child of group.children) {
      if (child.isLight || child.isSprite || keepPredicate(child)) continue;
      child.visible = false;
    }
  }

  async loadBlenderAssets(loadingManager) {
    const loader = new GLTFLoader(loadingManager);
    const loadSafe = (url) => loader.loadAsync(url).catch(() => null);
    const [stationGltf, cabinGltf, watchtowerGltf, radioGltf, campfireGltf] = await Promise.all([
      loadSafe('/assets/models/blender/research_station.glb'),
      loadSafe('/assets/models/blender/ranger_cabin.glb'),
      loadSafe('/assets/models/blender/watchtower.glb'),
      loadSafe('/assets/models/blender/radio_tower.glb'),
      loadSafe('/assets/models/blender/campfire.glb'),
    ]);

    if (stationGltf?.scene) {
      for (const station of this.stations.values()) {
        const clone = stationGltf.scene.clone(true);
        this.prepareBlenderMesh(clone, true);
        let beaconMat = null;
        let screenMat = null;
        clone.traverse((obj) => {
          if (!obj.isMesh || !obj.material) return;
          if (obj.material.name === 'Mat_Beacon') beaconMat = obj.material;
          if (obj.material.name === 'Mat_Screen') screenMat = obj.material;
        });
        this.hideProceduralMeshes(station.group, (child) => child === station.ring || child.userData?.keepSign);
        station.group.add(clone);
        if (beaconMat) station.beaconMaterial = beaconMat;
        if (screenMat) station.screenMaterial = screenMat;
      }
      this.blenderLoaded.stations = true;
    }

    if (cabinGltf?.scene && this.cabinGroup) {
      const model = cabinGltf.scene;
      this.prepareBlenderMesh(model, false);
      this.hideProceduralMeshes(this.cabinGroup, (child) => child.userData?.keepSign);
      this.cabinGroup.add(model);
      this.blenderLoaded.cabin = true;
    }

    if (watchtowerGltf?.scene && this.watchtowerGroup) {
      const model = watchtowerGltf.scene;
      this.prepareBlenderMesh(model, false);
      this.hideProceduralMeshes(this.watchtowerGroup);
      this.watchtowerGroup.add(model);
      this.blenderLoaded.watchtower = true;
    }

    if (radioGltf?.scene && this.radioTowerGroup) {
      const model = radioGltf.scene;
      this.prepareBlenderMesh(model, false);
      this.hideProceduralMeshes(this.radioTowerGroup);
      this.radioTowerGroup.add(model);
      model.traverse((obj) => {
        if (obj.isMesh && obj.material?.name === 'Mat_Aviation') {
          this.animated.push({ type: 'aviation', object: obj });
        }
      });
      this.blenderLoaded.radioTower = true;
    }

    if (campfireGltf?.scene && this.campfireGroup) {
      const model = campfireGltf.scene;
      this.prepareBlenderMesh(model, false);
      this.hideProceduralMeshes(this.campfireGroup);
      this.campfireGroup.add(model);
      this.blenderLoaded.campfire = true;
    }
  }

  build() {
    for (const poi of POIS.filter((item) => item.type === 'station')) this.createStation(poi);
    this.createCabin();
    this.createWatchtower(POIS.find((poi) => poi.id === 'watchtower'));
    this.createRadioTower(POIS.find((poi) => poi.id === 'summit'));
    this.createBridge();
    this.createWaterfall();
    this.createAncientSanctuary();
  }

  mesh(geometry, material, parent, position = [0, 0, 0], rotation = [0, 0, 0], shadows = true) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(...position);
    mesh.rotation.set(...rotation);
    mesh.castShadow = shadows;
    mesh.receiveShadow = shadows;
    parent.add(mesh);
    return mesh;
  }

  box(parent, size, position, material = this.materials.wood, rotation = [0, 0, 0]) {
    return this.mesh(new THREE.BoxGeometry(...size), material, parent, position, rotation);
  }

  cylinder(parent, radiusTop, radiusBottom, height, position, material = this.materials.wood, segments = 10, rotation = [0, 0, 0]) {
    return this.mesh(new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments), material, parent, position, rotation);
  }

  groupAt(x, z) {
    const group = new THREE.Group();
    group.position.set(x, getTerrainHeight(x, z), z);
    this.scene.add(group);
    return group;
  }

  createStation(poi) {
    const group = this.groupAt(poi.x, poi.z);
    group.name = poi.name;
    this.box(group, [4.8, 0.25, 3.8], [0, 0.05, 0], this.materials.concrete);
    this.box(group, [1.15, 1.45, 0.75], [-0.65, 0.85, 0.2], this.materials.metalDark);
    this.box(group, [0.85, 0.48, 0.025], [-0.65, 1.05, -0.19], this.materials.glass);
    const screenMaterial = new THREE.MeshStandardMaterial({ color: 0xd7a854, emissive: 0xd7a854, emissiveIntensity: 1.4, roughness: 0.35 });
    this.box(group, [0.48, 0.09, 0.035], [-0.65, 1.06, -0.215], screenMaterial);
    for (let i = 0; i < 3; i += 1) this.box(group, [0.75, 0.025, 0.03], [-0.65, 0.64 + i * 0.1, -0.2], this.materials.metal);
    this.cylinder(group, 0.065, 0.09, 6.8, [0.85, 3.45, 0.4], this.materials.metal, 10);
    for (let i = 0; i < 3; i += 1) {
      const angle = (i / 3) * Math.PI * 2;
      this.cylinder(group, 0.025, 0.025, 2.2, [0.85 + Math.cos(angle) * 0.55, 5.9 + i * 0.34, 0.4 + Math.sin(angle) * 0.55], this.materials.metal, 6, [Math.sin(angle) * 0.75, 0, Math.cos(angle) * 0.75]);
    }
    const solar = this.box(group, [2.35, 0.09, 1.5], [-1.35, 2.15, 0.35], this.materials.glass, [-0.35, 0, 0]);
    const solarGrid = new THREE.MeshStandardMaterial({ color: 0x152d37, metalness: 0.62, roughness: 0.25 });
    solar.material = solarGrid;
    for (let i = -2; i <= 2; i += 1) this.box(group, [0.018, 0.02, 1.47], [-1.35 + i * 0.44, 2.205, 0.35], this.materials.metal, [-0.35, 0, 0]);
    this.cylinder(group, 0.055, 0.055, 1.9, [-1.35, 1.15, 0.35], this.materials.metal, 8);

    const beaconMaterial = new THREE.MeshStandardMaterial({ color: 0xe9b968, emissive: 0xe9a84f, emissiveIntensity: 3.2, roughness: 0.25 });
    const beacon = this.mesh(new THREE.SphereGeometry(0.16, 12, 8), beaconMaterial, group, [0.85, 6.95, 0.4], [0, 0, 0], false);
    const ringMaterial = new THREE.MeshBasicMaterial({ color: 0xe3bd78, transparent: true, opacity: 0.45, depthWrite: false });
    const ring = this.mesh(new THREE.TorusGeometry(2.15, 0.025, 6, 64), ringMaterial, group, [0, 0.24, 0], [Math.PI / 2, 0, 0], false);
    const light = new THREE.PointLight(0xe9ad5d, 1.5, 13, 2);
    light.position.set(0.85, 6.7, 0.4);
    group.add(light);

    const signMaterial = new THREE.MeshBasicMaterial({ map: createSignTexture(poi.shortName, 'Rede Aurora · Estação de campo'), side: THREE.DoubleSide });
    const signBoard = this.box(group, [2.5, 0.85, 0.08], [0, 1.25, -2.2], this.materials.woodDark);
    const signFace = this.mesh(new THREE.PlaneGeometry(2.35, 0.72), signMaterial, group, [0, 1.25, -2.245], [0, Math.PI, 0], false);
    const signPostL = this.cylinder(group, 0.06, 0.06, 1.25, [-0.85, 0.62, -2.2], this.materials.wood, 8);
    const signPostR = this.cylinder(group, 0.06, 0.06, 1.25, [0.85, 0.62, -2.2], this.materials.wood, 8);
    for (const part of [signBoard, signFace, signPostL, signPostR]) part.userData.keepSign = true;
    this.stations.set(poi.id, { group, beaconMaterial, ring, ringMaterial, light, screenMaterial, activated: false });
  }

  createCabin() {
    const cabin = this.groupAt(70, 160);
    this.cabinGroup = cabin;
    cabin.name = 'Base do Guarda Florestal';
    this.box(cabin, [11.5, 0.65, 9], [0, 0.15, 0], this.materials.concrete);
    this.box(cabin, [10, 4.5, 7.2], [0, 2.65, 0], this.materials.wood);
    for (let i = 0; i < 13; i += 1) {
      const y = 0.65 + i * 0.33;
      this.cylinder(cabin, 0.17, 0.17, 10.4, [0, y, -3.62], this.materials.woodLight, 8, [0, 0, Math.PI / 2]);
      this.cylinder(cabin, 0.17, 0.17, 10.4, [0, y, 3.62], this.materials.woodLight, 8, [0, 0, Math.PI / 2]);
    }
    this.box(cabin, [6.4, 0.28, 5.2], [-2.65, 5.65, 0], this.materials.roof, [0, 0, 0.63]);
    this.box(cabin, [6.4, 0.28, 5.2], [2.65, 5.65, 0], this.materials.roof, [0, 0, -0.63]);
    this.box(cabin, [1.1, 3.4, 1.1], [2.8, 6.15, 1.3], this.materials.concrete);
    this.box(cabin, [1.35, 0.18, 1.35], [2.8, 7.88, 1.3], this.materials.concrete);
    this.box(cabin, [2.1, 3.25, 0.18], [0.2, 2.1, -3.72], this.materials.woodDark);
    this.box(cabin, [1.65, 0.09, 0.12], [0.2, 3.1, -3.84], this.materials.woodLight);
    this.mesh(new THREE.SphereGeometry(0.07, 8, 6), this.materials.metal, cabin, [0.85, 2.1, -3.86]);
    for (const x of [-3.1, 3.15]) {
      this.box(cabin, [2.25, 2.05, 0.12], [x, 2.85, -3.74], this.materials.window);
      this.box(cabin, [0.09, 2.1, 0.16], [x, 2.85, -3.84], this.materials.woodDark);
      this.box(cabin, [2.3, 0.09, 0.16], [x, 2.85, -3.84], this.materials.woodDark);
      this.box(cabin, [2.65, 0.16, 0.5], [x, 1.75, -3.82], this.materials.woodLight);
    }
    this.box(cabin, [11.2, 0.22, 3.2], [0, 0.65, -5.05], this.materials.woodLight);
    for (const x of [-5.1, 5.1]) {
      this.cylinder(cabin, 0.12, 0.14, 3.8, [x, 2.45, -5.8], this.materials.wood, 8);
      this.box(cabin, [0.18, 1.2, 0.18], [x, 1.35, -3.9], this.materials.woodLight);
    }
    this.box(cabin, [11.4, 0.2, 3.7], [0, 4.25, -5.05], this.materials.roof, [0.12, 0, 0]);
    const porchLight = new THREE.PointLight(0xffb75e, 18, 18, 2);
    porchLight.position.set(0, 3.5, -4.5);
    cabin.add(porchLight);
    const signMaterial = new THREE.MeshBasicMaterial({ map: createSignTexture('Base do Guarda', 'Reserva Aurora · Desde 1986'), side: THREE.DoubleSide });
    const cabinSign = this.mesh(new THREE.PlaneGeometry(3.4, 1.05), signMaterial, cabin, [-3.1, 4.35, -3.85], [0, Math.PI, 0], false);
    cabinSign.userData.keepSign = true;

    const smokeTexture = createRadialTexture(96, 'rgba(195,203,194,.42)', 'rgba(160,175,166,0)');
    for (let i = 0; i < 12; i += 1) {
      const material = new THREE.SpriteMaterial({ map: smokeTexture, transparent: true, opacity: 0.22, depthWrite: false, color: 0xb8c1b8 });
      const puff = new THREE.Sprite(material);
      puff.position.set(2.8, 8 + i * 0.75, 1.3);
      puff.scale.setScalar(0.7 + i * 0.14);
      puff.userData.offset = i / 12;
      cabin.add(puff);
      this.smoke.push(puff);
    }
    this.createCampfire(83, 154);
  }

  createCampfire(x, z) {
    const group = this.groupAt(x, z);
    this.campfireGroup = group;
    for (let i = 0; i < 5; i += 1) this.cylinder(group, 0.13, 0.16, 1.7, [0, 0.22, 0], this.materials.woodDark, 7, [Math.PI / 2, (i / 5) * Math.PI, 0]);
    const glow = new THREE.PointLight(0xff8638, 22, 19, 2);
    glow.position.set(0, 1.2, 0);
    group.add(glow);
    const texture = createRadialTexture(96, 'rgba(255,221,120,1)', 'rgba(255,76,10,0)');
    for (let i = 0; i < 7; i += 1) {
      const flame = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, color: i % 2 ? 0xffb43e : 0xff752d, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      flame.position.set((Math.random() - 0.5) * 0.6, 0.65 + Math.random() * 0.5, (Math.random() - 0.5) * 0.6);
      flame.scale.set(0.65, 1.25, 1);
      flame.userData.phase = Math.random() * Math.PI * 2;
      group.add(flame);
      this.animated.push({ type: 'flame', object: flame, light: i === 0 ? glow : null });
    }
  }

  createWatchtower(poi) {
    const tower = this.groupAt(poi.x + 9, poi.z + 3);
    this.watchtowerGroup = tower;
    tower.name = 'Torre de observação do Pinheiral';
    for (const x of [-2.5, 2.5]) {
      for (const z of [-2.5, 2.5]) this.cylinder(tower, 0.17, 0.28, 17, [x, 8.5, z], this.materials.woodDark, 9, [z * 0.008, 0, -x * 0.008]);
    }
    for (let y = 2; y < 16; y += 3) {
      for (const z of [-2.5, 2.5]) {
        this.box(tower, [6.6, 0.14, 0.14], [0, y, z], this.materials.woodLight, [0, 0, y % 2 ? 0.65 : -0.65]);
      }
      for (const x of [-2.5, 2.5]) this.box(tower, [0.14, 0.14, 6.6], [x, y, 0], this.materials.woodLight, [y % 2 ? 0.65 : -0.65, 0, 0]);
    }
    this.box(tower, [7, 0.35, 7], [0, 16.6, 0], this.materials.woodLight);
    this.box(tower, [5.5, 3.1, 5.5], [0, 18.25, 0], this.materials.wood);
    for (const side of [-1, 1]) {
      this.box(tower, [3.8, 1.35, 0.08], [0, 18.5, side * 2.79], this.materials.glass);
      this.box(tower, [0.08, 1.35, 3.8], [side * 2.79, 18.5, 0], this.materials.glass);
    }
    this.box(tower, [7.4, 0.3, 7.4], [0, 20.05, 0], this.materials.roof);
    this.cylinder(tower, 0.07, 0.07, 5.5, [0, 22.7, 0], this.materials.metal, 8);
    this.box(tower, [4, 0.07, 0.07], [0, 24.9, 0], this.materials.metal);
    for (let y = 0.6; y < 16.4; y += 0.48) this.box(tower, [1.2, 0.07, 0.09], [-2.7, y, -2.75], this.materials.metal);
    this.cylinder(tower, 0.04, 0.04, 16, [-3.25, 8.3, -2.75], this.materials.metal, 6);
    this.cylinder(tower, 0.04, 0.04, 16, [-2.15, 8.3, -2.75], this.materials.metal, 6);
  }

  createRadioTower(poi) {
    const tower = this.groupAt(poi.x + 8, poi.z + 5);
    this.radioTowerGroup = tower;
    tower.name = 'Antena do Pico Aurora';
    const height = 31;
    for (const [x, z] of [[-1.5, -1.5], [1.5, -1.5], [-1.5, 1.5], [1.5, 1.5]]) this.cylinder(tower, 0.055, 0.13, height, [x * 0.5, height / 2, z * 0.5], this.materials.metal, 7, [z * 0.018, 0, -x * 0.018]);
    for (let y = 2; y < height; y += 3) {
      this.box(tower, [2.1, 0.07, 0.07], [0, y, -0.8], this.materials.metal, [0, 0, y % 2 ? 0.75 : -0.75]);
      this.box(tower, [0.07, 0.07, 2.1], [-0.8, y, 0], this.materials.metal, [y % 2 ? 0.75 : -0.75, 0, 0]);
    }
    for (let i = 0; i < 3; i += 1) {
      const angle = (i / 3) * Math.PI * 2;
      this.box(tower, [0.48, 3.4, 0.22], [Math.cos(angle) * 1.3, 27, Math.sin(angle) * 1.3], this.materials.glass, [0, -angle, 0]);
    }
    const dish = this.mesh(new THREE.SphereGeometry(1.25, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.34), this.materials.metal, tower, [0, 20, 0], [Math.PI / 2.6, 0, 0]);
    dish.material.side = THREE.DoubleSide;
    const aviationMaterial = new THREE.MeshStandardMaterial({ color: 0xff4938, emissive: 0xff2b1a, emissiveIntensity: 4 });
    const light = this.mesh(new THREE.SphereGeometry(0.18, 10, 8), aviationMaterial, tower, [0, 31.2, 0], [0, 0, 0], false);
    this.animated.push({ type: 'aviation', object: light });
  }

  createBridge() {
    const z = -90;
    const x = riverX(z);
    const bridge = this.groupAt(x, z);
    const bankHeight = Math.max(getTerrainHeight(x - 24, z), getTerrainHeight(x + 24, z));
    const deckY = bankHeight + 0.45 - getTerrainHeight(x, z);
    this.bridge = { x, z, halfWidth: 24, halfDepth: 2.1, y: bankHeight + 0.45 };
    bridge.position.y = bankHeight + 0.45;
    for (let i = -23; i <= 23; i += 1) this.box(bridge, [0.88, 0.18, 4.2], [i, 0, 0], this.materials.woodLight);
    for (const side of [-1, 1]) {
      for (let i = -24; i <= 24; i += 4) this.cylinder(bridge, 0.075, 0.09, 1.65, [i, 0.8, side * 2], this.materials.woodDark, 8);
      this.box(bridge, [49, 0.09, 0.09], [0, 1.5, side * 2], this.materials.rope);
      this.box(bridge, [49, 0.07, 0.07], [0, 0.75, side * 2], this.materials.rope);
    }
    bridge.name = 'Ponte do rio Sereno';
  }

  createWaterfall() {
    const z = 260;
    const x = riverX(z);
    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(0xa8d7d2) } },
      vertexShader: 'varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
      fragmentShader: `varying vec2 vUv; uniform float uTime; uniform vec3 uColor;
        void main(){float flow=sin((vUv.y+uTime*.9)*65.0+sin(vUv.x*25.0)*2.0)*.5+.5;
        float strands=sin(vUv.x*85.0+sin(vUv.y*15.0))* .5+.5;
        float alpha=.18+flow*.18+strands*.22; alpha*=smoothstep(0.0,.08,vUv.y);
        gl_FragColor=vec4(mix(uColor,vec3(1.0),flow*.55),alpha);}`,
    });
    for (let i = 0; i < 3; i += 1) {
      const fall = this.mesh(new THREE.PlaneGeometry(3.2, 11, 1, 12), material, this.scene, [x - 3.2 + i * 3.2, WATER_LEVEL + 5.1, z + i * 0.25], [0, 0, 0], false);
      fall.name = 'Queda d’água do Vale das Águas';
    }
    this.waterfallMaterial = material;
    const foamTexture = createRadialTexture(64, 'rgba(225,245,238,.8)', 'rgba(190,225,220,0)');
    for (let i = 0; i < 24; i += 1) {
      const foam = new THREE.Sprite(new THREE.SpriteMaterial({ map: foamTexture, transparent: true, opacity: 0.4, depthWrite: false }));
      foam.position.set(x + (Math.random() - 0.5) * 12, WATER_LEVEL + 0.25 + Math.random(), z + 1 + Math.random() * 4);
      foam.scale.setScalar(0.6 + Math.random() * 1.5);
      foam.userData.phase = Math.random() * Math.PI * 2;
      this.scene.add(foam);
      this.animated.push({ type: 'foam', object: foam });
    }
  }

  createAncientSanctuary() {
    const poi = POIS.find((item) => item.id === 'ancient');
    const group = this.groupAt(poi.x, poi.z);
    for (let i = 0; i < 11; i += 1) {
      const angle = (i / 11) * Math.PI * 2;
      this.cylinder(group, 0.25, 0.38, 0.6 + (i % 3) * 0.18, [Math.cos(angle) * 11, 0.35, Math.sin(angle) * 11], this.materials.concrete, 7);
    }
    const signMaterial = new THREE.MeshBasicMaterial({ map: createSignTexture('Mata Antiga', 'Santuário da Araucária · 240 anos'), side: THREE.DoubleSide });
    this.box(group, [3.2, 1.1, 0.12], [7, 1.3, 4], this.materials.woodDark);
    this.mesh(new THREE.PlaneGeometry(3, 0.9), signMaterial, group, [7, 1.3, 3.93], [0, Math.PI, 0], false);
    this.cylinder(group, 0.09, 0.09, 1.4, [6, 0.65, 4], this.materials.wood, 8);
    this.cylinder(group, 0.09, 0.09, 1.4, [8, 0.65, 4], this.materials.wood, 8);
    const texture = createRadialTexture(48, 'rgba(233,255,149,1)', 'rgba(172,231,83,0)');
    for (let i = 0; i < 45; i += 1) {
      const firefly = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, color: 0xdfff8c, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.8 }));
      firefly.position.set((Math.random() - 0.5) * 26, 0.8 + Math.random() * 5, (Math.random() - 0.5) * 26);
      firefly.scale.setScalar(0.13 + Math.random() * 0.12);
      firefly.userData.origin = firefly.position.clone();
      firefly.userData.phase = Math.random() * Math.PI * 2;
      group.add(firefly);
      this.fireflies.push(firefly);
    }
  }

  getGroundHeight(x, z, terrainHeight) {
    if (this.bridge && Math.abs(x - this.bridge.x) < this.bridge.halfWidth && Math.abs(z - this.bridge.z) < this.bridge.halfDepth) return Math.max(terrainHeight, this.bridge.y);
    return terrainHeight;
  }

  update(delta, time, gameState) {
    if (this.waterfallMaterial) this.waterfallMaterial.uniforms.uTime.value = time;
    for (const [id, station] of this.stations) {
      const active = gameState?.activated.has(id) ?? false;
      station.activated = active;
      const color = active ? 0x82d79b : 0xe3bd78;
      station.beaconMaterial.color.setHex(color);
      station.beaconMaterial.emissive.setHex(color);
      station.beaconMaterial.emissiveIntensity = active ? 2.1 : 2.5 + Math.sin(time * 2.3) * 1.1;
      station.screenMaterial.color.setHex(color);
      station.screenMaterial.emissive.setHex(color);
      station.light.color.setHex(color);
      station.light.intensity = active ? 0.6 : 1.2 + Math.sin(time * 2.3) * 0.5;
      station.ringMaterial.color.setHex(color);
      station.ringMaterial.opacity = active ? 0.1 : 0.28 + Math.sin(time * 1.8) * 0.15;
      const scale = 1 + Math.sin(time * 1.8) * 0.08;
      station.ring.scale.setScalar(scale);
      station.ring.rotation.z += delta * 0.12;
    }
    for (const puff of this.smoke) {
      const phase = (time * 0.055 + puff.userData.offset) % 1;
      puff.position.y = 8 + phase * 9;
      puff.position.x = 2.8 + Math.sin(time * 0.4 + puff.userData.offset * 12) * phase * 2.2;
      puff.material.opacity = Math.sin(phase * Math.PI) * 0.19;
      puff.scale.setScalar(0.65 + phase * 2.3);
    }
    for (const item of this.animated) {
      if (item.type === 'flame') {
        const flicker = 0.85 + Math.sin(time * 11 + item.object.userData.phase) * 0.15;
        item.object.scale.y = 1.2 * flicker;
        item.object.position.y = 0.65 + Math.sin(time * 7 + item.object.userData.phase) * 0.12;
        if (item.light) item.light.intensity = 18 + Math.sin(time * 13) * 4;
      } else if (item.type === 'aviation') {
        item.object.visible = Math.sin(time * 2.4) > 0.5;
      } else if (item.type === 'foam') {
        item.object.position.x += Math.sin(time * 1.3 + item.object.userData.phase) * delta * 0.35;
        item.object.material.opacity = 0.25 + Math.sin(time * 2 + item.object.userData.phase) * 0.13;
      }
    }
    for (const firefly of this.fireflies) {
      const phase = firefly.userData.phase;
      firefly.position.x = firefly.userData.origin.x + Math.sin(time * 0.8 + phase) * 1.2;
      firefly.position.y = firefly.userData.origin.y + Math.sin(time * 1.1 + phase * 2) * 0.6;
      firefly.position.z = firefly.userData.origin.z + Math.cos(time * 0.7 + phase) * 1.1;
      firefly.material.opacity = 0.35 + Math.sin(time * 2.2 + phase) * 0.45;
    }
  }
}
