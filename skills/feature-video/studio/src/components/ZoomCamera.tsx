import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { PROOF_ACTIONS, THEME, type TelemetryAction, type TelemetryEvent, type UrlMark } from "../types";

interface ZoomCameraProps {
  telemetry: TelemetryEvent[];
  urlTimeline?: UrlMark[];
  /** Viewport de layout em que a gravacao foi feita (so para escalar as coordenadas 1280x720). */
  viewportWidth?: number;
  viewportHeight?: number;
  /** Tamanho exibido do video (area de conteudo do BrowserFrame). */
  width: number;
  height: number;
  /** Quanto tempo o destaque segura cada evento (s). */
  holdSec?: number;
  children: React.ReactNode;
}

const CLAMP = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

const ACTION_COLORS: Partial<Record<TelemetryAction, string>> = {
  error_shown: THEME.red,
  success_shown: THEME.emerald,
  field_appeared: THEME.indigo,
  field_disappeared: THEME.amber,
  loading_start: THEME.amber,
  loading_end: THEME.indigo,
  highlight: THEME.violet,
};

const BadgeIcon: React.FC<{ action: TelemetryAction; frame: number }> = ({ action, frame }) => {
  const common = { width: 22, height: 22, viewBox: "0 0 22 22", fill: "none" } as const;
  if (action === "error_shown") {
    return (
      <svg {...common}>
        <circle cx={11} cy={11} r={10} fill="rgba(255,255,255,0.22)" />
        <path d="M11 6v6.2" stroke="#fff" strokeWidth={2.4} strokeLinecap="round" />
        <circle cx={11} cy={15.6} r={1.4} fill="#fff" />
      </svg>
    );
  }
  if (action === "success_shown" || action === "loading_end") {
    return (
      <svg {...common}>
        <circle cx={11} cy={11} r={10} fill="rgba(255,255,255,0.22)" />
        <path d="M6.5 11.3l3 3 6-6.4" stroke="#fff" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (action === "loading_start") {
    return (
      <svg {...common} style={{ transform: `rotate(${frame * 12}deg)` }}>
        <circle cx={11} cy={11} r={8} stroke="rgba(255,255,255,0.3)" strokeWidth={2.6} />
        <path d="M11 3a8 8 0 0 1 8 8" stroke="#fff" strokeWidth={2.6} strokeLinecap="round" />
      </svg>
    );
  }
  if (action === "field_disappeared") {
    return (
      <svg {...common}>
        <circle cx={11} cy={11} r={10} fill="rgba(255,255,255,0.22)" />
        <path d="M6.5 11h9" stroke="#fff" strokeWidth={2.4} strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <circle cx={11} cy={11} r={10} fill="rgba(255,255,255,0.22)" />
      <path d="M11 6.5v9M6.5 11h9" stroke="#fff" strokeWidth={2.4} strokeLinecap="round" />
    </svg>
  );
};

/**
 * Tela SEMPRE em visao geral (sem zoom de camera: zoom escondia contexto e ampliava defeitos da captura).
 * Os eventos de prova ganham borda + badge para apontar o que observar.
 */
export const ZoomCamera: React.FC<ZoomCameraProps> = ({ telemetry, urlTimeline = [], viewportWidth, viewportHeight, width, height, holdSec = 3, children }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const k = width / (viewportWidth ?? 1280);
  const ky = height / (viewportHeight ?? 720);

  const proofs = telemetry.filter((e) => e.box && PROOF_ACTIONS.includes(e.action)).sort((a, b) => a.timeSec - b.timeSec);
  const t = frame / fps;
  // o destaque some quando a tela muda: proximo evento ou troca de pagina
  const changes = [...telemetry.map((e) => e.timeSec), ...urlTimeline.map((u) => u.timeSec)];

  return (
    <div style={{ position: "absolute", inset: 0, overflow: "hidden" }}>
      <div style={{ position: "absolute", left: 0, top: 0, width, height }}>{children}</div>
      {proofs.map((ev, i) => {
        const box = ev.box!;
        const end = Math.min(ev.timeSec + holdSec + 1, ...changes.filter((c) => c > ev.timeSec + 0.01));
        if (t < ev.timeSec - 0.05 || t > end) return null;
        const opacity = Math.min(interpolate(t, [ev.timeSec, ev.timeSec + 0.2], [0, 1], CLAMP), interpolate(t, [end - 0.2, end], [1, 0], CLAMP));
        const color = ACTION_COLORS[ev.action] ?? THEME.indigo;
        const pad = 7;
        const left = box.x * k - pad;
        const top = box.y * ky - pad;
        const w = box.width * k + pad * 2;
        const h = box.height * ky + pad * 2;
        // Badge como "etiqueta" no canto superior direito, montada sobre a borda: quase nunca cobre
        // conteudo (textos de UI costumam ser alinhados a esquerda). Perto do topo, desce para a borda de baixo.
        const badgeH = 36;
        const estimatedW = ev.label.length * 10.6 + 58;
        const onBottom = top - badgeH / 2 < 6;
        const badgeTop = onBottom ? top + h - badgeH / 2 : top - badgeH / 2;
        const anchorLeft = left + w - 16 - estimatedW < 8; // caixa estreita colada a esquerda
        const badgePlacement: React.CSSProperties = anchorLeft
          ? { left: Math.max(8, left + 12), top: badgeTop }
          : { right: Math.max(8, width - (left + w) + 16), top: badgeTop };
        const enter = spring({ frame: frame - Math.round(ev.timeSec * fps), fps, config: { damping: 14, stiffness: 160 }, durationInFrames: 16 });
        return (
          <React.Fragment key={`${ev.action}-${ev.timeSec}-${i}`}>
            <div
              style={{
                position: "absolute",
                left,
                top,
                width: w,
                height: h,
                borderRadius: 12,
                border: `3px solid ${color}`,
                boxShadow: `0 0 0 5px ${color}2E, 0 0 28px ${color}77`,
                opacity,
                pointerEvents: "none",
              }}
            />
            <div
              style={{
                position: "absolute",
                ...badgePlacement,
                height: badgeH,
                boxSizing: "border-box",
                display: "flex",
                alignItems: "center",
                gap: 8,
                whiteSpace: "nowrap",
                padding: "0 15px 0 8px",
                borderRadius: 999,
                background: color,
                color: "#FFFFFF",
                fontFamily: THEME.fontFamily,
                fontSize: 19,
                fontWeight: 700,
                letterSpacing: "-0.005em",
                boxShadow: `0 10px 26px ${color}66, 0 2px 6px rgba(0,0,0,0.25), 0 0 0 2px rgba(255,255,255,0.9)`,
                opacity,
                transform: `translateY(${(1 - enter) * (onBottom ? -8 : 8)}px) scale(${0.85 + 0.15 * enter})`,
                transformOrigin: anchorLeft ? "left center" : "right center",
                pointerEvents: "none",
              }}
            >
              <BadgeIcon action={ev.action} frame={frame} />
              {ev.label}
            </div>
          </React.Fragment>
        );
      })}
    </div>
  );
};
