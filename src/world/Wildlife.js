import * as THREE from 'three';
import { getTerrainHeight, mulberry32, PLAYABLE_RADIUS } from '../core/terrain.js';

export class Wildlife {
  constructor(scene) {
    this.scene = scene;
    this.random = mulberry32(76183);
    this.deer = [];
    this.birds = [];
    this.deerMaterial = new THREE.MeshStandardMaterial({ color: 0x765039, roughness: 0.92 });
    this.deerDarkMaterial = new THREE.MeshStandardMaterial({ color: 0x362b22, roughness: 0.95 });
    this.deerLightMaterial = new THREE.MeshStandardMaterial({ color: 0xb49571, roughness: 0.94 });
    this.birdMaterial = new THREE.MeshStandardMaterial({ color: 0x26332f, roughness: 0.8, side: THREE.DoubleSide });
  }

  build() {
    const habitats = [
      [-5, 180], [22, 193], [225, 40], [245, 58], [-225, -210], [-245, -190], [165, 290], [190, 305],
    ];
    habitats.forEach(([x, z], index) => this.createDeer(x, z, index));
    for (let i = 0; i < 24; i += 1) this.createBird(i);
  }

  createDeer(x, z, index) {
    const group = new THREE.Group();
    group.name = `Veado-campeiro ${index + 1}`;
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.65, 12, 8), this.deerMaterial);
    body.scale.set(0.72, 0.8, 1.35);
    body.position.y = 1.15;
    body.castShadow = true;
    group.add(body);
    const chest = new THREE.Mesh(new THREE.SphereGeometry(0.44, 10, 7), this.deerMaterial);
    chest.scale.set(0.85, 1.25, 0.85);
    chest.position.set(0, 1.4, -0.65);
    chest.rotation.x = -0.28;
    chest.castShadow = true;
    group.add(chest);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.32, 0.85, 8), this.deerMaterial);
    neck.position.set(0, 1.85, -0.8);
    neck.rotation.x = -0.32;
    neck.castShadow = true;
    group.add(neck);
    const headPivot = new THREE.Group();
    headPivot.position.set(0, 2.22, -0.98);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.27, 10, 7), this.deerMaterial);
    head.scale.set(0.8, 0.85, 1.25);
    head.position.z = -0.17;
    head.castShadow = true;
    headPivot.add(head);
    const muzzle = new THREE.Mesh(new THREE.SphereGeometry(0.15, 8, 6), this.deerDarkMaterial);
    muzzle.scale.set(0.8, 0.65, 1.3);
    muzzle.position.set(0, -0.08, -0.48);
    headPivot.add(muzzle);
    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.42, 6), this.deerLightMaterial);
      ear.position.set(side * 0.23, 0.26, -0.03);
      ear.rotation.z = side * -0.58;
      headPivot.add(ear);
      if (index % 2 === 0) {
        const antler = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.035, 0.62, 6), this.deerDarkMaterial);
        antler.position.set(side * 0.13, 0.47, 0.02);
        antler.rotation.z = side * -0.25;
        headPivot.add(antler);
        const branch = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.022, 0.35, 5), this.deerDarkMaterial);
        branch.position.set(side * 0.25, 0.58, -0.02);
        branch.rotation.z = side * -0.9;
        headPivot.add(branch);
      }
    }
    group.add(headPivot);
    const legs = [];
    for (const side of [-1, 1]) {
      for (const front of [-1, 1]) {
        const legPivot = new THREE.Group();
        legPivot.position.set(side * 0.33, 0.92, front * 0.57);
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.035, 0.92, 7), this.deerMaterial);
        leg.position.y = -0.44;
        leg.castShadow = true;
        legPivot.add(leg);
        const hoof = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.15, 7), this.deerDarkMaterial);
        hoof.position.y = -0.91;
        legPivot.add(hoof);
        group.add(legPivot);
        legs.push(legPivot);
      }
    }
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.45, 7), this.deerLightMaterial);
    tail.position.set(0, 1.35, 0.9);
    tail.rotation.x = -0.8;
    group.add(tail);
    group.position.set(x, getTerrainHeight(x, z), z);
    group.scale.setScalar(0.82 + this.random() * 0.2);
    this.scene.add(group);
    this.deer.push({
      id: `deer-${index + 1}`,
      name: 'Veado-campeiro',
      group,
      headPivot,
      legs,
      home: new THREE.Vector2(x, z),
      target: new THREE.Vector2(x, z),
      speed: 0,
      phase: this.random() * Math.PI * 2,
      think: this.random() * 5,
      grazing: true,
    });
  }

  createBird(index) {
    const group = new THREE.Group();
    const body = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.65, 6), this.birdMaterial);
    body.rotation.x = -Math.PI / 2;
    group.add(body);
    const wingGeometry = new THREE.BufferGeometry();
    wingGeometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0.85, 0.04, 0.16, 0.3, 0, -0.25], 3));
    wingGeometry.computeVertexNormals();
    const leftWing = new THREE.Mesh(wingGeometry, this.birdMaterial);
    const rightWing = new THREE.Mesh(wingGeometry, this.birdMaterial);
    rightWing.scale.x = -1;
    group.add(leftWing, rightWing);
    const centerX = -75 + (this.random() - 0.5) * 150;
    const centerZ = 40 + (this.random() - 0.5) * 130;
    group.position.set(centerX, 40 + this.random() * 45, centerZ);
    group.scale.setScalar(0.65 + this.random() * 0.75);
    this.scene.add(group);
    this.birds.push({ group, leftWing, rightWing, centerX, centerZ, radius: 30 + this.random() * 70, height: 38 + this.random() * 55, speed: 0.08 + this.random() * 0.08, phase: index * 0.7 });
  }

  getNearestAnimal(position, maxDistance = 7) {
    let nearest = null;
    let best = maxDistance;
    for (const animal of this.deer) {
      const distance = Math.hypot(animal.group.position.x - position.x, animal.group.position.z - position.z);
      if (distance < best) {
        best = distance;
        nearest = { type: 'animal', id: animal.id, name: animal.name, distance, object: animal.group };
      }
    }
    return nearest;
  }

  update(delta, time, playerPosition) {
    for (const animal of this.deer) {
      animal.think -= delta;
      const position = animal.group.position;
      const playerDistance = Math.hypot(position.x - playerPosition.x, position.z - playerPosition.z);
      if (playerDistance < 17) {
        const dx = position.x - playerPosition.x;
        const dz = position.z - playerPosition.z;
        const length = Math.hypot(dx, dz) || 1;
        animal.target.set(position.x + (dx / length) * 35, position.z + (dz / length) * 35);
        animal.speed = 5.4;
        animal.grazing = false;
        animal.think = 3;
      } else if (animal.think <= 0) {
        animal.think = 4 + this.random() * 9;
        animal.grazing = this.random() > 0.38;
        if (!animal.grazing) {
          animal.target.set(animal.home.x + (this.random() - 0.5) * 55, animal.home.y + (this.random() - 0.5) * 55);
          animal.speed = 0.75 + this.random() * 0.65;
        } else animal.speed = 0;
      }
      const dx = animal.target.x - position.x;
      const dz = animal.target.y - position.z;
      const distance = Math.hypot(dx, dz);
      if (distance > 0.7 && animal.speed > 0 && Math.hypot(position.x, position.z) < PLAYABLE_RADIUS) {
        const step = Math.min(distance, animal.speed * delta);
        position.x += (dx / distance) * step;
        position.z += (dz / distance) * step;
        const targetRotation = Math.atan2(-dx, -dz);
        let difference = targetRotation - animal.group.rotation.y;
        difference = Math.atan2(Math.sin(difference), Math.cos(difference));
        animal.group.rotation.y += difference * Math.min(1, delta * 5);
        animal.group.position.y = getTerrainHeight(position.x, position.z);
        animal.legs.forEach((leg, index) => {
          leg.rotation.x = Math.sin(time * animal.speed * 5 + (index % 2) * Math.PI) * Math.min(0.65, animal.speed * 0.12);
        });
        animal.headPivot.rotation.x = -0.1;
      } else {
        animal.legs.forEach((leg) => { leg.rotation.x *= Math.max(0, 1 - delta * 5); });
        animal.headPivot.rotation.x = animal.grazing ? 1.12 + Math.sin(time * 0.7 + animal.phase) * 0.12 : Math.sin(time * 0.5 + animal.phase) * 0.08;
      }
    }
    for (const bird of this.birds) {
      const angle = time * bird.speed + bird.phase;
      bird.group.position.set(bird.centerX + Math.cos(angle) * bird.radius, bird.height + Math.sin(time * 0.35 + bird.phase) * 6, bird.centerZ + Math.sin(angle) * bird.radius);
      bird.group.rotation.y = -angle;
      const flap = Math.sin(time * 7 + bird.phase) * 0.55;
      bird.leftWing.rotation.z = flap;
      bird.rightWing.rotation.z = -flap;
    }
  }
}
