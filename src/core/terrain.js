import { createNoise2D } from 'simplex-noise';

export const WORLD_SIZE = 1200;
export const WORLD_HALF = WORLD_SIZE / 2;
export const PLAYABLE_RADIUS = 565;
export const WATER_LEVEL = 5;
export const SEED = 41723;

export function mulberry32(seed) {
  return function random() {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const random = mulberry32(SEED);
const noise2D = createNoise2D(random);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (min, max, value) => {
  const x = clamp((value - min) / (max - min), 0, 1);
  return x * x * (3 - 2 * x);
};

export function fbm(x, z, octaves = 4) {
  let value = 0;
  let amplitude = 0.5;
  let frequency = 1;
  for (let i = 0; i < octaves; i += 1) {
    value += noise2D(x * frequency, z * frequency) * amplitude;
    frequency *= 2.03;
    amplitude *= 0.5;
  }
  return value;
}

export function riverX(z) {
  return -100 + Math.sin(z * 0.006) * 45 + Math.sin(z * 0.013) * 25;
}

export function getTerrainHeight(x, z) {
  const broad = fbm(x * 0.0022, z * 0.0022, 5) * 29;
  const detail = fbm(x * 0.011 + 18, z * 0.011 - 9, 3) * 4.2;
  const northernRise = Math.pow(clamp((-z - 80) / 480, 0, 1), 1.45) * 69;
  const ridge = Math.max(0, fbm(x * 0.004 - 11, z * 0.004 + 7, 3)) * northernRise * 0.38;
  let height = 18 + broad + detail + northernRise + ridge;

  const lakeDistance = Math.hypot((x + 75) * 0.94, z - 40);
  const lakeMask = 1 - smoothstep(74, 148, lakeDistance);
  height = lerp(height, 0.35 + detail * 0.08, lakeMask);

  const riverDistance = Math.abs(x - riverX(z));
  const riverMask = 1 - smoothstep(10, 32, riverDistance);
  height = lerp(height, 2.1 + detail * 0.05, riverMask * 0.97);

  const border = smoothstep(510, 650, Math.hypot(x, z));
  height += border * 45;
  return height;
}

export function getTerrainNormal(x, z, target) {
  const epsilon = 0.8;
  const left = getTerrainHeight(x - epsilon, z);
  const right = getTerrainHeight(x + epsilon, z);
  const back = getTerrainHeight(x, z - epsilon);
  const front = getTerrainHeight(x, z + epsilon);
  target.set(left - right, epsilon * 2, back - front).normalize();
  return target;
}

export function isWater(x, z) {
  return getTerrainHeight(x, z) < WATER_LEVEL - 0.25;
}

export function isDeepWater(x, z) {
  return getTerrainHeight(x, z) < WATER_LEVEL - 1.05;
}

export function getRegionName(x, z) {
  if (Math.hypot(x - 65, z - 160) < 75) return 'Base do Guarda';
  if (Math.hypot(x + 75, z - 40) < 160) return 'Lago do Sereno';
  if (z < -270) return 'Cordilheira Aurora';
  if (x < -170) return 'Mata Antiga';
  if (z > 210 && Math.abs(x - riverX(z)) < 100) return 'Vale das Águas';
  if (z < -60) return 'Alto do Pinheiral';
  return 'Campina do Horizonte';
}

export const POIS = Object.freeze([
  { id: 'lake', name: 'Estação Lago do Sereno', shortName: 'Lago do Sereno', x: 60, z: 55, type: 'station', icon: '◉', description: 'Sensores aquáticos monitoram a qualidade da água e a migração das aves.' },
  { id: 'watchtower', name: 'Torre do Pinheiral', shortName: 'Torre do Pinheiral', x: 185, z: -120, type: 'station', icon: '△', description: 'Uma torre de observação acima da copa das araucárias.' },
  { id: 'summit', name: 'Repetidora Pico Aurora', shortName: 'Pico Aurora', x: 65, z: -365, type: 'station', icon: '⌁', description: 'O elo mais alto da rede, cercado pelas montanhas do norte.' },
  { id: 'waterfall', name: 'Refúgio Vale das Águas', shortName: 'Vale das Águas', x: riverX(280) + 38, z: 280, type: 'station', icon: '≋', description: 'A estação junto às quedas registra o fluxo do rio Sereno.' },
  { id: 'ancient', name: 'Santuário da Araucária', shortName: 'Mata Antiga', x: -270, z: -90, type: 'landmark', icon: '♧', description: 'Uma araucária centenária abriga um ecossistema inteiro.' },
]);

export const SPAWN = Object.freeze({ x: 78, z: 174, yaw: 0.12 });

export function distanceToPOI(x, z, poi) {
  return Math.hypot(x - poi.x, z - poi.z);
}
