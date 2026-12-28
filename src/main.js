import './style.css';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { GameState } from './core/GameState.js';
import { POIS, getTerrainHeight } from './core/terrain.js';
import { isWasmReady } from './core/wasmEngine.js';
import { World } from './world/World.js';
import { PlayerController } from './player/PlayerController.js';
import { CharacterModel } from './player/CharacterModel.js';
import { AudioSystem } from './audio/AudioSystem.js';
import { UI } from './ui/UI.js';

const SAVE_KEY = 'horizon-save-v1';
const canvas = document.getElementById('game-canvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', alpha: false });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.96;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.info.autoReset = false;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(67, window.innerWidth / window.innerHeight, 0.08, 5000);
scene.add(camera);
const loadingManager = new THREE.LoadingManager();
const world = new World(scene, renderer, loadingManager);
const game = new GameState();
const player = new PlayerController(camera, canvas);
player.groundProvider = (x, z) => world.structures?.getGroundHeight(x, z, getTerrainHeight(x, z)) ?? getTerrainHeight(x, z);
const character = new CharacterModel(scene, loadingManager);

const audio = new AudioSystem();
const ui = new UI(game, player, world, audio);
loadingManager.onProgress = (_url, loaded, total) => ui.setLoading(Math.min(0.92, (loaded / Math.max(total, 1)) * 0.92), 'CARREGANDO ECOSSISTEMA PBR');

const pmrem = new THREE.PMREMGenerator(renderer);
const room = new RoomEnvironment();
scene.environment = pmrem.fromScene(room, 0.04).texture;
scene.environmentIntensity = 0.62;
room.dispose();
pmrem.dispose();

const renderTarget = new THREE.WebGLRenderTarget(window.innerWidth, window.innerHeight, { type: THREE.HalfFloatType, samples: 4 });
const composer = new EffectComposer(renderer, renderTarget);
composer.addPass(new RenderPass(scene, camera));
const gtaoPass = new GTAOPass(scene, camera, window.innerWidth, window.innerHeight);
gtaoPass.output = GTAOPass.OUTPUT.Default;
gtaoPass.updateGtaoMaterial({ radius: 0.45, distanceExponent: 1.6, thickness: 1.1, samples: 8 });
gtaoPass.blendIntensity = 0.65;
const origGtaoRender = gtaoPass.render.bind(gtaoPass);
gtaoPass.render = (r, writeBuffer, readBuffer, deltaTime, maskActive) => {
  const hidden = [];
  scene.traverse((obj) => {
    if (obj.visible && (obj.isSprite || obj.isPoints)) {
      obj.visible = false;
      hidden.push(obj);
    }
  });
  try {
    origGtaoRender(r, writeBuffer, readBuffer, deltaTime, maskActive);
  } finally {
    for (let i = 0; i < hidden.length; i += 1) hidden[i].visible = true;
  }
};
composer.addPass(gtaoPass);
const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.28, 0.45, 0.84);
composer.addPass(bloom);
composer.addPass(new SMAAPass());
composer.addPass(new OutputPass());

let currentInteraction = null;
let interactionTimer = 0;
let discoveryTimer = 0;
let saveTimer = 0;
let cinematicTime = 0;
let fps = 60;
let lastBoundaryNotice = -20;
let nextCacheAt = 55;

function hasSave() {
  try { return !!localStorage.getItem(SAVE_KEY); } catch { return false; }
}

function readSave() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

function saveGame() {
  if (ui.mode === 'start' || ui.mode === 'loading') return false;
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(game.serialize(player, { vehicle: world.vehicle?.serialize() ?? null, cameraMode: player.cameraMode })));
    return true;
  } catch { return false; }
}

function transition(action) {
  ui.elements.fade.classList.add('active');
  setTimeout(() => {
    action();
    requestAnimationFrame(() => ui.elements.fade.classList.remove('active'));
  }, 380);
}

function startNew() {
  transition(() => {
    game.reset();
    player.reset();
    world.vehicle?.reset();
    nextCacheAt = 55;
    currentInteraction = null;
    ui.beginPlay();
    saveGame();
    ui.notify('EXPEDIÇÃO INICIADA', 'Bem-vindo à Reserva Aurora', 'Siga a trilha até o lago ou abra o mapa com M. As quatro estações podem ser reativadas em qualquer ordem.', 7000);
  });
}

function continueGame() {
  const data = readSave();
  if (!data) return startNew();
  transition(() => {
    try {
      const playerData = game.restore(data);
      player.restore(playerData);
      world.vehicle?.restore(data.vehicle);
      player.setCameraMode(data.cameraMode === 'third' ? 'third' : 'first', false);
      nextCacheAt = game.activeCache ? game.elapsed + 300 : game.elapsed + 75;
      currentInteraction = null;
      ui.beginPlay();
      ui.notify('EXPEDIÇÃO RESTAURADA', 'De volta à Reserva Aurora', `${game.activated.size} de 4 estações online · ${game.research} pontos de pesquisa.`, 5000);
    } catch {
      localStorage.removeItem(SAVE_KEY);
      startNew();
    }
  });
}

function applyProgression() {
  player.staminaRegenMultiplier = game.staminaRegenMultiplier;
  player.exhausted = game.hunger < 15 || game.thirst < 15;
}

function enterVehicle() {
  const vehicle = world.vehicle;
  if (!vehicle || vehicle.occupied || ui.mode !== 'playing') return false;
  vehicle.enter(player);
  currentInteraction = null;
  ui.setInteraction(null);
  ui.notify('BUGGY DE EXPEDIÇÃO', 'Motor ligado · Rust/WASM + Nitro', 'W acelera · Shift ativa NITRO · S ré · A/D direção · Espaço freia · T sair.');
  audio.playHorn();
  saveGame();
  return true;
}

function exitVehicle() {
  const vehicle = world.vehicle;
  if (!vehicle?.occupied) return false;
  vehicle.exit(player);
  currentInteraction = null;
  ui.setInteraction(null);
  ui.notify('BUGGY ESTACIONADO', 'A pé novamente', 'Use T perto do buggy para dirigir de novo.');
  saveGame();
  return true;
}

function toggleVehicle() {
  if (ui.mode !== 'playing') return false;
  const vehicle = world.vehicle;
  if (!vehicle) return false;
  if (vehicle.occupied) return exitVehicle();
  const distance = Math.hypot(player.position.x - vehicle.position.x, player.position.z - vehicle.position.z);
  if (distance > 8) {
    ui.notify('BUGGY LONGE DEMAIS', 'Aproxime-se do veículo', 'O buggy está estacionado perto da Base do Guarda ou onde você o deixou.');
    return false;
  }
  return enterVehicle();
}

function findInteraction() {
  const vehicle = world.vehicle;
  if (vehicle?.occupied) {
    currentInteraction = { type: 'vehicle', id: 'buggy', name: 'Sair do buggy', distance: 0 };
    ui.setInteraction(currentInteraction);
    return;
  }

  let nearest = null;
  let bestDistance = 7 + game.interactionRadiusBonus;
  const consider = (candidate) => {
    if (!candidate) return;
    const position = candidate.position ?? { x: candidate.x, z: candidate.z };
    if (!position || !Number.isFinite(position.x) || !Number.isFinite(position.z)) return;
    const distance = Math.hypot(player.position.x - position.x, player.position.z - position.z);
    if (distance < bestDistance) {
      bestDistance = distance;
      nearest = { ...candidate, distance };
    }
  };

  for (const poi of POIS) {
    if (poi.type === 'station' && game.activated.has(poi.id)) continue;
    if (poi.type === 'landmark' && game.scanned.has(`landmark-${poi.id}`)) continue;
    consider({ type: poi.type, id: poi.id, name: poi.name, x: poi.x, z: poi.z });
  }

  const animal = world.wildlife?.getNearestAnimal(player.position, bestDistance);
  if (animal && !game.scanned.has(animal.id)) consider({ ...animal, position: animal.object.position });
  const npc = world.npcs?.getNearest(player.position, bestDistance);
  if (npc) consider(npc);

  if (vehicle) consider({ type: 'vehicle', id: 'buggy', name: 'Buggy de expedição', position: vehicle.position });

  const prop = world.expeditionProps?.getInteraction(player.position, game, bestDistance);
  if (prop) nearest = prop;

  currentInteraction = nearest;
  ui.setInteraction(nearest);
}

function interact() {
  if (ui.mode !== 'playing') return;
  if (world.vehicle?.occupied) {
    exitVehicle();
    return;
  }
  if (!currentInteraction) return;
  const target = currentInteraction;
  if (target.type === 'vehicle') {
    enterVehicle();
    return;
  }
  if (['resource', 'artifact', 'cache'].includes(target.type)) {
    const result = world.expeditionProps?.collect(target, game);
    if (result) {
      ui.notify(target.type === 'artifact' ? 'FRAGMENTO AURORA · +175' : target.type === 'cache' ? 'CACHE RECUPERADO · +175' : 'RECURSO COLETADO', result.title, result.text);
      audio.playCraft();
    }
  } else if (target.type === 'station') {
    if (game.activateStation(target.id)) audio.playStation();
  } else if (target.type === 'landmark') {
    if (game.scan(`landmark-${target.id}`, 150)) {
      audio.playDiscovery();
      ui.notify('REGISTRO DE CAMPO · +150', target.name, 'Uma nova entrada foi adicionada ao diário da expedição.');
    }
  } else if (target.type === 'animal') {
    if (game.scan(target.id, 125)) {
      audio.playScan();
      ui.notify('FAUNA CATALOGADA · +125', target.name, 'Registro comportamental salvo no banco de dados da reserva.');
    }
  } else if (target.type === 'npc') {
    const conversation = world.npcs?.talk(target.id);
    if (conversation) {
      const firstTalk = game.scan(`npc-${target.id}`, 25);
      audio.playScan();
      ui.notify(firstTalk ? 'NOVO CONTATO · +25' : target.role.toUpperCase(), `${conversation.npc.name}`, conversation.line);
    }
  }
  saveGame();
  findInteraction();
}

function findPhotoSubject() {
  const forward = new THREE.Vector3();
  camera.getWorldDirection(forward);
  const candidates = [];
  const addCandidate = (id, name, position, baseScore) => {
    const to = position.clone().sub(camera.position);
    const distance = to.length();
    if (!Number.isFinite(distance) || distance < 1 || distance > 320) return;
    const angle = forward.angleTo(to.normalize());
    candidates.push({ id, name, position, distance, angle, baseScore });
  };

  for (const poi of POIS) {
    addCandidate(
      `poi-${poi.id}`,
      poi.name,
      new THREE.Vector3(poi.x, getTerrainHeight(poi.x, poi.z) + 3, poi.z),
      poi.type === 'station' ? 180 : 170,
    );
  }

  for (const animal of world.wildlife?.getScanTargets?.() ?? world.wildlife?.deer ?? []) {
    addCandidate(
      `animal-${animal.id}`,
      animal.name,
      animal.group.position.clone().add(new THREE.Vector3(0, animal.kind === 'fox' ? 0.8 : 1.3, 0)),
      animal.kind === 'fox' ? 215 : 235,
    );
  }

  for (const artifact of world.expeditionProps?.artifacts ?? []) {
    if (game.artifacts.has(artifact.id)) continue;
    addCandidate(`artifact-${artifact.id}`, artifact.name, artifact.position.clone().add(new THREE.Vector3(0, 1.2, 0)), 260);
  }

  for (const npc of world.npcs?.npcs ?? []) {
    addCandidate(`npc-${npc.id}`, npc.name, npc.group.position.clone().add(new THREE.Vector3(0, 1.4, 0)), 165);
  }
  if (world.vehicle) addCandidate('vehicle-buggy', 'Buggy de expedição', world.vehicle.position.clone().add(new THREE.Vector3(0, 1.1, 0)), 130);
  if (game.activeCache) {
    addCandidate(
      `cache-${game.activeCache.id}`,
      'Cache de suprimentos',
      new THREE.Vector3(game.activeCache.x, getTerrainHeight(game.activeCache.x, game.activeCache.z) + 1.5, game.activeCache.z),
      205,
    );
  }

  return candidates
    .filter((candidate) => candidate.angle < 0.48)
    .sort((a, b) => (b.baseScore * (1 - b.angle / 0.6)) - (a.baseScore * (1 - a.angle / 0.6)))[0] ?? null;
}

function capturePhoto() {
  if (!ui.photoMode || ui.mode !== 'playing') return null;
  const subject = findPhotoSubject();
  if (!subject) {
    ui.setPhotoResult(0, 'Sem sujeito no enquadramento');
    audio.playScan();
    return null;
  }
  const result = game.capturePhoto(subject.id, {
    baseScore: subject.baseScore,
    distance: subject.distance,
    night: world.daylight < 0.25,
    rain: world.weather === 'rain',
  });
  audio.playCapture();
  ui.setPhotoResult(result.score, subject.name);
  saveGame();
  return { ...subject, ...result };
}

function eat() {
  if (ui.mode !== 'playing') return false;
  const result = game.eat();
  if (!result.ok) {
    ui.notify('SEM ALIMENTO', 'Sua mochila está vazia', 'Colete bagas nos arbustos vermelhos e fabrique uma ração cozida com I.');
    return false;
  }
  player.heal(result.healthDelta);
  ui.notify('SUPRIMENTO CONSUMIDO', result.label, `Fome +${result.hungerDelta} · Sede ${result.thirstDelta >= 0 ? '+' : ''}${result.thirstDelta} · Saúde +${result.healthDelta}`);
  audio.playCraft();
  saveGame();
  return true;
}

function useMedkit() {
  if (ui.mode !== 'playing') return false;
  const result = game.useMedkit();
  if (!result.ok) {
    ui.notify('SEM KIT MÉDICO', 'Fabrique um kit na mochila', 'Receita: 2 bagas + 1 sucata. Abra a mochila com I.');
    return false;
  }
  player.heal(result.healthDelta);
  ui.notify('PRIMEIROS SOCORROS', 'Saúde restaurada', `+${result.healthDelta} de saúde.`);
  audio.playCraft();
  saveGame();
  return true;
}

function nearestVehicleDistance() {
  const vehicle = world.vehicle;
  if (!vehicle) return Infinity;
  return Math.hypot(player.position.x - vehicle.position.x, player.position.z - vehicle.position.z);
}

function useRepairKit() {
  if (ui.mode !== 'playing') return false;
  if (!world.vehicle?.occupied && nearestVehicleDistance() > 8) {
    ui.notify('BUGGY LONGE DEMAIS', 'Aproxime-se do veículo', 'O kit de reparo só pode ser usado perto do buggy ou com você dirigindo.');
    return false;
  }
  const result = game.useRepairKit();
  if (!result.ok) {
    ui.notify('SEM KIT DE REPARO', 'Fabrique um kit na mochila', 'Receita: 2 sucata + 1 madeira. Abra a mochila com I.');
    return false;
  }
  const repaired = world.vehicle.repair(result.repairAmount);
  ui.notify('REPARO CONCLUÍDO', 'Buggy restaurado', `${Math.round(repaired)}% de dano reparado.`);
  audio.playCraft();
  saveGame();
  return true;
}

function useFuelCan() {
  if (ui.mode !== 'playing') return false;
  if (!world.vehicle?.occupied && nearestVehicleDistance() > 8) {
    ui.notify('BUGGY LONGE DEMAIS', 'Aproxime-se do veículo', 'O galão só pode ser usado perto do buggy ou com você dirigindo.');
    return false;
  }
  const result = game.useFuelCan();
  if (!result.ok) {
    ui.notify('SEM GALÃO DE CAMPO', 'Fabrique um galão na mochila', 'Receita: 1 sucata + 1 madeira. Abra a mochila com I.');
    return false;
  }
  const added = world.vehicle.refuel(result.fuelAmount);
  ui.notify('ABASTECIMENTO', 'Galão utilizado', `+${Math.round(added)} de combustível.`);
  audio.playCraft();
  saveGame();
  return true;
}

function craft(recipeId) {
  const recipe = game.craft(recipeId);
  if (!recipe) {
    ui.notify('RECURSOS INSUFICIENTES', 'Fabricação cancelada', 'Colete bagas, madeira e sucata pela reserva.');
    if (ui.mode === 'backpack') ui.renderBackpack();
    return false;
  }
  ui.notify('FABRICAÇÃO CONCLUÍDA', recipe.name, `${game.recipeCostText(recipe.id)} consumidos.`);
  audio.playCraft();
  saveGame();
  if (ui.mode === 'backpack') ui.renderBackpack();
  return true;
}

function playHorn() {
  if (world.vehicle?.occupied) audio.playHorn();
}

function checkDiscoveries() {
  for (const poi of POIS) {
    if (Math.hypot(player.position.x - poi.x, player.position.z - poi.z) < 34) game.discover(poi.id);
  }
}

game.addEventListener('station', (event) => {
  const { poi, count } = event.detail;
  ui.notify(`ESTAÇÃO REATIVADA · ${count}/4`, poi.name, count < 4 ? 'Sinal restabelecido. Outras estações aguardam conexão.' : 'A rede de pesquisa está totalmente online.');
});
game.addEventListener('discovery', (event) => {
  audio.playDiscovery();
  ui.notify('NOVA REGIÃO DESCOBERTA · +50', event.detail.poi?.name ?? 'Reserva Aurora', 'O mapa de campo foi atualizado.');
});
game.addEventListener('complete', () => {
  saveGame();
  setTimeout(() => ui.openCompletion(), 1700);
});
game.addEventListener('levelup', (event) => {
  const { level, perk } = event.detail;
  audio.playDiscovery();
  ui.notify(`EXPERIÊNCIA · NÍVEL ${level}`, perk ? perk.name : 'Explorador veterano', perk ? perk.description : 'Sua experiência na reserva continua crescendo.');
});
game.addEventListener('cache', (event) => {
  ui.notify('CACHE DE SUPRIMENTOS ATIVO', 'Um sinal de suprimentos surgiu na reserva', 'Abra o mapa com M e recupere o cache antes que o sinal expire.');
  audio.playDiscovery();
});
game.addEventListener('cache-expired', () => {
  ui.notify('SINAL PERDIDO', 'O cache de suprimentos expirou', 'Outro cache aparecerá em breve em algum ponto da reserva.');
});

ui.actions = {
  startNew,
  continue: continueGame,
  interact,
  capturePhoto,
  toggleVehicle,
  eat,
  useMedkit,
  useRepairKit,
  useFuelCan,
  craft,
  horn: playHorn,
  hasSave,
  saveAndMenu: () => {
    saveGame();
    transition(() => ui.showStart(true));
  },
  qualityChanged: (quality) => {
    const ratio = quality === 'high' ? 1.5 : quality === 'medium' ? 1.2 : 1;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, ratio));
    composer.setPixelRatio(Math.min(window.devicePixelRatio, ratio));
    gtaoPass.enabled = quality === 'high' && (ui.graphics?.gtao ?? true);
    bloom.enabled = quality !== 'low' && (ui.graphics?.bloom ?? true);
    renderer.shadowMap.enabled = quality !== 'low';
  },
  graphicsChanged: (gfx) => {
    const quality = ui.elements['quality-select'].value;
    gtaoPass.enabled = quality === 'high' && !!gfx.gtao;
    bloom.enabled = quality !== 'low' && !!gfx.bloom;
    if (world.renderUniforms) {
      world.renderUniforms.uSssIntensity.value = gfx.sss ? 1.0 : 0.0;
      world.renderUniforms.uCausticsIntensity.value = gfx.caustics ? 1.0 : 0.0;
      world.renderUniforms.uRimIntensity.value = gfx.rim ? 1.0 : 0.0;
      world.volumetricFogEnabled = !!gfx.volfog;
    }
  },
};
player.onFootstep = (sprinting, swimming) => audio.playFootstep(sprinting, swimming);
player.onBoundary = () => {
  if (game.elapsed - lastBoundaryNotice > 15) {
    lastBoundaryNotice = game.elapsed;
    ui.notify('LIMITE DA RESERVA', 'A trilha termina aqui', 'A região além da cordilheira ainda não foi liberada para pesquisa.');
  }
};
player.onFall = (damage) => ui.notify('IMPACTO · -' + Math.round(damage), 'Você sofreu uma queda', 'Procure um caminho mais seguro pelo terreno.');
player.onInteract = interact;
player.onMap = () => ui.mode === 'map' ? ui.resume() : ui.openMap();
player.onCameraMode = (mode) => {
  ui.notify('CÂMERA ALTERADA', mode === 'third' ? 'Terceira pessoa' : 'Primeira pessoa', mode === 'third' ? 'Seu explorador está visível no mundo. Pressione X para voltar.' : 'Visão em primeira pessoa restaurada.');
  saveGame();
};

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
});
window.addEventListener('beforeunload', saveGame);

async function boot() {
  try {
    ui.setLoading(0.08, 'INICIANDO MOTOR RUST/WASM');
    await world.initialize();
    await character.loadInternetModel();
    ui.setLoading(0.96, 'ATIVANDO ATMOSFERA PBR');
    world.setQuality(ui.elements['quality-select'].value);
    ui.actions.qualityChanged(ui.elements['quality-select'].value);
    if (ui.graphics) ui.actions.graphicsChanged(ui.graphics);
    world.update(0, 0, game.dayTime, camera.position, game);
    composer.render();
    ui.setLoading(1, 'RESERVA PRONTA');
    setTimeout(() => ui.showStart(hasSave()), 450);

    const timer = new THREE.Timer();
    timer.connect(document);
    const animate = () => {
      timer.update();
      const delta = Math.min(Math.max(timer.getDelta(), 0), 0.05);
      fps = THREE.MathUtils.damp(fps, 1 / Math.max(delta, 0.001), 2, delta);
      if (ui.mode === 'playing') {
        applyProgression();
        const vehicle = world.vehicle;
        let activity;
        if (vehicle?.occupied) {
          vehicle.update(delta, player, camera, {
            fuelConsumptionMultiplier: game.fuelConsumptionMultiplier,
            weather: world.weather,
          });
          activity = { ...player.activity, driving: true };
        } else {
          player.update(delta);
          activity = { ...player.activity, driving: false };
        }
        const dayBefore = game.dayTime;
        const survivalDamage = game.update(delta, activity);
        if (!ui.dayCycle) game.dayTime = dayBefore;
        if (survivalDamage > 0) player.damage(survivalDamage);
        if (!game.activeCache && game.elapsed >= nextCacheAt && world.expeditionProps) {
          world.expeditionProps.spawnCache(game);
          nextCacheAt = game.elapsed + 300;
        }
        world.update(delta, game.elapsed, game.dayTime, player.position, game);
        character.update(delta, player, vehicle);
        audio.update(delta, world.weather, world.daylight, vehicle?.occupied ? 0.22 + vehicle.speedRatio * 0.78 : 0);
        interactionTimer += delta;
        discoveryTimer += delta;
        saveTimer += delta;
        if (interactionTimer > 0.14) { interactionTimer = 0; findInteraction(); }
        if (discoveryTimer > 0.55) { discoveryTimer = 0; checkDiscoveries(); }
        if (saveTimer > 20) { saveTimer = 0; saveGame(); }
        ui.updateHUD(delta);
      } else if (ui.mode === 'start') {
        cinematicTime += delta;
        player.setCinematic(cinematicTime);
        world.update(delta, game.elapsed, game.dayTime, camera.position, game);
        character.update(delta, player, world.vehicle);
        audio.update(delta, world.weather, world.daylight);
      } else {
        audio.update(0, world.weather, world.daylight, 0);
        world.update(0, game.elapsed, game.dayTime, player.position, game);
        character.update(0, player, world.vehicle);
      }
      // 12. ACES Filmic Tone Mapping: dynamic exposure adaptation across noon/sunset/night + Nitro bloom boost
      const targetExposure = THREE.MathUtils.lerp(1.12, 0.94, world.daylight);
      renderer.toneMappingExposure = THREE.MathUtils.damp(renderer.toneMappingExposure, targetExposure, 2.5, delta);
      bloom.strength = THREE.MathUtils.damp(bloom.strength, world.vehicle?.nitroActive ? 0.44 : 0.26, 5, delta);
      renderer.info.reset();
      composer.render();
    };
    renderer.setAnimationLoop(animate);

    Object.assign(window, { renderer, scene });
    window.__HORIZON__ = {
      ready: true,
      game,
      player,
      character,
      world,
      ui,
      interact,
      capturePhoto,
      toggleVehicle,
      exitVehicle,
      setCameraMode: (mode) => player.setCameraMode(mode),
      toggleCameraMode: () => player.toggleCameraMode(),
      craft,
      eat,
      useMedkit,
      useRepairKit,
      useFuelCan,
      saveGame,
      pauseRendering: (paused) => renderer.setAnimationLoop(paused ? null : animate),
      teleport: (x, z, yaw) => player.teleport(x, z, yaw),
      setTime: (time) => { game.dayTime = time; },
      getState: () => ({
        mode: ui.mode,
        fps: Math.round(fps),
        drawCalls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures,
        position: player.position.toArray(),
        stations: [...game.activated],
        research: game.research,
        stance: {
          level: game.level,
          experience: game.experience,
          xpProgress: game.xpProgress,
          hunger: Math.round(game.hunger),
          thirst: Math.round(game.thirst),
          inventory: { ...game.inventory },
          artifacts: [...game.artifacts],
          photoCount: game.photoCount,
          bestPhoto: game.bestPhoto,
          cache: game.activeCache,
        },
        vehicle: world.vehicle ? {
          occupied: world.vehicle.occupied,
          speedKmh: Math.round(world.vehicle.speedKmh),
          fuel: Math.round(world.vehicle.fuel),
          damage: Math.round(world.vehicle.damage),
          nitro: Math.round(world.vehicle.nitro),
          nitroActive: world.vehicle.nitroActive,
          blenderModel: world.vehicle.blenderLoaded,
          position: world.vehicle.position.toArray(),
        } : null,
        engine: {
          rustWasmReady: isWasmReady(),
          wasmTerrainBuilt: world.wasmTerrainBuilt,
          blenderBuggy: !!world.vehicle?.blenderLoaded,
          blenderBoulders: !!world.vegetation?.blenderBouldersLoaded,
          blenderCrystals: !!world.expeditionProps?.blenderCrystalLoaded,
          blenderProps: !!world.expeditionProps?.blenderPropsLoaded,
          blenderStructures: world.structures?.blenderLoaded ?? null,
          gtaoEnabled: gtaoPass.enabled,
          toneMapping: 'ACESFilmic',
        },
        cameraMode: player.cameraMode,
        character: {
          visible: character.group.visible,
          position: character.group.position.toArray(),
          facingYaw: character.facingYaw,
          walkPhase: character.walkPhase,
        },
        weather: world.weather,
        dayTime: game.dayTime,
        treeInstances: world.vegetation.treeData.length,
        threeRevision: THREE.REVISION,
      }),
    };
    window.__GAME_READY__ = true;
  } catch (error) {
    console.error('Falha ao iniciar Horizonte Selvagem:', error);
    ui.elements['loading-label'].textContent = 'NÃO FOI POSSÍVEL INICIAR O WEBGL';
    document.querySelector('.loading-screen small').textContent = error.message;
  }
}

boot();
