import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { WORLD_HALF, WATER_LEVEL, POIS, SPAWN, getTerrainHeight, mulberry32, fbm } from '../core/terrain.js';
import { applySubsurfaceShader, applyFresnelRimShader } from './shaders.js';

const up = new THREE.Vector3(0, 1, 0);

export class Vegetation {
  constructor(scene, loadingManager, windTime, renderUniforms = null) {
    this.scene = scene;
    this.loadingManager = loadingManager;
    this.loader = new GLTFLoader(loadingManager);
    this.windTime = windTime;
    this.renderUniforms = renderUniforms;
    this.random = mulberry32(190477);
    this.treeData = [];
    this.treeMeshes = [];
    this.blenderBouldersLoaded = false;
    this.dummy = new THREE.Object3D();
    this.lastLODUpdate = -10;
    this.elapsed = 0;
    this.nearDistance = 52;
    this.midDistance = 0;
    this.fernDistance = 125;
    this.quality = 'high';
  }

  async load() {
    const textureLoader = new THREE.TextureLoader(this.loadingManager);
    const [near, mid, rocks, fern, jacaranda, canyonBoulders, ...billboards] = await Promise.all([
      this.loader.loadAsync('/assets/models/pine/pine_near.glb'),
      this.loader.loadAsync('/assets/models/pine/pine_mid.glb'),
      this.loader.loadAsync('/assets/models/rocks/rocks_low.glb'),
      this.loader.loadAsync('/assets/models/fern/fern_low.glb'),
      this.loader.loadAsync('/assets/models/jacaranda/jacaranda_near.glb'),
      this.loader.loadAsync('/assets/models/blender/canyon_boulders.glb').catch(() => null),
      textureLoader.loadAsync('/assets/models/pine/billboard_0.png'),
      textureLoader.loadAsync('/assets/models/pine/billboard_1.png'),
      textureLoader.loadAsync('/assets/models/pine/billboard_2.png'),
      textureLoader.loadAsync('/assets/models/jacaranda/billboard.png'),
    ]);
    this.nearAsset = near.scene;
    this.midAsset = mid.scene;
    this.jacarandaAsset = jacaranda.scene;
    this.jacarandaScale = 1.28 / 19.18;
    this.billboards = billboards.map((texture) => {
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 4;
      return texture;
    });
    for (const asset of [this.nearAsset, this.midAsset, this.jacarandaAsset, rocks.scene, fern.scene]) this.prepareAsset(asset);
    this.generateTreeData();
    this.buildTreeInstances();
    this.buildRocks(rocks.scene);
    if (canyonBoulders?.scene) {
      this.buildCanyonBoulders(canyonBoulders.scene);
    }
    this.buildFerns(fern.scene);
    this.buildGrass();
    this.buildAncientTree();
    this.update({ x: SPAWN.x, z: SPAWN.z }, 0, true);
  }

  prepareAsset(asset) {
    const seen = new Set();
    asset.traverse((object) => {
      if (!object.isMesh) return;
      object.castShadow = true;
      object.receiveShadow = true;
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
        if (seen.has(material.uuid)) continue;
        seen.add(material.uuid);
        material.envMapIntensity = 0.58;
        if (/twig|fern|leaf/i.test(material.name)) {
          material.alphaTest = 0.38;
          material.transparent = false;
          material.side = THREE.DoubleSide;
          material.roughness = 0.84;
          if (this.renderUniforms) {
            applySubsurfaceShader(material, this.renderUniforms, {
              color: new THREE.Color(0x7ac74f),
              strength: 0.42,
              windStrength: 0.045,
            });
          } else {
            this.applyWind(material, 0.045);
          }
        } else if (this.renderUniforms && /rock|stone/i.test(material.name)) {
          applyFresnelRimShader(material, this.renderUniforms, { rimStrength: 0.28, rimPower: 3.4, caustics: true });
        }
      }
    });
  }

  buildCanyonBoulders(asset) {
    const meshes = [];
    asset.traverse((obj) => {
      if (obj.isMesh) {
        const mat = obj.material.clone();
        mat.roughness = 0.88;
        mat.metalness = 0.05;
        if (this.renderUniforms) {
          applyFresnelRimShader(mat, this.renderUniforms, { rimStrength: 0.38, rimPower: 3.1, caustics: true });
        }
        meshes.push({ geometry: obj.geometry, material: mat });
      }
    });
    if (!meshes.length) return;
    const placements = [];
    // Sunken lake & river boulders (showcase animated Water Caustics!)
    for (let i = 0; i < 42; i += 1) {
      const ang = this.random() * Math.PI * 2;
      const dist = 25 + this.random() * 95;
      const x = -75 + Math.cos(ang) * dist;
      const z = 40 + Math.sin(ang) * dist;
      const y = getTerrainHeight(x, z);
      if (y > WATER_LEVEL + 1.5) continue;
      const scale = 1.2 + this.random() * 2.8;
      placements.push({ x, y: y - scale * 0.22, z, scale, variant: i % meshes.length, rot: this.random() * Math.PI * 2 });
    }
    // Canyon & mountain cliff outcrops (showcase Fresnel Rim Light & Soft Shadows!)
    for (let i = 0; i < 68; i += 1) {
      const x = (this.random() - 0.5) * 960;
      const z = -60 - this.random() * 440;
      const y = getTerrainHeight(x, z);
      if (y < WATER_LEVEL + 4 || Math.hypot(x, z) > 545) continue;
      if (POIS.some((poi) => Math.hypot(x - poi.x, z - poi.z) < 14)) continue;
      const scale = 2.4 + Math.pow(this.random(), 1.8) * 5.8;
      placements.push({ x, y: y - scale * 0.25, z, scale, variant: i % meshes.length, rot: this.random() * Math.PI * 2 });
    }
    for (let v = 0; v < meshes.length; v += 1) {
      const subset = placements.filter((p) => p.variant === v);
      if (!subset.length) continue;
      const inst = new THREE.InstancedMesh(meshes[v].geometry, meshes[v].material, subset.length);
      subset.forEach((b, idx) => {
        this.dummy.position.set(b.x, b.y, b.z);
        this.dummy.rotation.set((this.random() - 0.5) * 0.25, b.rot, (this.random() - 0.5) * 0.25);
        this.dummy.scale.set(b.scale * (0.85 + this.random() * 0.35), b.scale * (0.75 + this.random() * 0.35), b.scale);
        this.dummy.updateMatrix();
        inst.setMatrixAt(idx, this.dummy.matrix);
      });
      inst.castShadow = true;
      inst.receiveShadow = true;
      inst.name = `Rochas de cânion Blender ${v + 1}`;
      this.scene.add(inst);
    }
    this.blenderBouldersLoaded = true;
  }

  applyWind(material, strength = 0.03) {
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uWindTime = this.windTime;
      shader.vertexShader = `uniform float uWindTime;\n${shader.vertexShader}`;
      shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `
        #include <begin_vertex>
        float windPhase = 0.0;
        #ifdef USE_INSTANCING
          windPhase = instanceMatrix[3].x * 0.071 + instanceMatrix[3].z * 0.053;
        #endif
        float windWeight = max(position.y, 0.0);
        transformed.x += sin(uWindTime * 1.45 + windPhase + position.y * 0.7) * ${strength.toFixed(4)} * windWeight;
        transformed.z += cos(uWindTime * 1.1 + windPhase) * ${(strength * 0.6).toFixed(4)} * windWeight;
      `);
    };
    material.customProgramCacheKey = () => `horizon-wind-${strength}`;
    material.needsUpdate = true;
  }

  generateTreeData() {
    let attempts = 0;
    while (this.treeData.length < 900 && attempts < 9000) {
      attempts += 1;
      const central = this.random() < 0.58;
      const x = central ? 30 + (this.random() - 0.5) * 430 : (this.random() - 0.5) * WORLD_HALF * 1.86;
      const z = central ? 45 + (this.random() - 0.5) * 500 : (this.random() - 0.5) * WORLD_HALF * 1.86;
      const y = getTerrainHeight(x, z);
      if (y < WATER_LEVEL + 2 || Math.hypot(x, z) > 550) continue;
      if (Math.hypot(x - SPAWN.x, z - SPAWN.z) < 27) continue;
      if (POIS.some((poi) => Math.hypot(x - poi.x, z - poi.z) < (poi.id === 'ancient' ? 24 : 14))) continue;
      if (Math.abs(getTerrainHeight(x + 2, z) - y) > 2.3 || Math.abs(getTerrainHeight(x, z + 2) - y) > 2.3) continue;
      const forest = fbm(x * 0.008 + 30, z * 0.008 - 15, 3);
      if (forest < -0.19 && this.random() > 0.16) continue;
      const scale = 8.5 + this.random() * 9.5;
      const variant = this.random() < 0.34 ? 3 : Math.floor(this.random() * 3);
      this.treeData.push({ x, y: y - 0.08, z, scale, stretch: 0.85 + this.random() * 0.35, rotation: this.random() * Math.PI * 2, variant });
    }
  }

  getPrimitives(asset, variant) {
    const top = asset.children[variant] ?? asset.children[0];
    const primitives = [];
    top?.traverse((object) => {
      if (object.isMesh) primitives.push({ geometry: object.geometry, material: object.material });
    });
    return primitives;
  }

  buildTreeInstances() {
    const plane = new THREE.PlaneGeometry(1, 1);
    plane.translate(0, 0.5, 0);
    for (let variant = 0; variant < 3; variant += 1) {
      const nearPrimitives = this.getPrimitives(this.nearAsset, variant);
      const midPrimitives = this.getPrimitives(this.midAsset, variant);
      const count = this.treeData.filter((tree) => tree.variant === variant).length;
      for (let lod = 0; lod < 2; lod += 1) {
        const primitives = lod === 0 ? nearPrimitives : midPrimitives;
        for (const primitive of primitives) {
          const mesh = new THREE.InstancedMesh(primitive.geometry, primitive.material, count);
          mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
          mesh.castShadow = lod === 0;
          mesh.receiveShadow = false;
          mesh.frustumCulled = false;
          mesh.name = `${lod === 0 ? 'Perto' : 'Médio'} — pinheiro variante ${variant + 1}`;
          this.scene.add(mesh);
          this.treeMeshes.push({ mesh, variant, lod });
        }
      }
      const material = new THREE.MeshStandardMaterial({ map: this.billboards[variant], alphaTest: 0.34, side: THREE.DoubleSide, roughness: 0.92, envMapIntensity: 0.35 });
      this.applyBillboard(material);
      const mesh = new THREE.InstancedMesh(plane, material, count);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.frustumCulled = false;
      mesh.name = `Billboard — pinheiro variante ${variant + 1}`;
      this.scene.add(mesh);
      this.treeMeshes.push({ mesh, variant, lod: 2 });
    }
    const jacarandaCount = this.treeData.filter((tree) => tree.variant === 3).length;
    const jacarandaPrimitives = this.getPrimitives(this.jacarandaAsset, 0);
    for (const primitive of jacarandaPrimitives) {
      const mesh = new THREE.InstancedMesh(primitive.geometry, primitive.material, jacarandaCount);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.castShadow = true;
      mesh.frustumCulled = false;
      mesh.name = 'Jacarandá — primeiro plano';
      this.scene.add(mesh);
      this.treeMeshes.push({ mesh, variant: 3, lod: 0 });
    }
    const jacarandaMaterial = new THREE.MeshStandardMaterial({ map: this.billboards[3], alphaTest: 0.34, side: THREE.DoubleSide, roughness: 0.92, envMapIntensity: 0.35 });
    this.applyBillboard(jacarandaMaterial);
    const jacarandaBillboard = new THREE.InstancedMesh(plane, jacarandaMaterial, jacarandaCount);
    jacarandaBillboard.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    jacarandaBillboard.frustumCulled = false;
    jacarandaBillboard.name = 'Jacarandá — billboard de copa larga';
    this.scene.add(jacarandaBillboard);
    this.treeMeshes.push({ mesh: jacarandaBillboard, variant: 3, lod: 2 });
  }

  applyBillboard(material) {
    material.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', `
        vec4 billboardCenter = vec4(0.0, 0.0, 0.0, 1.0);
        #ifdef USE_INSTANCING
          billboardCenter = instanceMatrix * billboardCenter;
        #endif
        vec4 mvPosition = modelViewMatrix * billboardCenter;
        #ifdef USE_INSTANCING
          float billboardScaleX = length(instanceMatrix[0].xyz);
          float billboardScaleY = length(instanceMatrix[1].xyz);
          mvPosition.xyz += vec3(transformed.x * billboardScaleX, transformed.y * billboardScaleY, 0.0);
        #else
          mvPosition.xyz += transformed;
        #endif
        gl_Position = projectionMatrix * mvPosition;
      `);
    };
    material.customProgramCacheKey = () => 'horizon-tree-billboard';
    material.needsUpdate = true;
  }

  buildRocks(asset) {
    const variants = asset.children.length;
    const data = [];
    for (let i = 0; i < 245; i += 1) {
      const x = (this.random() - 0.5) * 1100;
      const z = (this.random() - 0.5) * 1100;
      const y = getTerrainHeight(x, z);
      if (y < WATER_LEVEL - 1 || Math.hypot(x, z) > 555) continue;
      if (POIS.some((poi) => Math.hypot(x - poi.x, z - poi.z) < 7)) continue;
      const scale = 0.35 + Math.pow(this.random(), 2) * 3.8;
      data.push({ x, y: y - scale * 0.1, z, scale, variant: Math.floor(this.random() * variants), rotation: this.random() * Math.PI * 2 });
    }
    const waterfall = POIS.find((poi) => poi.id === 'waterfall');
    for (let i = 0; i < 14; i += 1) {
      const x = waterfall.x - 30 + (this.random() - 0.5) * 38;
      const z = waterfall.z - 15 + this.random() * 34;
      const scale = 3.5 + this.random() * 5;
      data.push({ x, y: getTerrainHeight(x, z) - 0.5, z, scale, variant: i % variants, rotation: this.random() * Math.PI * 2 });
    }
    for (let variant = 0; variant < variants; variant += 1) {
      const primitives = this.getPrimitives(asset, variant);
      const rocks = data.filter((rock) => rock.variant === variant);
      for (const primitive of primitives) {
        const mesh = new THREE.InstancedMesh(primitive.geometry, primitive.material, rocks.length);
        rocks.forEach((rock, index) => {
          this.dummy.position.set(rock.x, rock.y, rock.z);
          this.dummy.rotation.set((this.random() - 0.5) * 0.2, rock.rotation, (this.random() - 0.5) * 0.18);
          this.dummy.scale.set(rock.scale * (0.8 + this.random() * 0.4), rock.scale, rock.scale * (0.8 + this.random() * 0.4));
          this.dummy.updateMatrix();
          mesh.setMatrixAt(index, this.dummy.matrix);
        });
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.name = `Rochas musgosas ${variant + 1}`;
        this.scene.add(mesh);
      }
    }
  }

  buildFerns(asset) {
    const primitives = [];
    asset.traverse((object) => {
      if (object.isMesh) primitives.push({ geometry: object.geometry, material: object.material });
    });
    const count = 1350;
    const placements = [];
    for (let i = 0; i < count; i += 1) {
      const x = (this.random() - 0.5) * 1080;
      const z = (this.random() - 0.5) * 1080;
      const y = getTerrainHeight(x, z);
      if (y < WATER_LEVEL + 0.8 || Math.hypot(x, z) > 550) continue;
      placements.push({ x, y, z, scale: 0.65 + this.random() * 1.25, rotation: this.random() * Math.PI * 2 });
    }
    for (const primitive of primitives) {
      const mesh = new THREE.InstancedMesh(primitive.geometry, primitive.material, placements.length);
      placements.forEach((fern, index) => {
        this.dummy.position.set(fern.x, fern.y - 0.04, fern.z);
        this.dummy.rotation.set(0, fern.rotation, 0);
        this.dummy.scale.setScalar(fern.scale);
        this.dummy.updateMatrix();
        mesh.setMatrixAt(index, this.dummy.matrix);
      });
      mesh.receiveShadow = true;
      mesh.castShadow = false;
      mesh.name = 'Samambaias do sub-bosque';
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      this.fernMeshes ??= [];
      this.fernMeshes.push({ mesh, placements });
    }
  }

  buildGrass() {
    const bladeA = new THREE.BufferGeometry();
    bladeA.setAttribute('position', new THREE.Float32BufferAttribute([
      -0.055, 0, 0, 0.055, 0, 0, -0.04, 0.34, 0.015, 0.04, 0.34, 0.015, 0.008, 0.72, 0.04,
    ], 3));
    bladeA.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 0.5, 1, 0.5, 0.5, 1], 2));
    bladeA.setIndex([0, 1, 2, 1, 3, 2, 2, 3, 4]);
    bladeA.computeVertexNormals();
    const bladeB = bladeA.clone().rotateY(Math.PI / 2);
    const geometry = mergeGeometries([bladeA, bladeB]);
    const material = new THREE.MeshStandardMaterial({ color: 0x66813d, roughness: 0.95, side: THREE.DoubleSide, envMapIntensity: 0.25 });
    this.applyWind(material, 0.13);
    const count = 10500;
    const grass = new THREE.InstancedMesh(geometry, material, count);
    const color = new THREE.Color();
    let placed = 0;
    let attempts = 0;
    while (placed < count && attempts < count * 3) {
      attempts += 1;
      const x = (this.random() - 0.5) * 1080;
      const z = (this.random() - 0.5) * 1080;
      const y = getTerrainHeight(x, z);
      if (y < WATER_LEVEL + 0.45 || y > 75 || Math.hypot(x, z) > 550) continue;
      this.dummy.position.set(x, y - 0.025, z);
      this.dummy.rotation.set(0, this.random() * Math.PI, 0);
      const scale = 0.45 + this.random() * 0.9;
      this.dummy.scale.set(scale, scale * (0.7 + this.random() * 0.65), scale);
      this.dummy.updateMatrix();
      grass.setMatrixAt(placed, this.dummy.matrix);
      color.setHSL(0.19 + this.random() * 0.055, 0.32 + this.random() * 0.22, 0.25 + this.random() * 0.13);
      grass.setColorAt(placed, color);
      placed += 1;
    }
    grass.count = placed;
    grass.instanceMatrix.needsUpdate = true;
    if (grass.instanceColor) grass.instanceColor.needsUpdate = true;
    grass.castShadow = false;
    grass.receiveShadow = true;
    grass.frustumCulled = false;
    grass.name = `${placed.toLocaleString('pt-BR')} tufo de capim instanciados`;
    this.scene.add(grass);
  }

  buildAncientTree() {
    const poi = POIS.find((item) => item.id === 'ancient');
    const source = this.nearAsset.children[1] ?? this.nearAsset.children[0];
    const ancient = source.clone(true);
    ancient.position.set(0, 0, 0);
    const group = new THREE.Group();
    group.add(ancient);
    group.position.set(poi.x, getTerrainHeight(poi.x, poi.z), poi.z);
    group.scale.set(24, 27, 24);
    group.rotation.y = 1.4;
    group.name = 'Araucária centenária — marco da Mata Antiga';
    group.traverse((object) => {
      if (object.isMesh) {
        object.castShadow = true;
        object.receiveShadow = true;
      }
    });
    this.scene.add(group);
  }

  setQuality(quality) {
    this.quality = quality;
    this.nearDistance = quality === 'high' ? 52 : quality === 'medium' ? 34 : 0;
    this.midDistance = 0; // billboard fotográfico após o primeiro plano; o asset médio fica reservado para edições futuras.
    this.fernDistance = quality === 'high' ? 125 : quality === 'medium' ? 85 : 50;
    for (const item of this.treeMeshes) item.mesh.castShadow = quality !== 'low' && item.lod === 0;
    this.lastLODUpdate = -10;
  }

  update(playerPosition, delta, force = false) {
    this.elapsed += delta;
    if (!force && this.elapsed - this.lastLODUpdate < 1.1) return;
    this.lastLODUpdate = this.elapsed;
    for (const item of this.treeMeshes) {
      let count = 0;
      for (const tree of this.treeData) {
        if (tree.variant !== item.variant) continue;
        const distance = Math.hypot(tree.x - playerPosition.x, tree.z - playerPosition.z);
        const nearDistance = tree.variant === 3 ? Math.min(this.nearDistance, 28) : this.nearDistance;
        const lod = distance < nearDistance ? 0 : distance < this.midDistance ? 1 : 2;
        if (item.lod !== lod) continue;
        this.dummy.position.set(tree.x, tree.y, tree.z);
        this.dummy.quaternion.setFromAxisAngle(up, item.lod === 2 ? 0 : tree.rotation);
        if (item.lod === 2) this.dummy.scale.set(tree.scale * tree.stretch * (tree.variant === 3 ? 1.25 : 0.9), tree.scale, 1);
        else {
          const geometryScale = tree.variant === 3 ? this.jacarandaScale : 1;
          this.dummy.scale.set(tree.scale * tree.stretch * geometryScale, tree.scale * geometryScale, tree.scale * tree.stretch * geometryScale);
        }
        this.dummy.updateMatrix();
        item.mesh.setMatrixAt(count, this.dummy.matrix);
        count += 1;
      }
      item.mesh.count = count;
      item.mesh.instanceMatrix.needsUpdate = true;
    }
    for (const item of this.fernMeshes ?? []) {
      let count = 0;
      for (const fern of item.placements) {
        if (Math.hypot(fern.x - playerPosition.x, fern.z - playerPosition.z) > this.fernDistance) continue;
        this.dummy.position.set(fern.x, fern.y - 0.04, fern.z);
        this.dummy.rotation.set(0, fern.rotation, 0);
        this.dummy.scale.setScalar(fern.scale);
        this.dummy.updateMatrix();
        item.mesh.setMatrixAt(count, this.dummy.matrix);
        count += 1;
      }
      item.mesh.count = count;
      item.mesh.instanceMatrix.needsUpdate = true;
    }
  }
}
