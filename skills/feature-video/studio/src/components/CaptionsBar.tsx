import React, { useMemo } from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { chunkWords, LAYOUT, THEME, type WordTiming } from "../types";

interface CaptionsBarProps {
  words: WordTiming[];
  /** Centro horizontal da faixa (px). Padrao: centro do quadro. */
  centerX?: number;
  maxWidth?: number;
  bottom?: number;
  maxWordsPerLine?: number;
  /** Esconde a legenda a partir deste frame da cena (evita sobrepor a legenda da proxima cena na transicao). */
  hideAfterFrame?: number;
}

const CLAMP = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

/**
 * Legendas sincronizadas palavra por palavra: blocos de no maximo 6 palavras, com a palavra
 * falada no milissegundo atual destacada em cor vibrante.
 */
export const CaptionsBar: React.FC<CaptionsBarProps> = ({
  words,
  centerX = LAYOUT.canvas.width / 2,
  maxWidth = LAYOUT.captions.cardMaxWidth,
  bottom = LAYOUT.captions.bottom,
  maxWordsPerLine = 6,
  hideAfterFrame,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const chunks = useMemo(() => chunkWords(words, maxWordsPerLine), [words, maxWordsPerLine]);
  const currentMs = (frame / fps) * 1000;

  let index = -1;
  for (let i = 0; i < chunks.length; i++) if (chunks[i].startMs <= currentMs + 80) index = i;
  if (index < 0) return null;

  const chunk = chunks[index];
  const next = chunks[index + 1];
  const lingerUntil = next ? Math.min(next.startMs, chunk.endMs + 900) : chunk.endMs + 900;
  let opacity = interpolate(currentMs, [lingerUntil - 1, lingerUntil + 180], [1, 0], CLAMP);
  if (hideAfterFrame !== undefined) opacity = Math.min(opacity, interpolate(frame, [hideAfterFrame - 6, hideAfterFrame], [1, 0], CLAMP));
  if (opacity <= 0.001) return null;

  const enterFrame = Math.round((chunk.startMs / 1000) * fps) - 2;
  const enter = spring({ frame: frame - enterFrame, fps, config: { damping: 200 }, durationInFrames: 8 });

  // palavra ativa = ultima que ja comecou (ponte em pausas curtas para nao piscar)
  let activeIndex = -1;
  chunk.words.forEach((w, i) => {
    if (w.startMs <= currentMs) activeIndex = i;
  });
  if (activeIndex >= 0 && currentMs > chunk.words[activeIndex].endMs + 250) activeIndex = -2; // fala terminou

  return (
    <div
      style={{
        position: "absolute",
        left: centerX - maxWidth / 2,
        width: maxWidth,
        bottom,
        display: "flex",
        justifyContent: "center",
        pointerEvents: "none",
      }}
    >
      <div
        style={{
          opacity: opacity * enter,
          transform: `translateY(${(1 - enter) * 12}px)`,
          maxWidth,
          background: "rgba(7, 10, 19, 0.84)",
          border: `1px solid ${THEME.panelBorder}`,
          borderRadius: 18,
          padding: "13px 30px 15px",
          boxShadow: "0 14px 44px rgba(0,0,0,0.5)",
          fontFamily: THEME.fontFamily,
          fontSize: 40,
          fontWeight: 650,
          lineHeight: 1.25,
          letterSpacing: "-0.01em",
          textAlign: "center",
        }}
      >
        {chunk.words.map((w, i) => {
          const isActive = i === activeIndex;
          const spoken = activeIndex === -2 || (activeIndex >= 0 && i < activeIndex);
          const pop = isActive ? spring({ frame: frame - Math.round((w.startMs / 1000) * fps), fps, config: { damping: 200 }, durationInFrames: 5 }) : 0;
          return (
            <React.Fragment key={`${i}-${w.startMs}`}>
              {i > 0 ? " " : null}
              <span
                style={{
                  display: "inline-block",
                  margin: "0 0.07em",
                  color: isActive ? THEME.emeraldLight : spoken ? THEME.text : "rgba(248,250,252,0.42)",
                  transform: `scale(${1 + 0.03 * pop})`,
                  transformOrigin: "50% 60%",
                  textShadow: isActive ? "0 0 22px rgba(52,211,153,0.55)" : "none",
                }}
              >
                {w.word}
              </span>
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
};
