/**
 * Pure multi-clip timeline geometry, source<->timeline mapping, and linked caption ripple engine.
 * Designed for non-destructive trimming, splitting, and ripple-deletion on Video (V1).
 */

export const MIN_CLIP_DURATION = 0.2;
export const AUDIO_SEAM_FADE_SEC = 0.008;

export function roundMs(value) {
  return Math.round((Number(value) || 0) * 1000) / 1000;
}

/**
 * Builds the default single-clip array covering [0, sourceDuration].
 */
export function createDefaultVideoClips(sourceDuration) {
  const safeDur = Number(sourceDuration) || 0;
  if (!(safeDur > 0)) return [];
  const end = roundMs(safeDur);
  return [
    {
      id: 'clip-0',
      sourceStart: 0,
      sourceEnd: end,
      start: 0,
      end
    }
  ];
}

/**
 * Normalizes a clip list against sourceDuration:
 * - Enforces 0 <= sourceStart < sourceEnd <= sourceDuration
 * - Enforces monotonic non-overlapping source intervals & MIN_CLIP_DURATION
 * - Recomputes contiguous ripple-closed timeline [start, end]
 */
export function normalizeVideoClips(clips, sourceDuration) {
  const rawDur = roundMs(Math.max(0, Number(sourceDuration) || 0));
  if (!Array.isArray(clips) || clips.length === 0) {
    return rawDur > 0 ? createDefaultVideoClips(rawDur) : [];
  }

  const maxBound = rawDur > 0
    ? rawDur
    : clips.reduce((m, c) => Math.max(m, Number(c?.sourceEnd) || 0), 0);
  if (!(maxBound > 0)) return [];

  const minLen = Math.min(MIN_CLIP_DURATION, maxBound);
  const normalized = [];
  let sourceCursor = 0;
  let timelineCursor = 0;

  for (let i = 0; i < clips.length; i++) {
    const rawClip = clips[i];
    if (!rawClip) continue;

    let s = Math.max(sourceCursor, Math.min(maxBound - minLen, Number(rawClip.sourceStart) || 0));
    let e = Math.max(s + minLen, Math.min(maxBound, Number(rawClip.sourceEnd) || maxBound));
    s = roundMs(s);
    e = roundMs(e);

    if (e - s < minLen - 0.001) continue;

    const clipDur = roundMs(e - s);
    const tlStart = roundMs(timelineCursor);
    const tlEnd = roundMs(timelineCursor + clipDur);

    normalized.push({
      id: rawClip.id || `clip-${i}-${Math.random().toString(36).slice(2, 6)}`,
      sourceStart: s,
      sourceEnd: e,
      start: tlStart,
      end: tlEnd
    });

    sourceCursor = e;
    timelineCursor = tlEnd;
    if (sourceCursor >= maxBound - minLen + 0.001) break;
  }

  if (normalized.length === 0 && maxBound > 0) {
    return createDefaultVideoClips(maxBound);
  }
  return normalized;
}

/**
 * Returns the active edited sequence duration.
 */
export function getEditedDuration(videoClips, sourceDuration = 0) {
  if (Array.isArray(videoClips) && videoClips.length > 0) {
    return roundMs(Math.max(0, Number(videoClips[videoClips.length - 1]?.end) || 0));
  }
  return roundMs(Math.max(0, Number(sourceDuration) || 0));
}

/**
 * Returns true if the timeline has been trimmed or split/cut relative to full source media.
 */
export function isTimelineEdited(videoClips, sourceDuration) {
  if (!Array.isArray(videoClips) || videoClips.length === 0) return false;
  if (videoClips.length > 1) return true;
  const srcDur = Number(sourceDuration) || 0;
  if (!(srcDur > 0)) return false;
  const first = videoClips[0];
  return (
    Math.abs((Number(first.sourceStart) || 0)) > 0.015 ||
    Math.abs((Number(first.sourceEnd) || 0) - srcDur) > 0.025
  );
}

/**
 * Returns internal cut seam positions in edited timeline seconds.
 */
export function getCutMarkerTimes(videoClips) {
  if (!Array.isArray(videoClips) || videoClips.length <= 1) return [];
  const cuts = [];
  for (let i = 1; i < videoClips.length; i++) {
    cuts.push(roundMs(videoClips[i].start));
  }
  return cuts;
}

/**
 * Maps an edited timeline timestamp to the underlying raw source media timestamp.
 */
export function timelineToSourceTime(timelineTime, videoClips, sourceDuration = 0) {
  const safeRawDur = Math.max(0, Number(sourceDuration) || 0);
  if (!Array.isArray(videoClips) || videoClips.length === 0) {
    const clamped = safeRawDur > 0
      ? Math.max(0, Math.min(safeRawDur, Number(timelineTime) || 0))
      : Math.max(0, Number(timelineTime) || 0);
    return { sourceTime: roundMs(clamped), clipIndex: 0, clip: null };
  }

  const maxTl = Number(videoClips[videoClips.length - 1]?.end) || 0;
  const t = Math.max(0, Math.min(maxTl, Number(timelineTime) || 0));

  for (let i = 0; i < videoClips.length; i++) {
    const clip = videoClips[i];
    if (t < clip.end - 0.0005 || i === videoClips.length - 1) {
      const offset = Math.max(0, Math.min(clip.end - clip.start, t - clip.start));
      return {
        sourceTime: roundMs(clip.sourceStart + offset),
        clipIndex: i,
        clip
      };
    }
  }

  const last = videoClips[videoClips.length - 1];
  return { sourceTime: roundMs(last.sourceEnd), clipIndex: videoClips.length - 1, clip: last };
}

/**
 * Maps a raw source media timestamp back onto the edited timeline.
 */
export function sourceToTimelineTime(sourceTime, videoClips) {
  const s = Math.max(0, Number(sourceTime) || 0);
  if (!Array.isArray(videoClips) || videoClips.length === 0) {
    return { timelineTime: roundMs(s), clipIndex: 0, inCutGap: false, nextClipIndex: -1 };
  }

  if (s < videoClips[0].sourceStart - 0.0005) {
    return { timelineTime: 0, clipIndex: 0, inCutGap: true, nextClipIndex: 0 };
  }

  for (let i = 0; i < videoClips.length; i++) {
    const clip = videoClips[i];
    if (s >= clip.sourceStart - 0.0005 && s <= clip.sourceEnd + 0.0005) {
      const clampedOffset = Math.max(0, Math.min(clip.sourceEnd - clip.sourceStart, s - clip.sourceStart));
      return {
        timelineTime: roundMs(clip.start + clampedOffset),
        clipIndex: i,
        inCutGap: false,
        nextClipIndex: i + 1 < videoClips.length ? i + 1 : -1
      };
    }
    const nextClip = videoClips[i + 1];
    if (nextClip && s > clip.sourceEnd + 0.0005 && s < nextClip.sourceStart - 0.0005) {
      return {
        timelineTime: roundMs(clip.end),
        clipIndex: i,
        inCutGap: true,
        nextClipIndex: i + 1
      };
    }
  }

  const last = videoClips[videoClips.length - 1];
  return {
    timelineTime: roundMs(last.end),
    clipIndex: videoClips.length - 1,
    inCutGap: true,
    nextClipIndex: -1
  };
}

/**
 * Ripples caption segments (and word timestamps) when an interval is removed or inserted
 * at `editPointStart` in edited timeline coordinates.
 */
export function rippleSegmentsByIntervalEdit(segments, editPointStart, removedDuration = 0, insertedDuration = 0) {
  if (!Array.isArray(segments) || segments.length === 0) return [];

  const editAt = roundMs(Math.max(0, editPointStart));
  const rem = roundMs(Math.max(0, removedDuration));
  const ins = roundMs(Math.max(0, insertedDuration));

  if (rem < 0.001 && ins < 0.001) {
    return segments;
  }

  if (ins > 0) {
    return segments.map((seg) => {
      if (seg.end <= editAt + 0.001) return seg;
      if (seg.start >= editAt - 0.001) {
        return {
          ...seg,
          start: roundMs(seg.start + ins),
          end: roundMs(seg.end + ins),
          words: Array.isArray(seg.words)
            ? seg.words.map((w) => ({
                ...w,
                start: roundMs(w.start + ins),
                end: roundMs(w.end + ins)
              }))
            : seg.words
        };
      }
      // Segment straddles restoration point
      const shiftedWords = Array.isArray(seg.words)
        ? seg.words.map((w) => {
            if (w.end <= editAt + 0.001) return w;
            if (w.start >= editAt - 0.001) {
              return { ...w, start: roundMs(w.start + ins), end: roundMs(w.end + ins) };
            }
            return { ...w, end: roundMs(w.end + ins) };
          })
        : seg.words;
      return {
        ...seg,
        end: roundMs(seg.end + ins),
        words: shiftedWords
      };
    });
  }

  const cutStart = editAt;
  const cutEnd = roundMs(cutStart + rem);
  const updated = [];

  for (const seg of segments) {
    if (seg.end <= cutStart + 0.001) {
      updated.push(seg);
      continue;
    }

    if (seg.start >= cutEnd - 0.001) {
      updated.push({
        ...seg,
        start: roundMs(Math.max(0, seg.start - rem)),
        end: roundMs(Math.max(0, seg.end - rem)),
        words: Array.isArray(seg.words)
          ? seg.words.map((w) => ({
              ...w,
              start: roundMs(Math.max(0, w.start - rem)),
              end: roundMs(Math.max(0, w.end - rem))
            }))
          : seg.words
      });
      continue;
    }

    // Overlaps [cutStart, cutEnd]
    if (Array.isArray(seg.words) && seg.words.length > 0) {
      const keptWords = [];
      for (const w of seg.words) {
        if (w.end <= cutStart + 0.001) {
          keptWords.push(w);
        } else if (w.start >= cutEnd - 0.001) {
          keptWords.push({
            ...w,
            start: roundMs(Math.max(0, w.start - rem)),
            end: roundMs(Math.max(0, w.end - rem))
          });
        } else {
          const origDur = Math.max(0.001, w.end - w.start);
          const overlap = Math.max(0, Math.min(w.end, cutEnd) - Math.max(w.start, cutStart));
          if (overlap >= origDur * 0.7) {
            continue;
          }
          if (w.start < cutStart && w.end <= cutEnd) {
            if (cutStart - w.start >= 0.03) {
              keptWords.push({ ...w, end: cutStart });
            }
          } else if (w.start >= cutStart && w.end > cutEnd) {
            if (w.end - cutEnd >= 0.03) {
              keptWords.push({
                ...w,
                start: cutStart,
                end: roundMs(w.end - rem)
              });
            }
          } else if (w.start < cutStart && w.end > cutEnd) {
            const nextEnd = roundMs(w.end - rem);
            if (nextEnd - w.start >= 0.03) {
              keptWords.push({ ...w, end: nextEnd });
            }
          }
        }
      }

      if (keptWords.length === 0) continue;
      updated.push({
        ...seg,
        start: keptWords[0].start,
        end: keptWords[keptWords.length - 1].end,
        text: keptWords.map((w) => (w.word || '').trim()).filter(Boolean).join(' '),
        emoji: keptWords.find((w) => w.emoji)?.emoji || seg.emoji || null,
        words: keptWords
      });
    } else {
      let nextStart = seg.start;
      let nextEnd = seg.end;
      if (seg.start < cutStart && seg.end > cutEnd) {
        nextEnd = roundMs(seg.end - rem);
      } else if (seg.start < cutStart) {
        nextEnd = cutStart;
      } else {
        nextStart = cutStart;
        nextEnd = roundMs(seg.end - rem);
      }
      if (nextEnd - nextStart >= 0.05) {
        updated.push({ ...seg, start: nextStart, end: nextEnd });
      }
    }
  }

  return updated;
}

/**
 * Pure clip edge trim (with non-destructive restore & optional caption ripple)
 * computed against `baseVideoClips` and `baseSegments` for lossless scrubbing.
 */
export function applyClipSourceTrim({
  baseVideoClips,
  baseSegments,
  clipId,
  edge,
  targetSourceTime,
  sourceDuration,
  linkCaptions = true
}) {
  const rawDur = Math.max(0.1, Number(sourceDuration) || 0);
  const normBase = normalizeVideoClips(baseVideoClips, rawDur);
  const idx = normBase.findIndex((c) => c.id === clipId);
  if (idx === -1) {
    return {
      videoClips: normBase,
      segments: Array.isArray(baseSegments) ? baseSegments : [],
      editedDuration: getEditedDuration(normBase, rawDur)
    };
  }

  const baseClip = normBase[idx];
  const minLen = Math.min(MIN_CLIP_DURATION, rawDur);
  const workingClips = normBase.map((c) => ({ ...c }));
  let nextSegments = Array.isArray(baseSegments) ? baseSegments : [];

  if (edge === 'start') {
    const minS = idx > 0 ? normBase[idx - 1].sourceEnd : 0;
    const maxS = roundMs(baseClip.sourceEnd - minLen);
    const clampedStart = roundMs(Math.max(minS, Math.min(maxS, Number(targetSourceTime) || 0)));
    const delta = roundMs(clampedStart - baseClip.sourceStart);
    workingClips[idx].sourceStart = clampedStart;

    if (linkCaptions && Math.abs(delta) >= 0.001) {
      nextSegments = rippleSegmentsByIntervalEdit(
        nextSegments,
        baseClip.start,
        delta > 0 ? delta : 0,
        delta < 0 ? -delta : 0
      );
    }
  } else {
    const minE = roundMs(baseClip.sourceStart + minLen);
    const maxE = idx + 1 < normBase.length ? normBase[idx + 1].sourceStart : roundMs(rawDur);
    const clampedEnd = roundMs(Math.max(minE, Math.min(maxE, Number(targetSourceTime) || 0)));
    const delta = roundMs(clampedEnd - baseClip.sourceEnd);
    workingClips[idx].sourceEnd = clampedEnd;

    if (linkCaptions && Math.abs(delta) >= 0.001) {
      nextSegments = rippleSegmentsByIntervalEdit(
        nextSegments,
        delta < 0 ? roundMs(baseClip.end + delta) : baseClip.end,
        delta < 0 ? -delta : 0,
        delta > 0 ? delta : 0
      );
    }
  }

  const nextClips = normalizeVideoClips(workingClips, rawDur);
  return {
    videoClips: nextClips,
    segments: nextSegments,
    editedDuration: getEditedDuration(nextClips, rawDur)
  };
}

/**
 * Splits a clip at `timelineTime` (optionally splitting a straddling caption segment when linked).
 */
export function splitVideoClipAtTime({
  videoClips,
  segments,
  timelineTime,
  clipId = null,
  sourceDuration,
  linkCaptions = true
}) {
  const rawDur = Math.max(0.1, Number(sourceDuration) || 0);
  const normClips = normalizeVideoClips(videoClips, rawDur);
  const t = roundMs(timelineTime);

  let targetIdx = -1;
  if (clipId) {
    const candidateIdx = normClips.findIndex((c) => c.id === clipId);
    if (
      candidateIdx !== -1 &&
      t >= normClips[candidateIdx].start + MIN_CLIP_DURATION - 0.001 &&
      t <= normClips[candidateIdx].end - MIN_CLIP_DURATION + 0.001
    ) {
      targetIdx = candidateIdx;
    }
  }
  if (targetIdx === -1) {
    targetIdx = normClips.findIndex(
      (c) => t >= c.start + MIN_CLIP_DURATION - 0.001 && t <= c.end - MIN_CLIP_DURATION + 0.001
    );
  }

  if (targetIdx === -1) {
    return {
      didSplit: false,
      newClipId: null,
      videoClips: normClips,
      segments: Array.isArray(segments) ? segments : [],
      editedDuration: getEditedDuration(normClips, rawDur)
    };
  }

  const targetClip = normClips[targetIdx];
  const splitSource = roundMs(targetClip.sourceStart + (t - targetClip.start));
  const secondClipId = `clip-${Math.random().toString(36).slice(2, 9)}`;

  const clipA = {
    id: targetClip.id,
    sourceStart: targetClip.sourceStart,
    sourceEnd: splitSource,
    start: targetClip.start,
    end: t
  };
  const clipB = {
    id: secondClipId,
    sourceStart: splitSource,
    sourceEnd: targetClip.sourceEnd,
    start: t,
    end: targetClip.end
  };

  const replaced = [...normClips];
  replaced.splice(targetIdx, 1, clipA, clipB);
  const nextClips = normalizeVideoClips(replaced, rawDur);

  let nextSegments = Array.isArray(segments) ? segments : [];
  if (linkCaptions && nextSegments.length > 0) {
    const splitSegList = [];
    for (const seg of nextSegments) {
      if (
        seg.start + 0.05 < t &&
        seg.end - 0.05 > t &&
        Array.isArray(seg.words) &&
        seg.words.length >= 2
      ) {
        const words1 = [];
        const words2 = [];
        for (const w of seg.words) {
          if (w.end <= t) {
            words1.push(w);
          } else if (w.start >= t) {
            words2.push(w);
          } else if (t - w.start >= w.end - t) {
            words1.push({ ...w, end: t });
          } else {
            words2.push({ ...w, start: t });
          }
        }
        if (words1.length > 0 && words2.length > 0) {
          splitSegList.push(
            {
              ...seg,
              id: seg.id,
              start: seg.start,
              end: t,
              text: words1.map((w) => (w.word || '').trim()).join(' '),
              emoji: words1.find((w) => w.emoji)?.emoji || null,
              words: words1
            },
            {
              ...seg,
              id: `seg-${Math.random().toString(36).substring(2, 9)}`,
              start: t,
              end: words2[words2.length - 1].end,
              text: words2.map((w) => (w.word || '').trim()).join(' '),
              emoji: words2.find((w) => w.emoji)?.emoji || null,
              words: words2
            }
          );
          continue;
        }
      }
      splitSegList.push(seg);
    }
    nextSegments = splitSegList;
  }

  return {
    didSplit: true,
    newClipId: secondClipId,
    videoClips: nextClips,
    segments: nextSegments,
    editedDuration: getEditedDuration(nextClips, rawDur)
  };
}

/**
 * Deletes a clip and ripple-closes the timeline (and linked captions when enabled).
 * Blocks deletion when only one clip remains.
 */
export function deleteVideoClip({
  videoClips,
  segments,
  clipId,
  sourceDuration,
  linkCaptions = true
}) {
  const rawDur = Math.max(0.1, Number(sourceDuration) || 0);
  const normClips = normalizeVideoClips(videoClips, rawDur);
  if (normClips.length <= 1) {
    return {
      blocked: true,
      videoClips: normClips,
      segments: Array.isArray(segments) ? segments : [],
      editedDuration: getEditedDuration(normClips, rawDur),
      nextSelectedClipId: normClips[0]?.id || null
    };
  }

  const idx = normClips.findIndex((c) => c.id === clipId);
  if (idx === -1) {
    return {
      blocked: false,
      videoClips: normClips,
      segments: Array.isArray(segments) ? segments : [],
      editedDuration: getEditedDuration(normClips, rawDur),
      nextSelectedClipId: null
    };
  }

  const targetClip = normClips[idx];
  const cutStart = targetClip.start;
  const cutDur = roundMs(targetClip.end - targetClip.start);

  const remaining = normClips.filter((c) => c.id !== clipId);
  const nextClips = normalizeVideoClips(remaining, rawDur);
  const nextSelectedClipId = nextClips[Math.min(idx, nextClips.length - 1)]?.id || null;

  let nextSegments = Array.isArray(segments) ? segments : [];
  if (linkCaptions && cutDur > 0.001) {
    nextSegments = rippleSegmentsByIntervalEdit(nextSegments, cutStart, cutDur, 0);
  }

  return {
    blocked: false,
    videoClips: nextClips,
    segments: nextSegments,
    editedDuration: getEditedDuration(nextClips, rawDur),
    nextSelectedClipId
  };
}

/**
 * Projects raw Whisper transcription segments (in source media time) onto an edited clip timeline,
 * dropping spoken words inside cut sections and grouping kept words into clean timeline segments.
 */
export function projectSourceSegmentsToTimeline(rawSourceSegments, videoClips) {
  if (!Array.isArray(rawSourceSegments) || rawSourceSegments.length === 0) return [];
  if (!Array.isArray(videoClips) || videoClips.length === 0) return rawSourceSegments;

  const projected = [];
  const seenIds = new Set();

  for (const seg of rawSourceSegments) {
    const words = Array.isArray(seg.words) ? seg.words : [];
    if (words.length === 0) {
      const mid = ((Number(seg.start) || 0) + (Number(seg.end) || 0)) / 2;
      const clip = videoClips.find((c) => mid >= c.sourceStart && mid <= c.sourceEnd);
      if (!clip) continue;
      const s = roundMs(clip.start + (Math.max(clip.sourceStart, seg.start) - clip.sourceStart));
      const e = roundMs(clip.start + (Math.min(clip.sourceEnd, seg.end) - clip.sourceStart));
      if (e - s >= 0.04) {
        const nextId = seenIds.has(seg.id)
          ? `seg-${Math.random().toString(36).substring(2, 9)}`
          : seg.id;
        seenIds.add(nextId);
        projected.push({ ...seg, id: nextId, start: s, end: e });
      }
      continue;
    }

    // Group words belonging to the same contiguous clip index
    let currentGroup = [];
    let currentClipIdx = -1;

    const flushGroup = () => {
      if (currentGroup.length === 0) return;
      const nextId = seenIds.has(seg.id)
        ? `seg-${Math.random().toString(36).substring(2, 9)}`
        : seg.id;
      seenIds.add(nextId);
      projected.push({
        ...seg,
        id: nextId,
        start: currentGroup[0].start,
        end: currentGroup[currentGroup.length - 1].end,
        text: currentGroup.map((w) => (w.word || '').trim()).filter(Boolean).join(' '),
        emoji: currentGroup.find((w) => w.emoji)?.emoji || null,
        words: currentGroup
      });
      currentGroup = [];
    };

    for (const w of words) {
      const mid = ((Number(w.start) || 0) + (Number(w.end) || 0)) / 2;
      const clipIdx = videoClips.findIndex((c) => mid >= c.sourceStart - 0.001 && mid <= c.sourceEnd + 0.001);
      if (clipIdx === -1) {
        flushGroup();
        currentClipIdx = -1;
        continue;
      }
      const clip = videoClips[clipIdx];
      const clampedSrcStart = Math.max(clip.sourceStart, Math.min(clip.sourceEnd, Number(w.start) || clip.sourceStart));
      const clampedSrcEnd = Math.max(clampedSrcStart, Math.min(clip.sourceEnd, Number(w.end) || clampedSrcStart));
      if (clampedSrcEnd - clampedSrcStart < 0.015) continue;

      if (clipIdx !== currentClipIdx) {
        flushGroup();
        currentClipIdx = clipIdx;
      }

      currentGroup.push({
        ...w,
        start: roundMs(clip.start + (clampedSrcStart - clip.sourceStart)),
        end: roundMs(clip.start + (clampedSrcEnd - clip.sourceStart))
      });
    }
    flushGroup();
  }

  return projected;
}

/**
 * Maps edited timeline segments back to raw source coordinates (used by Reset Trim).
 */
export function unprojectTimelineSegmentsToSource(timelineSegments, videoClips, sourceDuration = 0) {
  if (!Array.isArray(timelineSegments) || timelineSegments.length === 0) return [];
  if (!Array.isArray(videoClips) || videoClips.length === 0) return timelineSegments;

  const restored = [];
  const seenIds = new Set();
  for (const seg of timelineSegments) {
    const words = Array.isArray(seg.words) ? seg.words : [];
    if (words.length === 0) {
      const mappedStart = timelineToSourceTime(seg.start, videoClips, sourceDuration);
      const mappedEnd = timelineToSourceTime(seg.end, videoClips, sourceDuration);
      if (mappedEnd.sourceTime > mappedStart.sourceTime) {
        const nextId = seenIds.has(seg.id)
          ? `seg-${Math.random().toString(36).substring(2, 9)}`
          : seg.id;
        seenIds.add(nextId);
        restored.push({
          ...seg,
          id: nextId,
          start: mappedStart.sourceTime,
          end: mappedEnd.sourceTime
        });
      }
      continue;
    }

    let currentGroup = [];
    let currentClipIdx = -1;

    const flushGroup = () => {
      if (currentGroup.length === 0) return;
      const nextId = seenIds.has(seg.id)
        ? `seg-${Math.random().toString(36).substring(2, 9)}`
        : seg.id;
      seenIds.add(nextId);
      restored.push({
        ...seg,
        id: nextId,
        start: currentGroup[0].start,
        end: currentGroup[currentGroup.length - 1].end,
        text: currentGroup.map((w) => (w.word || '').trim()).filter(Boolean).join(' '),
        emoji: currentGroup.find((w) => w.emoji)?.emoji || null,
        words: currentGroup
      });
      currentGroup = [];
    };

    for (const w of words) {
      const midTl = ((Number(w.start) || 0) + (Number(w.end) || 0)) / 2;
      const midMap = timelineToSourceTime(midTl, videoClips, sourceDuration);
      const clip = midMap.clip;
      if (!clip) continue;
      if (midMap.clipIndex !== currentClipIdx) {
        flushGroup();
        currentClipIdx = midMap.clipIndex;
      }
      const sSrc = roundMs(clip.sourceStart + Math.max(0, Math.min(clip.end - clip.start, (Number(w.start) || 0) - clip.start)));
      const eSrc = roundMs(clip.sourceStart + Math.max(0, Math.min(clip.end - clip.start, (Number(w.end) || 0) - clip.start)));
      currentGroup.push({
        ...w,
        start: sSrc,
        end: Math.max(sSrc + 0.01, eSrc)
      });
    }
    flushGroup();
  }

  return restored;
}
