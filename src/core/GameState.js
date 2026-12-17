import { POIS } from './terrain.js';

export const STATION_IDS = Object.freeze(POIS.filter((poi) => poi.type === 'station').map((poi) => poi.id));
export const LANDMARK_IDS = Object.freeze(POIS.filter((poi) => poi.type === 'landmark').map((poi) => poi.id));
export const SAVE_VERSION = 2;
export const ARTIFACT_TOTAL = 8;

export const RESOURCE_LABELS = Object.freeze({
  berries: 'Bagas',
  wood: 'Madeira',
  scrap: 'Sucata',
});

export const RECIPES = Object.freeze({
  ration: Object.freeze({
    id: 'ration',
    name: 'Ração cozida',
    description: 'Restaura fome e um pouco de saúde · tecla Q',
    cost: Object.freeze({ berries: 3, wood: 1 }),
    output: 'ration',
  }),
  medkit: Object.freeze({
    id: 'medkit',
    name: 'Kit médico',
    description: 'Restaura bastante saúde · tecla Z',
    cost: Object.freeze({ berries: 2, scrap: 1 }),
    output: 'medkit',
  }),
  repairKit: Object.freeze({
    id: 'repairKit',
    name: 'Kit de reparo',
    description: 'Repara 55% do buggy · tecla R',
    cost: Object.freeze({ scrap: 2, wood: 1 }),
    output: 'repairKit',
  }),
  fuelCan: Object.freeze({
    id: 'fuelCan',
    name: 'Galão de campo',
    description: 'Adiciona 40 de combustível · tecla V',
    cost: Object.freeze({ scrap: 1, wood: 1 }),
    output: 'fuelCan',
  }),
});

const PERKS_BY_LEVEL = Object.freeze({
  2: Object.freeze({ id: 'folego-eficiente', name: 'Fôlego eficiente', description: 'Recuperação de fôlego +30%.' }),
  3: Object.freeze({ id: 'olhos-de-campo', name: 'Olhos de campo', description: 'Raio de interação +2 m.' }),
  4: Object.freeze({ id: 'motor-economico', name: 'Motor econômico', description: 'Buggy consome 25% menos combustível.' }),
  5: Object.freeze({ id: 'metabolismo-estavel', name: 'Metabolismo estável', description: 'Fome e sede diminuem 20% mais devagar.' }),
  6: Object.freeze({ id: 'olhar-fotografico', name: 'Olhar fotográfico', description: 'Pontuação de fotos +25%.' }),
});

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function xpToNextLevel(level) {
  return 140 + (Math.max(1, level) - 1) * 90;
}

function defaultInventory() {
  return { berries: 2, wood: 1, scrap: 0, ration: 0, medkit: 0, repairKit: 0, fuelCan: 0 };
}

export class GameState extends EventTarget {
  constructor() {
    super();
    this.reset();
  }

  reset() {
    this.activated = new Set();
    this.discovered = new Set(['base']);
    this.scanned = new Set();
    this.research = 0;
    this.elapsed = 0;
    this.dayTime = 9.25;
    this.completed = false;

    this.experience = 0;
    this.level = 1;
    this.perks = new Set();
    this.hunger = 88;
    this.thirst = 82;
    this.inventory = defaultInventory();
    this.collectedNodes = {};
    this.artifacts = new Set();
    this.photos = {};
    this.bestPhoto = 0;
    this.activeCache = null;
    this.cacheCompleted = 0;
    this.emit('change');
  }

  emit(type, detail = {}) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  get xpProgress() {
    return clamp(this.experience / xpToNextLevel(this.level), 0, 1);
  }

  get staminaRegenMultiplier() {
    return this.perks.has('folego-eficiente') ? 1.3 : 1;
  }

  get interactionRadiusBonus() {
    return this.perks.has('olhos-de-campo') ? 2 : 0;
  }

  get fuelConsumptionMultiplier() {
    return this.perks.has('motor-economico') ? 0.75 : 1;
  }

  get survivalDrainMultiplier() {
    return this.perks.has('metabolismo-estavel') ? 0.8 : 1;
  }

  get photoScoreMultiplier() {
    return this.perks.has('olhar-fotografico') ? 1.25 : 1;
  }

  get photoCount() {
    return Object.keys(this.photos).length;
  }

  grantResearch(amount) {
    const value = Math.max(0, Math.floor(amount) || 0);
    if (!value) return 0;
    this.research += value;
    this.emit('research', { amount: value, research: this.research });
    this.emit('change');
    return value;
  }

  grantXp(amount, source = 'exploração') {
    let remaining = Math.max(0, Math.floor(amount) || 0);
    if (!remaining) return 0;
    this.experience += remaining;
    let required = xpToNextLevel(this.level);
    while (this.experience >= required && this.level < 99) {
      this.experience -= required;
      this.level += 1;
      const perk = PERKS_BY_LEVEL[this.level];
      if (perk) this.perks.add(perk.id);
      this.emit('levelup', { level: this.level, perk: perk ?? null, source });
      required = xpToNextLevel(this.level);
    }
    this.emit('xp', { amount: remaining, source, level: this.level, experience: this.experience });
    this.emit('change');
    return remaining;
  }

  activateStation(id) {
    if (!STATION_IDS.includes(id) || this.activated.has(id)) return false;
    this.activated.add(id);
    this.grantResearch(250);
    this.grantXp(65, 'estação');
    const poi = POIS.find((item) => item.id === id);
    this.emit('station', { poi, count: this.activated.size });
    if (this.activated.size === STATION_IDS.length && !this.completed) {
      this.completed = true;
      this.emit('complete', { research: this.research });
    }
    this.emit('change');
    return true;
  }

  discover(id) {
    if (this.discovered.has(id)) return false;
    this.discovered.add(id);
    if (id !== 'base') {
      this.grantResearch(50);
      this.grantXp(12, 'descoberta');
    }
    const poi = POIS.find((item) => item.id === id);
    this.emit('discovery', { poi });
    this.emit('change');
    return true;
  }

  scan(id, reward = 100) {
    if (this.scanned.has(id)) return false;
    this.scanned.add(id);
    this.grantResearch(reward);
    this.grantXp(28, 'registro');
    this.emit('scan', { id, reward });
    this.emit('change');
    return true;
  }

  addResource(resource, amount = 1) {
    if (!(resource in this.inventory)) return 0;
    const value = Math.max(0, Math.floor(amount) || 0);
    if (!value) return 0;
    this.inventory[resource] += value;
    this.emit('inventory', { inventory: { ...this.inventory }, resource, amount: value });
    this.emit('change');
    return value;
  }

  canAffordRecipe(recipeId) {
    const recipe = RECIPES[recipeId];
    if (!recipe) return false;
    return Object.entries(recipe.cost).every(([resource, amount]) => (this.inventory[resource] ?? 0) >= amount);
  }

  recipeCostText(recipeId) {
    const recipe = RECIPES[recipeId];
    if (!recipe) return '';
    return Object.entries(recipe.cost)
      .map(([resource, amount]) => `${amount}× ${RESOURCE_LABELS[resource] ?? resource}`)
      .join(' · ');
  }

  craft(recipeId) {
    const recipe = RECIPES[recipeId];
    if (!recipe || !this.canAffordRecipe(recipeId)) return null;
    for (const [resource, amount] of Object.entries(recipe.cost)) this.inventory[resource] -= amount;
    this.inventory[recipe.output] += 1;
    this.grantXp(10, 'fabricação');
    this.emit('craft', { recipe, inventory: { ...this.inventory } });
    this.emit('inventory', { inventory: { ...this.inventory }, recipe: recipe.id });
    this.emit('change');
    return recipe;
  }

  collectNode(id, resource, amount = 1, now = this.elapsed, cooldown = 180) {
    const last = this.collectedNodes[id];
    if (last !== undefined && now - last < cooldown) return false;
    this.collectedNodes[id] = now;
    this.addResource(resource, amount);
    this.grantXp(8, 'coleta');
    this.emit('resource', { id, resource, amount });
    return true;
  }

  isNodeAvailable(id, now = this.elapsed, cooldown = 180) {
    const last = this.collectedNodes[id];
    return last === undefined || now - last >= cooldown;
  }

  collectArtifact(id) {
    if (this.artifacts.has(id)) return false;
    this.artifacts.add(id);
    this.grantResearch(175);
    this.grantXp(45, 'fragmento');
    this.emit('artifact', { id, count: this.artifacts.size, total: ARTIFACT_TOTAL });
    this.emit('change');
    return true;
  }

  startCache(id, x, z, duration = 300) {
    if (this.activeCache) return false;
    this.activeCache = {
      id,
      x,
      z,
      startedAt: this.elapsed,
      expiresAt: this.elapsed + Math.max(30, duration),
    };
    this.emit('cache', { cache: { ...this.activeCache } });
    this.emit('change');
    return true;
  }

  completeCache() {
    if (!this.activeCache || this.elapsed > this.activeCache.expiresAt) {
      this.activeCache = null;
      return null;
    }
    const cache = { ...this.activeCache };
    this.activeCache = null;
    this.cacheCompleted += 1;
    this.addResource('scrap', 2);
    this.addResource('fuelCan', 1);
    this.grantResearch(175);
    this.grantXp(60, 'cache');
    this.emit('cache-collected', { cache, count: this.cacheCompleted });
    this.emit('change');
    return cache;
  }

  capturePhoto(subjectId, options = {}) {
    const { baseScore = 100, distance = 20, night = false, rain = false } = options;
    const distanceFactor = distance < 8 ? 0.55 : distance <= 25 ? 1 : distance <= 70 ? 1.15 : 0.75;
    const weatherFactor = (night ? 1.15 : 1) * (rain ? 1.1 : 1);
    let score = Math.max(5, Math.round(baseScore * distanceFactor * weatherFactor * this.photoScoreMultiplier));
    const repeat = subjectId in this.photos;
    if (repeat) score = Math.max(5, Math.ceil(score * 0.2));
    this.photos[subjectId] = Math.max(this.photos[subjectId] ?? 0, score);
    this.bestPhoto = Math.max(this.bestPhoto, score);
    this.grantResearch(score);
    this.grantXp(Math.max(6, Math.round(score / 4)), 'fotografia');
    this.emit('photo', { subjectId, score, repeat, bestPhoto: this.bestPhoto, photoCount: this.photoCount });
    this.emit('change');
    return { subjectId, score, repeat, bestPhoto: this.bestPhoto };
  }

  eat() {
    if (this.inventory.ration > 0) {
      this.inventory.ration -= 1;
      this.hunger = clamp(this.hunger + 45, 0, 100);
      this.thirst = clamp(this.thirst - 3, 0, 100);
      this.emit('inventory', { inventory: { ...this.inventory }, consumed: 'ration' });
      this.emit('change');
      return { ok: true, item: 'ration', label: 'Ração cozida', hungerDelta: 45, thirstDelta: -3, healthDelta: 8 };
    }
    if (this.inventory.berries > 0) {
      this.inventory.berries -= 1;
      this.hunger = clamp(this.hunger + 12, 0, 100);
      this.thirst = clamp(this.thirst + 6, 0, 100);
      this.emit('inventory', { inventory: { ...this.inventory }, consumed: 'berries' });
      this.emit('change');
      return { ok: true, item: 'berries', label: 'Bagas silvestres', hungerDelta: 12, thirstDelta: 6, healthDelta: 2 };
    }
    return { ok: false, item: null, label: 'Sem alimento', hungerDelta: 0, thirstDelta: 0, healthDelta: 0 };
  }

  useMedkit() {
    if (this.inventory.medkit <= 0) return { ok: false, item: 'medkit', label: 'Kit médico', healthDelta: 0 };
    this.inventory.medkit -= 1;
    this.emit('inventory', { inventory: { ...this.inventory }, consumed: 'medkit' });
    this.emit('change');
    return { ok: true, item: 'medkit', label: 'Kit médico', healthDelta: 45 };
  }

  useRepairKit() {
    if (this.inventory.repairKit <= 0) return { ok: false, item: 'repairKit', label: 'Kit de reparo', repairAmount: 0 };
    this.inventory.repairKit -= 1;
    this.emit('inventory', { inventory: { ...this.inventory }, consumed: 'repairKit' });
    this.emit('change');
    return { ok: true, item: 'repairKit', label: 'Kit de reparo', repairAmount: 55 };
  }

  useFuelCan() {
    if (this.inventory.fuelCan <= 0) return { ok: false, item: 'fuelCan', label: 'Galão de campo', fuelAmount: 0 };
    this.inventory.fuelCan -= 1;
    this.emit('inventory', { inventory: { ...this.inventory }, consumed: 'fuelCan' });
    this.emit('change');
    return { ok: true, item: 'fuelCan', label: 'Galão de campo', fuelAmount: 40 };
  }

  update(deltaSeconds, activity = {}) {
    const safeDelta = Math.max(0, Math.min(deltaSeconds, 0.25));
    this.elapsed += safeDelta;
    this.dayTime = (this.dayTime + safeDelta / 60) % 24;

    const hungerRate = activity.driving ? 0.035 : activity.swimming ? 0.08 : activity.sprinting ? 0.16 : activity.moving ? 0.09 : 0.045;
    const thirstRate = activity.driving ? 0.05 : activity.swimming ? 0.16 : activity.sprinting ? 0.22 : activity.moving ? 0.13 : 0.07;
    this.hunger = clamp(this.hunger - hungerRate * this.survivalDrainMultiplier * safeDelta, 0, 100);
    this.thirst = clamp(this.thirst - thirstRate * this.survivalDrainMultiplier * safeDelta, 0, 100);

    let survivalDamage = 0;
    if (this.hunger <= 0) survivalDamage += 0.7 * safeDelta;
    if (this.thirst <= 0) survivalDamage += 0.9 * safeDelta;

    if (this.activeCache && this.elapsed > this.activeCache.expiresAt) {
      const expired = { ...this.activeCache };
      this.activeCache = null;
      this.emit('cache-expired', { cache: expired });
      this.emit('change');
    }
    return survivalDamage;
  }

  get objectiveText() {
    if (this.activeCache) return 'Cache de suprimentos ativo — recupere antes que expire';
    if (this.completed) return `Rede restaurada · fragmentos ${this.artifacts.size}/${ARTIFACT_TOTAL} · continue explorando`;
    const remaining = STATION_IDS.length - this.activated.size;
    return `Reative as estações de pesquisa · ${remaining} restante${remaining === 1 ? '' : 's'}`;
  }

  serialize(player = null, extra = {}) {
    return {
      version: SAVE_VERSION,
      activated: [...this.activated],
      discovered: [...this.discovered],
      scanned: [...this.scanned],
      research: this.research,
      elapsed: this.elapsed,
      dayTime: this.dayTime,
      completed: this.completed,
      experience: this.experience,
      level: this.level,
      perks: [...this.perks],
      hunger: this.hunger,
      thirst: this.thirst,
      inventory: { ...this.inventory },
      collectedNodes: { ...this.collectedNodes },
      artifacts: [...this.artifacts],
      photos: { ...this.photos },
      bestPhoto: this.bestPhoto,
      activeCache: this.activeCache ? { ...this.activeCache } : null,
      cacheCompleted: this.cacheCompleted,
      player: player ? { x: player.position.x, y: player.position.y, z: player.position.z, yaw: player.yaw } : null,
      vehicle: extra.vehicle ?? null,
      cameraMode: extra.cameraMode ?? null,
      savedAt: new Date().toISOString(),
    };
  }

  restore(data) {
    if (!data || ![1, SAVE_VERSION].includes(data.version)) throw new Error('Save incompatível.');
    this.activated = new Set((data.activated ?? []).filter((id) => STATION_IDS.includes(id)));
    this.discovered = new Set(['base', ...(data.discovered ?? [])]);
    this.scanned = new Set(data.scanned ?? []);
    this.research = Math.max(0, Number(data.research) || 0);
    this.elapsed = Math.max(0, Number(data.elapsed) || 0);
    this.dayTime = ((Number(data.dayTime) || 9.25) % 24 + 24) % 24;

    this.experience = Math.max(0, Number(data.experience) || 0);
    this.level = clamp(Math.floor(Number(data.level) || 1), 1, 99);
    this.perks = new Set(Array.isArray(data.perks) ? data.perks.filter((perk) => typeof perk === 'string') : []);
    this.hunger = clamp(Number(data.hunger ?? 88), 0, 100);
    this.thirst = clamp(Number(data.thirst ?? 82), 0, 100);
    this.inventory = { ...defaultInventory(), ...(data.inventory ?? {}) };
    for (const key of Object.keys(this.inventory)) this.inventory[key] = Math.max(0, Math.floor(Number(this.inventory[key]) || 0));
    this.collectedNodes = data.collectedNodes && typeof data.collectedNodes === 'object' ? { ...data.collectedNodes } : {};
    this.artifacts = new Set(Array.isArray(data.artifacts) ? data.artifacts.filter((id) => typeof id === 'string') : []);
    this.photos = data.photos && typeof data.photos === 'object' ? { ...data.photos } : {};
    this.bestPhoto = Math.max(0, Number(data.bestPhoto) || 0, ...Object.values(this.photos).map((value) => Number(value) || 0));
    this.activeCache = data.activeCache && Number.isFinite(data.activeCache.x) && Number.isFinite(data.activeCache.z)
      ? { ...data.activeCache }
      : null;
    this.cacheCompleted = Math.max(0, Number(data.cacheCompleted) || 0);
    this.completed = this.activated.size === STATION_IDS.length;
    this.emit('change');
    return data.player ?? null;
  }
}
