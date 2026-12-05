import React, { useEffect, useMemo, useState } from "react";
import {
  AbsoluteFill,
  Audio,
  OffthreadVideo,
  continueRender,
  delayRender,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { createTikTokStyleCaptions, type Caption, type TikTokPage } from "@remotion/captions";

export type AutoCaptionWord = Caption & {
  energy?: number;
  segmentIndex?: number;
  pageBreakAfter?: boolean;
};

export type DirectorSafeZones = {
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
  lowerRightStartY?: number;
  topPct?: number;
  bottomPct?: number;
  leftPct?: number;
  rightPct?: number;
  [key: string]: unknown;
};

export type DirectorStyle = {
  fontFamily?: string;
  fontSize?: number;
  color?: string;
  activeColor?: string;
  accentColor?: string;
  backgroundColor?: string;
  strokeColor?: string;
  [key: string]: unknown;
};

export type DirectorContext = {
  schemaVersion?: string;
  projectId?: string;
  project_id?: string;
  title?: string;
  width?: number;
  height?: number;
  fps?: number;
  duration?: number;
  durationInFrames?: number;
  aspectRatio?: string;
  segments?: Array<Record<string, unknown>>;
  words?: Array<Record<string, unknown>>;
  style?: DirectorStyle | null;
  fonts?: string[];
  safeZones?: DirectorSafeZones | null;
  safeZonesAll?: Record<string, DirectorSafeZones>;
  subjectZones?: Array<Record<string, unknown>>;
  assets?: Array<Record<string, unknown>>;
  audio?: Record<string, unknown> | null;
  hasSourceVideo?: boolean;
  sourceVideo?: string | null;
  sourceVideoUrl?: string | null;
  hasSourceAudio?: boolean;
  sourceAudio?: string | null;
  tone?: string;
  topic?: string;
  bpm?: number;
  summary?: string;
  [key: string]: unknown;
};

export type StarterSceneProps = {
  title: string;
  subtitle: string;
  accentColor: string;
  fps: number;
  durationInFrames: number;
  width: number;
  height: number;
  captions: AutoCaptionWord[];
  fonts?: string[];
  transparent?: boolean;
  directorContext?: DirectorContext | null;
  sourceVideo?: string | null;
  sourceAudio?: string | null;
};

const FALLBACK_FONT_STACK = "'Space Grotesk', 'Inter', system-ui, sans-serif";
const GENERIC_FONT_FAMILIES = new Set([
  "serif",
  "sans-serif",
  "monospace",
  "cursive",
  "fantasy",
  "system-ui",
  "ui-sans-serif",
  "ui-serif",
  "ui-monospace",
]);

const DEMO_WORDS = [
  "AutoCaption",
  " Remotion",
  " Studio",
  " renders",
  " deterministic",
  " 60fps",
  " motion.",
];

function formatFontFamilyToken(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) {
    return "";
  }
  if (
    cleaned.includes(",") ||
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'")) ||
    GENERIC_FONT_FAMILIES.has(cleaned.toLowerCase())
  ) {
    return cleaned;
  }
  return `'${cleaned.replace(/'/g, "\\'")}'`;
}

function resolvePrimaryFontName(
  directorContext?: DirectorContext | null,
  fonts?: string[]
): string | null {
  const styleFont =
    typeof directorContext?.style?.fontFamily === "string"
      ? directorContext.style.fontFamily.trim()
      : "";
  if (styleFont) {
    return styleFont;
  }

  if (Array.isArray(fonts)) {
    const firstPropFont = fonts.find((f) => typeof f === "string" && f.trim().length > 0);
    if (firstPropFont) {
      return firstPropFont.trim();
    }
  }

  if (Array.isArray(directorContext?.fonts)) {
    const firstCtxFont = directorContext.fonts.find(
      (f) => typeof f === "string" && f.trim().length > 0
    );
    if (firstCtxFont) {
      return firstCtxFont.trim();
    }
  }

  return null;
}

function buildFontStack(primaryFont: string | null): string {
  if (!primaryFont) {
    return FALLBACK_FONT_STACK;
  }
  const formatted = formatFontFamilyToken(primaryFont);
  if (!formatted) {
    return FALLBACK_FONT_STACK;
  }
  return `${formatted}, ${FALLBACK_FONT_STACK}`;
}

function useStagedFonts(primaryFont: string | null): void {
  const [handle] = useState(() =>
    delayRender("Loading staged AutoCaption fonts (public/fonts/fonts.css)")
  );

  useEffect(() => {
    let settled = false;
    const done = () => {
      if (!settled) {
        settled = true;
        window.clearTimeout(timeoutId);
        continueRender(handle);
      }
    };

    const timeoutId = window.setTimeout(done, 3500);

    if (typeof document === "undefined") {
      done();
      return () => {
        window.clearTimeout(timeoutId);
      };
    }

    const waitForFontFaces = async () => {
      try {
        if (document.fonts) {
          if (primaryFont) {
            const firstFamily = primaryFont.split(",")[0]?.trim() || "";
            const quoted = formatFontFamilyToken(firstFamily);
            if (quoted) {
              await Promise.allSettled([
                document.fonts.load(`400 16px ${quoted}`),
                document.fonts.load(`700 16px ${quoted}`),
                document.fonts.load(`800 16px ${quoted}`),
              ]);
            }
          }
          await document.fonts.ready;
        }
      } catch {
        // Never stall rendering if FontFaceSet rejects
      } finally {
        done();
      }
    };

    let href: string;
    try {
      href = staticFile("fonts/fonts.css");
    } catch {
      void waitForFontFaces();
      return () => {
        window.clearTimeout(timeoutId);
      };
    }

    const existing = document.head.querySelector<HTMLLinkElement>(
      'link[data-ac-staged-fonts="true"]'
    );

    if (existing) {
      if (existing.dataset.loaded === "true" || existing.dataset.errored === "true") {
        void waitForFontFaces();
      } else {
        const onExistingLoad = () => {
          existing.dataset.loaded = "true";
          void waitForFontFaces();
        };
        const onExistingError = () => {
          existing.dataset.errored = "true";
          done();
        };
        existing.addEventListener("load", onExistingLoad, { once: true });
        existing.addEventListener("error", onExistingError, { once: true });
        return () => {
          existing.removeEventListener("load", onExistingLoad);
          existing.removeEventListener("error", onExistingError);
          window.clearTimeout(timeoutId);
        };
      }
      return () => {
        window.clearTimeout(timeoutId);
      };
    }

    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    link.dataset.acStagedFonts = "true";

    const onLoad = () => {
      link.dataset.loaded = "true";
      void waitForFontFaces();
    };
    const onError = () => {
      // Standalone scenes without public/fonts/fonts.css hit 404; unblock immediately
      link.dataset.errored = "true";
      done();
    };

    link.addEventListener("load", onLoad, { once: true });
    link.addEventListener("error", onError, { once: true });
    document.head.appendChild(link);

    return () => {
      link.removeEventListener("load", onLoad);
      link.removeEventListener("error", onError);
      window.clearTimeout(timeoutId);
    };
  }, [handle, primaryFont]);
}

function normalizeZoneFraction(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return null;
  }
  const frac = value > 1 ? value / 100 : value;
  return Math.min(0.42, Math.max(0, frac));
}

function resolveMediaUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== "string" || !raw.trim()) {
    return null;
  }
  const trimmed = raw.trim();
  if (/^(https?:|data:|blob:)/i.test(trimmed)) {
    return trimmed;
  }
  return staticFile(trimmed.replace(/^\/+/, ""));
}

function parseHexRgb(hex: string): { r: number; g: number; b: number } {
  const cleaned = (hex || "").trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    return {
      r: parseInt(cleaned[0] + cleaned[0], 16),
      g: parseInt(cleaned[1] + cleaned[1], 16),
      b: parseInt(cleaned[2] + cleaned[2], 16),
    };
  }
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return {
      r: parseInt(cleaned.slice(0, 2), 16),
      g: parseInt(cleaned.slice(2, 4), 16),
      b: parseInt(cleaned.slice(4, 6), 16),
    };
  }
  return { r: 100, g: 244, b: 172 };
}

function formatTimecode(frame: number, fps: number): string {
  const safeFps = Math.max(1, fps);
  const totalSeconds = frame / safeFps;
  const mins = Math.floor(totalSeconds / 60);
  const secs = Math.floor(totalSeconds % 60);
  const subFrames = Math.floor(frame % safeFps);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(mins)}:${pad(secs)}.${pad(subFrames)}`;
}

function buildDemoCaptions(durationMs: number): AutoCaptionWord[] {
  const safeDuration = Math.max(800, durationMs);
  const startOffset = Math.min(200, Math.round(safeDuration * 0.08));
  const usable = Math.max(400, safeDuration * 0.86 - startOffset);
  const step = usable / DEMO_WORDS.length;

  return DEMO_WORDS.map((text, index) => {
    const startMs = Math.round(startOffset + index * step);
    const endMs = Math.max(startMs + 40, Math.round(startOffset + (index + 1) * step));
    const energy = Number((0.45 + 0.45 * Math.abs(Math.sin(index * 1.15 + 0.6))).toFixed(3));
    return {
      text,
      startMs,
      endMs,
      timestampMs: Math.round((startMs + endMs) / 2),
      confidence: 1,
      energy,
      segmentIndex: index <= 2 ? 0 : 1,
      pageBreakAfter: index === 2 || index === DEMO_WORDS.length - 1,
    };
  });
}

function normalizeCaptions(
  raw: AutoCaptionWord[] | undefined,
  durationMs: number
): {
  items: AutoCaptionWord[];
  isDemo: boolean;
} {
  if (!Array.isArray(raw) || raw.length === 0) {
    return { items: buildDemoCaptions(durationMs), isDemo: true };
  }

  const normalized: AutoCaptionWord[] = raw
    .filter((c) => c && typeof c.text === "string" && c.text.trim().length > 0)
    .map((c, idx) => {
      const startMs = Number.isFinite(c.startMs) ? Math.max(0, c.startMs) : idx * 250;
      const endMs = Number.isFinite(c.endMs) ? Math.max(startMs + 20, c.endMs) : startMs + 240;
      const timestampMs =
        typeof c.timestampMs === "number" && Number.isFinite(c.timestampMs)
          ? c.timestampMs
          : Math.round((startMs + endMs) / 2);
      return {
        text: c.text,
        startMs,
        endMs,
        timestampMs,
        confidence: typeof c.confidence === "number" ? c.confidence : null,
        energy: typeof c.energy === "number" && Number.isFinite(c.energy) ? c.energy : 0.6,
        segmentIndex: typeof c.segmentIndex === "number" ? c.segmentIndex : 0,
        pageBreakAfter: Boolean(c.pageBreakAfter),
      };
    });

  if (normalized.length === 0) {
    return { items: buildDemoCaptions(durationMs), isDemo: true };
  }

  // Honor segmentIndex boundaries cleanly by ensuring a page break at every segment transition
  for (let i = 0; i < normalized.length - 1; i++) {
    if (normalized[i].segmentIndex !== normalized[i + 1].segmentIndex) {
      normalized[i].pageBreakAfter = true;
    }
  }

  return { items: normalized, isDemo: false };
}

type IndexedPage = {
  page: TikTokPage;
  startTokenIndex: number;
  lastTokenEndMs: number;
};

export const StarterScene: React.FC<StarterSceneProps> = ({
  title = "AutoCaption Remotion Studio",
  subtitle = "Deterministic 60fps React Motion Graphics",
  accentColor = "#64F4AC",
  captions = [],
  fonts = [],
  transparent = false,
  directorContext = null,
  sourceVideo = null,
  sourceAudio = null,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height, durationInFrames } = useVideoConfig();

  const primaryFont = useMemo(
    () => resolvePrimaryFontName(directorContext, fonts),
    [directorContext, fonts]
  );
  const resolvedFontFamily = useMemo(() => buildFontStack(primaryFont), [primaryFont]);

  // Gate initial frame capture until public/fonts/fonts.css (if present) is loaded
  useStagedFonts(primaryFont);

  const durationMs = (durationInFrames / Math.max(1, fps)) * 1000;
  const currentTimeMs = (frame / Math.max(1, fps)) * 1000;
  const isPortrait = height > width;
  const minDim = Math.min(width, height);
  const { r, g, b } = useMemo(() => parseHexRgb(accentColor), [accentColor]);
  const accentRgba = (alpha: number) => `rgba(${r}, ${g}, ${b}, ${alpha})`;

  const { items: effectiveCaptions, isDemo } = useMemo(
    () => normalizeCaptions(captions, durationMs),
    [captions, durationMs]
  );

  const indexedPages = useMemo<IndexedPage[]>(() => {
    const result = createTikTokStyleCaptions({
      captions: effectiveCaptions,
      combineTokensWithinMilliseconds: isPortrait ? 1150 : 1500,
      breakOnSilenceAfterMilliseconds: 650,
    });
    let cursor = 0;
    return result.pages.map((page) => {
      const startTokenIndex = cursor;
      cursor += page.tokens.length;
      const lastTokenEndMs =
        page.tokens.length > 0
          ? page.tokens.reduce((acc, tok) => Math.max(acc, tok.toMs), page.startMs)
          : page.startMs + Math.max(page.durationMs, 400);
      return { page, startTokenIndex, lastTokenEndMs };
    });
  }, [effectiveCaptions, isPortrait]);

  const activeIndexedPage = useMemo<IndexedPage | null>(() => {
    if (indexedPages.length === 0) {
      return null;
    }
    const SILENCE_TAIL_MS = 450;
    for (let i = 0; i < indexedPages.length; i++) {
      const entry = indexedPages[i];
      const nextEntry = indexedPages[i + 1];
      const tailEndMs = entry.lastTokenEndMs + SILENCE_TAIL_MS;
      const pageEnd = nextEntry
        ? Math.max(entry.page.startMs, Math.min(nextEntry.page.startMs, tailEndMs))
        : tailEndMs;
      if (currentTimeMs >= entry.page.startMs && currentTimeMs < pageEnd) {
        return entry;
      }
    }
    return null;
  }, [indexedPages, currentTimeMs]);

  const activePage = activeIndexedPage?.page ?? null;

  const energyLookup = useMemo(() => {
    const byComposite = new Map<string, number>();
    const byIndex = new Map<number, number>();
    effectiveCaptions.forEach((item, index) => {
      const e = item.energy ?? 0.6;
      byIndex.set(index, e);
      const compositeKey = `${item.startMs}|${item.text.trim()}`;
      if (!byComposite.has(compositeKey)) {
        byComposite.set(compositeKey, e);
      }
    });
    return { byComposite, byIndex };
  }, [effectiveCaptions]);

  // Deterministic entrance springs & optical motions
  const hudIn = spring({
    frame,
    fps,
    config: { damping: 20, stiffness: 180, mass: 0.9 },
  });

  const titleIn = spring({
    frame: Math.max(0, frame - 4),
    fps,
    config: { damping: 18, stiffness: 165, mass: 0.95 },
  });

  const subtitleIn = spring({
    frame: Math.max(0, frame - 11),
    fps,
    config: { damping: 20, stiffness: 155, mass: 1 },
  });

  const ringRotation = (frame / Math.max(1, fps)) * 18;
  const counterRingRotation = -(frame / Math.max(1, fps)) * 11;
  const scanX = interpolate(
    (frame % Math.max(1, fps * 4)) / Math.max(1, fps * 4),
    [0, 1],
    [-25, 125],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
  );

  const progressRatio = interpolate(frame, [0, Math.max(1, durationInFrames - 1)], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const resolvedVideoSrc = useMemo(
    () =>
      resolveMediaUrl(
        sourceVideo ?? directorContext?.sourceVideo ?? directorContext?.sourceVideoUrl
      ),
    [sourceVideo, directorContext]
  );
  const resolvedAudioSrc = useMemo(
    () => resolveMediaUrl(sourceAudio ?? directorContext?.sourceAudio),
    [sourceAudio, directorContext]
  );
  const showSourceVideo = Boolean(resolvedVideoSrc && !transparent);

  // Respect directorContext.safeZones (supporting both fractional {top,bottom,left,right} and {topPct,...})
  const safeZones = directorContext?.safeZones ?? null;
  const topFrac = normalizeZoneFraction(safeZones?.topPct ?? safeZones?.top);
  const bottomFrac = normalizeZoneFraction(safeZones?.bottomPct ?? safeZones?.bottom);
  const leftFrac = normalizeZoneFraction(safeZones?.leftPct ?? safeZones?.left);
  const rightFrac = normalizeZoneFraction(safeZones?.rightPct ?? safeZones?.right);

  const basePadX = Math.round(width * (isPortrait ? 0.065 : 0.055));
  const basePadY = Math.round(height * (isPortrait ? 0.05 : 0.06));
  const padLeft = leftFrac !== null ? Math.max(basePadX, Math.round(width * leftFrac)) : basePadX;
  const padRight =
    rightFrac !== null ? Math.max(basePadX, Math.round(width * rightFrac)) : basePadX;
  const padTop = topFrac !== null ? Math.max(basePadY, Math.round(height * topFrac)) : basePadY;
  const padBottom =
    bottomFrac !== null ? Math.max(basePadY, Math.round(height * bottomFrac)) : basePadY;

  const titleFontSize = Math.round(minDim * (isPortrait ? 0.072 : 0.064));
  const subtitleFontSize = Math.round(minDim * (isPortrait ? 0.028 : 0.024));
  const captionFontSize = Math.round(minDim * (isPortrait ? 0.054 : 0.044));

  const pageStartFrame = activePage ? Math.round((activePage.startMs / 1000) * fps) : 0;
  const pageEnter = spring({
    frame: Math.max(0, frame - pageStartFrame),
    fps,
    config: { damping: 17, stiffness: 240, mass: 0.75 },
  });

  const contextTag =
    directorContext && typeof directorContext.tone === "string" && directorContext.tone.trim()
      ? directorContext.tone.trim().toUpperCase()
      : directorContext && typeof directorContext.topic === "string" && directorContext.topic.trim()
        ? directorContext.topic.trim().toUpperCase()
        : directorContext &&
            typeof directorContext.aspectRatio === "string" &&
            directorContext.aspectRatio.trim() &&
            !isDemo
          ? `${directorContext.aspectRatio.trim()} • SYNCED`
          : isDemo
            ? "DEMO PREVIEW"
            : "WHISPER SYNCED";

  return (
    <AbsoluteFill
      style={{
        backgroundColor: transparent ? "transparent" : "#060911",
        color: "#F8FAFC",
        fontFamily: resolvedFontFamily,
        overflow: "hidden",
      }}
    >
      {/* Optional audio-only source track (or audio accompaniment in transparent overlay mode) */}
      {resolvedAudioSrc && !showSourceVideo && <Audio src={resolvedAudioSrc} />}

      {/* Layer 1: Optional Source Footage OR Dark-Tech Procedural Stage (omitted when transparent=true) */}
      {!transparent &&
        (showSourceVideo && resolvedVideoSrc ? (
          <AbsoluteFill>
            <OffthreadVideo
              src={resolvedVideoSrc}
              style={{
                width: "100%",
                height: "100%",
                objectFit: "cover",
              }}
            />
            <AbsoluteFill
              style={{
                background:
                  "linear-gradient(180deg, rgba(6,9,17,0.52) 0%, rgba(6,9,17,0.08) 32%, rgba(6,9,17,0.16) 62%, rgba(6,9,17,0.82) 100%)",
              }}
            />
          </AbsoluteFill>
        ) : (
          <AbsoluteFill>
            {/* Deep obsidian ambient gradients */}
            <AbsoluteFill
              style={{
                background: `radial-gradient(circle at ${isPortrait ? "50% 28%" : "74% 38%"}, ${accentRgba(0.18)} 0%, rgba(13, 21, 38, 0.85) 42%, #060911 80%)`,
              }}
            />
            {/* Subtle architectural dot/line grid */}
            <svg
              width={width}
              height={height}
              viewBox={`0 0 ${width} ${height}`}
              style={{ position: "absolute", inset: 0, opacity: 0.24 }}
            >
              <defs>
                <pattern id="ac-grid" width="64" height="64" patternUnits="userSpaceOnUse">
                  <path
                    d="M 64 0 L 0 0 0 64"
                    fill="none"
                    stroke="rgba(148, 163, 184, 0.28)"
                    strokeWidth="1"
                  />
                </pattern>
              </defs>
              <rect width={width} height={height} fill="url(#ac-grid)" />
            </svg>

            {/* Rotating precision orbital reticle */}
            <svg
              width={minDim * 0.78}
              height={minDim * 0.78}
              viewBox="0 0 600 600"
              style={{
                position: "absolute",
                left: isPortrait ? width * 0.5 - minDim * 0.39 : width * 0.72 - minDim * 0.39,
                top: isPortrait ? height * 0.28 - minDim * 0.39 : height * 0.42 - minDim * 0.39,
                opacity: 0.55,
              }}
            >
              <g transform={`rotate(${ringRotation} 300 300)`}>
                <circle
                  cx="300"
                  cy="300"
                  r="248"
                  fill="none"
                  stroke={accentRgba(0.32)}
                  strokeWidth="1.5"
                  strokeDasharray="10 14"
                />
                <circle cx="300" cy="52" r="4.5" fill={accentColor} />
              </g>
              <g transform={`rotate(${counterRingRotation} 300 300)`}>
                <circle
                  cx="300"
                  cy="300"
                  r="186"
                  fill="none"
                  stroke="rgba(226, 232, 240, 0.16)"
                  strokeWidth="1"
                  strokeDasharray="3 9"
                />
                <path
                  d="M 300 94 L 300 122 M 300 478 L 300 506 M 94 300 L 122 300 M 478 300 L 506 300"
                  stroke={accentRgba(0.45)}
                  strokeWidth="1.5"
                />
              </g>
              <circle
                cx="300"
                cy="300"
                r="110"
                fill={accentRgba(0.05)}
                stroke={accentRgba(0.2)}
                strokeWidth="1"
              />
            </svg>

            {/* Optical diagonal light sweep */}
            <div
              style={{
                position: "absolute",
                top: 0,
                bottom: 0,
                left: `${scanX}%`,
                width: "16%",
                background: `linear-gradient(90deg, transparent 0%, ${accentRgba(0.07)} 50%, transparent 100%)`,
                transform: "skewX(-18deg)",
              }}
            />
          </AbsoluteFill>
        ))}

      {/* Layer 2: Top Studio HUD Bar */}
      <div
        style={{
          position: "absolute",
          top: padTop,
          left: padLeft,
          right: padRight,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 10,
          opacity: hudIn,
          transform: `translateY(${interpolate(hudIn, [0, 1], [-18, 0])}px)`,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 12,
            padding: "10px 18px",
            borderRadius: 999,
            backgroundColor: "rgba(10, 15, 28, 0.72)",
            border: `1px solid ${accentRgba(0.32)}`,
            boxShadow: `0 10px 30px rgba(0, 0, 0, 0.35), inset 0 0 18px ${accentRgba(0.08)}`,
          }}
        >
          <div
            style={{
              width: 10,
              height: 10,
              borderRadius: "50%",
              backgroundColor: accentColor,
              boxShadow: `0 0 14px ${accentColor}`,
            }}
          />
          <span
            style={{
              fontFamily: 'Consolas, "JetBrains Mono", ui-monospace, monospace',
              fontSize: Math.round(minDim * 0.0155),
              fontWeight: 600,
              letterSpacing: "0.14em",
              color: "#E2E8F0",
            }}
          >
            AUTOCAPTION // REMOTION
          </span>
          <span
            style={{
              fontFamily: 'Consolas, "JetBrains Mono", ui-monospace, monospace',
              fontSize: Math.round(minDim * 0.0135),
              fontWeight: 700,
              letterSpacing: "0.1em",
              color: accentColor,
              padding: "2px 9px",
              borderRadius: 999,
              backgroundColor: accentRgba(0.14),
            }}
          >
            {contextTag}
          </span>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 14,
            padding: "10px 16px",
            borderRadius: 999,
            backgroundColor: "rgba(10, 15, 28, 0.68)",
            border: "1px solid rgba(148, 163, 184, 0.2)",
            fontFamily: 'Consolas, "JetBrains Mono", ui-monospace, monospace',
            fontSize: Math.round(minDim * 0.015),
            color: "#CBD5E1",
            letterSpacing: "0.08em",
          }}
        >
          <span>{`${width}×${height}`}</span>
          <span style={{ color: "rgba(148, 163, 184, 0.45)" }}>|</span>
          <span>{`${fps} FPS`}</span>
          <span style={{ color: "rgba(148, 163, 184, 0.45)" }}>|</span>
          <span style={{ color: accentColor, fontWeight: 700 }}>
            {formatTimecode(frame, fps)}
          </span>
        </div>
      </div>

      {/* Layer 3: Editorial Title Block (shown cleanly when no sourceVideo covers the center) */}
      {!showSourceVideo && (
        <div
          style={{
            position: "absolute",
            left: padLeft,
            right: padRight,
            top: Math.max(padTop + 92, Math.round(height * (isPortrait ? 0.22 : 0.24))),
            maxWidth: isPortrait ? "100%" : width * 0.62,
            display: "flex",
            flexDirection: "column",
            gap: 18,
          }}
        >
          <div style={{ overflow: "hidden" }}>
            <h1
              style={{
                margin: 0,
                fontSize: titleFontSize,
                fontWeight: 800,
                lineHeight: 1.04,
                letterSpacing: "-0.03em",
                color: "#F8FAFC",
                opacity: titleIn,
                transform: `translateY(${interpolate(titleIn, [0, 1], [48, 0])}px)`,
                textShadow: "0 12px 40px rgba(0, 0, 0, 0.45)",
              }}
            >
              {title}
            </h1>
          </div>

          <div
            style={{
              width: interpolate(titleIn, [0, 1], [0, 112], {
                extrapolateLeft: "clamp",
                extrapolateRight: "clamp",
              }),
              height: 4,
              borderRadius: 4,
              backgroundColor: accentColor,
              boxShadow: `0 0 18px ${accentRgba(0.75)}`,
            }}
          />

          <p
            style={{
              margin: 0,
              fontSize: subtitleFontSize,
              fontWeight: 500,
              lineHeight: 1.4,
              color: "#94A3B8",
              opacity: subtitleIn,
              transform: `translateY(${interpolate(subtitleIn, [0, 1], [22, 0])}px)`,
            }}
          >
            {subtitle}
          </p>
        </div>
      )}

      {/* Layer 4: Live @remotion/captions Word-Highlight Stage */}
      {activePage && activeIndexedPage && (
        <div
          style={{
            position: "absolute",
            left: padLeft,
            right: padRight,
            bottom: padBottom + 22,
            display: "flex",
            justifyContent: "center",
          }}
        >
          <div
            style={{
              maxWidth: isPortrait ? "96%" : "82%",
              padding: isPortrait ? "24px 30px" : "22px 38px",
              borderRadius: 24,
              backgroundColor: "rgba(9, 14, 26, 0.78)",
              border: `1px solid ${accentRgba(0.28)}`,
              boxShadow: `0 24px 60px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.08)`,
              display: "flex",
              flexWrap: "wrap",
              justifyContent: "center",
              alignItems: "center",
              rowGap: 10,
              columnGap: 4,
              opacity: pageEnter,
              transform: `translateY(${interpolate(pageEnter, [0, 1], [20, 0])}px) scale(${interpolate(
                pageEnter,
                [0, 1],
                [0.96, 1]
              )})`,
            }}
          >
            {activePage.tokens.map((token, idx) => {
              const isActive = currentTimeMs >= token.fromMs && currentTimeMs < token.toMs;
              const isPast = currentTimeMs >= token.toMs;
              const tokenStartFrame = Math.round((token.fromMs / 1000) * fps);
              const pop = spring({
                frame: Math.max(0, frame - tokenStartFrame),
                fps,
                config: { damping: 14, stiffness: 280, mass: 0.6 },
              });

              const globalTokenIdx = activeIndexedPage.startTokenIndex + idx;
              const matchedItem = effectiveCaptions[globalTokenIdx];
              const trimmedText = token.text.trim();
              const energy =
                matchedItem &&
                matchedItem.startMs === token.fromMs &&
                matchedItem.text.trim() === trimmedText
                  ? (energyLookup.byIndex.get(globalTokenIdx) ?? 0.65)
                  : (energyLookup.byComposite.get(`${token.fromMs}|${trimmedText}`) ?? 0.65);

              const activeScale = isActive
                ? interpolate(pop, [0, 1], [1.0, 1.06 + energy * 0.06], {
                    extrapolateLeft: "clamp",
                    extrapolateRight: "clamp",
                  })
                : 1;
              const activeLift = isActive
                ? interpolate(pop, [0, 1], [0, -4], {
                    extrapolateLeft: "clamp",
                    extrapolateRight: "clamp",
                  })
                : 0;

              return (
                <span
                  key={`${globalTokenIdx}-${token.fromMs}-${idx}`}
                  style={{
                    display: "inline-block",
                    whiteSpace: "pre",
                    fontSize: captionFontSize,
                    fontWeight: 800,
                    letterSpacing: "-0.02em",
                    lineHeight: 1.18,
                    padding: "4px 10px",
                    borderRadius: 12,
                    color: isActive
                      ? "#060911"
                      : isPast
                        ? "#F8FAFC"
                        : "rgba(226, 232, 240, 0.62)",
                    backgroundColor: isActive ? accentColor : "transparent",
                    boxShadow: isActive ? `0 6px 24px ${accentRgba(0.55)}` : "none",
                    transform: `translateY(${activeLift}px) scale(${activeScale})`,
                    transformOrigin: "center bottom",
                  }}
                >
                  {trimmedText}
                </span>
              );
            })}
          </div>
        </div>
      )}

      {/* Layer 5: Deterministic Bottom Progress Hairline */}
      <div
        style={{
          position: "absolute",
          left: padLeft,
          right: padRight,
          bottom:
            bottomFrac !== null
              ? Math.max(16, padBottom)
              : Math.max(16, Math.round(basePadY * 0.36)),
          height: 3,
          borderRadius: 999,
          backgroundColor: "rgba(148, 163, 184, 0.18)",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            width: `${(progressRatio * 100).toFixed(3)}%`,
            height: "100%",
            backgroundColor: accentColor,
            boxShadow: `0 0 12px ${accentColor}`,
          }}
        />
      </div>
    </AbsoluteFill>
  );
};
