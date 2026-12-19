---
name: feature-video
description: Gera UM vídeo MP4 Full HD narrado em pt-BR, 100% gratuito e local, que comprova em tempo real as alterações de uma feature e TODOS os critérios de aceite rodando na aplicação de verdade (tela sempre cheia sem zoom, cursor, capítulos por critério, checklist, legendas e cor da marca). Narra com a voz que o usuário escolher, inclusive a VOZ DELE, gravada uma vez no navegador e clonada localmente com um modelo leve. Entrega também prints anotados de cada critério. Prepara tudo sozinha. Use quando o usuário pedir /feature-video, "vídeo da feature", "vídeo de demonstração", "vídeo de evidência/homologação", "gravar os critérios de aceite", "vídeo com a minha voz", "trocar a voz", "clonar minha voz", "prints dos critérios" ou quiser provar visualmente uma entrega.
argument-hint: "[feature + critérios de aceite + URL do app (opcional)]"
---

# /feature-video: vídeo de evidência da feature

Pedido do usuário (se vier vazio, use a mensagem que acionou a skill): $ARGUMENTS

**Entrega:** `.feature-video-studio/out/feature-demo.mp4` (1920x1080, 30fps, H.264 CRF 15 + AAC 192k) na raiz do projeto: abertura, um capítulo por critério de aceite gravado no app real e encerramento com todos "Validado". Junto: `out/feature-demo.srt` e `out/prints/` (um print anotado por prova, `index.html` e `prints.md` para o PR).

**Fluxo inteiro:** Passo 1 (perguntar a voz e esperar a escolha) → Passo 2 (ambiente) → Passo 3 (critérios, rápido) → Passo 4 (roteiro + script de gravação) → `run all`. Nada além disso.

## Regras

1. **Gratuito e local.** Vozes prontas: `edge-tts` (pt-BR). Voz do usuário: clonada no próprio PC pela skill, sem login, com motor escolhido pelo hardware (OmniVoice em GPU/CPU forte, Pocket TTS em notebook fraco) e cada cena conferida por reconhecimento de fala. Proibido ElevenLabs, OpenAI TTS ou qualquer API paga.
2. **Isolamento.** Tudo fica em `.feature-video-studio/`. Não instale nada no projeto do usuário e não altere o código do app para "forçar" um critério.
3. **Nada de mockups.** Cada critério roda no app de verdade, com assert real antes do `markEvent`. Critério que falha de verdade = pare e relate o bug com `tmp/raw/<id>.error.png`. Nunca gere vídeo dizendo que ele passou.
4. **Voz só com consentimento.** Clone apenas a voz do próprio usuário ou de quem autorizou. Recuse clonar terceiros (famosos, colegas, clientes) e ofereça uma voz pronta.
5. **A voz é a que o usuário escolheu.** Nunca escreva `voice`/`voiceClone` no storyboard e nunca troque de voz por conta própria. Se a voz escolhida falhar, o `run all` para com erro: resolva ou pergunte, não gere com outra voz.

## Comandos

- `FV` = `scripts/fv.mjs` dentro da pasta desta skill (a pasta deste SKILL.md), por exemplo `~/.claude/skills/feature-video/scripts/fv.mjs`.
- `FVS` = `.feature-video-studio/scripts/fv.mjs` (existe depois do primeiro `go`).
- Rode tudo a partir da raiz do repositório do app. Funciona igual em Windows, Linux e macOS.

## Passo 1: voz (sempre primeiro, e esperar a resposta)

Antes de qualquer outra coisa (nada de setup, git ou roteiro antes da escolha):

1. Rode `node "<FV>" voice status --json`. Ele devolve `current`/`label` (a voz usada da última vez), `clones` (vozes gravadas pelo usuário) e `builtins` (vozes prontas).
2. **Pergunte ao usuário qual voz usar** (use a ferramenta de pergunta se houver) e **espere a resposta**. Opções, nesta ordem:
   - uma por voz gravada em `clones` ("Minha voz 'moretto'"), marcando a usada da última vez como recomendada;
   - **"Gravar uma voz nova (~30 s)"**;
   - **"Antonio (masculina)"** e **"Francisca (feminina)"** (e as demais de `builtins` se o usuário pedir outras).
3. Aplique a escolha:
   - Voz gravada ou pronta: `node "<FV>" voice use <nome|antonio|francisca>`.
   - "Gravar uma voz nova": rode `node "<FV>" voice record` em segundo plano. Ele abre o estúdio de voz no navegador e imprime `VOICE_URL: http://localhost:...`; mande a URL em uma linha ("Abri o estúdio de voz: leia o texto da tela e clique em Salvar e usar esta voz; depois, em Pronto"). Na primeira vez a página instala sozinha o motor de voz certo para o hardware (sem conta nem login). **Espere o comando terminar** (o usuário clica em "Pronto") e confira `voice status --json` (`chosen: true`, voz nova em `current`).
4. Confirme em uma linha a voz escolhida e só então siga para o Passo 2.

- Trocar de voz depois: `node "<FV>" voice` (mesmo estúdio) ou `voice use <nome>`.
- Arquivo de áudio fornecido pelo usuário: confirme que a voz é dele (ou autorizada) e rode `node "<FV>" voice clone "<arquivo>" --name <nome> --consent`.

## Passo 2: ambiente

Rode `node "<FV>" go`. Ele prepara o que faltar (só a primeira execução no projeto demora: npm, Chromium, edge-tts) e termina com `ESTUDIO PRONTO` ou com o próximo passo:

- `STATUS: NEEDS_SYSTEM`: falta algo do sistema (Python, bibliotecas do Chromium no Linux). Peça permissão em uma linha e rode `node "<FV>" install-system python` (ou `chromium-deps`), depois `go` de novo.
- `STATUS: NEEDS_VOICE`: volte ao Passo 1.
- Sem `node`: peça para instalar o Node.js 20+ (https://nodejs.org).

## Passo 3: critérios de aceite (rápido, sem varrer o repositório)

Pare na primeira fonte que trouxer os critérios:

1. A mensagem do usuário.
2. O PR/issue da branch: `gh pr view --json title,body` (se houver `gh` e PR).
3. Commits e arquivos da branch: `git log --oneline <base>..HEAD` e `git diff <base>...HEAD --stat` (base `main`, `master` ou `develop`; sem commits, `git status`). Derive os critérios daí e avise no relatório que foram derivados.

Leia **só** os arquivos de tela necessários para escrever os seletores (rotas, componentes alterados). Não leia o diff inteiro nem documentação geral. Cubra: validações/erros, campos que aparecem e somem, loading e o caminho feliz até o sucesso.

**URL do app:** a que o usuário deu; senão o script `dev`/`start` do `package.json` e a porta padrão (Vite 5173, Next/CRA 3000, Angular 4200). O `run all` sobe o app local sozinho se estiver parado. Falta URL ou login de teste: pergunte em uma linha.

## Passo 4: roteiro e gravação (dois arquivos)

**`.feature-video-studio/tmp/storyboard.json`**, no formato de `references/storyboard-schema.md`:
- Cenas `intro` → uma ou mais `demo` por critério (com `criterionId`) → `outro`. Ids viram nomes de arquivo (`intro`, `ca-01`, `ca-02b`, `outro`).
- Narração natural em pt-BR, 10 a 25 palavras por cena (máximo duro 30: o `run tts` recusa acima disso), sem ler código, URLs ou símbolos. A primeira cena de cada critério apresenta o critério.
- **Fala amarrada à tela (obrigatório):** em toda cena demo, separe a narração em pelo menos dois trechos com `|`, cada trecho sempre depois de pontuação (vírgula, ponto, dois-pontos...). Cada `|` corresponde a um `await rec.beat()` na gravação, na mesma ordem: o trecho só começa quando a tela chega ali. Ex.: `"Primeiro, tentamos finalizar o pedido sem informar o CPF: | o sistema bloqueia, com o alerta em vermelho."`. O trecho de uma ação longa (preencher formulário, calcular) precisa de fala à altura: conte ~2,5 palavras por segundo de tela (digitar 25 letras leva ~2s) e quebre em mais trechos com `|` + `rec.beat()` se precisar. O `sync` FALHA se algum trecho ficar mais de 2s sem fala, se faltar pontuação antes do `|` ou se a cena não tiver `|`.
- **Fale como quem apresenta, enquanto faz:** "agora eu abro a opção Destinatário, | troco a inscrição | e salvo.", não "Pela opção Destinatário, informa-se a inscrição.". O trecho que anuncia um clique tem o `rec.beat()` ANTES do `humanClick`; nunca descreva como futuro algo que já está na tela. O `run tts` e o `run all` validam o storyboard em segundos (palavras, `|`, pontuação, critérios cobertos) e param antes de gastar tempo.
- Toda cena demo com `lookFor` curto ("o alerta vermelho abaixo do e-mail"). `changesSummary`: 2 a 5 itens do diff. Cor clara no app (tema/CSS)? Preencha `brand: { "name", "accent" }`.

**Assim que salvar o storyboard, comece a narração em segundo plano**: `node .feature-video-studio/scripts/fv.mjs run tts` (não espere). A voz é a etapa mais longa em PC sem placa de vídeo e só depende do roteiro: ela anda enquanto você escreve o script de gravação. O `run all` espera essa narração terminar e reaproveita tudo, sem gerar duas vezes. Se você mudar uma fala depois, só ela é refeita.

**`.feature-video-studio/tmp/record_feature.ts`**, uma entrada em `recordScenes` por cena demo, com os mesmos ids (grava até 4 cenas em paralelo; use `{ page, rec }` do callback, nunca o `rec` de fora):

```ts
import { SceneRecorder, waitForHttp } from "../scripts/playwright_helpers";

const APP = "http://localhost:3000"; // appUrl do storyboard

async function main(): Promise<void> {
  if (!(await waitForHttp(APP, 90_000))) throw new Error(`App não respondeu em ${APP}`);
  const rec = new SceneRecorder();
  try {
    // Login de teste (se precisar), feito UMA vez fora da gravação:
    // await rec.loginOnce(async (page) => { await page.goto(`${APP}/login`); /* ... */ });

    await rec.recordScenes([
      ["ca-01", async ({ page, rec }) => {
        await rec.goto(`${APP}/checkout`);
        await rec.humanClick(page.getByRole("button", { name: "Finalizar pedido" }), "Enviar sem CPF");
        const erro = page.getByRole("alert").filter({ hasText: "CPF" });
        await rec.assertVisible(erro, { hasText: "CPF" }); // prova real ANTES de marcar
        await rec.beat(); // o resultado já está na tela: começa o trecho depois do "|"
        await rec.markEvent(erro, "error_shown", "Validação de CPF");
      }],
      ["ca-02", async ({ page, rec }) => {
        await rec.goto(`${APP}/checkout`);
        const outro = page.getByLabel("Entregar em outro endereço");
        await rec.humanClick(outro, "Outro endereço");
        const campo = page.getByLabel("Endereço de entrega");
        await rec.assertVisible(campo);
        await rec.beat();
        await rec.markEvent(campo, "field_appeared", "Campo condicional exibido");
        await rec.humanType(campo, "Rua das Flores, 123", "Endereço alternativo");
        await rec.beat(); // "desmarcando...": antes da ação que o trecho descreve
        await rec.humanClick(outro, "Desmarcar");
        await rec.markEvent(campo, "field_disappeared", "Campo ocultado", undefined, { boxFrom: page.locator("form") });
      }],
      ["ca-03", async ({ page, rec }) => {
        await rec.goto(`${APP}/checkout`);
        await rec.humanType(page.getByLabel("CPF"), "123.456.789-09", "CPF válido");
        await rec.humanClick(page.getByRole("button", { name: "Finalizar pedido" }), "Finalizar");
        await rec.beat();
        await rec.markEvent(page.getByRole("progressbar"), "loading_start", "Processando");
        const ok = page.getByRole("status").filter({ hasText: "confirmado" });
        await rec.assertVisible(ok, { hasText: "confirmado" });
        await rec.beat();
        await rec.markEvent(ok, "success_shown", "Pedido confirmado");
      }],
    ]);
  } finally {
    await rec.close();
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
```

Cenas que dependem de dados criados por outra cena no servidor (ex.: editar o registro que a cena anterior cadastrou) são a exceção: grave-as com `rec.recordScene(id, fn)` em sequência, ou grave com `rec.recordScene(id, fn)` uma após a outra. `FV_RECORD_WORKERS=1` desliga o paralelismo.

Eventos: `error_shown`, `field_appeared`, `field_disappeared`, `loading_start`/`loading_end`, `success_shown`, `highlight`. Cada critério precisa de pelo menos um evento de prova com elemento visível (vira destaque no vídeo e print). Para gravar o Passo 4, não é preciso mexer em `src/` nem ler outras skills.

**Velocidade (já automática, não mexa):** `run tts` fala na sua voz em paralelo com a gravação (passos adaptativos 10→14→16 conferidos pelo Whisper na GPU); `run all` grava as cenas demo em até 4 navegadores ao mesmo tempo e renderiza com o render rápido (FFmpeg + camadas PNG; usa o FFmpeg completo do sistema se existir, senão cai no Remotion). Em PC com GPU NVIDIA o Whisper vai para a GPU sozinho.

**Ritmo e câmera (já automáticos, não mexa):**
- Mouse, clique e digitação têm ritmo de gente. Tela parada (espera, servidor respondendo) é encurtada sozinha, então não use `rec.pause()` nem `holdMs` para "dar tempo": se a fala precisar, a tela espera no resultado que ela descreve.
- **Câmera fixa, tela sempre inteira (sem zoom):** o gravador não aproxima nunca; `zoomScale` é ignorado (mesmo se você passar). A prova aparece com borda colorida + badge no elemento, sem mexer no enquadramento.
- Carregamento de página (tela branca, esqueleto) sai sozinho do vídeo. Navegue e aja sempre pelos métodos do `rec`.
- Preparação que não interessa a quem assiste (encher o carrinho, recriar dados, devolver cenário, cálculo demorado), inclusive logo depois do `goto`: `await rec.offCamera(async () => { ... })`. Não narre o que está fora do vídeo.

## Passo 5: gerar

`node .feature-video-studio/scripts/fv.mjs run all`

Termina a narração (se já começou no Passo 4, só espera) **e** grava ao mesmo tempo, depois prints → sincronização → render Full HD → conferência de todos os quadros (se algum piscar, renderiza de novo em modo seguro), e termina com `VIDEO PRONTO`. Para na primeira etapa com problema dizendo o que corrigir; o que já deu certo fica em cache.

- Seletor/assert falhou: veja `tmp/raw/<id>.error.png`, corrija o script e regrave só a cena (`FV_ONLY=<id>`; no PowerShell `$env:FV_ONLY="<id>"`) com `run record`, depois `run all`. `FV_HEADED=1` mostra o navegador.
- **O `sync` é rígido: qualquer problema abaixo FALHA e não gera vídeo.** Corrija e rode `run all` de novo (o que já deu certo fica em cache):
  - *N trechos e M rec.beat()* → acerte a quantidade (um `rec.beat()` por `|`) e regrave a cena (`run record`);
  - *tela sem fala (mais de 2s)* → fale mais naquele trecho (quebre em mais `|` + `rec.beat()`) ou tire a preparação com `rec.offCamera()`;
  - *acaba sem pontuação* → ponha o `|` depois de vírgula/ponto;
  - *sem `|`* → divida a narração em trechos;
  - *sem evento de prova* ou *sem boundingBox* → corrija o script (`assertVisible` + `markEvent` no elemento real) e regrave;
  - *critérios sem cena demo* → grave-os (nunca `--allow-uncovered` na entrega).
- Erro do `tts` com lista logo no começo: é o storyboard (mais de 30 palavras numa cena, trecho sem pontuação, critério sem cena etc.). Corrija antes de gravar.
- Mudou só o texto: `run all` de novo (só o áudio da cena alterada é refeito).
- Render rápido muito mais lento que o normal: falta FFmpeg completo no `PATH` (com `overlay`/`alphamerge`/`loop`); o `run render` cai no Remotion sozinho. Para forçar o Remotion: `FV_RENDER_ENGINE=remotion`.
- Editou algo em `src/`: rode `run typecheck` antes.

**Antes de entregar, assista por amostragem:** extraia um quadro logo depois do início de cada trecho (tempos em `out/feature-demo.srt`) e confirme que a tela já mostra o que a fala diz.

**Responda ao usuário** com: caminho do MP4 (e do `.srt` e de `out/prints`), duração, critérios comprovados (id → cena → evento), a voz usada e avisos.

## Quando parar e perguntar

- O app não sobe, exige segredos ou falta login de teste.
- Um critério depende de algo externo (pagamento real, e-mail): pergunte se pode simular só aquela chamada (`page.route`) e diga isso no vídeo.
- Um critério falha no app real: relate como bug, sem vídeo de "validado".
- `install-system` só com permissão do usuário.
