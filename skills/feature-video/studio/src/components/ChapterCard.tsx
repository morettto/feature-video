import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { CHAPTER_SEC, LAYOUT, THEME, tint } from "../types";

const CLAMP = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

/**
 * Cartao de capitulo didatico no inicio do criterio: "Criterio 2 de 3", o texto do criterio e
 * "O que observar". Aparece por cima do navegador com vidro fosco e sai antes da acao principal.
 */
export const ChapterCard: React.FC<{ index: number; total: number; label: string; lookFor?: string }> = ({ index, total, label, lookFor }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const end = Math.round(CHAPTER_SEC * fps);
  if (frame > end) return null;
  const enter = spring({ frame, fps, config: { damping: 18, stiffness: 140 }, durationInFrames: 18 });
  const exit = interpolate(frame, [end - 10, end], [1, 0], CLAMP);
  const { browser } = LAYOUT;
  const cx = browser.x + browser.contentWidth / 2;
  const cy = browser.y + browser.chromeHeight + browser.contentHeight / 2;
  const bar = interpolate(frame, [4, end - 8], [0, 1], CLAMP);

  return (
    <div style={{ position: "absolute", inset: 0, pointerEvents: "none", opacity: exit }}>
      <div
        style={{
          position: "absolute",
          left: browser.x,
          top: browser.y,
          width: browser.contentWidth,
          height: browser.contentHeight + browser.chromeHeight,
          borderRadius: 18,
          background: `radial-gradient(circle at 50% 50%, ${tint(THEME.bg, 0.55)}, ${tint(THEME.bg, 0.82)})`,
          backdropFilter: `blur(${6 * enter}px)`,
          opacity: enter,
        }}
      />
      <div
        style={{
          position: "absolute",
          left: cx,
          top: cy,
          width: 980,
          transform: `translate(-50%, -50%) scale(${0.92 + 0.08 * enter}) translateY(${(1 - enter) * 24}px)`,
          opacity: enter,
          textAlign: "center",
          fontFamily: THEME.fontFamily,
          color: THEME.text,
        }}
      >
        <div style={{ display: "inline-flex", alignItems: "center", gap: 14, fontSize: 20, fontWeight: 800, letterSpacing: "0.16em", textTransform: "uppercase", color: THEME.indigoLight }}>
          <span style={{ width: 40, height: 2, background: THEME.indigoLight, opacity: 0.6 }} />
          Critério {index} de {total}
          <span style={{ width: 40, height: 2, background: THEME.indigoLight, opacity: 0.6 }} />
        </div>
        <div style={{ marginTop: 18, fontSize: label.length > 60 ? 46 : 56, fontWeight: 800, lineHeight: 1.12, letterSpacing: "-0.025em" }}>{label}</div>
        {lookFor ? (
          <div
            style={{
              marginTop: 26,
              display: "inline-flex",
              alignItems: "center",
              gap: 12,
              padding: "12px 22px",
              borderRadius: 14,
              background: tint(THEME.amber, 0.12),
              border: `1px solid ${tint(THEME.amber, 0.45)}`,
              color: "#FDE68A",
              fontSize: 24,
              fontWeight: 600,
            }}
          >
            <span style={{ fontWeight: 800, color: THEME.amber }}>O que observar:</span> {lookFor}
          </div>
        ) : null}
        <div style={{ margin: "30px auto 0", width: 320, height: 4, borderRadius: 4, background: "rgba(255,255,255,0.1)", overflow: "hidden" }}>
          <div style={{ width: `${bar * 100}%`, height: "100%", background: `linear-gradient(90deg, ${THEME.indigo}, ${THEME.emerald})` }} />
        </div>
      </div>
    </div>
  );
};

/** Lembrete discreto e persistente do que observar, no cabecalho da cena (depois do capitulo). */
export const LookForPill: React.FC<{ text: string; delayFrames: number; opacity?: number }> = ({ text, delayFrames, opacity = 1 }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({ frame: frame - delayFrames, fps, config: { damping: 200 }, durationInFrames: 16 });
  if (frame < delayFrames) return null;
  return (
    <div
      style={{
        position: "absolute",
        right: 1920 - (LAYOUT.browser.x + LAYOUT.browser.contentWidth),
        top: LAYOUT.header.y + 2,
        height: LAYOUT.header.height - 4,
        maxWidth: 760,
        display: "flex",
        alignItems: "center",
        gap: 10,
        padding: "0 16px",
        borderRadius: 10,
        background: tint(THEME.amber, 0.1),
        border: `1px solid ${tint(THEME.amber, 0.38)}`,
        color: "#FDE68A",
        fontFamily: THEME.fontFamily,
        fontSize: 18,
        fontWeight: 600,
        whiteSpace: "nowrap",
        overflow: "hidden",
        textOverflow: "ellipsis",
        opacity: Math.min(enter, opacity),
        transform: `translateX(${(1 - enter) * 16}px)`,
      }}
    >
      <span style={{ fontWeight: 800, color: THEME.amber, letterSpacing: "0.06em", textTransform: "uppercase", fontSize: 14 }}>Observe</span>
      <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{text}</span>
    </div>
  );
};
