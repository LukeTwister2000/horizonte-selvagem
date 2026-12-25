use std::alloc::{alloc, dealloc, Layout};
use std::f32::consts::PI;

const WORLD_SIZE: f32 = 1200.0;
const WORLD_HALF: f32 = WORLD_SIZE * 0.5;
const WATER_LEVEL: f32 = 5.0;
const PLAYABLE_RADIUS: f32 = 565.0;
const SEED: u32 = 41723;

// 2D Simplex Noise constants (exact match to simplex-noise v4)
const F2: f64 = 0.3660254037844386; // 0.5 * (sqrt(3) - 1)
const G2: f64 = 0.21132486540518713; // (3 - sqrt(3)) / 6

const GRAD2: [f64; 24] = [
    1.0, 1.0, -1.0, 1.0, 1.0, -1.0, -1.0, -1.0,
    1.0, 0.0, -1.0, 0.0, 1.0, 0.0, -1.0, 0.0,
    0.0, 1.0, 0.0, -1.0, 0.0, 1.0, 0.0, -1.0,
];

use std::sync::OnceLock;

struct PermTable {
    perm: [u8; 512],
    perm_grad2x: [f64; 512],
    perm_grad2y: [f64; 512],
}

static PERM_TABLE: OnceLock<PermTable> = OnceLock::new();

fn mulberry32_next(seed: &mut u32) -> f64 {
    *seed = seed.wrapping_add(0x6d2b79f5);
    let mut t = *seed;
    t = (t ^ (t >> 15)).wrapping_mul(t | 1);
    t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
    ((t ^ (t >> 14)) as f64) / 4294967296.0
}

fn get_perm_table() -> &'static PermTable {
    PERM_TABLE.get_or_init(|| {
        let mut seed = SEED;
        let mut p = [0u8; 512];
        for i in 0..256 {
            p[i] = i as u8;
        }
        for i in 0..255 {
            let r = i + ((mulberry32_next(&mut seed) * ((256 - i) as f64)) as usize);
            p.swap(i, r);
        }
        for i in 256..512 {
            p[i] = p[i - 256];
        }
        let mut gx = [0.0f64; 512];
        let mut gy = [0.0f64; 512];
        for i in 0..512 {
            let idx = ((p[i] as usize) % 12) * 2;
            gx[i] = GRAD2[idx];
            gy[i] = GRAD2[idx + 1];
        }
        PermTable {
            perm: p,
            perm_grad2x: gx,
            perm_grad2y: gy,
        }
    })
}

#[inline]
fn noise2d(x: f64, y: f64) -> f64 {
    let tbl = get_perm_table();
    let s = (x + y) * F2;
    let i = (x + s).floor() as i32;
    let j = (y + s).floor() as i32;
    let t = ((i + j) as f64) * G2;
    let x0 = x - (i as f64 - t);
    let y0 = y - (j as f64 - t);

    let (i1, j1) = if x0 > y0 { (1, 0) } else { (0, 1) };
    let x1 = x0 - (i1 as f64) + G2;
    let y1 = y0 - (j1 as f64) + G2;
    let x2 = x0 - 1.0 + 2.0 * G2;
    let y2 = y0 - 1.0 + 2.0 * G2;

    let ii = (i & 255) as usize;
    let jj = (j & 255) as usize;

    let mut n0 = 0.0;
    let mut t0 = 0.5 - x0 * x0 - y0 * y0;
    if t0 >= 0.0 {
        let gi0 = ii + tbl.perm[jj] as usize;
        t0 *= t0;
        n0 = t0 * t0 * (tbl.perm_grad2x[gi0] * x0 + tbl.perm_grad2y[gi0] * y0);
    }

    let mut n1 = 0.0;
    let mut t1 = 0.5 - x1 * x1 - y1 * y1;
    if t1 >= 0.0 {
        let gi1 = ii + i1 + tbl.perm[jj + j1] as usize;
        t1 *= t1;
        n1 = t1 * t1 * (tbl.perm_grad2x[gi1] * x1 + tbl.perm_grad2y[gi1] * y1);
    }

    let mut n2 = 0.0;
    let mut t2 = 0.5 - x2 * x2 - y2 * y2;
    if t2 >= 0.0 {
        let gi2 = ii + 1 + tbl.perm[jj + 1] as usize;
        t2 *= t2;
        n2 = t2 * t2 * (tbl.perm_grad2x[gi2] * x2 + tbl.perm_grad2y[gi2] * y2);
    }

    70.0 * (n0 + n1 + n2)
}

#[inline]
fn clamp_f64(v: f64, lo: f64, hi: f64) -> f64 {
    v.max(lo).min(hi)
}

#[inline]
fn lerp_f64(a: f64, b: f64, t: f64) -> f64 {
    a + (b - a) * t
}

#[inline]
fn smoothstep_f64(edge0: f64, edge1: f64, x: f64) -> f64 {
    let t = clamp_f64((x - edge0) / (edge1 - edge0), 0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

#[inline]
fn fbm_internal(x: f64, z: f64, octaves: u32) -> f64 {
    let mut value = 0.0;
    let mut amplitude = 0.5;
    let mut frequency = 1.0;
    for _ in 0..octaves {
        value += noise2d(x * frequency, z * frequency) * amplitude;
        frequency *= 2.03;
        amplitude *= 0.5;
    }
    value
}

#[inline]
fn river_x_internal(z: f64) -> f64 {
    -100.0 + (z * 0.006).sin() * 45.0 + (z * 0.013).sin() * 25.0
}

#[inline]
fn terrain_height_internal(x: f64, z: f64) -> f64 {
    let broad = fbm_internal(x * 0.0022, z * 0.0022, 5) * 29.0;
    let detail = fbm_internal(x * 0.011 + 18.0, z * 0.011 - 9.0, 3) * 4.2;
    let northern_rise = clamp_f64((-z - 80.0) / 480.0, 0.0, 1.0).powf(1.45) * 69.0;
    let ridge = fbm_internal(x * 0.004 - 11.0, z * 0.004 + 7.0, 3).max(0.0) * northern_rise * 0.38;
    let mut height = 18.0 + broad + detail + northern_rise + ridge;

    let lake_dx = (x + 75.0) * 0.94;
    let lake_dz = z - 40.0;
    let lake_dist = (lake_dx * lake_dx + lake_dz * lake_dz).sqrt();
    let lake_mask = 1.0 - smoothstep_f64(74.0, 148.0, lake_dist);
    height = lerp_f64(height, 0.35 + detail * 0.08, lake_mask);

    let river_dist = (x - river_x_internal(z)).abs();
    let river_mask = 1.0 - smoothstep_f64(10.0, 32.0, river_dist);
    height = lerp_f64(height, 2.1 + detail * 0.05, river_mask * 0.97);

    let border = smoothstep_f64(510.0, 650.0, (x * x + z * z).sqrt());
    height += border * 45.0;
    height
}

// --- Memory management for JS <-> WASM zero-copy TypedArray transfers ---

#[no_mangle]
pub extern "C" fn alloc_f32(len: usize) -> *mut f32 {
    if len == 0 {
        return std::ptr::null_mut();
    }
    let layout = Layout::array::<f32>(len).unwrap();
    unsafe { alloc(layout) as *mut f32 }
}

#[no_mangle]
pub extern "C" fn free_f32(ptr: *mut f32, len: usize) {
    if ptr.is_null() || len == 0 {
        return;
    }
    let layout = Layout::array::<f32>(len).unwrap();
    unsafe { dealloc(ptr as *mut u8, layout) }
}

#[no_mangle]
pub extern "C" fn engine_version() -> u32 {
    202601 // Rust WASM Horizon Core v2.0
}

#[no_mangle]
pub extern "C" fn terrain_height(x: f32, z: f32) -> f32 {
    terrain_height_internal(x as f64, z as f64) as f32
}

#[no_mangle]
pub extern "C" fn terrain_fbm(x: f32, z: f32, octaves: u32) -> f32 {
    fbm_internal(x as f64, z as f64, octaves) as f32
}

/// Generates high-resolution terrain vertices, normals, biome-tinted colors, and
/// multi-scale crevice Ambient Occlusion in a single optimized Rust/WASM pass.
#[no_mangle]
pub extern "C" fn build_terrain_mesh(
    segments: u32,
    out_positions: *mut f32,
    out_normals: *mut f32,
    out_colors: *mut f32,
    out_uvs: *mut f32,
) {
    let seg = segments as usize;
    let stride = seg + 1;
    let total = stride * stride;
    let positions = unsafe { std::slice::from_raw_parts_mut(out_positions, total * 3) };
    let normals = unsafe { std::slice::from_raw_parts_mut(out_normals, total * 3) };
    let colors = unsafe { std::slice::from_raw_parts_mut(out_colors, total * 3) };
    let uvs = unsafe { std::slice::from_raw_parts_mut(out_uvs, total * 2) };

    let step = (WORLD_SIZE as f64) / (segments as f64);
    let mut heights = vec![0.0f32; total];

    // Pass 1: positions & UVs
    for iz in 0..=seg {
        let z = -(WORLD_HALF as f64) + (iz as f64) * step;
        for ix in 0..=seg {
            let x = -(WORLD_HALF as f64) + (ix as f64) * step;
            let y = terrain_height_internal(x, z) as f32;
            let idx = iz * stride + ix;
            heights[idx] = y;
            positions[idx * 3] = x as f32;
            positions[idx * 3 + 1] = y;
            positions[idx * 3 + 2] = z as f32;
            uvs[idx * 2] = ((x as f32 + WORLD_HALF) / WORLD_SIZE) * 135.0;
            uvs[idx * 2 + 1] = ((z as f32 + WORLD_HALF) / WORLD_SIZE) * 135.0;
        }
    }

    // Pass 2: accurate central-difference normals + 8-tap Crevice Ambient Occlusion + biome color
    let inv_2step = 1.0 / (2.0 * step as f32);
    for iz in 0..=seg {
        let z = -(WORLD_HALF as f32) + (iz as f32) * (step as f32);
        let iz_m = iz.saturating_sub(1);
        let iz_p = (iz + 1).min(seg);
        let iz_m2 = iz.saturating_sub(3);
        let iz_p2 = (iz + 3).min(seg);
        for ix in 0..=seg {
            let x = -(WORLD_HALF as f32) + (ix as f32) * (step as f32);
            let idx = iz * stride + ix;
            let y = heights[idx];

            let ix_m = ix.saturating_sub(1);
            let ix_p = (ix + 1).min(seg);
            let ix_m2 = ix.saturating_sub(3);
            let ix_p2 = (ix + 3).min(seg);

            let hl = heights[iz * stride + ix_m];
            let hr = heights[iz * stride + ix_p];
            let hb = heights[iz_m * stride + ix];
            let hf = heights[iz_p * stride + ix];

            let mut nx = (hl - hr) * inv_2step;
            let mut ny = 1.0f32;
            let mut nz = (hb - hf) * inv_2step;
            let len = (nx * nx + ny * ny + nz * nz).sqrt().max(1e-6);
            nx /= len;
            ny /= len;
            nz /= len;
            normals[idx * 3] = nx;
            normals[idx * 3 + 1] = ny;
            normals[idx * 3 + 2] = nz;

            // Multi-scale crevice Ambient Occlusion (darkens canyons, valleys, riverbanks, cliff bases)
            let avg_near = (hl + hr + hb + hf) * 0.25;
            let avg_far = (heights[iz * stride + ix_m2]
                + heights[iz * stride + ix_p2]
                + heights[iz_m2 * stride + ix]
                + heights[iz_p2 * stride + ix])
                * 0.25;
            let concavity = ((avg_near - y) * 0.32 + (avg_far - y) * 0.14).clamp(-0.12, 0.55);
            let ao = (1.0 - concavity * 0.85).clamp(0.46, 1.04);

            let slope = 1.0 - ny;
            // Richer biome blending (shore sand, rocky cliffs, deep forest, alpine meadow)
            let (mut r, mut g, mut b) = if y < WATER_LEVEL + 1.4 {
                let wet = ((WATER_LEVEL + 0.6 - y) / 2.6).clamp(0.0, 1.0);
                // Wet shoreline sand darkens smoothly into the riverbed
                let darken = 1.0 - wet * 0.38;
                (0.76 * darken, 0.71 * darken, 0.54 * darken)
            } else if slope > 0.21 || y > 64.0 {
                // Exposed canyon rock & high peaks
                let rock_blend = ((slope - 0.18) * 3.2).clamp(0.0, 1.0);
                (
                    0.72 + rock_blend * 0.08,
                    0.71 + rock_blend * 0.05,
                    0.66 + rock_blend * 0.04,
                )
            } else if x < -170.0 {
                (0.58, 0.74, 0.50)
            } else if z < -60.0 {
                (0.70, 0.81, 0.58)
            } else {
                (0.80, 0.87, 0.68)
            };

            // Procedural macro-variation + crevice AO
            let micro = 0.90 + (x * 0.12 + z * 0.08).sin() * 0.045 + (x * 0.047 - z * 0.063).cos() * 0.035;
            let shade = micro * ao;
            r = (r * shade).clamp(0.0, 1.0);
            g = (g * shade).clamp(0.0, 1.0);
            b = (b * shade).clamp(0.0, 1.0);

            colors[idx * 3] = r;
            colors[idx * 3 + 1] = g;
            colors[idx * 3 + 2] = b;
        }
    }
}

/// Off-road Expedition Buggy physics step in Rust/WASM with Nitro Boost,
/// 4-wheel terrain suspension tilt, fuel/damage scaling, and tree collision.
///
/// `state` layout (16 floats, read/write):
/// [0] x, [1] y, [2] z, [3] yaw,
/// [4] speed, [5] fuel, [6] damage, [7] nitro_charge (0..100),
/// [8] steer_visual, [9] pitch, [10] roll, [11] collision_cooldown,
/// [12] nitro_active (0 or 1), [13] hit_impulse (0..1), [14] wheel_spin_delta, [15] reserved
///
/// `inputs` layout (8 floats, read-only):
/// [0] delta, [1] throttle (-1..1), [2] steer (-1..1), [3] brake (0/1),
/// [4] nitro_pressed (0/1), [5] fuel_mult, [6] is_raining (0/1), [7] collider_count
///
/// `colliders` layout: flat array of [x, z, scale] per tree (3 floats each).
#[no_mangle]
pub extern "C" fn step_vehicle_physics(
    state_ptr: *mut f32,
    inputs_ptr: *const f32,
    colliders_ptr: *const f32,
) {
    let state = unsafe { std::slice::from_raw_parts_mut(state_ptr, 16) };
    let inputs = unsafe { std::slice::from_raw_parts(inputs_ptr, 8) };

    let dt = inputs[0].clamp(0.001, 0.05);
    let throttle = inputs[1].clamp(-1.0, 1.0);
    let steer_input = inputs[2].clamp(-1.0, 1.0);
    let braking = inputs[3] > 0.5;
    let nitro_req = inputs[4] > 0.5;
    let fuel_mult = inputs[5].max(0.2);
    let is_raining = inputs[6] > 0.5;
    let collider_count = inputs[7].max(0.0) as usize;

    let mut x = state[0];
    let mut z = state[2];
    let mut yaw = state[3];
    let mut speed = state[4];
    let mut fuel = state[5];
    let mut damage = state[6];
    let mut nitro = state[7];
    let mut steer_vis = state[8];
    let mut pitch = state[9];
    let mut roll = state[10];
    let mut cooldown = (state[11] - dt).max(0.0);

    let health_factor = 1.0 - (damage / 100.0) * 0.42;
    let can_nitro = nitro_req && throttle > 0.1 && fuel > 0.5 && nitro > 2.0 && !braking;
    let nitro_active = if can_nitro { 1.0 } else { 0.0 };

    if can_nitro {
        nitro = (nitro - dt * 28.0).clamp(0.0, 100.0);
    } else {
        nitro = (nitro + dt * 11.5).clamp(0.0, 100.0);
    }

    let max_speed = (if can_nitro { 41.5 } else { 27.5 }) * health_factor;
    let accel = (if can_nitro { 34.0 } else { 19.0 }) * health_factor;
    let grip = if is_raining { 0.86 } else { 1.0 };

    if fuel > 0.0 && throttle != 0.0 {
        speed += throttle * accel * dt;
        let burn = (0.88 + speed.abs() * 0.052) * (if can_nitro { 1.65 } else { 1.0 });
        fuel = (fuel - dt * burn * fuel_mult).clamp(0.0, 100.0);
    } else {
        speed *= (-2.2 * dt).exp();
    }

    if braking {
        speed *= (-8.5 * dt).exp();
    }

    speed = speed.clamp(-11.0, max_speed);

    // Steering response
    let speed_factor = (speed.abs() / 6.5).clamp(0.0, 1.0);
    let dir_sign = if speed >= 0.0 { 1.0 } else { -1.0 };
    let high_speed_damp = 1.0 - (speed.abs() / 48.0).clamp(0.0, 0.45);
    yaw += steer_input * 1.95 * grip * high_speed_damp * speed_factor * dir_sign * dt;
    steer_vis += (steer_input * 0.46 - steer_vis) * (1.0 - (-10.0 * dt).exp());

    let fwd_x = -yaw.sin();
    let fwd_z = -yaw.cos();
    let right_x = yaw.cos();
    let right_z = -yaw.sin();

    let next_x = x + fwd_x * speed * dt;
    let next_z = z + fwd_z * speed * dt;

    // Boundary & deep water safety
    let next_r = (next_x * next_x + next_z * next_z).sqrt();
    let next_ground = terrain_height_internal(next_x as f64, next_z as f64) as f32;
    if next_r < PLAYABLE_RADIUS && next_ground > WATER_LEVEL - 0.55 {
        x = next_x;
        z = next_z;
    } else {
        speed *= -0.25;
    }

    // Tree collision broadphase in Rust
    let mut hit_impulse = 0.0f32;
    if cooldown <= 0.0 && collider_count > 0 && !colliders_ptr.is_null() {
        let colliders = unsafe { std::slice::from_raw_parts(colliders_ptr, collider_count * 3) };
        for i in 0..collider_count {
            let tx = colliders[i * 3];
            let tz = colliders[i * 3 + 1];
            let tscale = colliders[i * 3 + 2];
            let dx = x - tx;
            let dz = z - tz;
            let r = 1.15 + tscale * 0.045;
            let d2 = dx * dx + dz * dz;
            if d2 < r * r && d2 > 1e-6 {
                let d = d2.sqrt();
                let push = r - d;
                x += (dx / d) * push;
                z += (dz / d) * push;
                let impact = speed.abs();
                speed *= 0.28;
                damage = (damage + (impact * 0.26).clamp(1.0, 10.0)).clamp(0.0, 100.0);
                cooldown = 0.55;
                hit_impulse = (impact / 28.0).clamp(0.15, 1.0);
                break;
            }
        }
    }

    // 4-wheel terrain suspension sampling
    let h_center = terrain_height_internal(x as f64, z as f64) as f32;
    let h_front = terrain_height_internal((x + fwd_x * 1.45) as f64, (z + fwd_z * 1.45) as f64) as f32;
    let h_back = terrain_height_internal((x - fwd_x * 1.45) as f64, (z - fwd_z * 1.45) as f64) as f32;
    let h_right = terrain_height_internal((x + right_x * 1.05) as f64, (z + right_z * 1.05) as f64) as f32;
    let h_left = terrain_height_internal((x - right_x * 1.05) as f64, (z - right_z * 1.05) as f64) as f32;

    // Add subtle nitro squat (rear dips slightly under boost) & steering body roll
    let nitro_squat = if can_nitro { 0.045 } else { 0.0 };
    let target_pitch = ((h_front - h_back) / 2.9).atan().clamp(-0.42, 0.42) + nitro_squat;
    let turn_roll = steer_vis * (speed / 30.0).clamp(-1.0, 1.0) * 0.14;
    let target_roll = ((h_left - h_right) / 2.1).atan().clamp(-0.38, 0.38) + turn_roll;

    let susp_k = 1.0 - (-9.5 * dt).exp();
    pitch += (target_pitch - pitch) * susp_k;
    roll += (target_roll - roll) * susp_k;

    let y = h_center + 0.42;
    let wheel_spin_delta = (speed * dt) / 0.43;

    state[0] = x;
    state[1] = y;
    state[2] = z;
    state[3] = yaw;
    state[4] = speed;
    state[5] = fuel;
    state[6] = damage;
    state[7] = nitro;
    state[8] = steer_vis;
    state[9] = pitch;
    state[10] = roll;
    state[11] = cooldown;
    state[12] = nitro_active;
    state[13] = hit_impulse;
    state[14] = wheel_spin_delta;
    state[15] = if h_center < WATER_LEVEL + 0.8 { 1.0 } else { 0.0 };
}

/// Fast batch bird boids / soaring flock simulation in Rust/WASM.
/// `birds_ptr`: 8 floats per bird: [x, y, z, yaw, speed, phase, center_x, center_z]
#[no_mangle]
pub extern "C" fn step_bird_flock(
    birds_ptr: *mut f32,
    count: usize,
    dt: f32,
    time: f32,
) {
    if count == 0 || birds_ptr.is_null() {
        return;
    }
    let data = unsafe { std::slice::from_raw_parts_mut(birds_ptr, count * 8) };
    let step_dt = dt.clamp(0.001, 0.05);
    for i in 0..count {
        let base = i * 8;
        let cx = data[base + 6];
        let cz = data[base + 7];
        let phase = data[base + 5];
        let speed = data[base + 4];
        let angle = time * (0.24 + (i % 5) as f32 * 0.03) + phase;
        let radius = 34.0 + ((i * 17) % 45) as f32;
        let nx = cx + angle.cos() * radius;
        let nz = cz + angle.sin() * radius;
        let ground = terrain_height_internal(nx as f64, nz as f64) as f32;
        let ny = ground.max(WATER_LEVEL + 8.0) + 18.0 + (time * 0.7 + phase).sin() * 4.5;
        let dx = nx - data[base];
        let dz = nz - data[base + 2];
        let yaw = if dx * dx + dz * dz > 1e-6 {
            dx.atan2(dz)
        } else {
            data[base + 3] + speed * step_dt * 0.05
        };
        data[base] = nx;
        data[base + 1] = ny;
        data[base + 2] = nz;
        data[base + 3] = yaw.rem_euclid(PI * 2.0);
    }
}
