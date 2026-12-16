import React from "react";
import { AbsoluteFill, Freeze, Html5Audio, interpolate, OffthreadVideo, Sequence, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { BrowserFrame } from "./BrowserFrame";
import { CaptionsBar } from "./CaptionsBar";
import { ZoomCamera } from "./ZoomCamera";
import { ChapterCard, LookForPill } from "./ChapterCard";
import { CHAPTER_SEC, sourceTimeAt, tint, LAYOUT, THEME, type ManifestScene, type RenderManifest, type UrlMark } from "../types";

function urlAt(timeline: UrlMark[] | undefined, timeSec: number, fallback: string): string {
  if (!timeline?.length) return fallback;
  let url = timeline[0].url;
  for (const mark of timeline) if (mark.timeSec <= timeSec) url = mark.url;
  return url;
}

/**
 * Cena principal: video do app real, sempre em velocidade real, dentro do navegador. O timeMap diz
 * qual quadro da gravacao aparece em cada instante; enquanto a fala termina, a tela espera parada.
 */
export const DemoScene: React.FC<{ manifest: RenderManifest; scene: ManifestScene }> = ({ manifest, scene }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { browser, header } = LAYOUT;
  const criterion = manifest.acceptanceCriteria.find((c) => c.id === scene.criterionId);
  const timeSec = frame / fps;
  const lastClipFrame = Math.max(0, Math.floor((scene.videoDurationSec ?? 0) * fps) - 2);
  const clipFrame = Math.min(lastClipFrame, Math.round(sourceTimeAt(scene.timeMap ?? [], timeSec) * fps));
  const enter = spring({ frame, fps, config: { damping: 200 }, durationInFrames: 12 });
  // Os textos saem antes da proxima cena entrar; a moldura do navegador fica firme (sem piscar na troca).
  const leaveAt = scene.durationInFrames - manifest.transitionFrames;
  const leave = interpolate(frame, [leaveAt - 6, leaveAt], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });

  return (
    <AbsoluteFill style={{ fontFamily: THEME.fontFamily, color: THEME.text }}>
      {(scene.audioSegments ?? []).map((a) => {
        const from = Math.round(a.atSec * fps);
        const trimBefore = Math.round(a.fromSec * fps);
        const length = Math.max(1, Math.round(a.toSec * fps) - trimBefore);
        return (
          <Sequence key={a.fromSec} from={from} durationInFrames={length} layout="none">
            <Html5Audio src={staticFile(scene.audioPublicPath)} trimBefore={trimBefore} />
          </Sequence>
        );
      })}

      <div
        style={{
          position: "absolute",
          left: header.x,
          top: header.y,
          height: header.height,
          display: "flex",
          alignItems: "center",
          gap: 14,
          opacity: Math.min(enter, leave),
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
              urlTimeline={scene.urlTimeline}
              viewportWidth={manifest.viewportWidth}
              viewportHeight={manifest.viewportHeight}
              width={browser.contentWidth}
              height={browser.contentHeight}
            >
              <Freeze frame={clipFrame}>
                <OffthreadVideo
                  src={staticFile(scene.videoPublicPath)}
                  muted
                  style={{ width: browser.contentWidth, height: browser.contentHeight, display: "block" }}
                />
              </Freeze>
            </ZoomCamera>
          ) : (
            <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", background: THEME.bgElevated, color: THEME.textMuted, fontSize: 28 }}>
              Gravação ausente para a cena {scene.id}
            </AbsoluteFill>
          )}
        </BrowserFrame>
      </div>

      {scene.lookFor ? <LookForPill text={scene.lookFor} delayFrames={scene.chapter ? Math.round(CHAPTER_SEC * fps) - 6 : 10} opacity={leave} /> : null}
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
