/**
 * guard.ts - dentro de um passo do roteiro, só o `t` mexe na página. Um page.goto() ou um locator.click() direto
 * faria a tela mudar sem o mouse, sem a fala e sem ninguém ver como se chega ali.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import type { Page } from "playwright";

export const scope = new AsyncLocalStorage<"passo" | "t">();

const ACTIONS = ["click", "dblclick", "tap", "fill", "clear", "type", "press", "pressSequentially", "check", "uncheck", "setChecked", "selectOption", "setInputFiles", "hover", "dragTo", "focus", "scrollIntoViewIfNeeded", "dispatchEvent"];
const PAGE = [...ACTIONS, "goto", "reload", "goBack", "goForward", "setContent", "evaluate", "dragAndDrop"];
let done = false;

export function guard(page: Page): void {
  if (done) return;
  done = true;
  const block = (target: object, name: string, methods: string[]) => {
    const proto = Object.getPrototypeOf(target) as Record<string, (...a: unknown[]) => unknown>;
    for (const m of methods) {
      const real = proto[m];
      if (typeof real !== "function") continue;
      proto[m] = function (this: unknown, ...args: unknown[]) {
        if (scope.getStore() === "passo") {
          const hint = /^go|reload|setContent/.test(m) ? "chegue na tela clicando no menu, como uma pessoa (t.click)" : "use os métodos de `t` (t.click, t.type, t.select, t.press, t.hover, t.scroll)";
          throw new Error(`${name}.${m}() não pode dentro de um passo, porque não aparece no vídeo: ${hint}`);
        }
        return real.apply(this, args);
      };
    }
  };
  block(page, "page", PAGE);
  block(page.mainFrame(), "frame", PAGE);
  block(page.locator("html"), "locator", ACTIONS);
  block(page.mouse, "mouse", ["click", "dblclick", "down", "up", "move", "wheel"]);
  block(page.keyboard, "keyboard", ["type", "press", "down", "up", "insertText"]);
}
