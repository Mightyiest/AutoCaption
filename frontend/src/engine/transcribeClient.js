const BACKEND_URL = 'http://127.0.0.1:8000';

const POLL_INTERVAL_MS = 400;
const MAX_TRANSIENT_ERRORS = 3;
const MAX_RECENT_LINES = 150;

function createAbortError(message = 'Transcription cancelled by user') {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

export function formatDurationClock(seconds) {
  const val = Number(seconds);
  if (!Number.isFinite(val) || val < 0) return '00:00';
  const totalSec = Math.floor(val);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n) => String(n).padStart(2, '0');
  if (hrs > 0) {
    return `${hrs}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}

export function formatEtaShort(seconds) {
  const val = Number(seconds);
  if (!Number.isFinite(val) || val < 0) return 'Calculating...';
  if (val < 1) return '<1s';
  const totalSec = Math.round(val);
  if (totalSec < 60) return `${totalSec}s`;
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${hrs}h ${String(mins).padStart(2, '0')}m`;
  }
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

export function formatLanguageLabel(code) {
  if (!code) return null;
  const map = {
    en: 'English',
    tl: 'Filipino / Tagalog',
    es: 'Spanish',
    fr: 'French',
    de: 'German',
    it: 'Italian',
    pt: 'Portuguese',
    ja: 'Japanese',
    ko: 'Korean',
    zh: 'Chinese',
    hi: 'Hindi',
    ar: 'Arabic',
    ru: 'Russian'
  };
  const key = String(code).toLowerCase();
  return map[key] ? `${map[key]} (${key.toUpperCase()})` : key.toUpperCase();
}

export async function uploadVideoWithProgress(file, { onProgress, signal } = {}) {
  if (!file) {
    throw new Error('No file provided for upload');
  }
  if (signal?.aborted) {
    throw createAbortError('Upload cancelled by user');
  }

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const formData = new FormData();
    formData.append('file', file);

    const onAbort = () => {
      try {
        xhr.abort();
      } catch {
        // Ignore XHR abort errors
      }
      reject(createAbortError('Upload cancelled by user'));
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const cleanup = () => {
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
    };

    xhr.upload.onprogress = (evt) => {
      if (!onProgress) return;
      const total = evt.lengthComputable && evt.total > 0 ? evt.total : (file.size || 0);
      const loaded = evt.loaded || 0;
      const percent = total > 0 ? Math.min(99, Math.round((loaded / total) * 100)) : 0;
      onProgress({
        percent,
        loadedBytes: loaded,
        totalBytes: total
      });
    };

    xhr.onload = () => {
      cleanup();
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const data = JSON.parse(xhr.responseText || '{}');
          if (onProgress) {
            onProgress({ percent: 100, loadedBytes: file.size || 0, totalBytes: file.size || 0 });
          }
          resolve({
            video_filename: data.video_filename,
            video_url: data.video_url,
            width: data.width,
            height: data.height,
            fps: data.fps,
            duration: data.duration
          });
        } catch {
          reject(new Error('Invalid JSON response from video upload'));
        }
      } else {
        let detail = `Upload failed (HTTP ${xhr.status})`;
        try {
          const errData = JSON.parse(xhr.responseText || '{}');
          if (errData.detail) detail = errData.detail;
        } catch {
          // Non-JSON error body
        }
        reject(new Error(detail));
      }
    };

    xhr.onerror = () => {
      cleanup();
      reject(new Error('Network error while uploading video to backend'));
    };

    xhr.onabort = () => {
      cleanup();
      reject(createAbortError('Upload cancelled by user'));
    };

    xhr.open('POST', `${BACKEND_URL}/api/upload-video`);
    xhr.send(formData);
  });
}

function sleepWithAbort(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError());
      return;
    }
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError());
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

export async function cancelBackendTranscriptionJob(jobId) {
  if (!jobId) return;
  try {
    await fetch(`${BACKEND_URL}/api/transcribe-cancel/${encodeURIComponent(jobId)}`, {
      method: 'POST'
    });
  } catch {
    // Ignore network failures during best-effort cancel
  }
}

export async function runAsyncTranscription({
  videoFilename = null,
  linkedPath = null,
  file = null,
  modelName = 'base',
  language = null,
  maxWordsPerSegment = 3,
  removePunctuation = false,
  onProgress,
  signal
} = {}) {
  if (signal?.aborted) {
    throw createAbortError();
  }

  const startedAt = Date.now();
  const emit = (patch) => {
    if (typeof onProgress === 'function') {
      try {
        onProgress(patch);
      } catch {
        // Ignore progress listener exceptions
      }
    }
  };

  let resolvedFilename = videoFilename || (linkedPath ? linkedPath.split(/[/\\]/).pop() : null);
  let uploadedVideoUrl = null;
  let uploadedDuration = 0;

  // Step 1: Upload raw File if no linked path and not already uploaded on backend
  if (file instanceof Blob && !linkedPath && !videoFilename) {
    emit({
      stage: 'uploading',
      status: 'uploading',
      stageLabel: 'Uploading media to local backend...',
      modelName,
      percent: 0,
      extractPercent: 0,
      processedSeconds: 0,
      totalDuration: 0,
      elapsedSeconds: 0,
      etaSeconds: null,
      realtimeSpeed: null,
      recentLines: [],
      startedAt
    });

    const uploadData = await uploadVideoWithProgress(file, {
      signal,
      onProgress: ({ percent, loadedBytes, totalBytes }) => {
        const mbDone = (loadedBytes / (1024 * 1024)).toFixed(1);
        const mbTot = totalBytes > 0 ? (totalBytes / (1024 * 1024)).toFixed(1) : '?';
        emit({
          stage: 'uploading',
          status: 'uploading',
          stageLabel: `Uploading media (${mbDone} / ${mbTot} MB)...`,
          modelName,
          percent,
          elapsedSeconds: Number(((Date.now() - startedAt) / 1000).toFixed(1)),
          startedAt
        });
      }
    });

    resolvedFilename = uploadData.video_filename;
    uploadedVideoUrl = uploadData.video_url || null;
    uploadedDuration = Number(uploadData.duration) || 0;
  }

  if (signal?.aborted) {
    throw createAbortError();
  }

  if (!resolvedFilename && !linkedPath) {
    throw new Error('No media file or path provided for transcription');
  }

  // Step 2: Start async backend transcription job
  const startRes = await fetch(`${BACKEND_URL}/api/transcribe-start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      video_filename: resolvedFilename || '',
      linked_path: linkedPath || null,
      model_name: modelName || 'base',
      language: language && language !== 'auto' ? language : null,
      max_words_per_segment: Math.max(1, Number(maxWordsPerSegment) || 3),
      remove_punctuation: Boolean(removePunctuation)
    }),
    signal
  });

  if (!startRes.ok) {
    const errData = await startRes.json().catch(() => ({}));
    throw new Error(errData.detail || `Failed to start transcription (HTTP ${startRes.status})`);
  }

  const startData = await startRes.json();
  const jobId = startData.job_id;
  const initialDuration = Number(startData.duration) || uploadedDuration || 0;

  let cancelRequested = false;
  const requestCancel = () => {
    if (cancelRequested) return;
    cancelRequested = true;
    emit({
      jobId,
      stage: 'cancelling',
      status: 'cancelling',
      stageLabel: 'Cancelling transcription...'
    });
    cancelBackendTranscriptionJob(jobId);
  };

  if (signal) {
    if (signal.aborted) {
      requestCancel();
      throw createAbortError();
    }
    signal.addEventListener('abort', requestCancel, { once: true });
  }

  let lastSeq = 0;
  let lastResetGen = 0;
  let recentLines = [];
  let consecutiveErrors = 0;

  emit({
    jobId,
    status: 'queued',
    stage: 'queued',
    stageLabel: 'Starting transcription pipeline...',
    modelName: startData.model_name || modelName,
    percent: 0,
    extractPercent: 0,
    processedSeconds: 0,
    totalDuration: initialDuration,
    elapsedSeconds: Number(((Date.now() - startedAt) / 1000).toFixed(1)),
    etaSeconds: null,
    realtimeSpeed: null,
    language: language && language !== 'auto' ? language : null,
    languageProbability: null,
    segmentCount: 0,
    wordCount: 0,
    recentLines: [],
    startedAt
  });

  try {
    // Step 3: Poll incremental progress until terminal status
    while (true) {
      if (signal?.aborted) {
        requestCancel();
        throw createAbortError();
      }

      let progRes;
      try {
        progRes = await fetch(
          `${BACKEND_URL}/api/transcribe-progress/${encodeURIComponent(jobId)}?since_seq=${lastSeq}`,
          { cache: 'no-store' }
        );
      } catch (netErr) {
        if (signal?.aborted) {
          requestCancel();
          throw createAbortError();
        }
        consecutiveErrors += 1;
        if (consecutiveErrors > MAX_TRANSIENT_ERRORS) {
          throw new Error(`Lost connection to backend while transcribing: ${netErr.message}`);
        }
        await sleepWithAbort(POLL_INTERVAL_MS, signal);
        continue;
      }

      if (progRes.status === 404) {
        throw new Error('Transcription job lost (backend server restarted). Please retry.');
      }
      if (!progRes.ok) {
        consecutiveErrors += 1;
        if (consecutiveErrors > MAX_TRANSIENT_ERRORS) {
          const errData = await progRes.json().catch(() => ({}));
          throw new Error(errData.detail || `Failed reading transcription progress (HTTP ${progRes.status})`);
        }
        await sleepWithAbort(POLL_INTERVAL_MS, signal);
        continue;
      }

      consecutiveErrors = 0;
      const data = await progRes.json();

      // Handle GPU -> CPU retry buffer reset
      const serverResetGen = Number(data.reset_gen || 0);
      if (serverResetGen !== lastResetGen) {
        lastResetGen = serverResetGen;
        recentLines = [];
        lastSeq = 0;
      }

      const incomingLines = Array.isArray(data.new_lines) ? data.new_lines : [];
      if (incomingLines.length > 0) {
        recentLines = [...recentLines, ...incomingLines];
        if (recentLines.length > MAX_RECENT_LINES) {
          recentLines = recentLines.slice(-MAX_RECENT_LINES);
        }
      }
      lastSeq = Math.max(lastSeq, Number(data.latest_seq || 0));

      const snapshot = {
        jobId,
        status: data.status,
        stage: data.stage || data.status,
        stageLabel: data.stage_label || '',
        modelName: data.model_name || modelName,
        device: data.device || null,
        computeType: data.compute_type || null,
        percent: Number(data.percent ?? 0),
        extractPercent: Number(data.extract_percent ?? 0),
        processedSeconds: Number(data.processed_seconds ?? 0),
        totalDuration: Number(data.total_duration || initialDuration || 0),
        elapsedSeconds: Number(data.elapsed_seconds ?? ((Date.now() - startedAt) / 1000)),
        etaSeconds: data.eta_seconds !== undefined ? data.eta_seconds : null,
        realtimeSpeed: data.realtime_speed !== undefined ? data.realtime_speed : null,
        language: data.language || null,
        languageProbability: data.language_probability !== undefined ? data.language_probability : null,
        segmentCount: Number(data.segment_count ?? 0),
        wordCount: Number(data.word_count ?? 0),
        latestSeq: lastSeq,
        newLines: incomingLines,
        recentLines,
        error: data.error || null,
        startedAt
      };

      emit(snapshot);

      if (data.status === 'cancelled') {
        throw createAbortError(data.error || 'Transcription cancelled by user');
      }
      if (data.status === 'error') {
        throw new Error(data.error || 'Transcription failed on server');
      }
      if (data.status === 'done') {
        break;
      }

      await sleepWithAbort(POLL_INTERVAL_MS, signal);
    }

    if (signal?.aborted) {
      requestCancel();
      throw createAbortError();
    }

    // Step 4: Fetch final full transcript result once
    const resultRes = await fetch(
      `${BACKEND_URL}/api/transcribe-result/${encodeURIComponent(jobId)}`,
      { cache: 'no-store' }
    );
    if (!resultRes.ok) {
      const errData = await resultRes.json().catch(() => ({}));
      if (resultRes.status === 410) {
        throw createAbortError(errData.detail || 'Transcription cancelled by user');
      }
      throw new Error(errData.detail || `Failed to fetch transcription result (HTTP ${resultRes.status})`);
    }

    const resultData = await resultRes.json();
    return {
      ...resultData,
      video_filename: resultData.video_filename || resolvedFilename,
      ...(uploadedVideoUrl ? { video_url: uploadedVideoUrl } : {})
    };
  } finally {
    if (signal) {
      signal.removeEventListener('abort', requestCancel);
    }
  }
}
