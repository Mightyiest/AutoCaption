/**
 * Procedural Web Audio Cut SFX Synthesizer (Live Playback + OfflineAudioContext Export)
 *
 * Synthesizes 3 studio-grade cut cues with zero external audio assets:
 * - `whoosh`: 250ms white-noise bandpass sweep (280Hz -> 2200Hz -> 420Hz, Q=2.2)
 * - `pop`: Sine pitch-drop (520Hz -> 125Hz over 65ms)
 * - `tick`: Crisp triangle click (1600Hz -> 640Hz over 22ms)
 */

import { mulberry32 } from './dynamicGridLayout.js';

let sharedAudioCtx = null;
let sharedNoiseBuffer = null;

function buildNoiseBuffer(ctx) {
  const sr = ctx.sampleRate || 48000;
  const len = Math.max(1, Math.floor(sr * 0.25));
  const buf = ctx.createBuffer(1, len, sr);
  const data = buf.getChannelData(0);
  const rng = mulberry32(20260412);
  for (let i = 0; i < len; i++) {
    data[i] = rng() * 2 - 1;
  }
  return buf;
}

/**
 * Shared DSP scheduler for both live AudioContext and OfflineAudioContext.
 */
function scheduleCutSfxAt(ctx, destination, noiseBuffer, kind, startTime, masterGain = 0.42) {
  const t = Math.max(0, Number(startTime) || 0);
  const master = Math.max(0, Math.min(1.5, Number(masterGain ?? 0.42)));
  if (master <= 0.001) return;

  if (kind === 'whoosh') {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.setValueAtTime(2.2, t);
    filter.frequency.setValueAtTime(280, t);
    filter.frequency.exponentialRampToValueAtTime(2200, t + 0.08);
    filter.frequency.exponentialRampToValueAtTime(420, t + 0.19);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(0.28 * master, t + 0.045);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.20);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(destination);
    src.start(t);
    src.stop(t + 0.21);
  } else if (kind === 'pop') {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520, t);
    osc.frequency.exponentialRampToValueAtTime(125, t + 0.065);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.32 * master, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.075);
    osc.connect(gain);
    gain.connect(destination);
    osc.start(t);
    osc.stop(t + 0.08);
  } else if (kind === 'tick') {
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1600, t);
    osc.frequency.exponentialRampToValueAtTime(640, t + 0.022);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.26 * master, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.026);
    osc.connect(gain);
    gain.connect(destination);
    osc.start(t);
    osc.stop(t + 0.03);
  }
}

/**
 * Lazily initializes and resumes the live Web AudioContext on a user gesture.
 */
export function unlockSfxAudio() {
  if (typeof window === 'undefined') return null;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new AC();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  if (!sharedNoiseBuffer || sharedNoiseBuffer.sampleRate !== sharedAudioCtx.sampleRate) {
    sharedNoiseBuffer = buildNoiseBuffer(sharedAudioCtx);
  }
  return sharedAudioCtx;
}

/**
 * Plays a single procedural SFX cue immediately on the live AudioContext.
 */
export function playCutSfx(kind, masterGain = 0.42) {
  const ac = unlockSfxAudio();
  if (!ac || ac.state !== 'running') return;
  scheduleCutSfxAt(ac, ac.destination, sharedNoiseBuffer, kind, ac.currentTime, masterGain);
}

/**
 * Triggers a single cue or array of cues (with 45ms stagger for layered cues).
 */
export function triggerSfxSpec(sfxSpec, masterGain = 0.42) {
  if (!sfxSpec) return;
  const list = Array.isArray(sfxSpec) ? sfxSpec : [sfxSpec];
  const ac = unlockSfxAudio();
  if (!ac || ac.state !== 'running') return;
  const baseNow = ac.currentTime;
  list.forEach((item, idx) => {
    if (item === 'whoosh' || item === 'pop' || item === 'tick') {
      scheduleCutSfxAt(ac, ac.destination, sharedNoiseBuffer, item, baseNow + idx * 0.045, masterGain);
    }
  });
}

/**
 * Tracks live playback beat transitions to trigger SFX cleanly on beat cuts
 * without firing spuriously while paused or scrubbing.
 */
export function createBeatSfxTracker() {
  let lastBeatKey = null;
  let lastTime = -1;

  return {
    reset() {
      lastBeatKey = null;
      lastTime = -1;
    },
    update(currentTime, motionDirection, isPlaying = false) {
      if (!isPlaying || !motionDirection?.audio?.cutSfxEnabled) {
        lastTime = currentTime;
        if (!isPlaying) lastBeatKey = null;
        return;
      }

      const beats = Array.isArray(motionDirection.beats) ? motionDirection.beats : [];
      if (beats.length === 0) return;

      const activeBeat = beats.find((b, i) =>
        currentTime >= b.start && (currentTime < b.end || i === beats.length - 1)
      );
      if (!activeBeat) {
        lastTime = currentTime;
        return;
      }

      const beatKey = `${activeBeat.id || activeBeat.start}`;
      const jumped = lastTime >= 0 && (currentTime < lastTime - 0.05 || currentTime - lastTime > 0.40);
      if (beatKey !== lastBeatKey || jumped) {
        lastBeatKey = beatKey;
        if (activeBeat.sfx && (!jumped || Math.abs(currentTime - activeBeat.start) < 0.12)) {
          triggerSfxSpec(activeBeat.sfx, motionDirection.audio?.masterGain ?? 0.42);
        }
      }
      lastTime = currentTime;
    }
  };
}

/**
 * Renders all beat SFX cues into an offline stereo AudioBuffer via OfflineAudioContext
 * for 1:1 parity inside WebCodecs/Mediabunny client exports.
 */
export async function renderSfxTrackOffline(
  beats = [],
  duration = 10,
  audioConfig = {},
  sampleRate = 48000
) {
  if (!audioConfig?.cutSfxEnabled) return null;
  const list = Array.isArray(beats) ? beats : [];
  const hasCues = list.some((b) => Array.isArray(b?.sfx) ? b.sfx.length > 0 : Boolean(b?.sfx));
  if (!hasCues) return null;

  if (typeof window === 'undefined') return null;
  const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!OfflineCtx) return null;

  const safeDur = Math.max(0.1, Number(duration) || 10);
  const sr = Math.max(22050, Number(sampleRate) || 48000);
  const totalSamples = Math.max(1, Math.round(safeDur * sr));
  const offline = new OfflineCtx(2, totalSamples, sr);
  const noiseBuf = buildNoiseBuffer(offline);
  const masterGain = Number(audioConfig.masterGain ?? 0.42);

  for (const beat of list) {
    if (!beat || !beat.sfx) continue;
    const beatStart = Math.max(0, Number(beat.start) || 0);
    if (beatStart >= safeDur) continue;
    const cues = Array.isArray(beat.sfx) ? beat.sfx : [beat.sfx];
    cues.forEach((kind, idx) => {
      if (kind === 'whoosh' || kind === 'pop' || kind === 'tick') {
        const cueTime = beatStart + idx * 0.045;
        if (cueTime < safeDur) {
          scheduleCutSfxAt(offline, offline.destination, noiseBuf, kind, cueTime, masterGain);
        }
      }
    });
  }

  return offline.startRendering();
}

/**
 * Mixes an SFX AudioBuffer additively onto a base AudioBuffer (or returns sfxBuffer if base is null).
 */
export function mixAudioBuffers(baseBuffer, sfxBuffer) {
  if (!sfxBuffer) return baseBuffer;
  if (!baseBuffer) return sfxBuffer;

  const sr = baseBuffer.sampleRate || sfxBuffer.sampleRate || 48000;
  const channels = Math.max(baseBuffer.numberOfChannels || 1, sfxBuffer.numberOfChannels || 1);
  const length = Math.max(baseBuffer.length, sfxBuffer.length);

  let mixed;
  if (typeof AudioBuffer === 'function') {
    mixed = new AudioBuffer({ length, numberOfChannels: channels, sampleRate: sr });
  } else {
    const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const ctx = new OfflineCtx(channels, length, sr);
    mixed = ctx.createBuffer(channels, length, sr);
  }

  for (let ch = 0; ch < channels; ch++) {
    const dst = mixed.getChannelData(ch);
    const srcA = baseBuffer.getChannelData(Math.min(ch, baseBuffer.numberOfChannels - 1));
    const srcB = sfxBuffer.getChannelData(Math.min(ch, sfxBuffer.numberOfChannels - 1));
    const ratio = sfxBuffer.sampleRate / sr;

    for (let i = 0; i < length; i++) {
      const a = i < srcA.length ? srcA[i] : 0;
      const bIdx = ratio === 1 ? i : Math.round(i * ratio);
      const b = bIdx < srcB.length ? srcB[bIdx] : 0;
      const sum = a + b;
      dst[i] = sum > 1 ? 1 : sum < -1 ? -1 : sum;
    }
  }

  return mixed;
}
