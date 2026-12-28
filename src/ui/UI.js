import { POIS, WORLD_HALF, WATER_LEVEL, getRegionName, getTerrainHeight } from '../core/terrain.js';
import { RECIPES, RESOURCE_LABELS, ARTIFACT_TOTAL } from '../core/GameState.js';

export class UI {
  constructor(game, player, world, audio) {
    this.game = game;
    this.player = player;
    this.world = world;
    this.audio = audio;
    this.mode = 'loading';
    this.settingsOrigin = 'start';
    this.helpOrigin = 'pause';
    this.backpackOrigin = 'playing';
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
      'level-value', 'xp-bar', 'hunger-bar', 'hunger-value', 'thirst-bar', 'thirst-value', 'inventory-summary',
      'vehicle-panel', 'vehicle-speed-value', 'vehicle-fuel-bar', 'vehicle-fuel-value', 'vehicle-health-bar', 'vehicle-damage-value',
      'vehicle-nitro-bar', 'vehicle-nitro-value', 'jeep-nitro-pct', 'jeep-nitro', 'touch-jeep',
      'mobile-foot-controls', 'mobile-jeep-controls',
      'gfx-gtao', 'gfx-sss', 'gfx-caustics', 'gfx-rim', 'gfx-volfog', 'gfx-bloom',
      'backpack-screen', 'profile-summary', 'inventory-list', 'recipe-list', 'completion-level', 'completion-photos', 'camera-mode-value',
    ];
    ids.forEach((id) => { this.elements[id] = document.getElementById(id); });
    this.compass = document.getElementById('compass-canvas');
    this.compassContext = this.compass.getContext('2d');
    this.mapCanvas = document.getElementById('map-canvas');
    this.mapContext = this.mapCanvas.getContext('2d');
    this.mapBase = document.createElement('canvas');
    this.mapBase.width = this.mapBase.height = 360;
    this.updateTouchMode();
    window.addEventListener('resize', () => this.updateTouchMode());
    this.bindEvents();
    this.buildMapBase();
    this.loadSettings();
  }

  updateTouchMode() {
    this.isTouch = matchMedia('(pointer: coarse)').matches || (navigator.maxTouchPoints ?? 0) > 0 || window.innerWidth <= 900;
    if (this.mode === 'playing' && this.elements['mobile-controls']) {
      this.elements['mobile-controls'].classList.toggle('hidden', !this.isTouch);
    }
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
    on('backpack-btn', 'click', () => this.openBackpack('pause'));
    on('backpack-close-btn', 'click', () => this.closeBackpack());
    document.querySelector('[data-close="map"]')?.addEventListener('click', () => this.resume());
    for (const id of [
      'quality-select', 'volume-range', 'sensitivity-range', 'ui-scale-range', 'daycycle-toggle',
      'gfx-gtao', 'gfx-sss', 'gfx-caustics', 'gfx-rim', 'gfx-volfog', 'gfx-bloom',
    ]) {
      on(id, 'input', () => this.applySettings());
      on(id, 'change', () => this.applySettings());
    }
    window.addEventListener('keydown', (event) => {
      if (event.repeat) return;
      if (event.code === 'KeyI' && ['playing', 'backpack'].includes(this.mode)) {
        event.preventDefault();
        this.mode === 'backpack' ? this.closeBackpack() : this.openBackpack('playing');
      } else if (event.code === 'KeyM' && ['playing', 'map'].includes(this.mode)) {
        event.preventDefault();
        this.mode === 'map' ? this.resume() : this.openMap();
      } else if (event.code === 'KeyP' && this.mode === 'playing') {
        event.preventDefault();
        this.togglePhoto();
      } else if (this.mode === 'playing') {
        if (event.code === 'KeyE') {
          event.preventDefault();
          this.photoMode ? this.actions.capturePhoto?.() : this.actions.interact?.();
        } else if (event.code === 'KeyT') this.actions.toggleVehicle?.();
        else if (event.code === 'KeyQ') this.actions.eat?.();
        else if (event.code === 'KeyZ') this.actions.useMedkit?.();
        else if (event.code === 'KeyR') this.actions.useRepairKit?.();
        else if (event.code === 'KeyV') this.actions.useFuelCan?.();
        else if (event.code === 'KeyH') this.actions.horn?.();
      } else if (event.code === 'Escape') {
        if (['map', 'settings', 'help', 'completion', 'backpack'].includes(this.mode)) {
          this.mode === 'backpack' ? this.closeBackpack() : this.resume();
        } else if (this.mode === 'pause') this.resume();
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

  bindHoldButton(elementId, keyCodes) {
    const el = document.getElementById(elementId);
    if (!el) return;
    const codes = Array.isArray(keyCodes) ? keyCodes : [keyCodes];
    let activePointer = null;
    const press = (event) => {
      event.preventDefault();
      activePointer = event.pointerId;
      try { el.setPointerCapture(event.pointerId); } catch { /* ignore */ }
      for (const code of codes) this.player.keys.add(code);
      el.classList.add('pressed');
    };
    const release = (event) => {
      if (activePointer !== null && event.pointerId !== undefined && event.pointerId !== activePointer) return;
      activePointer = null;
      for (const code of codes) this.player.keys.delete(code);
      el.classList.remove('pressed');
    };
    el.addEventListener('pointerdown', press);
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
    el.addEventListener('lostpointercapture', release);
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
    const endLook = () => { lookPointer = null; };
    lookPad.addEventListener('pointerup', endLook);
    lookPad.addEventListener('pointercancel', endLook);

    // Top-bar utility controls
    document.getElementById('touch-pause')?.addEventListener('click', () => this.openPause());
    document.getElementById('touch-map')?.addEventListener('click', () => this.openMap());
    document.getElementById('touch-backpack')?.addEventListener('click', () => this.openBackpack('playing'));
    document.getElementById('touch-camera')?.addEventListener('click', () => this.player.toggleCameraMode());

    // On-foot action controls
    document.getElementById('touch-interact')?.addEventListener('click', () => {
      this.photoMode ? this.actions.capturePhoto?.() : this.actions.interact?.();
    });
    document.getElementById('touch-jeep')?.addEventListener('click', () => this.actions.toggleVehicle?.());
    this.bindHoldButton('touch-jump', 'Space');
    this.bindHoldButton('touch-sprint', 'ShiftLeft');

    // Dedicated Jeep ("Jope") driving touch controls (multi-touch ready)
    this.bindHoldButton('jeep-left', 'KeyA');
    this.bindHoldButton('jeep-right', 'KeyD');
    this.bindHoldButton('jeep-gas', 'KeyW');
    this.bindHoldButton('jeep-brake', 'KeyS');
    this.bindHoldButton('jeep-nitro', ['KeyW', 'ShiftLeft']);
    document.getElementById('jeep-exit')?.addEventListener('click', () => {
      this.player.keys.clear();
      this.actions.toggleVehicle?.();
    });
    document.getElementById('jeep-horn')?.addEventListener('click', () => this.actions.horn?.());
  }

  setLoading(progress, label) {
    const percent = Math.round(progress * 100);
    this.elements['loading-progress'].style.width = `${percent}%`;
    this.elements['loading-label'].textContent = `${label} · ${percent}%`;
  }

  hideScreens() {
    for (const id of ['start-screen', 'map-screen', 'pause-screen', 'settings-screen', 'help-screen', 'completion-screen', 'backpack-screen']) this.elements[id].classList.add('hidden');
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

  openBackpack(origin = 'playing') {
    if (!['playing', 'pause'].includes(this.mode) && this.mode !== 'backpack') return;
    this.backpackOrigin = origin;
    this.mode = 'backpack';
    this.player.enabled = false;
    this.hideScreens();
    this.elements['backpack-screen'].classList.remove('hidden');
    if (document.pointerLockElement) document.exitPointerLock();
    this.renderBackpack();
    document.getElementById('backpack-close-btn')?.focus();
  }

  closeBackpack() {
    if (this.mode !== 'backpack') return;
    this.hideScreens();
    if (this.backpackOrigin === 'pause') {
      this.mode = 'pause';
      this.elements['pause-screen'].classList.remove('hidden');
      document.getElementById('resume-btn')?.focus();
      return;
    }
    this.beginPlay();
  }

  renderBackpack() {
    const profile = this.elements['profile-summary'];
    const inventoryList = this.elements['inventory-list'];
    const recipeList = this.elements['recipe-list'];
    if (!profile || !inventoryList || !recipeList) return;
    profile.replaceChildren();
    const profileItems = [
      ['Nível', `${this.game.level}`],
      ['Experiência', `${Math.round(this.game.xpProgress * 100)}% para o próximo`],
      ['Pesquisa', `${this.game.research}`],
      ['Fragmentos', `${this.game.artifacts.size}/${ARTIFACT_TOTAL}`],
      ['Fotos', `${this.game.photoCount}`],
      ['Caches', `${this.game.cacheCompleted}`],
    ];
    for (const [label, value] of profileItems) {
      const chip = document.createElement('span');
      chip.textContent = `${label} `;
      const bold = document.createElement('b');
      bold.textContent = value;
      chip.append(bold);
      profile.append(chip);
    }

    inventoryList.replaceChildren();
    const inventoryRows = [
      ['Bagas', this.game.inventory.berries],
      ['Madeira', this.game.inventory.wood],
      ['Sucata', this.game.inventory.scrap],
      ['Rações cozidas', this.game.inventory.ration],
      ['Kits médicos', this.game.inventory.medkit],
      ['Kits de reparo', this.game.inventory.repairKit],
      ['Galões de campo', this.game.inventory.fuelCan],
      ['Fome / Sede', `${Math.round(this.game.hunger)} / ${Math.round(this.game.thirst)}`],
    ];
    for (const [label, value] of inventoryRows) {
      const row = document.createElement('div');
      row.className = 'inventory-row';
      const name = document.createElement('span');
      name.textContent = label;
      const amount = document.createElement('b');
      amount.textContent = value;
      row.append(name, amount);
      inventoryList.append(row);
    }

    recipeList.replaceChildren();
    for (const recipe of Object.values(RECIPES)) {
      const button = document.createElement('button');
      button.className = 'recipe-btn';
      button.disabled = !this.game.canAffordRecipe(recipe.id);
      const title = document.createElement('strong');
      title.textContent = recipe.name;
      const cost = document.createElement('span');
      cost.textContent = `${this.game.recipeCostText(recipe.id)} — ${recipe.description}`;
      button.append(title, cost);
      button.addEventListener('click', () => {
        this.actions.craft?.(recipe.id);
        this.renderBackpack();
      });
      recipeList.append(button);
    }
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
    if (this.elements['completion-level']) this.elements['completion-level'].textContent = `NV ${this.game.level}`;
    if (this.elements['completion-photos']) this.elements['completion-photos'].textContent = `${this.game.photoCount}`;
    const minutes = Math.floor(this.game.elapsed / 60).toString().padStart(2, '0');
    const seconds = Math.floor(this.game.elapsed % 60).toString().padStart(2, '0');
    this.elements['completion-time'].textContent = `${minutes}:${seconds}`;
    this.elements['completion-screen'].classList.remove('hidden');
    if (document.pointerLockElement) document.exitPointerLock();
    document.getElementById('completion-close-btn').focus();
  }

  resume() {
    if (this.mode === 'backpack') {
      this.closeBackpack();
      return;
    }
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
      npc: ['CONVERSAR', `${target.name} · ${target.role ?? 'NPC'}`],
      resource: ['COLETAR RECURSO', `${target.name} · +${target.amount}`],
      artifact: ['COLETAR FRAGMENTO AURORA', target.name],
      cache: ['ABRIR CACHE DE SUPRIMENTOS', target.name],
      vehicle: [this.world.vehicle?.occupied ? 'SAIR DO VEÍCULO' : 'DIRIGIR BUGGY', target.name],
    };
    const [title, subtitle] = labels[target.type] ?? ['INTERAGIR', target.name];
    this.elements['interaction-title'].textContent = title;
    this.elements['interaction-subtitle'].textContent = subtitle;
  }

  setPhotoResult(score, subjectName) {
    this.elements['photo-location'].textContent = `FOTO +${score} · ${String(subjectName).toUpperCase()}`;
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
    if (this.elements['hunger-bar']) {
      this.elements['hunger-bar'].style.width = `${this.game.hunger}%`;
      this.elements['hunger-value'].textContent = Math.round(this.game.hunger);
      this.elements['thirst-bar'].style.width = `${this.game.thirst}%`;
      this.elements['thirst-value'].textContent = Math.round(this.game.thirst);
      this.elements['level-value'].textContent = `NV ${this.game.level}`;
      this.elements['xp-bar'].style.width = `${Math.round(this.game.xpProgress * 100)}%`;
      this.elements['inventory-summary'].textContent = `Bagas ${this.game.inventory.berries} · Madeira ${this.game.inventory.wood} · Sucata ${this.game.inventory.scrap} · Ração ${this.game.inventory.ration} · Kit ${this.game.inventory.medkit}`;
    }
    const vehicle = this.world.vehicle;
    if (vehicle && this.elements['vehicle-panel']) {
      const distanceToVehicle = Math.hypot(this.player.position.x - vehicle.position.x, this.player.position.z - vehicle.position.z);
      const showVehicle = vehicle.occupied || distanceToVehicle < 16;
      this.elements['vehicle-panel'].classList.toggle('hidden', !showVehicle);
      if (showVehicle) {
        this.elements['vehicle-speed-value'].textContent = `${Math.round(vehicle.speedKmh)}`;
        this.elements['vehicle-fuel-bar'].style.width = `${vehicle.fuel}%`;
        this.elements['vehicle-fuel-value'].textContent = `${Math.round(vehicle.fuel)}`;
        this.elements['vehicle-health-bar'].style.width = `${100 - vehicle.damage}%`;
        this.elements['vehicle-damage-value'].textContent = `${Math.round(100 - vehicle.damage)}`;
        const nitroPct = Math.round(vehicle.nitro ?? 100);
        if (this.elements['vehicle-nitro-bar']) this.elements['vehicle-nitro-bar'].style.width = `${nitroPct}%`;
        if (this.elements['vehicle-nitro-value']) this.elements['vehicle-nitro-value'].textContent = `${nitroPct}`;
        if (this.elements['jeep-nitro-pct']) this.elements['jeep-nitro-pct'].textContent = `${nitroPct}%`;
        this.elements['jeep-nitro']?.classList.toggle('active', !!vehicle.nitroActive);
      }
    }
    const driving = !!vehicle?.occupied;
    this.elements['mobile-foot-controls']?.classList.toggle('hidden', driving);
    this.elements['mobile-jeep-controls']?.classList.toggle('hidden', !driving);
    if (this.elements['touch-jeep'] && vehicle && !driving) {
      const dist = Math.hypot(this.player.position.x - vehicle.position.x, this.player.position.z - vehicle.position.z);
      this.elements['touch-jeep'].classList.toggle('nearby', dist <= 8.5);
    }
    if (this.elements['camera-mode-value']) this.elements['camera-mode-value'].textContent = this.player.cameraMode === 'third' ? '3ª' : '1ª';
    this.elements['zoom-overlay'].classList.toggle('hidden', !this.player.zoomed);
    this.elements['rain-lens'].classList.toggle('active', this.world.weather === 'rain');
    this.drawCompass();
  }

  drawCompass() {
    const context = this.compassContext;
    const width = this.compass.width;
    context.clearRect(0, 0, width, this.compass.height);
    const headingYaw = this.world.vehicle?.occupied ? this.world.vehicle.yaw : this.player.yaw;
    const heading = ((-headingYaw * 180 / Math.PI) % 360 + 360) % 360;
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
    for (const artifact of this.world.expeditionProps?.artifacts ?? []) {
      if (this.game.artifacts.has(artifact.id)) continue;
      const [ax, ay] = toMap(artifact.position.x, artifact.position.z);
      context.beginPath();
      context.moveTo(ax, ay - 6);
      context.lineTo(ax + 5, ay);
      context.lineTo(ax, ay + 6);
      context.lineTo(ax - 5, ay);
      context.closePath();
      context.fillStyle = '#7de8d2';
      context.fill();
    }
    if (this.game.activeCache) {
      const [cx, cy] = toMap(this.game.activeCache.x, this.game.activeCache.z);
      context.save();
      context.translate(cx, cy);
      context.rotate(Math.PI / 4);
      context.fillStyle = '#e3bd78';
      context.fillRect(-8, -8, 16, 16);
      context.strokeStyle = 'rgba(7,18,14,.9)';
      context.lineWidth = 3;
      context.strokeRect(-8, -8, 16, 16);
      context.restore();
      context.fillStyle = '#f0eee3';
      context.fillText('CACHE', cx + 14, cy + 5);
    }
    if (this.world.vehicle) {
      const [vx, vy] = toMap(this.world.vehicle.position.x, this.world.vehicle.position.z);
      context.save();
      context.translate(vx, vy);
      context.rotate(-this.world.vehicle.yaw);
      context.fillStyle = '#e07a3f';
      context.fillRect(-7, -4, 14, 8);
      context.beginPath();
      context.moveTo(0, -11);
      context.lineTo(6, -3);
      context.lineTo(-6, -3);
      context.closePath();
      context.fill();
      context.restore();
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
    this.elements['map-progress'].textContent = `${this.game.activated.size} DE 4 ESTAÇÕES · FRAGMENTOS ${this.game.artifacts.size}/${ARTIFACT_TOTAL}`;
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
    const gfx = settings.graphics ?? {};
    if (this.elements['gfx-gtao']) this.elements['gfx-gtao'].checked = gfx.gtao ?? true;
    if (this.elements['gfx-sss']) this.elements['gfx-sss'].checked = gfx.sss ?? true;
    if (this.elements['gfx-caustics']) this.elements['gfx-caustics'].checked = gfx.caustics ?? true;
    if (this.elements['gfx-rim']) this.elements['gfx-rim'].checked = gfx.rim ?? true;
    if (this.elements['gfx-volfog']) this.elements['gfx-volfog'].checked = gfx.volfog ?? true;
    if (this.elements['gfx-bloom']) this.elements['gfx-bloom'].checked = gfx.bloom ?? true;
    this.applySettings(false);
  }

  applySettings(save = true) {
    const quality = this.elements['quality-select'].value;
    const volume = Number(this.elements['volume-range'].value);
    const sensitivity = Number(this.elements['sensitivity-range'].value);
    const uiScale = Number(this.elements['ui-scale-range'].value);
    const dayCycle = this.elements['daycycle-toggle'].checked;
    this.graphics = {
      gtao: this.elements['gfx-gtao']?.checked ?? true,
      sss: this.elements['gfx-sss']?.checked ?? true,
      caustics: this.elements['gfx-caustics']?.checked ?? true,
      rim: this.elements['gfx-rim']?.checked ?? true,
      volfog: this.elements['gfx-volfog']?.checked ?? true,
      bloom: this.elements['gfx-bloom']?.checked ?? true,
    };
    document.documentElement.style.setProperty('--ui-scale', uiScale / 100);
    this.player.setSensitivity(sensitivity);
    this.audio.setVolume(volume / 100);
    this.world.setQuality(quality);
    this.actions.qualityChanged?.(quality);
    this.actions.graphicsChanged?.(this.graphics);
    this.dayCycle = dayCycle;
    if (save) {
      try { localStorage.setItem('horizon-settings', JSON.stringify({ quality, volume, sensitivity, uiScale, dayCycle, graphics: this.graphics })); } catch { /* modo privado */ }
    }
  }
}
