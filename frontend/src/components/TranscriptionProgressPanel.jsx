import React, { useEffect, useRef, useState } from 'react';
import {
  Loader2,
  Cpu,
  Globe,
  Zap,
  Clock,
  Timer,
  FileText,
  Check,
  XCircle,
  Maximize2,
  Minimize2,
  ArrowDown,
  Radio
} from 'lucide-react';
import { useEditorStore } from '../store/useEditorStore';
import {
  formatDurationClock,
  formatEtaShort,
  formatLanguageLabel
} from '../engine/transcribeClient';

const STAGE_META = {
  downloading_model: { label: 'Downloading Model', stepIdx: 1 },
  uploading: { label: 'Uploading Media', stepIdx: 0 },
  queued: { label: 'Queued', stepIdx: 0 },
  extracting_audio: { label: 'Extracting Audio', stepIdx: 0 },
  loading_model: { label: 'Loading Whisper Model', stepIdx: 1 },
  transcribing: { label: 'Transcribing Speech', stepIdx: 2 },
  chunking: { label: 'Formatting Captions', stepIdx: 3 },
  applying_cleanup: { label: 'Applying Cleanup Rules', stepIdx: 3 },
  cancelling: { label: 'Cancelling...', stepIdx: 2 },
  done: { label: 'Complete', stepIdx: 4 },
  completed: { label: 'Complete', stepIdx: 4 },
  cancelled: { label: 'Cancelled', stepIdx: 2 },
  error: { label: 'Error', stepIdx: 2 }
};

const PIPELINE_STEPS = [
  { id: 'audio', label: 'Audio' },
  { id: 'model', label: 'Model' },
  { id: 'whisper', label: 'Whisper AI' },
  { id: 'cleanup', label: 'Cleanup' }
];

export const TranscriptionProgressPanel = ({
  variant = 'modal',
  job: jobProp,
  onCancel: onCancelProp,
  onMinimize,
  onExpand,
  showInlineActions = false
}) => {
  const storeJob = useEditorStore((s) => s.transcribeJob);
  const storeCancel = useEditorStore((s) => s.cancelTranscriptionJob);

  const job = jobProp !== undefined ? jobProp : storeJob;
  const handleCancel = onCancelProp || storeCancel;

  const [tickNow, setTickNow] = useState(() => Date.now());
  const [userScrolledUp, setUserScrolledUp] = useState(false);
  const feedRef = useRef(null);

  const stage = job?.stage || job?.status || 'queued';
  const isTerminal = stage === 'done' || stage === 'completed' || stage === 'cancelled' || stage === 'error';
  const isCancelling = stage === 'cancelling';

  // Smooth 1s client-side elapsed clock tick while active
  useEffect(() => {
    if (!job || isTerminal) return;
    const id = setInterval(() => setTickNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [job, isTerminal]);

  const recentLines = Array.isArray(job?.recentLines) ? job.recentLines : [];
  const lastLineSeq = recentLines.length > 0 ? recentLines[recentLines.length - 1].seq : 0;

  // Smart auto-scroll transcript feed when pinned near bottom
  useEffect(() => {
    if (variant !== 'modal' || userScrolledUp || !feedRef.current) return;
    feedRef.current.scrollTop = feedRef.current.scrollHeight;
  }, [lastLineSeq, recentLines.length, userScrolledUp, variant]);

  if (!job) return null;

  const meta = STAGE_META[stage] || { label: 'Processing', stepIdx: 0 };

  const clientElapsed = job.startedAt ? Math.max(0, (tickNow - job.startedAt) / 1000) : 0;
  const elapsedSeconds = isTerminal
    ? Number(job.elapsedSeconds || clientElapsed || 0)
    : Math.max(Number(job.elapsedSeconds || 0), clientElapsed);

  const totalDuration = Number(job.totalDuration || 0);
  const processedSeconds = Number(job.processedSeconds || 0);

  let displayPercent = Number(job.percent || 0);
  if (stage === 'extracting_audio' && Number(job.extractPercent) > 0 && displayPercent === 0) {
    displayPercent = Number(job.extractPercent);
  }
  displayPercent = Math.max(0, Math.min(100, displayPercent));

  const isIndeterminate =
    (stage === 'loading_model' || stage === 'queued' || stage === 'cancelling') &&
    displayPercent <= 0;

  const speedLabel =
    job.realtimeSpeed && Number(job.realtimeSpeed) > 0
      ? `${Number(job.realtimeSpeed).toFixed(1)}×`
      : '--';

  const etaLabel =
    stage === 'transcribing'
      ? (job.etaSeconds !== null && job.etaSeconds !== undefined ? `~${formatEtaShort(job.etaSeconds)}` : 'Calculating...')
      : stage === 'done'
        ? '0s'
        : '--';

  const hardwareBadge = job.device
    ? `${String(job.device).toUpperCase()}${job.computeType ? ` ${job.computeType}` : ''}`
    : null;

  const langBadge = job.language
    ? `${formatLanguageLabel(job.language)}${
        job.languageProbability ? ` • ${Math.round(Number(job.languageProbability) * 100)}%` : ''
      }`
    : null;

  const handleFeedScroll = () => {
    const el = feedRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setUserScrolledUp(distanceFromBottom > 28);
  };

  const jumpToBottom = () => {
    setUserScrolledUp(false);
    if (feedRef.current) {
      feedRef.current.scrollTop = feedRef.current.scrollHeight;
    }
  };

  // ---------------------------------------------------------------------------
  // COMPACT VARIANT (CaptionListEditor sidebar & inline cards)
  // ---------------------------------------------------------------------------
  if (variant === 'compact') {
    const latestLines = recentLines.slice(-2);
    return (
      <div
        style={{
          margin: '8px 8px 4px 8px',
          padding: '10px 11px',
          borderRadius: 'var(--radius-lg)',
          background: 'rgba(0, 113, 227, 0.1)',
          border: '1px solid rgba(56, 189, 248, 0.32)',
          display: 'flex',
          flexDirection: 'column',
          gap: '7px',
          flexShrink: 0
        }}
      >
        {/* Top Row: Stage + Actions */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
            <Loader2 size={13} className="animate-spin" color="var(--accent-bright-blue)" style={{ flexShrink: 0 }} />
            <span
              style={{
                fontSize: '11px',
                fontWeight: '700',
                color: 'var(--text-primary)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap'
              }}
              title={job.stageLabel || meta.label}
            >
              {meta.label}
            </span>
            {job.modelName && (
              <span
                style={{
                  fontSize: '9px',
                  fontWeight: '700',
                  padding: '1px 5px',
                  borderRadius: '4px',
                  background: 'rgba(56, 189, 248, 0.16)',
                  color: 'var(--accent-bright-blue)',
                  textTransform: 'uppercase',
                  flexShrink: 0
                }}
              >
                {job.modelName}
              </span>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
            {onExpand && (
              <button
                type="button"
                onClick={onExpand}
                className="btn-ghost"
                style={{ padding: '2px 5px', fontSize: '9.5px', color: 'var(--accent-bright-blue)' }}
                title="Expand live transcription monitor"
              >
                <Maximize2 size={10} />
                <span>Details</span>
              </button>
            )}
            {typeof handleCancel === 'function' && !isTerminal && (
              <button
                type="button"
                onClick={() => handleCancel()}
                disabled={isCancelling}
                className="btn-ghost"
                style={{ padding: '2px 5px', fontSize: '9.5px', color: 'var(--system-error)' }}
                title="Cancel active transcription"
              >
                <XCircle size={10} />
                <span>{isCancelling ? 'Stopping' : 'Cancel'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Progress Bar */}
        <div
          style={{
            width: '100%',
            height: '5px',
            borderRadius: '999px',
            background: 'rgba(255, 255, 255, 0.1)',
            overflow: 'hidden'
          }}
        >
          <div
            style={{
              width: isIndeterminate ? '38%' : `${displayPercent}%`,
              height: '100%',
              background: isCancelling
                ? 'var(--system-warning)'
                : 'linear-gradient(90deg, var(--accent-primary), #38BDF8)',
              borderRadius: '999px',
              transition: 'width 260ms ease'
            }}
          />
        </div>

        {/* Metrics Row */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: '10px',
            color: 'var(--text-secondary)',
            fontFamily: 'SF Mono, Menlo, monospace',
            fontVariantNumeric: 'tabular-nums'
          }}
        >
          <span>
            {totalDuration > 0
              ? `${formatDurationClock(processedSeconds)} / ${formatDurationClock(totalDuration)}`
              : formatDurationClock(elapsedSeconds)}
          </span>
          <span>
            {speedLabel !== '--' ? `${speedLabel} • ` : ''}
            {etaLabel !== '--' ? `ETA ${etaLabel} • ` : ''}
            <strong style={{ color: 'var(--accent-bright-blue)' }}>{displayPercent.toFixed(0)}%</strong>
          </span>
        </div>

        {/* Live Transcript Mini-Ticker */}
        {latestLines.length > 0 && (
          <div
            style={{
              padding: '6px 8px',
              borderRadius: 'var(--radius-sm)',
              background: 'rgba(0, 0, 0, 0.28)',
              border: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: '3px',
              fontSize: '10.5px',
              lineHeight: 1.35
            }}
          >
            {latestLines.map((ln, idx) => {
              const isLatest = idx === latestLines.length - 1;
              return (
                <div
                  key={`${ln.seq}-${idx}`}
                  style={{
                    display: 'flex',
                    alignItems: 'baseline',
                    gap: '6px',
                    opacity: isLatest ? 1 : 0.65,
                    overflow: 'hidden'
                  }}
                >
                  <span
                    style={{
                      fontSize: '9px',
                      fontFamily: 'SF Mono, Menlo, monospace',
                      color: 'var(--accent-bright-blue)',
                      flexShrink: 0
                    }}
                  >
                    [{formatDurationClock(ln.start)}]
                  </span>
                  <span
                    style={{
                      color: 'var(--text-primary)',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis'
                    }}
                  >
                    {ln.text}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // FULL MODAL VARIANT (TranscribeModal & UploadModal)
  // ---------------------------------------------------------------------------
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
        padding: '14px',
        borderRadius: 'var(--radius-lg)',
        background: 'rgba(0, 113, 227, 0.08)',
        border: '1px solid rgba(56, 189, 248, 0.32)'
      }}
    >
      {/* Header Row: Stage Badge + Model/Device + Detected Language */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '7px', minWidth: 0 }}>
          {!isTerminal ? (
            <Loader2 size={15} className="animate-spin" color="var(--accent-bright-blue)" />
          ) : (
            <Check size={15} color="var(--system-success)" />
          )}
          <span style={{ fontSize: '12.5px', fontWeight: '700', color: 'var(--text-primary)' }}>
            {job.stageLabel || meta.label}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
          {job.modelName && (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                fontSize: '10px',
                fontWeight: '700',
                padding: '2px 7px',
                borderRadius: '999px',
                background: 'rgba(56, 189, 248, 0.14)',
                border: '1px solid rgba(56, 189, 248, 0.3)',
                color: 'var(--accent-bright-blue)'
              }}
            >
              <Cpu size={10} />
              <span>{job.modelName}{hardwareBadge ? ` • ${hardwareBadge}` : ''}</span>
            </span>
          )}

          {langBadge && (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                fontSize: '10px',
                fontWeight: '600',
                padding: '2px 7px',
                borderRadius: '999px',
                background: 'rgba(16, 185, 129, 0.12)',
                border: '1px solid rgba(16, 185, 129, 0.3)',
                color: '#10B981'
              }}
            >
              <Globe size={10} />
              <span>{langBadge}</span>
            </span>
          )}
        </div>
      </div>

      {/* 4-Step Pipeline Breadcrumb */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '6px' }}>
        {PIPELINE_STEPS.map((step, idx) => {
          const isDone = meta.stepIdx > idx;
          const isCurrent = meta.stepIdx === idx && !isTerminal;
          return (
            <div
              key={step.id}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '5px',
                padding: '4px 7px',
                borderRadius: 'var(--radius-sm)',
                background: isCurrent
                  ? 'rgba(0, 113, 227, 0.18)'
                  : isDone
                    ? 'rgba(16, 185, 129, 0.1)'
                    : 'rgba(255, 255, 255, 0.03)',
                border: isCurrent
                  ? '1px solid rgba(56, 189, 248, 0.45)'
                  : isDone
                    ? '1px solid rgba(16, 185, 129, 0.25)'
                    : '1px solid var(--border-subtle)',
                fontSize: '10px',
                fontWeight: isCurrent || isDone ? '600' : '500',
                color: isCurrent
                  ? 'var(--accent-bright-blue)'
                  : isDone
                    ? '#10B981'
                    : 'var(--text-tertiary)'
              }}
            >
              {isDone ? (
                <Check size={10} />
              ) : isCurrent ? (
                <Loader2 size={10} className="animate-spin" />
              ) : (
                <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: 'currentColor', opacity: 0.4 }} />
              )}
              <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {step.label}
              </span>
            </div>
          );
        })}
      </div>

      {/* Primary Progress Bar + Timestamp / % Readout */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'baseline',
            justifyContent: 'space-between',
            fontFamily: 'SF Mono, Menlo, monospace',
            fontVariantNumeric: 'tabular-nums'
          }}
        >
          <span style={{ fontSize: '12px', fontWeight: '700', color: 'var(--text-primary)' }}>
            {totalDuration > 0
              ? `${formatDurationClock(processedSeconds)} / ${formatDurationClock(totalDuration)}`
              : stage === 'uploading'
                ? 'Uploading media...'
                : stage === 'downloading_model'
                  ? 'Downloading model weights...'
                  : 'Probing media duration...'}
          </span>
          <span style={{ fontSize: '12.5px', fontWeight: '700', color: 'var(--accent-bright-blue)' }}>
            {isIndeterminate ? '...' : `${displayPercent.toFixed(1)}%`}
          </span>
        </div>

        <div
          style={{
            width: '100%',
            height: '8px',
            borderRadius: '999px',
            background: 'rgba(255, 255, 255, 0.08)',
            overflow: 'hidden',
            position: 'relative'
          }}
        >
          <div
            style={{
              width: isIndeterminate ? '35%' : `${displayPercent}%`,
              height: '100%',
              background: isCancelling
                ? 'var(--system-warning)'
                : 'linear-gradient(90deg, var(--accent-primary), #38BDF8)',
              borderRadius: '999px',
              transition: 'width 240ms ease'
            }}
          />
        </div>
      </div>

      {/* 4-Column Telemetry Strip */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(4, 1fr)',
          gap: '6px',
          fontVariantNumeric: 'tabular-nums'
        }}
      >
        <div
          style={{
            padding: '7px 8px',
            borderRadius: 'var(--radius-md)',
            background: 'var(--bg-surface)',
            border: '1px solid var(--border-subtle)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '9.5px', color: 'var(--text-tertiary)' }}>
            <Clock size={10} />
            <span>Elapsed</span>
          </div>
          <div style={{ fontSize: '12px', fontWeight: '700', color: 'var(--text-primary)', fontFamily: 'SF Mono, Menlo, monospace', marginTop: '2px' }}>
            {formatDurationClock(elapsedSeconds)}
          </div>
        </div>

        <div
          style={{
            padding: '7px 8px',
            borderRadius: 'var(--radius-md)',
            background: 'var(--bg-surface)',
            border: '1px solid var(--border-subtle)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '9.5px', color: 'var(--text-tertiary)' }}>
            <Timer size={10} />
            <span>ETA</span>
          </div>
          <div style={{ fontSize: '12px', fontWeight: '700', color: 'var(--text-primary)', fontFamily: 'SF Mono, Menlo, monospace', marginTop: '2px' }}>
            {etaLabel}
          </div>
        </div>

        <div
          style={{
            padding: '7px 8px',
            borderRadius: 'var(--radius-md)',
            background: 'var(--bg-surface)',
            border: '1px solid var(--border-subtle)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '9.5px', color: 'var(--text-tertiary)' }}>
            <Zap size={10} />
            <span>Speed</span>
          </div>
          <div style={{ fontSize: '12px', fontWeight: '700', color: 'var(--accent-bright-blue)', fontFamily: 'SF Mono, Menlo, monospace', marginTop: '2px' }}>
            {speedLabel}
          </div>
        </div>

        <div
          style={{
            padding: '7px 8px',
            borderRadius: 'var(--radius-md)',
            background: 'var(--bg-surface)',
            border: '1px solid var(--border-subtle)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '9.5px', color: 'var(--text-tertiary)' }}>
            <FileText size={10} />
            <span>Decoded</span>
          </div>
          <div style={{ fontSize: '11px', fontWeight: '700', color: 'var(--text-primary)', fontFamily: 'SF Mono, Menlo, monospace', marginTop: '2px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {Number(job.wordCount || 0).toLocaleString()} w
          </div>
        </div>
      </div>

      {/* Live Decoded Transcript Feed */}
      <div style={{ position: 'relative' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: '5px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '10.5px', fontWeight: '600', color: 'var(--text-secondary)' }}>
            <Radio size={11} color={stage === 'transcribing' ? '#10B981' : 'var(--text-tertiary)'} />
            <span>Live Transcript Stream</span>
            {job.segmentCount > 0 && (
              <span style={{ fontSize: '10px', color: 'var(--text-tertiary)', fontWeight: '500' }}>
                ({job.segmentCount} segments)
              </span>
            )}
          </div>

          {userScrolledUp && (
            <button
              type="button"
              onClick={jumpToBottom}
              className="btn-ghost"
              style={{
                fontSize: '10px',
                padding: '2px 7px',
                borderRadius: '999px',
                background: 'rgba(0, 113, 227, 0.16)',
                color: 'var(--accent-bright-blue)',
                border: '1px solid rgba(56, 189, 248, 0.35)'
              }}
            >
              <ArrowDown size={10} />
              <span>Jump to Live</span>
            </button>
          )}
        </div>

        <div
          ref={feedRef}
          onScroll={handleFeedScroll}
          style={{
            height: '168px',
            overflowY: 'auto',
            padding: '8px 10px',
            borderRadius: 'var(--radius-md)',
            background: 'var(--bg-canvas)',
            border: '1px solid var(--border-subtle)',
            display: 'flex',
            flexDirection: 'column',
            gap: '5px',
            fontSize: '11.5px',
            lineHeight: 1.45
          }}
        >
          {recentLines.length === 0 ? (
            <div
              style={{
                height: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--text-tertiary)',
                fontSize: '11px',
                textAlign: 'center',
                padding: '0 12px'
              }}
            >
              {stage === 'extracting_audio'
                ? 'Extracting 16kHz audio stream from media file...'
                : stage === 'loading_model'
                  ? `Loading Faster-Whisper ${job.modelName || ''} weights into memory...`
                  : stage === 'uploading'
                    ? 'Uploading video before audio extraction...'
                    : 'Waiting for Whisper to emit the first speech segment...'}
            </div>
          ) : (
            recentLines.map((ln, idx) => {
              const isLatest = idx === recentLines.length - 1;
              return (
                <div
                  key={`${ln.seq}-${idx}`}
                  style={{
                    display: 'flex',
                    alignItems: 'baseline',
                    gap: '8px',
                    padding: isLatest ? '4px 6px' : '1px 6px',
                    borderRadius: '5px',
                    background: isLatest ? 'rgba(56, 189, 248, 0.1)' : 'transparent',
                    border: isLatest ? '1px solid rgba(56, 189, 248, 0.22)' : '1px solid transparent'
                  }}
                >
                  <span
                    style={{
                      fontSize: '10px',
                      fontFamily: 'SF Mono, Menlo, monospace',
                      color: isLatest ? 'var(--accent-bright-blue)' : 'var(--text-tertiary)',
                      flexShrink: 0,
                      fontVariantNumeric: 'tabular-nums'
                    }}
                  >
                    [{formatDurationClock(ln.start)}]
                  </span>
                  <span
                    style={{
                      color: isLatest ? 'var(--text-primary)' : 'var(--text-secondary)',
                      fontWeight: isLatest ? '600' : '400',
                      wordBreak: 'break-word',
                      flex: 1
                    }}
                  >
                    {ln.text}
                  </span>
                  {isLatest && stage === 'transcribing' && (
                    <span
                      style={{
                        fontSize: '8.5px',
                        fontWeight: '700',
                        padding: '1px 4px',
                        borderRadius: '3px',
                        background: 'rgba(16, 185, 129, 0.18)',
                        color: '#10B981',
                        flexShrink: 0
                      }}
                    >
                      LIVE
                    </span>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Optional inline actions (used when panel is rendered outside a modal footer) */}
      {showInlineActions && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '8px' }}>
          {onMinimize && (
            <button
              type="button"
              onClick={onMinimize}
              className="btn-secondary"
              style={{ fontSize: '11px', padding: '5px 12px' }}
            >
              <Minimize2 size={12} />
              <span>Run in Background</span>
            </button>
          )}
          {typeof handleCancel === 'function' && !isTerminal && (
            <button
              type="button"
              onClick={() => handleCancel()}
              disabled={isCancelling}
              className="btn-secondary"
              style={{
                fontSize: '11px',
                padding: '5px 12px',
                color: 'var(--system-error)',
                borderColor: 'rgba(255, 69, 58, 0.4)',
                background: 'rgba(255, 69, 58, 0.1)'
              }}
            >
              <XCircle size={12} />
              <span>{isCancelling ? 'Cancelling...' : 'Cancel Transcription'}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};
