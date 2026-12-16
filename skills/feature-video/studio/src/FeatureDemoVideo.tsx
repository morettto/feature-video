import React, { useEffect, useMemo, useState } from "react";
import { AbsoluteFill, continueRender, delayRender, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { linearTiming, TransitionSeries } from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import manifestJson from "./manifest.json";
import { ChecklistHUD, type HudItem } from "./components/ChecklistHUD";
import { DemoScene } from "./components/DemoScene";
import { IntroCard } from "./components/IntroCard";
import { OutroCard } from "./components/OutroCard";
import { applyBrand, PROOF_ACTIONS, THEME, tint, type ManifestScene, type RenderManifest } from "./types";

const manifest = manifestJson as unknown as RenderManifest;
applyBrand(manifest.brand);
const CLAMP = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

/** Segura o render ate a Inter (bundled, offline) estar carregada: tipografia identica em qualquer SO. */
function useInterReady(): void {
  const [handle] = useState(() => delayRender("Carregando a fonte Inter"));
  useEffect(() => {
    const sample = "Ação validação ÁÉÍÓÚ ãõç 0123";
    Promise.all(["400", "500", "600", "700", "800"].map((w) => document.fonts.load(`${w} 32px "Inter Variable"`, sample)))
      .catch(() => undefined)
      .finally(() => continueRender(handle));
  }, [handle]);
}

/** Frame global em que cada cena comeca (as transicoes sobrepoem cenas vizinhas). */
export function sceneStarts(scenes: ManifestScene[], transitionFrames: number): number[] {
  const starts: number[] = [];
  let acc = 0;
  for (const scene of scenes) {
    starts.push(acc);
    acc += scene.durationInFrames - transitionFrames;
  }
  return starts;
}

interface CriterionTimeline {
  id: string;
  label: string;
  startFrame: number;
  doneFrame: number;
}

/**
 * Um criterio fica "ativo" quando comeca sua primeira cena demo e "concluido" logo apos o
 * ultimo evento de prova (erro/sucesso/campo...) da sua ultima cena - em tempo real.
 */
function criterionTimelines(m: RenderManifest, starts: number[]): CriterionTimeline[] {
  return m.acceptanceCriteria.map((criterion) => {
    const indexes = m.scenes.map((s, i) => (s.type === "demo" && s.criterionId === criterion.id ? i : -1)).filter((i) => i >= 0);
    if (indexes.length === 0) return { ...criterion, startFrame: Infinity, doneFrame: Infinity };
    const lastIndex = indexes[indexes.length - 1];
    const lastScene = m.scenes[lastIndex];
    const latestSafe = lastScene.durationInFrames - m.transitionFrames - 2;
    const proofs = lastScene.telemetry.filter((e) => PROOF_ACTIONS.includes(e.action));
    const doneLocal = proofs.length
      ? Math.min(latestSafe, Math.round((Math.max(...proofs.map((e) => e.timeSec)) + 0.6) * m.fps))
      : latestSafe - 6;
    return { ...criterion, startFrame: starts[indexes[0]], doneFrame: starts[lastIndex] + Math.max(1, doneLocal) };
  });
}

const Backdrop: React.FC = () => {
  const frame = useCurrentFrame();
  const drift = Math.sin(frame / 110) * 6;
  return (
    <AbsoluteFill style={{ backgroundColor: THEME.bg }}>
      <AbsoluteFill
        style={{
          background:
            `radial-gradient(1100px 720px at ${14 + drift}% 6%, ${tint(THEME.indigo, 0.24)}, transparent 62%),` +
            `radial-gradient(900px 640px at ${92 - drift}% 98%, rgba(16,185,129,0.14), transparent 60%),` +
            `radial-gradient(1400px 900px at 50% 50%, ${tint(THEME.violet, 0.06)}, transparent 70%)`,
        }}
      />
      <AbsoluteFill
        style={{
          backgroundImage:
            "linear-gradient(rgba(255,255,255,0.032) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.032) 1px, transparent 1px)",
          backgroundSize: "56px 56px",
          maskImage: "radial-gradient(ellipse at 50% 40%, black 30%, transparent 78%)",
          WebkitMaskImage: "radial-gradient(ellipse at 50% 40%, black 30%, transparent 78%)",
        }}
      />
    </AbsoluteFill>
  );
};

const EmptyState: React.FC = () => (
  <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", fontFamily: THEME.fontFamily, color: THEME.text, textAlign: "center" }}>
    <div style={{ fontSize: 64, fontWeight: 800, letterSpacing: "-0.02em" }}>{manifest.featureTitle}</div>
    <div style={{ fontSize: 30, color: THEME.textMuted, marginTop: 20 }}>{manifest.featureSubtitle}</div>
    <div style={{ fontSize: 24, color: THEME.textDim, marginTop: 40, fontFamily: THEME.monoFamily }}>
      npm run tts → gravação Playwright → npm run sync → npm run render
    </div>
  </AbsoluteFill>
);

function renderScene(scene: ManifestScene): React.ReactNode {
  if (scene.type === "intro") return <IntroCard manifest={manifest} scene={scene} />;
  if (scene.type === "outro") return <OutroCard manifest={manifest} scene={scene} />;
  return <DemoScene manifest={manifest} scene={scene} />;
}

export const FeatureDemoVideo: React.FC = () => {
  useInterReady();
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const { scenes, transitionFrames } = manifest;

  const starts = useMemo(() => sceneStarts(scenes, transitionFrames), [scenes, transitionFrames]);
  const timelines = useMemo(() => criterionTimelines(manifest, starts), [starts]);

  if (scenes.length === 0) {
    return (
      <AbsoluteFill>
        <Backdrop />
        <EmptyState />
      </AbsoluteFill>
    );
  }

  // Checklist HUD: visivel do inicio da primeira cena demo ao fim da ultima.
  const demoIndexes = scenes.map((s, i) => (s.type === "demo" ? i : -1)).filter((i) => i >= 0);
  const hudStart = demoIndexes.length ? starts[demoIndexes[0]] : Infinity;
  const lastDemo = demoIndexes[demoIndexes.length - 1];
  const hudEnd = demoIndexes.length ? starts[lastDemo] + scenes[lastDemo].durationInFrames : -Infinity;
  const hudVisible = frame >= hudStart && frame <= hudEnd;
  const hudOpacity = hudVisible
    ? Math.min(interpolate(frame, [hudStart, hudStart + 14], [0, 1], CLAMP), interpolate(frame, [hudEnd - 14, hudEnd], [1, 0], CLAMP))
    : 0;
  const hudSlide = spring({ frame: frame - hudStart, fps, config: { damping: 200 }, durationInFrames: 22 });
  const hudItems: HudItem[] = timelines.map((t) => {
    const status = frame >= t.doneFrame ? "done" : frame >= t.startFrame ? "active" : "pending";
    const framesSinceChange = status === "done" ? frame - t.doneFrame : status === "active" ? frame - t.startFrame : 0;
    return { id: t.id, label: t.label, status, framesSinceChange };
  });

  return (
    <AbsoluteFill style={{ fontFamily: THEME.fontFamily }}>
      <Backdrop />
      <TransitionSeries>
        {scenes.map((scene, i) => (
          <React.Fragment key={scene.id}>
            {i > 0 ? (
              <TransitionSeries.Transition
                presentation={fade({ shouldFadeOutExitingScene: !(scene.type === "demo" && scenes[i - 1].type === "demo") })}
                timing={linearTiming({ durationInFrames: transitionFrames })}
              />
            ) : null}
            <TransitionSeries.Sequence durationInFrames={scene.durationInFrames} name={`${scene.id} - ${scene.title}`}>
              {renderScene(scene)}
            </TransitionSeries.Sequence>
          </React.Fragment>
        ))}
      </TransitionSeries>
      {hudVisible && hudItems.length > 0 ? <ChecklistHUD items={hudItems} opacity={hudOpacity} slide={hudSlide} /> : null}
      <div
        style={{
          position: "absolute",
          left: 0,
          bottom: 0,
          height: 4,
          width: `${(frame / Math.max(1, durationInFrames - 1)) * 100}%`,
          background: `linear-gradient(90deg, ${THEME.indigo}, ${THEME.emerald})`,
          opacity: 0.85,
        }}
      />
    </AbsoluteFill>
  );
};
