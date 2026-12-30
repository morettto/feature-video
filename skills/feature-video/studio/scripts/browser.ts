/**
 * browser.ts - o navegador da gravação e dos desenhos: o Chromium completo do Playwright, sem janela. A versão reduzida
 * dele (headless shell) só tem em inglês o que o próprio navegador escreve: "Choose File", "dd/mm/yyyy".
 */
import os from "node:os";
import { chromium, type Browser, type LaunchOptions } from "playwright";

export async function launch(opts: LaunchOptions = {}): Promise<Browser> {
  const executablePath = process.env.FV_CHROMIUM_EXECUTABLE || undefined;
  const browser = await chromium.launch({
    executablePath,
    channel: executablePath ? undefined : process.env.FV_BROWSER_CHANNEL || "chromium",
    ...opts,
    // https://localhost com certificado de desenvolvimento (ASP.NET, Vite): aceita só neste computador, e não em outro endereço
    args: ["--lang=pt-BR", "--allow-insecure-localhost", ...(opts.args ?? [])],
    env: { ...(process.env as Record<string, string>), LANGUAGE: "pt_BR" }, // no Linux o idioma vem daqui; no macOS, do sistema
  });
  if (opts.headless !== false) yieldCpu(browser);
  return browser;
}

/** O Chromium sobe a prioridade dos próprios processos e passaria na frente dos programas da pessoa: volta para baixa. */
function yieldCpu(browser: Browser): void {
  const cdp = browser.newBrowserCDPSession();
  const lower = async () => {
    const { processInfo } = await (await cdp).send("SystemInfo.getProcessInfo");
    for (const p of processInfo) {
      try {
        os.setPriority(p.id, os.constants.priority.PRIORITY_BELOW_NORMAL);
      } catch {
        /* o processo acabou de fechar */
      }
    }
  };
  const again = () => void lower().catch(() => undefined);
  again();
  const timer = setInterval(again, 1000).unref(); // cada página nova pode ganhar um processo
  browser.on("disconnected", () => clearInterval(timer));
}
