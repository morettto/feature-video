/** Checagem rapida das partes sem navegador: sincronia, reaproveitamento de cenas e piscadas (npm test). */
import assert from "node:assert/strict";
import { CHECK_H, CHECK_W, FlickerCheck } from "./flicker";
import { splitScenes } from "./playwright_helpers";
import { buildTimeline, envelope, MAX_SILENCE_SEC, narrationProblems, outputTime, phraseCuts, recordingProblems, retimeWords, snapToPause, splitNarration, STEP_HOLD_SEC } from "./timeline";
import type { TimePoint } from "../src/types";

/** Segundo da gravacao exibido no segundo `outSec` da cena. */
function sourceTimeAt(map: TimePoint[], outSec: number): number {
  let src = map[0].src;
  for (let i = 0; i + 1 < map.length; i += 2) if (outSec >= map[i].out) src = Math.min(map[i].src + (outSec - map[i].out), map[i + 1].src);
  return src;
}

const phrases = splitNarration("Enviando sem CPF, | o alerta aparece. | Pronto.");
const words = ["Enviando", "sem", "CPF,", "o", "alerta", "aparece.", "Pronto."].map((word, i) => ({ word, startMs: i * 500, endMs: i * 500 + 400 }));
const cuts = phraseCuts(phrases, words);
assert.deepEqual(cuts.map((c) => c.start), [1.45, 2.95]);

// O ASR diz que "CPF," acaba em 1,4s, mas a voz real so pausa entre 1,62 e 1,78s: o corte vai para a pausa
// (antes cortava em 1,45s, no fim da palavra, que voltava depois da espera).
const sr = 16000;
const pcm = new Float32Array(sr * 4).map((_, i) => (i / sr >= 1.62 && i / sr < 1.78 ? 0.001 : 0.3) * Math.sin(i / 7));
const snapped = phraseCuts(phrases, words, envelope(pcm, sr));
assert.ok(snapped[0].end > 1.61 && snapped[0].start < 1.79 && snapped[0].end <= snapped[0].start, `corte na pausa real: ${JSON.stringify(snapped[0])}`);
// pausa longa (1,3 a 2,3s) e aparada: sobram 0,2s + 0,12s
const longPause = new Float32Array(sr * 4).map((_, i) => (i / sr >= 1.3 && i / sr < 2.3 ? 0.001 : 0.3) * Math.sin(i / 7));
const trimmed = snapToPause(envelope(longPause, sr), 1.8, 1.4, 2.2);
assert.ok(Math.abs(trimmed.end - 1.5) < 0.03 && Math.abs(trimmed.start - 2.18) < 0.03, JSON.stringify(trimmed));

// passo: a tela para com o mouse no alvo enquanto a fala diz onde clicar, e so depois clica
const click = buildTimeline({ videoSec: 5, beats: [1], cuts: [{ end: 1, start: 1 }], audioSec: 2, actions: [3.5] });
const spoken = click.audio[1].atSec + 1;
assert.ok(outputTime(click.timeMap, 3.7) >= spoken, "o clique espera a fala acabar");
assert.ok(outputTime(click.timeMap, 3.7) - outputTime(click.timeMap, 3.5) >= STEP_HOLD_SEC, "alvo destacado antes do clique");
const slow = buildTimeline({ videoSec: 2, beats: [1], cuts: [{ end: 3, start: 3 }], audioSec: 4, actions: [0.4] });
assert.ok(outputTime(slow.timeMap, 0.6) >= slow.audio[0].atSec + 3 - 0.5, "fala longa: o clique so vem quando ela esta terminando");
assert.ok(slow.audio[1].atSec - (slow.audio[0].atSec + 3) >= 0.45, "respiro entre os trechos");

// fala longa (3s) num trecho de 2s com prova em 0,2s (carregando) e sucesso no fim: a tela espera no
// carregamento, nao no sucesso, que so aparece quando a fala do carregamento ja acabou
const hold = buildTimeline({ videoSec: 2, beats: [], cuts: [], audioSec: 3, proofs: [0.2] });
assert.equal(sourceTimeAt(hold.timeMap, 1.5), 0.7, "parado logo depois da prova");
assert.ok(Math.abs(sourceTimeAt(hold.timeMap, hold.durationSec) - 2) < 1e-9);
assert.ok(Math.abs(hold.durationSec - 4.15) < 1e-9);

// acao longa (6s) antes do alerta: a fala espera; alerta curto (0,5s): a tela espera a fala
const tl = buildTimeline({ videoSec: 9, beats: [6, 6.5], cuts, audioSec: 3.4 });
const w = retimeWords(words, tl.audio, phrases);
assert.equal(outputTime(tl.timeMap, 6), 6, "velocidade real");
assert.ok(w[3].startMs / 1000 >= 6 && w[3].startMs / 1000 < 6.3, "a fala comeca colada na tela, nunca antes");
assert.equal(sourceTimeAt(tl.timeMap, 7.5), 6.5, "parado no alerta ate a fala acabar");
assert.equal(sourceTimeAt(tl.timeMap, 99), 9);
// apresentacao do criterio: falada inteira sobre o cartao, com o app parado no inicio
const card = buildTimeline({ videoSec: 9, beats: [6], cuts, audioSec: 3.4, opening: true });
assert.ok(card.startSec >= card.audio[0].atSec + cuts[0].end && sourceTimeAt(card.timeMap, card.startSec) === 0);
assert.ok(card.audio[1].atSec > card.startSec);
const early = retimeWords(words.map((x, i) => (i === 3 ? { ...x, startMs: 1300, endMs: 1420 } : x)), tl.audio, phrases);
assert.ok(early[3].startMs / 1000 >= tl.audio[1].atSec, "palavra com tempo adiantado continua na legenda do trecho dela");
assert.ok(w.every((x, i) => i === 0 || x.startMs >= w[i - 1].endMs));
// narracao ruim e erro de sync: sem "|", trecho sem pontuacao e silencio acima do limite
assert.equal(narrationProblems(splitNarration("Uma frase so."), []).length, 1);
assert.ok(narrationProblems(splitNarration("Sem pontuacao | fim."), []).some((p) => p.includes("sem pontuacao")));
assert.ok(narrationProblems(splitNarration("Primeiro, | fim."), [MAX_SILENCE_SEC + 0.1]).some((p) => p.includes("sem fala")));
assert.equal(narrationProblems(splitNarration("Primeiro, | fim."), [1.2]).length, 0);

// gravacao: beats a menos e prova sem caixa aparecem juntos, logo apos gravar
const meta = { sceneId: "x", frames: 30, urlTimeline: [], beats: [], viewport: { width: 1280, height: 720 } };
assert.equal(recordingProblems("Primeiro, | fim.", meta, [{ timeSec: 1, action: "error_shown", label: "Erro", box: null }]).length, 2);
assert.equal(recordingProblems("Primeiro, | fim.", { ...meta, beats: [1] }, [{ timeSec: 1, action: "error_shown", label: "Erro", box: { x: 0, y: 0, width: 9, height: 9 } }]).length, 0);

const click3 = [1, 2, 3].map((timeSec) => ({ timeSec, action: "click" as const, label: `b${timeSec}`, box: null }));
const proof = { timeSec: 5, action: "error_shown" as const, label: "Erro", box: { x: 0, y: 0, width: 9, height: 9 } };
assert.ok(recordingProblems("Primeiro, | fim.", { ...meta, beats: [4] }, [...click3, proof])[0].includes("3 acoes"), "tres cliques numa fala so");
assert.equal(recordingProblems("Primeiro, | fim.", { ...meta, beats: [1.5] }, [...click3, proof]).length, 0);

// mudar uma cena do script so muda a assinatura dela; ids montados em codigo nao podem ser separados
const script = (b: string, end = "") => `const x = [1];\nrec.recordScenes([\n  ["ca-01", async () => { f([1]); }],\n  ["ca-02", async () => { ${b} }],\n]);${end}`;
const one = splitScenes(script("a()"), ["ca-01", "ca-02"])!;
const two = splitScenes(script("b()"), ["ca-01", "ca-02"])!;
assert.ok(one.scenes["ca-01"] === two.scenes["ca-01"] && one.shared === two.shared && one.scenes["ca-02"] !== two.scenes["ca-02"]);
assert.notEqual(splitScenes(script("a()", "function f() {}"), ["ca-01", "ca-02"])!.shared, one.shared);
assert.equal(splitScenes(script("a()"), ["ca-01", "ca-03"]), null);
assert.equal(splitScenes(script('a("[")'), ["ca-01", "ca-02"])?.scenes["ca-01"] ?? one.scenes["ca-01"], one.scenes["ca-01"]);

// piscada: 2 quadros brancos no meio de tela parada; mudanca que fica nao e piscada
const flick = new FlickerCheck();
for (const v of [10, 10, 10, 200, 200, 10, 10, 90, 90, 90, 90]) flick.push(new Uint8Array(CHECK_W * CHECK_H).fill(v));
assert.deepEqual([...flick.bad].sort(), [3, 4]);
console.log("ok");
