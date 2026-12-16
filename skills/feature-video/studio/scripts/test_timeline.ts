/** Checagem rapida da sincronia fala x tela (npx tsx scripts/test_timeline.ts). */
import assert from "node:assert/strict";
import { buildTimeline, outputTime, phraseCuts, retimeWords, splitNarration } from "./timeline";
import { sourceTimeAt } from "../src/types";

const phrases = splitNarration("Enviando sem CPF, | o alerta aparece. | Pronto.");
const words = ["Enviando", "sem", "CPF,", "o", "alerta", "aparece.", "Pronto."].map((word, i) => ({ word, startMs: i * 500, endMs: i * 500 + 400 }));
const cuts = phraseCuts(phrases, words);
assert.deepEqual(cuts, [1.45, 2.95]);

// acao longa (6s) antes do alerta: a fala espera; alerta curto (0,5s): a tela espera a fala
const tl = buildTimeline({ videoSec: 9, beats: [6, 6.5], cuts, audioSec: 3.4, leadSec: 2 });
const alertAt = outputTime(tl.timeMap, 6);
assert.equal(alertAt, 8);
const w = retimeWords(words, tl.audio);
assert.ok(w[0].startMs / 1000 >= 2, "a fala espera o cartao de capitulo sair");
assert.ok(w[3].startMs / 1000 >= alertAt, "a fala nunca adianta a tela");
assert.ok(w[3].startMs / 1000 - alertAt < 0.3, "e comeca colada nela");
assert.ok(w[6].startMs / 1000 >= outputTime(tl.timeMap, 6.5));
assert.equal(sourceTimeAt(tl.timeMap, 0), 0); // parado durante o cartao
assert.equal(sourceTimeAt(tl.timeMap, 5), 3); // velocidade real
assert.equal(sourceTimeAt(tl.timeMap, 9), 6.5); // parado no alerta ate a fala acabar
assert.equal(sourceTimeAt(tl.timeMap, 99), 9);
assert.ok(w.every((x, i) => i === 0 || x.startMs >= w[i - 1].endMs));
console.log("ok");
