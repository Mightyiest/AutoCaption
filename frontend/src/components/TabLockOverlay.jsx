import React, { useState } from 'react';
import { Layers, ArrowRightLeft, X, AlertTriangle, FolderOpen } from 'lucide-react';

export const TabLockOverlay = ({
  reason = 'already_open',
  ownerMeta = null,
  onTakeover
}) => {
  const [isSwitching, setIsSwitching] = useState(false);
  const [closeHint, setCloseHint] = useState(false);

  const isTakenOver = reason === 'taken_over';
  const activeLocation = ownerMeta?.currentView === 'editor' && ownerMeta?.activeProjectTitle
    ? `Editing "${ownerMeta.activeProjectTitle}"`
    : 'Projects Hub';
  const hasActiveJob = Boolean(ownerMeta?.hasActiveJob);
  const activeJobLabel = ownerMeta?.activeJobLabel || 'an active transcription or export job';

  const handleUseHere = async () => {
    if (isSwitching || typeof onTakeover !== 'function') return;
    setIsSwitching(true);
    try {
      await onTakeover();
    } finally {
      setIsSwitching(false);
    }
  };

  const handleCloseTab = () => {
    try {
      window.close();
    } catch {}
    // Browsers frequently block window.close() on user-opened tabs; show a polite fallback hint
    setCloseHint(true);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="tab-lock-title"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 99999,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px',
        backgroundColor: 'rgba(8, 10, 14, 0.82)',
        backdropFilter: 'saturate(160%) blur(24px)',
        WebkitBackdropFilter: 'saturate(160%) blur(24px)',
        color: 'var(--text-primary, #ffffff)',
        userSelect: 'none'
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: '460px',
          background: 'var(--bg-surface-elevated, #16171d)',
          border: '1px solid var(--border-hover, rgba(255, 255, 255, 0.14))',
          borderRadius: '18px',
          padding: '28px',
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(255, 255, 255, 0.05)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          textAlign: 'center',
          gap: '16px'
        }}
      >
        <div
          style={{
            width: '54px',
            height: '54px',
            borderRadius: '15px',
            background: isTakenOver
              ? 'rgba(245, 158, 11, 0.14)'
              : 'rgba(56, 189, 248, 0.14)',
            border: isTakenOver
              ? '1px solid rgba(245, 158, 11, 0.35)'
              : '1px solid rgba(56, 189, 248, 0.35)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: isTakenOver ? '#F59E0B' : '#38BDF8'
          }}
        >
          {isTakenOver ? <ArrowRightLeft size={24} /> : <Layers size={24} />}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <h2
            id="tab-lock-title"
            style={{
              margin: 0,
              fontSize: '18px',
              fontWeight: 700,
              letterSpacing: '-0.02em',
              color: 'var(--text-primary, #ffffff)'
            }}
          >
            {isTakenOver ? 'Session Moved to Another Tab' : 'AutoCaption Studio is Already Open'}
          </h2>
          <p
            style={{
              margin: 0,
              fontSize: '13px',
              lineHeight: 1.5,
              color: 'var(--text-secondary, rgba(255, 255, 255, 0.68))'
            }}
          >
            Only one active AutoCaption tab can run at a time to protect project saves, local media streams, and GPU/Whisper jobs.
          </p>
        </div>

        <div
          style={{
            width: '100%',
            padding: '10px 14px',
            borderRadius: '12px',
            background: 'var(--bg-surface, rgba(255, 255, 255, 0.04))',
            border: '1px solid var(--border-subtle, rgba(255, 255, 255, 0.08))',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '8px',
            fontSize: '12px',
            fontWeight: 600,
            color: 'var(--text-primary, #ffffff)'
          }}
        >
          <FolderOpen size={14} style={{ opacity: 0.75, flexShrink: 0 }} />
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            Active tab: {activeLocation}
          </span>
        </div>

        {hasActiveJob && (
          <div
            style={{
              width: '100%',
              padding: '10px 12px',
              borderRadius: '12px',
              background: 'rgba(245, 158, 11, 0.12)',
              border: '1px solid rgba(245, 158, 11, 0.35)',
              color: '#F59E0B',
              fontSize: '12px',
              lineHeight: 1.45,
              display: 'flex',
              alignItems: 'flex-start',
              gap: '8px',
              textAlign: 'left'
            }}
          >
            <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
            <span>
              The active tab is currently running <strong>{activeJobLabel}</strong>. Switching here will pause that tab&apos;s interface.
            </span>
          </div>
        )}

        <div style={{ display: 'flex', width: '100%', gap: '10px', marginTop: '4px' }}>
          <button
            type="button"
            onClick={handleUseHere}
            disabled={isSwitching}
            className="btn-primary"
            style={{
              flex: 1,
              height: '40px',
              borderRadius: '999px',
              fontSize: '13px',
              fontWeight: 600,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '7px',
              cursor: isSwitching ? 'wait' : 'pointer',
              opacity: isSwitching ? 0.75 : 1
            }}
          >
            <ArrowRightLeft size={14} />
            <span>{isSwitching ? 'Switching...' : 'Use AutoCaption Here'}</span>
          </button>

          <button
            type="button"
            onClick={handleCloseTab}
            className="btn-secondary"
            style={{
              height: '40px',
              padding: '0 16px',
              borderRadius: '999px',
              fontSize: '12.5px',
              fontWeight: 600,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              cursor: 'pointer'
            }}
          >
            <X size={14} />
            <span>Close Tab</span>
          </button>
        </div>

        {closeHint && (
          <p
            style={{
              margin: 0,
              fontSize: '11.5px',
              color: 'var(--text-tertiary, rgba(255, 255, 255, 0.5))'
            }}
          >
            Your browser blocked automatic closing — you can safely close this tab manually.
          </p>
        )}
      </div>
    </div>
  );
};
