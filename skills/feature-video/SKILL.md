---
name: feature-video
description: Gera UM vídeo MP4 narrado em pt-BR, 100% gratuito (edge-tts + Playwright + Remotion), que comprova em tempo real as alterações de uma feature e TODOS os critérios de aceite rodando na aplicação de verdade, com zoom automático no elemento, cursor com clique, checklist de critérios e legendas palavra por palavra. Verifica e instala sozinha tudo o que precisa na primeira execução. Use quando o usuário pedir /feature-video, "vídeo da feature", "vídeo de demonstração", "vídeo de evidência/homologação", "gravar os critérios de aceite" ou quiser provar visualmente uma entrega.
argument-hint: "[feature + critérios de aceite + URL do app (opcional)]"
---

# /feature-video: vídeo de evidência da feature (100% gratuito)

Pedido do usuário (se vier vazio, use a mensagem que acionou a skill): $ARGUMENTS

**Entrega final:** um único `.feature-video-studio/out/feature-demo.mp4` (1920x1080, 30fps, H.264 + áudio) na raiz do projeto, contínuo e narrado em pt-BR. O vídeo tem abertura (título, resumo do diff, critérios), uma ou mais cenas por critério de aceite gravadas no app real, e encerramento com todos os critérios "Validado". As legendas saem em `out/feature-demo.srt`.

## Regras invioláveis

1. **100% gratuito.** A voz é **só** `edge-tts` com `pt-BR-AntonioNeural` (padrão) ou `pt-BR-FranciscaNeural`. É proibido usar ElevenLabs, OpenAI TTS, Cartesia ou qualquer API com chave ou cartão, mesmo que pacotes como `@remotion/elevenlabs` apareçam no `node_modules`.
2. **Isolamento.** Tudo roda dentro de `.feature-video-studio/`, criado pela própria skill. Nunca instale dependências no projeto do usuário. Nunca altere o código da aplicação para "forçar" um critério.
3. **O áudio comanda o tempo.** Gere a narração antes de sincronizar. As durações saem do MP3 real. Nunca chute durações.
4. **CFR obrigatório.** O `sync` converte a gravação para MP4 a 30fps. Nunca importe `.webm` direto no Remotion.
5. **Nada de mockups.** Cada critério é executado no app rodando, com assert real antes do `markEvent`. Se um critério **falhar de verdade**, pare e relate o bug: nunca gere um vídeo dizendo que ele foi validado.

## Os dois comandos que você usa

- `FV` = `scripts/fv.mjs` **dentro da pasta desta skill** (a pasta deste SKILL.md). Exemplos: `.claude/skills/feature-video/scripts/fv.mjs`, `~/.claude/skills/feature-video/scripts/fv.mjs` ou `.agents/skills/feature-video/scripts/fv.mjs`. Ele verifica e instala tudo.
- `FVS` = `.feature-video-studio/scripts/fv.mjs` (existe depois do primeiro setup). Ele roda as etapas, sempre a partir da **raiz do projeto**: `node .feature-video-studio/scripts/fv.mjs run <etapa>`.

Rode tudo a partir da raiz do repositório do app. Os comandos funcionam iguais no Windows (PowerShell/Git Bash), no Linux e no macOS.

## Passo 0: verificar e preparar o ambiente (sempre, é rápido)

1. Rode `node "<FV>" doctor`. A última linha diz o estado:
   - `STATUS: READY`: siga para o Passo 1.
   - `STATUS: NEEDS_SETUP`: é a **primeira execução** neste projeto, ou a skill foi atualizada. Avise o usuário em uma linha ("Primeira execução: vou preparar o estúdio, leva alguns minutos") e rode `node "<FV>" setup`. O setup é seguro para repetir. Ele cria `.feature-video-studio/`, instala as dependências npm (Remotion, Playwright, TypeScript), cria o ambiente Python com o edge-tts, baixa o Chromium e o navegador do Remotion, instala as sub-skills `remotion-dev/skills` e `Remocn/remocn` e termina com um novo diagnóstico. O FFmpeg já vem com o Remotion: não instale ffmpeg.
   - `STATUS: NEEDS_SYSTEM`: falta algo do **sistema operacional**, como o Python ou bibliotecas do Chromium no Linux. **Peça permissão ao usuário em uma linha** e rode `node "<FV>" install-system python` (winget no Windows, brew no macOS, apt/dnf/pacman no Linux) ou `install-system chromium-deps`. Comandos com `sudo` podem pedir senha: se você não tiver terminal interativo, mostre o comando para o usuário rodar. Depois, rode `setup` de novo.
2. Se o doctor mostrar `Teste de fumaça: ainda não rodou` (primeira vez neste projeto), rode `node .feature-video-studio/scripts/fv.mjs run smoke` antes do vídeo real. Ele grava uma página de teste, gera a voz real, sincroniza e renderiza, e deve terminar com `CADEIA COMPLETA OK` e `edge-tts real: VALIDADO`. Se falhar no edge-tts, veja o troubleshooting (rede/proxy) antes de continuar.
3. Se `node` não existir, peça ao usuário para instalar o Node.js 20+ (https://nodejs.org). Nada funciona sem ele.

## Passo 1: ativar as sub-skills

Antes de mexer em código Remotion, leia `remotion-best-practices` (e `remotion-captions` / `remotion-render` quando forem relevantes) do pacote `remotion-dev/skills`. Use as skills da remocn (`remocn`, `setup`, `add`) apenas para enriquecer transições, callouts ou efeitos: siga a skill `setup` da remocn antes do primeiro `npx shadcn@latest add @remocn/<componente>`, que deve rodar dentro de `.feature-video-studio/`. Não use a skill `video` da remocn, porque ela cria outro vídeo do zero e não grava o app real. Mantenha intactos os contratos de `src/types.ts` e do manifesto. Para um vídeo normal, **não é preciso editar nada em `src/`**.

## Passo 2: mapear a feature

- Rode `git status`, `git log --oneline <base>..HEAD`, `git diff <base>...HEAD --stat` e `git diff <base>...HEAD`. A base é `main`, `master` ou `develop`; se a feature ainda não foi commitada, use `git diff` + `git diff --cached`. Leia os arquivos modificados e documentos da feature (README, FEATURE.md, issue).
- Cruze o diff com os critérios de aceite do usuário. Sem critérios explícitos, derive-os do diff, do PR ou da issue e avise no relatório final que foram derivados.
- **Cobertura de 100%:** caminhos de erro/validação, campos que aparecem e somem, estados de loading/assíncronos e o caminho feliz até o sucesso persistido.
- **URL do app:** use a que o usuário deu. Senão, detecte o script `dev`/`start`/`serve` no `package.json` e a porta (Vite 5173, Next/CRA 3000, Angular 4200...). Se ainda faltar URL ou login de teste, pergunte **em uma linha objetiva**.

## Passo 3: roteiro único (`.feature-video-studio/tmp/storyboard.json`)

Siga **exatamente** `references/storyboard-schema.md`. Resumo:

- Cenas `intro` → uma ou mais `demo` por critério (cada uma com `criterionId`) → `outro`. Os ids viram nomes de arquivo (`intro`, `ca-01`, `ca-02b`, `outro`).
- Narração em português natural e conversacional, com 10 a 22 palavras por cena. Divida fluxos longos em cenas sequenciais. Nunca leia código, URLs ou símbolos. Bom exemplo: *"Primeiro, vamos testar a validação: ao tentar enviar sem preencher o CPF, o sistema bloqueia o envio e exibe o alerta em vermelho."*
- `changesSummary` traz de 2 a 5 itens curtos tirados do diff real. `voice` padrão: `pt-BR-AntonioNeural`.

## Passo 4: narração gratuita (audio-first)

Rode `node .feature-video-studio/scripts/fv.mjs run tts`. Cada cena deve sair com `(edge-tts)`. Se uma cena sair `(fallback)`, rode `node .feature-video-studio/scripts/fv.mjs run tts --force --only <id>`. Mudou só o texto? Rode `tts` + `sync` de novo, sem regravar.

## Passo 5: execução real dos critérios (Playwright)

1. Garanta que o app responde na `appUrl`. Se não responder, suba o servidor de dev **em segundo plano** na raiz do app (ex.: `npm run dev`) e espere a porta. O script abaixo já espera até 90s.
2. Escreva `.feature-video-studio/tmp/record_feature.ts` com **uma `recordScene` por cena demo e os mesmos ids do storyboard**:

```ts
import { SceneRecorder, waitForHttp } from "../scripts/playwright_helpers";

const APP = "http://localhost:3000"; // appUrl do storyboard

async function main(): Promise<void> {
  if (!(await waitForHttp(APP, 90_000))) throw new Error(`App não respondeu em ${APP}`);
  const rec = new SceneRecorder();
  try {
    // Login de teste (se precisar): feito UMA vez fora da gravação
    // await rec.loginOnce(async (page) => { await page.goto(`${APP}/login`); /* ... */ });

    await rec.recordScene("ca-01", async ({ page }) => {
      await rec.goto(`${APP}/checkout`);
      await rec.humanClick(page.getByRole("button", { name: "Finalizar pedido" }), "Enviar sem CPF");
      const erro = page.getByRole("alert").filter({ hasText: "CPF" });
      await rec.assertVisible(erro, { hasText: "CPF" });              // prova real ANTES de marcar
      await rec.markEvent(erro, "error_shown", "Validação de CPF");
    });

    await rec.recordScene("ca-02", async ({ page }) => {
      await rec.goto(`${APP}/checkout`);
      const outro = page.getByLabel("Entregar em outro endereço");
      await rec.humanClick(outro, "Outro endereço");
      const campo = page.getByLabel("Endereço de entrega");
      await rec.assertVisible(campo);
      await rec.markEvent(campo, "field_appeared", "Campo condicional exibido", 1.3);
      await rec.humanType(campo, "Rua das Flores, 123", "Endereço alternativo");
      await rec.humanClick(outro, "Desmarcar");
      await rec.markEvent(campo, "field_disappeared", "Campo ocultado", 1.0, { boxFrom: page.locator("form") });
    });

    await rec.recordScene("ca-03", async ({ page }) => {
      await rec.goto(`${APP}/checkout`);
      await rec.humanType(page.getByLabel("CPF"), "123.456.789-09", "CPF válido");
      await rec.humanClick(page.getByRole("button", { name: "Finalizar pedido" }), "Finalizar");
      await rec.markEvent(page.getByRole("progressbar"), "loading_start", "Processando", 1.25, { holdMs: 200 });
      const ok = page.getByRole("status").filter({ hasText: "confirmado" });
      await rec.assertVisible(ok, { hasText: "confirmado" });
      await rec.markEvent(ok, "success_shown", "Pedido confirmado");
      await rec.pause(700);
    });
  } finally {
    await rec.close();
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
```

3. Rode `node .feature-video-studio/scripts/fv.mjs run record`.
4. Se um seletor ou assert falhar, abra `.feature-video-studio/tmp/raw/<id>.error.png`, inspecione o DOM real, corrija o script e regrave **só aquela cena**: defina a variável `FV_ONLY=<id>` (no PowerShell: `$env:FV_ONLY="<id>"`) antes do `run record`. Com `FV_HEADED=1`, o navegador fica visível.
5. Para cada evento relevante, marque o que aconteceu: `error_shown`, `field_appeared`, `field_disappeared`, `loading_start`/`loading_end`, `success_shown` ou `highlight`. Cada critério precisa de **pelo menos um evento de prova com boundingBox**.

## Passo 6: sincronização e manifesto

Rode `node .feature-video-studio/scripts/fv.mjs run sync`. Ele converte WebM → MP4 CFR 30fps com o FFmpeg embutido, mede tudo e escreve `src/manifest.json` e `out/feature-demo.srt`. Leia a tabela e **resolva os avisos**:

- *gravação longa demais*: enriqueça a narração ou divida a cena, depois rode `tts` + `sync`.
- *nenhum evento de prova* ou *sem boundingBox*: corrija o script de gravação.
- *critérios sem cena demo*: grave-os. Nunca use `--allow-uncovered` na entrega final.

## Passo 7: revisão do vídeo em código

- Revise `src/manifest.json`: cenas na ordem, `criterionId` corretos e `playbackRate` entre 0.75 e 2.2.
- Rode `node .feature-video-studio/scripts/fv.mjs run typecheck` e corrija qualquer erro antes de renderizar.
- Opcional: abra o preview com `run studio`.

## Passo 8: render e entrega

1. Rode `node .feature-video-studio/scripts/fv.mjs run render`. No fim, ele imprime o caminho e o tamanho do MP4.
2. Valide: arquivo > 50 KB, com vídeo + áudio, e duração igual à soma do manifesto (a tabela do `sync` mostra o total).
3. Responda ao usuário com: caminho completo do MP4 (e do `.srt`), duração total, a lista de critérios comprovados (id → cena → evento de prova), a voz usada e quaisquer avisos ou limitações.

## Quando parar e perguntar

- O app não sobe, exige segredos que você não tem, ou falta login de teste.
- Um critério depende de algo fora do alcance (pagamento real, e-mail, serviço externo). Pergunte se pode simular só aquela chamada (ex.: `page.route`) e diga isso no vídeo e no relatório.
- Um critério falha no app real: relate como bug, com a evidência (`tmp/raw/<id>.error.png`), e não gere vídeo de "validado".
- O doctor pede `install-system`: só rode com a permissão do usuário.

## Checklist final

- [ ] `doctor` com `STATUS: READY` (e o smoke já passou uma vez neste projeto).
- [ ] 100% dos critérios com cena demo, assert real e evento de prova.
- [ ] Narração em pt-BR via edge-tts (`wordsSource: "edge-tts"`), sem APIs pagas.
- [ ] `sync` sem avisos pendentes e `typecheck` limpo.
- [ ] `out/feature-demo.mp4` renderizado e conferido; relatório entregue ao usuário.
