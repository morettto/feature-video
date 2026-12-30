/**
 * check.ts - lê o roteiro antes de gastar tempo com voz e gravação. Tudo que dá para saber só pelo texto falha aqui,
 * de uma vez, em segundos. Se passar, escreve tmp/falas.json (o que a voz vai dizer).
 */
import fs from "node:fs";
import path from "node:path";
import type { Video } from "../src/types";
import { NAME, plain } from "./facts";
import { lines, loadVideo, TMP } from "./video";

/** Limites que cabem nos cartões e na faixa de legenda sem cortar nem encolher demais. */
export const LIMITS = { title: 90, before: 170, after: 170, goal: 150, name: 90, why: 230, say: 150 } as const;

/** Verbos que afirmam um resultado do sistema (3ª pessoa): só valem com a prova na tela. */
const RESULT = /\b(aparecem?|mostram?|exibem?|listam?|trazem|traz|avisam?|informam?|bloqueiam?|impedem?|recusam?|passam? a|voltam? a|mudam?|somem|some|desaparecem?|atualizam?|calculam?|gravam?|registram?|ficam?|continuam?|permanecem?|vencem?|usam?|valem?|recebem?)\b/;
const LONG_NUMBER = /\b(onze|doze|treze|catorze|quatorze|quinze|dezesseis|dezessete|dezoito|dezenove|vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa|cem|cento|duzent[oa]s|trezent[oa]s|quatrocent[oa]s|quinhent[oa]s|seiscent[oa]s|setecent[oa]s|oitocent[oa]s|novecent[oa]s)\b|(?<!\d )\b(mil|milhao|milhoes|bilhao|bilhoes)\b/;

/** Só pode ser o formato americano: "1,250.90", "$12,500", "12/30/2026", "3:45 PM". */
const AMERICAN = /\d,\d{3}\.\d|(?<!R)[$€£]\s?\d{1,3},\d{3}(?!\d|[.,]\d)|\b(?:0?[1-9]|1[0-2])\/(?:1[3-9]|2\d|3[01])\/(?:19|20)\d\d\b|\d\s?[AP]M\b/;
/** Só pode ser o formato brasileiro: "12,5", "99,90", "30/12/2026". */
const BRAZILIAN = /\d,\d{1,2}(?!\d)|\b(?:1[3-9]|2\d|3[01])\/(?:0?[1-9]|1[0-2])\/(?:19|20)\d\d\b/;
/** "1,234" é mil duzentos e trinta e quatro em inglês e um vírgula 234 em português; "05/06/2026" troca o dia com o mês. */
const EITHER = /(?<![\d.,]|\d-|[$€£]\s?)[1-9]\d{0,2},\d{3}(?!\d|[.,]\d)/;
const EITHER_DATE = /(?<![\d/])(?:0?[1-9]|1[0-2])\/(?:0?[1-9]|1[0-2])\/(?:19|20)\d\d\b/;

export function problemsOf(v: Video): string[] {
  const out: string[] = [];
  const texts: string[] = [];
  const text = (where: string, value: unknown, max: number) => {
    if (typeof value !== "string" || !value.trim()) return void out.push(`${where}: falta o texto`);
    texts.push(value);
    if (value.length > max) out.push(`${where}: ${value.length} letras, cabem ${max}. Encurte`);
    if (/[|*_`#<>{}\[\]]/.test(value)) out.push(`${where}: tire os símbolos (| * _ \` # < > { } [ ]); a frase é lida em voz alta do jeito que está`);
  };
  text("title", v.title, LIMITS.title);
  text("before", v.before, LIMITS.before);
  text("after", v.after, LIMITS.after);
  text("goal", v.goal, LIMITS.goal);
  for (const [field, label] of [["before", "antes"], ["after", "agora"], ["goal", "(o )?objetivo"]] as const)
    if (new RegExp(`^${label}\\b`, "i").test(plain(v[field] ?? ""))) out.push(`${field}: a voz já diz "${label.replace("(o )?", "")[0].toUpperCase()}${label.replace("(o )?", "").slice(1)}:" antes; comece direto pelo conteúdo`);
  if (!/^(https?|file):\/\//.test(v.app ?? "")) out.push(`app: precisa ser o endereço da página inicial (http://...), veio "${v.app}"`);
  if ([v.login, ...v.criteria.map((c) => c.login)].some((f) => /(senha|password|passwd|pwd)[^;]*\.(fill|type|pressSequentially)\(\s*(["'`])[^"'`$]+\3/i.test(String(f)))) out.push("login: senha escrita no roteiro; leia de variável de ambiente (process.env.APP_SENHA)");
  if (v.brand?.accent && !/^#[0-9a-f]{6}$/i.test(v.brand.accent)) out.push(`brand.accent: use hex de 6 dígitos ("#0F6CBD")`);
  if (!v.criteria.length) out.push("criteria: o vídeo precisa de pelo menos um critério");

  const ids = new Set<string>();
  v.criteria.forEach((c, i) => {
    const id = c.id ?? `criteria[${i}]`;
    if (!/^[a-z0-9][a-z0-9-]*$/.test(c.id ?? "")) out.push(`${id}: o id vira nome de arquivo, use letras minúsculas, números e hífen ("ca-01")`);
    if (["intro", "outro"].includes(c.id) || ids.has(c.id)) out.push(`${id}: id repetido ou reservado`);
    ids.add(c.id);
    text(`${id}.name`, c.name, LIMITS.name);
    text(`${id}.why`, c.why, LIMITS.why);
    if (/^\s*(crit[eé]rio|ca|cen[aá]rio)\b[\s\d:.-]*/i.test(c.name ?? "")) out.push(`${id}.name: escreva só o nome; a voz já diz "Critério ${i + 1}:" antes`);
    if (c.continues && i === 0) out.push(`${id}: continues precisa de um critério antes`);
    if (c.continues && c.login) out.push(`${id}: um critério que continua o anterior usa o mesmo login; tire continues ou login`);
    if (!c.steps?.length) return void out.push(`${id}: sem passos`);
    if (!c.steps.some((s) => s.show || s.gone)) out.push(`${id}: nenhum passo prova o critério; use show (com has) ou gone`);
    const last = c.steps[c.steps.length - 1];
    if (!last.show && !last.gone) out.push(`${id}: o último passo precisa mostrar o resultado (show ou gone)`);
    const said = new Set<string>();
    c.steps.forEach((s, k) => {
      const where = `${id}, passo ${k + 1}`;
      text(where, s.say, LIMITS.say);
      if (typeof s.say !== "string") return;
      const words = s.say.trim().split(/\s+/).length;
      if (words < 3) out.push(`${where}: "${s.say}" é curta demais; escreva uma frase completa`);
      if (!s.do && !s.show && !s.gone) out.push(`${where}: nada acontece na tela; use do, show ou gone`);
      if (s.show && s.has === undefined && s.count === undefined) out.push(`${where}: show precisa de has (o texto que a prova contém) ou count`);
      if (!s.show && (s.has !== undefined || s.count !== undefined)) out.push(`${where}: has e count só valem com show`);
      if (s.brief && !(s.do && s.show)) out.push(`${where}: brief precisa, no mesmo passo, da ação que provoca o estado (do) e da prova dele (show com has)`);
      const folded = plain(s.say);
      const claim = plain(s.say.replace(NAME, " ")).match(RESULT); // em "escolho Vale Sul", "Vale" é nome, e não verbo
      if (claim && !s.show && !s.gone) out.push(`${where}: a frase afirma um resultado ("${claim[0]}"), então precisa da prova: show com has, ou gone`);
      const long = folded.match(LONG_NUMBER);
      if (long) out.push(`${where}: escreva o número em algarismos ("${long[0]}"); a voz lê certo e a tela é conferida`);
      if (said.has(folded)) out.push(`${where}: frase repetida no mesmo critério; diga de outro jeito ("Volto ao menu...")`);
      said.add(folded);
    });
  });
  if (!v.context?.locale) {
    const find = (what: RegExp) => texts.map((t) => what.exec(t)?.[0]).find(Boolean);
    const american = find(AMERICAN);
    const doubt = (american || !find(BRAZILIAN)) && (find(EITHER) ?? (american && find(EITHER_DATE)));
    if (doubt) out.push(`"${doubt}" é um valor em inglês e outro em português. Diga no roteiro como o app escreve: context: { locale: "en-US" } ou context: { locale: "pt-BR" }`);
  }
  return out;
}

if (require.main === module) {
  loadVideo()
    .then((v) => {
      const problems = problemsOf(v);
      if (problems.length) {
        console.error(`[roteiro] ${problems.length} problema(s) em tmp/roteiro.ts:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
        process.exit(1);
      }
      const all = lines(v);
      // App em inglês: o reconhecedor que confere a voz clonada escreve "Mark as paid" como soa em português. As palavras
      // que o roteiro usa para achar os elementos são rótulos da tela, e a grafia delas não conta como erro de fala.
      const code = v.criteria.flatMap((c) => c.steps.map((s) => `${s.do} ${s.show} ${s.has} ${s.gone}`)).join(" ");
      const names = /^en/i.test(v.context?.locale ?? "") ? [...new Set(code.match(/\p{L}+/gu))] : undefined;
      fs.writeFileSync(path.join(TMP, "falas.json"), JSON.stringify({ app: v.app, locale: v.context?.locale, names, pronounce: v.pronounce ?? {}, lines: all }, null, 1));
      const letters = all.reduce((n, l) => n + l.text.length, 0);
      console.log(`[roteiro] ${v.criteria.length} critério(s), ${all.length} frases, vídeo de ~${Math.round((letters / 14.5 + all.length * 0.45) / 6) / 10} min`);
    })
    .catch((e) => {
      console.error(`[roteiro] ERRO: ${e instanceof Error ? e.message : e}`);
      process.exit(1);
    });
}
