import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

const url = process.argv[2] ?? 'http://127.0.0.1:5173';
const output = path.resolve(import.meta.dirname, '../test-results');
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true, args: ['--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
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
  }, poiId, { timeout: 30000, polling: 150 });
  await page.keyboard.press('KeyE');
  await page.waitForTimeout(500);
};

try {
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
  await page.setViewportSize({ width: 1440, height: 900 });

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

  console.log(JSON.stringify({ result: 'PASS', initial, afterMove, completed, finalState, errors, warnings: warnings.slice(0, 12) }, null, 2));
  assert.deepEqual(errors, [], 'nenhum erro de JavaScript/WebGL no console');
} catch (error) {
  await shot('failure');
  console.error(JSON.stringify({ result: 'FAIL', message: error.message, errors, warnings }, null, 2));
  process.exitCode = 1;
} finally {
  await browser.close();
}
