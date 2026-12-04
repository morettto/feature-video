import React from "react";
import { AbsoluteFill, Html5Audio, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { CaptionsBar } from "./CaptionsBar";
import { tint, THEME, type ManifestScene, type RenderManifest } from "../types";

const MAX_CHANGES = 5;
const MAX_CRITERIA = 6;

const Card: React.FC<{ title: string; accent: string; icon: React.ReactNode; style: React.CSSProperties; children: React.ReactNode }> = ({
  title,
  accent,
  icon,
  style,
  children,
}) => (
  <div
    style={{
      flex: 1,
      minWidth: 0,
      background: "rgba(15, 20, 36, 0.74)",
      border: `1px solid ${THEME.panelBorder}`,
      borderRadius: 26,
      padding: "28px 32px",
      boxShadow: "0 30px 70px rgba(0,0,0,0.35), inset 0 1px 0 rgba(255,255,255,0.05)",
      ...style,
    }}
  >
    <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 18, fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase", color: accent }}>
      {icon}
      {title}
    </div>
    <div style={{ marginTop: 20, display: "flex", flexDirection: "column", gap: 14 }}>{children}</div>
  </div>
);

/** Abertura: titulo da feature, resumo do git diff em chips animados e os criterios que serao provados. */
export const IntroCard: React.FC<{ manifest: RenderManifest; scene: ManifestScene }> = ({ manifest, scene }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = (delay: number) => spring({ frame: frame - delay, fps, config: { damping: 200 }, durationInFrames: 24 });
  const fadeUp = (delay: number, distance = 26): React.CSSProperties => {
    const p = enter(delay);
    return { opacity: p, transform: `translateY(${(1 - p) * distance}px)` };
  };
  const changes = manifest.changesSummary.slice(0, MAX_CHANGES);
  const extraChanges = manifest.changesSummary.length - changes.length;
  const criteria = manifest.acceptanceCriteria.slice(0, MAX_CRITERIA);
  const extraCriteria = manifest.acceptanceCriteria.length - criteria.length;
  const titleSize = manifest.featureTitle.length > 46 ? 66 : manifest.featureTitle.length > 30 ? 76 : 88;
  const recBlink = 0.45 + 0.55 * Math.abs(Math.sin(frame / 14));

  return (
    <AbsoluteFill style={{ fontFamily: THEME.fontFamily, color: THEME.text }}>
      <Html5Audio src={staticFile(scene.audioPublicPath)} />
      <div
        style={{
          position: "absolute",
          left: 140,
          right: 140,
          top: 60,
          bottom: 150,
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
        }}
      >
        <div
          style={{
            ...fadeUp(0, 14),
            alignSelf: "flex-start",
            display: "inline-flex",
            alignItems: "center",
            gap: 12,
            padding: "9px 18px",
            borderRadius: 999,
            background: `${tint(THEME.indigo, 0.14)}`,
            border: `1px solid ${tint(THEME.indigoLight, 0.38)}`,
            color: THEME.indigoLight,
            fontSize: 19,
            fontWeight: 700,
            letterSpacing: "0.12em",
            textTransform: "uppercase",
          }}
        >
          <div style={{ width: 10, height: 10, borderRadius: 99, background: THEME.red, opacity: recBlink, boxShadow: `0 0 10px ${THEME.red}` }} />
          {manifest.brand?.name ? `${manifest.brand.name} · Demonstração` : "Demonstração da feature"}
        </div>
        <h1
          style={{
            ...fadeUp(5),
            margin: "26px 0 0",
            fontSize: titleSize,
            lineHeight: 1.04,
            fontWeight: 800,
            letterSpacing: "-0.035em",
            maxWidth: 1560,
            background: `linear-gradient(92deg, #FFFFFF 10%, ${THEME.indigoLight} 70%, #A7F3D0 100%)`,
            WebkitBackgroundClip: "text",
            backgroundClip: "text",
            color: "transparent",
            display: "-webkit-box",
            WebkitLineClamp: 2,
            WebkitBoxOrient: "vertical",
            overflow: "hidden",
            paddingBottom: 6,
          }}
        >
          {manifest.featureTitle}
        </h1>
        <p style={{ ...fadeUp(10), margin: "16px 0 0", fontSize: 31, lineHeight: 1.35, color: THEME.textMuted, maxWidth: 1450 }}>
          {manifest.featureSubtitle}
        </p>

        <div style={{ display: "flex", alignItems: "flex-start", gap: 32, marginTop: 48, minHeight: 0 }}>
          <Card
            title="O que mudou"
            accent={THEME.indigoLight}
            style={fadeUp(16, 34)}
            icon={
              <svg width={22} height={22} viewBox="0 0 22 22" fill="none">
                <path d="M7 4l-4 7 4 7M15 4l4 7-4 7" stroke={THEME.indigoLight} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            }
          >
            {changes.map((change, i) => (
              <div key={change} style={{ ...fadeUp(22 + i * 4, 16), display: "flex", alignItems: "flex-start", gap: 14 }}>
                <div
                  style={{
                    flexShrink: 0,
                    marginTop: 5,
                    width: 24,
                    height: 24,
                    borderRadius: 8,
                    background: `${tint(THEME.indigo, 0.22)}`,
                    color: THEME.indigoLight,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: 20,
                    fontWeight: 800,
                  }}
                >
                  +
                </div>
                <div style={{ fontSize: 25, lineHeight: 1.35, color: "#E2E8F0" }}>{change}</div>
              </div>
            ))}
            {extraChanges > 0 ? <div style={{ fontSize: 21, color: THEME.textDim }}>+ {extraChanges} outras alterações</div> : null}
          </Card>
          <Card
            title="O que vamos comprovar"
            accent={THEME.emeraldLight}
            style={fadeUp(20, 34)}
            icon={
              <svg width={22} height={22} viewBox="0 0 22 22" fill="none">
                <circle cx={11} cy={11} r={9} stroke={THEME.emeraldLight} strokeWidth={2.2} />
                <path d="M7 11.3l2.7 2.7 5.3-5.6" stroke={THEME.emeraldLight} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            }
          >
            {criteria.map((criterion, i) => (
              <div key={criterion.id} style={{ ...fadeUp(26 + i * 4, 16), display: "flex", alignItems: "flex-start", gap: 14 }}>
                <span
                  style={{
                    flexShrink: 0,
                    marginTop: 3,
                    padding: "3px 9px",
                    borderRadius: 7,
                    fontSize: 15,
                    fontWeight: 800,
                    letterSpacing: "0.08em",
                    textTransform: "uppercase",
                    color: THEME.emeraldLight,
                    background: "rgba(16,185,129,0.14)",
                    border: "1px solid rgba(52,211,153,0.32)",
                  }}
                >
                  {criterion.id}
                </span>
                <div style={{ fontSize: 24, lineHeight: 1.35, color: "#E2E8F0" }}>{criterion.label}</div>
              </div>
            ))}
            {extraCriteria > 0 ? <div style={{ fontSize: 21, color: THEME.textDim }}>+ {extraCriteria} critérios</div> : null}
          </Card>
        </div>
      </div>
      <CaptionsBar words={scene.words} hideAfterFrame={scene.durationInFrames - manifest.transitionFrames} />
    </AbsoluteFill>
  );
};
