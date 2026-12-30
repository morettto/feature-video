/**
 * facts.ts - o que uma frase afirma e dá para conferir na tela: números, textos entre aspas e nomes próprios.
 * Regra da skill: a voz só diz um valor que está na tela naquele momento. Funções puras.
 */
import type { RecordedStep, Step } from "../src/types";

/** Minúsculas, sem acento, espaços simples. */
export const plain = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

/** A palavra falada é a palavra do nome na tela? Aceita a flexão: "tabelas" para "Tabela", "busco" para "Buscar". */
export const sameWord = (said: string, name: string): boolean =>
  said === name ||
  (name.length > 4 && ((said.length > 4 && said.slice(0, 5) === name.slice(0, 5)) || (/[aei]r$/.test(name) && said.startsWith(name.slice(0, -2)) && said.length <= name.length + 3)));

const NUMBER = /(?<![\p{L}\d])\d+(?:[.,:/-]\d+)*(?![\p{L}\d]*\d)/gu;

/** O que vem antes de um valor negativo: "-50", "-R$ 50,00", "R$ -50,00", "-$50.00". */
const MINUS = /(?<![\p{L}\d)])[-−–](?:(?:(?:R|US?)?\$|€|£)\s?)?$|[$€£]\s?[-−–]\s?$/u;

/** "1.250,90", "1250,9" e "R$ 1.250,90" viram o mesmo valor; data, hora, CPF e versão viram só os algarismos. */
export function numberKey(raw: string): string {
  if (raw.startsWith("-")) return `-${numberKey(raw.slice(1))}`;
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(raw) || /^\d+(,\d+)?$/.test(raw)) {
    const value = raw.replace(/\./g, "").replace(",", ".");
    return /^0\d/.test(value) || value.length > 15 ? value : String(Number(value));
  }
  return raw.replace(/\D/g, "");
}

export interface Facts {
  numbers: string[];
  quotes: string[];
  names: string[];
  /** Quantidades ditas ("2 empresas", "as duas empresas"): valem pela contagem, não pelo algarismo na tela. */
  counts: number[];
}

const COUNT_WORDS: Record<string, number> = { dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10 };
const UNIT = /^(por cento|%|reais|real|centavos?|dias?|horas?|minutos?|segundos?|meses|mes|anos?|km|kg|metros?|vezes|mil|milhao|milhoes|x)\b/;

/** Palavra com inicial maiúscula no meio da frase: nome de menu, botão, pessoa... */
export const NAME = /(?<=[\p{Ll}\d,;:)]\s+)\p{Lu}[\p{L}\d-]{2,}/gu;

export function factsIn(say: string): Facts {
  const facts: Facts = { numbers: [], quotes: [], names: [], counts: [] };
  const quoted = say.replace(/["“”«»]([^"“”«»]+)["“”«»]/g, (_, q: string) => {
    facts.quotes.push(q.trim());
    return " ";
  });
  for (const m of quoted.matchAll(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g)) facts.quotes.push(m[0]); // e-mail: igual ao da tela
  for (const m of quoted.matchAll(NUMBER)) {
    const before = quoted.slice(0, m.index);
    const after = plain(quoted.slice(m.index + m[0].length));
    if (/^\s*[ºª°]/.test(quoted.slice(m.index + m[0].length))) continue; // ordinal: "1º passo"
    const n = Number(numberKey(m[0]));
    if (n >= 1 && n <= 20 && /^\p{L}+s\b/u.test(after) && !UNIT.test(after) && !/[$€£]\s*$/.test(before)) facts.counts.push(n);
    else facts.numbers.push((MINUS.test(before) ? "-" : "") + m[0]);
  }
  for (const m of plain(quoted).matchAll(/\b(dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez)\b(?=\s+\p{L}{3,}s\b)/gu)) facts.counts.push(COUNT_WORDS[m[1]]);
  for (const m of quoted.matchAll(NAME)) facts.names.push(m[0]); // precisa estar escrito na tela
  return facts;
}

/** Fatos da frase que `screen` (texto visível) não confirma. `known` é a contagem já conferida pelo passo. */
export function missing(facts: Facts, screen: string, known: { counts: number[]; ignore: string[] }): string[] {
  const text = plain(screen);
  const words = new Set(text.split(/[^\p{L}\p{N}]+/u));
  const numbers = new Set<string>();
  for (const m of screen.matchAll(NUMBER)) {
    const [before, after] = [screen.slice(Math.max(0, m.index - 8), m.index), screen[m.index + m[0].length]];
    numbers.add(numberKey(m[0]));
    if (MINUS.test(before) || (after === ")" && /\((?:(?:(?:R|US?)?\$|€|£)\s?)?$/.test(before))) numbers.add(numberKey(`-${m[0]}`)); // "(50,00)" é negativo na contabilidade
  }
  const ignore = known.ignore.map(plain);
  const skip = (s: string) => ignore.some((i) => i === plain(s) || i.split(" ").includes(plain(s)));
  const out: string[] = [];
  for (const n of facts.numbers) if (!numbers.has(numberKey(n)) && !skip(n)) out.push(n);
  for (const q of facts.quotes) if (!text.includes(plain(q)) && !skip(q)) out.push(`"${q}"`);
  for (const n of facts.names) if (!plain(n).split("-").every((w) => words.has(w)) && !skip(n)) out.push(n);
  for (const c of facts.counts) if (!known.counts.includes(c) && !numbers.has(String(c)) && !skip(String(c))) out.push(`quantidade ${c}`);
  return [...new Set(out)];
}

/** O que a frase diz e a tela não mostra. O que o passo prova que sumiu (`gone`) também conta como conferido. */
export function unseen(s: Step, r: RecordedStep, ignore: string[] = []): string[] {
  const size = (v: unknown) => (Array.isArray(v) ? v.length : v ? 1 : 0);
  return missing(factsIn(s.say), [r.seen, ...[s.gone ?? []].flat()].join("\n"), { counts: [s.count ?? -1, size(s.has)], ignore });
}
