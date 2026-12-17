import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const jobs = [
  { id: 'pine_sapling_small', type: 'models', resolution: '1k', folder: 'pine', gltf: true },
  { id: 'rock_moss_set_01', type: 'models', resolution: '1k', folder: 'rocks', gltf: true },
  { id: 'fern_02', type: 'models', resolution: '1k', folder: 'fern', gltf: true },
];

async function download(url, destination) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}: ${url}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  await mkdir(path.dirname(destination), { recursive: true });
  await writeFile(destination, bytes);
  console.log(`${(bytes.length / 1024 / 1024).toFixed(2)} MB  ${path.relative(root, destination)}`);
}

for (const job of jobs) {
  const response = await fetch(`https://api.polyhaven.com/files/${job.id}`);
  if (!response.ok) throw new Error(`Não foi possível consultar ${job.id}`);
  const manifest = await response.json();
  const entry = manifest.gltf[job.resolution].gltf;
  const destination = path.join(root, 'public', 'assets', 'models', job.folder);
  await download(entry.url, path.join(destination, `${job.id}.gltf`));
  for (const [relative, file] of Object.entries(entry.include ?? {})) {
    await download(file.url, path.join(destination, relative));
  }
}

const ground = await (await fetch('https://api.polyhaven.com/files/forest_ground_04')).json();
for (const [channel, key] of [['diff', 'Diffuse'], ['nor_gl', 'nor_gl'], ['arm', 'arm']]) {
  const file = ground[key]['2k'].jpg;
  await download(file.url, path.join(root, 'public', 'assets', 'textures', `forest_ground_04_${channel}_2k.jpg`));
}
await download(
  'https://raw.githubusercontent.com/mrdoob/three.js/r187/examples/textures/waternormals.jpg',
  path.join(root, 'public', 'assets', 'textures', 'waternormals.jpg'),
);
await download(
  'https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/2k/kloofendal_48d_partly_cloudy_puresky_2k.hdr',
  path.join(root, 'public', 'assets', 'textures', 'kloofendal_48d_partly_cloudy_puresky_2k.hdr'),
);

await writeFile(
  path.join(root, 'public', 'assets', 'ATTRIBUTION.md'),
  `# Créditos de assets\n\nTodos os recursos abaixo são distribuídos sob **CC0**.\n\n` +
  `- Pine Sapling Small, Rock Moss Set 01, Fern 02 e Forest Ground 04 — Poly Haven (https://polyhaven.com).\n` +
  `- waternormals.jpg — projeto Three.js (https://github.com/mrdoob/three.js).\n\n` +
  `Os arquivos são locais: o jogo não faz requisições à Poly Haven em tempo de execução.\n`,
);
console.log('Assets CC0 baixados com sucesso.');
