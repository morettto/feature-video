/**
 * Contratos do estúdio. O agente escreve um arquivo só, tmp/roteiro.ts, com um `Video`. O resto é gerado:
 *
 *   tmp/falas.json           -> Line[]        (scripts/check.ts)         o que a voz vai dizer
 *   tmp/audio/falas.json     -> SpeechFile    (scripts/generate_tts.py)  o áudio de cada frase, com o tempo das palavras
 *   tmp/raw/<criterio>.json  -> Recording     (scripts/record.ts)        a tela, com cada ação e prova
 *   tmp/manifest.json        -> Manifest      (scripts/sync.ts)          o vídeo quadro a quadro
 */
import type { BrowserContextOptions, Locator, Page } from "playwright";
import type { Screen } from "../scripts/screen";

/* ------------------------------------------------------------------ */
/* Roteiro (tmp/roteiro.ts), escrito pelo agente                       */
/* ------------------------------------------------------------------ */

export type Text = string | RegExp;

/** Uma frase falada e o que acontece na tela enquanto ela é dita. */
export interface Step {
  /** Frase completa, do jeito que uma pessoa apresentaria. Números em algarismos. */
  say: string;
  /** Ações na tela, só pelos métodos de `t` (t.click, t.type...). O clique cai quando a voz diz o nome do alvo. */
  do?: (t: Screen) => Promise<unknown>;
  /** Prova: o elemento que a frase descreve. Fica destacado enquanto a voz fala dele. */
  show?: (page: Page) => Locator;
  /** O que a prova precisa conter (conferido dentro do elemento, visível na tela). Obrigatório com `show`. */
  has?: Text | Text[];
  /** Quantos elementos `show` precisa encontrar (ex.: linhas da tabela). */
  count?: number;
  /** A prova é um estado que passa logo ("Enviando...", "Carregando..."): o vídeo para nela enquanto a voz fala. */
  brief?: boolean;
  /** Texto que não pode mais estar na tela ("a 215 não aparece mais"). */
  gone?: string | string[];
  /** Etiqueta curta da prova (padrão: o primeiro `has`). */
  label?: string;
  /** Escape: termos da frase que a tela não mostra como texto (gráfico, imagem). Sai no relatório final. */
  offscreen?: string[];
}

/** Entra no sistema numa página à parte. A sessão vale para as gravações. */
export type Login = (page: Page) => Promise<unknown>;

export interface Criterion {
  /** Nome de arquivo: "ca-01". */
  id: string;
  /** Lido em voz alta e mostrado no cartão: "Critério 1: <name>." */
  name: string;
  /** Uma ou duas frases: o que vai ser validado e por qual regra. */
  why: string;
  /** Começa na tela em que o critério anterior terminou, em vez da página inicial. */
  continues?: boolean;
  /** Outro usuário só neste critério (ex.: perfil sem permissão). */
  login?: Login;
  /** Muda algo que os outros critérios usam (parâmetro, permissão): grava sozinho, depois deles. */
  alone?: boolean;
  /** Fora do vídeo, em outra página da mesma sessão: criar dados, voltar configurações. `cleanup` roda mesmo se falhar. */
  prepare?: (page: Page) => Promise<unknown>;
  cleanup?: (page: Page) => Promise<unknown>;
  steps: Step[];
}

export interface Brand {
  name?: string;
  /** Cor de destaque em hex. */
  accent?: string;
}

export interface Video {
  /** Nome da feature: mostrado e lido na abertura. */
  title: string;
  /** Página inicial do app (depois do login). Todo critério parte dela e navega clicando. */
  app: string;
  /** Uma frase cada, mostradas e lidas na abertura. */
  before: string;
  after: string;
  goal: string;
  criteria: Criterion[];
  brand?: Brand;
  /** Login de teste, uma vez, fora do vídeo. Senha sempre em variável de ambiente. */
  login?: Login;
  /** Critérios mexem nos mesmos dados: grava um de cada vez, na ordem. */
  sharedData?: boolean;
  /** Como a voz deve dizer nomes próprios: { "Orbit": "Órbit" }. A legenda não muda. */
  pronounce?: Record<string, string>;
  /** Opções extras do navegador (tema escuro, certificado de teste, fuso). */
  context?: BrowserContextOptions;
}

/* ------------------------------------------------------------------ */
/* Voz                                                                 */
/* ------------------------------------------------------------------ */

export interface Line {
  id: string;
  /** Frases do mesmo grupo são ditas em sequência. */
  group: string;
  text: string;
}

export interface Word {
  word: string;
  startMs: number;
  endMs: number;
}

/** Uma frase falada: o áudio (relativo ao estúdio) e as palavras do roteiro com o instante em que são ditas. */
export interface Speech {
  file: string;
  /** Tamanho do texto falado, com os números por extenso. */
  letters: number;
  words: Word[];
}

/** tmp/audio/falas.json */
export interface SpeechFile {
  voice: string;
  clone: boolean;
  lines: Record<string, Speech>;
}

/* ------------------------------------------------------------------ */
/* Gravação                                                            */
/* ------------------------------------------------------------------ */

/** Em pixels de layout (viewport 1280x720). */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type Pointer = "default" | "pointer" | "text";

/**
 * O que o sistema operacional ou o navegador desenha por cima da página e nenhuma captura de tela enxerga: a lista de
 * um <select>, um alert/confirm/prompt, o aviso de download. O render desenha com os dados reais.
 */
export type Popup =
  | { kind: "list"; box: Box; items: string[]; picked: number }
  | { kind: "dialog"; box: Box; message: string; buttons: string[]; prompt: boolean; typed?: string }
  | { kind: "download"; box: Box; file: string };

export interface Action {
  kind: "click" | "type" | "press" | "hover" | "scroll" | "visit";
  /** Nome do alvo como está escrito na tela. A frase precisa dizer esse nome. */
  label: string;
  box: Box | null;
  /** Onde o mouse para. */
  point: { x: number; y: number } | null;
  pointer: Pointer;
  /** Formato do mouse parado ali depois da ação, com a tela já trocada. */
  rest?: Pointer;
  /** ms da gravação: alvo pronto na tela; mouse em cima dele; a ação começa; o app terminou de reagir. */
  ready: number;
  at: number;
  down: number;
  end: number;
  /** Digitação: ms da última letra e o que foi escrito. */
  typed?: number;
  text?: string;
  /** Aparece com esta ação e some na próxima. */
  popup?: Popup;
}

export interface RecordedStep {
  from: number;
  /** ms em que a tela já mostra tudo o que a frase afirma (conferido). */
  to: number;
  actions: Action[];
  /** Onde está a prova na tela. */
  proof?: Box;
  /** Onde o mouse aponta para a prova sem cobrir texto vizinho. */
  spot?: { x: number; y: number };
  /** ms do quadro em que a prova passageira (brief) estava na tela. */
  brief?: number;
  /** Texto visível durante o passo: é contra ele que a frase é conferida. */
  seen: string;
}

export interface Recording {
  id: string;
  /** Código do critério + app: se não mudou, a gravação é reaproveitada. */
  key: string;
  /** Quando foi gravado. */
  recordedAt: string;
  /** ms em que cada quadro diferente apareceu: tmp/raw/<id>/<n>.jpg. */
  frames: number[];
  /** Endereço da página a partir de cada instante. */
  urls: { at: number; url: string }[];
  steps: RecordedStep[];
}

/* ------------------------------------------------------------------ */
/* Vídeo pronto para montar                                            */
/* ------------------------------------------------------------------ */

/** Um trecho do capítulo, em quadros contados do início dele. */
export interface Span {
  from: number;
  to: number;
}

/** Um capítulo do vídeo. Tudo em quadros (30 por segundo), contados do início do capítulo. */
export interface Chapter {
  id: string;
  kind: "intro" | "criterion" | "outro";
  frames: number;
  /** Quadros de cartão antes de o app aparecer (o capítulo todo, na abertura e no encerramento). */
  card: number;
  /** Quando cada linha do cartão começa a ser lida. */
  cues: number[];
  speech: { line: string; at: number }[];
  captions: (Span & { text: string })[];
  demo?: Demo;
}

/** Um movimento do mouse. `pointer`: o cursor quando ele chega. */
export interface Move extends Span {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  pointer: Pointer;
}

/** O app no vídeo. Quadros contados a partir do fim do cartão. */
export interface Demo {
  /** Quadro gravado (tmp/raw/<id>/<n>.jpg) que aparece em cada quadro do vídeo. */
  source: number[];
  moves: Move[];
  clicks: number[];
  rings: (Span & { box: Box; kind: "target" | "proof" })[];
  popups: (Span & { popup: Popup })[];
  /** Teclas e atalhos. */
  keys: (Span & { label: string })[];
  /** Esperas do app encurtadas, com o tempo que levou de verdade. */
  skips: (Span & { sec: number })[];
  urls: { at: number; url: string }[];
  /** Um por prova: vira o print de evidência. */
  proofs: { at: number; step: number }[];
}

export interface Manifest {
  title: string;
  app: string;
  before: string;
  after: string;
  goal: string;
  brand?: Brand;
  criteria: { id: string; name: string; why: string }[];
  chapters: Chapter[];
  /** Pasta deste vídeo, relativa ao estúdio: out/<feature>. Os arquivos têm o mesmo nome dela. */
  out: string;
  /** O que a frase diz e a tela não mostra como texto (offscreen): vai para o relatório. */
  notes: string[];
  /** Voz usada, quando e em que versão do código: vai para o encerramento e o relatório. */
  voice: string;
  recordedAt: string;
  commit?: string;
}

/* ------------------------------------------------------------------ */
/* Medidas do quadro                                                   */
/* ------------------------------------------------------------------ */

export const FPS = 30;
export const VIEWPORT = { width: 1280, height: 720 } as const;
/** Pixels do vídeo por pixel de layout: a gravação entra no vídeo sem redimensionar. */
export const SCALE = 1.25;

export const LAYOUT = {
  canvas: { width: 1920, height: 1080 },
  app: { x: 0, y: 0, width: VIEWPORT.width * SCALE, height: VIEWPORT.height * SCALE },
  rail: { x: 1600, y: 0, width: 320, height: 1080 },
  captions: { x: 0, y: 900, width: 1600, height: 180 },
} as const;
