import {
  Output,
  Mp4OutputFormat,
  WebMOutputFormat,
  BufferTarget,
  CanvasSource,
  AudioBufferSource,
  AudioSampleSource,
  AudioSampleSink,
  EncodedAudioPacketSource,
  EncodedPacketSink,
  Input,
  BlobSource,
  UrlSource,
  VideoSampleColorSpace,
  ALL_FORMATS,
  QUALITY_LOW,
  QUALITY_MEDIUM,
  QUALITY_HIGH,
  QUALITY_VERY_HIGH
} from 'mediabunny';

import { createCaptionScene } from './captionScene';
import { renderCompositeFrame } from './captionCanvasRenderer';
import { videoSourceCache } from './videoSourceCache';
import { preloadSceneEmojis } from './appleEmojiHelper';
import { ensureFontLoaded, ensureFontPackLoaded, ensureMotionDirectionFontsLoaded } from './fontLoader';
import { renderSfxTrackOffline, mixAudioBuffers } from './sfxSynthesizer';
import {
  AUDIO_SEAM_FADE_SEC,
  isTimelineEdited,
  timelineToSourceTime,
  getEditedDuration
} from './clipTimeline';

/**
 * Slices and stitches kept segments of a decoded AudioBuffer in edited clip order,
 * applying an 8ms linear de-click micro-fade at internal cut seams.
 */
function sliceAndStitchAudioBuffer(audioBuffer, videoClips) {
  if (!audioBuffer || !Array.isArray(videoClips) || videoClips.length === 0) return audioBuffer;
  const sampleRate = audioBuffer.sampleRate || 44100;
  const numChannels = Math.max(1, audioBuffer.numberOfChannels || 1);
  const editedDur = Math.max(0.05, getEditedDuration(videoClips, audioBuffer.duration));
  const outLength = Math.max(1, Math.round(editedDur * sampleRate));

  let stitched;
  if (typeof AudioBuffer === 'function') {
    stitched = new AudioBuffer({ length: outLength, numberOfChannels: numChannels, sampleRate });
  } else {
    const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const ctx = new OfflineCtx(numChannels, outLength, sampleRate);
    stitched = ctx.createBuffer(numChannels, outLength, sampleRate);
  }

  let writeOffset = 0;
  const numClips = videoClips.length;
  for (let clipIdx = 0; clipIdx < numClips; clipIdx++) {
    const clip = videoClips[clipIdx];
    const srcStartSample = Math.max(0, Math.min(audioBuffer.length, Math.round((Number(clip.sourceStart) || 0) * sampleRate)));
    const srcEndSample = Math.max(srcStartSample, Math.min(audioBuffer.length, Math.round((Number(clip.sourceEnd) || 0) * sampleRate)));
    const copyCount = Math.min(srcEndSample - srcStartSample, outLength - writeOffset);
    if (copyCount <= 0) continue;

    const fadeSamples = Math.min(Math.floor(copyCount / 3), Math.round(AUDIO_SEAM_FADE_SEC * sampleRate));
    const applyFadeIn = clipIdx > 0 && fadeSamples > 0;
    const applyFadeOut = clipIdx < numClips - 1 && fadeSamples > 0;

    for (let ch = 0; ch < numChannels; ch++) {
      const srcData = audioBuffer.getChannelData(ch);
      const dstData = stitched.getChannelData(ch);
      for (let s = 0; s < copyCount; s++) {
        let sample = srcData[srcStartSample + s];
        if (applyFadeIn && s < fadeSamples) {
          sample *= s / fadeSamples;
        }
        if (applyFadeOut && s >= copyCount - fadeSamples) {
          sample *= (copyCount - 1 - s) / fadeSamples;
        }
        dstData[writeOffset + s] = sample;
      }
    }
    writeOffset += copyCount;
  }

  return stitched;
}

function toEvenDimension(val, fallback) {
  const n = Math.max(2, Math.round(Number(val) || fallback));
  return n % 2 === 0 ? n : n - 1;
}

async function preloadSceneAssets({ style, segments, motionDirection, scene }) {
  const jobs = [
    ensureFontLoaded(style?.fontFamily, style?.fontWeight, style?.fontStyle).catch(() => {}),
    preloadSceneEmojis(scene).catch(() => {})
  ];
  const hasGridSeg = Array.isArray(segments) && segments.some((s) => s?.gridMode === 'grid' || s?.gridMode === 'custom');
  if (style?.layoutMode === 'dynamic_grid' || style?.layoutMode === 'ai_director' || hasGridSeg) {
    jobs.push(ensureFontPackLoaded(style).catch(() => {}));
  }
  if (style?.layoutMode === 'ai_director' || motionDirection) {
    jobs.push(ensureMotionDirectionFontsLoaded(motionDirection).catch(() => {}));
  }
  await Promise.all(jobs);
}

const QUALITY_MAP = {
  low: QUALITY_LOW,
  medium: QUALITY_MEDIUM,
  high: QUALITY_HIGH,
  very_high: QUALITY_VERY_HIGH
};

/**
 * Client-Side Video Exporter based on OpenCut's SceneExporter.
 * Encodes composite video frames and audio 100% inside the browser
 * using WebCodecs/Mediabunny for true 1:1 visual parity.
 */
export class ClientSceneExporter {
  constructor({
    width = 1080,
    height = 1920,
    fps = 30,
    format = 'mp4',
    quality = 'high'
  } = {}) {
    this.width = toEvenDimension(width, 1080);
    this.height = toEvenDimension(height, 1920);
    this.fps = Number(fps) || 30;
    this.format = format;
    this.quality = quality;
    this.isCancelled = false;
    this._audioInput = null;
  }

  cancel() {
    this.isCancelled = true;
    if (this._audioInput) {
      try {
        this._audioInput.dispose();
      } catch (_) {}
    }
  }

  /**
   * Extracts an AudioBuffer from an audio/video File, Blob, or URL using Web Audio.
   */
  async extractAudioBuffer(fileOrUrl) {
    try {
      let arrayBuffer = null;
      if (fileOrUrl instanceof Blob) {
        arrayBuffer = await fileOrUrl.arrayBuffer();
      } else if (typeof fileOrUrl === 'string' && fileOrUrl.trim()) {
        let fetchUrl = fileOrUrl.trim();
        if (fetchUrl.startsWith('/') && typeof window !== 'undefined') {
          fetchUrl = window.location.origin + fetchUrl;
        }
        const res = await fetch(fetchUrl);
        if (res.ok) {
          arrayBuffer = await res.arrayBuffer();
        }
      }

      if (!arrayBuffer) return null;

      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;

      const audioCtx = new AudioCtx();
      try {
        const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
        return audioBuffer;
      } finally {
        if (audioCtx.state !== 'closed') {
          audioCtx.close().catch(() => {});
        }
      }
    } catch (err) {
      console.warn('Could not extract AudioBuffer via Web Audio fallback:', err);
      return null;
    }
  }

  /**
   * Runs the full client-side rendering and export pipeline.
   *
   * @param {Object} params
   * @param {File|Blob} [params.videoFile] - Original uploaded video file
   * @param {string} [params.videoUrl] - Video preview URL / stream endpoint
   * @param {number} params.duration - Total video duration in seconds
   * @param {Array} params.segments - Caption segments
   * @param {Object} params.style - Caption style configuration
   * @param {Function} [params.onProgress] - Progress callback (stats) => void
   * @returns {Promise<Blob>} Exported MP4/WebM video Blob
   */
  async exportVideo({
    videoFile,
    videoUrl,
    duration = 10,
    sourceDuration = 0,
    videoClips = null,
    segments = [],
    style = {},
    motionDirection = null,
    brightness = 100,
    contrast = 100,
    customDictionary = null,
    customEmphasisKeywords = null,
    isAudioOnly = false,
    onProgress = () => {}
  }) {
    this.isCancelled = false;
    const rawDuration = sourceDuration || duration || 10;
    const hasClipEdits = isTimelineEdited(videoClips, rawDuration);
    const activeClips = hasClipEdits ? videoClips : null;
    const exportDuration = hasClipEdits
      ? Math.max(0.1, getEditedDuration(activeClips, rawDuration))
      : Math.max(0.1, Number(duration) || 10);

    // Create Offscreen / Master Canvas
    const canvas = document.createElement('canvas');
    canvas.width = this.width;
    canvas.height = this.height;

    // Configure Output Format & Target
    const outputFormat = this.format === 'webm' ? new WebMOutputFormat() : new Mp4OutputFormat();
    const target = new BufferTarget();
    const output = new Output({
      format: outputFormat,
      target
    });

    // Configure Video Source
    const videoCodec = this.format === 'webm' ? 'vp9' : 'avc';
    const bitrate = QUALITY_MAP[this.quality] || QUALITY_HIGH;
    const videoSource = new CanvasSource(canvas, {
      codec: videoCodec,
      bitrate,
      onEncodedSample: (sample) => {
        if (sample) {
          try {
            // Assign broadcast ITU-R Rec.709 Limited Range color space to input frame
            sample.colorSpace = new VideoSampleColorSpace({
              matrix: 'bt709',
              primaries: 'bt709',
              transfer: 'bt709',
              fullRange: false
            });
          } catch (_) {}
        }
      },
      onEncodedPacket: (packet, meta) => {
        // Enforce broadcast ITU-R Rec.709 Limited Range (tv: 16–235) metadata on output track.
        // Prevents Mediabunny from defaulting to sRGB gamma 2.4 (iec61966-2-1) and fullRange: true (yuvj420p),
        // which causes harsh highlight blowout and crushed pitch-black shadows in Windows 11 Media Player,
        // QuickTime, VLC, and Premiere Pro.
        if (meta?.decoderConfig) {
          meta.decoderConfig.colorSpace = {
            primaries: 'bt709',
            transfer: 'bt709',
            matrix: 'bt709',
            fullRange: false
          };
        }
      }
    });

    output.addVideoTrack(videoSource, { frameRate: this.fps });

    // Extract & Attach Audio Track using Multi-Tier Pipeline
    let audioInput = null;
    let audioTrack = null;
    let audioSource = null;
    let audioMode = null; // 'transmux' | 'transcode' | 'buffer'
    let audioBuffer = null;

    try {
      // Resolve media source for Mediabunny Input
      let mediaSource = null;
      if (videoFile instanceof Blob) {
        mediaSource = new BlobSource(videoFile);
      } else if (typeof videoUrl === 'string' && videoUrl.trim()) {
        let fullUrl = videoUrl.trim();
        if (fullUrl.startsWith('/') && typeof window !== 'undefined') {
          fullUrl = window.location.origin + fullUrl;
        }
        mediaSource = new UrlSource(fullUrl);
      }

      if (mediaSource) {
        try {
          audioInput = new Input({
            source: mediaSource,
            formats: ALL_FORMATS
          });
          this._audioInput = audioInput;
          const tracks = await audioInput.getAudioTracks();
          if (tracks && tracks.length > 0) {
            audioTrack = tracks[0];
          }
        } catch (inputErr) {
          console.warn('Could not initialize audio input via Mediabunny:', inputErr);
        }
      }

      const supportedCodecs = outputFormat.getSupportedAudioCodecs();

      // Render offline procedural Cut SFX track if enabled in AI Motion Director
      let sfxBuffer = null;
      if (motionDirection?.audio?.cutSfxEnabled && Array.isArray(motionDirection.beats) && motionDirection.beats.length > 0) {
        sfxBuffer = await renderSfxTrackOffline(
          motionDirection.beats,
          exportDuration,
          motionDirection.audio,
          48000
        ).catch(() => null);
      }

      const setupBufferAudioSource = async (buf) => {
        let audioCodec = this.format === 'webm' ? 'opus' : 'aac';
        if (audioCodec === 'aac' && typeof AudioEncoder !== 'undefined') {
          const { supported } = await AudioEncoder.isConfigSupported({
            codec: 'mp4a.40.2',
            sampleRate: buf.sampleRate,
            numberOfChannels: buf.numberOfChannels,
            bitrate: 192000
          }).catch(() => ({ supported: false }));
          if (!supported) audioCodec = 'opus';
        }
        audioSource = new AudioBufferSource({
          codec: audioCodec,
          bitrate: QUALITY_HIGH
        });
        output.addAudioTrack(audioSource);
        audioMode = 'buffer';
      };

      // When trimmed/cut clips or procedural Cut SFX are active, decode/stitch and mix AudioBuffer
      if (hasClipEdits || sfxBuffer) {
        const decodedAudio = await this.extractAudioBuffer(videoFile || videoUrl);
        const stitchedBase = decodedAudio
          ? (hasClipEdits ? sliceAndStitchAudioBuffer(decodedAudio, activeClips) : decodedAudio)
          : null;
        audioBuffer = sfxBuffer ? mixAudioBuffers(stitchedBase, sfxBuffer) : stitchedBase;
        if (audioBuffer) {
          await setupBufferAudioSource(audioBuffer);
        }
      }
      // Tier 1: Fast Direct Packet Transmuxing (Lossless, Instant)
      else if (audioTrack && supportedCodecs.includes(audioTrack.codec)) {
        audioSource = new EncodedAudioPacketSource(audioTrack.codec);
        output.addAudioTrack(audioSource);
        audioMode = 'transmux';
      }
      // Tier 2: WebCodecs Re-encoding (AudioSampleSource)
      else if (audioTrack && typeof AudioDecoder !== 'undefined' && typeof AudioEncoder !== 'undefined') {
        try {
          const canDecode = await audioTrack.canDecode();
          if (canDecode) {
            const targetCodec = this.format === 'webm' ? 'opus' : 'aac';
            audioSource = new AudioSampleSource({
              codec: targetCodec,
              quality: QUALITY_HIGH
            });
            output.addAudioTrack(audioSource);
            audioMode = 'transcode';
          }
        } catch (sampleErr) {
          console.warn('WebCodecs audio sample track setup failed:', sampleErr);
        }
      }

      // Tier 3: Web Audio Buffer Fallback
      if (!audioMode && !hasClipEdits && !sfxBuffer) {
        audioBuffer = await this.extractAudioBuffer(videoFile || videoUrl);
        if (audioBuffer) {
          await setupBufferAudioSource(audioBuffer);
        }
      }
    } catch (audioSetupErr) {
      console.warn('Failed to configure audio track, continuing video-only:', audioSetupErr);
      audioSource = null;
      audioMode = null;
    }

    // Start encoder
    await output.start();

    // Start Audio Pump concurrently with video frame rendering
    let audioPumpPromise = null;
    if (audioSource && audioMode) {
      audioPumpPromise = (async () => {
        try {
          if (audioMode === 'transmux' && audioTrack) {
            const sink = new EncodedPacketSink(audioTrack);
            const decoderConfig = await audioTrack.getDecoderConfig();
            const meta = { decoderConfig: decoderConfig ?? undefined };
            for await (const packet of sink.packets()) {
              if (this.isCancelled) break;
              if (packet.timestamp >= exportDuration) break;
              await audioSource.add(packet, meta);
            }
            audioSource.close();
          } else if (audioMode === 'transcode' && audioTrack) {
            const sink = new AudioSampleSink(audioTrack);
            for await (const sample of sink.samples(0, exportDuration)) {
              if (this.isCancelled) break;
              await audioSource.add(sample);
            }
            audioSource.close();
          } else if (audioMode === 'buffer' && audioBuffer) {
            await audioSource.add(audioBuffer);
            audioSource.close();
          }
        } catch (pumpErr) {
          console.warn('Audio pump error:', pumpErr);
          try {
            audioSource.close();
          } catch (_) {}
        }
      })();
    }

    // Precise frame-time calculations (integer frame indices on edited timeline)
    const totalFrames = Math.max(1, Math.round(exportDuration * this.fps));
    const frameInterval = 1 / this.fps;
    const timestamps = Array.from({ length: totalFrames }, (_, i) => i * frameInterval);
    const sourceMappings = hasClipEdits
      ? timestamps.map((t) => timelineToSourceTime(t, activeClips, rawDuration))
      : null;
    const sourceTimestamps = sourceMappings ? sourceMappings.map((m) => m.sourceTime) : timestamps;

    const startTime = performance.now();

    // Build base scene on edited timeline duration
    const scene = createCaptionScene({
      style,
      segments,
      motionDirection,
      canvasSize: { width: this.width, height: this.height, fps: this.fps },
      currentTime: 0,
      customDictionary,
      customEmphasisKeywords,
      isAudioOnly,
      videoInfo: {
        file: videoFile,
        url: videoUrl,
        duration: exportDuration,
        fit: 'cover',
        brightness,
        contrast
      }
    });

    // Preload font & Apple PNG emoji assets before rendering frame 0
    await preloadSceneAssets({ style, segments, motionDirection, scene });

    // Initialize Monotonic Timestamp-Synchronized Video Frame Iterator (mapped through videoClips)
    let frameIterator = null;
    if (!isAudioOnly) {
      try {
        frameIterator = await videoSourceCache.createFrameIterator({
          file: videoFile,
          url: videoUrl,
          timestamps: sourceTimestamps
        });
      } catch (iterErr) {
        console.warn('Frame iterator initialization error:', iterErr);
      }
    }

    let lastValidVideoFrame = null;
    let prevClipIndex = -1;
    let isFinalized = false;

    try {
      // Frame encoding loop
      for (let i = 0; i < totalFrames; i++) {
        if (this.isCancelled) {
          throw new Error('Export cancelled by user');
        }

        const frameTime = timestamps[i];
        const sourceTime = sourceTimestamps[i];
        if (sourceMappings) {
          const curClipIdx = sourceMappings[i].clipIndex;
          if (curClipIdx !== prevClipIndex) {
            lastValidVideoFrame = null;
            prevClipIndex = curClipIdx;
          }
        }
        let videoFrame = null;

        if (!isAudioOnly) {
          // Tier 1: High-Speed WebCodecs Monotonic Frame Extraction
          if (frameIterator) {
            try {
              const iterResult = await frameIterator.next();
              if (!iterResult.done && iterResult.value && iterResult.value.canvas) {
                videoFrame = iterResult.value.canvas;
                lastValidVideoFrame = videoFrame;
              }
            } catch (nextErr) {
              console.warn('Frame iterator next error at frame', i, nextErr);
            }
          }

          // Tier 2: Safety Freeze-Frame Fallback (within the same clip only)
          if (!videoFrame && lastValidVideoFrame) {
            videoFrame = lastValidVideoFrame;
          }

          // Tier 3: Direct Single-Frame Seeker Fallback
          if (!videoFrame) {
            videoFrame = await videoSourceCache.getFrameAt({
              file: videoFile,
              url: videoUrl,
              time: sourceTime
            });
            if (videoFrame) {
              lastValidVideoFrame = videoFrame;
            }
          }
        }

        // Composite video + styled captions onto canvas
        await renderCompositeFrame({
          canvas,
          videoFrame,
          scene,
          currentTime: frameTime,
          fillBackground: isAudioOnly ? '#FFFFFF' : '#000000'
        });

        // Pipe rendered canvas frame to video encoder with exact timestamp & duration
        await videoSource.add(frameTime, frameInterval);

        // Report progress
        const progress = (i + 1) / totalFrames;
        const elapsedMs = performance.now() - startTime;
        const avgFrameMs = elapsedMs / (i + 1);
        const remainingSec = Math.max(0, ((totalFrames - (i + 1)) * avgFrameMs) / 1000);

        onProgress({
          progress,
          currentFrame: i + 1,
          totalFrames,
          percent: Math.round(progress * 100),
          fps: this.fps,
          etaSeconds: Math.round(remainingSec)
        });
      }

      if (this.isCancelled) {
        throw new Error('Export cancelled by user');
      }

      // Finalize video and audio tracks
      videoSource.close();
      if (audioPumpPromise) {
        await audioPumpPromise.catch(err => console.warn('Audio pump error on finalize:', err));
      }
      await output.finalize();
      isFinalized = true;

      const buffer = target.buffer;
      if (!buffer) {
        throw new Error('Failed to generate export video buffer');
      }

      const mimeType = this.format === 'webm' ? 'video/webm' : 'video/mp4';
      return new Blob([buffer], { type: mimeType });
    } finally {
      if (frameIterator && frameIterator.return) {
        try { await frameIterator.return(); } catch (_) {}
      }
      if (!isFinalized) {
        try { videoSource.close(); } catch (_) {}
        try { if (audioSource) audioSource.close(); } catch (_) {}
        try { await output.cancel(); } catch (_) {}
      }
      if (audioInput) {
        try { await audioInput.dispose(); } catch (_) {}
      }
      this._audioInput = null;
      videoSourceCache.clear();
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}

/**
 * High-speed exporter that renders ONLY the styled captions onto a 100% transparent canvas.
 * Encodes directly into a lightweight WebM VP9 video track with full alpha transparency.
 * This file is then burned over the native video via FFmpeg in the Hybrid Studio pipeline.
 */
export async function exportTransparentCaptionTrack({
  width = 1080,
  height = 1920,
  fps = 30,
  duration = 10,
  segments = [],
  style = {},
  motionDirection = null,
  customDictionary = null,
  customEmphasisKeywords = null,
  isAudioOnly = false,
  onProgress = () => {},
  isCancelledRef = { current: false }
}) {
  const evenW = toEvenDimension(width, 1080);
  const evenH = toEvenDimension(height, 1920);
  const canvas = document.createElement('canvas');
  canvas.width = evenW;
  canvas.height = evenH;

  const outputFormat = new WebMOutputFormat();
  const target = new BufferTarget();
  const output = new Output({
    format: outputFormat,
    target
  });

  const videoSource = new CanvasSource(canvas, {
    codec: 'vp9',
    quality: QUALITY_HIGH,
    alpha: 'keep'
  });

  output.addVideoTrack(videoSource, { frameRate: fps });
  await output.start();

  const totalFrames = Math.max(1, Math.round(duration * fps));
  const frameInterval = 1 / fps;
  const timestamps = Array.from({ length: totalFrames }, (_, i) => i * frameInterval);

  const scene = createCaptionScene({
    style,
    segments,
    motionDirection,
    canvasSize: { width: evenW, height: evenH, fps },
    currentTime: 0,
    customDictionary,
    customEmphasisKeywords,
    isAudioOnly,
    videoInfo: { duration }
  });

  // Preload font & emoji PNGs before encoding frame 0
  await preloadSceneAssets({ style, segments, motionDirection, scene });

  const startTime = performance.now();
  let isFinalized = false;

  try {
    for (let i = 0; i < totalFrames; i++) {
      if (isCancelledRef.current) {
        throw new Error('Caption overlay export cancelled by user');
      }

      const frameTime = timestamps[i];

      // Render styled caption overlay on 100% transparent canvas (videoFrame is null)
      await renderCompositeFrame({
        canvas,
        videoFrame: null,
        scene,
        currentTime: frameTime
      });

      // Add transparent frame to WebM VP9 encoder
      await videoSource.add(frameTime, frameInterval);

      if (i % 5 === 0 || i === totalFrames - 1) {
        const progress = (i + 1) / totalFrames;
        const elapsedMs = performance.now() - startTime;
        const avgFrameMs = elapsedMs / (i + 1);
        const remainingSec = Math.max(0, ((totalFrames - (i + 1)) * avgFrameMs) / 1000);
        onProgress({
          progress,
          currentFrame: i + 1,
          totalFrames,
          percent: Math.round(progress * 100),
          fps,
          etaSeconds: Math.round(remainingSec)
        });
      }
    }

    videoSource.close();
    await output.finalize();
    isFinalized = true;

    const buffer = target.buffer;
    if (!buffer) {
      throw new Error('Failed to generate transparent caption overlay buffer');
    }

    return new Blob([buffer], { type: 'video/webm' });
  } finally {
    if (!isFinalized) {
      try { videoSource.close(); } catch (_) {}
      try { await output.cancel(); } catch (_) {}
    }
    canvas.width = 0;
    canvas.height = 0;
  }
}

