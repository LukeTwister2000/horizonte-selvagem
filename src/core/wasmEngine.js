/**
 * Rust/WebAssembly bridge for Horizonte Selvagem (`crates/horizon-core`).
 * Accelerates procedural terrain mesh + crevice AO generation, off-road buggy
 * physics with nitro boost, and bird flock simulation.
 */

let wasmInstance = null;
let wasmPromise = null;

export function isWasmReady() {
  return wasmInstance !== null;
}

export function getWasmExports() {
  return wasmInstance?.exports ?? null;
}

export async function initWasmEngine() {
  if (wasmInstance) return wasmInstance.exports;
  if (wasmPromise) return wasmPromise;

  wasmPromise = (async () => {
    try {
      let bytes;
      if (typeof window !== 'undefined' && typeof fetch === 'function') {
        const response = await fetch('/wasm/horizon_core.wasm');
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        bytes = await response.arrayBuffer();
      } else {
        const [{ readFile }, { fileURLToPath }] = await Promise.all([
          import('node:fs/promises'),
          import('node:url'),
        ]);
        const wasmPath = fileURLToPath(new URL('../../public/wasm/horizon_core.wasm', import.meta.url));
        bytes = await readFile(wasmPath);
      }
      const { instance } = await WebAssembly.instantiate(bytes, {});
      wasmInstance = instance;
      return instance.exports;
    } catch (error) {
      console.warn('[HorizonCore WASM] Fallback to JS:', error?.message ?? error);
      return null;
    }
  })();

  return wasmPromise;
}

/**
 * Generates terrain vertex attributes (positions, normals, biome+crevice-AO colors, uvs)
 * directly inside Rust/WASM linear memory.
 */
export function buildTerrainMeshWasm(segments) {
  const exports = getWasmExports();
  if (!exports?.build_terrain_mesh) return null;

  const stride = segments + 1;
  const vertices = stride * stride;
  const posLen = vertices * 3;
  const normLen = vertices * 3;
  const colLen = vertices * 3;
  const uvLen = vertices * 2;

  const posPtr = exports.alloc_f32(posLen);
  const normPtr = exports.alloc_f32(normLen);
  const colPtr = exports.alloc_f32(colLen);
  const uvPtr = exports.alloc_f32(uvLen);

  try {
    exports.build_terrain_mesh(segments, posPtr, normPtr, colPtr, uvPtr);
    const mem = exports.memory.buffer;
    const positions = new Float32Array(mem, posPtr, posLen).slice();
    const normals = new Float32Array(mem, normPtr, normLen).slice();
    const colors = new Float32Array(mem, colPtr, colLen).slice();
    const uvs = new Float32Array(mem, uvPtr, uvLen).slice();
    return { positions, normals, colors, uvs, vertices };
  } finally {
    exports.free_f32(posPtr, posLen);
    exports.free_f32(normPtr, normLen);
    exports.free_f32(colPtr, colLen);
    exports.free_f32(uvPtr, uvLen);
  }
}

/**
 * Persistent WASM scratchpad for zero-allocation per-frame off-road vehicle physics.
 */
export class WasmVehicleSolver {
  constructor() {
    this.statePtr = 0;
    this.inputsPtr = 0;
    this.collidersPtr = 0;
    this.colliderCapacity = 0;
    this.ready = false;
  }

  ensureAllocated(colliderCount) {
    const exports = getWasmExports();
    if (!exports?.step_vehicle_physics) return false;
    if (!this.statePtr) {
      this.statePtr = exports.alloc_f32(16);
      this.inputsPtr = exports.alloc_f32(8);
    }
    if (colliderCount > this.colliderCapacity) {
      if (this.collidersPtr) exports.free_f32(this.collidersPtr, this.colliderCapacity * 3);
      this.colliderCapacity = Math.max(colliderCount, 1024);
      this.collidersPtr = exports.alloc_f32(this.colliderCapacity * 3);
    }
    this.ready = true;
    return true;
  }

  uploadColliders(treeData) {
    const exports = getWasmExports();
    if (!exports || !treeData?.length) return 0;
    if (!this.ensureAllocated(treeData.length)) return 0;
    const view = new Float32Array(exports.memory.buffer, this.collidersPtr, treeData.length * 3);
    for (let i = 0; i < treeData.length; i += 1) {
      const t = treeData[i];
      view[i * 3] = t.x;
      view[i * 3 + 1] = t.z;
      view[i * 3 + 2] = t.scale ?? 8;
    }
    return treeData.length;
  }

  step(stateArray, inputsArray, colliderCount) {
    const exports = getWasmExports();
    if (!exports || !this.ensureAllocated(colliderCount)) return false;
    const mem = exports.memory.buffer;
    new Float32Array(mem, this.statePtr, 16).set(stateArray);
    new Float32Array(mem, this.inputsPtr, 8).set(inputsArray);
    exports.step_vehicle_physics(this.statePtr, this.inputsPtr, this.collidersPtr);
    stateArray.set(new Float32Array(exports.memory.buffer, this.statePtr, 16));
    return true;
  }
}
