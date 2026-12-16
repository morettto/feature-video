import React, { useMemo } from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { PROOF_ACTIONS, THEME, type TelemetryAction, type TelemetryEvent, type UrlMark } from "../types";

/** Estado da camera: escala + ponto focal normalizado (0..1) no viewport gravado. */
interface Cam {
  s: number;
  fx: number;
  fy: number;
}

interface Keyframe {
  frame: number;
  target: Cam;
  durationInFrames: number;
}

interface ZoomCameraProps {
  telemetry: TelemetryEvent[];
  urlTimeline?: UrlMark[];
  viewportWidth: number;
  viewportHeight: number;
  /** Tamanho exibido do video (area de conteudo do BrowserFrame). */
  width: number;
  height: number;
  /** Quanto tempo o zoom segura cada evento antes de voltar a visao geral (s). */
  holdSec?: number;
  children: React.ReactNode;
}

const OVERVIEW: Cam = { s: 1, fx: 0.5, fy: 0.5 };
/** Abaixo disso o zoom nao ajuda a ler. */
const MIN_ZOOM = 1.15;
/** Um zoom que nao fica na tela por pelo menos este tempo (s) vira tremida: nao acontece. */
const MIN_ZOOM_SEC = 1.5;
const CLAMP = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const mix = (a: Cam, b: Cam, t: number): Cam => ({
  s: a.s + (b.s - a.s) * t,
  fx: a.fx + (b.fx - a.fx) * t,
  fy: a.fy + (b.fy - a.fy) * t,
});

const ACTION_COLORS: Partial<Record<TelemetryAction, string>> = {
  error_shown: THEME.red,
  success_shown: THEME.emerald,
  field_appeared: THEME.indigo,
  field_disappeared: THEME.amber,
  loading_start: THEME.amber,
  loading_end: THEME.indigo,
  highlight: THEME.violet,
};

function targetFor(ev: TelemetryEvent, vw: number, vh: number): Cam {
  if (!ev.box) return OVERVIEW;
  const desired = ev.zoomScale ?? 1; // a gravacao so pede zoom quando o elemento nao da para ler
  // nunca corta elementos grandes: limita o zoom para o elemento (com folga) caber no quadro
  const fit = Math.min(vw / (ev.box.width * 1.3), vh / (ev.box.height * 1.6));
  const s = Math.min(desired, fit);
  if (s < MIN_ZOOM) return OVERVIEW; // aproximacao que nao muda a leitura so esconde contexto
  return { s, fx: (ev.box.x + ev.box.width / 2) / vw, fy: (ev.box.y + ev.box.height / 2) / vh };
}

/** Keyframes so dos eventos que precisam de zoom: entra, segura ate +holdSec (ou ate a tela mudar de assunto) e volta. */
function buildKeyframes(events: TelemetryEvent[], fps: number, vw: number, vh: number, holdSec: number): Keyframe[] {
  const sorted = [...events].sort((a, b) => a.timeSec - b.timeSec);
  const keyframes: Keyframe[] = [];
  const push = (kf: Keyframe) => {
    const last = keyframes[keyframes.length - 1];
    if (last && kf.frame - last.frame < 6) {
      last.target = kf.target; // eventos quase simultaneos: o mais recente vence, sem "tremer"
      last.durationInFrames = kf.durationInFrames;
      return;
    }
    keyframes.push(kf);
  };
  sorted.forEach((ev, i) => {
    const start = Math.round(ev.timeSec * fps);
    const next = sorted[i + 1];
    const nextStart = next ? Math.round(next.timeSec * fps) : Infinity;
    const target = targetFor(ev, vw, vh);
    const nextZooms = !!next && targetFor(next, vw, vh).s > 1;
    if (target.s === 1 || (!nextZooms && nextStart - start < MIN_ZOOM_SEC * fps)) {
      if (keyframes.length && keyframes[keyframes.length - 1].target.s > 1) push({ frame: start, target: OVERVIEW, durationInFrames: Math.round(0.8 * fps) });
      return;
    }
    push({ frame: start, target, durationInFrames: Math.round(0.8 * fps) });
    const end = start + Math.round(holdSec * fps);
    // outro zoom logo em seguida: desliza direto, sem afastar e aproximar de novo
    if (end < nextStart && !(nextZooms && nextStart - end < 1.5 * fps)) push({ frame: end, target: OVERVIEW, durationInFrames: Math.round(0.8 * fps) });
  });
  return keyframes;
}

/** Camera continua: cada keyframe parte do estado REAL da camera no instante em que comeca. */
function cameraAt(frame: number, keyframes: Keyframe[], fps: number): Cam {
  let from = OVERVIEW;
  let current = OVERVIEW;
  for (let i = 0; i < keyframes.length; i++) {
    const kf = keyframes[i];
    if (frame < kf.frame) break;
    const nextFrame = keyframes[i + 1]?.frame;
    const at = nextFrame !== undefined && frame >= nextFrame ? nextFrame : frame;
    const progress = spring({ frame: at - kf.frame, fps, config: { damping: 200 }, durationInFrames: kf.durationInFrames });
    current = mix(from, kf.target, progress);
    from = current;
  }
  return current;
}

/** scale + translate que centralizam o foco sem nunca expor bordas vazias. */
function toTransform(cam: Cam, width: number, height: number) {
  const s = Math.max(1, cam.s);
  const tx = clamp(width / 2 - s * cam.fx * width, width - s * width, 0);
  const ty = clamp(height / 2 - s * cam.fy * height, height - s * height, 0);
  return { s, tx, ty };
}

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
 * Tela cheia por padrao. So aproxima quando a gravacao mediu que o elemento nao da para ler
 * (letra miuda, icone pequeno). Os eventos de prova ganham borda + badge sem mexer na camera.
 */
export const ZoomCamera: React.FC<ZoomCameraProps> = ({ telemetry, urlTimeline = [], viewportWidth, viewportHeight, width, height, holdSec = 3, children }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const keyframes = useMemo(() => buildKeyframes(telemetry, fps, viewportWidth, viewportHeight, holdSec), [telemetry, fps, viewportWidth, viewportHeight, holdSec]);
  const cam = cameraAt(frame, keyframes, fps);
  const { s, tx, ty } = toTransform(cam, width, height);
  const k = width / viewportWidth; // pixels exibidos por pixel gravado

  const proofs = telemetry.filter((e) => e.box && PROOF_ACTIONS.includes(e.action)).sort((a, b) => a.timeSec - b.timeSec);
  const t = frame / fps;
  // o destaque some quando a tela muda: proximo evento ou troca de pagina
  const changes = [...telemetry.map((e) => e.timeSec), ...urlTimeline.map((u) => u.timeSec)];

  return (
    <div style={{ position: "absolute", inset: 0, overflow: "hidden" }}>
      <div style={{ position: "absolute", left: 0, top: 0, width, height, transformOrigin: "0 0", transform: `translate(${tx}px, ${ty}px) scale(${s})` }}>
        {children}
      </div>
      {proofs.map((ev, i) => {
        const box = ev.box!;
        const end = Math.min(ev.timeSec + holdSec + 1, ...changes.filter((c) => c > ev.timeSec + 0.01));
        if (t < ev.timeSec - 0.05 || t > end) return null;
        const opacity = Math.min(interpolate(t, [ev.timeSec, ev.timeSec + 0.2], [0, 1], CLAMP), interpolate(t, [end - 0.2, end], [1, 0], CLAMP));
        const color = ACTION_COLORS[ev.action] ?? THEME.indigo;
        const pad = 7;
        const left = tx + s * box.x * k - pad;
        const top = ty + s * box.y * k - pad;
        const w = s * box.width * k + pad * 2;
        const h = s * box.height * k + pad * 2;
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
