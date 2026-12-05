import React from "react";
import { Composition } from "remotion";
import { StarterScene, type StarterSceneProps } from "./StarterScene";

export type {
  AutoCaptionWord,
  DirectorContext,
  DirectorSafeZones,
  DirectorStyle,
  StarterSceneProps,
} from "./StarterScene";

export const DEFAULT_STARTER_PROPS: StarterSceneProps = {
  title: "AutoCaption Remotion Studio",
  subtitle: "Deterministic 60fps React Motion Graphics",
  accentColor: "#64F4AC",
  fps: 60,
  durationInFrames: 300,
  width: 1920,
  height: 1080,
  captions: [],
  fonts: [],
  transparent: false,
  directorContext: null,
  sourceVideo: null,
  sourceAudio: null,
};

const ensureEven = (value: number, fallback: number): number => {
  const num = Number.isFinite(value) && value >= 2 ? Math.round(value) : fallback;
  return Math.max(2, num - (num % 2));
};

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="MainScene"
      component={StarterScene}
      durationInFrames={DEFAULT_STARTER_PROPS.durationInFrames}
      fps={DEFAULT_STARTER_PROPS.fps}
      width={DEFAULT_STARTER_PROPS.width}
      height={DEFAULT_STARTER_PROPS.height}
      defaultProps={DEFAULT_STARTER_PROPS}
      calculateMetadata={({ props }) => {
        const fps = Number.isFinite(props.fps) && props.fps > 0 ? Math.round(props.fps) : 60;
        const durationInFrames =
          Number.isFinite(props.durationInFrames) && props.durationInFrames > 0
            ? Math.round(props.durationInFrames)
            : 300;
        const width = ensureEven(props.width, 1920);
        const height = ensureEven(props.height, 1080);

        return {
          fps,
          durationInFrames,
          width,
          height,
        };
      }}
    />
  );
};
