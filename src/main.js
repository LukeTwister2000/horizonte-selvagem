import './style.css';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { GameState } from './core/GameState.js';
import { POIS, getTerrainHeight } from './core/terrain.js';
import { World } from './world/World.js';
import { PlayerController } from './player/PlayerController.js';
import { AudioSystem } from './audio/AudioSystem.js';
import { UI } from './ui/UI.js';

const SAVE_KEY = 'horizon-save-v1';
const canvas = document.getElementById('game-canvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', alpha: false });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.94;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.info.autoReset = false;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(67, window.innerWidth / window.innerHeight, 0.08, 5000);
scene.add(camera);
const loadingManager = new THREE.LoadingManager();
const world = new World(scene, renderer, loadingManager);
const game = new GameState();
const player = new PlayerController(camera, canvas);
player.groundProvider = (x, z) => world.structures?.getGroundHeight(x, z, getTerrainHeight(x, z)) ?? getTerrainHeight(x, z);

const audio = new AudioSystem();
const ui = new UI(game, player, world, audio);
loadingManager.onProgress = (_url, loaded, total) => ui.setLoading(Math.min(0.92, (loaded / Math.max(total, 1)) * 0.92), 'CARREGANDO ECOSistema'.toUpperCase());

const pmrem = new THREE.PMREMGenerator(renderer);
const room = new RoomEnvironment();
scene.environment = pmrem.fromScene(room, 0.04).texture;
scene.environmentIntensity = 0.6;
room.dispose();
pmrem.dispose();

const renderTarget = new THREE.WebGLRenderTarget(window.innerWidth, window.innerHeight, { type: THREE.HalfFloatType, samples: 4 });
const composer = new EffectComposer(renderer, renderTarget);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.17, 0.38, 0.9);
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
    localStorage.setItem(SAVE_KEY, JSON.stringify(game.serialize(player)));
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
      ui.beginPlay();
      ui.notify('EXPEDIÇÃO RESTAURADA', 'De volta à Reserva Aurora', `${game.activated.size} de 4 estações online · ${game.research} pontos de pesquisa.`, 5000);
    } catch {
      localStorage.removeItem(SAVE_KEY);
      startNew();
    }
  });
}

function findInteraction() {
  let nearest = null;
  let bestDistance = 7;
  for (const poi of POIS) {
    const distance = Math.hypot(player.position.x - poi.x, player.position.z - poi.z);
    if (distance > bestDistance) continue;
    if (poi.type === 'station' && game.activated.has(poi.id)) continue;
    if (poi.type === 'landmark' && game.scanned.has(`landmark-${poi.id}`)) continue;
    bestDistance = distance;
    nearest = { type: poi.type, id: poi.id, name: poi.name, distance };
  }
  const animal = world.wildlife?.getNearestAnimal(player.position, bestDistance);
  if (animal && !game.scanned.has(animal.id)) nearest = animal;
  currentInteraction = nearest;
  ui.setInteraction(nearest);
}

function interact() {
  if (!currentInteraction || ui.mode !== 'playing') return;
  const target = currentInteraction;
  if (target.type === 'station') {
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
  }
  saveGame();
  findInteraction();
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

ui.actions = {
  startNew,
  continue: continueGame,
  interact,
  hasSave,
  saveAndMenu: () => {
    saveGame();
    transition(() => ui.showStart(true));
  },
  qualityChanged: (quality) => {
    const ratio = quality === 'high' ? 1.5 : quality === 'medium' ? 1.2 : 1;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, ratio));
    composer.setPixelRatio(Math.min(window.devicePixelRatio, ratio));
    bloom.enabled = quality !== 'low';
    renderer.shadowMap.enabled = quality !== 'low';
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

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
});
window.addEventListener('beforeunload', saveGame);

async function boot() {
  try {
    ui.setLoading(0.08, 'GERANDO TERRENO');
    await world.initialize();
    ui.setLoading(0.96, 'ATIVANDO ATMOSFERA');
    world.setQuality(ui.elements['quality-select'].value);
    ui.actions.qualityChanged(ui.elements['quality-select'].value);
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
        if (ui.dayCycle) game.update(delta);
        else game.elapsed += delta;
        player.update(delta);
        world.update(delta, game.elapsed, game.dayTime, player.position, game);
        audio.update(delta, world.weather, world.daylight);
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
        audio.update(delta, world.weather, world.daylight);
      } else {
        world.update(0, game.elapsed, game.dayTime, player.position, game);
      }
      renderer.info.reset();
      composer.render();
    };
    renderer.setAnimationLoop(animate);

    Object.assign(window, { renderer, scene });
    window.__HORIZON__ = {
      ready: true,
      game,
      player,
      world,
      ui,
      interact,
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
