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
| `E` | Ativar estação, registrar descoberta ou catalogar fauna |
| Botão direito do mouse | Binóculo |
| `F` | Lanterna |
| `M` | Mapa de campo |
| `P` | Modo fotografia |
| `Esc` | Pausar / voltar |

O jogo também aceita gamepad e controles de toque em dispositivos móveis.

## Objetivo

Reative as quatro estações da **Operação Reconexão**, em qualquer ordem:

- Lago do Sereno
- Torre do Pinheiral
- Repetidora Pico Aurora
- Refúgio Vale das Águas

Também é possível registrar regiões, o Santuário da Araucária e veados-campeiros para ganhar pontos de pesquisa. O progresso é salvo automaticamente no navegador.

## Tecnologia

- **Three.js r187** — WebGL 2, PBR, IBL, HDR, `Sky`, `Water`, sombras dinâmicas e pós-processamento com bloom + SMAA + `OutputPass`.
- **Vite 7** — servidor de desenvolvimento e build de produção.
- **simplex-noise** — terreno procedural determinístico.
- **Playwright** — smoke test funcional e visual em Chromium.
- **Web Audio API** — vento, chuva, passos, pássaros e efeitos sintetizados localmente.
- Vegetação instanciada com LOD dinâmico, billboards fotográficos, vento via shader e distribuída pelo terreno.

## Validação

```bash
npm test
npm run test:browser
npm run build
```

- `npm test`: regras de campanha, recompensas, save/load e acessibilidade dos pontos de interesse.
- `npm run test:browser`: carregamento WebGL, movimento WASD, estações, mapa, modo foto, noite/lanterna, chuva, conclusão, save e restauração de contexto WebGL. Requer um servidor rodando, por exemplo `npm run dev -- --port 5173`.
- `npm run build`: build de produção em `dist/`.

## Estrutura

```text
src/
  core/       terreno procedural, estado do jogo e utilidades
  player/     controlador em primeira pessoa
  world/      céu/água/terreno, vegetação, estruturas e fauna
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
