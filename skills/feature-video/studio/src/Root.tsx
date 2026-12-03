import "@fontsource-variable/inter";
import React from "react";
import { Composition } from "remotion";
import { FeatureDemoVideo } from "./FeatureDemoVideo";
import manifestJson from "./manifest.json";
import type { RenderManifest } from "./types";

const manifest = manifestJson as unknown as RenderManifest;

/** Duracao total = soma das cenas - sobreposicao das transicoes (TransitionSeries). */
export const computeTotalFrames = (m: RenderManifest): number => {
  if (m.scenes.length === 0) return 150; // tela de instrucoes enquanto nao ha manifesto
  const sum = m.scenes.reduce((acc, scene) => acc + scene.durationInFrames, 0);
  return Math.max(1, sum - (m.scenes.length - 1) * m.transitionFrames);
};

export const RemotionRoot: React.FC = () => {
  const totalFrames = computeTotalFrames(manifest);
  return (
    <Composition
      id="FeatureDemo"
      component={FeatureDemoVideo}
      durationInFrames={totalFrames}
      fps={30}
      width={1920}
      height={1080}
    />
  );
};
