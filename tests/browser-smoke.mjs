import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

const url = process.argv[2] ?? 'http://127.0.0.1:5173';
const output = path.resolve(import.meta.dirname, '../test-results');
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true, args: ['--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const errors = [];
const warnings = [];
page.on('pageerror', (error) => errors.push(error.message));
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(message.text());
  if (message.type() === 'warning') warnings.push(message.text());
});

const shot = async (name) => {
  await page.evaluate(() => window.__HORIZON__?.pauseRendering(true));
  try {
    await page.screenshot({ path: path.join(output, `${name}.png`), fullPage: true, timeout: 120000 });
  } finally {
    await page.evaluate(() => window.__HORIZON__?.pauseRendering(false));
  }
};
const state = async () => page.evaluate(() => window.__HORIZON__.getState());
const teleport = async (x, z, yaw = 0) => {
  await page.evaluate(([px, pz, pyaw]) => window.__HORIZON__.teleport(px, pz, pyaw), [x, z, yaw]);
  await page.waitForTimeout(250);
};
const interactAt = async (x, z, yaw = 0, poiId = null) => {
  await teleport(x, z, yaw);
  await page.waitForFunction((id) => {
    const prompt = document.getElementById('interaction-prompt');
    const promptReady = prompt && !prompt.classList.contains('hidden');
    const discovered = !id || window.__HORIZON__.game.discovered.has(id);
    return promptReady && discovered;
  }, poiId, { timeout: 90000, polling: 150 });
  await page.keyboard.press('KeyE');
  await page.waitForTimeout(500);
};

let step = 'inicialização';
try {
  step = 'carregamento WebGL';
  await page.goto(url, { waitUntil: 'networkidle', timeout: 120000 });
  await page.waitForFunction(() => window.__GAME_READY__ === true, null, { timeout: 120000, polling: 100 });
  await page.waitForFunction(() => window.__HORIZON__.ui.mode === 'start', null, { timeout: 30000, polling: 100 });
  await page.waitForTimeout(1000);
  await shot('01-title');
  const initial = await state();
  assert.ok(initial.drawCalls > 0, 'a cena produz draw calls');
  assert.ok(initial.triangles > 10000, 'a cena 3D contém geometria real');
  assert.equal(initial.treeInstances, 900, 'a floresta contém 900 pinheiros');
  assert.equal(initial.threeRevision, '187', 'Three.js r187 está ativo');
  assert.equal(initial.stance.level, 1, 'estado de expedição expõe nível inicial');
  assert.equal(initial.vehicle.fuel, 100, 'buggy começa abastecido');
  assert.equal(initial.cameraMode, 'first', 'câmera começa em primeira pessoa');
  assert.equal(initial.character.visible, false, 'personagem começa oculto em primeira pessoa');

  step = 'entrar no jogo';
  await page.evaluate(() => document.getElementById('new-game-btn').click());
  await page.waitForFunction(() => window.__HORIZON__.ui.mode === 'playing', null, { timeout: 30000, polling: 100 });
  await page.waitForTimeout(1400);
  await shot('02-gameplay');
  const beforeMove = (await state()).position;
  await page.keyboard.down('KeyW');
  await page.waitForFunction(([bx, bz]) => {
    const [x, , z] = window.__HORIZON__.player.position.toArray();
    return Math.hypot(x - bx, z - bz) > 0.5;
  }, [beforeMove[0], beforeMove[2]], { timeout: 30000, polling: 200 });
  await page.keyboard.up('KeyW');
  const afterMove = (await state()).position;
  assert.ok(Math.hypot(afterMove[0] - beforeMove[0], afterMove[2] - beforeMove[2]) > 0.5, 'WASD movimenta o jogador');

  await interactAt(62, 55, 0, 'lake');
  assert.ok((await state()).stations.includes('lake'), 'E reativa a estação do lago');
  await shot('03-station-online');

  await page.keyboard.press('KeyM');
  await page.waitForSelector('#map-screen:not(.hidden)', { state: 'attached', timeout: 30000 });
  await shot('04-map');
  await page.keyboard.press('KeyM');
  await page.waitForFunction(() => window.__HORIZON__.ui.mode === 'playing', null, { polling: 100, timeout: 30000 });

  await page.keyboard.press('KeyP');
  await page.waitForSelector('#photo-overlay:not(.hidden)', { state: 'attached', timeout: 30000 });
  await shot('05-photo-mode');
  await page.keyboard.press('KeyP');

  await page.evaluate(() => window.__HORIZON__.setTime(22.4));
  await page.keyboard.press('KeyF');
  await page.waitForTimeout(1000);
  await shot('06-night-flashlight');
  assert.equal(await page.evaluate(() => window.__HORIZON__.player.flashlightOn), true, 'F liga a lanterna');
  await page.evaluate(() => { window.__HORIZON__.world.setWeather('rain'); window.__HORIZON__.setTime(16.5); });
  await page.waitForTimeout(800);
  assert.equal((await state()).weather, 'rain', 'sistema de chuva ativo');
  await shot('07-rain');
  await page.evaluate(() => { window.__HORIZON__.world.setWeather('clear'); window.__HORIZON__.setTime(17.4); });

  step = 'personagem em terceira pessoa';
  // Personagem em terceira pessoa: alternar câmera, andar com modelo visível e voltar.
  await teleport(62, 84, 0);
  await page.keyboard.press('KeyX');
  await page.waitForFunction(() => window.__HORIZON__.player.cameraMode === 'third' && window.__HORIZON__.character.group.visible === true, null, { timeout: 30000, polling: 150 });
  await shot('14-third-person');
  const beforeThirdMove = (await state()).position;
  await page.keyboard.down('KeyW');
  await page.waitForFunction(([bx, bz]) => {
    const [x, , z] = window.__HORIZON__.player.position.toArray();
    return Math.hypot(x - bx, z - bz) > 0.5;
  }, [beforeThirdMove[0], beforeThirdMove[2]], { timeout: 30000, polling: 200 });
  await page.keyboard.up('KeyW');
  const thirdPersonState = await state();
  assert.ok(thirdPersonState.character.walkPhase > 0, 'personagem anima a caminhada em terceira pessoa');
  await page.keyboard.press('KeyX');
  await page.waitForFunction(() => window.__HORIZON__.player.cameraMode === 'first' && window.__HORIZON__.character.group.visible === false, null, { timeout: 30000, polling: 150 });

  step = 'buggy - prompt e entrada';
  // Buggy off-road: entrar, acelerar, gastar combustível e sair estacionando.
  await teleport(88, 166, -0.42);
  await page.waitForFunction(() => document.getElementById('interaction-title')?.textContent.includes('BUGGY'), null, { timeout: 30000, polling: 150 });
  const vehicleStart = await page.evaluate(() => window.__HORIZON__.world.vehicle.position.toArray().slice());
  await page.keyboard.press('KeyT');
  await page.waitForFunction(() => window.__HORIZON__.world.vehicle.occupied === true, null, { timeout: 10000, polling: 100 });
  step = 'buggy - movimento';
  await page.keyboard.down('KeyW');
  await page.waitForFunction(([sx, sz]) => {
    const vehicle = window.__HORIZON__.world.vehicle;
    const [x, , z] = vehicle.position.toArray();
    return vehicle.occupied && vehicle.speedKmh > 1 && Math.hypot(x - sx, z - sz) > 0.75;
  }, [vehicleStart[0], vehicleStart[2]], { timeout: 90000, polling: 200 });
  await shot('11-vehicle-driving');
  await page.keyboard.up('KeyW');
  await page.keyboard.press('KeyT');
  await page.waitForFunction(() => window.__HORIZON__.world.vehicle.occupied === false, null, { timeout: 10000, polling: 100 });
  const vehicleAfterDrive = (await state()).vehicle;
  const rawFuelAfterDrive = await page.evaluate(() => window.__HORIZON__.world.vehicle.fuel);
  assert.ok(vehicleAfterDrive.speedKmh >= 0, 'estado do buggy expõe velocidade');
  assert.ok(rawFuelAfterDrive < 100, 'buggy consome combustível ao dirigir');

  step = 'coleta de recurso';
  // Recurso coletável + mochila/fabricação.
  const berrySpot = await page.evaluate(() => {
    const node = window.__HORIZON__.world.expeditionProps.nodes.find((item) => item.kind === 'resource' && item.resource === 'berries');
    return { x: node.position.x, z: node.position.z, berries: window.__HORIZON__.game.inventory.berries };
  });
  await interactAt(berrySpot.x, berrySpot.z, 0, null);
  const afterBerry = (await state()).stance;
  assert.equal(afterBerry.inventory.berries, berrySpot.berries + 2, 'arbusto de bagas entra no inventário');
  assert.ok(afterBerry.hunger <= 100 && afterBerry.thirst <= 100, 'fome/sede permanecem dentro do limite');

  step = 'mochila e fabricação';
  await page.keyboard.press('KeyI');
  await page.waitForSelector('#backpack-screen:not(.hidden)', { state: 'attached', timeout: 30000 });
  await shot('12-backpack-crafting');
  assert.equal(await page.evaluate(() => window.__HORIZON__.craft('ration')), true, 'mochila fabrica ração cozida');
  assert.equal((await state()).stance.inventory.ration, 1, 'ração fabricada entra no inventário');
  await page.keyboard.press('KeyI');
  await page.waitForFunction(() => window.__HORIZON__.ui.mode === 'playing', null, { timeout: 30000, polling: 100 });

  step = 'captura fotográfica';
  // Fotografia: enquadrar a estação do lago e capturar com E dentro do modo foto.
  await teleport(62, 84, 0);
  await page.keyboard.press('KeyP');
  await page.waitForSelector('#photo-overlay:not(.hidden)', { state: 'attached', timeout: 30000 });
  await page.waitForTimeout(700);
  await page.keyboard.press('KeyE');
  await page.waitForTimeout(600);
  await shot('13-photo-capture');
  const photoState = (await state()).stance;
  assert.ok(photoState.photoCount > 0, 'modo foto registra pontuação');
  assert.ok(photoState.bestPhoto > 0, 'melhor foto é registrada');
  await page.keyboard.press('KeyP');

  step = 'estações restantes e conclusão';
  const stations = [
    ['watchtower', 187, -120],
    ['summit', 67, -365],
    ['waterfall', -27, 280],
  ];
  for (const [id, x, z] of stations) {
    await interactAt(x, z, 0, id);
    assert.ok((await state()).stations.includes(id), `estação ${id} ativada pelo jogador`);
  }
  await page.waitForSelector('#completion-screen:not(.hidden)', { state: 'attached', timeout: 30000 });
  await shot('08-completion');
  const completed = await state();
  assert.equal(completed.stations.length, 4, 'quatro estações concluídas');
  assert.ok(completed.research >= 1200, 'pesquisa inclui ativações e descobertas');
  assert.equal(await page.evaluate(() => window.__HORIZON__.saveGame()), true, 'progresso salvo no localStorage');
  assert.ok(await page.evaluate(() => !!localStorage.getItem('horizon-save-v1')));

  await page.evaluate(() => document.getElementById('completion-close-btn').click());
  await page.waitForFunction(() => window.__HORIZON__.ui.mode === 'playing', null, { polling: 100, timeout: 30000 });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(600);
  await shot('09-mobile-layout');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert.equal(overflow, false, 'HUD não cria overflow horizontal no celular');
  await page.setViewportSize({ width: 1280, height: 720 });

  await page.evaluate(async () => {
    window.renderer.forceContextLoss();
    await new Promise((resolve) => setTimeout(resolve, 250));
    window.renderer.forceContextRestore();
    await new Promise((resolve) => setTimeout(resolve, 900));
  });
  await page.waitForTimeout(700);
  await shot('10-context-restored');
  const finalState = await state();
  assert.ok(finalState.drawCalls > 0, 'renderização continua após restaurar o contexto');

  console.log(JSON.stringify({ result: 'PASS', initial, afterMove, thirdPersonState, vehicleAfterDrive, rawFuelAfterDrive, afterBerry, photoState, completed, finalState, errors, warnings: warnings.slice(0, 12) }, null, 2));
  assert.deepEqual(errors, [], 'nenhum erro de JavaScript/WebGL no console');
} catch (error) {
  await shot('failure');
  console.error(JSON.stringify({ result: 'FAIL', step, message: error.message, errors, warnings }, null, 2));
  process.exitCode = 1;
} finally {
  await browser.close();
}
