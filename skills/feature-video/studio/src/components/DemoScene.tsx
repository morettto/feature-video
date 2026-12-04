import React from "react";
import { AbsoluteFill, Freeze, Html5Audio, OffthreadVideo, Sequence, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { BrowserFrame } from "./BrowserFrame";
import { CaptionsBar } from "./CaptionsBar";
import { ZoomCamera } from "./ZoomCamera";
import { ChapterCard, LookForPill } from "./ChapterCard";
import { CHAPTER_SEC, tint, LAYOUT, THEME, type ManifestScene, type RenderManifest, type UrlMark } from "../types";

function urlAt(timeline: UrlMark[] | undefined, timeSec: number, fallback: string): string {
  if (!timeline?.length) return fallback;
  let url = timeline[0].url;
  for (const mark of timeline) if (mark.timeSec <= timeSec) url = mark.url;
  return url;
}

/**
 * Cena principal: video CFR do app real (com playbackRate audio-driven) dentro do navegador,
 * camera guiada pela telemetria, narracao e legendas. Se o video acabar antes da fala,
 * o ultimo frame fica congelado ate a narracao terminar (nunca tela preta).
 */
export const DemoScene: React.FC<{ manifest: RenderManifest; scene: ManifestScene }> = ({ manifest, scene }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { browser, header } = LAYOUT;
  const criterion = manifest.acceptanceCriteria.find((c) => c.id === scene.criterionId);
  const timeSec = frame / fps;
  const rate = scene.playbackRate ?? 1;
  const startFrame = Math.round((scene.videoStartSec ?? 0) * fps);
  const lastPlayableFrame = Math.max(0, startFrame + Math.floor(((scene.videoDurationSec ?? 0) / rate) * fps) - 2);
  const enter = spring({ frame, fps, config: { damping: 200 }, durationInFrames: 20 });

  return (
    <AbsoluteFill style={{ fontFamily: THEME.fontFamily, color: THEME.text }}>
      <Html5Audio src={staticFile(scene.audioPublicPath)} />

      <div
        style={{
          position: "absolute",
          left: header.x,
          top: header.y,
          height: header.height,
          display: "flex",
          alignItems: "center",
          gap: 14,
          opacity: enter,
          transform: `translateY(${(1 - enter) * -8}px)`,
        }}
      >
        {criterion ? (
          <span
            style={{
              padding: "5px 12px",
              borderRadius: 8,
              background: `${tint(THEME.indigo, 0.18)}`,
              border: `1px solid ${tint(THEME.indigoLight, 0.4)}`,
              color: THEME.indigoLight,
              fontSize: 16,
              fontWeight: 800,
              letterSpacing: "0.1em",
              textTransform: "uppercase",
            }}
          >
            {criterion.id}
          </span>
        ) : null}
        <span style={{ fontSize: 25, fontWeight: 700, letterSpacing: "-0.01em" }}>{scene.title}</span>
      </div>

      <div
        style={{
          position: "absolute",
          left: browser.x,
          top: browser.y,
          transform: `scale(${0.98 + 0.02 * enter})`,
          transformOrigin: "50% 40%",
        }}
      >
        <BrowserFrame
          url={urlAt(scene.urlTimeline, timeSec, manifest.appUrl ?? "")}
          width={browser.contentWidth}
          contentHeight={browser.contentHeight}
          chromeHeight={browser.chromeHeight}
          elapsedSec={timeSec}
        >
          {scene.videoPublicPath ? (
            <ZoomCamera
              telemetry={scene.telemetry}
              viewportWidth={manifest.viewportWidth}
              viewportHeight={manifest.viewportHeight}
              width={browser.contentWidth}
              height={browser.contentHeight}
            >
              {/* Antes do inicio (cartao de capitulo) o 1o quadro fica parado; no fim, o ultimo. */}
              <Freeze frame={frame < startFrame ? startFrame : lastPlayableFrame} active={frame < startFrame || frame > lastPlayableFrame}>
                <Sequence from={startFrame} layout="none">
                  <OffthreadVideo
                    src={staticFile(scene.videoPublicPath)}
                    playbackRate={rate}
                    muted
                    style={{ width: browser.contentWidth, height: browser.contentHeight, display: "block" }}
                  />
                </Sequence>
              </Freeze>
            </ZoomCamera>
          ) : (
            <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", background: THEME.bgElevated, color: THEME.textMuted, fontSize: 28 }}>
              Gravação ausente para a cena {scene.id}
            </AbsoluteFill>
          )}
        </BrowserFrame>
      </div>

      {scene.lookFor ? <LookForPill text={scene.lookFor} delayFrames={scene.chapter ? Math.round(CHAPTER_SEC * fps) - 6 : 10} /> : null}
      {scene.chapter && criterion ? (
        <ChapterCard index={scene.chapter.index} total={scene.chapter.total} label={criterion.label} lookFor={scene.lookFor} />
      ) : null}

      <CaptionsBar
        words={scene.words}
        centerX={LAYOUT.captions.demoCenterX}
        maxWidth={LAYOUT.captions.demoMaxWidth}
        hideAfterFrame={scene.durationInFrames - manifest.transitionFrames}
      />
    </AbsoluteFill>
  );
};
