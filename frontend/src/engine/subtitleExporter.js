/**
 * Pure SRT & WebVTT Subtitle Exporter for AutoCaption Studio.
 * Honors edited words, timestamps, optional text transforms, and edited timeline duration/trims.
 */

function formatTimestamp(seconds = 0, msSep = ',') {
  const safe = Math.max(0, Number(seconds) || 0);
  const totalMs = Math.round(safe * 1000);
  const ms = totalMs % 1000;
  const totalS = Math.floor(totalMs / 1000);
  const s = totalS % 60;
  const totalM = Math.floor(totalS / 60);
  const m = totalM % 60;
  const h = Math.floor(totalM / 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${msSep}${String(ms).padStart(3, '0')}`;
}

export function formatSrtTimestamp(seconds = 0) {
  return formatTimestamp(seconds, ',');
}

export function formatVttTimestamp(seconds = 0) {
  return formatTimestamp(seconds, '.');
}

function applyTextTransform(text = '', transform = 'none') {
  const tf = String(transform || 'none').toLowerCase();
  if (tf === 'uppercase') return text.toUpperCase();
  if (tf === 'lowercase') return text.toLowerCase();
  if (tf === 'capitalize') {
    return text.split(' ').map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w)).join(' ');
  }
  return text;
}

function buildCues(segments = [], { textTransform = 'none', maxDuration = null } = {}) {
  if (!Array.isArray(segments) || segments.length === 0) return [];
  const maxDur = (maxDuration !== null && maxDuration !== undefined && Number(maxDuration) > 0)
    ? Number(maxDuration)
    : null;

  const cues = [];
  for (const seg of segments) {
    if (!seg || typeof seg !== 'object') continue;

    let text = '';
    let start = 0;
    let end = 0;

    if (Array.isArray(seg.words) && seg.words.length > 0) {
      const validWords = seg.words.filter((w) => w && String(w.word || w.text || '').trim());
      if (validWords.length === 0) continue;
      text = validWords.map((w) => String(w.word || w.text || '').trim()).join(' ');
      start = Number(validWords[0].start ?? seg.start ?? 0) || 0;
      end = Number(validWords[validWords.length - 1].end ?? seg.end ?? (start + 0.5)) || (start + 0.5);
    } else {
      text = String(seg.text || '').trim();
      if (!text) continue;
      start = Number(seg.start ?? 0) || 0;
      end = Number(seg.end ?? (start + 0.5)) || (start + 0.5);
    }

    start = Math.max(0, start);
    if (maxDur !== null) {
      if (start >= maxDur - 0.01) continue;
      end = Math.min(end, maxDur);
    }
    if (end <= start) {
      end = start + 0.05;
      if (maxDur !== null) end = Math.min(end, maxDur);
    }
    if (end - start < 0.01) continue;

    cues.push({
      start: Math.round(start * 1000) / 1000,
      end: Math.round(end * 1000) / 1000,
      text: applyTextTransform(text, textTransform)
    });
  }

  cues.sort((a, b) => (a.start - b.start) || (a.end - b.end));
  return cues;
}

export function generateSrt(segments = [], options = {}) {
  const cues = buildCues(segments, options);
  if (cues.length === 0) return '';
  return cues
    .map((cue, idx) => `${idx + 1}\n${formatSrtTimestamp(cue.start)} --> ${formatSrtTimestamp(cue.end)}\n${cue.text}`)
    .join('\n\n') + '\n';
}

export function generateVtt(segments = [], options = {}) {
  const cues = buildCues(segments, options);
  if (cues.length === 0) return 'WEBVTT\n';
  return 'WEBVTT\n\n' + cues
    .map((cue) => `${formatVttTimestamp(cue.start)} --> ${formatVttTimestamp(cue.end)}\n${String(cue.text || '').replace(/-->/g, '--&gt;')}`)
    .join('\n\n') + '\n';
}

export function downloadSubtitleFile({
  segments = [],
  format = 'srt',
  baseName = 'subtitles',
  textTransform = 'none',
  maxDuration = null
} = {}) {
  const fmt = String(format || 'srt').toLowerCase() === 'vtt' ? 'vtt' : 'srt';
  const content = fmt === 'vtt'
    ? generateVtt(segments, { textTransform, maxDuration })
    : generateSrt(segments, { textTransform, maxDuration });

  const cleanBase = String(baseName || 'subtitles')
    .replace(/\.[^/.]+$/, '')
    .replace(/[/\\?%*:|"<>]/g, '')
    .trim() || 'subtitles';
  const filename = `${cleanBase}.${fmt}`;
  const mimeType = fmt === 'vtt' ? 'text/vtt;charset=utf-8' : 'application/x-subrip;charset=utf-8';

  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => {
    try { URL.revokeObjectURL(url); } catch { /* ignore */ }
  }, 5000);

  return { filename, content, format: fmt };
}
