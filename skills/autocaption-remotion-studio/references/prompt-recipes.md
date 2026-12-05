# Remotion Prompt Recipes for AutoCaption Studio

Production-ready TSX architecture & design blueprints inspired by [`remotion.dev/prompts`](https://www.remotion.dev/prompts), adapted for AutoCaption's shared Remotion 4 sidecar (`props.json`, zero local `node_modules`, 60fps deterministic rendering, and `stitch_video_clips`).

> **Universal Determinism Rules (apply to every recipe below):**
> - Drive all motion strictly from `useCurrentFrame()`, `useVideoConfig()`, `spring()`, and `interpolate(..., { extrapolateLeft: "clamp", extrapolateRight: "clamp" })`.
> - Zero CSS `transition`, `@keyframes`, Tailwind `animate-*`, unseeded `Math.random()`, `setTimeout`/`setInterval`, or R3F `useFrame()`.
> - Load fonts deterministically via `@remotion/google-fonts/*` or staged local fonts in `public/fonts/`.
> - Pre-flight render at least 2 stills (`mode="still"`) and inspect them with `read_file` before running `mode="video"`.

---

## Recipe 1 — Cinematic Tech Intro

**Visual world:** Deep obsidian `#07090D`, elevated frosted glass HUD (`rgba(15, 20, 30, 0.78)` + `1px solid rgba(255, 255, 255, 0.14)`), crisp `#F8FAFC` typography, electric emerald `#64F4AC` primary accent, precision cyan `#38BDF8` hairlines.
**Preset:** `lean` or `full`.
**Typography:** `@remotion/google-fonts/SpaceGrotesk` (`600`, `700`) + `@remotion/google-fonts/JetBrainsMono` (`400`, `500`).

### Beat Architecture (`600 frames` = `10.00s @ 60fps`)
1. **Boot & Lock-On (`f0–f96`):** Concentric rotating dashed SVG rings (`rotate` driven by `frame * 0.35`), corner target reticles snapping in on telemetry pings (`f21`, `f51`), monospace readout (`ENGINE // REMOTION 4`, `1920×1080 · 60 FPS`).
2. **Hero Slam & Frosted HUD (`f96–f312`):** Monumental title slams in with spring overshoot (`scale: 2.2 -> 1.0`, `damping: 14, stiffness: 180`), brief 8-frame RGB split snapping razor-sharp by `f106`; glass telemetry panel with 24-bar deterministic beat equalizer + vertical optical scanner beam (`f186–f216`).
3. **Polarity Shutter Cut (`f297–f312`):** Fast directional shutter wipe peaking at exact beat frame `f312` into the bright editorial or feature showcase act.

### Key TSX Pattern (Rotating Dashed Rings + Optical Scanner Beam)
```tsx
import React from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { loadFont as loadSpaceGrotesk } from "@remotion/google-fonts/SpaceGrotesk";
import { loadFont as loadJetBrainsMono } from "@remotion/google-fonts/JetBrainsMono";

const { fontFamily: displayFont } = loadSpaceGrotesk("normal", {
  weights: ["600", "700"],
  subsets: ["latin"],
});
const { fontFamily: monoFont } = loadJetBrainsMono("normal", {
  weights: ["400", "500"],
  subsets: ["latin"],
});

export const OpticalScannerHud: React.FC<{
  title: string;
  scanStartFrame: number;
  scanEndFrame: number;
}> = ({ title, scanStartFrame, scanEndFrame }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const slam = spring({ frame, fps, config: { damping: 14, stiffness: 180, mass: 0.7 } });
  const titleScale = interpolate(slam, [0, 1], [2.1, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const scanPct = interpolate(frame, [scanStartFrame, scanEndFrame], [-10, 110], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const scanOpacity =
    frame >= scanStartFrame && frame <= scanEndFrame
      ? interpolate(
          frame,
          [scanStartFrame, scanStartFrame + 5, scanEndFrame - 5, scanEndFrame],
          [0, 1, 1, 0],
          { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
        )
      : 0;

  return (
    <AbsoluteFill style={{ backgroundColor: "#07090D", justifyContent: "center", alignItems: "center" }}>
      {/* Concentric rotating dashed precision rings */}
      <svg width={920} height={920} viewBox="0 0 920 920" style={{ position: "absolute", opacity: 0.24 }}>
        <circle
          cx={460}
          cy={460}
          r={410}
          fill="none"
          stroke="#38BDF8"
          strokeWidth={1.5}
          strokeDasharray="10 14"
          transform={`rotate(${frame * 0.32} 460 460)`}
        />
        <circle
          cx={460}
          cy={460}
          r={320}
          fill="none"
          stroke="#64F4AC"
          strokeWidth={1.5}
          strokeDasharray="4 10"
          transform={`rotate(${-frame * 0.5} 460 460)`}
        />
      </svg>

      {/* Hero Title + Glass HUD */}
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 36, zIndex: 2 }}>
        <h1
          style={{
            margin: 0,
            fontFamily: displayFont,
            fontWeight: 700,
            fontSize: 112,
            letterSpacing: "-0.03em",
            color: "#F8FAFC",
            transform: `scale(${titleScale})`,
          }}
        >
          {title}
        </h1>

        <div
          style={{
            position: "relative",
            width: 1080,
            padding: "28px 40px",
            borderRadius: 20,
            background: "rgba(15, 20, 30, 0.78)",
            border: "1px solid rgba(255, 255, 255, 0.14)",
            overflow: "hidden",
            fontFamily: monoFont,
            color: "#CBD5E1",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 18 }}>
            <span style={{ color: "#64F4AC" }}>SYS // 60 FPS LOCK</span>
            <span>NVENC H.264 · REC.709</span>
          </div>

          {/* Luminous Optical Scanner Beam */}
          <div
            style={{
              position: "absolute",
              top: 0,
              bottom: 0,
              left: `${scanPct}%`,
              width: 120,
              opacity: scanOpacity,
              background:
                "linear-gradient(90deg, rgba(100,244,172,0) 0%, rgba(100,244,172,0.34) 75%, rgba(255,255,255,0.9) 100%)",
              pointerEvents: "none",
            }}
          />
        </div>
      </div>
    </AbsoluteFill>
  );
};
```

---

## Recipe 2 — News Article / Editorial Headline Highlight

**Visual world:** Light editorial paper `#F4F5F7` with subtle architectural grid (`rgba(15, 23, 42, 0.05)`), rich obsidian `#0B0F17` headline ink, luminous highlighter lime `#B8FF57` organic SVG marker stroke.
**Preset:** `lean` or `full`.
**Typography:** `Space Grotesk` (`700`) + `@remotion/google-fonts/InstrumentSerif` (`400` italic for editorial contrast).

### Key TSX Pattern (3D Perspective Card Tilt + Rack-Focus Unblur + Rough-Marker Sweep)
```tsx
import React from "react";
import { AbsoluteFill, Easing, interpolate, useCurrentFrame } from "remotion";

export const EditorialHighlightCard: React.FC<{
  leadWord: string;
  highlightWord: string;
  italicWord: string;
}> = ({ leadWord, highlightWord, italicWord }) => {
  const frame = useCurrentFrame();

  // Quick 14-frame rack-focus unblur + subtle 3D camera settle
  const blurPx = interpolate(frame, [0, 14], [10, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.out(Easing.cubic),
  });
  const rotY = interpolate(frame, [0, 40, 120], [-10, -2.5, 1.5], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const rotX = interpolate(frame, [0, 40, 120], [7, 2, 0.5], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  // SVG rough-marker highlight sweep via strokeDashoffset
  const markerProgress = interpolate(frame, [26, 46], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
    easing: Easing.out(Easing.quad),
  });
  const strokeLen = 520;

  return (
    <AbsoluteFill
      style={{
        backgroundColor: "#F4F5F7",
        justifyContent: "center",
        alignItems: "center",
        perspective: 1400,
      }}
    >
      <div
        style={{
          width: 1360,
          padding: "76px 88px",
          borderRadius: 28,
          backgroundColor: "#FFFFFF",
          boxShadow: "0 36px 90px rgba(11, 15, 23, 0.14)",
          border: "1px solid rgba(11, 15, 23, 0.08)",
          filter: blurPx > 0.05 ? `blur(${blurPx.toFixed(2)}px)` : "none",
          transform: `rotateX(${rotX}deg) rotateY(${rotY}deg)`,
          color: "#0B0F17",
        }}
      >
        <div style={{ fontSize: 94, fontWeight: 700, lineHeight: 1.08, letterSpacing: "-0.03em" }}>
          <span>{leadWord} </span>
          <span style={{ position: "relative", display: "inline-block", padding: "0 12px" }}>
            <svg
              viewBox="0 0 520 96"
              preserveAspectRatio="none"
              style={{
                position: "absolute",
                inset: "12% -6px -4% -6px",
                width: "calc(100% + 12px)",
                height: "88%",
                zIndex: 0,
              }}
            >
              <path
                d="M 8 56 Q 140 38 270 50 T 512 46"
                fill="none"
                stroke="#B8FF57"
                strokeWidth={74}
                strokeLinecap="round"
                strokeDasharray={strokeLen}
                strokeDashoffset={strokeLen * (1 - markerProgress)}
              />
            </svg>
            <span style={{ position: "relative", zIndex: 1 }}>{highlightWord}</span>
          </span>{" "}
          <span style={{ fontStyle: "italic", fontWeight: 400 }}>{italicWord}</span>
        </div>
      </div>
    </AbsoluteFill>
  );
};
```

---

## Recipe 3 — Kinetic Marketing / Launch Promo

**Visual world:** High-contrast editorial launch canvas with tight `120–140 BPM` beat-locked spring typography, overflow-hidden line masks, and `@remotion/transitions` `TransitionSeries` wipe/iris cuts.
**Preset:** `lean` or `full`.

### Key TSX Pattern (Beat-Locked Spring Stack + `@remotion/transitions`)
```tsx
import React from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { TransitionSeries, linearTiming } from "@remotion/transitions";
import { wipe } from "@remotion/transitions/wipe";

export const BeatLineReveal: React.FC<{ lines: string[]; bpm?: number }> = ({
  lines,
  bpm = 128,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const framesPerBeat = Math.round((60 / bpm) * fps);

  return (
    <AbsoluteFill style={{ backgroundColor: "#0B0D12", justifyContent: "center", padding: "0 120px" }}>
      {lines.map((line, i) => {
        const beatStart = i * framesPerBeat;
        const p = spring({
          frame: frame - beatStart,
          fps,
          config: { damping: 16, stiffness: 220, mass: 0.65 },
        });
        const y = interpolate(p, [0, 1], [115, 0], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        });
        return (
          <div key={line} style={{ overflow: "hidden", paddingBottom: 8 }}>
            <div
              style={{
                fontSize: 108,
                fontWeight: 700,
                lineHeight: 1.02,
                letterSpacing: "-0.03em",
                color: i === lines.length - 1 ? "#64F4AC" : "#F8FAFC",
                transform: `translateY(${y}%)`,
              }}
            >
              {line}
            </div>
          </div>
        );
      })}
    </AbsoluteFill>
  );
};

export const KineticPromoFlow: React.FC = () => (
  <TransitionSeries>
    <TransitionSeries.Sequence durationInFrames={120}>
      <BeatLineReveal lines={["SHIP FASTER.", "STAY IN FLOW.", "RENDER AT 60 FPS."]} />
    </TransitionSeries.Sequence>
    <TransitionSeries.Transition
      presentation={wipe({ direction: "from-left" })}
      timing={linearTiming({ durationInFrames: 16 })}
    />
    <TransitionSeries.Sequence durationInFrames={120}>
      <BeatLineReveal lines={["REACT + TSX.", "ZERO TEMPLATES.", "PURE CRAFT."]} />
    </TransitionSeries.Sequence>
  </TransitionSeries>
);
```

---

## Recipe 4 — 3D Data / Ranking Visualization (`full` preset)

**Visual world:** Sculptural 3D metric bars or podium inside `@remotion/three`'s `<ThreeCanvas>` with clean studio lighting, deterministic orbital camera dolly, and crisp 2D HUD labels layered over the 3D canvas.
**Preset:** **`full`** (`@remotion/three`, `@react-three/fiber`, `three`).
**Critical Rules:**
- `<ThreeCanvas width={width} height={height}>` MUST receive explicit `width` and `height`.
- **NEVER call `useFrame()` from `@react-three/fiber`** — compute every rotation, height, and camera position directly from `useCurrentFrame()` + `spring()`.
- Any `<Sequence>` placed inside `<ThreeCanvas>` MUST pass `layout="none"`.

### Key TSX Pattern (`ThreeCanvas` + Deterministic Camera Dolly)
```tsx
import React from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { ThreeCanvas } from "@remotion/three";

interface MetricItem {
  label: string;
  value: number;
  color: string;
}

const BarMesh: React.FC<{ item: MetricItem; index: number; total: number }> = ({
  item,
  index,
  total,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const grow = spring({
    frame: frame - index * 8,
    fps,
    config: { damping: 16, stiffness: 140, mass: 0.8 },
  });
  const h = Math.max(0.05, item.value * grow);
  const x = (index - (total - 1) / 2) * 1.9;

  return (
    <mesh position={[x, h / 2 - 1.4, 0]}>
      <boxGeometry args={[1.15, h, 1.15]} />
      <meshStandardMaterial color={item.color} roughness={0.28} metalness={0.25} />
    </mesh>
  );
};

export const Ranking3DScene: React.FC<{ items: MetricItem[] }> = ({ items }) => {
  const frame = useCurrentFrame();
  const { width, height, durationInFrames } = useVideoConfig();

  const orbitAngle = interpolate(frame, [0, durationInFrames], [-0.42, 0.32], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const camRadius = interpolate(frame, [0, durationInFrames], [9.5, 7.6], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  return (
    <AbsoluteFill style={{ backgroundColor: "#07090D" }}>
      <ThreeCanvas
        width={width}
        height={height}
        camera={{
          position: [Math.sin(orbitAngle) * camRadius, 2.8, Math.cos(orbitAngle) * camRadius],
          fov: 42,
        }}
      >
        <ambientLight intensity={0.55} />
        <directionalLight position={[6, 10, 8]} intensity={1.1} />
        <pointLight position={[-6, 4, 4]} intensity={0.6} color="#38BDF8" />
        {items.map((item, idx) => (
          <BarMesh key={item.label} item={item} index={idx} total={items.length} />
        ))}
      </ThreeCanvas>
    </AbsoluteFill>
  );
};
```

---

## Recipe 5 — Whisper-Driven Short-Form Reel + Lottie Accents (`full` preset)

**Visual world:** Vertical `1080×1920 @ 60fps` talking-head reel linked directly to an AutoCaption `project_id`. `init_remotion_scene(project_id=..., include_source_video=True)` populates `props.json` with `captions: Caption[]` (including per-word vocal RMS `energy`!) and stages `public/source_video.mp4`.
**Preset:** **`full`** (`@remotion/captions`, `@remotion/lottie`, `lottie-web`).

### Key TSX Pattern (`createTikTokStyleCaptions` + Vocal Energy Scale + `delayRender` Lottie)
```tsx
import React, { useEffect, useMemo, useState } from "react";
import {
  AbsoluteFill,
  OffthreadVideo,
  cancelRender,
  continueRender,
  delayRender,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { createTikTokStyleCaptions, type Caption } from "@remotion/captions";
import { Lottie, type LottieAnimationData } from "@remotion/lottie";

export interface AutoCaptionWord extends Caption {
  energy?: number;
  segmentIndex?: number;
}

const LottieAccentBadge: React.FC<{ assetPath: string }> = ({ assetPath }) => {
  const [handle] = useState(() => delayRender("Loading Lottie accent"));
  const [data, setData] = useState<LottieAnimationData | null>(null);

  useEffect(() => {
    fetch(staticFile(assetPath))
      .then((res) => res.json())
      .then((json) => {
        setData(json);
        continueRender(handle);
      })
      .catch((err) => cancelRender(err));
  }, [assetPath, handle]);

  if (!data) return null;
  return <Lottie animationData={data} style={{ width: 120, height: 120 }} />;
};

export const WhisperReelScene: React.FC<{
  captions: AutoCaptionWord[];
  sourceVideo?: string;
  accentColor?: string;
  lottiePath?: string;
}> = ({ captions, sourceVideo = "source_video.mp4", accentColor = "#64F4AC", lottiePath }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const currentMs = (frame / fps) * 1000;

  const { pages } = useMemo(
    () =>
      createTikTokStyleCaptions({
        captions,
        combineTokensWithinMilliseconds: 1200,
      }),
    [captions],
  );

  const activePage = pages.find(
    (p, idx) =>
      currentMs >= p.startMs &&
      currentMs < (pages[idx + 1]?.startMs ?? p.startMs + p.durationMs + 400),
  );

  return (
    <AbsoluteFill style={{ backgroundColor: "#07090D" }}>
      <OffthreadVideo
        src={staticFile(sourceVideo)}
        style={{ width: "100%", height: "100%", objectFit: "cover" }}
      />

      {lottiePath && (
        <div style={{ position: "absolute", top: 96, right: 64 }}>
          <LottieAccentBadge assetPath={lottiePath} />
        </div>
      )}

      {/* Lower-third safe zone caption capsule */}
      {activePage && (
        <div
          style={{
            position: "absolute",
            left: 72,
            right: 72,
            bottom: 240,
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "center",
            gap: "8px 14px",
            padding: "20px 28px",
            borderRadius: 24,
            backgroundColor: "rgba(7, 9, 13, 0.72)",
            border: "1px solid rgba(255, 255, 255, 0.14)",
          }}
        >
          {activePage.tokens.map((tok, i) => {
            const isActive = currentMs >= tok.fromMs && currentMs < tok.toMs;
            return (
              <span
                key={`${tok.fromMs}-${i}`}
                style={{
                  fontSize: 64,
                  fontWeight: 800,
                  lineHeight: 1.1,
                  color: isActive ? accentColor : "#F8FAFC",
                  transform: isActive ? "scale(1.08)" : "scale(1)",
                }}
              >
                {tok.text.trim()}
              </span>
            );
          })}
        </div>
      )}
    </AbsoluteFill>
  );
};
```

---

## Recipe 6 — Studio End-Card Outro + AutoCaption Stitch

**Visual world:** Obsidian `#07090D` with radial emerald/cyan ambient glow, centered monumental brand lockup, crisp CTA badge pill, monospace spec footer, and smooth vignette fade-out synced to the final `0.8s` audio tail (`tail_fade_start` → `silence_complete`).
**Preset:** `lean` or `full`.

### End-Card Fade Pattern
```tsx
const tailFade = interpolate(
  frame,
  [durationInFrames - Math.round(0.8 * fps), durationInFrames - Math.round(0.15 * fps)],
  [0, 1],
  { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
);
// Overlay <AbsoluteFill style={{ backgroundColor: "#000000", opacity: tailFade }} />
```

### Stitching Intro + AutoCaption Captioned Clip + Outro (`stitch_video_clips`)
After rendering `intro.mp4`, your AutoCaption captioned main video, and `outro.mp4`, follow **Step 6 (`stitch_video_clips`)** in [SKILL.md](../SKILL.md) to combine them with Rec.709 / `48 kHz` AAC parity, per-seam `transitions`, `fit_mode`, and automatic mute-clip silence synthesis — or embed the Remotion `.mp4`/transparent `.webm` directly inside v6 HyperFrames via `<video class="clip" src="assets/media/...">`.
