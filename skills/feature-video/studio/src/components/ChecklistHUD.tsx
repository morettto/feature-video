import React from "react";
import { spring, useCurrentFrame, useVideoConfig } from "remotion";
import { tint, LAYOUT, THEME } from "../types";

export type CriterionStatus = "pending" | "active" | "done";

export interface HudItem {
  id: string;
  label: string;
  status: CriterionStatus;
  /** Frames desde a ultima mudanca de status (anima o "pop" do check). */
  framesSinceChange: number;
}

const StatusIcon: React.FC<{ status: CriterionStatus; since: number }> = ({ status, since }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  if (status === "done") {
    const pop = spring({ frame: since, fps, config: { damping: 11, stiffness: 170 }, durationInFrames: 20 });
    const draw = spring({ frame: since - 3, fps, config: { damping: 200 }, durationInFrames: 12 });
    return (
      <svg width={30} height={30} viewBox="0 0 30 30" style={{ flexShrink: 0, transform: `scale(${0.55 + 0.45 * pop})` }}>
        <circle cx={15} cy={15} r={14} fill={THEME.emerald} />
        <path
          d="M8.5 15.5l4.2 4.2 8.8-9.2"
          fill="none"
          stroke="#FFFFFF"
          strokeWidth={2.8}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray={22}
          strokeDashoffset={22 * (1 - draw)}
        />
      </svg>
    );
  }
  if (status === "active") {
    const t = (frame % 40) / 40;
    return (
      <svg width={30} height={30} viewBox="0 0 30 30" style={{ flexShrink: 0, overflow: "visible" }}>
        <circle cx={15} cy={15} r={8 + t * 8} fill="none" stroke={THEME.indigo} strokeWidth={2} opacity={0.9 * (1 - t)} />
        <circle cx={15} cy={15} r={13} fill="none" stroke={THEME.indigoLight} strokeWidth={2} opacity={0.55} />
        <circle cx={15} cy={15} r={6 + Math.sin(frame / 5) * 1.2} fill={THEME.indigo} />
      </svg>
    );
  }
  return (
    <svg width={30} height={30} viewBox="0 0 30 30" style={{ flexShrink: 0 }}>
      <circle cx={15} cy={15} r={12.5} fill="none" stroke="#475569" strokeWidth={2} />
    </svg>
  );
};

export const ChecklistHUD: React.FC<{ items: HudItem[]; opacity: number; slide: number }> = ({ items, opacity, slide }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const compact = items.length > 6;
  const dense = items.length > 8;
  const done = items.filter((i) => i.status === "done").length;
  // progresso suave: cada item concluido "enche" a barra com spring
  const smoothDone = items.reduce(
    (acc, i) => acc + (i.status === "done" ? spring({ frame: i.framesSinceChange, fps, config: { damping: 200 }, durationInFrames: 18 }) : 0),
    0,
  );
  const progress = items.length ? smoothDone / items.length : 0;

  return (
    <div
      style={{
        position: "absolute",
        left: LAYOUT.hud.x,
        top: LAYOUT.hud.y,
        width: LAYOUT.hud.width,
        opacity,
        transform: `translateX(${(1 - slide) * 36}px)`,
        background: THEME.panel,
        border: `1px solid ${THEME.panelBorder}`,
        borderRadius: 22,
        padding: "22px 18px 18px",
        boxShadow: "0 30px 80px rgba(0,0,0,0.45), inset 0 1px 0 rgba(255,255,255,0.05)",
        backdropFilter: "blur(18px)",
        fontFamily: THEME.fontFamily,
        color: THEME.text,
      }}
    >
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", padding: "0 6px" }}>
        <div style={{ fontSize: 15, fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase", color: THEME.textMuted }}>
          Critérios de aceite
        </div>
        <div style={{ fontSize: 22, fontWeight: 800, fontVariantNumeric: "tabular-nums", color: done === items.length ? THEME.emeraldLight : THEME.text }}>
          {done}/{items.length}
        </div>
      </div>
      <div style={{ height: 6, borderRadius: 99, background: "rgba(255,255,255,0.08)", margin: "14px 6px 16px", overflow: "hidden" }}>
        <div
          style={{
            height: "100%",
            width: `${progress * 100}%`,
            borderRadius: 99,
            background: `linear-gradient(90deg, ${THEME.indigo}, ${THEME.emerald})`,
          }}
        />
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: dense ? 2 : compact ? 4 : 8 }}>
        {items.map((item) => {
          const active = item.status === "active";
          const isDone = item.status === "done";
          const glow = active ? 0.5 + 0.5 * Math.sin(frame / 8) : 0;
          return (
            <div
              key={item.id}
              style={{
                display: "flex",
                gap: dense ? 10 : 14,
                alignItems: "flex-start",
                padding: dense ? "4px 8px" : compact ? "9px 10px" : "12px 12px",
                borderRadius: 14,
                background: active ? `${tint(THEME.indigo, 0.14)}` : isDone ? "rgba(16,185,129,0.06)" : "transparent",
                border: `1px solid ${active ? tint(THEME.indigoLight, 0.35 + 0.25 * glow) : "transparent"}`,
              }}
            >
              <div style={{ flexShrink: 0, transform: dense ? "scale(0.7)" : undefined, transformOrigin: "top left", width: dense ? 21 : 30, height: dense ? 21 : 30 }}>
                <StatusIcon status={item.status} since={item.framesSinceChange} />
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div
                  style={{
                    fontSize: dense ? 10 : 12.5,
                    fontWeight: 700,
                    letterSpacing: "0.12em",
                    textTransform: "uppercase",
                    color: active ? THEME.indigoLight : isDone ? THEME.emeraldLight : THEME.textDim,
                  }}
                >
                  {item.id}
                  {active ? " · validando agora" : isDone ? " · comprovado" : ""}
                </div>
                <div
                  style={{
                    marginTop: dense ? 2 : 4,
                    fontSize: dense ? 14 : compact ? 17 : 19,
                    lineHeight: 1.28,
                    fontWeight: active ? 650 : 500,
                    color: active ? THEME.text : isDone ? THEME.textMuted : "#7C8AA0",
                    display: "-webkit-box",
                    WebkitLineClamp: dense ? 2 : 3,
                    WebkitBoxOrient: "vertical",
                    overflow: "hidden",
                  }}
                >
                  {item.label}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
