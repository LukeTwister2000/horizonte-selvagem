import assert from 'node:assert/strict';
import { GameState, STATION_IDS } from '../src/core/GameState.js';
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

console.log(`✓ 24 verificações de lógica e mundo aprovadas`);
console.log(`✓ ${POIS.length} pontos de interesse acessíveis em terra firme`);
console.log(`✓ save/load, campanha, recompensas e terreno determinístico validados`);
