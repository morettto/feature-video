import React from "react";
import { useCurrentFrame } from "remotion";
import { tint, THEME } from "../types";

interface BrowserFrameProps {
  url: string;
  width: number;
  contentHeight: number;
  chromeHeight: number;
  /** Tempo da cena (s) exibido no indicador de gravacao. */
  elapsedSec: number;
  children: React.ReactNode;
}

export function displayUrl(url: string): { text: string; secure: boolean } {
  if (!url) return { text: "", secure: false };
  if (url.startsWith("file:")) {
    const name = decodeURIComponent(url.split(/[\\/]/).pop() ?? "");
    return { text: `arquivo local / ${name}`, secure: false };
  }
  return { text: url.replace(/^https?:\/\//, "").replace(/\/$/, ""), secure: url.startsWith("https://") };
}

const Dot: React.FC<{ color: string }> = ({ color }) => (
  <div style={{ width: 13, height: 13, borderRadius: 99, background: color, boxShadow: "inset 0 0 0 0.5px rgba(0,0,0,0.25)" }} />
);

const NavIcon: React.FC<{ d: string }> = ({ d }) => (
  <svg width={20} height={20} viewBox="0 0 20 20" fill="none">
    <path d={d} stroke="#64748B" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/** Moldura de navegador elegante com barra de URL e indicador de gravacao (REC). */
export const BrowserFrame: React.FC<BrowserFrameProps> = ({ url, width, contentHeight, chromeHeight, elapsedSec, children }) => {
  const frame = useCurrentFrame();
  const { text, secure } = displayUrl(url);
  const blink = 0.45 + 0.55 * Math.abs(Math.sin(frame / 14));
  const mm = String(Math.floor(elapsedSec / 60)).padStart(2, "0");
  const ss = String(Math.floor(elapsedSec % 60)).padStart(2, "0");

  return (
    <div
      style={{
        width,
        borderRadius: 18,
        overflow: "hidden",
        background: "#0F1424",
        border: "1px solid rgba(255,255,255,0.10)",
        boxShadow: `0 50px 120px rgba(0,0,0,0.55), 0 0 0 1px ${tint(THEME.indigo, 0.10)}, 0 0 90px ${tint(THEME.indigo, 0.14)}`,
      }}
    >
      <div
        style={{
          height: chromeHeight,
          display: "flex",
          alignItems: "center",
          gap: 16,
          padding: "0 18px",
          background: "linear-gradient(180deg, #161C2F 0%, #121829 100%)",
          borderBottom: "1px solid rgba(255,255,255,0.06)",
          fontFamily: THEME.fontFamily,
        }}
      >
        <div style={{ display: "flex", gap: 8 }}>
          <Dot color="#FF5F57" />
          <Dot color="#FEBC2E" />
          <Dot color="#28C840" />
        </div>
        <div style={{ display: "flex", gap: 6, marginLeft: 6 }}>
          <NavIcon d="M12 4.5L6.5 10l5.5 5.5" />
          <NavIcon d="M8 4.5l5.5 5.5L8 15.5" />
          <NavIcon d="M15.5 10a5.5 5.5 0 1 1-1.6-3.9M15.5 4v3.5H12" />
        </div>
        <div
          style={{
            flex: 1,
            height: 30,
            borderRadius: 9,
            background: "rgba(255,255,255,0.06)",
            border: "1px solid rgba(255,255,255,0.05)",
            display: "flex",
            alignItems: "center",
            gap: 10,
            padding: "0 14px",
            minWidth: 0,
          }}
        >
          <svg width={14} height={14} viewBox="0 0 14 14" fill="none" style={{ flexShrink: 0 }}>
            {secure ? (
              <path d="M4 6V4.5a3 3 0 0 1 6 0V6M3 6h8v6H3z" stroke={THEME.emeraldLight} strokeWidth={1.4} strokeLinejoin="round" />
            ) : (
              <circle cx={7} cy={7} r={5.5} stroke="#94A3B8" strokeWidth={1.4} />
            )}
          </svg>
          <span
            style={{
              fontSize: 16,
              color: "#CBD5E1",
              fontFamily: THEME.monoFamily,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {text}
          </span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 15, fontWeight: 700, color: "#FCA5A5", letterSpacing: "0.06em" }}>
          <div style={{ width: 10, height: 10, borderRadius: 99, background: THEME.red, opacity: blink, boxShadow: `0 0 10px ${THEME.red}` }} />
          REC
          <span style={{ color: THEME.textMuted, fontWeight: 600, fontVariantNumeric: "tabular-nums", letterSpacing: 0 }}>
            {mm}:{ss}
          </span>
        </div>
      </div>
      <div style={{ position: "relative", width, height: contentHeight, overflow: "hidden", background: "#FFFFFF" }}>{children}</div>
    </div>
  );
};
