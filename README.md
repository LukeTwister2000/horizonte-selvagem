# Horizonte Selvagem

Jogo 3D de mundo aberto no navegador, construído com **Three.js r187**, Vite, WebGL 2 e assets CC0 locais da Poly Haven.

Explore a Reserva Aurora — uma área procedural de aproximadamente **1,44 km²** com lago, rio, cachoeira, florestas, montanhas, ciclo dia/noite, chuva, fauna e uma rede de quatro estações de pesquisa para reativar.

## Como jogar

```bash
npm install
npm run dev
```

Depois abra `http://localhost:5173` no navegador e clique em **Explorar agora**.

### Controles

| Tecla | Ação |
|---|---|
| `W A S D` | Mover |
| Mouse | Olhar / controlar a câmera |
| `Shift` | Correr |
| `Espaço` | Saltar |
| `C` | Agachar |
| `E` | Ativar estação, coletar recurso, registrar descoberta ou catalogar fauna |
| Botão direito do mouse | Binóculo |
| `F` | Lanterna |
| `M` | Mapa de campo |
| `P` + `E` | Modo fotografia e capturar foto com pontuação |
| `X` ou botão central do mouse | Alternar primeira/terceira pessoa |
| `T` | Entrar/sair do buggy de expedição |
| `I` | Mochila, inventário e fabricação |
| `Q` / `Z` | Comer / usar kit médico |
| `R` / `V` | Reparar buggy / usar galão de combustível |
| `H` | Buzinar no buggy |
| `Esc` | Pausar / voltar |

O jogo também aceita gamepad e controles de toque em dispositivos móveis.

## Objetivo

Reative as quatro estações da **Operação Reconexão**, em qualquer ordem:

- Lago do Sereno
- Torre do Pinheiral
- Repetidora Pico Aurora
- Refúgio Vale das Águas

Também é possível registrar regiões, o Santuário da Araucária e veados-campeiros para ganhar pontos de pesquisa. O progresso é salvo automaticamente no navegador.

### Sistemas de expedição

- **Personagem em terceira pessoa:** modelo humano animado da internet com Idle/Walk/Run; no buggy, assume pose sentada dirigida. Alterne a câmera com `X` ou botão central do mouse. Há ainda NPCs falantes com patrulha e diálogos na base, no lago, na torre e na cachoeira.
- **Sobrevivência:** fome e sede diminuem com atividade; coma bagas/rações e use kits médicos para se manter bem.
- **Coleta e fabricação:** arbustos rendem bagas, troncos rendem madeira e pilhas rendem sucata. Abra a mochila com `I` para fabricar rações, kits médicos, kits de reparo e galões.
- **Progressão:** estações, registros, coleta, fotos e fragmentos concedem XP. Novos níveis desbloqueiam vantagens de fôlego, interação, economia de combustível, metabolismo e fotografia.
- **Buggy off-road:** dirija pela reserva com física arcade, consumo de combustível, dano, colisões com árvores, faróis, poeira e câmera em terceira pessoa.
- **Fragmentos Aurora:** 8 fragmentos colecionáveis escondidos em mirantes e marcos da reserva.
- **Caches dinâmicos:** periodicamente um cache de suprimentos aparece no mapa por tempo limitado; recupere-o para ganhar pesquisa, sucata e combustível.
- **Fotografia de campo:** enquadre estações, fauna, artefatos e marcos no modo foto (`P`) e capture com `E` para pontuar melhor conforme distância, noite e chuva.

## Tecnologia

- **Three.js r187** — WebGL 2, PBR, IBL, HDR, `Sky`, `Water` (reflexos planares 1024×1024), sombras direcionais suaves (`PCFSoftShadowMap` com texel snapping) e pós-processamento com **GTAO (Ambient Occlusion)** + **Emissive Bloom** + **SMAA** + **ACES Filmic Tone Mapping** (`OutputPass`).
- **Pipeline visual de 12 técnicas PBR (`src/world/shaders.js`):** Procedural Noise multi-escala no terreno, Normal Mapping, Roughness Map (cromo vs ferrugem + piso molhado na chuva), Ambient Occlusion (GTAO em tempo real + AO de fendas calculado em Rust), Soft Directional Shadows, Subsurface Scattering (bandeira do buggy e folhagem translúcida ao sol), Planar Reflection, Water Caustics animadas no fundo submerso, Fresnel Rim Light, Volumetric Fog com espalhamento Mie solar, Emissive Bloom (chamas de nitro, faróis, cristais e estações) e ACES Filmic Tone Mapping com adaptação dinâmica de exposição.
- **Rust + WebAssembly (`crates/horizon-core` -> `public/wasm/horizon_core.wasm`)** — geração acelerada da malha procedural do terreno com normais e oclusão de fendas (Crevice AO), física off-road do buggy com **Nitro Boost (`Shift`)**, suspensão de 4 rodas e colisão com árvores.
- **Blender 4.0 (`scripts/blender/generate_assets.py` -> `public/assets/models/blender/`)** — pipeline headless em Python que esculpe e exporta em `.glb` o buggy de expedição PBR (`expedition_buggy.glb` com para-choque e escapes cromados, rodas off-road articuladas e bandeira vermelha), rochas de cânion estratificadas (`canyon_boulders.glb`) e cristais Aurora (`aurora_crystal.glb`).
- **Vite 7** — servidor de desenvolvimento e build de produção.
- **Playwright** — smoke test funcional e visual em Chromium.
- **Web Audio API** — vento, chuva, passos, pássaros e efeitos sintetizados localmente.
- Vegetação instanciada com LOD dinâmico, billboards fotográficos, vento via shader e distribuída pelo terreno.

## Validação

```bash
npm run build:wasm
npm run build:blender
npm test
npm run test:browser
npm run build
```

- `npm test`: campanha, recompensas, save v1/v2, sobrevivência, fabricação, XP/perks, fotos, caches e acessibilidade dos pontos de interesse.
- `npm run test:browser`: carregamento WebGL, movimento WASD, buggy, coleta, mochila/fabricação, foto com pontuação, estações, mapa, noite/lanterna, chuva, conclusão, save e restauração de contexto WebGL. Requer um servidor rodando, por exemplo `npm run dev -- --port 5173`.
- `npm run build`: build de produção em `dist/`.

## Estrutura

```text
src/
  core/       terreno procedural, estado do jogo e utilidades
  player/     controlador em primeira/terceira pessoa e modelo animado do explorador
  world/      céu/água/terreno, vegetação, estruturas, fauna, veículo e props de expedição
  audio/      paisagem sonora procedural
  ui/         HUD, telas, mapa e configurações
  main.js     renderer, loop principal, salvamento e integração
public/assets/
  models/     modelos GLB CC0 otimizados
  textures/   texturas PBR, normais de água e HDR CC0
tests/        testes de lógica e browser smoke test
scripts/      download dos assets CC0 originais
```

## Créditos e licença

O código deste projeto está sob a licença MIT; veja `LICENSE`.

Os modelos/texturas da Poly Haven e o `waternormals.jpg` do projeto Three.js são CC0. Detalhes em `public/assets/ATTRIBUTION.md`.
