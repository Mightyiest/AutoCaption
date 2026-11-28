import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MIN_CLIP_DURATION,
  createDefaultVideoClips,
  normalizeVideoClips,
  isTimelineEdited,
  getCutMarkerTimes,
  timelineToSourceTime,
  sourceToTimelineTime,
  applyClipSourceTrim,
  splitVideoClipAtTime,
  deleteVideoClip,
  projectSourceSegmentsToTimeline,
  unprojectTimelineSegmentsToSource
} from './clipTimeline.js';

function makeSampleSegments() {
  return [
    {
      id: 'seg-1',
      start: 0.5,
      end: 2.5,
      text: 'Hello world today',
      words: [
        { id: 'w1', word: 'Hello', start: 0.5, end: 1.0 },
        { id: 'w2', word: 'world', start: 1.0, end: 1.8 },
        { id: 'w3', word: 'today', start: 1.8, end: 2.5 }
      ]
    },
    {
      id: 'seg-2',
      start: 4.0,
      end: 6.0,
      text: 'Watch this trick',
      words: [
        { id: 'w4', word: 'Watch', start: 4.0, end: 4.6 },
        { id: 'w5', word: 'this', start: 4.6, end: 5.2 },
        { id: 'w6', word: 'trick', start: 5.2, end: 6.0 }
      ]
    },
    {
      id: 'seg-3',
      start: 7.5,
      end: 9.0,
      text: 'Final outro',
      words: [
        { id: 'w7', word: 'Final', start: 7.5, end: 8.2 },
        { id: 'w8', word: 'outro', start: 8.2, end: 9.0 }
      ]
    }
  ];
}

test('createDefaultVideoClips, normalizeVideoClips & isTimelineEdited', () => {
  const clips = createDefaultVideoClips(10.0);
  assert.equal(clips.length, 1);
  assert.deepEqual(clips[0], {
    id: 'clip-0',
    sourceStart: 0,
    sourceEnd: 10,
    start: 0,
    end: 10
  });
  assert.equal(isTimelineEdited(clips, 10.0), false);

  const edited = normalizeVideoClips([
    { id: 'c1', sourceStart: 1.0, sourceEnd: 4.0 },
    { id: 'c2', sourceStart: 6.0, sourceEnd: 9.5 }
  ], 10.0);
  assert.equal(edited.length, 2);
  assert.equal(edited[0].start, 0);
  assert.equal(edited[0].end, 3);
  assert.equal(edited[1].start, 3);
  assert.equal(edited[1].end, 6.5);
  assert.equal(isTimelineEdited(edited, 10.0), true);
  assert.deepEqual(getCutMarkerTimes(edited), [3]);
});

test('applyClipSourceTrim supports inward trim, ripple captions, and non-destructive outward restore', () => {
  const baseClips = createDefaultVideoClips(10.0);
  const baseSegments = makeSampleSegments();

  // Trim start inward to 2.0s (removes "Hello", "world" and trims "today" start from 1.8 -> 2.0, shifted -2.0 -> 0..0.5)
  const trimmed = applyClipSourceTrim({
    baseVideoClips: baseClips,
    baseSegments,
    clipId: 'clip-0',
    edge: 'start',
    targetSourceTime: 2.0,
    sourceDuration: 10.0,
    linkCaptions: true
  });

  assert.equal(trimmed.videoClips[0].sourceStart, 2.0);
  assert.equal(trimmed.editedDuration, 8.0);
  assert.equal(trimmed.segments[0].text, 'today');
  assert.equal(trimmed.segments[0].start, 0);
  assert.equal(trimmed.segments[0].end, 0.5);
  assert.equal(trimmed.segments[1].start, 2.0);
  assert.equal(trimmed.segments[2].start, 5.5);

  // Mid-drag reversal back to sourceStart=0 using the same base snapshot restores all words identically
  const restoredFromBase = applyClipSourceTrim({
    baseVideoClips: baseClips,
    baseSegments,
    clipId: 'clip-0',
    edge: 'start',
    targetSourceTime: 0.0,
    sourceDuration: 10.0,
    linkCaptions: true
  });
  assert.equal(restoredFromBase.editedDuration, 10.0);
  assert.equal(restoredFromBase.segments.length, 3);
  assert.equal(restoredFromBase.segments[0].text, 'Hello world today');

  // Outward restore after a committed trim shifts downstream captions forward properly
  const trimmedStartAt1 = applyClipSourceTrim({
    baseVideoClips: baseClips,
    baseSegments,
    clipId: 'clip-0',
    edge: 'start',
    targetSourceTime: 1.0,
    sourceDuration: 10.0,
    linkCaptions: true
  });
  const unTrimmedOutward = applyClipSourceTrim({
    baseVideoClips: trimmedStartAt1.videoClips,
    baseSegments: trimmedStartAt1.segments,
    clipId: 'clip-0',
    edge: 'start',
    targetSourceTime: 0.0,
    sourceDuration: 10.0,
    linkCaptions: true
  });
  assert.equal(unTrimmedOutward.videoClips[0].sourceStart, 0);
  assert.equal(unTrimmedOutward.editedDuration, 10.0);
  assert.equal(unTrimmedOutward.segments[1].start, 4.0);
});

test('applyClipSourceTrim keeps captions fixed when linkCaptions is false', () => {
  const baseClips = createDefaultVideoClips(10.0);
  const baseSegments = makeSampleSegments();

  const res = applyClipSourceTrim({
    baseVideoClips: baseClips,
    baseSegments,
    clipId: 'clip-0',
    edge: 'start',
    targetSourceTime: 2.0,
    sourceDuration: 10.0,
    linkCaptions: false
  });
  assert.equal(res.editedDuration, 8.0);
  assert.deepEqual(res.segments, baseSegments);
});

test('splitVideoClipAtTime splits clips and straddling captions, deleteVideoClip ripples middle cut and guards single clip', () => {
  const clips = createDefaultVideoClips(10.0);
  const segs = makeSampleSegments();

  // Deleting the single clip is blocked
  const blocked = deleteVideoClip({
    videoClips: clips,
    segments: segs,
    clipId: 'clip-0',
    sourceDuration: 10.0,
    linkCaptions: true
  });
  assert.equal(blocked.blocked, true);

  // Split at 1.2s (straddles seg-1 [0.5..2.5]) and at 6.5s -> 3 clips: [0..1.2], [1.2..6.5], [6.5..10.0]
  const split1 = splitVideoClipAtTime({
    videoClips: clips,
    segments: segs,
    timelineTime: 1.2,
    sourceDuration: 10.0,
    linkCaptions: true
  });
  assert.equal(split1.didSplit, true);
  assert.equal(split1.videoClips.length, 2);
  assert.equal(split1.segments.length, 4); // seg-1 split into two parts at 1.2s

  const split2 = splitVideoClipAtTime({
    videoClips: split1.videoClips,
    segments: split1.segments,
    timelineTime: 6.5,
    sourceDuration: 10.0,
    linkCaptions: true
  });
  assert.equal(split2.didSplit, true);
  assert.equal(split2.videoClips.length, 3);

  // Delete middle clip [1.2..6.5] (duration 5.3s) -> clips become [0..1.2] and [1.2..4.7] (source 6.5..10)
  const middleClipId = split2.videoClips[1].id;
  const deleted = deleteVideoClip({
    videoClips: split2.videoClips,
    segments: split2.segments,
    clipId: middleClipId,
    sourceDuration: 10.0,
    linkCaptions: true
  });
  assert.equal(deleted.blocked, false);
  assert.equal(deleted.videoClips.length, 2);
  assert.equal(deleted.editedDuration, 4.7);
  assert.equal(deleted.videoClips[1].sourceStart, 6.5);
  assert.equal(deleted.videoClips[1].start, 1.2);

  // seg-3 originally at [7.5..9.0] shifts by -5.3 => [2.2..3.7]
  const finalSeg = deleted.segments[deleted.segments.length - 1];
  assert.equal(finalSeg.text, 'Final outro');
  assert.equal(finalSeg.start, 2.2);
  assert.equal(finalSeg.end, 3.7);
});

test('timelineToSourceTime, sourceToTimelineTime, projectSourceSegmentsToTimeline, and unprojectTimelineSegmentsToSource roundtrip cleanly', () => {
  const clips = normalizeVideoClips([
    { id: 'c1', sourceStart: 0.5, sourceEnd: 2.0 },
    { id: 'c2', sourceStart: 5.0, sourceEnd: 8.5 }
  ], 10.0);

  // Timeline 0.5 -> source 1.0 (inside c1)
  assert.equal(timelineToSourceTime(0.5, clips, 10.0).sourceTime, 1.0);
  // Timeline 2.5 -> source 6.0 (1.0s into c2)
  assert.equal(timelineToSourceTime(2.5, clips, 10.0).sourceTime, 6.0);
  // Source inside cut gap (3.5) -> snapped to seam c1.end (1.5) with inCutGap: true
  const gapMap = sourceToTimelineTime(3.5, clips);
  assert.equal(gapMap.inCutGap, true);
  assert.equal(gapMap.timelineTime, 1.5);
  assert.equal(gapMap.nextClipIndex, 1);

  // Project raw transcription across cut gap
  const rawTranscript = makeSampleSegments();
  const projected = projectSourceSegmentsToTimeline(rawTranscript, clips);
  // seg-1 had Hello (0.5..1.0), world (1.0..1.8), today (1.8..2.5) -> midpoint of today is 2.15 > 2.0 (dropped)
  assert.equal(projected[0].text, 'Hello world');
  assert.equal(projected[0].start, 0);
  assert.equal(projected[0].end, 1.3);
  // Final outro (7.5..9.0) -> midpoint of "outro" is 8.6 > 8.5 (dropped), "Final" at 7.5..8.2 -> 4.0..4.7
  const lastProj = projected[projected.length - 1];
  assert.equal(lastProj.text, 'Final');
  assert.equal(lastProj.start, 4.0);
  assert.equal(lastProj.end, 4.7);

  // Unproject back to source coordinates (for Reset Trim)
  const unprojected = unprojectTimelineSegmentsToSource(projected, clips, 10.0);
  assert.equal(unprojected[0].start, 0.5);
  assert.equal(unprojected[unprojected.length - 1].start, 7.5);
  assert.ok(MIN_CLIP_DURATION === 0.2);
});
