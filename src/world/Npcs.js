import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned, retargetClip } from 'three/addons/utils/SkeletonUtils.js';
import { getTerrainHeight, mulberry32 } from '../core/terrain.js';

const NPC_SPOTS = [
  {
    id: 'guardiao-raimundo',
    name: 'Guarda Raimundo',
    role: 'Base do Guarda',
    x: 66,
    z: 153,
    yaw: 0.7,
    patrolRadius: 0,
    tint: 0xd8e2c8,
    lines: [
      'A trilha do lago é tranquila pela manhã. Se vir o buggy, ele está do lado leste da cabana.',
      'As estações estão em qualquer ordem. Comece pelo Lago do Sereno e suba para a torre.',
      'A chuva costuma chegar no fim da tarde. Lanterna ajuda muito depois das 18h.',
    ],
  },
  {
    id: 'ranger-lia',
    name: 'Ranger Lia',
    role: 'Patrulha da reserva',
    x: 76,
    z: 166,
    yaw: -0.4,
    patrolRadius: 9,
    tint: 0xf0d9b0,
    lines: [
      'Veados pastam perto do lago ao amanhecer. Aproxime-se devagar ou eles fogem.',
      'Colete bagas nos arbustos vermelhos. Dá para fabricar ração e kit médico na mochila.',
      'Fragmentos Aurora brilham em lugares altos. Vale olhar ao redor das estações.',
    ],
  },
  {
    id: 'pesquisadora-caio',
    name: 'Pesquisador Caio',
    role: 'Estação Lago do Sereno',
    x: 54,
    z: 50,
    yaw: 2.4,
    patrolRadius: 0,
    tint: 0xbcd2e8,
    lines: [
      'Os sensores do lago eram os mais estáveis da rede. Se reativar esta estação, o sinal volta a subir.',
      'Fotografei um veado ontem perto da margem. Com distância boa, a foto rende muito mais.',
      'Caches de suprimentos aparecem de tempos em tempos. Fique de olho no mapa.',
    ],
  },
  {
    id: 'vigia-marina',
    name: 'Observadora Marina',
    role: 'Torre do Pinheiral',
    x: 179,
    z: -112,
    yaw: -1.2,
    patrolRadius: 4,
    tint: 0xe8c8d8,
    lines: [
      'Da torre dá para ver a cordilheira inteira. O Pico Aurora é o ponto mais alto da rede.',
      'O buggy economiza horas de caminhada até o pico, mas consome combustível na subida.',
      'As raposas são rápidas e curiosas. Elas fogem fácil, então observe de longe.',
    ],
  },
  {
    id: 'guia-tomas',
    name: 'Guia Tomás',
    role: 'Vale das Águas',
    x: -38,
    z: 270,
    yaw: 1.1,
    patrolRadius: 7,
    tint: 0xc8e8d8,
    lines: [
      'A ponte do rio Sereno é o caminho mais seguro para a Mata Antiga.',
      'Perto da cachoeira sempre há sucata das antigas estações. Útil para reparar o buggy.',
      'Se a sede baixar, coma bagas ou uma ração cozida. A mata cobra fome e sede.',
    ],
  },
];

function dampAngle(current, target, lambda, delta) {
  let difference = target - current;
  difference = Math.atan2(Math.sin(difference), Math.cos(difference));
  return current + difference * (1 - Math.exp(-lambda * delta));
}

export class Npcs {
  constructor(scene) {
    this.scene = scene;
    this.random = mulberry32(90210);
    this.npcs = [];
    this.template = null;
    this.animations = [];
  }

  findLargestSkinnedMesh(root) {
    let found = null;
    let foundBones = -1;
    root.traverse((object) => {
      if (object.isSkinnedMesh && (object.skeleton?.bones.length ?? 0) > foundBones) {
        found = object;
        foundBones = object.skeleton.bones.length;
      }
    });
    return found;
  }

  async load(loadingManager = null) {
    if (typeof document === 'undefined') return false;
    try {
      const loader = new GLTFLoader(loadingManager ?? undefined);
      const [modelGltf, soldierGltf] = await Promise.all([
        loader.loadAsync('/assets/models/internet/readyplayer.glb'),
        loader.loadAsync('/assets/models/internet/soldier.glb'),
      ]);
      this.template = modelGltf.scene;
      const targetMesh = this.findLargestSkinnedMesh(this.template);
      const sourceMesh = this.findLargestSkinnedMesh(soldierGltf.scene);
      const targetBounds = new THREE.Box3().setFromObject(this.template);
      const sourceBounds = new THREE.Box3().setFromObject(soldierGltf.scene);
      const targetHeight = Math.max(targetBounds.max.y - targetBounds.min.y, 0.001);
      const sourceHeight = Math.max(sourceBounds.max.y - sourceBounds.min.y, 0.001);
      const makeClip = (name) => {
        const clip = soldierGltf.animations.find((animation) => animation.name === name);
        if (!clip || !targetMesh || !sourceMesh) return null;
        try {
          return retargetClip(targetMesh, sourceMesh, clip, {
            hip: 'mixamorig:Hips',
            scale: targetHeight / sourceHeight,
            getBoneName: (bone) => `mixamorig:${bone.name}`,
          });
        } catch {
          return null;
        }
      };
      this.retargetedClips = {
        idle: makeClip('Idle'),
        walk: makeClip('Walk'),
        run: makeClip('Run'),
      };
      targetMesh?.skeleton?.pose();
      for (const spot of NPC_SPOTS) this.createNpc(spot);
      return true;
    } catch {
      return false;
    }
  }

  findClip(name) {
    return this.animations.find((animation) => animation.name === name) ?? null;
  }

  createNpc(spot) {
    const group = cloneSkinned(this.template);
    group.name = spot.name;
    group.position.set(spot.x, getTerrainHeight(spot.x, spot.z), spot.z);
    group.rotation.y = spot.yaw;
    group.traverse((object) => {
      if (!object.isMesh) return;
      object.castShadow = true;
      object.receiveShadow = true;
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      object.material = materials.map((material) => {
        if (!material) return material;
        const cloned = material.clone();
        if (material.name?.includes('Outfit_Top')) cloned.color.set(spot.tint);
        else if (material.name?.includes('Outfit_Bottom')) cloned.color.set(0x5f7089);
        else if (material.name?.includes('Footwear')) cloned.color.set(0x8a6844);
        else if (material.name?.includes('Headwear')) cloned.color.set(0x9a7a52);
        cloned.envMapIntensity = 0.5;
        return cloned;
      });
    });
    this.scene.add(group);
    const skinnedMesh = this.findLargestSkinnedMesh(group);
    const mixer = new THREE.AnimationMixer(skinnedMesh ?? group);
    const actions = {
      idle: this.retargetedClips?.idle ? mixer.clipAction(this.retargetedClips.idle) : null,
      walk: this.retargetedClips?.walk ? mixer.clipAction(this.retargetedClips.walk) : null,
      run: this.retargetedClips?.run ? mixer.clipAction(this.retargetedClips.run) : null,
    };
    for (const action of Object.values(actions)) {
      if (!action) continue;
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.enabled = true;
    }
    actions.idle?.play();
    const npc = {
      ...spot,
      group,
      mixer,
      actions,
      currentAction: actions.idle,
      yaw: spot.yaw,
      target: new THREE.Vector2(spot.x, spot.z),
      speed: 0,
      think: this.random() * 4,
      moving: false,
      talkIndex: 0,
    };
    this.npcs.push(npc);
    return npc;
  }

  setAction(npc, nextAction, delta) {
    if (!nextAction || nextAction === npc.currentAction) return;
    npc.currentAction?.fadeOut(0.18);
    nextAction.reset().fadeIn(0.18).play();
    npc.currentAction = nextAction;
  }

  talk(id) {
    const npc = this.npcs.find((item) => item.id === id);
    if (!npc) return null;
    const line = npc.lines[npc.talkIndex % npc.lines.length];
    npc.talkIndex += 1;
    return { npc, line };
  }

  getNearest(position, maxDistance = 5) {
    let nearest = null;
    let best = maxDistance;
    for (const npc of this.npcs) {
      const distance = Math.hypot(position.x - npc.group.position.x, position.z - npc.group.position.z);
      if (distance < best) {
        best = distance;
        nearest = { type: 'npc', id: npc.id, name: npc.name, role: npc.role, distance, object: npc.group, position: npc.group.position };
      }
    }
    return nearest;
  }

  update(delta, time, playerPosition) {
    for (const npc of this.npcs) {
      const position = npc.group.position;
      const playerDistance = Math.hypot(position.x - playerPosition.x, position.z - playerPosition.z);
      npc.think -= delta;
      let targetYaw = npc.yaw;
      npc.moving = false;

      if (playerDistance < 6) {
        targetYaw = Math.atan2(playerPosition.x - position.x, playerPosition.z - position.z);
        npc.speed = 0;
        this.setAction(npc, npc.actions.idle, delta);
      } else if (npc.patrolRadius > 0) {
        if (npc.think <= 0) {
          npc.think = 3 + this.random() * 5;
          const angle = this.random() * Math.PI * 2;
          const radius = this.random() * npc.patrolRadius;
          npc.target.set(npc.x + Math.cos(angle) * radius, npc.z + Math.sin(angle) * radius);
        }
        const dx = npc.target.x - position.x;
        const dz = npc.target.y - position.z;
        const distance = Math.hypot(dx, dz);
        if (distance > 0.6) {
          npc.moving = true;
          npc.speed = 1.25;
          const step = Math.min(distance, npc.speed * delta);
          position.x += (dx / distance) * step;
          position.z += (dz / distance) * step;
          position.y = getTerrainHeight(position.x, position.z);
          targetYaw = Math.atan2(dx, dz);
          this.setAction(npc, npc.actions.walk, delta);
          if (npc.currentAction) npc.currentAction.timeScale = 0.85;
        } else {
          this.setAction(npc, npc.actions.idle, delta);
        }
      } else {
        this.setAction(npc, npc.actions.idle, delta);
      }

      npc.yaw = dampAngle(npc.yaw, targetYaw, 6, delta);
      npc.group.rotation.y = npc.yaw;
      npc.mixer.update(delta);
      void time;
    }
  }
}
