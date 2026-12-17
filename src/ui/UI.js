import { POIS, WORLD_HALF, WATER_LEVEL, getRegionName, getTerrainHeight } from '../core/terrain.js';

export class UI {
  constructor(game, player, world, audio) {
    this.game = game;
    this.player = player;
    this.world = world;
    this.audio = audio;
    this.mode = 'loading';
    this.settingsOrigin = 'start';
    this.helpOrigin = 'pause';
    this.actions = {};
    this.lastUpdate = 0;
    this.interaction = null;
    this.photoMode = false;
    this.boundaryNotificationTime = 0;
    this.elements = {};
    const ids = [
      'loading-screen', 'loading-progress', 'loading-label', 'start-screen', 'hud', 'new-game-btn', 'continue-btn',
      'mission-count', 'mission-text', 'station-pips', 'research-value', 'time-value', 'weather-value', 'region-name',
      'stamina-bar', 'health-bar', 'stamina-value', 'health-value', 'interaction-prompt', 'interaction-title',
      'interaction-subtitle', 'notification-stack', 'map-screen', 'pause-screen', 'settings-screen', 'help-screen',
      'completion-screen', 'photo-overlay', 'photo-location', 'fade', 'mobile-controls', 'quality-select',
      'volume-range', 'sensitivity-range', 'ui-scale-range', 'daycycle-toggle', 'map-progress', 'poi-list',
      'completion-research', 'completion-time', 'zoom-overlay', 'target-label', 'rain-lens',
    ];
    ids.forEach((id) => { this.elements[id] = document.getElementById(id); });
    this.compass = document.getElementById('compass-canvas');
    this.compassContext = this.compass.getContext('2d');
    this.mapCanvas = document.getElementById('map-canvas');
    this.mapContext = this.mapCanvas.getContext('2d');
    this.mapBase = document.createElement('canvas');
    this.mapBase.width = this.mapBase.height = 360;
    this.isTouch = matchMedia('(pointer: coarse)').matches;
    this.bindEvents();
    this.buildMapBase();
    this.loadSettings();
  }

  bindEvents() {
    const on = (id, event, handler) => document.getElementById(id)?.addEventListener(event, handler);
    on('new-game-btn', 'click', () => this.actions.startNew?.());
    on('continue-btn', 'click', () => this.actions.continue?.());
    on('resume-btn', 'click', () => this.resume());
    on('save-menu-btn', 'click', () => this.actions.saveAndMenu?.());
    on('help-btn', 'click', () => this.openHelp());
    on('help-back-btn', 'click', () => this.closeHelp());
    on('settings-btn', 'click', () => this.openSettings('pause'));
    on('start-settings-btn', 'click', () => this.openSettings('start'));
    on('settings-back-btn', 'click', () => this.closeSettings());
    on('completion-close-btn', 'click', () => this.resume());
    document.querySelector('[data-close="map"]')?.addEventListener('click', () => this.resume());
    for (const id of ['quality-select', 'volume-range', 'sensitivity-range', 'ui-scale-range', 'daycycle-toggle']) {
      on(id, 'input', () => this.applySettings());
    }
    window.addEventListener('keydown', (event) => {
      if (event.repeat) return;
      if (event.code === 'KeyM' && ['playing', 'map'].includes(this.mode)) {
        event.preventDefault();
        this.mode === 'map' ? this.resume() : this.openMap();
      } else if (event.code === 'KeyP' && this.mode === 'playing') {
        event.preventDefault();
        this.togglePhoto();
      } else if (event.code === 'KeyE' && this.mode === 'playing' && !this.photoMode) {
        this.actions.interact?.();
      } else if (event.code === 'Escape') {
        if (['map', 'settings', 'help', 'completion'].includes(this.mode)) this.resume();
        else if (this.mode === 'pause') this.resume();
      }
    });
    document.addEventListener('pointerlockchange', () => {
      if (this.mode === 'playing' && this.player.enabled && !this.isTouch && document.pointerLockElement !== this.player.canvas) this.openPause();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.mode === 'playing') this.openPause();
    });
    this.bindTouch();
  }

  bindTouch() {
    const movePad = document.getElementById('move-pad');
    const knob = movePad.querySelector('i');
    let movePointer = null;
    const updateMove = (event) => {
      const rect = movePad.getBoundingClientRect();
      let x = event.clientX - (rect.left + rect.width / 2);
      let y = event.clientY - (rect.top + rect.height / 2);
      const length = Math.hypot(x, y);
      const max = rect.width * 0.34;
      if (length > max) { x *= max / length; y *= max / length; }
      this.player.touchMove.set(x / max, y / max);
      knob.style.transform = `translate(${x}px,${y}px)`;
    };
    movePad.addEventListener('pointerdown', (event) => { movePointer = event.pointerId; movePad.setPointerCapture(event.pointerId); updateMove(event); });
    movePad.addEventListener('pointermove', (event) => { if (event.pointerId === movePointer) updateMove(event); });
    const endMove = () => { movePointer = null; this.player.touchMove.set(0, 0); knob.style.transform = ''; };
    movePad.addEventListener('pointerup', endMove);
    movePad.addEventListener('pointercancel', endMove);
    const lookPad = document.getElementById('look-pad');
    let lookPointer = null;
    let lastX = 0;
    let lastY = 0;
    lookPad.addEventListener('pointerdown', (event) => { lookPointer = event.pointerId; lastX = event.clientX; lastY = event.clientY; lookPad.setPointerCapture(event.pointerId); });
    lookPad.addEventListener('pointermove', (event) => {
      if (event.pointerId !== lookPointer) return;
      this.player.rotate((event.clientX - lastX) * 2.2, (event.clientY - lastY) * 2.2);
      lastX = event.clientX;
      lastY = event.clientY;
    });
    lookPad.addEventListener('pointerup', () => { lookPointer = null; });
    document.getElementById('touch-interact').addEventListener('click', () => this.actions.interact?.());
    document.getElementById('touch-map').addEventListener('click', () => this.openMap());
    const jump = document.getElementById('touch-jump');
    jump.addEventListener('pointerdown', () => this.player.keys.add('Space'));
    jump.addEventListener('pointerup', () => this.player.keys.delete('Space'));
  }

  setLoading(progress, label) {
    const percent = Math.round(progress * 100);
    this.elements['loading-progress'].style.width = `${percent}%`;
    this.elements['loading-label'].textContent = `${label} · ${percent}%`;
  }

  hideScreens() {
    for (const id of ['start-screen', 'map-screen', 'pause-screen', 'settings-screen', 'help-screen', 'completion-screen']) this.elements[id].classList.add('hidden');
  }

  showStart(hasSave = false) {
    this.hideScreens();
    this.elements['loading-screen'].classList.add('hidden');
    this.elements['start-screen'].classList.remove('hidden');
    this.elements.hud.classList.add('hidden');
    this.elements['continue-btn'].classList.toggle('hidden', !hasSave);
    this.elements['mobile-controls'].classList.add('hidden');
    this.mode = 'start';
    this.player.enabled = false;
    this.photoMode = false;
    if (document.pointerLockElement) document.exitPointerLock();
  }

  beginPlay() {
    this.hideScreens();
    this.elements['loading-screen'].classList.add('hidden');
    this.elements.hud.classList.remove('hidden');
    this.elements['mobile-controls'].classList.toggle('hidden', !this.isTouch);
    this.mode = 'playing';
    this.player.enabled = true;
    this.photoMode = false;
    this.elements['photo-overlay'].classList.add('hidden');
    this.audio.ensure();
    if (!this.isTouch) this.player.requestLock();
    this.updateHUD(0, true);
  }

  openPause() {
    if (this.mode !== 'playing') return;
    this.mode = 'pause';
    this.player.enabled = false;
    this.elements['pause-screen'].classList.remove('hidden');
    if (document.pointerLockElement) document.exitPointerLock();
    document.getElementById('resume-btn').focus();
  }

  openMap() {
    if (this.mode !== 'playing') return;
    this.mode = 'map';
    this.player.enabled = false;
    this.elements['map-screen'].classList.remove('hidden');
    if (document.pointerLockElement) document.exitPointerLock();
    this.drawMap();
    this.updatePOIList();
    document.querySelector('[data-close="map"]').focus();
  }

  openSettings(origin) {
    this.settingsOrigin = origin;
    this.hideScreens();
    this.elements['settings-screen'].classList.remove('hidden');
    this.mode = 'settings';
    this.player.enabled = false;
    if (document.pointerLockElement) document.exitPointerLock();
    document.getElementById('quality-select').focus();
  }

  closeSettings() {
    if (this.settingsOrigin === 'start') this.showStart(this.actions.hasSave?.() ?? false);
    else {
      this.hideScreens();
      this.elements['pause-screen'].classList.remove('hidden');
      this.mode = 'pause';
    }
  }

  openHelp() {
    this.helpOrigin = this.mode;
    this.hideScreens();
    this.elements['help-screen'].classList.remove('hidden');
    this.mode = 'help';
    this.player.enabled = false;
    document.getElementById('help-back-btn').focus();
  }

  closeHelp() {
    this.hideScreens();
    this.elements['pause-screen'].classList.remove('hidden');
    this.mode = 'pause';
  }

  openCompletion() {
    this.mode = 'completion';
    this.player.enabled = false;
    this.elements['completion-research'].textContent = this.game.research.toLocaleString('pt-BR');
    const minutes = Math.floor(this.game.elapsed / 60).toString().padStart(2, '0');
    const seconds = Math.floor(this.game.elapsed % 60).toString().padStart(2, '0');
    this.elements['completion-time'].textContent = `${minutes}:${seconds}`;
    this.elements['completion-screen'].classList.remove('hidden');
    if (document.pointerLockElement) document.exitPointerLock();
    document.getElementById('completion-close-btn').focus();
  }

  resume() {
    if (!['playing', 'start'].includes(this.mode)) {
      this.hideScreens();
      this.beginPlay();
    }
  }

  togglePhoto() {
    this.photoMode = !this.photoMode;
    this.elements.hud.classList.toggle('hidden', this.photoMode);
    this.elements['photo-overlay'].classList.toggle('hidden', !this.photoMode);
    this.elements['photo-location'].textContent = `${getRegionName(this.player.position.x, this.player.position.z).toUpperCase()} · RESERVA AURORA`;
  }

  setInteraction(target) {
    this.interaction = target;
    const prompt = this.elements['interaction-prompt'];
    if (!target || this.photoMode) {
      prompt.classList.add('hidden');
      this.elements['target-label'].classList.add('hidden');
      return;
    }
    prompt.classList.remove('hidden');
    const labels = {
      station: ['REATIVAR ESTAÇÃO', target.name],
      landmark: ['REGISTRAR DESCOBERTA', target.name],
      animal: ['REGISTRAR FAUNA · +125', target.name],
    };
    const [title, subtitle] = labels[target.type] ?? ['INTERAGIR', target.name];
    this.elements['interaction-title'].textContent = title;
    this.elements['interaction-subtitle'].textContent = subtitle;
  }

  notify(kicker, title, description = '', duration = 4800) {
    const element = document.createElement('div');
    element.className = 'notification';
    const kickerElement = document.createElement('span');
    kickerElement.textContent = kicker;
    const titleElement = document.createElement('strong');
    titleElement.textContent = title;
    const text = document.createElement('p');
    text.textContent = description;
    element.append(kickerElement, titleElement, text);
    this.elements['notification-stack'].append(element);
    setTimeout(() => {
      element.classList.add('out');
      setTimeout(() => element.remove(), 550);
    }, duration);
  }

  updateHUD(delta, force = false) {
    this.lastUpdate += delta;
    if (!force && this.lastUpdate < 0.075) return;
    this.lastUpdate = 0;
    const count = this.game.activated.size;
    this.elements['mission-count'].textContent = `${count}/4`;
    this.elements['mission-text'].textContent = this.game.objectiveText;
    [...this.elements['station-pips'].children].forEach((pip, index) => pip.classList.toggle('active', index < count));
    this.elements['research-value'].textContent = this.game.research.toString().padStart(4, '0');
    const hours = Math.floor(this.game.dayTime).toString().padStart(2, '0');
    const minutes = Math.floor((this.game.dayTime % 1) * 60).toString().padStart(2, '0');
    this.elements['time-value'].textContent = `${hours}:${minutes}`;
    this.elements['weather-value'].textContent = this.world.weather === 'rain' ? 'CHUVA' : this.world.daylight < 0.2 ? 'NOITE' : 'CÉU ABERTO';
    this.elements['region-name'].textContent = getRegionName(this.player.position.x, this.player.position.z);
    this.elements['stamina-bar'].style.width = `${this.player.stamina}%`;
    this.elements['health-bar'].style.width = `${this.player.health}%`;
    this.elements['stamina-value'].textContent = Math.round(this.player.stamina);
    this.elements['health-value'].textContent = Math.round(this.player.health);
    this.elements['zoom-overlay'].classList.toggle('hidden', !this.player.zoomed);
    this.elements['rain-lens'].classList.toggle('active', this.world.weather === 'rain');
    this.drawCompass();
  }

  drawCompass() {
    const context = this.compassContext;
    const width = this.compass.width;
    context.clearRect(0, 0, width, this.compass.height);
    const heading = ((-this.player.yaw * 180 / Math.PI) % 360 + 360) % 360;
    const names = { 0: 'N', 45: 'NE', 90: 'L', 135: 'SE', 180: 'S', 225: 'SO', 270: 'O', 315: 'NO' };
    context.textAlign = 'center';
    for (let degree = -75; degree <= 75; degree += 15) {
      const absolute = ((Math.round(heading / 15) * 15 + degree) % 360 + 360) % 360;
      let difference = absolute - heading;
      if (difference > 180) difference -= 360;
      if (difference < -180) difference += 360;
      if (Math.abs(difference) > 68) continue;
      const x = width / 2 + difference * 3.3;
      const cardinal = names[absolute] !== undefined;
      context.strokeStyle = cardinal ? 'rgba(237,239,226,.8)' : 'rgba(237,239,226,.35)';
      context.lineWidth = 1;
      context.beginPath();
      context.moveTo(x, 15);
      context.lineTo(x, cardinal ? 26 : 22);
      context.stroke();
      if (cardinal) {
        context.fillStyle = absolute === 0 ? '#e3bd78' : '#e5e9df';
        context.font = '500 17px Manrope, sans-serif';
        context.fillText(names[absolute], x, 43);
      } else {
        context.fillStyle = 'rgba(218,226,216,.55)';
        context.font = '10px Manrope, sans-serif';
        context.fillText(absolute.toString(), x, 39);
      }
    }
    context.fillStyle = '#e3bd78';
    context.font = '600 10px Manrope, sans-serif';
    context.fillText(`${Math.round(heading).toString().padStart(3, '0')}°`, width / 2, 60);
  }

  buildMapBase() {
    const size = this.mapBase.width;
    const context = this.mapBase.getContext('2d');
    const image = context.createImageData(size, size);
    for (let py = 0; py < size; py += 1) {
      const z = (py / (size - 1) - 0.5) * WORLD_HALF * 2;
      for (let px = 0; px < size; px += 1) {
        const x = (px / (size - 1) - 0.5) * WORLD_HALF * 2;
        const height = getTerrainHeight(x, z);
        const index = (py * size + px) * 4;
        let r;
        let g;
        let b;
        if (height < WATER_LEVEL) {
          const depth = Math.min(1, (WATER_LEVEL - height) / 6);
          r = 32 - depth * 12; g = 83 - depth * 24; b = 91 - depth * 15;
        } else if (height > 62) {
          const t = Math.min(1, (height - 62) / 45);
          r = 102 + t * 30; g = 108 + t * 28; b = 96 + t * 25;
        } else {
          const t = Math.min(1, (height - WATER_LEVEL) / 57);
          r = 59 + t * 48; g = 87 + t * 39; b = 55 + t * 39;
          if (x < -170) { r *= 0.78; g *= 0.87; b *= 0.8; }
        }
        if (height > WATER_LEVEL && Math.abs((height % 8) - 4) > 3.65) { r += 9; g += 9; b += 7; }
        image.data[index] = r;
        image.data[index + 1] = g;
        image.data[index + 2] = b;
        image.data[index + 3] = 255;
      }
    }
    context.putImageData(image, 0, 0);
    const gradient = context.createRadialGradient(size / 2, size / 2, size * 0.3, size / 2, size / 2, size * 0.7);
    gradient.addColorStop(0, 'rgba(4,12,10,0)');
    gradient.addColorStop(1, 'rgba(4,12,10,.58)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, size, size);
  }

  drawMap() {
    const context = this.mapContext;
    const size = this.mapCanvas.width;
    context.clearRect(0, 0, size, size);
    context.drawImage(this.mapBase, 0, 0, size, size);
    const toMap = (x, z) => [(x / (WORLD_HALF * 2) + 0.5) * size, (z / (WORLD_HALF * 2) + 0.5) * size];
    context.strokeStyle = 'rgba(218,195,144,.42)';
    context.lineWidth = 3;
    context.setLineDash([7, 6]);
    const routes = [
      [[78, 174], [60, 55], [185, -120], [65, -365]],
      [[78, 174], [70, 250], [POIS.find((p) => p.id === 'waterfall').x, 280]],
      [[60, 55], [-60, -90], [-270, -90]],
    ];
    for (const route of routes) {
      context.beginPath();
      route.forEach(([x, z], index) => { const [mx, my] = toMap(x, z); index ? context.lineTo(mx, my) : context.moveTo(mx, my); });
      context.stroke();
    }
    context.setLineDash([]);
    context.font = '600 16px Manrope, sans-serif';
    context.textAlign = 'left';
    for (const poi of POIS) {
      const [x, y] = toMap(poi.x, poi.z);
      const active = this.game.activated.has(poi.id);
      context.beginPath();
      context.arc(x, y, poi.type === 'station' ? 8 : 7, 0, Math.PI * 2);
      context.fillStyle = active ? '#91d3a2' : poi.type === 'station' ? '#e3bd78' : '#d4ddd0';
      context.fill();
      context.strokeStyle = 'rgba(7,18,14,.85)';
      context.lineWidth = 3;
      context.stroke();
      context.fillStyle = '#f0eee3';
      context.shadowColor = 'rgba(0,0,0,.8)';
      context.shadowBlur = 5;
      context.fillText(poi.shortName.toUpperCase(), x + 14, y + 5);
      context.shadowBlur = 0;
    }
    const [baseX, baseY] = toMap(70, 160);
    context.fillStyle = '#e9e7d9';
    context.fillRect(baseX - 6, baseY - 6, 12, 12);
    context.fillStyle = '#e9e7d9';
    context.fillText('BASE DO GUARDA', baseX + 13, baseY + 5);
    const [px, py] = toMap(this.player.position.x, this.player.position.z);
    context.save();
    context.translate(px, py);
    context.rotate(-this.player.yaw);
    context.beginPath();
    context.moveTo(0, -13);
    context.lineTo(8, 9);
    context.lineTo(0, 5);
    context.lineTo(-8, 9);
    context.closePath();
    context.fillStyle = '#ffffff';
    context.shadowColor = '#ffffff';
    context.shadowBlur = 12;
    context.fill();
    context.restore();
    this.elements['map-progress'].textContent = `${this.game.activated.size} DE 4 ESTAÇÕES`;
  }

  updatePOIList() {
    this.elements['poi-list'].replaceChildren();
    for (const poi of POIS) {
      const item = document.createElement('div');
      item.className = 'poi-item';
      const icon = document.createElement('span');
      icon.className = 'poi-icon';
      icon.textContent = poi.icon;
      const content = document.createElement('div');
      const title = document.createElement('strong');
      title.textContent = poi.name;
      const description = document.createElement('p');
      description.textContent = poi.description;
      content.append(title, description);
      const status = document.createElement('span');
      const active = this.game.activated.has(poi.id);
      const discovered = this.game.discovered.has(poi.id);
      status.className = `poi-status ${active || discovered ? 'done' : ''}`;
      status.textContent = active ? 'ONLINE' : discovered ? 'DESCOBERTO' : poi.type === 'station' ? 'OFFLINE' : 'NÃO VISITADO';
      item.append(icon, content, status);
      this.elements['poi-list'].append(item);
    }
  }

  loadSettings() {
    let settings = {};
    try { settings = JSON.parse(localStorage.getItem('horizon-settings') ?? '{}'); } catch { /* armazenamento pode estar indisponível */ }
    this.elements['quality-select'].value = settings.quality ?? 'high';
    this.elements['volume-range'].value = settings.volume ?? 65;
    this.elements['sensitivity-range'].value = settings.sensitivity ?? 75;
    this.elements['ui-scale-range'].value = settings.uiScale ?? 100;
    this.elements['daycycle-toggle'].checked = settings.dayCycle ?? true;
    this.applySettings(false);
  }

  applySettings(save = true) {
    const quality = this.elements['quality-select'].value;
    const volume = Number(this.elements['volume-range'].value);
    const sensitivity = Number(this.elements['sensitivity-range'].value);
    const uiScale = Number(this.elements['ui-scale-range'].value);
    const dayCycle = this.elements['daycycle-toggle'].checked;
    document.documentElement.style.setProperty('--ui-scale', uiScale / 100);
    this.player.setSensitivity(sensitivity);
    this.audio.setVolume(volume / 100);
    this.world.setQuality(quality);
    this.actions.qualityChanged?.(quality);
    this.dayCycle = dayCycle;
    if (save) {
      try { localStorage.setItem('horizon-settings', JSON.stringify({ quality, volume, sensitivity, uiScale, dayCycle })); } catch { /* modo privado */ }
    }
  }
}
