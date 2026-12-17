import { POIS } from './terrain.js';

export const STATION_IDS = Object.freeze(POIS.filter((poi) => poi.type === 'station').map((poi) => poi.id));
export const LANDMARK_IDS = Object.freeze(POIS.filter((poi) => poi.type === 'landmark').map((poi) => poi.id));
export const SAVE_VERSION = 1;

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
    this.emit('change');
  }

  emit(type, detail = {}) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  activateStation(id) {
    if (!STATION_IDS.includes(id) || this.activated.has(id)) return false;
    this.activated.add(id);
    this.research += 250;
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
    this.research += id === 'base' ? 0 : 50;
    const poi = POIS.find((item) => item.id === id);
    this.emit('discovery', { poi });
    this.emit('change');
    return true;
  }

  scan(id, reward = 100) {
    if (this.scanned.has(id)) return false;
    this.scanned.add(id);
    this.research += reward;
    this.emit('scan', { id, reward });
    this.emit('change');
    return true;
  }

  update(deltaSeconds) {
    const safeDelta = Math.max(0, Math.min(deltaSeconds, 0.25));
    this.elapsed += safeDelta;
    this.dayTime = (this.dayTime + safeDelta / 60) % 24; // um dia completo em 24 minutos
  }

  get objectiveText() {
    if (this.completed) return 'Rede restaurada — continue explorando';
    const remaining = STATION_IDS.length - this.activated.size;
    return `Reative as estações de pesquisa · ${remaining} restante${remaining === 1 ? '' : 's'}`;
  }

  serialize(player = null) {
    return {
      version: SAVE_VERSION,
      activated: [...this.activated],
      discovered: [...this.discovered],
      scanned: [...this.scanned],
      research: this.research,
      elapsed: this.elapsed,
      dayTime: this.dayTime,
      completed: this.completed,
      player: player ? { x: player.position.x, y: player.position.y, z: player.position.z, yaw: player.yaw } : null,
      savedAt: new Date().toISOString(),
    };
  }

  restore(data) {
    if (!data || data.version !== SAVE_VERSION) throw new Error('Save incompatível.');
    this.activated = new Set((data.activated ?? []).filter((id) => STATION_IDS.includes(id)));
    this.discovered = new Set(['base', ...(data.discovered ?? [])]);
    this.scanned = new Set(data.scanned ?? []);
    this.research = Math.max(0, Number(data.research) || 0);
    this.elapsed = Math.max(0, Number(data.elapsed) || 0);
    this.dayTime = ((Number(data.dayTime) || 9.25) % 24 + 24) % 24;
    this.completed = this.activated.size === STATION_IDS.length;
    this.emit('change');
    return data.player ?? null;
  }
}
