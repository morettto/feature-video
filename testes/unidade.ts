/** unidade.ts - as contas do vídeo, sem navegador: fatos da frase, tempo, piscadas, som e trajeto do mouse. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mouseAt } from "../src/frames";
import { dialogPopup } from "../src/popup";
import { FPS, SCALE, type Action, type Criterion, type Recording, type Word } from "../src/types";
import { factsIn, missing, numberKey, sameWord, unseen } from "../scripts/facts";
import { steady } from "../scripts/flicker";
import { AUDIO_HZ, emptyDir, FFMPEG, workersFor } from "../scripts/media";
import { names } from "../scripts/record";
import { IMAGES, JPEG_TO_YUV, lane, mouseExpr } from "../scripts/render";
import { keyName } from "../scripts/screen";
import { prepare } from "../scripts/sync";
import { criterionChapter, frameAt, mention, reaction, type Said } from "../scripts/timeline";
import { outOf } from "../scripts/video";

const test = (name: string, fn: () => void) => {
  try {
    fn();
  } catch (e) {
    console.error(`[unidade] FALHOU: ${name}\n${(e as Error).message}`);
    process.exitCode = 1;
  }
};

/* ---------------- frase x tela ---------------- */

const known = { counts: [], ignore: [] };
test("número igual escrito de outro jeito", () => {
  assert.equal(numberKey("1.250,90"), numberKey("1250,9"));
  assert.equal(numberKey("20/05/2026"), "20052026");
  assert.deepEqual(missing(factsIn("O valor é R$ 1.250,90."), "Total R$ 1.250,90", known), []);
});
test("número que não está na tela", () => {
  assert.deepEqual(missing(factsIn("Aqui estão as operadoras da tabela 215."), "Sucesso! Consulta calculada com sucesso.", known), ["215"]);
  assert.deepEqual(missing(factsIn("A consulta 48217 usa a 215."), "48217 Tabela 214", known), ["215"]);
  assert.deepEqual(missing(factsIn("O valor é R$ 90,00."), "R$ 900,00", known), ["90,00"]);
});
test("sinal do valor", () => {
  for (const screen of ["Saldo -R$ 50,00", "Saldo R$ -50,00", "Saldo (R$ 50,00)", "Saldo −50,00"]) assert.deepEqual(missing(factsIn("O saldo fica em -R$ 50,00."), screen, known), [], screen);
  assert.deepEqual(missing(factsIn("O saldo fica em -R$ 50,00."), "Saldo R$ 50,00", known), ["-50,00"]);
  assert.deepEqual(missing(factsIn("A variação é de -5%."), "Variação 5%", known), ["-5"]);
  assert.deepEqual(missing(factsIn("O saldo fica em -$50.00."), "Balance -$50.00", known), []);
  assert.deepEqual(missing(factsIn("O saldo fica em $50.00."), "Balance $500.00", known), ["50.00"]);
  assert.deepEqual(missing(factsIn("O saldo fica em -$50.00."), "Balance $50.00", known), ["-50.00"]);
  assert.deepEqual(missing(factsIn("O chamado CA-215 e o saldo de R$ 50,00."), "CA-215 R$ 50,00", known), []);
});
test("nome que não está na tela", () => assert.deepEqual(missing(factsIn("A lista traz a Alfa Saúde."), "Beta Vida", known), ["Alfa", "Saúde"]));
test("quantidade vale pela contagem", () => {
  assert.deepEqual(missing(factsIn("A lista tem 3 pedidos."), "Pedido 1 Pedido 2", { counts: [3], ignore: [] }), []);
  assert.deepEqual(missing(factsIn("A lista tem três pedidos."), "Pedido A", known), ["quantidade 3"]);
  assert.deepEqual(missing(factsIn("O lote calculou 1.284 consultas."), "Concluído: 1.284 consultas", known), []);
});
test("palavra do nome na tela, com flexão", () => {
  for (const [a, b] of [["busco", "buscar"], ["tabelas", "tabela"], ["salvo", "salvar"], ["abro", "abrir"], ["envio", "enviar"]]) assert.ok(sameWord(a, b), `${a} / ${b}`);
  for (const [a, b] of [["busca", "salvar"], ["usuario", "usar"], ["edital", "excluir"]]) assert.ok(!sameWord(a, b), `${a} / ${b}`);
});
test("o que sumiu conta como conferido", () => {
  const step = { say: "A tabela 215 não aparece mais.", gone: "215" };
  assert.deepEqual(unseen(step, { from: 0, to: 0, actions: [], seen: "Nenhuma tabela" }), []);
  assert.deepEqual(unseen({ ...step, gone: "216" }, { from: 0, to: 0, actions: [], seen: "Nenhuma tabela" }), ["215"]);
});
test("e-mail dito é o da tela", () => {
  assert.deepEqual(missing(factsIn("O e-mail ana@exemplo.com aparece."), "ana@exemplo.com", known), []);
  assert.deepEqual(missing(factsIn("O e-mail ana@exemplo.com aparece."), "bia@exemplo.com", known), ['"ana@exemplo.com"']);
});
test("texto entre aspas", () => assert.deepEqual(missing(factsIn('Aparece "CPF obrigatório".'), "CPF inválido", known), ['"CPF obrigatório"']));

/* ---------------- tempo ---------------- */

const words = (text: string, msPerWord = 300): Word[] => text.split(" ").map((word, i) => ({ word, startMs: i * msPerWord, endMs: i * msPerWord + msPerWord - 40 }));
const said = (id: string, text: string): Said => ({ id, words: words(text), frames: Math.ceil((words(text).at(-1)!.endMs * FPS) / 1000) });
const action = (a: Partial<Action>): Action => ({ kind: "click", label: "Filtrar", box: { x: 600, y: 300, width: 90, height: 30 }, point: { x: 640, y: 315 }, pointer: "pointer", ready: 0, at: 0, down: 0, end: 0, ...a });

test("o nome do alvo na fala", () => {
  assert.equal(mention(words("Digito 215 no campo Código e clico em Filtrar."), "Filtrar"), Math.round((8 * 300 + 260) * FPS / 1000));
  assert.equal(mention(words("Agora eu continuo."), "Filtrar"), null);
});
test("a reação encurta a tela parada e não perde o último quadro", () => {
  const frames = [0, 100, 3000, 3033, 3066]; // 2,9 s esperando o servidor
  const source = reaction(frames, 50, 3100, 90);
  assert.ok(source.length < 20, `${source.length} quadros`);
  assert.equal(source.at(-1), 4);
});

test("a tecla tem o nome que está no teclado, e a frase precisa dizer esse nome", () => {
  assert.deepEqual(["Enter", "F5", "Escape", "Control+Shift+S", "ArrowDown", " "].map(keyName), ["Enter", "F5", "Esc", "Ctrl+Shift+S", "Seta para baixo", "Espaço"]);
  const diz = (say: string, key: string) => names(say, { label: keyName(key) });
  assert.ok(diz("Aperto Esc, e a janela fecha.", "Escape") && diz("Salvo com Ctrl S.", "Control+S") && diz("Desço com a seta para baixo.", "ArrowDown"));
  assert.ok(!diz("Aperto Escape, e a janela fecha.", "Escape") && !diz("Clico em Filtrar agora.", "Enter"));
});

/** Lista (tela A) -> clique aos 1000 ms -> resultado (tela B) aos 1400 ms -> prova. */
const rec: Recording = {
  id: "ca-01", key: "", recordedAt: "2026-01-01T00:00:00Z", frames: [0, 700, 960, 1400, 1433],
  urls: [{ at: 0, url: "http://x/lista" }, { at: 1400, url: "http://x/resultado" }],
  steps: [
    { from: 0, to: 1700, seen: "", actions: [action({ ready: 500, at: 900, down: 980, end: 1650 })] },
    { from: 1700, to: 1900, seen: "", actions: [], proof: { x: 100, y: 200, width: 800, height: 40 } },
  ],
};
const criterion: Criterion = { id: "ca-01", name: "n", why: "w", steps: [{ say: "Na lista de tabelas, clico em Filtrar para buscar." }, { say: "O resultado aparece na primeira linha da lista." }] };
const lines = [said("ca-01.nome", "Critério 1: nome."), said("ca-01.motivo", "Porque sim."), ...criterion.steps.map((s, k) => said(`ca-01.${k}`, s.say))];
const { chapter, problems } = criterionChapter(criterion, rec, lines);
const demo = chapter.demo!;

test("antes do clique a tela é a de antes, nunca a seguinte", () => {
  assert.equal(demo.clicks.length, 1);
  const before = frameAt(rec.frames, rec.steps[0].actions[0].down);
  demo.source.forEach((s, f) => assert.ok(f > demo.clicks[0] || s <= before, `quadro ${f} já mostra a tela ${s}, e o clique é no ${demo.clicks[0]}`));
  assert.equal(demo.source.at(-1), rec.frames.length - 1);
});
test("o clique cai logo depois de a voz dizer o nome", () => {
  const start = chapter.speech[2].at - chapter.card;
  const spoken = start + mention(lines[2].words, "Filtrar")!;
  assert.ok(Math.abs(demo.clicks[0] - spoken) <= 2, `clique no ${demo.clicks[0]}, nome acaba no ${spoken}`);
});
test("as frases não se atropelam e não deixam silêncio", () => {
  chapter.speech.slice(1).forEach((s, i) => {
    const gap = s.at - (chapter.speech[i].at + lines[i].frames);
    assert.ok(gap >= Math.round(0.3 * FPS) && gap <= 1.5 * FPS, `pausa de ${gap} quadros antes de ${s.line}`);
  });
  assert.deepEqual(problems, []);
});
test("o endereço troca no mesmo quadro que a página", () => {
  const change = demo.urls.find((u) => u.url.endsWith("/resultado"))!.at;
  assert.equal(demo.source[change], 3);
  assert.ok(demo.source[change - 1] < 3);
});
test("a prova fica pelo menos 0,9 s, com a tela certa embaixo", () => {
  const ring = demo.rings.find((r) => r.kind === "proof")!;
  assert.ok(ring.to - ring.from >= 0.9 * FPS);
  assert.ok(demo.source[ring.from] >= 3);
  assert.ok(ring.to <= chapter.frames - chapter.card);
});
test("espera longa depois da frase é avisada", () => {
  const slow = { ...rec, frames: Array.from({ length: 200 }, (_, i) => i * 33), steps: [{ ...rec.steps[0], to: 6500, actions: [0, 1, 2].map((i) => action({ label: "Zebra", ready: 500 + i * 1500, at: 900 + i * 1500, down: 980 + i * 1500, end: 2000 + i * 1500 })) }, { ...rec.steps[1], from: 6500, to: 6590 }] };
  assert.match(criterionChapter({ ...criterion, steps: [{ say: "Vai." }, criterion.steps[1]] }, slow, [lines[0], lines[1], said("ca-01.0", "Vai."), lines[3]]).problems.join(), /silêncio/);
});

test("espera longa que o vídeo encurta é dita na tela, no estado de espera, e o resultado vem depois", () => {
  // clique aos 980 ms, "Processando" aos 1100, resultado aos 6600
  const wait = (end: number, popup?: Action["popup"]): Recording => ({
    ...rec, frames: [0, 700, 960, 1100, end],
    steps: [{ from: 0, to: end + 300, seen: "", actions: [action({ label: "Filtrar", ready: 500, at: 900, down: 980, end, popup })] }, { ...rec.steps[1], from: end + 300, to: end + 400 }],
  });
  const long = criterionChapter(criterion, wait(6600), lines);
  const [skip, ...rest] = long.chapter.demo!.skips;
  assert.deepEqual([skip.sec, rest, long.problems], [5.6, [], []]);
  assert.ok(skip.to - skip.from >= 1.2 * FPS, "dá tempo de ler");
  for (let f = skip.from + 8; f < skip.to; f++) assert.equal(long.chapter.demo!.source[f], 3, `quadro ${f}: o aviso fica sobre a tela de espera`);
  assert.equal(long.chapter.demo!.source[skip.to], 4, "o resultado entra quando o aviso sai");
  assert.deepEqual(criterionChapter(criterion, wait(2800), lines).chapter.demo!.skips, [], "carregamento comum não ganha aviso");
  const asked = criterionChapter(criterion, wait(6600, dialogPopup("confirm", "Confirma?")), lines).chapter.demo!;
  assert.ok(asked.popups[0].from >= asked.skips[0].to, "a janela só aparece depois da espera");
});

test("critério que acaba com o clique mostra a prova sem deixar silêncio", () => {
  const ends: Recording = { ...rec, steps: [{ ...rec.steps[0], proof: rec.steps[1].proof }] };
  const say = "Na lista de tabelas, clico em Filtrar.";
  const { chapter: ch, problems: p } = criterionChapter({ ...criterion, steps: [{ say }] }, ends, [lines[0], lines[1], said("ca-01.0", say)]);
  const ring = ch.demo!.rings.at(-1)!;
  assert.ok(ring.kind === "proof" && ring.to - ring.from >= 0.9 * FPS && ring.to === ch.demo!.source.length, JSON.stringify(ring));
  const quiet = ch.frames - (ch.speech[2].at + said("", say).frames) + ch.speech[0].at; // até a voz do próximo cartão
  assert.ok(quiet <= 2 * FPS, `${quiet} quadros sem fala`);
  assert.deepEqual(p, []);
});

test("a tela para no estado passageiro enquanto a voz fala, e o resto vem depois", () => {
  // clique aos 980 ms, "Enviando..." do quadro 3 (1100 ms) ao 4, "Enviado" no 5 (2600 ms)
  const passing: Recording = {
    ...rec, frames: [0, 700, 960, 1100, 1500, 2600],
    steps: [{ from: 0, to: 2900, seen: "", brief: 1100, proof: { x: 600, y: 300, width: 90, height: 30 }, spot: { x: 640, y: 335 }, actions: [action({ label: "Enviar", ready: 500, at: 900, down: 980, end: 2800 })] }, { ...rec.steps[1], from: 2900, to: 3000 }],
  };
  const steps = [{ say: "Clico em Enviar, e o botão muda para Enviando enquanto o servidor responde." }, criterion.steps[1]];
  const says = [lines[0], lines[1], said("ca-01.0", steps[0].say), lines[3]];
  const { chapter: ch } = criterionChapter({ ...criterion, steps }, passing, says);
  const d = ch.demo!;
  const spoken = ch.speech[2].at - ch.card + says[2].frames;
  const ring = d.rings.find((r) => r.kind === "proof")!;
  assert.equal(d.source[d.proofs[0].at], 3);
  for (let f = ring.from; f < ring.to; f++) assert.equal(d.source[f], 3, `quadro ${f}`);
  assert.ok(ring.to >= spoken, "a frase acaba com o estado ainda na tela");
  assert.equal(d.source[ch.speech[3].at - ch.card], 5, "a frase seguinte já tem a tela pronta");
  const alone = criterionChapter({ ...criterion, steps: [steps[0]] }, { ...passing, steps: [passing.steps[0]] }, says.slice(0, 3)).chapter.demo!;
  const box = alone.rings.find((r) => r.kind === "proof")!;
  for (let f = box.from; f < box.to; f++) assert.equal(alone.source[f], 3, `destaque sobre outra tela no quadro ${f}`);
});
test("o que sumiu também vira print, com a frase já dita", () => {
  const gone = [{ say: "Clico em Filtrar, e a 215 some da lista.", gone: "215" }, criterion.steps[1]];
  const { chapter: ch } = criterionChapter({ ...criterion, steps: gone }, rec, [lines[0], lines[1], said("ca-01.0", gone[0].say), lines[3]]);
  const shot = ch.demo!.proofs.find((p) => p.step === 0)!;
  assert.ok(shot.at < ch.speech[3].at - ch.card);
  assert.equal(ch.demo!.source[shot.at], 4);
});

/* ---------------- piscadas ---------------- */

const flat = (v: number) => new Uint8Array(320 * 180).fill(v);
test("tela que pisca e volta some; mudança de verdade fica", () => {
  const thumbs = [flat(200), flat(40), flat(200), flat(90)];
  const source = [0, 0, 0, 1, 1, 2, 2, 2, 3, 3, 3];
  assert.deepEqual(steady(source, thumbs, () => false), { source: [0, 0, 0, 0, 0, 2, 2, 2, 3, 3, 3], removed: 1 });
  assert.equal(steady(source, thumbs, (f) => f === 1).removed, 0);
});

/* ---------------- som ---------------- */

test("a frase perde o silêncio das pontas e a pausa fora de lugar", () => {
  const ms = (n: number) => Math.round((n * AUDIO_HZ) / 1000);
  const raw = new Int16Array(ms(3000));
  const tone = (from: number, to: number) => { for (let i = ms(from); i < ms(to); i++) raw[i] = 6000 * Math.sin(i / 20); };
  tone(500, 1000); // "abro"
  tone(1900, 2400); // "tabela", depois de 0,9 s travado no meio da frase
  const clip = prepare(raw, [{ word: "abro", startMs: 500, endMs: 1000 }, { word: "tabela", startMs: 1900, endMs: 2400 }]);
  const length = (clip.pcm.length * 1000) / AUDIO_HZ;
  assert.ok(length > 1050 && length < 1260, `${length} ms`);
  assert.ok(clip.words[1].startMs - clip.words[0].endMs <= 160, JSON.stringify(clip.words));
  assert.throws(() => prepare(new Int16Array(ms(500)), []), /mudo/);
});

/* ---------------- mouse ---------------- */

test("o mouse do FFmpeg passa pelos mesmos pontos do desenho", () => {
  const memory: number[] = [];
  const st = (i: number, v: number) => (memory[i] = v);
  const ld = (i: number) => memory[i];
  const clip = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
  const run = (axis: "x" | "y") => new Function("n", "st", "ld", "clip", "sin", "PI", `return ${mouseExpr(demo.moves, axis)}`);
  const [x, y] = [run("x"), run("y")];
  for (let n = 0; n < demo.source.length; n++) {
    const m = mouseAt(demo.moves, n);
    assert.ok(Math.abs(x(n, st, ld, clip, Math.sin, Math.PI) - m.x * SCALE) < 0.6 && Math.abs(y(n, st, ld, clip, Math.sin, Math.PI) - m.y * SCALE) < 0.6, `quadro ${n}`);
  }
});

test("cada feature tem a sua pasta", () => {
  assert.equal(outOf("Tabela de preços por operadora!"), "out/tabela-de-precos-por-operadora");
  assert.equal(outOf("???"), "out/video");
  assert.equal(outOf("Tabela de preços por operadora credenciada"), "out/tabela-de-precos-por-operadora"); // palavra inteira
  assert.equal(outOf("Bloqueio do cálculo de cobranças para os pacientes novos"), "out/bloqueio-do-calculo-de-cobrancas");
  assert.equal(outOf("x".repeat(60)), `out/${"x".repeat(40)}`);
});

test("o trabalho ao mesmo tempo acompanha o computador, sem passar de dois terços dos núcleos", () => {
  const real = os.availableParallelism;
  process.env.FV_FREE_MB = "8000";
  try {
    const at = (threads: number) => {
      os.availableParallelism = () => threads;
      return [workersFor("navegador", 9), workersFor("montagem", 9)];
    };
    assert.deepEqual([2, 4, 6, 8, 12, 24].map(at), [[1, 1], [2, 1], [3, 1], [4, 2], [4, 2], [4, 2]]);
  } finally {
    os.availableParallelism = real;
    delete process.env.FV_FREE_MB;
  }
});

test("pouca memória livre: um navegador por vez", () => {
  process.env.FV_FREE_MB = "-800"; // a voz clonada vai usar mais do que sobra
  assert.equal(workersFor("navegador", 9), 1);
  process.env.FV_FREE_MB = "2000";
  assert.ok(workersFor("navegador", 9) <= 2);
  delete process.env.FV_FREE_MB;
});

test("esvaziar a pasta mantém a própria pasta: apagada e recriada, ela trava o servidor do Vite no Windows", () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fv-vazia-")), "quadros");
  emptyDir(dir); // ainda não existia
  const id = fs.statSync(dir, { bigint: true }).ino;
  fs.mkdirSync(path.join(dir, "sub"));
  for (const f of ["0.jpg", "sub/1.jpg"]) fs.writeFileSync(path.join(dir, f), "x");
  emptyDir(dir);
  assert.deepEqual([fs.readdirSync(dir), fs.statSync(dir, { bigint: true }).ino], [[], id]);
  const source = ["cast", "evidence", "look", "record", "render", "sync"].map((f) => fs.readFileSync(path.join(import.meta.dirname, "..", "scripts", `${f}.ts`), "utf8")).join("\n");
  assert.doesNotMatch(source, /rmSync\((\w+), \{ recursive[^;]*;\s*fs\.mkdirSync\(\1\b/);
});

test("foto de outro tamanho no meio do trecho não trava a montagem nem repete a anterior", () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "fv-tamanho-"));
  const run = (...args: string[]) => spawnSync(FFMPEG, ["-v", "error", "-y", ...args], { cwd, timeout: 20_000, encoding: "utf8" });
  const photos = [["branca", 900], ["preta", 902], ["branca", 900]] as const;
  for (const [name, h] of photos) run("-f", "lavfi", "-i", `color=${name === "preta" ? "black" : "white"}:s=1600x${h}`, "-frames:v", "1", `${name}.jpg`);
  fs.writeFileSync(path.join(cwd, "fotos.txt"), `ffconcat version 1.0\n${photos.map(([name]) => `file '${name}.jpg'\noption framerate ${FPS}\nduration 1\n`).join("")}`);
  const both = `${lane(0, JPEG_TO_YUV, "a")};${lane(1, JPEG_TO_YUV, "b")};[a][b]overlay[tela]`;
  const r = run(...IMAGES, "fotos.txt", ...IMAGES, "fotos.txt", "-filter_complex", both, "-map", "[tela]", "-frames:v", String(4 * FPS), "-f", "framemd5", "-");
  const frames = r.stdout.split("\n").filter((l) => l.startsWith("0,")).map((l) => l.split(",").at(-1));
  const [white, black] = [frames[0], frames[FPS]];
  assert.notEqual(white, black, r.error?.message ?? (r.stderr || "a foto do meio não apareceu"));
  assert.deepEqual(frames, [white, black, white, white].flatMap((f) => Array(FPS).fill(f)));
});

if (!process.exitCode) console.log("[unidade] tudo certo");
