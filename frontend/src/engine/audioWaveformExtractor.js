/**
 * Audio Waveform Extraction Engine
 * Extracts and downsamples audio amplitude peaks from video/audio files
 * for high-performance canvas timeline rendering.
 */

const BACKEND_URL = 'http://127.0.0.1:8000';
const DEFAULT_WAVEFORM_BINS = 4000;
const MAX_BROWSER_DECODE_BYTES = 80 * 1024 * 1024; // 80 MB safety cap for in-browser decodeAudioData
const MAX_BROWSER_DECODE_DURATION_SEC = 300;       // 5 min safety cap for in-browser decodeAudioData
const MAX_SYNTHETIC_SAMPLES = 8000;

const waveformCache = new Map();
const MAX_WAVEFORM_CACHE_ENTRIES = 10;

function setBoundedWaveformCache(key, value) {
  if (waveformCache.has(key)) {
    waveformCache.delete(key);
  }
  waveformCache.set(key, value);
  while (waveformCache.size > MAX_WAVEFORM_CACHE_ENTRIES) {
    const oldestKey = waveformCache.keys().next().value;
    waveformCache.delete(oldestKey);
  }
}

/**
 * Resolves a lightweight backend FFmpeg waveform endpoint URL when media is
 * served/accessible by the local FastAPI backend (linked path, uploaded file, demo).
 */
export function resolveBackendWaveformUrl({ url = '', linkedPath = null, videoFilename = null, bins = DEFAULT_WAVEFORM_BINS } = {}) {
  const safeBins = Math.max(200, Math.min(16000, Math.floor(Number(bins) || DEFAULT_WAVEFORM_BINS)));
  let origin = BACKEND_URL;

  if (linkedPath && typeof linkedPath === 'string' && linkedPath.trim()) {
    return `${origin}/api/media/waveform?path=${encodeURIComponent(linkedPath.trim())}&bins=${safeBins}`;
  }

  if (url && typeof url === 'string') {
    const trimmed = url.trim();
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('/')) {
      try {
        const parsed = new URL(trimmed, BACKEND_URL);
        const host = parsed.hostname.toLowerCase();
        const isLocalBackend = (host === '127.0.0.1' || host === 'localhost') && (parsed.port === '8000' || trimmed.startsWith('/'));
        if (isLocalBackend) {
          origin = parsed.origin;
          if (parsed.pathname === '/api/media/stream') {
            const pathParam = parsed.searchParams.get('path');
            if (pathParam) {
              return `${origin}/api/media/waveform?path=${encodeURIComponent(pathParam)}&bins=${safeBins}`;
            }
          }
          const staticMatch = parsed.pathname.match(/^\/static\/(?:uploads|demo|exports)\/(.+)$/);
          if (staticMatch && staticMatch[1]) {
            const decodedName = decodeURIComponent(staticMatch[1]);
            return `${origin}/api/media/waveform?filename=${encodeURIComponent(decodedName)}&bins=${safeBins}`;
          }
        }
      } catch (_) {
        // Invalid URL; ignore
      }
    }
  }

  if (videoFilename && typeof videoFilename === 'string' && videoFilename.trim() && (!url || !url.startsWith('blob:'))) {
    return `${origin}/api/media/waveform?filename=${encodeURIComponent(videoFilename.trim())}&bins=${safeBins}`;
  }

  return null;
}

/**
 * Generate synthetic vocal waveform peaks based on caption segments
 * (Used as instantaneous fallback or when video has silent/no audio stream)
 */
export function generateSyntheticPeaks(duration = 10, segments = [], samplesPerSecond = 80) {
  const safeDuration = Math.max(0.1, Number(duration) || 10);
  const cappedSps = Math.min(samplesPerSecond, Math.max(1, MAX_SYNTHETIC_SAMPLES / safeDuration));
  const totalSamples = Math.max(10, Math.min(MAX_SYNTHETIC_SAMPLES, Math.floor(safeDuration * cappedSps)));
  const effectiveSps = totalSamples / safeDuration;
  const peaks = new Float32Array(totalSamples);

  // Background room tone base amplitude
  for (let i = 0; i < totalSamples; i++) {
    peaks[i] = 0.06 + Math.random() * 0.04;
  }

  // Inject speech bursts where segments and words exist
  if (segments && segments.length > 0) {
    for (const seg of segments) {
      const segStartSample = Math.floor(seg.start * effectiveSps);
      const segEndSample = Math.min(totalSamples - 1, Math.ceil(seg.end * effectiveSps));

      if (seg.words && seg.words.length > 0) {
        for (const w of seg.words) {
          const wStart = Math.floor(w.start * effectiveSps);
          const wEnd = Math.min(totalSamples - 1, Math.ceil(w.end * effectiveSps));
          const wLen = Math.max(1, wEnd - wStart);

          for (let s = wStart; s <= wEnd; s++) {
            if (s >= 0 && s < totalSamples) {
              const progress = (s - wStart) / wLen;
              // Bell-curve shape for vocal word envelope
              const envelope = Math.sin(progress * Math.PI);
              const jitter = 0.7 + Math.random() * 0.3;
              peaks[s] = Math.min(1.0, 0.25 + envelope * 0.65 * jitter);
            }
          }
        }
      } else {
        // Segment-level envelope
        for (let s = segStartSample; s <= segEndSample; s++) {
          if (s >= 0 && s < totalSamples) {
            peaks[s] = 0.35 + Math.random() * 0.45;
          }
        }
      }
    }
  }

  return peaks;
}

/**
 * Extracts lightweight audio amplitude peaks:
 * 1. Prefers backend streaming FFmpeg endpoint (/api/media/waveform) for O(1) browser RAM.
 * 2. Guards browser-only File/Blob decoding to <= 80 MB & <= 300s (falls back to synthetic peaks).
 * 3. Decodes small local files directly without duplicating ArrayBuffer (.slice(0) removed).
 */
export async function extractAudioPeaks({
  file = null,
  url = '',
  linkedPath = null,
  linkedSourcePath = null,
  videoFilename = null,
  backendAvailable = true,
  duration = 10,
  segments = [],
  samplesPerSecond = 80,
  bins = DEFAULT_WAVEFORM_BINS,
  signal = null
}) {
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const effectiveLinkedPath = linkedPath || linkedSourcePath || null;
  const backendWaveformUrl = backendAvailable !== false
    ? resolveBackendWaveformUrl({ url, linkedPath: effectiveLinkedPath, videoFilename, bins })
    : null;
  const cacheKey = backendWaveformUrl
    ? `be:${backendWaveformUrl}`
    : (file ? `${file.name}_${file.size}_${file.lastModified}` : (url || 'default'));

  if (waveformCache.has(cacheKey)) {
    const hit = waveformCache.get(cacheKey);
    // Move to end for LRU
    waveformCache.delete(cacheKey);
    waveformCache.set(cacheKey, hit);
    return hit;
  }

  // 1. Preferred Path: Backend FFmpeg streaming peak extraction (zero multi-GB browser download)
  if (backendWaveformUrl) {
    try {
      const fetchOpts = { cache: 'default' };
      if (signal) fetchOpts.signal = signal;
      const response = await fetch(backendWaveformUrl, fetchOpts);
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      if (response.ok) {
        const data = await response.json();
        const serverDur = Number(data?.duration) > 0 ? Number(data.duration) : (Number(duration) || 10);
        if (data?.has_audio === false || !Array.isArray(data?.peaks) || data.peaks.length === 0) {
          const synthetic = generateSyntheticPeaks(serverDur, segments, samplesPerSecond);
          const silentResult = {
            peaks: synthetic,
            duration: serverDur,
            samplesPerSecond: synthetic.length / Math.max(0.1, serverDur),
            sampleRate: 8000,
            channels: 1,
            isSynthetic: true,
            hasAudio: false
          };
          setBoundedWaveformCache(cacheKey, silentResult);
          return silentResult;
        }

        const peaks = new Float32Array(data.peaks.length);
        for (let i = 0; i < data.peaks.length; i++) {
          const v = Number(data.peaks[i]);
          peaks[i] = Number.isFinite(v) ? Math.min(1.0, Math.max(0.04, v)) : 0.04;
        }
        const result = {
          peaks,
          duration: serverDur,
          samplesPerSecond: peaks.length / Math.max(0.1, serverDur),
          sampleRate: 8000,
          channels: 1,
          isSynthetic: false,
          hasAudio: true,
          cached: Boolean(data.cached)
        };
        setBoundedWaveformCache(cacheKey, result);
        return result;
      }
    } catch (err) {
      if (err?.name === 'AbortError' || signal?.aborted) {
        throw err;
      }
      console.warn('[AudioWaveform] Backend waveform endpoint unavailable, falling back safely:', err.message);
    }

    // Never fall back to downloading multi-GB backend stream URLs into browser RAM
    if (!file || file.size > MAX_BROWSER_DECODE_BYTES || duration > MAX_BROWSER_DECODE_DURATION_SEC) {
      const synthetic = generateSyntheticPeaks(duration, segments, samplesPerSecond);
      return {
        peaks: synthetic,
        duration: duration || 10,
        samplesPerSecond: synthetic.length / Math.max(0.1, duration || 10),
        sampleRate: 8000,
        channels: 1,
        isSynthetic: true
      };
    }
  }

  // 2. Safety guard for browser-only large files (> 80 MB or > 5 min): instant synthetic peaks
  if (
    (file && typeof file.size === 'number' && file.size > MAX_BROWSER_DECODE_BYTES) ||
    (Number(duration) > MAX_BROWSER_DECODE_DURATION_SEC)
  ) {
    const synthetic = generateSyntheticPeaks(duration, segments, samplesPerSecond);
    const largeFallback = {
      peaks: synthetic,
      duration: duration || 10,
      samplesPerSecond: synthetic.length / Math.max(0.1, duration || 10),
      sampleRate: 44100,
      channels: 1,
      isSynthetic: true
    };
    setBoundedWaveformCache(cacheKey, largeFallback);
    return largeFallback;
  }

  let audioCtx = null;
  try {
    let arrayBuffer = null;

    if (file && file instanceof Blob) {
      arrayBuffer = await file.arrayBuffer();
    } else if (url && (url.startsWith('http') || url.startsWith('blob:'))) {
      const fetchOpts = { cache: 'default' };
      if (signal) fetchOpts.signal = signal;
      const response = await fetch(url, fetchOpts);
      if (!response.ok) throw new Error(`HTTP fetch error: ${response.status}`);
      const contentLength = Number(response.headers.get('content-length') || 0);
      if (contentLength > MAX_BROWSER_DECODE_BYTES) {
        throw new Error(`Media too large (${Math.round(contentLength / (1024 * 1024))} MB) for browser AudioContext decode`);
      }
      arrayBuffer = await response.arrayBuffer();
    }

    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    if (!arrayBuffer || arrayBuffer.byteLength === 0) {
      throw new Error('No valid audio array buffer available');
    }
    if (arrayBuffer.byteLength > MAX_BROWSER_DECODE_BYTES) {
      throw new Error('Buffer exceeds safe browser decode limit');
    }

    // Decode Audio Data directly without duplicating ArrayBuffer via .slice(0)
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) {
      throw new Error('AudioContext not supported in this browser');
    }

    audioCtx = new AudioContextClass();
    const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    if (!audioBuffer || audioBuffer.length === 0) {
      throw new Error('Decoded audio buffer is empty');
    }

    const audioDuration = audioBuffer.duration || duration || 10;
    const sampleRate = audioBuffer.sampleRate;
    const numChannels = audioBuffer.numberOfChannels;
    const targetSps = Math.min(samplesPerSecond, Math.max(1, MAX_SYNTHETIC_SAMPLES / Math.max(1, audioDuration)));
    const totalOutputSamples = Math.max(10, Math.min(MAX_SYNTHETIC_SAMPLES, Math.floor(audioDuration * targetSps)));
    const samplesPerBucket = Math.max(1, Math.floor(audioBuffer.length / totalOutputSamples));
    const peaks = new Float32Array(totalOutputSamples);

    // Sum channel data into mono peak envelopes
    const channelData = [];
    for (let c = 0; c < numChannels; c++) {
      channelData.push(audioBuffer.getChannelData(c));
    }

    let maxGlobalAmp = 0.01;

    for (let i = 0; i < totalOutputSamples; i++) {
      const startSample = i * samplesPerBucket;
      const endSample = Math.min(audioBuffer.length, startSample + samplesPerBucket);
      let sumSquares = 0;
      let count = 0;

      for (let s = startSample; s < endSample; s += 2) {
        let monoSample = 0;
        for (let c = 0; c < numChannels; c++) {
          monoSample += channelData[c][s] || 0;
        }
        monoSample = monoSample / numChannels;
        sumSquares += monoSample * monoSample;
        count++;
      }

      const rms = count > 0 ? Math.sqrt(sumSquares / count) : 0;
      peaks[i] = rms;
      if (rms > maxGlobalAmp) maxGlobalAmp = rms;
    }

    // Normalize amplitude with headroom
    const normFactor = 1.0 / Math.max(0.05, maxGlobalAmp);
    for (let i = 0; i < totalOutputSamples; i++) {
      peaks[i] = Math.min(1.0, Math.max(0.04, peaks[i] * normFactor));
    }

    const result = {
      peaks,
      duration: audioDuration,
      samplesPerSecond: totalOutputSamples / Math.max(0.1, audioDuration),
      sampleRate,
      channels: numChannels,
      isSynthetic: false
    };

    setBoundedWaveformCache(cacheKey, result);
    return result;
  } catch (err) {
    if (err?.name === 'AbortError' || signal?.aborted) {
      throw err;
    }
    console.warn('[AudioWaveform] Could not extract raw audio PCM, generating vocal envelope fallback:', err.message);
    const synthetic = generateSyntheticPeaks(duration, segments, samplesPerSecond);
    return {
      peaks: synthetic,
      duration: duration || 10,
      samplesPerSecond: synthetic.length / Math.max(0.1, duration || 10),
      sampleRate: 44100,
      channels: 2,
      isSynthetic: true
    };
  } finally {
    if (audioCtx && audioCtx.state !== 'closed') {
      audioCtx.close().catch(() => {});
    }
  }
}
