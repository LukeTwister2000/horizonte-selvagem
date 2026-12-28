import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { Water } from 'three/addons/objects/Water.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { WORLD_SIZE, WORLD_HALF, WATER_LEVEL, getTerrainHeight, mulberry32 } from '../core/terrain.js';
import { initWasmEngine, buildTerrainMeshWasm, isWasmReady } from '../core/wasmEngine.js';
import { createSharedRenderUniforms, applyTerrainPBRShader } from './shaders.js';
import { configureGroundTexture, createCloudTexture, createRadialTexture } from './textures.js';
import { Vegetation } from './Vegetation.js';
import { Structures } from './Structures.js';
import { Wildlife } from './Wildlife.js';
import { ExpeditionProps } from './ExpeditionProps.js';
import { Vehicle } from './Vehicle.js';
import { Npcs } from './Npcs.js';

const dayFog = new THREE.Color(0xa9c4bd);
const nightFog = new THREE.Color(0x07131b);
const sunsetFog = new THREE.Color(0xd39b76);
const tempColor = new THREE.Color();
const smoothstep = (min, max, value) => {
  const x = THREE.MathUtils.clamp((value - min) / (max - min), 0, 1);
  return x * x * (3 - 2 * x);
};

export class World {
  constructor(scene, renderer, loadingManager) {
    this.scene = scene;
    this.renderer = renderer;
    this.loadingManager = loadingManager;
    this.textureLoader = new THREE.TextureLoader(loadingManager);
    this.sunDirection = new THREE.Vector3(0, 1, 0);
    this.daylight = 1;
    this.wetness = 0;
    this.windTime = { value: 0 };
    this.renderUniforms = createSharedRenderUniforms();
    this.time = 0;
    this.weather = 'clear';
    this.weatherOverride = null;
    this.quality = 'high';
    this.clouds = [];
    this.wasmTerrainBuilt = false;
    this.createLights();
    this.createSky();
    this.createWater();
    this.createClouds();
    this.createStars();
    this.createRain();
  }

  async initialize() {
    await initWasmEngine();
    this.createTerrain();
    this.fallbackEnvironment = this.scene.environment;
    const hdr = await new HDRLoader(this.loadingManager).loadAsync('/assets/textures/kloofendal_48d_partly_cloudy_puresky_2k.hdr');
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    this.dayEnvironment = hdr;
    this.scene.background = hdr;
    this.scene.backgroundIntensity = 0.8;
    this.scene.backgroundRotation.y = 2.25;
    this.scene.environment = hdr;
    this.sky.visible = false;
    this.vegetation = new Vegetation(this.scene, this.loadingManager, this.windTime, this.renderUniforms);
    await this.vegetation.load();
    this.structures = new Structures(this.scene, this.renderUniforms);
    this.structures.build();
    this.wildlife = new Wildlife(this.scene);
    this.wildlife.build();
    this.expeditionProps = new ExpeditionProps(this.scene, this.renderUniforms);
    this.expeditionProps.build();
    const groundWithStructures = (x, z) => this.structures.getGroundHeight(x, z, getTerrainHeight(x, z));
    this.vehicle = new Vehicle(this.scene, groundWithStructures, () => this.vegetation?.treeData ?? [], this.renderUniforms);
    this.npcs = new Npcs(this.scene);
    await Promise.all([
      this.npcs.load(this.loadingManager),
      this.wildlife.loadInternetAnimals(this.loadingManager),
      this.vehicle.loadBlenderModel(this.loadingManager),
      this.structures.loadBlenderAssets(this.loadingManager),
      this.expeditionProps.loadBlenderAssets(this.loadingManager),
    ]);
  }

  createLights() {
    this.hemisphere = new THREE.HemisphereLight(0xc8e4ee, 0x35402b, 1.15);
    this.scene.add(this.hemisphere);
    this.sun = new THREE.DirectionalLight(0xffedcf, 3.1);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    Object.assign(this.sun.shadow.camera, { near: 5, far: 310, left: -55, right: 55, top: 55, bottom: -55 });
    this.sun.shadow.bias = -0.00015;
    this.sun.shadow.normalBias = 0.035;
    this.sun.shadow.radius = 2;
    this.scene.add(this.sun, this.sun.target);
    this.scene.fog = new THREE.FogExp2(dayFog.clone(), 0.00135);
  }

  createSky() {
    this.sky = new Sky();
    this.sky.scale.setScalar(4000);
    this.sky.material.uniforms.turbidity.value = 6.5;
    this.sky.material.uniforms.rayleigh.value = 1.35;
    this.sky.material.uniforms.mieCoefficient.value = 0.006;
    this.sky.material.uniforms.mieDirectionalG.value = 0.82;
    this.scene.add(this.sky);
  }

  createTerrain() {
    const segments = 256;
    const vertices = (segments + 1) ** 2;
    const indices = new Uint32Array(segments * segments * 6);
    let index = 0;
    for (let iz = 0; iz < segments; iz += 1) {
      for (let ix = 0; ix < segments; ix += 1) {
        const a = iz * (segments + 1) + ix;
        const b = a + 1;
        const c = a + segments + 1;
        const d = c + 1;
        indices[index++] = a;
        indices[index++] = c;
        indices[index++] = b;
        indices[index++] = b;
        indices[index++] = c;
        indices[index++] = d;
      }
    }

    const geometry = new THREE.BufferGeometry();
    const wasmMesh = isWasmReady() ? buildTerrainMeshWasm(segments) : null;
    if (wasmMesh) {
      geometry.setAttribute('position', new THREE.BufferAttribute(wasmMesh.positions, 3));
      geometry.setAttribute('normal', new THREE.BufferAttribute(wasmMesh.normals, 3));
      geometry.setAttribute('color', new THREE.BufferAttribute(wasmMesh.colors, 3));
      geometry.setAttribute('uv', new THREE.BufferAttribute(wasmMesh.uvs, 2));
      geometry.setIndex(new THREE.BufferAttribute(indices, 1));
      this.wasmTerrainBuilt = true;
    } else {
      const positions = new Float32Array(vertices * 3);
      const uvs = new Float32Array(vertices * 2);
      const colors = new Float32Array(vertices * 3);
      let p = 0;
      let u = 0;
      for (let iz = 0; iz <= segments; iz += 1) {
        const z = -WORLD_HALF + (iz / segments) * WORLD_SIZE;
        for (let ix = 0; ix <= segments; ix += 1) {
          const x = -WORLD_HALF + (ix / segments) * WORLD_SIZE;
          const y = getTerrainHeight(x, z);
          positions[p] = x;
          positions[p + 1] = y;
          positions[p + 2] = z;
          uvs[u] = ((x + WORLD_HALF) / WORLD_SIZE) * 135;
          uvs[u + 1] = ((z + WORLD_HALF) / WORLD_SIZE) * 135;
          p += 3;
          u += 2;
        }
      }
      geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      geometry.setIndex(new THREE.BufferAttribute(indices, 1));
      geometry.computeVertexNormals();
      const normals = geometry.attributes.normal;
      for (let i = 0; i < vertices; i += 1) {
        const x = positions[i * 3];
        const y = positions[i * 3 + 1];
        const z = positions[i * 3 + 2];
        const slope = 1 - normals.getY(i);
        const color = new THREE.Color();
        if (y < WATER_LEVEL + 1.4) color.setRGB(0.77, 0.74, 0.57);
        else if (slope > 0.22 || y > 65) color.setRGB(0.77, 0.77, 0.72);
        else if (x < -170) color.setRGB(0.62, 0.76, 0.55);
        else if (z < -60) color.setRGB(0.73, 0.83, 0.62);
        else color.setRGB(0.82, 0.88, 0.72);
        const variation = 0.91 + Math.sin(x * 0.12 + z * 0.08) * 0.045;
        color.multiplyScalar(variation);
        colors[i * 3] = color.r;
        colors[i * 3 + 1] = color.g;
        colors[i * 3 + 2] = color.b;
      }
      geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    }
    geometry.computeBoundingSphere();

    const diffuse = configureGroundTexture(this.textureLoader.load('/assets/textures/forest_ground_04_diff_2k.jpg'), true);
    const normal = configureGroundTexture(this.textureLoader.load('/assets/textures/forest_ground_04_nor_gl_2k.jpg'));
    const arm = configureGroundTexture(this.textureLoader.load('/assets/textures/forest_ground_04_arm_2k.jpg'));
    const terrainDiffuse = configureGroundTexture(this.textureLoader.load('/assets/textures/aerial_grass_rock_diff_2k.jpg'), true);
    const terrainNormal = configureGroundTexture(this.textureLoader.load('/assets/textures/aerial_grass_rock_nor_gl_2k.jpg'));
    const terrainArm = configureGroundTexture(this.textureLoader.load('/assets/textures/aerial_grass_rock_arm_2k.jpg'));
    const material = new THREE.MeshStandardMaterial({
      map: terrainDiffuse,
      normalMap: terrainNormal,
      normalScale: new THREE.Vector2(1.05, 1.05),
      aoMap: terrainArm,
      aoMapIntensity: 0.92,
      roughnessMap: terrainArm,
      roughness: 1,
      metalnessMap: terrainArm,
      metalness: 1,
      vertexColors: true,
      envMapIntensity: 0.52,
    });
    applyTerrainPBRShader(material, this.renderUniforms);
    this.terrain = new THREE.Mesh(geometry, material);
    this.terrain.name = 'Terreno procedural Rust/WASM — Reserva Aurora';
    this.terrain.receiveShadow = true;
    this.scene.add(this.terrain);
    this.createTrails(diffuse, normal);
  }

  createTrails(diffuse, normal) {
    const pathMaterial = new THREE.MeshStandardMaterial({
      map: diffuse,
      normalMap: normal,
      normalScale: new THREE.Vector2(0.45, 0.45),
      color: 0xb59a73,
      roughness: 1,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2,
    });
    const routes = [
      [[78, 174], [68, 135], [54, 96], [60, 55], [100, 4], [150, -62], [185, -120], [145, -215], [105, -295], [65, -365]],
      [[62, 140], [105, 205], [70, 250], [-42, 280]],
      [[60, 55], [20, -20], [-25, -78], [-60, -90]],
      [[-190, -90], [-230, -82], [-270, -90]],
    ];
    for (const route of routes) {
      const control = route.map(([x, z]) => new THREE.Vector3(x, getTerrainHeight(x, z) + 0.08, z));
      const curve = new THREE.CatmullRomCurve3(control, false, 'centripetal');
      const divisions = route.length * 24;
      const positions = [];
      const uv = [];
      const indices = [];
      for (let i = 0; i <= divisions; i += 1) {
        const t = i / divisions;
        const center = curve.getPoint(t);
        const tangent = curve.getTangent(t).setY(0).normalize();
        const side = new THREE.Vector3(-tangent.z, 0, tangent.x);
        const width = 1.3 + Math.sin(t * 47) * 0.18;
        for (const sign of [-1, 1]) {
          const x = center.x + side.x * width * sign;
          const z = center.z + side.z * width * sign;
          positions.push(x, getTerrainHeight(x, z) + 0.07, z);
          uv.push(sign < 0 ? 0 : 1, t * route.length * 7);
        }
        if (i < divisions) {
          const a = i * 2;
          indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
        }
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geometry.setIndex(indices);
      geometry.computeVertexNormals();
      const trail = new THREE.Mesh(geometry, pathMaterial);
      trail.receiveShadow = true;
      trail.name = 'Trilha de terra';
      this.scene.add(trail);
    }
  }

  createWater() {
    const normals = this.textureLoader.load('/assets/textures/waternormals.jpg');
    normals.wrapS = normals.wrapT = THREE.RepeatWrapping;
    this.water = new Water(new THREE.PlaneGeometry(WORLD_SIZE * 1.7, WORLD_SIZE * 1.7), {
      textureWidth: 1024,
      textureHeight: 1024,
      waterNormals: normals,
      sunDirection: this.sunDirection,
      sunColor: 0xffe3b0,
      waterColor: 0x165255,
      distortionScale: 1.85,
      fog: true,
      alpha: 0.90,
    });
    this.water.rotation.x = -Math.PI / 2;
    this.water.position.y = WATER_LEVEL;
    this.water.material.uniforms.size.value = 3.2;
    this.water.name = 'Lago e rio Sereno — reflexos planares dinâmicos';
    this.scene.add(this.water);
  }

  createClouds() {
    const texture = createCloudTexture();
    const random = mulberry32(7611);
    for (let i = 0; i < 24; i += 1) {
      const material = new THREE.SpriteMaterial({ map: texture, transparent: true, opacity: 0.18 + random() * 0.25, depthWrite: false, fog: true, color: 0xf4f7f2 });
      const cloud = new THREE.Sprite(material);
      cloud.position.set((random() - 0.5) * 2000, 155 + random() * 130, (random() - 0.5) * 2000);
      const scale = 160 + random() * 230;
      cloud.scale.set(scale * 1.8, scale, 1);
      cloud.userData.speed = 0.65 + random() * 0.65;
      this.clouds.push(cloud);
      this.scene.add(cloud);
    }
  }

  createStars() {
    const random = mulberry32(9812);
    const positions = [];
    for (let i = 0; i < 1400; i += 1) {
      const theta = random() * Math.PI * 2;
      const phi = Math.acos(0.08 + random() * 0.92);
      const radius = 1700;
      positions.push(Math.sin(phi) * Math.cos(theta) * radius, Math.cos(phi) * radius, Math.sin(phi) * Math.sin(theta) * radius);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    this.starMaterial = new THREE.PointsMaterial({ color: 0xddeaff, size: 1.45, transparent: true, opacity: 0, depthWrite: false, fog: false });
    this.stars = new THREE.Points(geometry, this.starMaterial);
    this.scene.add(this.stars);
    const moonMaterial = new THREE.SpriteMaterial({ map: createRadialTexture(128, 'rgba(232,241,238,1)', 'rgba(191,216,226,0)'), transparent: true, opacity: 0, fog: false, depthWrite: false });
    this.moon = new THREE.Sprite(moonMaterial);
    this.moon.scale.set(90, 90, 1);
    this.scene.add(this.moon);
  }

  createRain() {
    const random = mulberry32(662);
    const positions = new Float32Array(1500 * 3);
    for (let i = 0; i < positions.length; i += 3) {
      positions[i] = (random() - 0.5) * 65;
      positions[i + 1] = random() * 42;
      positions[i + 2] = (random() - 0.5) * 65;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.rain = new THREE.Points(geometry, new THREE.PointsMaterial({ color: 0xb7d0d5, size: 0.055, transparent: true, opacity: 0.48, depthWrite: false }));
    this.rain.visible = false;
    this.rain.frustumCulled = false;
    this.scene.add(this.rain);
  }

  setQuality(quality) {
    this.quality = quality;
    const size = quality === 'high' ? 2048 : quality === 'medium' ? 1024 : 512;
    this.sun.shadow.mapSize.set(size, size);
    if (this.sun.shadow.map) {
      this.sun.shadow.map.dispose();
      this.sun.shadow.map = null;
    }
    this.sun.castShadow = quality !== 'low';
    this.vegetation?.setQuality(quality);
  }

  setWeather(weather) {
    this.weatherOverride = weather;
  }

  update(delta, elapsed, dayTime, playerPosition, gameState) {
    this.time += delta;
    this.windTime.value = this.time;
    this.water.material.uniforms.time.value += delta * 0.42;

    const solarAngle = ((dayTime - 6) / 12) * Math.PI;
    const elevation = Math.sin(solarAngle);
    this.sunDirection.set(Math.cos(solarAngle), elevation, -0.38).normalize();
    this.daylight = smoothstep(-0.13, 0.2, elevation);
    const sunset = (1 - smoothstep(0.03, 0.42, Math.abs(elevation))) * smoothstep(-0.18, 0.08, elevation);
    this.sky.material.uniforms.sunPosition.value.copy(this.sunDirection);
    this.sky.material.uniforms.rayleigh.value = 0.25 + this.daylight * 1.15 + sunset * 0.7;
    this.sky.material.uniforms.turbidity.value = 5 + sunset * 6;

    this.sun.intensity = 0.03 + this.daylight * 2.55;
    this.sun.color.set(0xffedcf).lerp(new THREE.Color(0xff9a52), sunset * 0.76);
    this.hemisphere.intensity = 0.16 + this.daylight * 0.78;
    this.scene.environmentIntensity = 0.14 + this.daylight * 0.46;
    tempColor.copy(nightFog).lerp(dayFog, this.daylight).lerp(sunsetFog, sunset * 0.54);
    this.scene.fog.color.copy(tempColor);
    this.scene.fog.density = 0.00088 + (1 - this.daylight) * 0.0005 + (this.weather === 'rain' ? 0.001 : 0);

    // Sync 12-technique shared shader uniforms (Volumetric Fog, Caustics, Rim Light, SSS, Rain Wetness)
    const targetWetness = this.weather === 'rain' ? 1.0 : 0.0;
    this.wetness = THREE.MathUtils.damp(this.wetness, targetWetness, 0.45, delta);
    this.renderUniforms.uTime.value = this.time;
    this.renderUniforms.uSunDir.value.copy(this.sunDirection);
    this.renderUniforms.uSunColor.value.copy(this.sun.color);
    this.renderUniforms.uFogColor.value.copy(tempColor);
    this.renderUniforms.uDaylight.value = this.daylight;
    this.renderUniforms.uWetness.value = this.wetness;
    this.renderUniforms.uVolumetricDensity.value = this.volumetricFogEnabled === false
      ? 0.0
      : 0.00115 + (1 - this.daylight) * 0.00045 + sunset * 0.00035 + this.wetness * 0.00075;

    if (this.dayEnvironment) {
      const useHDR = this.daylight > 0.12;
      this.scene.background = useHDR ? this.dayEnvironment : null;
      this.scene.environment = useHDR ? this.dayEnvironment : this.fallbackEnvironment;
      this.scene.backgroundIntensity = 0.72 + this.daylight * 0.14;
      this.sky.visible = !useHDR;
    }
    this.starMaterial.opacity = Math.pow(1 - this.daylight, 1.7) * 0.9;
    this.moon.material.opacity = Math.pow(1 - this.daylight, 1.4);
    this.moon.position.copy(playerPosition).addScaledVector(this.sunDirection, -1400);
    this.moon.position.y = Math.max(250, this.moon.position.y);

    // Texel-snapped Soft Directional Shadows follow the player without shimmering
    const snap = 0.5;
    const sx = Math.round(playerPosition.x / snap) * snap;
    const sz = Math.round(playerPosition.z / snap) * snap;
    this.sun.target.position.set(sx, playerPosition.y, sz);
    this.sun.position.set(sx, playerPosition.y, sz).addScaledVector(this.sunDirection, 145);
    this.sun.position.y = Math.max(playerPosition.y + 38, this.sun.position.y);
    this.sun.target.updateMatrixWorld();
    this.water.material.uniforms.sunDirection.value.copy(this.sunDirection);
    this.water.material.uniforms.sunColor.value.copy(this.sun.color);
    this.water.material.uniforms.waterColor.value.set(this.daylight > 0.3 ? 0x165255 : 0x071d2c);

    for (const cloud of this.clouds) {
      cloud.position.x += delta * cloud.userData.speed;
      if (cloud.position.x > 1100) cloud.position.x = -1100;
      cloud.material.color.setScalar(0.25 + this.daylight * 0.75);
    }
    this.stars.position.set(playerPosition.x, 0, playerPosition.z);

    const automaticRain = elapsed > 210 && elapsed % 510 > 365;
    this.weather = this.weatherOverride ?? (automaticRain ? 'rain' : 'clear');
    this.rain.visible = this.weather === 'rain';
    if (this.rain.visible) {
      this.rain.position.set(playerPosition.x, playerPosition.y - 3, playerPosition.z);
      const positions = this.rain.geometry.attributes.position;
      for (let i = 0; i < positions.count; i += 1) {
        let y = positions.getY(i) - delta * 26;
        if (y < 0) y += 42;
        positions.setY(i, y);
      }
      positions.needsUpdate = true;
    }
    this.vegetation?.update(playerPosition, delta);
    this.structures?.update(delta, this.time, gameState);
    this.wildlife?.update(delta, this.time, playerPosition);
    this.npcs?.update(delta, this.time, playerPosition);
    this.expeditionProps?.update(delta, this.time, gameState);
    if (!this.vehicle?.occupied) this.vehicle?.updateVisual(delta);
  }
}
