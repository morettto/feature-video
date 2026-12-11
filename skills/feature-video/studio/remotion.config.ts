/**
 * Configuracao do Remotion CLI (studio + render) do estudio /feature-video.
 * Os valores de composicao (1920x1080, 30fps) vem do manifest gerado por `npm run sync`.
 */
import fs from "node:fs";
import path from "node:path";
import { Config } from "@remotion/cli/config";

// Qualidade maxima com custo razoavel: quadros JPEG 100 + H.264 CRF 15 (visualmente sem perda) + AAC 192k.
Config.setVideoImageFormat("jpeg");
Config.setJpegQuality(100);
Config.setCrf(15);
Config.setAudioBitrate("192k");
Config.setOverwriteOutput(true);
Config.setPixelFormat("yuv420p");
// Clipes longos + legendas: da folga para o carregamento de video/fonte em maquinas lentas.
Config.setDelayRenderTimeoutInMilliseconds(120_000);

// Ambientes sem acesso ao download automatico do Chrome Headless Shell (proxy corporativo,
// sandbox, CI offline) podem apontar para um binario local ja instalado.
// O setup (fv.mjs) grava em .fv-state.json o Chrome Headless Shell do Playwright quando o
// download proprio do Remotion nao e possivel.
function stateBrowser(): string | undefined {
  try {
    const state = JSON.parse(fs.readFileSync(path.join(process.cwd(), ".fv-state.json"), "utf8"));
    return typeof state.remotionBrowser === "string" && fs.existsSync(state.remotionBrowser) ? state.remotionBrowser : undefined;
  } catch {
    return undefined;
  }
}
const browserExecutable = process.env.REMOTION_BROWSER_EXECUTABLE || stateBrowser();
if (browserExecutable) {
  Config.setBrowserExecutable(browserExecutable);
}
