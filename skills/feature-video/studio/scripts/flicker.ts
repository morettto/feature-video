/**
 * flicker.ts - acha "piscadas": a tela muda por ate 6 quadros (0,2s) e volta a ser o que era (quadro em
 * mosaico, bloco vazio, tela branca). Recebe os quadros em cinza 320x180 enquanto o FFmpeg codifica, entao
 * todo quadro do video e conferido sem decodificar nada de novo.
 */
export const CHECK_W = 320;
export const CHECK_H = 180;
const SIZE = CHECK_W * CHECK_H;
const MAX_RUN = 6;
/** Fracao do quadro que muda e volta para contar como piscada. Medido: video limpo chega a 0,5% (legenda, cursor); bloco vazio sobre pagina clara da 3%. */
const MIN_AREA = 0.01;

/** Fracao de pixels que mudou de `before` para `now` e voltou em `after`. */
function flashArea(before: Uint8Array, now: Uint8Array, after: Uint8Array): number {
  let n = 0;
  for (let i = 0; i < SIZE; i++) if (Math.abs(now[i] - before[i]) > 24 && Math.abs(after[i] - before[i]) < 8) n++;
  return n / SIZE;
}

export class FlickerCheck {
  /** Quadros que piscam. */
  readonly bad = new Set<number>();
  count = 0;
  private window: Uint8Array[] = [];
  private frame = new Uint8Array(SIZE);
  private filled = 0;

  push = (chunk: Uint8Array): void => {
    for (let at = 0; at < chunk.length; ) {
      const n = Math.min(SIZE - this.filled, chunk.length - at);
      this.frame.set(chunk.subarray(at, at + n), this.filled);
      this.filled += n;
      at += n;
      if (this.filled === SIZE) {
        this.next(this.frame);
        this.frame = new Uint8Array(SIZE);
        this.filled = 0;
      }
    }
  };

  private next(after: Uint8Array): void {
    const w = this.window;
    w.push(after);
    if (w.length > MAX_RUN + 2) w.shift();
    const before = w.length - 3; // quadro anterior a uma piscada de 1 quadro
    for (let run = 1; before - run + 1 >= 0; run++) {
      const start = before - run + 1;
      let all = true;
      for (let j = start + 1; j <= start + run && all; j++) all = flashArea(w[start], w[j], after) >= MIN_AREA;
      if (all) for (let j = 1; j <= run; j++) this.bad.add(this.count - run - 1 + j);
    }
    this.count++;
  }
}
