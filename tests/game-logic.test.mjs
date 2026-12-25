import assert from 'node:assert/strict';
import * as THREE from 'three';
import { GameState, RECIPES, STATION_IDS, xpToNextLevel } from '../src/core/GameState.js';
import { CharacterModel } from '../src/player/CharacterModel.js';
import { Wildlife } from '../src/world/Wildlife.js';
import { getTerrainHeight, isWater, POIS, riverX, WATER_LEVEL } from '../src/core/terrain.js';

const game = new GameState();
assert.equal(game.activated.size, 0, 'nova partida começa sem estações');
assert.equal(game.research, 0);
assert.equal(STATION_IDS.length, 4, 'a campanha possui quatro estações');

for (const id of STATION_IDS) {
  assert.equal(game.activateStation(id), true, `${id} pode ser ativada`);
  assert.equal(game.activateStation(id), false, `${id} não pode ser ativada duas vezes`);
}
assert.equal(game.activated.size, 4);
assert.equal(game.research, 1000, 'cada estação concede 250 pontos');
assert.equal(game.completed, true, 'todas as estações concluem a missão');
assert.equal(game.activateStation('invalida'), false, 'IDs inválidos são rejeitados');

const save = game.serialize();
const restored = new GameState();
restored.restore(JSON.parse(JSON.stringify(save)));
assert.deepEqual([...restored.activated].sort(), [...game.activated].sort());
assert.equal(restored.completed, true, 'progresso sobrevive ao save/load');
assert.equal(restored.research, 1000);

const systems = new GameState();
assert.equal(systems.level, 1, 'nova expedição começa no nível 1');
assert.equal(systems.inventory.berries, 2, 'mochila inicial tem bagas');
assert.equal(systems.inventory.wood, 1, 'mochila inicial tem madeira');
assert.ok(systems.hunger > 0 && systems.thirst > 0, 'sobrevivência começa estável');
assert.equal(xpToNextLevel(1), 140, 'curva de XP do nível 1');

assert.equal(systems.collectNode('node-a', 'berries', 2, 0), true, 'nó de recurso pode ser coletado');
assert.equal(systems.inventory.berries, 4);
assert.equal(systems.collectNode('node-a', 'berries', 2, 10), false, 'nó entra em recarga');
assert.equal(systems.isNodeAvailable('node-a', 181), true, 'nó volta após a recarga');
systems.addResource('scrap', 2);
systems.addResource('wood', 1);
assert.equal(systems.canAffordRecipe('ration'), true, 'receita de ração identifica custo possível');
assert.ok(systems.craft('ration'), 'ração cozida pode ser fabricada');
assert.equal(systems.inventory.berries, 1);
assert.equal(systems.inventory.ration, 1);
const eaten = systems.eat();
assert.equal(eaten.ok, true, 'ração fabricada pode ser comida');
assert.equal(systems.inventory.ration, 0);
assert.equal(systems.hunger, 100, 'ração restaura a fome até o limite');

systems.addResource('berries', 2);
assert.ok(systems.craft('medkit'), 'kit médico pode ser fabricado');
assert.equal(systems.useMedkit().healthDelta, 45, 'kit médico restaura saúde');
systems.addResource('scrap', 1);
assert.ok(systems.craft('repairKit'), 'kit de reparo pode ser fabricado');
assert.equal(systems.useRepairKit().ok, true, 'kit de reparo pode ser usado');
systems.addResource('scrap', 1);
systems.addResource('wood', 1);
assert.ok(systems.craft('fuelCan'), 'galão de campo pode ser fabricado');
assert.equal(systems.useFuelCan().fuelAmount, 40, 'galão restaura combustível');
assert.equal(systems.craft('receita-invalida'), null, 'receita inválida é rejeitada');

systems.grantXp(100, 'teste de progressão');
assert.equal(systems.level, 2, 'experiência acumulada sobe para o nível 2');
assert.equal(systems.perks.has('folego-eficiente'), true, 'nível 2 concede Fôlego eficiente');
assert.equal(systems.staminaRegenMultiplier, 1.3);

const survival = new GameState();
survival.hunger = 0.04;
survival.thirst = 0.04;
const survivalDamage = survival.update(2, { sprinting: true });
assert.equal(survival.hunger, 0, 'fome pode chegar a zero');
assert.equal(survival.thirst, 0, 'sede pode chegar a zero');
assert.ok(survivalDamage > 0, 'fome/sede zeradas geram dano por segundo');

assert.equal(systems.collectArtifact('artifact-1'), true, 'fragmento pode ser coletado');
assert.equal(systems.collectArtifact('artifact-1'), false, 'fragmento não pode ser coletado duas vezes');
const researchBeforeCache = systems.research;
assert.equal(systems.startCache('cache-test', 10, 20, 300), true, 'cache dinâmico pode ser iniciado');
assert.ok(systems.completeCache(), 'cache ativo pode ser recuperado');
assert.equal(systems.research, researchBeforeCache + 175, 'cache concede pesquisa');
assert.ok(systems.inventory.fuelCan >= 1, 'cache entrega galão de campo');
const expiring = new GameState();
expiring.startCache('cache-expire', 0, 0, 300);
expiring.elapsed = 999;
expiring.update(0);
assert.equal(expiring.activeCache, null, 'cache expirado é removido da simulação');

const photo = systems.capturePhoto('deer-1', { baseScore: 200, distance: 20 });
assert.equal(photo.score, 200, 'foto em distância ideal recebe pontuação cheia');
const repeatPhoto = systems.capturePhoto('deer-1', { baseScore: 200, distance: 20 });
assert.equal(repeatPhoto.score, 40, 'repetir o mesmo sujeito rende pontuação reduzida');
assert.equal(systems.photoCount, 1);
assert.equal(systems.bestPhoto, 200);

const migrated = new GameState();
migrated.restore({ version: 1, activated: ['lake'], discovered: [], research: 250, elapsed: 5, dayTime: 10 });
assert.equal(migrated.activated.has('lake'), true, 'save v1 mantém estações');
assert.equal(migrated.level, 1, 'save v1 migra para nível inicial');
assert.equal(migrated.inventory.berries, 2, 'save v1 recebe mochila inicial');
assert.equal(migrated.hunger, 88, 'save v1 recebe sobrevivência padrão');
assert.ok(RECIPES.ration && RECIPES.medkit && RECIPES.repairKit && RECIPES.fuelCan, 'quatro receitas de fabricação existem');

const characterScene = new THREE.Scene();
const character = new CharacterModel(characterScene);
const fakePlayer = {
  enabled: true,
  cameraMode: 'third',
  position: new THREE.Vector3(0, 10, 0),
  velocity: new THREE.Vector3(0, 0, -5),
  yaw: 0,
  facingYaw: 0,
  pitch: 0,
  grounded: true,
  swimming: false,
  activity: { moving: true, crouching: false },
  keys: new Set(),
};
for (let frame = 0; frame < 12; frame += 1) character.update(0.05, fakePlayer, null);
assert.equal(character.group.visible, true, 'personagem fica visível em terceira pessoa');
assert.equal(character.group.position.y, 10, 'personagem sincroniza com os pés do jogador');
assert.ok(character.walkPhase > 4, 'animação de caminhada avança com a velocidade');
assert.ok(Math.abs(character.legL.hip.rotation.x) + Math.abs(character.legR.hip.rotation.x) > 0.05, 'pernas articuladas se movem ao andar');
fakePlayer.cameraMode = 'first';
character.update(0.016, fakePlayer, null);
assert.equal(character.group.visible, false, 'personagem é ocultado em primeira pessoa a pé');

const wildlife = new Wildlife(new THREE.Scene());
wildlife.build();
assert.equal(wildlife.deer.length, 8, 'oito veados estão ativos no mundo');
assert.equal(wildlife.foxes.length, 5, 'cinco raposas foram adicionadas como novos mobs');
assert.equal(wildlife.birds.length, 24, 'bandos de aves continuam ativos');
assert.equal(wildlife.getScanTargets().length, 13, 'veados e raposas podem ser catalogados/fotografados');
assert.equal(wildlife.deer[0].legs.length, 4, 'veado usa quatro pernas articuladas');
assert.ok(wildlife.deer[0].legs[0].knee, 'pernas dos veados têm joelho articulado');
assert.equal(wildlife.getNearestAnimal(wildlife.deer[0].group.position, 5).id, wildlife.deer[0].id, 'interação encontra o mob mais próximo');

assert.ok(isWater(-75, 40), 'o centro do lago contém água');
assert.ok(getTerrainHeight(-75, 40) < WATER_LEVEL);
assert.ok(isWater(riverX(200), 200), 'o leito do rio contém água');
for (const poi of POIS) {
  const height = getTerrainHeight(poi.x, poi.z);
  assert.ok(Number.isFinite(height), `${poi.id} tem altura válida`);
  assert.ok(height > WATER_LEVEL, `${poi.id} fica em terra firme (${height.toFixed(2)}m)`);
}
let deterministic = true;
for (let i = 0; i < 100; i += 1) {
  deterministic &&= getTerrainHeight(i * 7, -i * 11) === getTerrainHeight(i * 7, -i * 11);
}
assert.ok(deterministic, 'o terreno procedural é determinístico');

// Rust/WASM engine verification
const { initWasmEngine, buildTerrainMeshWasm, WasmVehicleSolver, isWasmReady } = await import('../src/core/wasmEngine.js');
const wasmExports = await initWasmEngine();
assert.ok(wasmExports && isWasmReady(), 'módulo Rust/WASM horizon_core.wasm carrega com sucesso');
const wasmH = wasmExports.terrain_height(78, 174);
const jsH = getTerrainHeight(78, 174);
assert.ok(Math.abs(wasmH - jsH) < 0.05, `altura Rust/WASM (${wasmH.toFixed(3)}) bate com JS (${jsH.toFixed(3)})`);
const mesh = buildTerrainMeshWasm(32);
assert.ok(mesh && mesh.vertices === 33 * 33 && mesh.colors.length === mesh.vertices * 3, 'malha + AO de fendas gerada em Rust/WASM');

const solver = new WasmVehicleSolver();
const vState = new Float32Array([88, 20, 166, -0.42, 0, 100, 0, 100, 0, 0, 0, 0, 0, 0, 0, 0]);
const vInputs = new Float32Array([0.05, 1, 0, 0, 1, 1, 0, 0]); // throttle + NITRO
for (let step = 0; step < 30; step += 1) solver.step(vState, vInputs, 0);
assert.ok(vState[4] > 28, `buggy em Rust/WASM acelera com nitro (${(vState[4] * 3.6).toFixed(0)} km/h)`);
assert.equal(vState[12], 1, 'flag nitro_active ativa durante impulso');
assert.ok(vState[7] < 100, 'carga de nitro é consumida durante impulso');

console.log(`✓ verificações de lógica, sobrevivência, fabricação, progressão, fotos, caches e mundo aprovadas`);
console.log(`✓ ${POIS.length} pontos de interesse acessíveis em terra firme`);
console.log(`✓ motor Rust/WASM (terreno + AO + física off-road com nitro) validado`);
console.log(`✓ save v1/v2, campanha, recompensas, terreno determinístico e sistemas de expedição validados`);
