/** Checagem rapida da sincronia fala x tela (npx tsx scripts/test_timeline.ts). */
import assert from "node:assert/strict";
import { buildTimeline, envelope, MAX_SILENCE_SEC, narrationProblems, outputTime, phraseCuts, retimeWords, snapToPause, splitNarration } from "./timeline";
import { sourceTimeAt } from "../src/types";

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

// fala de clique termina junto com o clique (mouse chega em 3s), nao antes, com o mouse andando mudo
const click = buildTimeline({ videoSec: 5, beats: [1], cuts: [{ end: 1, start: 1 }], audioSec: 2, leadSec: 0, clicks: [3.5] });
assert.ok(Math.abs(click.audio[1].atSec + 1 - (3.5 + 0.3)) < 1e-9, "a fala do trecho termina 0,3s depois do mouse chegar");

// fala longa (3s) num trecho de 2s com prova em 0,2s (carregando) e sucesso no fim: a tela espera no
// carregamento, nao no sucesso, que so aparece quando a fala do carregamento ja acabou
const hold = buildTimeline({ videoSec: 2, beats: [], cuts: [], audioSec: 3, leadSec: 0, proofs: [0.2] });
assert.equal(sourceTimeAt(hold.timeMap, 1.5), 0.7, "parado logo depois da prova");
assert.ok(Math.abs(sourceTimeAt(hold.timeMap, hold.durationSec) - 2) < 1e-9);
assert.ok(Math.abs(hold.durationSec - 3.5) < 1e-9);

// acao longa (6s) antes do alerta: a fala espera; alerta curto (0,5s): a tela espera a fala
const tl = buildTimeline({ videoSec: 9, beats: [6, 6.5], cuts, audioSec: 3.4, leadSec: 2 });
const alertAt = outputTime(tl.timeMap, 6);
assert.equal(alertAt, 8);
const w = retimeWords(words, tl.audio);
assert.ok(w[0].startMs / 1000 >= 1.1 && w[0].startMs / 1000 < 2, "a fala entra enquanto o cartao sai");
assert.ok(w[3].startMs / 1000 >= alertAt, "a fala nunca adianta a tela");
assert.ok(w[3].startMs / 1000 - alertAt < 0.3, "e comeca colada nela");
assert.ok(w[6].startMs / 1000 >= outputTime(tl.timeMap, 6.5));
assert.equal(sourceTimeAt(tl.timeMap, 0), 0); // parado durante o cartao
assert.equal(sourceTimeAt(tl.timeMap, 5), 3); // velocidade real
assert.equal(sourceTimeAt(tl.timeMap, 9), 6.5); // parado no alerta ate a fala acabar
assert.equal(sourceTimeAt(tl.timeMap, 99), 9);
assert.ok(w.every((x, i) => i === 0 || x.startMs >= w[i - 1].endMs));
// narracao ruim e erro de sync: sem "|", trecho sem pontuacao e silencio acima do limite
assert.equal(narrationProblems(splitNarration("Uma frase so."), []).length, 1);
assert.ok(narrationProblems(splitNarration("Sem pontuacao | fim."), []).some((p) => p.includes("sem pontuacao")));
assert.ok(narrationProblems(splitNarration("Primeiro, | fim."), [MAX_SILENCE_SEC + 0.1]).some((p) => p.includes("sem fala")));
assert.equal(narrationProblems(splitNarration("Primeiro, | fim."), [1.2]).length, 0);
console.log("ok");
