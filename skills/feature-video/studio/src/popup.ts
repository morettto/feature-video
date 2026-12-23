/**
 * popup.ts - medidas do que o navegador desenha por cima da página e a captura não enxerga (lista de <select>,
 * alert/confirm/prompt, aviso de download). A gravação usa para saber onde o mouse clica; o render, para desenhar.
 */
import { VIEWPORT, type Box, type Popup } from "./types";

type List = Extract<Popup, { kind: "list" }>;
type Native = Extract<Popup, { kind: "dialog" }>;

export const LIST_ROW = 26;
const DIALOG_W = 448;

export function listPopup(field: Box, options: string[], picked: number): List {
  const rows = 8;
  const first = Math.max(0, Math.min(picked - 3, options.length - rows));
  const items = options.slice(first, first + rows);
  const height = items.length * LIST_ROW + 8;
  const below = field.y + field.height + height + 2 <= VIEWPORT.height;
  const width = Math.min(VIEWPORT.width - field.x - 4, Math.max(field.width, 24 + 7.6 * Math.max(...items.map((i) => i.length))));
  return { kind: "list", box: { x: field.x, y: below ? field.y + field.height + 1 : Math.max(2, field.y - height - 1), width, height }, items, picked: picked - first };
}
export const listRowBox = (p: List, i: number): Box => ({ x: p.box.x + 4, y: p.box.y + 4 + i * LIST_ROW, width: p.box.width - 8, height: LIST_ROW });

export function dialogPopup(type: string, message: string): Native {
  const rows = message.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 56)), 0);
  const height = 112 + Math.min(12, rows) * 20 + (type === "prompt" ? 44 : 0);
  return { kind: "dialog", box: { x: (VIEWPORT.width - DIALOG_W) / 2, y: 0, width: DIALOG_W, height }, message, buttons: type === "alert" ? ["OK"] : ["OK", "Cancelar"], prompt: type === "prompt" };
}
export function buttonBox(p: Native, i: number): Box {
  const w = 84;
  return { x: p.box.x + p.box.width - 16 - (p.buttons.length - i) * w - (p.buttons.length - 1 - i) * 8, y: p.box.y + p.box.height - 48, width: w, height: 32 };
}

export const downloadPopup = (file: string): Popup => ({ kind: "download", box: { x: VIEWPORT.width - 316, y: 12, width: 304, height: 64 }, file });
