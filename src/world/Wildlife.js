import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { getTerrainHeight, mulberry32, PLAYABLE_RADIUS } from '../core/terrain.js';

const clamp = THREE.MathUtils.clamp;
const damp = THREE.MathUtils.damp;

export class Wildlife {
  constructor(scene) {
    this.scene = scene;
    this.random = mulberry32(76183);
    this.deer = [];
    this.foxes = [];
    this.horses = [];
    this.birds = [];
    this.internetLoaded = false;
    this.buildMaterials();
  }

  createFurTexture(base, dark, light) {
    if (typeof document === 'undefined') return null;
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const context = canvas.getContext('2d');
    context.fillStyle = base;
    context.fillRect(0, 0, size, size);
    for (let i = 0; i < 11000; i += 1) {
      const x = Math.random() * size;
      const y = Math.random() * size;
      const length = 5 + Math.random() * 13;
      const angle = Math.PI / 2 + (Math.random() - 0.5) * 0.85;
      context.strokeStyle = Math.random() > 0.58 ? dark : light;
      context.globalAlpha = 0.12 + Math.random() * 0.3;
      context.lineWidth = 0.7 + Math.random() * 1.5;
      context.beginPath();
      context.moveTo(x, y);
      context.lineTo(x + Math.cos(angle) * length, y + Math.sin(angle) * length);
      context.stroke();
    }
    context.globalAlpha = 1;
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(2.5, 2.5);
    const bump = new THREE.CanvasTexture(canvas);
    bump.wrapS = bump.wrapT = THREE.RepeatWrapping;
    bump.repeat.set(2.5, 2.5);
    return { map, bumpMap: bump, bumpScale: 0.55 };
  }

  buildMaterials() {
    const fur = this.createFurTexture('#8a6a4b', '#543d28', '#c9a87c') ?? {};
    const lightFur = this.createFurTexture('#c8ad8a', '#96714e', '#eadfc8') ?? {};
    this.materials = {
      fur: new THREE.MeshPhysicalMaterial({ ...fur, color: 0xd9c3a9, roughness: 1, sheen: 0.65, sheenColor: 0xc9a87c, sheenRoughness: 0.8 }),
      furLight: new THREE.MeshPhysicalMaterial({ ...lightFur, color: 0xf0e2c8, roughness: 1, sheen: 0.55, sheenColor: 0xf0dfc2, sheenRoughness: 0.85 }),
      furDark: new THREE.MeshStandardMaterial({ color: 0x4a3828, roughness: 1 }),
      muzzle: new THREE.MeshStandardMaterial({ color: 0x6b5540, roughness: 0.92 }),
      nose: new THREE.MeshPhysicalMaterial({ color: 0x17110e, roughness: 0.32, clearcoat: 0.55 }),
      eye: new THREE.MeshPhysicalMaterial({ color: 0x0d0906, roughness: 0.12, clearcoat: 0.9 }),
      eyeHighlight: new THREE.MeshBasicMaterial({ color: 0xffffff }),
      antler: new THREE.MeshStandardMaterial({ color: 0xb3a284, roughness: 0.82 }),
      hoof: new THREE.MeshStandardMaterial({ color: 0x2b241e, roughness: 0.72 }),
      foxFur: new THREE.MeshPhysicalMaterial({ ...fur, color: 0xf5cda6, roughness: 1, sheen: 0.7, sheenColor: 0xf2a65e, sheenRoughness: 0.8 }),
      foxLight: new THREE.MeshPhysicalMaterial({ ...lightFur, color: 0xf0d7b5, roughness: 1, sheen: 0.5, sheenColor: 0xfff0d0 }),
      bird: new THREE.MeshStandardMaterial({ ...fur, color: 0x55616b, roughness: 0.9, side: THREE.DoubleSide }),
      birdLight: new THREE.MeshStandardMaterial({ color: 0xb9c2c4, roughness: 0.92, side: THREE.DoubleSide }),
      beak: new THREE.MeshStandardMaterial({ color: 0x2b2118, roughness: 0.55 }),
    };
    // Compatibilidade com nomes usados nas versões anteriores.
    this.deerMaterial = this.materials.fur;
    this.deerDarkMaterial = this.materials.furDark;
    this.deerLightMaterial = this.materials.furLight;
    this.birdMaterial = this.materials.bird;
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

  ball(parent, radius, position, material, scale = [1, 1, 1], segments = 18) {
    const mesh = this.mesh(new THREE.SphereGeometry(radius, segments, Math.max(8, segments - 4)), material, parent, position);
    mesh.scale.set(...scale);
    return mesh;
  }

  tubeBetween(parent, start, end, radiusStart, radiusEnd, material) {
    const direction = end.clone().sub(start);
    const length = direction.length();
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radiusEnd, radiusStart, length, 8), material);
    mesh.position.copy(start).add(end).multiplyScalar(0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  taperedLimb(parent, position, proximalRadius, distalRadius, length, material) {
    const pivot = new THREE.Group();
    pivot.position.set(...position);
    parent.add(pivot);
    this.ball(pivot, proximalRadius, [0, 0, 0], material, [1, 0.92, 1], 14);
    this.mesh(new THREE.CylinderGeometry(distalRadius, proximalRadius, length, 12), material, pivot, [0, -length / 2, 0]);
    const end = new THREE.Group();
    end.position.y = -length;
    pivot.add(end);
    this.ball(end, distalRadius * 0.96, [0, 0, 0], material, [1, 0.9, 1], 12);
    return { pivot, end };
  }

  createLeg(group, x, z, front, side, upperLength, lowerLength, upperRadius, lowerRadius, material, hoofMaterial, phaseOffset, hipY = 1.0) {
    const upper = this.taperedLimb(group, [x, hipY, z], upperRadius, lowerRadius * 1.12, upperLength, material);
    const lower = this.taperedLimb(upper.end, [0, 0, 0], lowerRadius * 1.08, lowerRadius * 0.72, lowerLength, material);
    const hoof = new THREE.Group();
    hoof.position.set(0, -lowerLength, 0);
    lower.end.add(hoof);
    this.mesh(new THREE.BoxGeometry(lowerRadius * 1.25, 0.09, 0.16), hoofMaterial, hoof, [0, -0.045, -0.035]);
    this.mesh(new THREE.BoxGeometry(lowerRadius * 1.15, 0.08, 0.13), hoofMaterial, hoof, [0, -0.04, 0.055]);
    return { hip: upper.pivot, knee: lower.pivot, front, side, phaseOffset };
  }

  createEye(parent, side, position, radius = 0.045) {
    const eye = new THREE.Group();
    eye.position.set(...position);
    parent.add(eye);
    this.ball(eye, radius, [0, 0, 0], this.materials.eye, [1, 1, 0.72], 12);
    const highlight = this.ball(eye, radius * 0.28, [side * -0.35 * radius, radius * 0.45, -radius * 0.72], this.materials.eyeHighlight, [1, 1, 0.4], 8);
    highlight.castShadow = false;
    return eye;
  }

  createAntler(parent, side) {
    const points = [
      new THREE.Vector3(side * 0.12, 0.2, 0.06),
      new THREE.Vector3(side * 0.2, 0.5, -0.04),
      new THREE.Vector3(side * 0.3, 0.74, -0.2),
      new THREE.Vector3(side * 0.43, 0.9, -0.42),
    ];
    for (let i = 0; i < points.length - 1; i += 1) {
      this.tubeBetween(parent, points[i], points[i + 1], 0.036 - i * 0.006, 0.03 - i * 0.006, this.materials.antler);
    }
    this.tubeBetween(parent, points[1], new THREE.Vector3(side * 0.36, 0.72, -0.16), 0.02, 0.011, this.materials.antler);
    this.tubeBetween(parent, points[2], new THREE.Vector3(side * 0.5, 0.92, -0.28), 0.016, 0.009, this.materials.antler);
    this.tubeBetween(parent, points[3], new THREE.Vector3(side * 0.57, 1.06, -0.52), 0.014, 0.007, this.materials.antler);
  }

  createDeer(x, z, index) {
    const group = new THREE.Group();
    group.name = `Veado-campeiro ${index + 1}`;
    const bodyGroup = new THREE.Group();
    group.add(bodyGroup);

    const body = this.ball(bodyGroup, 0.64, [0, 1.18, 0.04], this.materials.fur, [0.78, 0.88, 1.48], 26);
    body.name = 'corpo';
    this.ball(bodyGroup, 0.46, [0, 1.36, -0.68], this.materials.fur, [0.86, 1.08, 0.95], 20);
    this.ball(bodyGroup, 0.5, [0, 0.96, 0.12], this.materials.furLight, [0.72, 0.62, 1.28], 20);
    for (const side of [-1, 1]) {
      this.ball(bodyGroup, 0.34, [side * 0.3, 1.28, -0.62], this.materials.fur, [0.72, 1.05, 1.05], 16);
      this.ball(bodyGroup, 0.38, [side * 0.31, 1.22, 0.66], this.materials.fur, [0.74, 1.08, 1.08], 16);
    }

    if (index % 3 === 2) {
      for (let i = 0; i < 12; i += 1) {
        const side = i % 2 ? 1 : -1;
        const spot = this.ball(
          bodyGroup,
          0.055 + this.random() * 0.035,
          [side * (0.43 + this.random() * 0.04), 1.05 + this.random() * 0.48, -0.45 + this.random() * 0.95],
          this.materials.furLight,
          [0.35, 0.8, 1.25],
          8,
        );
        spot.castShadow = false;
      }
    }

    const neck = this.mesh(new THREE.CylinderGeometry(0.17, 0.3, 0.95, 14), this.materials.fur, bodyGroup, [0, 1.86, -0.82], [-0.42, 0, 0]);
    neck.name = 'pescoço';
    this.ball(bodyGroup, 0.24, [0, 1.62, -0.78], this.materials.fur, [0.9, 1.1, 0.9], 14);

    const headPivot = new THREE.Group();
    headPivot.position.set(0, 2.24, -1.0);
    bodyGroup.add(headPivot);
    this.ball(headPivot, 0.27, [0, 0.04, -0.14], this.materials.fur, [0.82, 0.88, 1.18], 20);
    this.ball(headPivot, 0.19, [0, -0.1, -0.34], this.materials.fur, [0.78, 0.78, 1.0], 16);
    const muzzle = this.mesh(new THREE.CylinderGeometry(0.095, 0.16, 0.42, 14), this.materials.muzzle, headPivot, [0, -0.09, -0.52], [Math.PI / 2, 0, 0]);
    muzzle.scale.set(0.9, 1, 0.82);
    this.ball(headPivot, 0.085, [0, -0.075, -0.73], this.materials.nose, [1.05, 0.72, 0.62], 14);
    for (const side of [-1, 1]) this.ball(headPivot, 0.022, [side * 0.045, -0.085, -0.79], this.materials.eye, [1, 0.7, 0.5], 8);
    this.mesh(new THREE.BoxGeometry(0.13, 0.018, 0.025), this.materials.furDark, headPivot, [0, -0.185, -0.62]);

    const ears = [];
    for (const side of [-1, 1]) {
      this.createEye(headPivot, side, [side * 0.17, 0.1, -0.3], 0.047);
      this.ball(headPivot, 0.09, [side * 0.17, 0.18, -0.27], this.materials.furDark, [1.15, 0.42, 0.75], 10);
      const ear = new THREE.Group();
      ear.position.set(side * 0.22, 0.24, 0.02);
      ear.rotation.z = side * -0.62;
      ear.rotation.x = -0.18;
      headPivot.add(ear);
      this.ball(ear, 0.16, [side * 0.08, 0.12, 0], this.materials.fur, [0.62, 1.25, 0.3], 12);
      this.ball(ear, 0.11, [side * 0.08, 0.12, -0.035], this.materials.furLight, [0.5, 1.05, 0.18], 10);
      ears.push(ear);
      if (index % 2 === 0) this.createAntler(headPivot, side);
    }

    const tail = new THREE.Group();
    tail.position.set(0, 1.38, 0.92);
    bodyGroup.add(tail);
    this.ball(tail, 0.16, [0, -0.1, 0.12], this.materials.fur, [0.62, 1.15, 0.72], 12);
    this.ball(tail, 0.11, [0, -0.22, 0.16], this.materials.furLight, [0.55, 0.9, 0.62], 10);

    const legs = [];
    const legSpecs = [
      [-1, -1, true, 0], [1, -1, true, Math.PI], [-1, 1, false, Math.PI], [1, 1, false, 0],
    ];
    for (const [side, frontSign, front, phaseOffset] of legSpecs) {
      legs.push(this.createLeg(group, side * 0.31, frontSign * 0.6, front, side, 0.48, 0.46, 0.085, 0.052, this.materials.fur, this.materials.hoof, phaseOffset));
    }

    group.position.set(x, getTerrainHeight(x, z), z);
    group.scale.setScalar(0.84 + this.random() * 0.18);
    this.scene.add(group);
    const animal = {
      id: `deer-${index + 1}`,
      kind: 'deer',
      name: 'Veado-campeiro',
      group,
      bodyGroup,
      chest: body,
      headPivot,
      ears,
      tail,
      legs,
      home: new THREE.Vector2(x, z),
      target: new THREE.Vector2(x, z),
      speed: 0,
      phase: this.random() * Math.PI * 2,
      think: this.random() * 5,
      grazing: true,
      moving: false,
    };
    this.deer.push(animal);
    return animal;
  }

  createFox(x, z, index) {
    const group = new THREE.Group();
    group.name = `Raposa-do-campo ${index + 1}`;
    const bodyGroup = new THREE.Group();
    group.add(bodyGroup);
    this.ball(bodyGroup, 0.42, [0, 0.72, 0.02], this.materials.foxFur, [0.72, 0.78, 1.35], 20);
    this.ball(bodyGroup, 0.3, [0, 0.58, -0.02], this.materials.foxLight, [0.68, 0.58, 1.18], 16);
    this.ball(bodyGroup, 0.27, [-0.19, 0.76, -0.42], this.materials.foxFur, [0.72, 0.95, 0.95], 14);
    this.ball(bodyGroup, 0.27, [0.19, 0.76, -0.42], this.materials.foxFur, [0.72, 0.95, 0.95], 14);
    this.mesh(new THREE.CylinderGeometry(0.11, 0.2, 0.52, 12), this.materials.foxFur, bodyGroup, [0, 1.08, -0.55], [-0.5, 0, 0]);

    const headPivot = new THREE.Group();
    headPivot.position.set(0, 1.34, -0.72);
    bodyGroup.add(headPivot);
    this.ball(headPivot, 0.19, [0, 0.02, -0.08], this.materials.foxFur, [0.86, 0.82, 1.05], 18);
    const snout = this.mesh(new THREE.ConeGeometry(0.11, 0.38, 12), this.materials.foxFur, headPivot, [0, -0.05, -0.38], [-Math.PI / 2, 0, 0]);
    snout.scale.set(0.9, 1, 0.78);
    this.ball(headPivot, 0.052, [0, -0.045, -0.56], this.materials.nose, [1, 0.72, 0.7], 10);
    this.ball(headPivot, 0.11, [0, -0.12, -0.28], this.materials.foxLight, [0.72, 0.55, 1.05], 12);

    const ears = [];
    for (const side of [-1, 1]) {
      this.createEye(headPivot, side, [side * 0.12, 0.07, -0.2], 0.032);
      const ear = new THREE.Group();
      ear.position.set(side * 0.13, 0.16, 0.02);
      ear.rotation.z = side * -0.22;
      headPivot.add(ear);
      this.mesh(new THREE.ConeGeometry(0.09, 0.28, 10), this.materials.foxFur, ear, [side * 0.03, 0.14, 0]);
      this.mesh(new THREE.ConeGeometry(0.052, 0.19, 8), this.materials.foxLight, ear, [side * 0.03, 0.13, -0.035]);
      ears.push(ear);
    }

    const tail = new THREE.Group();
    tail.position.set(0, 0.82, 0.58);
    bodyGroup.add(tail);
    this.ball(tail, 0.2, [0, -0.05, 0.24], this.materials.foxFur, [0.72, 0.82, 1.65], 16);
    this.ball(tail, 0.16, [0, -0.02, 0.52], this.materials.foxLight, [0.66, 0.74, 1.1], 12);

    const legs = [];
    const legSpecs = [[-1, -1, true, 0], [1, -1, true, Math.PI], [-1, 1, false, Math.PI], [1, 1, false, 0]];
    for (const [side, frontSign, front, phaseOffset] of legSpecs) {
      legs.push(this.createLeg(group, side * 0.2, frontSign * 0.4, front, side, 0.34, 0.32, 0.055, 0.034, this.materials.foxFur, this.materials.hoof, phaseOffset, 0.66));
    }

    group.position.set(x, getTerrainHeight(x, z), z);
    group.scale.setScalar(0.9 + this.random() * 0.16);
    this.scene.add(group);
    const animal = {
      id: `fox-${index + 1}`,
      kind: 'fox',
      name: 'Raposa-do-campo',
      group,
      bodyGroup,
      chest: null,
      headPivot,
      ears,
      tail,
      legs,
      home: new THREE.Vector2(x, z),
      target: new THREE.Vector2(x, z),
      speed: 0,
      phase: this.random() * Math.PI * 2,
      think: this.random() * 5,
      grazing: true,
      moving: false,
    };
    this.foxes.push(animal);
    return animal;
  }

  createBird(index) {
    const group = new THREE.Group();
    group.name = `Ave ${index + 1}`;
    const body = this.ball(group, 0.16, [0, 0, 0], this.materials.bird, [0.82, 0.72, 2.0], 14);
    body.rotation.x = 0.08;
    this.ball(group, 0.105, [0, 0.09, -0.34], this.materials.bird, [0.9, 0.9, 1.05], 12);
    this.mesh(new THREE.ConeGeometry(0.045, 0.22, 8), this.materials.beak, group, [0, 0.07, -0.52], [-Math.PI / 2, 0, 0]);
    for (const side of [-1, 1]) this.createEye(group, side, [side * 0.075, 0.12, -0.4], 0.022);
    this.ball(group, 0.11, [0, -0.055, -0.05], this.materials.birdLight, [0.72, 0.5, 1.65], 12);
    const tail = this.mesh(new THREE.BoxGeometry(0.3, 0.025, 0.34), this.materials.bird, group, [0, 0.02, 0.42], [-0.18, 0, 0]);
    tail.castShadow = false;

    const makeWing = (side) => {
      const wing = new THREE.Group();
      wing.position.set(side * 0.09, 0.07, -0.02);
      group.add(wing);
      const inner = new THREE.BufferGeometry();
      inner.setAttribute('position', new THREE.Float32BufferAttribute([
        0, 0, 0.2, side * 0.68, 0.015, 0.04, side * 0.52, 0, -0.3,
      ], 3));
      inner.computeVertexNormals();
      const tip = new THREE.BufferGeometry();
      tip.setAttribute('position', new THREE.Float32BufferAttribute([
        side * 0.52, 0, 0.04, side * 1.28, 0.03, -0.1, side * 0.52, 0, -0.3,
      ], 3));
      tip.computeVertexNormals();
      const innerMesh = new THREE.Mesh(inner, this.materials.bird);
      const tipMesh = new THREE.Mesh(tip, this.materials.birdLight);
      innerMesh.castShadow = false;
      tipMesh.castShadow = false;
      wing.add(innerMesh, tipMesh);
      return wing;
    };
    const leftWing = makeWing(-1);
    const rightWing = makeWing(1);
    const centerX = -75 + (this.random() - 0.5) * 150;
    const centerZ = 40 + (this.random() - 0.5) * 130;
    group.position.set(centerX, 40 + this.random() * 45, centerZ);
    group.scale.setScalar(0.9 + this.random() * 0.85);
    this.scene.add(group);
    this.birds.push({ group, leftWing, rightWing, centerX, centerZ, radius: 30 + this.random() * 70, height: 38 + this.random() * 55, speed: 0.08 + this.random() * 0.08, phase: index * 0.7 });
  }

  build() {
    const habitats = [
      [-5, 180], [22, 193], [225, 40], [245, 58], [-225, -210], [-245, -190], [165, 290], [190, 305],
    ];
    habitats.forEach(([x, z], index) => this.createDeer(x, z, index));
    const foxHabitats = [[42, 208], [-34, 142], [232, -24], [-192, -44], [124, -252]];
    foxHabitats.forEach(([x, z], index) => this.createFox(x, z, index));
    for (let i = 0; i < 24; i += 1) this.createBird(i);
  }

  normalizeWrapper(clone, targetHeight) {
    const wrapper = new THREE.Group();
    wrapper.add(clone);
    wrapper.updateWorldMatrix(true, true);
    const bounds = new THREE.Box3().setFromObject(wrapper);
    const currentHeight = Math.max(bounds.max.y - bounds.min.y, 0.001);
    wrapper.scale.multiplyScalar(targetHeight / currentHeight);
    clone.traverse((object) => {
      if (!object.isMesh) return;
      object.castShadow = true;
      object.receiveShadow = true;
    });
    return wrapper;
  }

  async loadInternetAnimals(loadingManager = null) {
    if (this.internetLoaded || typeof document === 'undefined') return this.internetLoaded;
    try {
      const loader = new GLTFLoader(loadingManager ?? undefined);
      const [foxGltf, storkGltf, parrotGltf] = await Promise.all([
        loader.loadAsync('/assets/models/internet/fox.glb'),
        loader.loadAsync('/assets/models/internet/stork.glb'),
        loader.loadAsync('/assets/models/internet/parrot.glb'),
      ]);

      for (const animal of this.foxes) {
        animal.group.traverse((object) => { if (object.isMesh) object.visible = false; });
        const clone = cloneSkinned(foxGltf.scene);
        const wrapper = this.normalizeWrapper(clone, 0.62);
        wrapper.rotation.y = Math.PI;
        animal.group.add(wrapper);
        const mixer = new THREE.AnimationMixer(clone);
        const actions = {
          idle: mixer.clipAction(foxGltf.animations.find((a) => a.name === 'Survey')),
          walk: mixer.clipAction(foxGltf.animations.find((a) => a.name === 'Walk')),
          run: mixer.clipAction(foxGltf.animations.find((a) => a.name === 'Run')),
        };
        for (const action of Object.values(actions)) action?.setLoop(THREE.LoopRepeat, Infinity);
        actions.idle?.play();
        animal.internet = { mixer, actions, currentAction: actions.idle, singleAction: false };
      }

      this.birds.forEach((bird, index) => {
        bird.group.traverse((object) => { if (object.isMesh) object.visible = false; });
        const useParrot = index % 4 === 0;
        const source = useParrot ? parrotGltf : storkGltf;
        const clone = source.scene.clone(true);
        const bounds = new THREE.Box3().setFromObject(clone);
        const size = bounds.getSize(new THREE.Vector3());
        const wrapper = new THREE.Group();
        wrapper.add(clone);
        wrapper.scale.setScalar(1.45 / Math.max(size.x, size.z, 0.001));
        clone.traverse((object) => { if (object.isMesh) object.castShadow = false; });
        bird.group.add(wrapper);
        const mixer = new THREE.AnimationMixer(clone);
        const action = mixer.clipAction(source.animations[0]);
        action?.setLoop(THREE.LoopRepeat, Infinity);
        action?.play();
        bird.internet = { mixer, action };
        bird.leftWing.visible = false;
        bird.rightWing.visible = false;
      });

      const horseSpots = [];
      horseSpots.forEach(([x, z], index) => {
        const group = new THREE.Group();
        group.name = `Cavalo ${index + 1}`;
        const bodyGroup = new THREE.Group();
        group.add(bodyGroup);
        const clone = horseGltf.scene.clone(true);
        clone.traverse((object) => {
          if (!object.isMesh) return;
          object.castShadow = true;
          object.receiveShadow = true;
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          object.material = materials.map((material) => {
            if (!material) return material;
            const tinted = material.clone();
            tinted.color = new THREE.Color([0x9a7350, 0x6e5138, 0xb59a78, 0x54402e][index % 4]);
            return tinted;
          });
        });
        const wrapper = this.normalizeWrapper(clone, 1.62);
        group.add(wrapper);
        group.position.set(x, getTerrainHeight(x, z), z);
        group.rotation.y = this.random() * Math.PI * 2;
        this.scene.add(group);
        const mixer = new THREE.AnimationMixer(clone);
        const action = mixer.clipAction(horseGltf.animations[0]);
        action?.setLoop(THREE.LoopRepeat, Infinity);
        action?.play();
        const headPivot = new THREE.Group();
        headPivot.position.set(0, 1.5, -0.8);
        bodyGroup.add(headPivot);
        const animal = {
          id: `horse-${index + 1}`,
          kind: 'horse',
          name: 'Cavalo',
          group,
          bodyGroup,
          chest: null,
          headPivot,
          ears: [],
          tail: null,
          legs: [],
          home: new THREE.Vector2(x, z),
          target: new THREE.Vector2(x, z),
          speed: 0,
          phase: this.random() * Math.PI * 2,
          think: this.random() * 5,
          grazing: true,
          moving: false,
          internet: { mixer, actions: {}, currentAction: action, singleAction: true },
        };
        this.horses.push(animal);
      });

      this.internetLoaded = true;
      return true;
    } catch {
      return false;
    }
  }

  updateInternetAnimalAnimation(animal, delta) {
    const internet = animal.internet;
    if (!internet?.mixer) return;
    if (internet.singleAction) {
      if (internet.currentAction) internet.currentAction.timeScale = animal.moving ? clamp(animal.speed * 0.45, 0.35, 1.6) : 0;
      internet.mixer.update(delta);
      return;
    }
    const nextAction = !animal.moving
      ? internet.actions.idle
      : animal.speed > 3
        ? internet.actions.run
        : internet.actions.walk;
    if (nextAction && nextAction !== internet.currentAction) {
      internet.currentAction?.fadeOut(0.18);
      nextAction.reset().fadeIn(0.18).play();
      internet.currentAction = nextAction;
    }
    if (internet.currentAction) {
      internet.currentAction.timeScale = animal.moving ? clamp(animal.speed / 1.6, 0.7, 1.6) : 1;
    }
    internet.mixer.update(delta);
  }

  getScanTargets() {
    return [...this.deer, ...this.foxes, ...this.horses];
  }

  getNearestAnimal(position, maxDistance = 7) {
    let nearest = null;
    let best = maxDistance;
    for (const animal of this.getScanTargets()) {
      const distance = Math.hypot(animal.group.position.x - position.x, animal.group.position.z - position.z);
      if (distance < best) {
        best = distance;
        nearest = { type: 'animal', id: animal.id, name: animal.name, distance, object: animal.group };
      }
    }
    return nearest;
  }

  updateAnimal(animal, delta, time, playerPosition, config) {
    animal.think -= delta;
    const position = animal.group.position;
    const playerDistance = Math.hypot(position.x - playerPosition.x, position.z - playerPosition.z);
    if (playerDistance < config.fleeRadius) {
      const dx = position.x - playerPosition.x;
      const dz = position.z - playerPosition.z;
      const length = Math.hypot(dx, dz) || 1;
      animal.target.set(position.x + (dx / length) * 38, position.z + (dz / length) * 38);
      animal.speed = config.fleeSpeed;
      animal.grazing = false;
      animal.think = 3;
    } else if (animal.think <= 0) {
      animal.think = 4 + this.random() * 9;
      animal.grazing = this.random() > 0.38;
      if (!animal.grazing) {
        animal.target.set(animal.home.x + (this.random() - 0.5) * 58, animal.home.y + (this.random() - 0.5) * 58);
        animal.speed = config.wanderSpeed[0] + this.random() * (config.wanderSpeed[1] - config.wanderSpeed[0]);
      } else animal.speed = 0;
    }

    const dx = animal.target.x - position.x;
    const dz = animal.target.y - position.z;
    const distance = Math.hypot(dx, dz);
    animal.moving = distance > 0.7 && animal.speed > 0.05 && Math.hypot(position.x, position.z) < PLAYABLE_RADIUS;
    if (animal.moving) {
      const step = Math.min(distance, animal.speed * delta);
      position.x += (dx / distance) * step;
      position.z += (dz / distance) * step;
      const targetRotation = Math.atan2(-dx, -dz);
      let difference = targetRotation - animal.group.rotation.y;
      difference = Math.atan2(Math.sin(difference), Math.cos(difference));
      animal.group.rotation.y += difference * Math.min(1, delta * 5);
      position.y = getTerrainHeight(position.x, position.z);
      const frequency = config.runFrequency * clamp(animal.speed / config.fleeSpeed, 0.35, 1);
      for (const leg of animal.legs) {
        const legPhase = time * frequency + animal.phase + leg.phaseOffset;
        const swing = Math.sin(legPhase);
        leg.hip.rotation.x = swing * 0.52 * clamp(animal.speed / 3, 0.35, 1);
        const fold = Math.max(0, Math.sin(legPhase + 0.7));
        leg.knee.rotation.x = leg.front
          ? -0.12 - fold * 0.55
          : 0.16 + fold * 0.48;
      }
      animal.headPivot.rotation.x = damp(animal.headPivot.rotation.x, -0.08, 8, delta);
      animal.bodyGroup.position.y = Math.abs(Math.sin(time * frequency + animal.phase)) * 0.045;
    } else {
      for (const leg of animal.legs) {
        leg.hip.rotation.x = damp(leg.hip.rotation.x, 0, 8, delta);
        leg.knee.rotation.x = damp(leg.knee.rotation.x, 0, 8, delta);
      }
      animal.headPivot.rotation.x = animal.grazing
        ? config.grazePitch + Math.sin(time * 0.7 + animal.phase) * 0.1
        : Math.sin(time * 0.5 + animal.phase) * 0.07;
      animal.bodyGroup.position.y = Math.sin(time * 1.35 + animal.phase) * 0.012;
    }

    if (animal.chest) {
      const breathe = 1 + Math.sin(time * 1.8 + animal.phase) * 0.018;
      animal.chest.scale.set(0.78 * breathe, 0.88 * breathe, 1.48);
    }
    for (let i = 0; i < animal.ears.length; i += 1) {
      const ear = animal.ears[i];
      const twitch = Math.sin(time * 11 + animal.phase + i * 2.4) > 0.985 ? 0.25 : 0;
      ear.rotation.x = -0.18 + Math.sin(time * 1.3 + animal.phase + i) * 0.05 + twitch;
    }
    if (animal.tail) animal.tail.rotation.y = Math.sin(time * (animal.moving ? 1.2 : 2.2) + animal.phase) * (animal.moving ? 0.06 : 0.16);
    this.updateInternetAnimalAnimation(animal, delta);
  }

  update(delta, time, playerPosition) {
    for (const animal of this.deer) {
      this.updateAnimal(animal, delta, time, playerPosition, {
        fleeRadius: 17,
        fleeSpeed: 5.4,
        wanderSpeed: [0.75, 1.4],
        runFrequency: 9,
        grazePitch: -1.02,
      });
    }
    for (const animal of this.foxes) {
      this.updateAnimal(animal, delta, time, playerPosition, {
        fleeRadius: 13,
        fleeSpeed: 7.6,
        wanderSpeed: [1.0, 1.9],
        runFrequency: 13,
        grazePitch: -0.62,
      });
    }
    for (const bird of this.birds) {
      bird.internet?.mixer?.update(delta);
      const angle = time * bird.speed + bird.phase;
      bird.group.position.set(bird.centerX + Math.cos(angle) * bird.radius, bird.height + Math.sin(time * 0.35 + bird.phase) * 6, bird.centerZ + Math.sin(angle) * bird.radius);
      bird.group.rotation.y = -angle;
      const flap = Math.sin(time * 7 + bird.phase) * 0.62;
      bird.leftWing.rotation.z = flap;
      bird.rightWing.rotation.z = -flap;
    }
  }
}
