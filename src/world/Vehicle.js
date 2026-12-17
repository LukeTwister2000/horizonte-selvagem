import * as THREE from 'three';
import { PLAYABLE_RADIUS, WATER_LEVEL } from '../core/terrain.js';
import { createRadialTexture } from './textures.js';

const clamp = THREE.MathUtils.clamp;
const damp = THREE.MathUtils.damp;

function angleDamp(current, target, lambda, delta) {
  let difference = target - current;
  difference = Math.atan2(Math.sin(difference), Math.cos(difference));
  return current + difference * (1 - Math.exp(-lambda * delta));
}

export class Vehicle {
  constructor(scene, groundProvider, collidersProvider = () => []) {
    this.scene = scene;
    this.groundProvider = groundProvider;
    this.collidersProvider = collidersProvider;
    this.group = new THREE.Group();
    this.group.name = 'Buggy de expedição Aurora';
    this.yaw = -0.42;
    this.speed = 0;
    this.fuel = 100;
    this.damage = 0;
    this.occupied = false;
    this.steerVisual = 0;
    this.collisionCooldown = 0;
    this.dustTimer = 0;
    this.dust = [];
    this.time = 0;
    this.build();
    this.reset();
    scene.add(this.group);
  }

  get position() {
    return this.group.position;
  }

  get speedKmh() {
    return Math.abs(this.speed) * 3.6;
  }

  get speedRatio() {
    return clamp(Math.abs(this.speed) / 27, 0, 1);
  }

  buildMaterials() {
    this.materials = {
      body: new THREE.MeshPhysicalMaterial({ color: 0xb85c26, roughness: 0.38, metalness: 0.25, clearcoat: 0.65, clearcoatRoughness: 0.35 }),
      dark: new THREE.MeshStandardMaterial({ color: 0x17211d, roughness: 0.72, metalness: 0.35 }),
      tire: new THREE.MeshStandardMaterial({ color: 0x0d0f0e, roughness: 0.96 }),
      hub: new THREE.MeshStandardMaterial({ color: 0x8f9290, roughness: 0.35, metalness: 0.75 }),
      seat: new THREE.MeshStandardMaterial({ color: 0x252a28, roughness: 0.9 }),
      glass: new THREE.MeshPhysicalMaterial({ color: 0x9fc9c2, roughness: 0.12, metalness: 0.1, clearcoat: 0.8, transparent: true, opacity: 0.72 }),
      lamp: new THREE.MeshStandardMaterial({ color: 0xffe9a8, emissive: 0xffd777, emissiveIntensity: 0.4, roughness: 0.25 }),
      brake: new THREE.MeshStandardMaterial({ color: 0x7f1712, emissive: 0xff2b1f, emissiveIntensity: 0.55, roughness: 0.35 }),
      cargo: new THREE.MeshStandardMaterial({ color: 0x46543f, roughness: 0.78, metalness: 0.2 }),
      red: new THREE.MeshStandardMaterial({ color: 0xa62b22, roughness: 0.55, metalness: 0.2 }),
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

  cylinder(parent, r1, r2, height, position, material, rotation = [0, 0, 0], segments = 12) {
    return this.mesh(new THREE.CylinderGeometry(r1, r2, height, segments), material, parent, position, rotation);
  }

  build() {
    this.buildMaterials();
    const g = this.group;
    g.rotation.order = 'YXZ';

    this.box(g, [1.9, 0.55, 3.65], [0, 0.68, 0], this.materials.body);
    this.box(g, [1.72, 0.42, 1.05], [0, 0.92, -1.62], this.materials.body, [-0.22, 0, 0]);
    this.box(g, [1.78, 0.16, 0.72], [0, 0.52, 1.72], this.materials.dark);
    this.box(g, [1.55, 0.18, 1.75], [0, 0.98, 0.28], this.materials.dark);
    this.box(g, [0.62, 0.62, 0.72], [-0.42, 1.18, 0.55], this.materials.seat, [-0.18, 0, 0]);
    this.box(g, [0.62, 0.62, 0.72], [0.42, 1.18, 0.55], this.materials.seat, [-0.18, 0, 0]);
    this.box(g, [0.58, 0.16, 0.55], [-0.42, 0.98, 0.02], this.materials.seat);
    this.box(g, [0.58, 0.16, 0.55], [0.42, 0.98, 0.02], this.materials.seat);
    this.box(g, [1.45, 0.09, 0.08], [0, 1.38, -0.28], this.materials.dark, [0.35, 0, 0]);

    const windshield = this.box(g, [1.58, 0.78, 0.045], [0, 1.52, -0.68], this.materials.glass, [-0.28, 0, 0]);
    windshield.castShadow = false;
    for (const x of [-0.78, 0.78]) {
      this.cylinder(g, 0.045, 0.045, 1.25, [x, 1.48, -0.55], this.materials.dark);
      this.cylinder(g, 0.045, 0.045, 1.15, [x, 1.42, 0.95], this.materials.dark);
      this.cylinder(g, 0.04, 0.04, 1.55, [x, 2.02, 0.2], this.materials.dark, [Math.PI / 2, 0, 0]);
    }
    this.cylinder(g, 0.04, 0.04, 1.58, [0, 2.04, 0.2], this.materials.dark, [0, 0, Math.PI / 2]);
    this.cylinder(g, 0.018, 0.018, 1.15, [0.72, 2.45, 1.0], this.materials.dark, [0.18, 0, -0.08], 6);
    this.mesh(new THREE.SphereGeometry(0.045, 8, 6), this.materials.lamp, g, [0.72, 3.02, 1.1], [0, 0, 0], false);

    for (const x of [-0.56, 0.56]) {
      const lamp = this.cylinder(g, 0.14, 0.16, 0.1, [x, 0.94, -2.02], this.materials.lamp, [Math.PI / 2, 0, 0], 14);
      lamp.castShadow = false;
      this.box(g, [0.34, 0.12, 0.05], [x, 0.78, 1.94], this.materials.brake);
    }
    this.box(g, [1.15, 0.5, 0.62], [0, 1.15, 1.48], this.materials.cargo);
    this.box(g, [0.42, 0.34, 0.24], [-0.42, 1.48, 1.48], this.materials.red);
    this.cylinder(g, 0.07, 0.07, 0.16, [-0.42, 1.68, 1.48], this.materials.dark, [0, 0, 0], 8);
    this.box(g, [0.9, 0.12, 0.12], [0, 0.48, -1.95], this.materials.dark);

    this.headlight = new THREE.SpotLight(0xffdf9f, 0, 48, Math.PI / 5.2, 0.55, 1.35);
    this.headlight.position.set(0, 1.05, -1.8);
    this.headlightTarget = new THREE.Object3D();
    this.headlightTarget.position.set(0, 0.25, -14);
    g.add(this.headlight, this.headlightTarget);
    this.headlight.target = this.headlightTarget;

    this.wheels = [];
    const tireGeometry = new THREE.CylinderGeometry(0.43, 0.43, 0.34, 20);
    const hubGeometry = new THREE.CylinderGeometry(0.19, 0.19, 0.37, 12);
    for (const [x, z, front] of [[-1.0, -1.28, true], [1.0, -1.28, true], [-1.0, 1.28, false], [1.0, 1.28, false]]) {
      const steer = new THREE.Group();
      steer.position.set(x, 0.43, z);
      const spin = new THREE.Group();
      steer.add(spin);
      const tire = new THREE.Mesh(tireGeometry, this.materials.tire);
      tire.rotation.z = Math.PI / 2;
      tire.castShadow = true;
      tire.receiveShadow = true;
      const hub = new THREE.Mesh(hubGeometry, this.materials.hub);
      hub.rotation.z = Math.PI / 2;
      hub.castShadow = true;
      spin.add(tire, hub);
      g.add(steer);
      this.wheels.push({ steer, spin, front });
    }

    const dustTexture = createRadialTexture(96, 'rgba(196,174,132,.5)', 'rgba(176,154,116,0)');
    for (let i = 0; i < 16; i += 1) {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: dustTexture, transparent: true, opacity: 0, depthWrite: false, color: 0xbfa77e }));
      sprite.scale.setScalar(1);
      sprite.userData.life = 1;
      this.scene.add(sprite);
      this.dust.push(sprite);
    }
  }

  reset() {
    this.group.position.set(88, this.groundProvider(88, 166) + 0.42, 166);
    this.yaw = -0.42;
    this.speed = 0;
    this.fuel = 100;
    this.damage = 0;
    this.occupied = false;
    this.steerVisual = 0;
    this.group.rotation.set(0, this.yaw, 0);
    if (this.headlight) this.headlight.intensity = 0;
    return this;
  }

  serialize() {
    return {
      x: this.group.position.x,
      z: this.group.position.z,
      yaw: this.yaw,
      fuel: this.fuel,
      damage: this.damage,
    };
  }

  restore(data) {
    if (!data || !Number.isFinite(data.x) || !Number.isFinite(data.z)) return this.reset();
    this.yaw = Number.isFinite(data.yaw) ? data.yaw : -0.42;
    this.fuel = clamp(Number(data.fuel ?? 100), 0, 100);
    this.damage = clamp(Number(data.damage ?? 0), 0, 100);
    this.speed = 0;
    this.occupied = false;
    const radius = Math.hypot(data.x, data.z);
    const scale = radius > PLAYABLE_RADIUS ? PLAYABLE_RADIUS / radius : 1;
    this.group.position.set(data.x * scale, this.groundProvider(data.x * scale, data.z * scale) + 0.42, data.z * scale);
    if (this.headlight) this.headlight.intensity = 0;
    return this;
  }

  forwardVector(target = new THREE.Vector3()) {
    return target.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
  }

  rightVector(target = new THREE.Vector3()) {
    return target.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
  }

  enter(player) {
    this.occupied = true;
    this.speed = 0;
    player.yaw = this.yaw;
    player.velocity.set(0, 0, 0);
    player.position.set(this.group.position.x, this.groundProvider(this.group.position.x, this.group.position.z), this.group.position.z);
    if (this.headlight) this.headlight.intensity = 75;
    this.materials.lamp.emissiveIntensity = 2.4;
  }

  exit(player) {
    this.occupied = false;
    this.speed = 0;
    const right = this.rightVector(new THREE.Vector3());
    const x = this.group.position.x + right.x * 2.3;
    const z = this.group.position.z + right.z * 2.3;
    player.teleport(x, z, this.yaw);
    player.keys.clear();
    if (this.headlight) this.headlight.intensity = 0;
    this.materials.lamp.emissiveIntensity = 0.4;
  }

  repair(amount = 55) {
    const before = this.damage;
    this.damage = clamp(this.damage - Math.max(0, amount), 0, 100);
    return before - this.damage;
  }

  refuel(amount = 40) {
    const before = this.fuel;
    this.fuel = clamp(this.fuel + Math.max(0, amount), 0, 100);
    return this.fuel - before;
  }

  collideWithTrees() {
    if (this.collisionCooldown > 0) return;
    const colliders = this.collidersProvider() ?? [];
    for (const tree of colliders) {
      const dx = this.group.position.x - tree.x;
      const dz = this.group.position.z - tree.z;
      const radius = 1.15 + (tree.scale ?? 8) * 0.045;
      const distanceSq = dx * dx + dz * dz;
      if (distanceSq >= radius * radius || distanceSq === 0) continue;
      const distance = Math.sqrt(distanceSq);
      const push = radius - distance;
      this.group.position.x += (dx / distance) * push;
      this.group.position.z += (dz / distance) * push;
      const impact = Math.abs(this.speed);
      this.speed *= 0.28;
      this.damage = clamp(this.damage + clamp(impact * 0.28, 1, 10), 0, 100);
      this.collisionCooldown = 0.55;
      break;
    }
  }

  spawnDust(delta) {
    this.dustTimer -= delta;
    if (Math.abs(this.speed) < 5 || this.dustTimer > 0) return;
    this.dustTimer = 0.07;
    const sprite = this.dust.find((item) => item.userData.life >= 1);
    if (!sprite) return;
    const back = this.forwardVector(new THREE.Vector3()).multiplyScalar(-1.7);
    sprite.position.set(
      this.group.position.x + back.x + (Math.random() - 0.5) * 1.4,
      this.group.position.y + 0.25,
      this.group.position.z + back.z + (Math.random() - 0.5) * 1.4,
    );
    sprite.scale.setScalar(0.8 + Math.random() * 0.8);
    sprite.userData.life = 0;
  }

  updateVisual(delta) {
    this.time += delta;
    if (this.collisionCooldown > 0) this.collisionCooldown -= delta;
    for (const wheel of this.wheels) {
      wheel.spin.rotation.x -= (this.speed * delta) / 0.43;
      if (wheel.front) wheel.steer.rotation.y = damp(wheel.steer.rotation.y, this.steerVisual, 12, delta);
    }
    const braking = this.occupied && this.braking;
    this.materials.brake.emissiveIntensity = braking ? 3.2 : 0.55 + Math.sin(this.time * 2) * 0.08;
    for (const sprite of this.dust) {
      if (sprite.userData.life >= 1) {
        sprite.material.opacity = 0;
        continue;
      }
      sprite.userData.life += delta * 0.85;
      sprite.position.y += delta * 0.75;
      sprite.scale.addScalar(delta * 1.5);
      sprite.material.opacity = Math.sin(Math.min(1, sprite.userData.life) * Math.PI) * 0.32;
    }
    if (this.occupied) this.spawnDust(delta);
  }

  update(delta, player, camera, options = {}) {
    if (!this.occupied) {
      this.updateVisual(delta);
      return;
    }
    const safeDelta = clamp(delta, 0, 0.05);
    const keys = player.keys;
    const throttle = keys.has('KeyW') ? 1 : 0;
    const reverse = keys.has('KeyS') ? 1 : 0;
    const steerLeft = keys.has('KeyA') ? 1 : 0;
    const steerRight = keys.has('KeyD') ? 1 : 0;
    const brake = keys.has('Space');
    const handbrake = keys.has('ShiftLeft') || keys.has('ShiftRight');
    const steerInput = steerLeft - steerRight;
    this.steerVisual = steerInput * 0.42;
    this.braking = brake || handbrake;

    const fuelMultiplier = options.fuelConsumptionMultiplier ?? 1;
    const hasFuel = this.fuel > 0;
    const damageLimit = 1 - this.damage / 135;
    const maxForward = clamp(27 * damageLimit, 7, 27);
    const maxReverse = -8;

    if (hasFuel && throttle) {
      this.speed += 13.5 * safeDelta * (1 - clamp(this.speed / maxForward, 0, 1) * 0.72);
      this.fuel = clamp(this.fuel - (0.55 + Math.abs(this.speed) * 0.018) * fuelMultiplier * safeDelta, 0, 100);
    } else if (hasFuel && reverse) {
      this.speed -= 9.5 * safeDelta;
      this.fuel = clamp(this.fuel - 0.35 * fuelMultiplier * safeDelta, 0, 100);
    }
    if (brake) this.speed = damp(this.speed, 0, 8, safeDelta);
    if (handbrake) this.speed = damp(this.speed, 0, 3.2, safeDelta);
    this.speed = damp(this.speed, 0, throttle || reverse ? 0.25 : 1.15, safeDelta);
    this.speed = clamp(this.speed, maxReverse, maxForward);

    const groundHere = this.groundProvider(this.group.position.x, this.group.position.z);
    const forward = this.forwardVector(new THREE.Vector3());
    const aheadX = this.group.position.x + forward.x * 3;
    const aheadZ = this.group.position.z + forward.z * 3;
    const aheadGround = this.groundProvider(aheadX, aheadZ);
    const slope = Math.abs(aheadGround - groundHere) / 3;
    if (slope > 0.72 && Math.abs(this.speed) > 7) {
      this.speed = damp(this.speed, Math.sign(this.speed) * 7, 5, safeDelta);
      this.damage = clamp(this.damage + safeDelta * 2.5, 0, 100);
    }
    if (groundHere < WATER_LEVEL - 0.7) {
      this.speed = damp(this.speed, 0, 1.4, safeDelta);
      if (Math.abs(this.speed) > 3) this.damage = clamp(this.damage + safeDelta * 1.8, 0, 100);
    }

    const speedFactor = clamp(Math.abs(this.speed) / 9, 0, 1) * Math.sign(this.speed || 1);
    const turnRate = (handbrake ? 1.45 : 1) * (0.55 + clamp(Math.abs(this.speed) / maxForward, 0, 1) * 0.75);
    this.yaw += steerInput * speedFactor * turnRate * safeDelta * 1.65;
    const steppedForward = this.forwardVector(new THREE.Vector3());
    this.group.position.x += steppedForward.x * this.speed * safeDelta;
    this.group.position.z += steppedForward.z * this.speed * safeDelta;
    this.collideWithTrees();

    const radius = Math.hypot(this.group.position.x, this.group.position.z);
    if (radius > PLAYABLE_RADIUS) {
      const scale = PLAYABLE_RADIUS / radius;
      this.group.position.x *= scale;
      this.group.position.z *= scale;
      this.speed *= 0.45;
    }

    const groundY = this.groundProvider(this.group.position.x, this.group.position.z);
    this.group.position.y = damp(this.group.position.y, groundY + 0.42, 14, safeDelta);
    this.group.rotation.y = this.yaw;
    const frontGround = this.groundProvider(
      this.group.position.x + steppedForward.x * 1.6,
      this.group.position.z + steppedForward.z * 1.6,
    );
    const backGround = this.groundProvider(
      this.group.position.x - steppedForward.x * 1.6,
      this.group.position.z - steppedForward.z * 1.6,
    );
    const right = this.rightVector(new THREE.Vector3());
    const rightGround = this.groundProvider(this.group.position.x + right.x * 1.1, this.group.position.z + right.z * 1.1);
    const leftGround = this.groundProvider(this.group.position.x - right.x * 1.1, this.group.position.z - right.z * 1.1);
    this.group.rotation.x = damp(this.group.rotation.x, clamp(Math.atan2(frontGround - backGround, 3.2), -0.42, 0.42), 10, safeDelta);
    this.group.rotation.z = damp(this.group.rotation.z, clamp(Math.atan2(rightGround - leftGround, 2.2), -0.42, 0.42), 10, safeDelta);
    this.group.rotation.order = 'YXZ';

    player.position.set(this.group.position.x, groundY, this.group.position.z);
    player.yaw = angleDamp(player.yaw, this.yaw, 0.55, safeDelta);
    player.velocity.copy(steppedForward).multiplyScalar(this.speed);
    player.activity = { moving: Math.abs(this.speed) > 0.4, sprinting: Math.abs(this.speed) > 12, swimming: false, crouching: false, driving: true };

    const orbitYaw = player.yaw;
    const distance = player.zoomed ? 5.2 : 8.6 + this.speedRatio * 1.7;
    const height = 2.7 + this.speedRatio * 0.55;
    const desired = new THREE.Vector3(
      this.group.position.x + Math.sin(orbitYaw) * distance,
      this.group.position.y + height,
      this.group.position.z + Math.cos(orbitYaw) * distance,
    );
    const desiredGround = this.groundProvider(desired.x, desired.z) + 1.1;
    desired.y = Math.max(desired.y, desiredGround);
    camera.position.lerp(desired, 1 - Math.exp(-7 * safeDelta));
    const lookTarget = this.group.position.clone().add(new THREE.Vector3(0, 1.25, 0)).addScaledVector(steppedForward, 2 + Math.abs(this.speed) * 0.08);
    camera.lookAt(lookTarget);
    const targetFov = player.zoomed ? 48 : 62 + this.speedRatio * 11;
    if (Math.abs(camera.fov - targetFov) > 0.02) {
      camera.fov = damp(camera.fov, targetFov, 6, safeDelta);
      camera.updateProjectionMatrix();
    }
    this.updateVisual(safeDelta);
  }
}
