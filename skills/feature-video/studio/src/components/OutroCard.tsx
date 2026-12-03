import React from "react";
import { AbsoluteFill, Html5Audio, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { CaptionsBar } from "./CaptionsBar";
import { THEME, type ManifestScene, type RenderManifest } from "../types";

/** Encerramento: todos os criterios com selo verde "Validado" entrando em cascata. */
export const OutroCard: React.FC<{ manifest: RenderManifest; scene: ManifestScene }> = ({ manifest, scene }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = (delay: number, damping = 200) => spring({ frame: frame - delay, fps, config: { damping }, durationInFrames: 24 });
  const criteria = manifest.acceptanceCriteria;
  const compact = criteria.length > 5;
  const veryCompact = criteria.length > 8;
  const badge = spring({ frame, fps, config: { damping: 11, stiffness: 150 }, durationInFrames: 26 });
  const checkDraw = spring({ frame: frame - 6, fps, config: { damping: 200 }, durationInFrames: 16 });
  const total = criteria.length;

  return (
    <AbsoluteFill style={{ fontFamily: THEME.fontFamily, color: THEME.text }}>
      <Html5Audio src={staticFile(scene.audioPublicPath)} />
      <div
        style={{
          position: "absolute",
          left: 160,
          right: 160,
          top: compact ? 40 : 60,
          bottom: 150,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <svg width={104} height={104} viewBox="0 0 104 104" style={{ transform: `scale(${badge})`, filter: "drop-shadow(0 0 30px rgba(16,185,129,0.55))" }}>
          <circle cx={52} cy={52} r={48} fill={THEME.emerald} />
          <path
            d="M31 53.5l14 14 28-29"
            fill="none"
            stroke="#FFFFFF"
            strokeWidth={8}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray={70}
            strokeDashoffset={70 * (1 - checkDraw)}
          />
        </svg>
        <h1
          style={{
            margin: "26px 0 0",
            fontSize: compact ? 58 : 68,
            fontWeight: 800,
            letterSpacing: "-0.03em",
            textAlign: "center",
            opacity: enter(4),
            transform: `translateY(${(1 - enter(4)) * 20}px)`,
          }}
        >
          {total > 0 ? "Todos os critérios foram comprovados" : "Feature demonstrada"}
        </h1>
        <p style={{ margin: "12px 0 0", fontSize: 28, color: THEME.textMuted, textAlign: "center", opacity: enter(9) }}>{manifest.featureTitle}</p>

        <div style={{ marginTop: compact ? 30 : 44, width: "100%", maxWidth: 1320, display: "flex", flexDirection: "column", gap: veryCompact ? 8 : 12 }}>
          {criteria.map((criterion, i) => {
            const p = enter(16 + i * 6);
            const stamp = spring({ frame: frame - (22 + i * 6), fps, config: { damping: 12, stiffness: 170 }, durationInFrames: 18 });
            return (
              <div
                key={criterion.id}
                style={{
                  opacity: p,
                  transform: `translateX(${(1 - p) * -40}px)`,
                  display: "flex",
                  alignItems: "center",
                  gap: 20,
                  padding: veryCompact ? "11px 22px" : compact ? "14px 24px" : "18px 26px",
                  borderRadius: 18,
                  background: "rgba(15, 20, 36, 0.74)",
                  border: "1px solid rgba(52,211,153,0.22)",
                  boxShadow: "0 18px 40px rgba(0,0,0,0.28)",
                }}
              >
                <span style={{ flexShrink: 0, fontSize: 15, fontWeight: 800, letterSpacing: "0.1em", textTransform: "uppercase", color: THEME.emeraldLight, minWidth: 74 }}>
                  {criterion.id}
                </span>
                <span style={{ flex: 1, minWidth: 0, fontSize: veryCompact ? 20 : compact ? 22 : 25, lineHeight: 1.3, color: "#E2E8F0" }}>{criterion.label}</span>
                <span
                  style={{
                    flexShrink: 0,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 8,
                    padding: "7px 16px 7px 10px",
                    borderRadius: 999,
                    background: "rgba(16,185,129,0.16)",
                    border: "1px solid rgba(52,211,153,0.5)",
                    color: THEME.emeraldLight,
                    fontSize: 19,
                    fontWeight: 800,
                    transform: `scale(${0.6 + 0.4 * stamp})`,
                    opacity: Math.min(1, stamp * 1.4),
                  }}
                >
                  <svg width={22} height={22} viewBox="0 0 22 22" fill="none">
                    <circle cx={11} cy={11} r={10} fill={THEME.emerald} />
                    <path d="M6.5 11.3l3 3 6-6.4" stroke="#fff" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  Validado
                </span>
              </div>
            );
          })}
        </div>
        {total > 0 ? (
          <div style={{ marginTop: 26, fontSize: 22, color: THEME.textMuted, opacity: enter(24 + total * 6) }}>
            <span style={{ color: THEME.emeraldLight, fontWeight: 800 }}>
              {total} de {total}
            </span>{" "}
            critérios validados com a aplicação rodando de verdade
          </div>
        ) : null}
      </div>
      <CaptionsBar words={scene.words} />
    </AbsoluteFill>
  );
};
