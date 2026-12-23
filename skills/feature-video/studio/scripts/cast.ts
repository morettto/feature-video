/**
 * cast.ts - filma a página: guarda cada quadro DIFERENTE com o instante em que apareceu.
 *
 * Usa Page.captureScreenshot (quadro inteiro, pedido ao compositor). O Page.startScreencast do Chromium headless
 * entregava quadros com blocos vazios ou trocados.
 *
 * O instante de um quadro é o do FIM da captura. Assim nenhum quadro com o efeito de um clique fica marcado como
 * anterior ao clique, e segurar a tela "logo antes da ação" nunca mostra a tela seguinte.
 */
import fs from "node:fs";
import path from "node:path";
import type { CDPSession, Page } from "playwright";
import { emptyDir, sleep } from "./media";

const QUALITY = 94;
const FRAME_MS = 33;

export class Cast {
  /** ms de cada quadro guardado: <dir>/<n>.jpg. */
  readonly frames: number[] = [];
  /** Endereço da página a partir de cada instante. */
  readonly urls: { at: number; url: string }[] = [];
  /** ms da última mudança visível. */
  lastChange = 0;
  private readonly t0 = Date.now();
  private cdp: CDPSession | null = null;
  private page: Page | null = null;
  private last: Buffer | null = null;
  private running = true;
  private frozen = 0;
  private shooting: Promise<unknown> = Promise.resolve();
  private loop: Promise<void>;
  private writes: Promise<void>[] = [];
  private waiting: { since: number; done: () => void }[] = [];

  constructor(private readonly dir: string) {
    emptyDir(dir);
    this.loop = this.run();
  }

  /** Passa a filmar esta página (a primeira, ou a aba que acabou de abrir). Depois do stop() o navegador está fechando. */
  async attach(page: Page): Promise<void> {
    if (!this.running) return;
    this.cdp = await page.context().newCDPSession(page);
    this.page = page;
  }

  /** ms desde o começo da gravação. */
  now(): number {
    return Date.now() - this.t0;
  }

  /** Não filma até o release(): página trocando (tela branca, letra faltando) ou janela nativa aberta. */
  hold(): () => void {
    this.frozen++;
    let held = true;
    return () => {
      if (held) this.frozen--;
      held = false;
    };
  }

  /** Espera uma captura que tenha COMEÇADO depois desta chamada: a tela de agora já está guardada. */
  tick(): Promise<void> {
    if (!this.running) return Promise.resolve();
    return new Promise((done) => this.waiting.push({ since: this.now(), done }));
  }

  /** Filma agora, mesmo com a gravação segurada. Devolve o ms do quadro que mostra esta tela; null se não conseguiu. */
  snap(): Promise<number | null> {
    return this.shoot();
  }

  /** Movimento quadro a quadro (rolagem, digitação): `fn` muda a tela e chama snap() para guardar cada passo. */
  async byHand(fn: (snap: () => Promise<unknown>) => Promise<void>): Promise<void> {
    const release = this.hold();
    try {
      await this.shooting;
      await fn(() => this.shoot());
    } finally {
      release();
    }
  }

  private shoot(): Promise<number | null> {
    const work = async (): Promise<number | null> => {
      const started = this.now();
      const pending = this.cdp!.send("Page.captureScreenshot", { format: "jpeg", quality: QUALITY, fromSurface: true, captureBeyondViewport: false, optimizeForSpeed: true });
      pending.catch(() => undefined);
      // junto com uma navegação o Chromium pode deixar a captura pendurada
      const shot = await Promise.race([pending, sleep(1500).then(() => null)]);
      if (!shot || !this.running) return null;
      const buf = Buffer.from(shot.data, "base64");
      const at = this.now();
      const url = this.page!.url();
      if (this.urls.at(-1)?.url !== url) this.urls.push({ at, url });
      if (!this.last || !buf.equals(this.last)) {
        this.last = buf;
        this.lastChange = at;
        this.writes.push(fs.promises.writeFile(path.join(this.dir, `${this.frames.length}.jpg`), buf));
        this.frames.push(at);
      }
      this.waiting = this.waiting.filter((w) => {
        if (w.since > started) return true;
        w.done();
        return false;
      });
      return this.frames.at(-1)!;
    };
    const mine = this.shooting.then(work).catch(() => null); // página fechando ou trocando: tenta no próximo ciclo
    this.shooting = mine;
    return mine;
  }

  private async run(): Promise<void> {
    while (this.running) {
      const started = this.now();
      if (this.cdp && !this.frozen) await this.shoot();
      await sleep(Math.max(this.frozen || !this.cdp ? 12 : 1, FRAME_MS - (this.now() - started)));
    }
  }

  async stop(): Promise<void> {
    this.running = false;
    await this.loop;
    for (const w of this.waiting.splice(0)) w.done();
    await Promise.all(this.writes);
  }
}
