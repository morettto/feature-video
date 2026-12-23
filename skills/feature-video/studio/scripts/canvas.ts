/** canvas.ts - desenha HTML em PNG no Chromium. Estado igual não é desenhado duas vezes, nem entre execuções. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Browser, CDPSession, Page } from "playwright";
import { BODY, CANVAS, criterionCard, FONT, introCard, outroCard, RAIL, rail, styles } from "../src/frames";
import type { Manifest, Video } from "../src/types";
import { launch } from "./browser";
import { limiter, sleep } from "./media";
import { STUDIO, TMP } from "./video";

const DIR = path.join(TMP, "quadros");
const FONT_FILE = path.join(STUDIO, "assets", "hanken-grotesk.woff2");

/** A fonte embutida: a página não depende de internet nem do que está instalado no computador. */
export const fontFace = () => `@font-face{font-family:"${FONT}";font-weight:100 900;src:url(data:font/woff2;base64,${fs.readFileSync(FONT_FILE).toString("base64")}) format("woff2")}`;

interface Sheet { browser: Browser; page: Page; cdp: CDPSession }

/**
 * Dentro da página: põe a peça e encolhe cada `data-fit` até caber na altura dele e na peça (`data-wide`: só até a palavra
 * mais comprida caber na linha). Uma palavra só é partida se nem no menor tamanho couber na linha, como um e-mail. Se ainda
 * faltar lugar, sai o `data-spare`, um texto que o vídeo já mostrou em outro lugar. Devolve o que nem assim coube.
 */
export function fit(html: string): string[] {
  const lay = (all: boolean) => {
    document.body.innerHTML = html;
    if (!all) document.querySelector("[data-spare]")?.remove();
    // endereço comprido perde o miolo: o começo diz o sistema, e o fim, a tela
    const where = document.querySelector<HTMLElement>(".onde");
    const url = where?.textContent ?? "";
    for (let keep = url.length - 1; where && where.scrollWidth > where.clientWidth && keep > 2; keep--) where.textContent = `${url.slice(0, Math.ceil(keep * 0.55))}…${url.slice(-Math.floor(keep * 0.45))}`;
    const piece = document.querySelector(".peca")!;
    const size = (e: HTMLElement) => parseFloat(getComputedStyle(e).fontSize);
    const texts = [...document.querySelectorAll<HTMLElement>("[data-fit]")];
    const checks = texts.map((e) => {
      const room = parseFloat(getComputedStyle(e).maxHeight); // sem max-height vale só a peça
      e.style.maxHeight = "none";
      const wide = () => e.scrollWidth > e.clientWidth + 2;
      const over = () => wide() || (!("wide" in e.dataset) && (e.offsetHeight > room + 1 || piece.scrollHeight > piece.clientHeight + 1));
      const full = size(e);
      const shrink = () => { for (let px = full; over() && px > Number(e.dataset.fit); ) e.style.fontSize = `${--px}px`; };
      shrink();
      if (wide()) {
        e.style.overflowWrap = "anywhere";
        e.style.fontSize = `${full}px`;
        shrink();
      }
      return over;
    });
    return texts.filter((_, i) => checks[i]());
  };
  let lost = lay(true);
  if (lost.length) lost = lay(false);
  return lost.map((e) => e.textContent ?? "");
}

const NO_ROOM = "texto não coube no quadro";

export class Canvas {
  private free: Sheet[] = [];
  private ready = new Map<string, Promise<string>>();
  private slot: ReturnType<typeof limiter>;
  private readonly css: string;

  constructor(pages: number, accent?: string) {
    fs.mkdirSync(DIR, { recursive: true });
    this.slot = limiter(pages);
    this.css = styles(accent);
  }

  /** Um navegador por página: dentro do mesmo processo o Chromium faz as capturas em fila. */
  private async open(): Promise<Sheet> {
    const browser = await launch({ args: ["--disable-checker-imaging"] });
    const context = await browser.newContext({ viewport: { width: CANVAS.width, height: CANVAS.height }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
    await page.setContent(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><script>var __name=(f)=>f</script><style>${fontFace()}${this.css}</style><body></body></html>`);
    await page.evaluate((f) => document.fonts.load(`500 40px "${f}"`, "Ação 0123"), FONT);
    return { browser, page, cdp };
  }

  /** Caminho do PNG de `html` recortado em `width` x `height`. Texto que não cabe é erro: nada sai cortado no vídeo. */
  draw(html: string, width: number, height: number): Promise<string> {
    const file = path.join(DIR, `${crypto.createHash("sha1").update(`${this.css}|${width}x${height}|${html}`).digest("hex")}.png`);
    const known = this.ready.get(file);
    if (known) return known;
    const job = fs.existsSync(file) ? Promise.resolve(file) : this.slot(() => this.paint(html, width, height, file));
    this.ready.set(file, job);
    return job;
  }

  private async paint(html: string, width: number, height: number, file: string): Promise<string> {
    const s = this.free.pop() ?? (await this.open());
    try {
      const cut = await s.page.evaluate(fit, html);
      if (cut.length) throw new Error(`${NO_ROOM}: "${cut[0].slice(0, 120)}". Encurte no roteiro`);
      const shoot = () => s.cdp.send("Page.captureScreenshot", { format: "png", optimizeForSpeed: true, captureBeyondViewport: width > CANVAS.width || height > CANVAS.height, clip: { x: 0, y: 0, width, height, scale: 1 } });
      // num Mac sem placa de vídeo o Chromium às vezes responde "Unable to capture screenshot", e a tentativa seguinte sai
      let shot = null;
      for (let left = 10; !shot; left--) shot = await shoot().catch((e) => (left ? sleep(300).then(() => null) : Promise.reject(e)));
      await fs.promises.writeFile(`${file}.part`, Buffer.from(shot.data, "base64"));
      await fs.promises.rename(`${file}.part`, file);
      return file;
    } finally {
      this.free.push(s);
    }
  }

  async close(): Promise<void> {
    await Promise.all(this.free.map((s) => s.browser.close().catch(() => undefined)));
  }
}

/**
 * Desenha os cartões já prontos enquanto o app é gravado: texto que não cabe aparece em segundos, junto com os outros
 * problemas do roteiro, e não depois de tudo gravado. Os desenhos ficam guardados para a montagem.
 */
export async function tryCards(v: Video): Promise<string[]> {
  const m = { ...v, recordedAt: new Date().toISOString(), commit: process.env.FV_COMMIT } as unknown as Manifest;
  const canvas = new Canvas(1, v.brand?.accent);
  const done = Array<number>(4).fill(0);
  const draw = (html: string, size: { width: number; height: number }, problem: (e: Error) => string) =>
    canvas.draw(html, size.width, size.height).then(() => "", (e: Error) => {
      if (e.message.startsWith(NO_ROOM)) return problem(e);
      throw e;
    });
  try {
    const tried = await Promise.all([
      draw(introCard(m, done, Infinity), BODY, (e) => `cartão de abertura: ${e.message}`),
      ...m.criteria.map((c, i) => draw(criterionCard(m, i, done, Infinity), BODY, (e) => `cartão do ${c.id}: ${e.message}`)),
      draw(outroCard(m, Infinity), BODY, () => `cartão final: os nomes dos ${m.criteria.length} critérios não cabem juntos. Encurte os mais compridos ou divida em dois vídeos`),
      draw(rail(m, 0), RAIL, () => "canhoto: brand.name e o nome mais comprido dos critérios não cabem juntos. Encurte um dos dois"),
    ]);
    return tried.filter(Boolean);
  } finally {
    await canvas.close();
  }
}
