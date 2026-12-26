import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { WATER_LEVEL, getTerrainHeight, mulberry32 } from '../core/terrain.js';
import { createRadialTexture } from './textures.js';
import { applyFresnelRimShader } from './shaders.js';

const RESOURCE_SPOTS = {
  berries: [[84, 150], [48, 118], [118, 86], [-36, 112], [150, -54], [-118, -42]],
  wood: [[-52, 18], [205, -72], [-198, 8], [92, -218], [-62, 258], [228, 178]],
  scrap: [[74, 154], [66, 48], [192, -106], [-48, 292], [-252, -72], [84, -330]],
};

const ARTIFACT_SPOTS = [
  [150, 18], [208, -92], [38, -296], [-118, 178], [-58, 252], [-244, -66], [42, 122], [-166, -252],
];

const CACHE_SPOTS = [
  [112, 118], [-74, 150], [225, -36], [-214, -150], [128, 286], [-42, -244],
];

function findLandPosition(x, z) {
  const candidates = [
    [x, z], [x + 8, z], [x - 8, z], [x, z + 8], [x, z - 8], [x + 16, z + 10], [x - 16, z - 10], [x + 24, z - 14], [x - 24, z + 14],
  ];
  for (const [cx, cz] of candidates) {
    const y = getTerrainHeight(cx, cz);
    if (y > WATER_LEVEL + 1.1) return new THREE.Vector3(cx, y, cz);
  }
  return new THREE.Vector3(x, getTerrainHeight(x, z), z);
}

export class ExpeditionProps {
  constructor(scene, renderUniforms = null) {
    this.scene = scene;
    this.renderUniforms = renderUniforms;
    this.blenderCrystalLoaded = false;
    this.random = mulberry32(48151623);
    this.nodes = [];
    this.artifacts = [];
    this.cacheGroup = new THREE.Group();
    this.cacheGroup.name = 'Cache de suprimentos da expedição';
    this.materials = {
      berryLeaf: new THREE.MeshStandardMaterial({ color: 0x2f5a2e, roughness: 0.92 }),
      berry: new THREE.MeshStandardMaterial({ color: 0xb8324a, roughness: 0.45, emissive: 0x3d0712, emissiveIntensity: 0.35 }),
      wood: new THREE.MeshStandardMaterial({ color: 0x5a4230, roughness: 0.95 }),
      woodLight: new THREE.MeshStandardMaterial({ color: 0x8a6c4e, roughness: 0.92 }),
      scrap: new THREE.MeshStandardMaterial({ color: 0x707b76, roughness: 0.42, metalness: 0.78 }),
      scrapDark: new THREE.MeshStandardMaterial({ color: 0x2c3834, roughness: 0.58, metalness: 0.62 }),
      cache: new THREE.MeshStandardMaterial({ color: 0x55614c, roughness: 0.62, metalness: 0.35 }),
      cacheAccent: new THREE.MeshStandardMaterial({ color: 0xe3bd78, emissive: 0xe39b3f, emissiveIntensity: 1.8, roughness: 0.35 }),
      artifact: new THREE.MeshPhysicalMaterial({ color: 0x86e7d4, emissive: 0x1e9b84, emissiveIntensity: 1.85, roughness: 0.16, metalness: 0.12, clearcoat: 0.85 }),
      rock: new THREE.MeshStandardMaterial({ color: 0x777a70, roughness: 0.96 }),
    };
    this.glowTexture = createRadialTexture(96, 'rgba(160,255,233,.9)', 'rgba(80,220,190,0)');
  }

  async loadBlenderAssets(loadingManager) {
    const loader = new GLTFLoader(loadingManager);
    const loadSafe = (url) => loader.loadAsync(url).catch(() => null);
    const [crystalGltf, cacheGltf, berryGltf, logGltf, scrapGltf] = await Promise.all([
      loadSafe('/assets/models/blender/aurora_crystal.glb'),
      loadSafe('/assets/models/blender/supply_cache.glb'),
      loadSafe('/assets/models/blender/berry_bush.glb'),
      loadSafe('/assets/models/blender/fallen_log.glb'),
      loadSafe('/assets/models/blender/scrap_pile.glb'),
    ]);

    const prep = (root, rimStrength = 0.36) => {
      const seen = new Set();
      root.traverse((obj) => {
        if (!obj.isMesh) return;
        obj.castShadow = true;
        obj.receiveShadow = true;
        const mat = obj.material;
        if (!mat || seen.has(mat.uuid)) return;
        seen.add(mat.uuid);
        if (this.renderUniforms) {
          applyFresnelRimShader(mat, this.renderUniforms, { rimStrength, rimPower: 2.8 });
        }
      });
    };

    if (crystalGltf?.scene) {
      prep(crystalGltf.scene, 0.52);
      for (const artifact of this.artifacts) {
        const clone = crystalGltf.scene.clone(true);
        clone.scale.setScalar(1.05);
        artifact.shard.visible = false;
        artifact.group.add(clone);
        artifact.shard = clone;
      }
      this.blenderCrystalLoaded = true;
    }

    if (cacheGltf?.scene) {
      prep(cacheGltf.scene, 0.42);
      for (const child of this.cacheGroup.children) {
        if (child === this.cacheBeacon || child === this.cacheLight) continue;
        child.visible = false;
      }
      this.cacheGroup.add(cacheGltf.scene);
      this.blenderCacheLoaded = true;
    }

    const resourceModels = {
      berries: berryGltf?.scene ?? null,
      wood: logGltf?.scene ?? null,
      scrap: scrapGltf?.scene ?? null,
    };
    for (const [key, template] of Object.entries(resourceModels)) {
      if (!template) continue;
      prep(template, key === 'scrap' ? 0.45 : 0.28);
      for (const node of this.nodes) {
        if (node.resource !== key) continue;
        for (const child of node.group.children) child.visible = false;
        node.group.add(template.clone(true));
      }
    }
    this.blenderPropsLoaded = Boolean(berryGltf?.scene && logGltf?.scene && scrapGltf?.scene && cacheGltf?.scene);
  }

  mesh(geometry, material, parent, position = [0, 0, 0], rotation = [0, 0, 0]) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(...position);
    mesh.rotation.set(...rotation);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  build() {
    for (const [resource, spots] of Object.entries(RESOURCE_SPOTS)) {
      spots.forEach(([x, z], index) => {
        const position = findLandPosition(x, z);
        const group = new THREE.Group();
        group.position.copy(position);
        group.rotation.y = this.random() * Math.PI * 2;
        group.name = `${resource} ${index + 1}`;
        this.scene.add(group);
        if (resource === 'berries') this.buildBerryBush(group);
        if (resource === 'wood') this.buildLog(group);
        if (resource === 'scrap') this.buildScrap(group);
        this.nodes.push({
          kind: 'resource',
          id: `${resource}-${index + 1}`,
          resource,
          amount: resource === 'scrap' ? 1 : 2,
          name: resource === 'berries' ? 'Arbusto de bagas' : resource === 'wood' ? 'Tronco caído' : 'Pilhas de sucata',
          position: position.clone(),
          group,
          baseY: position.y,
        });
      });
    }

    ARTIFACT_SPOTS.forEach(([x, z], index) => {
      const position = findLandPosition(x, z);
      const group = new THREE.Group();
      group.position.set(position.x, position.y + 0.18, position.z);
      group.rotation.y = this.random() * Math.PI * 2;
      group.name = `Fragmento Aurora ${index + 1}`;
      this.scene.add(group);
      const shard = this.mesh(new THREE.OctahedronGeometry(0.48, 0), this.materials.artifact, group, [0, 1.15, 0], [0.2, 0.4, 0.1]);
      shard.scale.set(0.72, 1.65, 0.72);
      shard.castShadow = false;
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTexture, transparent: true, opacity: 0.72, blending: THREE.AdditiveBlending, depthWrite: false }));
      glow.position.y = 1.15;
      glow.scale.setScalar(2.5);
      group.add(glow);
      for (let i = 0; i < 5; i += 1) {
        const angle = (i / 5) * Math.PI * 2;
        this.mesh(new THREE.DodecahedronGeometry(0.22 + this.random() * 0.18, 0), this.materials.rock, group, [Math.cos(angle) * 0.95, 0.12, Math.sin(angle) * 0.95], [this.random(), this.random(), this.random()]);
      }
      this.artifacts.push({
        kind: 'artifact',
        id: `artifact-${index + 1}`,
        name: `Fragmento Aurora ${index + 1}`,
        position: position.clone(),
        group,
        shard,
        glow,
        baseY: position.y + 0.18,
        phase: this.random() * Math.PI * 2,
      });
    });

    this.buildCache();
  }

  buildBerryBush(group) {
    const blobs = [[0, 0.55, 0, 0.72], [-0.5, 0.42, 0.2, 0.48], [0.48, 0.46, -0.12, 0.52], [0.1, 0.45, 0.48, 0.44]];
    for (const [x, y, z, r] of blobs) this.mesh(new THREE.SphereGeometry(r, 10, 7), this.materials.berryLeaf, group, [x, y, z]);
    for (let i = 0; i < 14; i += 1) {
      const angle = this.random() * Math.PI * 2;
      const radius = 0.35 + this.random() * 0.55;
      this.mesh(new THREE.SphereGeometry(0.07, 8, 6), this.materials.berry, group, [Math.cos(angle) * radius, 0.55 + this.random() * 0.5, Math.sin(angle) * radius]);
    }
    this.mesh(new THREE.CylinderGeometry(0.09, 0.14, 0.55, 7), this.materials.wood, group, [0, 0.25, 0]);
  }

  buildLog(group) {
    this.mesh(new THREE.CylinderGeometry(0.28, 0.34, 2.7, 10), this.materials.wood, group, [0, 0.32, 0], [0, 0, Math.PI / 2]);
    this.mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.08, 12), this.materials.woodLight, group, [1.36, 0.32, 0], [0, 0, Math.PI / 2]);
    this.mesh(new THREE.CylinderGeometry(0.07, 0.11, 1.0, 7), this.materials.wood, group, [0.45, 0.68, 0.18], [0.3, 0, -0.7]);
    this.mesh(new THREE.CylinderGeometry(0.05, 0.08, 0.8, 6), this.materials.wood, group, [-0.7, 0.62, -0.1], [-0.2, 0, 0.75]);
  }

  buildScrap(group) {
    this.mesh(new THREE.BoxGeometry(1.25, 0.5, 0.8), this.materials.scrapDark, group, [0, 0.32, 0], [0, 0.25, 0.08]);
    this.mesh(new THREE.BoxGeometry(0.9, 0.34, 0.62), this.materials.scrap, group, [0.3, 0.68, 0.08], [0.06, -0.35, -0.12]);
    this.mesh(new THREE.TorusGeometry(0.38, 0.07, 8, 18), this.materials.scrap, group, [-0.68, 0.42, 0.28], [0.4, 0.2, 0.7]);
    this.mesh(new THREE.CylinderGeometry(0.2, 0.23, 0.54, 10), this.materials.scrapDark, group, [0.72, 0.28, -0.32]);
  }

  buildCache() {
    const g = this.cacheGroup;
    this.mesh(new THREE.BoxGeometry(2.1, 1.0, 1.25), this.materials.cache, g, [0, 0.55, 0]);
    this.mesh(new THREE.BoxGeometry(2.25, 0.22, 1.4), this.materials.scrapDark, g, [0, 1.12, 0]);
    this.mesh(new THREE.BoxGeometry(1.9, 0.12, 0.1), this.materials.cacheAccent, g, [0, 0.82, -0.66]);
    this.mesh(new THREE.BoxGeometry(0.36, 0.34, 0.5), new THREE.MeshStandardMaterial({ color: 0xa62b22, roughness: 0.55, metalness: 0.2 }), g, [-0.55, 1.42, 0.1]);
    this.cacheBeacon = this.mesh(new THREE.CylinderGeometry(0.09, 0.14, 7.5, 10, 1, true), new THREE.MeshBasicMaterial({ color: 0xe3bd78, transparent: true, opacity: 0.36, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }), g, [0.85, 4.6, 0]);
    this.cacheBeacon.castShadow = false;
    this.cacheLight = new THREE.PointLight(0xffc26b, 14, 15, 2);
    this.cacheLight.position.set(0, 2.2, 0);
    g.add(this.cacheLight);
    g.visible = false;
    this.scene.add(g);
  }

  spawnCache(game) {
    const spotIndex = (game.cacheCompleted + Math.floor(game.elapsed / 45)) % CACHE_SPOTS.length;
    const [x, z] = CACHE_SPOTS[spotIndex];
    const position = findLandPosition(x, z);
    const id = `cache-${game.cacheCompleted + 1}-${Math.floor(game.elapsed)}`;
    if (!game.startCache(id, position.x, position.z, 300)) return null;
    this.cacheGroup.position.copy(position);
    this.cacheGroup.visible = true;
    return game.activeCache;
  }

  getInteraction(position, game, maxDistance = 6) {
    let best = null;
    let bestDistance = maxDistance;
    const consider = (candidate) => {
      const distance = Math.hypot(position.x - candidate.position.x, position.z - candidate.position.z);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = { ...candidate, type: candidate.kind, distance };
      }
    };
    for (const node of this.nodes) {
      if (!game.isNodeAvailable(node.id)) continue;
      consider(node);
    }
    for (const artifact of this.artifacts) {
      if (game.artifacts.has(artifact.id)) continue;
      consider(artifact);
    }
    if (game.activeCache) {
      consider({
        kind: 'cache',
        id: game.activeCache.id,
        name: 'Cache de suprimentos',
        position: new THREE.Vector3(game.activeCache.x, getTerrainHeight(game.activeCache.x, game.activeCache.z), game.activeCache.z),
        group: this.cacheGroup,
      });
    }
    return best;
  }

  collect(interaction, game) {
    if (!interaction) return null;
    if (interaction.kind === 'resource') {
      const ok = game.collectNode(interaction.id, interaction.resource, interaction.amount);
      if (ok) interaction.group.visible = false;
      return ok ? { title: 'Recurso coletado', text: `${interaction.amount}× ${interaction.resource === 'wood' ? 'Madeira' : interaction.resource === 'berries' ? 'Bagas' : 'Sucata'} adicionado à mochila.` } : null;
    }
    if (interaction.kind === 'artifact') {
      const ok = game.collectArtifact(interaction.id);
      if (ok) interaction.group.visible = false;
      return ok ? { title: 'Fragmento Aurora coletado', text: `${game.artifacts.size}/${8} fragmentos encontrados. +175 de pesquisa.` } : null;
    }
    if (interaction.kind === 'cache') {
      const cache = game.completeCache();
      if (!cache) return null;
      this.cacheGroup.visible = false;
      return { title: 'Cache recuperado', text: '+175 de pesquisa · +2 sucata · +1 galão de campo.' };
    }
    return null;
  }

  update(delta, time, game) {
    for (const node of this.nodes) {
      const available = game.isNodeAvailable(node.id);
      if (node.group.visible !== available) node.group.visible = available;
    }
    for (const artifact of this.artifacts) {
      const collected = game.artifacts.has(artifact.id);
      artifact.group.visible = !collected;
      if (collected) continue;
      artifact.shard.rotation.y += delta * 1.4;
      artifact.shard.rotation.x += delta * 0.45;
      artifact.group.position.y = artifact.baseY + Math.sin(time * 1.6 + artifact.phase) * 0.12;
      artifact.glow.material.opacity = 0.5 + Math.sin(time * 2.4 + artifact.phase) * 0.22;
    }
    const cacheVisible = Boolean(game.activeCache);
    this.cacheGroup.visible = cacheVisible;
    if (cacheVisible) {
      this.cacheGroup.position.y = getTerrainHeight(game.activeCache.x, game.activeCache.z);
      this.cacheBeacon.material.opacity = 0.24 + Math.sin(time * 3.2) * 0.14;
      this.cacheLight.intensity = 11 + Math.sin(time * 2.4) * 5;
    }
  }
}
