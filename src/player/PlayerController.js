import * as THREE from 'three';
import { SPAWN, WATER_LEVEL, PLAYABLE_RADIUS, getTerrainHeight, isDeepWater } from '../core/terrain.js';

export class PlayerController {
  constructor(camera, canvas) {
    this.camera = camera;
    this.canvas = canvas;
    this.position = new THREE.Vector3();
    this.velocity = new THREE.Vector3();
    this.keys = new Set();
    this.yaw = SPAWN.yaw;
    this.pitch = -0.04;
    this.verticalVelocity = 0;
    this.grounded = true;
    this.enabled = false;
    this.sensitivity = 0.00165;
    this.stamina = 100;
    this.health = 100;
    this.bobPhase = 0;
    this.stepDistance = 0;
    this.zoomed = false;
    this.flashlightOn = false;
    this.swimming = false;
    this.groundProvider = (x, z) => getTerrainHeight(x, z);
    this.onFootstep = null;
    this.onBoundary = null;
    this.onInteract = null;
    this.onMap = null;
    this.onFall = null;
    this.touchMove = new THREE.Vector2();
    this.gamepadButtons = [];
    this.forward = new THREE.Vector3();
    this.right = new THREE.Vector3();
    this.movement = new THREE.Vector3();
    this.camera.rotation.order = 'YXZ';
    this.createFlashlight();
    this.bindEvents();
    this.reset();
  }

  createFlashlight() {
    this.flashlight = new THREE.SpotLight(0xffe4b0, 0, 42, Math.PI / 7, 0.48, 1.4);
    this.flashlight.position.set(0.18, -0.18, 0.1);
    this.flashlightTarget = new THREE.Object3D();
    this.flashlightTarget.position.set(0, -0.6, -12);
    this.camera.add(this.flashlight, this.flashlightTarget);
    this.flashlight.target = this.flashlightTarget;
  }

  bindEvents() {
    window.addEventListener('keydown', (event) => {
      if (!this.enabled) return;
      if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight', 'KeyC'].includes(event.code)) event.preventDefault();
      this.keys.add(event.code);
      if (event.code === 'KeyF' && !event.repeat) this.toggleFlashlight();
    });
    window.addEventListener('keyup', (event) => this.keys.delete(event.code));
    window.addEventListener('blur', () => this.keys.clear());
    document.addEventListener('mousemove', (event) => {
      if (!this.enabled || document.pointerLockElement !== this.canvas) return;
      this.rotate(event.movementX, event.movementY);
    });
    this.canvas.addEventListener('mousedown', (event) => {
      if (!this.enabled) return;
      if (document.pointerLockElement !== this.canvas) {
        this.requestLock();
        return;
      }
      if (event.button === 2) this.zoomed = true;
    });
    window.addEventListener('mouseup', (event) => {
      if (event.button === 2) this.zoomed = false;
    });
    this.canvas.addEventListener('contextmenu', (event) => event.preventDefault());
  }

  rotate(deltaX, deltaY) {
    this.yaw -= deltaX * this.sensitivity;
    this.pitch -= deltaY * this.sensitivity;
    this.pitch = THREE.MathUtils.clamp(this.pitch, -Math.PI * 0.48, Math.PI * 0.48);
  }

  requestLock() {
    if (this.canvas.requestPointerLock) {
      const result = this.canvas.requestPointerLock();
      if (result?.catch) result.catch(() => {});
    }
  }

  reset() {
    this.position.set(SPAWN.x, getTerrainHeight(SPAWN.x, SPAWN.z), SPAWN.z);
    this.velocity.set(0, 0, 0);
    this.verticalVelocity = 0;
    this.yaw = SPAWN.yaw;
    this.pitch = -0.04;
    this.stamina = 100;
    this.health = 100;
    this.grounded = true;
    this.updateCamera(0, 0);
  }

  restore(playerData) {
    if (!playerData || !Number.isFinite(playerData.x) || !Number.isFinite(playerData.z)) return;
    this.position.set(playerData.x, getTerrainHeight(playerData.x, playerData.z), playerData.z);
    this.yaw = Number.isFinite(playerData.yaw) ? playerData.yaw : SPAWN.yaw;
    this.velocity.set(0, 0, 0);
    this.verticalVelocity = 0;
    this.updateCamera(0, 0);
  }

  teleport(x, z, yaw = this.yaw) {
    this.position.set(x, this.groundProvider(x, z), z);
    this.yaw = yaw;
    this.verticalVelocity = 0;
    this.velocity.set(0, 0, 0);
    this.updateCamera(0, 0);
  }

  setSensitivity(value) {
    this.sensitivity = 0.00055 + (value / 100) * 0.0022;
  }

  toggleFlashlight() {
    this.flashlightOn = !this.flashlightOn;
    this.flashlight.intensity = this.flashlightOn ? 95 : 0;
  }

  update(delta) {
    if (!this.enabled) return;
    const gamepad = this.pollGamepad(delta);
    const forwardInput = (this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0) - this.touchMove.y - (gamepad?.moveY ?? 0);
    const sideInput = (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0) + this.touchMove.x + (gamepad?.moveX ?? 0);
    const inputLength = Math.hypot(forwardInput, sideInput);
    const moving = inputLength > 0.08;
    this.swimming = isDeepWater(this.position.x, this.position.z);
    const wantsSprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || gamepad?.sprint;
    const sprinting = moving && wantsSprint && this.stamina > 1 && !this.swimming && !this.zoomed;
    const crouching = this.keys.has('KeyC') && !this.swimming;
    const speed = this.swimming ? 2.35 : crouching ? 2.4 : sprinting ? 9.2 : this.zoomed ? 2.8 : 5.25;

    if (sprinting) this.stamina = Math.max(0, this.stamina - delta * 18);
    else this.stamina = Math.min(100, this.stamina + delta * (moving ? 9 : 14));
    if (this.swimming) this.stamina = Math.max(0, this.stamina - delta * 2.2);

    this.forward.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    this.right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    this.movement.set(0, 0, 0);
    if (moving) {
      const norm = Math.max(1, inputLength);
      this.movement.addScaledVector(this.forward, forwardInput / norm);
      this.movement.addScaledVector(this.right, sideInput / norm);
      this.movement.normalize().multiplyScalar(speed);
    }
    const responsiveness = this.grounded ? 12 : 3.2;
    this.velocity.x = THREE.MathUtils.damp(this.velocity.x, this.movement.x, responsiveness, delta);
    this.velocity.z = THREE.MathUtils.damp(this.velocity.z, this.movement.z, responsiveness, delta);

    const oldX = this.position.x;
    const oldZ = this.position.z;
    this.position.x += this.velocity.x * delta;
    this.position.z += this.velocity.z * delta;
    const radius = Math.hypot(this.position.x, this.position.z);
    if (radius > PLAYABLE_RADIUS) {
      const scale = PLAYABLE_RADIUS / radius;
      this.position.x *= scale;
      this.position.z *= scale;
      this.onBoundary?.();
    }

    let ground = this.groundProvider(this.position.x, this.position.z);
    if (this.swimming) ground = Math.max(ground, WATER_LEVEL - 1.2);
    const jumpPressed = this.keys.has('Space') || gamepad?.jump;
    if (jumpPressed && this.grounded && !this.swimming) {
      this.verticalVelocity = 6.4;
      this.grounded = false;
      this.keys.delete('Space');
    }
    if (!this.grounded) {
      this.verticalVelocity -= 17.5 * delta;
      this.position.y += this.verticalVelocity * delta;
      if (this.position.y <= ground) {
        const impact = -this.verticalVelocity;
        this.position.y = ground;
        this.verticalVelocity = 0;
        this.grounded = true;
        if (impact > 12) {
          const damage = Math.min(45, (impact - 12) * 5);
          this.health = Math.max(15, this.health - damage);
          this.onFall?.(damage);
        }
      }
    } else {
      this.position.y = THREE.MathUtils.damp(this.position.y, ground, 22, delta);
      if (Math.abs(this.position.y - ground) < 0.02) this.position.y = ground;
    }

    const horizontalSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    const traveled = Math.hypot(this.position.x - oldX, this.position.z - oldZ);
    this.stepDistance += traveled;
    if (this.grounded && horizontalSpeed > 0.8 && this.stepDistance > (sprinting ? 2.75 : 2.05)) {
      this.stepDistance = 0;
      this.onFootstep?.(sprinting, this.swimming);
    }
    this.bobPhase += horizontalSpeed * delta * 1.7;
    this.updateCamera(delta, horizontalSpeed, sprinting, crouching);
  }

  pollGamepad(delta) {
    const pad = navigator.getGamepads?.()[0];
    if (!pad) return null;
    const deadzone = (value) => Math.abs(value) < 0.16 ? 0 : value;
    this.rotate(-deadzone(pad.axes[2] ?? 0) * delta * 520, -deadzone(pad.axes[3] ?? 0) * delta * 430);
    const pressed = (index) => !!pad.buttons[index]?.pressed;
    if (pressed(2) && !this.gamepadButtons[2]) this.onInteract?.();
    if (pressed(9) && !this.gamepadButtons[9]) this.onMap?.();
    const state = { moveX: deadzone(pad.axes[0] ?? 0), moveY: deadzone(pad.axes[1] ?? 0), jump: pressed(0), sprint: pressed(10) };
    this.gamepadButtons = pad.buttons.map((button) => button.pressed);
    return state;
  }

  updateCamera(delta, horizontalSpeed, sprinting = false, crouching = false) {
    const bobStrength = this.grounded ? Math.min(horizontalSpeed / 8, 1) : 0;
    const bobY = Math.abs(Math.sin(this.bobPhase)) * 0.035 * bobStrength;
    const bobX = Math.sin(this.bobPhase * 0.5) * 0.022 * bobStrength;
    const eyeHeight = this.swimming ? 0.5 : crouching ? 1.12 : 1.72;
    this.camera.position.set(this.position.x, this.position.y + eyeHeight + bobY, this.position.z);
    this.camera.position.addScaledVector(this.right, bobX);
    const targetRoll = -this.velocity.dot(this.right) * 0.0012 + Math.sin(this.bobPhase * 0.5) * 0.004 * bobStrength;
    this.camera.rotation.set(this.pitch, this.yaw, targetRoll, 'YXZ');
    const targetFov = this.zoomed ? 29 : sprinting ? 74 : 67;
    const previousFov = this.camera.fov;
    this.camera.fov = delta > 0 ? THREE.MathUtils.damp(this.camera.fov, targetFov, 9, delta) : targetFov;
    if (Math.abs(previousFov - this.camera.fov) > 0.001) this.camera.updateProjectionMatrix();
  }

  setCinematic(time) {
    const angle = 0.32 + time * 0.006;
    this.camera.position.set(105 + Math.sin(angle) * 18, 28 + Math.sin(time * 0.08) * 2, 190 + Math.cos(angle) * 15);
    this.camera.lookAt(-10, 13, 35);
    if (this.camera.fov !== 58) {
      this.camera.fov = 58;
      this.camera.updateProjectionMatrix();
    }
  }
}
