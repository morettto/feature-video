/**
 * Contratos de dados compartilhados entre Python (edge-tts), Playwright e Remotion.
 *
 *   tmp/storyboard.json               -> Storyboard          (escrito pelo agente)
 *   tmp/audio/<sceneId>.json          -> AudioSceneResult    (scripts/generate_tts.py)
 *   tmp/raw/<sceneId>.telemetry.json  -> TelemetryEvent[]    (scripts/playwright_helpers.ts)
 *   tmp/raw/<sceneId>.meta.json       -> SceneRecordingMeta  (scripts/playwright_helpers.ts)
 *   src/manifest.json                 -> RenderManifest      (scripts/build_manifest.ts)
 *
 * Este arquivo tambem concentra o tema visual e o layout (constantes puras), para que
 * scripts Node e componentes Remotion compartilhem exatamente os mesmos numeros.
 */

export type SceneType = "intro" | "demo" | "outro";

export interface AcceptanceCriterion {
  id: string;
  label: string;
}

/* ------------------------------------------------------------------ */
/* Storyboard (tmp/storyboard.json)                                    */
/* ------------------------------------------------------------------ */

export interface StoryboardScene {
  /** Ex.: "intro", "ca-01", "ca-02", "outro". Usado como nome de arquivo: [a-z0-9._-]. */
  id: string;
  type: SceneType;
  title: string;
  /** Vincula a cena a um item do Checklist HUD (acceptanceCriteria[].id). */
  criterionId?: string;
  /** Texto falado em pt-BR natural. Em cenas demo, "|" separa os trechos: cada um espera o rec.beat() correspondente. */
  narration: string;
  /** Acoes que o Playwright executara nesta cena. */
  uiStepsDescription?: string;
  /** Didatica: frase curta do que o espectador deve observar (ex.: "o alerta vermelho abaixo do e-mail"). */
  lookFor?: string;
}

/** Identidade visual opcional do video (cor e nome da marca/produto). */
export interface Brand {
  /** Nome do produto/empresa mostrado na abertura e no encerramento. */
  name?: string;
  /** Cor de destaque em hex (ex.: "#F97316"). Padrao: indigo. */
  accent?: string;
  /** Segunda cor do degrade (opcional). */
  accentSecondary?: string;
}

export interface Storyboard {
  featureTitle: string;
  featureSubtitle: string;
  appUrl: string;
  /** Padrao "pt-BR-AntonioNeural"; opcao feminina "pt-BR-FranciscaNeural". */
  voice: string;
  /** Lista curta das alteracoes reais detectadas no git diff. */
  changesSummary: string[];
  acceptanceCriteria: AcceptanceCriterion[];
  scenes: StoryboardScene[];
  /** Opcional: ajuste fino de velocidade da voz no edge-tts (ex.: "+5%", "-4%"). */
  voiceRate?: string;
  /** Opcional: nome de uma voz clonada (`fv voice`), ou "off" para forcar a voz neural. Sem o campo: padrao do computador. */
  voiceClone?: string | null;
  /** Opcional: cor e nome da marca. */
  brand?: Brand;
}

/* ------------------------------------------------------------------ */
/* Audio (tmp/audio/<sceneId>.json)                                    */
/* ------------------------------------------------------------------ */

export interface WordTiming {
  word: string;
  startMs: number;
  endMs: number;
}

export interface AudioSceneResult {
  sceneId: string;
  audioFile: string;
  durationSec: number;
  words: WordTiming[];
  /** Origem dos timestamps: "edge-tts" (WordBoundary real) ou "fallback" (distribuicao proporcional). */
  wordsSource?: "edge-tts" | "fallback";
  voice?: string;
  /** Hash do texto+voz usado para cache (evita regerar audio igual). */
  textHash?: string;
  /** Nome da voz clonada aplicada (ausente = voz neural do edge-tts). */
  voiceClone?: string;
  cloneKey?: string;
}

/* ------------------------------------------------------------------ */
/* Telemetria de gravacao (tmp/raw/<sceneId>.telemetry.json)           */
/* ------------------------------------------------------------------ */

export type TelemetryAction =
  | "click"
  | "type"
  | "error_shown"
  | "success_shown"
  | "field_appeared"
  | "field_disappeared"
  | "loading_start"
  | "loading_end"
  | "highlight";

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TelemetryEvent {
  /** Segundos desde o inicio da gravacao da cena (no manifest: ja no tempo da cena). */
  timeSec: number;
  action: TelemetryAction;
  /** Texto curto para o badge (ex.: "Validacao de CPF", "Campo condicional exibido"). */
  label: string;
  /** Coordenadas no viewport 1280x720 (deviceScaleFactor 1 = pixels do video). */
  box: BoundingBox | null;
  /** Calculado na gravacao: 1 quando da para ler sem zoom; maior so para letra miuda ou icone pequeno. */
  zoomScale?: number;
  /** Print da tela no momento da prova (tmp/raw/<arquivo>), usado em out/prints. */
  shot?: string;
}

export interface UrlMark {
  timeSec: number;
  url: string;
}

/** Metadados auxiliares da gravacao (tmp/raw/<sceneId>.meta.json). */
export interface SceneRecordingMeta {
  sceneId: string;
  /** Momento (s) em que a primeira pagina terminou de carregar; usado para cortar a tela branca inicial. */
  readyAtSec: number | null;
  /** Duracao de parede da cena, medida no Node. */
  recordedSec: number;
  urlTimeline: UrlMark[];
  /** Instantes (s) de cada rec.beat(): onde comeca cada trecho da fala depois do primeiro. */
  beats?: number[];
  viewport: { width: number; height: number };
}

/** Acoes que "provam" um criterio (marcam o checklist e ganham borda + badge). */
export const PROOF_ACTIONS: readonly TelemetryAction[] = [
  "error_shown",
  "success_shown",
  "field_appeared",
  "field_disappeared",
  "loading_start",
  "loading_end",
  "highlight",
];

/* ------------------------------------------------------------------ */
/* Manifesto de render (src/manifest.json)                             */
/* ------------------------------------------------------------------ */

/** Instante da cena final (out) em que a tela mostra o segundo `src` da gravacao. */
export interface TimePoint {
  out: number;
  src: number;
}

export interface AudioSegment {
  atSec: number;
  fromSec: number;
  toSec: number;
}

/** Segundo da gravacao exibido no segundo `outSec` da cena. */
export function sourceTimeAt(map: TimePoint[], outSec: number): number {
  let src = map[0]?.src ?? 0;
  for (let i = 0; i + 1 < map.length; i += 2) if (outSec >= map[i].out) src = Math.min(map[i].src + (outSec - map[i].out), map[i + 1].src);
  return src;
}

export interface ManifestScene {
  id: string;
  type: SceneType;
  title: string;
  criterionId?: string;
  durationInFrames: number;
  /** Ex.: "assets/audio/ca-01.mp3" (relativo a public/, usar com staticFile). */
  audioPublicPath: string;
  audioDurationSec: number;
  /** Ex.: "assets/clips/ca-01.mp4". Apenas cenas "demo". */
  videoPublicPath?: string;
  videoDurationSec?: number;
  /** Pares inicio/fim: entre eles o app roda em velocidade real; fora deles a tela fica parada. */
  timeMap?: TimePoint[];
  /** Trechos do MP3 e quando cada um toca na cena. */
  audioSegments?: AudioSegment[];
  words: WordTiming[];
  telemetry: TelemetryEvent[];
  /** URLs visitadas (tempo ja ajustado a cena) para a barra do navegador. */
  urlTimeline?: UrlMark[];
  /** Didatica: o que observar nesta cena. */
  lookFor?: string;
  /** Primeira cena do criterio: mostra o cartao de capitulo ("Criterio 2 de 3"). */
  chapter?: { index: number; total: number };
  /** Segundos em que o video do app comeca (depois do cartao de capitulo). */
  videoStartSec?: number;
}

export interface RenderManifest {
  fps: 30;
  width: 1920;
  height: 1080;
  viewportWidth: 1280;
  viewportHeight: 720;
  transitionFrames: 12;
  featureTitle: string;
  featureSubtitle: string;
  changesSummary: string[];
  acceptanceCriteria: AcceptanceCriterion[];
  scenes: ManifestScene[];
  appUrl?: string;
  voice?: string;
  /** Voz clonada usada na narracao (se houver). */
  voiceClone?: string;
  brand?: Brand;
  generatedAt?: string;
}

/** Manifesto vazio (estado "pronto para uso"): o Root mostra uma tela de instrucoes. */
export const EMPTY_MANIFEST: RenderManifest = {
  fps: 30,
  width: 1920,
  height: 1080,
  viewportWidth: 1280,
  viewportHeight: 720,
  transitionFrames: 12,
  featureTitle: "Nenhum video gerado ainda",
  featureSubtitle: "Rode /feature-video (ou npm run smoke) para gerar o manifesto",
  changesSummary: [],
  acceptanceCriteria: [],
  scenes: [],
};

/* ------------------------------------------------------------------ */
/* Helpers puros compartilhados                                        */
/* ------------------------------------------------------------------ */

export interface WordChunk {
  words: WordTiming[];
  startMs: number;
  endMs: number;
}

/**
 * Agrupa palavras em blocos curtos de legenda: no maximo `maxWords` por linha,
 * quebrando tambem em fim de frase e em pausas longas da fala.
 */
export function chunkWords(words: WordTiming[], maxWords = 6, pauseBreakMs = 450): WordChunk[] {
  const chunks: WordChunk[] = [];
  let current: WordTiming[] = [];
  const flush = () => {
    if (current.length === 0) return;
    chunks.push({ words: current, startMs: current[0].startMs, endMs: current[current.length - 1].endMs });
    current = [];
  };
  words.forEach((w, i) => {
    const prev = words[i - 1];
    if (current.length > 0) {
      const prevText = prev ? prev.word : "";
      const sentenceEnd = /[.!?;:…]["')\]]*$/.test(prevText);
      const softBreak = /[,—–]["')\]]*$/.test(prevText) && current.length >= 4;
      const longPause = prev ? w.startMs - prev.endMs > pauseBreakMs : false;
      if (current.length >= maxWords || sentenceEnd || softBreak || longPause) flush();
    }
    current.push(w);
  });
  flush();
  return chunks;
}

/* ------------------------------------------------------------------ */
/* Tema e layout (1920x1080)                                           */
/* ------------------------------------------------------------------ */

export const THEME = {
  bg: "#0B0F19",
  bgElevated: "#111827",
  panel: "rgba(15, 20, 36, 0.82)",
  panelBorder: "rgba(255, 255, 255, 0.09)",
  text: "#F8FAFC",
  textMuted: "#A5B0C2",
  textDim: "#64748B",
  indigo: "#6366F1",
  indigoLight: "#A5B4FC",
  violet: "#8B5CF6",
  emerald: "#10B981",
  emeraldLight: "#34D399",
  red: "#EF4444",
  amber: "#F59E0B",
  fontFamily: '"Inter Variable", Inter, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  monoFamily: '"JetBrains Mono", "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace',
} as const;

/** Duracao (s) do cartao de capitulo no inicio de cada criterio; o video do app comeca depois dele. */
export const CHAPTER_SEC = 2.2;

/** Cor com transparencia (funciona com hex ou qualquer cor CSS). */
export const tint = (color: string, alpha: number): string => `color-mix(in srgb, ${color} ${Math.round(alpha * 100)}%, transparent)`;

const HEX_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** Aplica a cor da marca ao tema (chamado uma vez, antes do render). Cores invalidas sao ignoradas. */
export function applyBrand(brand?: Brand): void {
  const t = THEME as unknown as Record<string, string>;
  if (brand?.accent && HEX_RE.test(brand.accent)) {
    t.indigo = brand.accent;
    t.indigoLight = `color-mix(in srgb, ${brand.accent} 55%, #ffffff)`;
    t.violet = brand.accentSecondary && HEX_RE.test(brand.accentSecondary) ? brand.accentSecondary : `color-mix(in srgb, ${brand.accent} 70%, #8B5CF6)`;
  }
}

export const LAYOUT = {
  canvas: { width: 1920, height: 1080 },
  /** Cabecalho da cena demo (chip do criterio + titulo). */
  header: { x: 56, y: 22, height: 40 },
  /** Moldura do navegador: area de conteudo 16:9 (1408x792 = 1.1x o viewport 1280x720). */
  browser: { x: 56, y: 78, contentWidth: 1408, contentHeight: 792, chromeHeight: 48 },
  /** Painel do checklist, a direita do navegador (nao cobre a UI gravada). */
  hud: { x: 1500, y: 78, width: 364 },
  /** Faixa de legendas abaixo do navegador. */
  captions: { bottom: 30, demoCenterX: 760, demoMaxWidth: 1380, cardMaxWidth: 1500 },
} as const;
