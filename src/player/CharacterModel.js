import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { retargetClip } from 'three/addons/utils/SkeletonUtils.js';
import { WATER_LEVEL } from '../core/terrain.js';

const clamp = THREE.MathUtils.clamp;
const damp = THREE.MathUtils.damp;

function dampAngle(current, target, lambda, delta) {
  let difference = target - current;
  difference = Math.atan2(Math.sin(difference), Math.cos(difference));
  return current + difference * (1 - Math.exp(-lambda * delta));
}

function dampJoint(object, axis, target, delta, lambda = 14) {
  object.rotation[axis] = damp(object.rotation[axis], target, lambda, delta);
}

export class CharacterModel {
  constructor(scene, loadingManager = null) {
    this.scene = scene;
    this.loadingManager = loadingManager;
    this.group = new THREE.Group();
    this.group.name = 'Explorador(a) da Reserva Aurora';
    this.group.rotation.order = 'YXZ';
    this.walkPhase = 0;
    this.time = 0;
    this.facingYaw = 0;
    this.seatOffset = new THREE.Vector3(0, 0.34, 0.18);
    this.tempVector = new THREE.Vector3();
    this.internetLoaded = false;
    this.internetGroup = null;
    this.internetModel = null;
    this.mixer = null;
    this.actions = {};
    this.currentAction = null;
    this.build();
    this.group.visible = false;
    scene.add(this.group);
  }

  textureSet(files, repeat = 3, normalScale = 0.75) {
    if (typeof document === 'undefined') return {};
    const loader = new THREE.TextureLoader(this.loadingManager ?? undefined);
    const load = (file, srgb = false) => {
      const texture = loader.load(`/assets/textures/${file}`);
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.repeat.set(repeat, repeat);
      texture.anisotropy = 4;
      if (srgb) texture.colorSpace = THREE.SRGBColorSpace;
      return texture;
    };
    return {
      map: files.diff ? load(files.diff, true) : undefined,
      normalMap: files.nor ? load(files.nor) : undefined,
      roughnessMap: files.arm ? load(files.arm) : undefined,
      normalScale: new THREE.Vector2(normalScale, normalScale),
    };
  }

  createSkinTextures() {
    if (typeof document === 'undefined') return {};
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const context = canvas.getContext('2d');
    context.fillStyle = '#c98d64';
    context.fillRect(0, 0, size, size);
    for (let i = 0; i < 9000; i += 1) {
      const x = Math.random() * size;
      const y = Math.random() * size;
      const shade = 165 + Math.random() * 70;
      context.fillStyle = `rgba(${shade}, ${Math.round(shade * 0.72)}, ${Math.round(shade * 0.52)}, ${0.05 + Math.random() * 0.1})`;
      context.fillRect(x, y, 1 + Math.random() * 2.2, 1 + Math.random() * 1.4);
    }
    for (let i = 0; i < 260; i += 1) {
      context.fillStyle = `rgba(92,52,34,${0.08 + Math.random() * 0.16})`;
      context.beginPath();
      context.arc(Math.random() * size, Math.random() * size, 0.7 + Math.random() * 1.5, 0, Math.PI * 2);
      context.fill();
    }
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    const bump = new THREE.CanvasTexture(canvas);
    bump.wrapS = bump.wrapT = THREE.RepeatWrapping;
    return { map, bumpMap: bump, bumpScale: 0.018 };
  }

  buildMaterials() {
    const denim = this.textureSet({
      diff: 'denim_fabric_diff_2k.jpg',
      nor: 'denim_fabric_nor_gl_2k.jpg',
      arm: 'denim_fabric_arm_2k.jpg',
    }, 4, 0.65);
    const leather = this.textureSet({
      diff: 'brown_leather_albedo_2k.jpg',
      nor: 'brown_leather_nor_gl_2k.jpg',
      arm: 'brown_leather_arm_2k.jpg',
    }, 3, 0.8);
    const fleece = this.textureSet({
      diff: 'knitted_fleece_diff_1k.jpg',
      nor: 'knitted_fleece_nor_gl_1k.jpg',
      arm: 'knitted_fleece_arm_1k.jpg',
    }, 3, 0.9);
    const fabricLeather = this.textureSet({
      diff: 'fabric_leather_02_diff_2k.jpg',
      nor: 'fabric_leather_02_nor_gl_2k.jpg',
      arm: 'fabric_leather_02_arm_2k.jpg',
    }, 2, 0.7);
    const skin = this.createSkinTextures();

    this.materials = {
      skin: new THREE.MeshPhysicalMaterial({ ...skin, color: 0xf3e3d3, roughness: 0.58, sheen: 0.25, sheenColor: 0xffc9a3, clearcoat: 0.04 }),
      hair: new THREE.MeshStandardMaterial({ color: 0x2c2018, roughness: 0.94, ...fleece, normalScale: new THREE.Vector2(0.35, 0.35) }),
      jacket: new THREE.MeshPhysicalMaterial({ ...fleece, color: 0x7d8b6d, roughness: 1, sheen: 0.55, sheenColor: 0xb8c4a3 }),
      shirt: new THREE.MeshStandardMaterial({ ...fleece, color: 0xb9ac8f, roughness: 1 }),
      vest: new THREE.MeshStandardMaterial({ ...leather, color: 0xa57f55, roughness: 1 }),
      pants: new THREE.MeshStandardMaterial({ ...denim, color: 0x4b5869, roughness: 1 }),
      boots: new THREE.MeshStandardMaterial({ ...leather, color: 0x8a6844, roughness: 0.92 }),
      hat: new THREE.MeshStandardMaterial({ ...leather, color: 0xb08b5e, roughness: 0.98 }),
      backpack: new THREE.MeshStandardMaterial({ ...fabricLeather, color: 0x77806b, roughness: 1 }),
      backpackAccent: new THREE.MeshStandardMaterial({ ...leather, color: 0xa56a3c, roughness: 0.95 }),
      dark: new THREE.MeshStandardMaterial({ color: 0x171d1b, roughness: 0.7, metalness: 0.25 }),
      metal: new THREE.MeshStandardMaterial({ color: 0x9aa39d, roughness: 0.34, metalness: 0.82 }),
      rubber: new THREE.MeshStandardMaterial({ color: 0x101211, roughness: 0.98 }),
      bottle: new THREE.MeshPhysicalMaterial({ color: 0x6fb7c9, roughness: 0.16, clearcoat: 0.7 }),
      lamp: new THREE.MeshStandardMaterial({ color: 0xffe2a0, emissive: 0xffc861, emissiveIntensity: 1.5, roughness: 0.3 }),
      eyeWhite: new THREE.MeshPhysicalMaterial({ color: 0xf4f0e6, roughness: 0.18, clearcoat: 0.7 }),
      eyeDark: new THREE.MeshPhysicalMaterial({ color: 0x120b08, roughness: 0.12, clearcoat: 0.8 }),
    };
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

  box(parent, size, position, material, rotation = [0, 0, 0]) {
    return this.mesh(new THREE.BoxGeometry(...size), material, parent, position, rotation);
  }

  ball(parent, radius, position, material, scale = [1, 1, 1]) {
    const mesh = this.mesh(new THREE.SphereGeometry(radius, 18, 12), material, parent, position);
    mesh.scale.set(...scale);
    return mesh;
  }

  taperedSegment(parent, position, proximalRadius, distalRadius, length, material) {
    const pivot = new THREE.Group();
    pivot.position.set(...position);
    parent.add(pivot);
    this.ball(pivot, proximalRadius * 0.98, [0, 0, 0], material, [1, 0.92, 1]);
    this.mesh(new THREE.CylinderGeometry(distalRadius, proximalRadius, length, 14), material, pivot, [0, -length / 2, 0]);
    const endPivot = new THREE.Group();
    endPivot.position.y = -length;
    pivot.add(endPivot);
    this.ball(endPivot, distalRadius * 0.96, [0, 0, 0], material, [1, 0.9, 1]);
    return { pivot, endPivot };
  }

  buildHand(parent, side) {
    const hand = new THREE.Group();
    parent.add(hand);
    const palm = this.ball(hand, 0.075, [0, -0.03, 0], this.materials.skin, [0.92, 1.18, 0.62]);
    palm.rotation.x = 0.25;
    this.box(hand, [0.13, 0.07, 0.1], [0, -0.015, -0.045], this.materials.boots, [0.2, 0, 0]);
    for (let i = -1.5; i <= 1.5; i += 1) {
      const finger = this.mesh(
        new THREE.CapsuleGeometry(0.013, 0.055, 3, 8),
        this.materials.skin,
        hand,
        [i * 0.032, -0.13, -0.025 - Math.abs(i) * 0.004],
        [0.65, 0, i * 0.06],
      );
      finger.castShadow = false;
    }
    const thumb = this.mesh(new THREE.CapsuleGeometry(0.015, 0.05, 3, 8), this.materials.skin, hand, [side * -0.075, -0.07, -0.055], [0.5, 0, side * 0.75]);
    thumb.castShadow = false;
    return hand;
  }

  buildArm(side) {
    const upper = this.taperedSegment(this.hips, [side * 0.34, 0.56, 0], 0.09, 0.066, 0.54, this.materials.jacket);
    const forearm = this.taperedSegment(upper.endPivot, [0, 0, 0], 0.064, 0.047, 0.48, this.materials.jacket);
    const hand = this.buildHand(forearm.endPivot, side);
    hand.position.y = -0.03;
    return { shoulder: upper.pivot, elbow: forearm.pivot, hand };
  }

  buildLeg(side) {
    const thigh = this.taperedSegment(this.hips, [side * 0.17, -0.03, 0], 0.112, 0.078, 0.5, this.materials.pants);
    const shin = this.taperedSegment(thigh.endPivot, [0, 0, 0], 0.074, 0.052, 0.5, this.materials.pants);
    this.ball(shin.pivot, 0.082, [0, 0, -0.045], this.materials.boots, [0.95, 1.05, 0.62]);

    const boot = new THREE.Group();
    boot.position.set(0, -0.5, 0);
    shin.endPivot.add(boot);
    this.mesh(new THREE.CylinderGeometry(0.064, 0.078, 0.3, 12), this.materials.boots, boot, [0, 0.12, 0.01]);
    this.box(boot, [0.145, 0.11, 0.34], [0, -0.08, -0.07], this.materials.boots);
    this.ball(boot, 0.075, [0, -0.08, -0.23], this.materials.boots, [0.95, 0.72, 1.05]);
    this.box(boot, [0.16, 0.045, 0.38], [0, -0.155, -0.06], this.materials.rubber);
    for (let i = 0; i < 4; i += 1) this.box(boot, [0.15, 0.025, 0.045], [0, -0.185, -0.2 + i * 0.1], this.materials.dark);
    this.box(boot, [0.1, 0.07, 0.03], [0, -0.02, -0.16], this.materials.metal);

    return { hip: thigh.pivot, knee: shin.pivot, boot };
  }

  buildHair() {
    const hairMaterial = this.materials.hair;
    const cap = this.mesh(
      new THREE.SphereGeometry(0.232, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.58),
      hairMaterial,
      this.head,
      [0, 0.185, 0.018],
      [0.22, 0, 0],
    );
    cap.scale.set(0.94, 1.02, 1.0);
    const strandGeometry = new THREE.CylinderGeometry(0.0018, 0.0045, 0.13, 4);
    const strands = new THREE.InstancedMesh(strandGeometry, hairMaterial, 110);
    const dummy = new THREE.Object3D();
    const random = (seed) => {
      const value = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
      return value - Math.floor(value);
    };
    for (let i = 0; i < 110; i += 1) {
      const theta = random(i + 1) * Math.PI * 2;
      const phi = 0.25 + random(i + 100) * 1.25;
      const radius = 0.225;
      const x = Math.sin(phi) * Math.cos(theta) * radius;
      const y = Math.cos(phi) * radius;
      const z = Math.sin(phi) * Math.sin(theta) * radius;
      dummy.position.set(x * 0.94, 0.185 + y, z + 0.012);
      dummy.lookAt(dummy.position.x * 2, dummy.position.y - 0.16, dummy.position.z * 2 - 0.1);
      dummy.rotateX(Math.PI / 2);
      dummy.scale.setScalar(0.75 + random(i + 200) * 0.65);
      dummy.updateMatrix();
      strands.setMatrixAt(i, dummy.matrix);
    }
    strands.castShadow = false;
    this.head.add(strands);
  }

  buildHeadAndHat() {
    this.head = new THREE.Group();
    this.head.position.set(0, 0.72, 0);
    this.torso.add(this.head);

    this.mesh(new THREE.CylinderGeometry(0.075, 0.095, 0.16, 12), this.materials.skin, this.head, [0, -0.03, 0]);
    this.ball(this.head, 0.215, [0, 0.16, 0], this.materials.skin, [0.92, 1.06, 0.98]);
    this.ball(this.head, 0.16, [0, 0.02, -0.075], this.materials.skin, [0.92, 0.82, 0.9]);
    this.ball(this.head, 0.045, [0, 0.1, -0.225], this.materials.skin, [0.72, 1.25, 0.9]);

    for (const side of [-1, 1]) {
      this.ball(this.head, 0.052, [side * 0.2, 0.15, 0], this.materials.skin, [0.45, 0.85, 0.7]);
      this.ball(this.head, 0.032, [side * 0.205, 0.15, -0.012], this.materials.skin, [0.32, 0.62, 0.5]);
      this.ball(this.head, 0.04, [side * 0.088, 0.205, -0.188], this.materials.eyeWhite, [1, 0.82, 0.55]);
      this.ball(this.head, 0.021, [side * 0.088, 0.205, -0.218], this.materials.eyeDark, [1, 1, 0.55]);
      this.ball(this.head, 0.007, [side * 0.08, 0.22, -0.235], this.materials.lamp, [1, 1, 0.4]);
      this.box(this.head, [0.095, 0.018, 0.025], [side * 0.09, 0.262, -0.2], this.materials.hair, [0, 0, side * -0.12]);
      this.box(this.head, [0.035, 0.09, 0.025], [side * 0.195, 0.1, -0.13], this.materials.hair, [0, 0, side * 0.08]);
    }
    this.ball(this.head, 0.13, [0, -0.035, -0.13], this.materials.hair, [1.05, 0.62, 0.82]);
    this.buildHair();

    const hat = new THREE.Group();
    hat.position.set(0, 0.335, 0.005);
    hat.rotation.x = 0.05;
    this.head.add(hat);
    this.mesh(new THREE.CylinderGeometry(0.36, 0.39, 0.035, 24), this.materials.hat, hat, [0, 0, 0]);
    this.mesh(new THREE.CylinderGeometry(0.195, 0.235, 0.22, 18), this.materials.hat, hat, [0, 0.12, 0]);
    this.mesh(new THREE.TorusGeometry(0.228, 0.026, 8, 20), this.materials.boots, hat, [0, 0.035, 0], [Math.PI / 2, 0, 0]);
    this.box(hat, [0.025, 0.16, 0.012], [-0.16, -0.1, -0.16], this.materials.boots, [0, 0.45, 0.05]);
    this.box(hat, [0.025, 0.16, 0.012], [0.16, -0.1, -0.16], this.materials.boots, [0, -0.45, -0.05]);
  }

  buildBackpack() {
    const backpack = new THREE.Group();
    backpack.position.set(0, 0.38, 0.3);
    this.torso.add(backpack);
    this.box(backpack, [0.5, 0.68, 0.27], [0, 0, 0], this.materials.backpack);
    this.box(backpack, [0.44, 0.18, 0.08], [0, 0.3, 0.02], this.materials.backpackAccent, [0.12, 0, 0]);
    this.box(backpack, [0.36, 0.3, 0.09], [0, -0.13, 0.16], this.materials.vest);
    this.box(backpack, [0.38, 0.045, 0.02], [0, 0.035, 0.215], this.materials.dark);
    for (const x of [-0.16, 0.16]) this.box(backpack, [0.045, 0.5, 0.025], [x, 0, 0.205], this.materials.boots);
    this.mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.52, 12), this.materials.shirt, backpack, [0, 0.48, 0], [0, 0, Math.PI / 2]);
    for (const x of [-0.17, 0.17]) this.mesh(new THREE.TorusGeometry(0.095, 0.018, 6, 14), this.materials.boots, backpack, [x, 0.48, 0], [0, Math.PI / 2, 0]);
    this.mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.72, 6), this.materials.dark, backpack, [0.19, 0.58, 0.08], [0, 0, -0.1]);
    this.mesh(new THREE.SphereGeometry(0.035, 8, 6), this.materials.lamp, backpack, [0.23, 0.95, 0.08]);
    return backpack;
  }

  build() {
    this.buildMaterials();
    this.hips = new THREE.Group();
    this.hips.position.y = 0.98;
    this.group.add(this.hips);

    this.ball(this.hips, 0.205, [0, 0.02, 0], this.materials.pants, [1.12, 0.72, 0.9]);
    this.box(this.hips, [0.46, 0.1, 0.3], [0, 0.13, 0], this.materials.boots);
    this.box(this.hips, [0.09, 0.045, 0.025], [0, 0.13, -0.16], this.materials.metal);

    this.torso = new THREE.Group();
    this.torso.position.y = 0.08;
    this.hips.add(this.torso);

    const chest = this.mesh(new THREE.CapsuleGeometry(0.24, 0.38, 6, 16), this.materials.jacket, this.torso, [0, 0.34, 0]);
    chest.scale.set(1.08, 1, 0.8);
    this.ball(this.torso, 0.14, [-0.17, 0.48, -0.1], this.materials.jacket, [1, 0.72, 0.8]);
    this.ball(this.torso, 0.14, [0.17, 0.48, -0.1], this.materials.jacket, [1, 0.72, 0.8]);

    this.box(this.torso, [0.54, 0.62, 0.07], [0, 0.34, 0.2], this.materials.vest, [0.04, 0, 0]);
    this.box(this.torso, [0.18, 0.56, 0.07], [-0.25, 0.34, -0.08], this.materials.vest, [0, 0.32, 0.03]);
    this.box(this.torso, [0.18, 0.56, 0.07], [0.25, 0.34, -0.08], this.materials.vest, [0, -0.32, -0.03]);
    this.box(this.torso, [0.035, 0.56, 0.025], [0, 0.35, -0.235], this.materials.dark);
    this.box(this.torso, [0.045, 0.07, 0.03], [0, 0.6, -0.25], this.materials.metal);
    this.box(this.torso, [0.16, 0.13, 0.045], [-0.17, 0.47, -0.2], this.materials.vest, [0, 0.12, 0]);
    this.box(this.torso, [0.16, 0.13, 0.045], [0.17, 0.47, -0.2], this.materials.vest, [0, -0.12, 0]);
    this.box(this.torso, [0.18, 0.16, 0.05], [-0.18, 0.16, -0.2], this.materials.vest);
    this.box(this.torso, [0.18, 0.16, 0.05], [0.18, 0.16, -0.2], this.materials.vest);
    this.mesh(new THREE.TorusGeometry(0.19, 0.045, 10, 18), this.materials.jacket, this.torso, [0, 0.66, 0], [Math.PI / 2.25, 0, 0]);
    this.box(this.torso, [0.2, 0.13, 0.06], [0.2, 0.52, -0.22], this.materials.lamp, [0, -0.08, 0]);

    this.buildHeadAndHat();
    this.buildBackpack();
    this.armL = this.buildArm(-1);
    this.armR = this.buildArm(1);
    this.legL = this.buildLeg(-1);
    this.legR = this.buildLeg(1);
    this.hips.traverse((object) => {
      if (object.isMesh) object.castShadow = true;
    });
  }

  retargetClip(clip, stripPrefix = false) {
    if (!clip) return null;
    const cloned = clip.clone();
    cloned.tracks = cloned.tracks
      .filter((track) => !track.name.endsWith('.position'))
      .map((track) => {
        const renamed = track.clone();
        if (stripPrefix) renamed.name = renamed.name.replace(/^mixamorig:/, '');
        return renamed;
      });
    return cloned;
  }

  async loadInternetModel() {
    if (this.internetLoaded || typeof document === 'undefined') return this.internetLoaded;
    try {
      const loader = new GLTFLoader(this.loadingManager ?? undefined);
      const [modelGltf, soldierGltf] = await Promise.all([
        loader.loadAsync('/assets/models/internet/readyplayer.glb'),
        loader.loadAsync('/assets/models/internet/soldier.glb'),
      ]);
      const model = modelGltf.scene;
      const root = new THREE.Group();
      root.name = 'Aventureiro ReadyPlayerMe (retarget Mixamo)';
      root.rotation.y = Math.PI;
      root.add(model);
      const bounds = new THREE.Box3().setFromObject(model);
      const size = bounds.getSize(new THREE.Vector3());
      root.scale.setScalar(1.78 / Math.max(size.y, 0.001));
      model.traverse((object) => {
        if (!object.isMesh) return;
        object.castShadow = true;
        object.receiveShadow = true;
        for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
          if (!material) continue;
          material.envMapIntensity = 0.55;
          if (material.name?.includes('Outfit_Top')) material.color.set(0x8a9478);
          else if (material.name?.includes('Outfit_Bottom')) material.color.set(0x5f7089);
          else if (material.name?.includes('Footwear')) material.color.set(0x8a6844);
          else if (material.name?.includes('Headwear')) material.color.set(0x9a7a52);
        }
      });
      this.internetGroup = root;
      this.internetModel = model;
      this.group.add(root);
      const clipByName = (name) => soldierGltf.animations.find((animation) => animation.name === name);
      const findSkinnedMesh = (rootObject) => {
        let found = null;
        let foundBones = -1;
        rootObject.traverse((object) => {
          if (object.isSkinnedMesh && (object.skeleton?.bones.length ?? 0) > foundBones) {
            found = object;
            foundBones = object.skeleton.bones.length;
          }
        });
        return found;
      };
      const targetMesh = findSkinnedMesh(model);
      const sourceMesh = findSkinnedMesh(soldierGltf.scene);
      this.mixer = new THREE.AnimationMixer(targetMesh ?? model);
      const soldierBounds = new THREE.Box3().setFromObject(soldierGltf.scene);
      const soldierHeight = Math.max(soldierBounds.max.y - soldierBounds.min.y, 0.001);
      const retargetScale = size.y / soldierHeight;
      const makeAction = (name) => {
        const clip = clipByName(name);
        if (!clip) return null;
        let retargeted = null;
        if (targetMesh && sourceMesh) {
          try {
            retargeted = retargetClip(targetMesh, sourceMesh, clip, {
              hip: 'mixamorig:Hips',
              scale: retargetScale,
              getBoneName: (bone) => `mixamorig:${bone.name}`,
            });
          } catch {
            retargeted = null;
          }
        }
        if (!retargeted) {
          const stripPrefix = !model.getObjectByName('mixamorig:Hips') && Boolean(model.getObjectByName('Hips'));
          retargeted = this.retargetClip(clip, stripPrefix);
        }
        return retargeted ? this.mixer.clipAction(retargeted) : null;
      };
      this.actions = {
        idle: makeAction('Idle'),
        walk: makeAction('Walk'),
        run: makeAction('Run'),
      };
      for (const action of Object.values(this.actions)) {
        if (!action) continue;
        action.setLoop(THREE.LoopRepeat, Infinity);
        action.enabled = true;
      }
      targetMesh?.skeleton?.pose();
      const headBone = model.getObjectByName('Head');
      if (headBone) {
        const hat = new THREE.Group();
        hat.position.set(0, 0.16, 0);
        const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.21, 0.025, 20), this.materials.hat);
        brim.castShadow = true;
        const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.125, 0.13, 16), this.materials.hat);
        crown.position.y = 0.075;
        crown.castShadow = true;
        const band = new THREE.Mesh(new THREE.TorusGeometry(0.125, 0.016, 8, 18), this.materials.boots);
        band.rotation.x = Math.PI / 2;
        band.position.y = 0.02;
        hat.add(brim, crown, band);
        headBone.add(hat);
      }
      const spineBone = model.getObjectByName('Spine2');
      if (spineBone) {
        const pack = new THREE.Group();
        pack.position.set(0, 0.04, -0.17);
        const body = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.46, 0.18), this.materials.backpack);
        body.castShadow = true;
        const lid = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.12, 0.2), this.materials.backpackAccent);
        lid.position.y = 0.26;
        lid.castShadow = true;
        const roll = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 0.4, 10), this.materials.shirt);
        roll.rotation.z = Math.PI / 2;
        roll.position.y = 0.38;
        roll.castShadow = true;
        pack.add(body, lid, roll);
        spineBone.add(pack);
      }
      this.currentAction = this.actions.idle;
      this.currentAction?.play();
      this.internetLoaded = true;
      return true;
    } catch {
      this.internetLoaded = false;
      return false;
    }
  }

  updateInternetAnimation(delta, horizontalSpeed, grounded, swimming) {
    if (!this.mixer || !this.actions.idle) return;
    let nextAction = this.actions.idle;
    let timeScale = 1;
    if (!swimming && grounded && horizontalSpeed > 3.2) {
      nextAction = this.actions.run;
      timeScale = clamp(horizontalSpeed / 3.1, 0.8, 1.55);
    } else if (!swimming && grounded && horizontalSpeed > 0.35) {
      nextAction = this.actions.walk;
      timeScale = clamp(horizontalSpeed / 1.35, 0.65, 1.35);
    } else if (swimming) {
      timeScale = 0.55;
    }
    if (nextAction && nextAction !== this.currentAction) {
      this.currentAction?.fadeOut(0.18);
      nextAction.reset().fadeIn(0.18).play();
      this.currentAction = nextAction;
    }
    if (this.currentAction) this.currentAction.timeScale = timeScale;
    if (this.internetModel) {
      this.internetModel.position.y = grounded && horizontalSpeed > 0.35 && !swimming
        ? Math.abs(Math.sin(this.walkPhase)) * 0.035
        : Math.sin(this.time * 1.8) * 0.008;
    }
    this.mixer.update(delta);
  }

  setPoseTargets({ speedNorm = 0, moving = false, grounded = true, crouching = false, swimming = false, driving = false }) {
    const phase = this.walkPhase;
    const walkSwing = Math.sin(phase) * 0.78 * speedNorm;
    const armSwing = Math.sin(phase) * 0.62 * speedNorm;
    let hipY = 0.98 + (moving && grounded ? Math.abs(Math.sin(phase)) * 0.045 : 0) + Math.sin(this.time * 1.7) * 0.008;
    let torsoPitch = -0.04 - speedNorm * 0.13;
    let torsoRoll = moving ? Math.sin(phase) * 0.045 * speedNorm : 0;
    let legL = walkSwing;
    let legR = -walkSwing;
    let kneeL = Math.max(0, -Math.sin(phase - 0.5)) * 0.85 * speedNorm;
    let kneeR = Math.max(0, Math.sin(phase - 0.5)) * 0.85 * speedNorm;
    let armL = -armSwing - 0.08;
    let armR = armSwing - 0.08;
    let elbowL = -0.28 - speedNorm * 0.25;
    let elbowR = -0.28 - speedNorm * 0.25;
    let rootPitch = 0;

    if (!grounded && !swimming && !driving) {
      legL = 0.38;
      legR = -0.18;
      kneeL = 0.55;
      kneeR = 0.25;
      armL = -0.55;
      armR = -0.75;
      elbowL = -0.45;
      elbowR = -0.55;
    }

    if (crouching) {
      hipY = 0.68;
      torsoPitch = -0.38;
      legL = 0.72;
      legR = 0.58;
      kneeL = -1.05;
      kneeR = -0.92;
      armL = 0.35;
      armR = 0.42;
      elbowL = -0.55;
      elbowR = -0.62;
      rootPitch = -0.08;
    }

    if (swimming) {
      const stroke = Math.sin(this.time * 5.2);
      hipY = 0.92;
      torsoPitch = -0.15;
      rootPitch = -1.08;
      legL = stroke * 0.42;
      legR = -stroke * 0.42;
      kneeL = -0.35 - Math.max(0, stroke) * 0.3;
      kneeR = -0.35 - Math.max(0, -stroke) * 0.3;
      armL = 0.9 + stroke * 0.65;
      armR = 0.9 - stroke * 0.65;
      elbowL = -0.65;
      elbowR = -0.65;
    }

    if (driving) {
      hipY = 0.86;
      torsoPitch = -0.1;
      torsoRoll = 0;
      rootPitch = 0;
      legL = 1.22;
      legR = 1.22;
      kneeL = -1.18;
      kneeR = -1.18;
      armL = 0.82;
      armR = 0.82;
      elbowL = -0.42;
      elbowR = -0.42;
    }

    return { hipY, torsoPitch, torsoRoll, rootPitch, legL, legR, kneeL, kneeR, armL, armR, elbowL, elbowR };
  }

  update(delta, player, vehicle = null) {
    const driving = Boolean(vehicle?.occupied);
    const visible = Boolean(player.enabled && (player.cameraMode === 'third' || driving));
    this.group.visible = visible;
    if (!visible) return;

    const safeDelta = clamp(delta || 0, 0, 0.05);
    this.time += safeDelta;
    const horizontalSpeed = Math.hypot(player.velocity?.x ?? 0, player.velocity?.z ?? 0);
    const crouching = Boolean(player.activity?.crouching || player.keys?.has?.('KeyC'));
    const swimming = Boolean(player.swimming && !driving);
    const moving = horizontalSpeed > 0.25;
    if (moving && player.grounded && !driving && !swimming) {
      this.walkPhase += safeDelta * (4.2 + horizontalSpeed * 1.25);
    } else if (swimming) {
      this.walkPhase += safeDelta * 3.2;
    }

    if (driving && vehicle?.group) {
      vehicle.group.updateMatrixWorld();
      this.tempVector.copy(this.seatOffset);
      vehicle.group.localToWorld(this.tempVector);
      this.group.position.copy(this.tempVector);
      this.facingYaw = dampAngle(this.facingYaw, vehicle.yaw, 18, safeDelta || 0.016);
    } else {
      const baseY = swimming ? Math.max(player.position.y, WATER_LEVEL - 0.78) : player.position.y;
      this.group.position.set(player.position.x, baseY, player.position.z);
      if (Number.isFinite(player.facingYaw)) {
        this.facingYaw = player.facingYaw;
      } else {
        const targetYaw = horizontalSpeed > 0.55 ? Math.atan2(-player.velocity.x, -player.velocity.z) : player.yaw;
        this.facingYaw = dampAngle(this.facingYaw, targetYaw, moving ? 10 : 6, safeDelta || 0.016);
      }
    }

    const useInternet = this.internetLoaded && this.internetGroup && !driving;
    this.hips.visible = !useInternet;
    if (this.internetGroup) this.internetGroup.visible = visible && !driving;
    if (useInternet) {
      this.group.rotation.y = this.facingYaw;
      this.group.rotation.x = damp(this.group.rotation.x, 0, 10, safeDelta || 0.016);
      this.updateInternetAnimation(safeDelta || 0.016, horizontalSpeed, player.grounded, swimming);
      return;
    }

    const speedNorm = driving ? 0 : clamp(horizontalSpeed / 8.5, 0, 1);
    const pose = this.setPoseTargets({
      speedNorm,
      moving,
      grounded: player.grounded,
      crouching,
      swimming,
      driving,
    });
    const lambda = safeDelta > 0 ? 14 : 1000;
    this.group.rotation.y = this.facingYaw;
    this.hips.position.y = damp(this.hips.position.y, pose.hipY, lambda, safeDelta || 0.016);
    dampJoint(this.torso, 'x', pose.torsoPitch, safeDelta, lambda);
    dampJoint(this.torso, 'z', pose.torsoRoll, lambda, safeDelta);
    dampJoint(this.group, 'x', pose.rootPitch, lambda, safeDelta);
    dampJoint(this.legL.hip, 'x', pose.legL, lambda, safeDelta);
    dampJoint(this.legR.hip, 'x', pose.legR, lambda, safeDelta);
    dampJoint(this.legL.knee, 'x', pose.kneeL, lambda, safeDelta);
    dampJoint(this.legR.knee, 'x', pose.kneeR, lambda, safeDelta);
    dampJoint(this.armL.shoulder, 'x', pose.armL, lambda, safeDelta);
    dampJoint(this.armR.shoulder, 'x', pose.armR, lambda, safeDelta);
    dampJoint(this.armR.shoulder, 'z', -0.08, lambda, safeDelta);
    dampJoint(this.armL.shoulder, 'z', 0.08, lambda, safeDelta);
    dampJoint(this.armL.elbow, 'x', pose.elbowL, lambda, safeDelta);
    dampJoint(this.armR.elbow, 'x', pose.elbowR, lambda, safeDelta);

    const cameraYaw = driving ? vehicle.yaw : player.yaw;
    let headOffset = cameraYaw - this.facingYaw;
    headOffset = Math.atan2(Math.sin(headOffset), Math.cos(headOffset));
    dampJoint(this.head, 'y', clamp(headOffset, -0.62, 0.62), lambda, safeDelta);
    dampJoint(this.head, 'x', swimming ? 0.55 : crouching ? 0.28 : -player.pitch * 0.22, lambda, safeDelta);
  }
}
