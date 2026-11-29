import React, { useState, useEffect } from 'react';
import { 
  Sparkles, 
  X, 
  Cpu, 
  Globe, 
  AlignLeft, 
  Scissors, 
  Loader2, 
  Settings, 
  FileVideo,
  FileAudio,
  AlertCircle,
  Minimize2,
  XCircle
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useEditorStore } from '../store/useEditorStore';
import { TranscriptionProgressPanel } from './TranscriptionProgressPanel';
import { formatDurationClock } from '../engine/transcribeClient';

export const TranscribeModal = () => {
  const {
    isTranscribeModalOpen,
    setTranscribeModalOpen,
    setSettingsModalOpen,
    videoFile,
    videoFilename,
    videoUrl,
    duration,
    selectedModel,
    setSelectedModel,
    modelsData,
    fetchModelsStatus,
    isTranscribing,
    transcribeJob,
    startTranscriptionJob,
    cancelTranscriptionJob,
    backendAvailable,
    style,
    updateStyle,
    removePunctuation,
    setRemovePunctuation,
    linkedSourcePath,
    cleanupRules,
    autoApplyCleanupRules,
    setAutoApplyCleanupRules
  } = useEditorStore(useShallow((s) => ({
    isTranscribeModalOpen: s.isTranscribeModalOpen,
    setTranscribeModalOpen: s.setTranscribeModalOpen,
    setSettingsModalOpen: s.setSettingsModalOpen,
    videoFile: s.videoFile,
    videoFilename: s.videoFilename,
    videoUrl: s.videoUrl,
    duration: s.duration,
    selectedModel: s.selectedModel,
    setSelectedModel: s.setSelectedModel,
    modelsData: s.modelsData,
    fetchModelsStatus: s.fetchModelsStatus,
    isTranscribing: s.isTranscribing,
    transcribeJob: s.transcribeJob,
    startTranscriptionJob: s.startTranscriptionJob,
    cancelTranscriptionJob: s.cancelTranscriptionJob,
    backendAvailable: s.backendAvailable,
    style: s.style,
    updateStyle: s.updateStyle,
    removePunctuation: s.removePunctuation,
    setRemovePunctuation: s.setRemovePunctuation,
    linkedSourcePath: s.linkedSourcePath,
    cleanupRules: s.cleanupRules,
    autoApplyCleanupRules: s.autoApplyCleanupRules,
    setAutoApplyCleanupRules: s.setAutoApplyCleanupRules
  })));

  const [language, setLanguage] = useState('auto');
  const [wordsPerChunk, setWordsPerChunk] = useState(style.maxWordsPerSegment || 3);
  const [stripPunct, setStripPunct] = useState(Boolean(removePunctuation));
  const [errorMsg, setErrorMsg] = useState(null);

  useEffect(() => {
    if (isTranscribeModalOpen) {
      fetchModelsStatus();
      setWordsPerChunk(style.maxWordsPerSegment || 3);
      setStripPunct(Boolean(removePunctuation));
      if (!isTranscribing) {
        setErrorMsg(null);
      }
    }
  }, [isTranscribeModalOpen, style.maxWordsPerSegment, removePunctuation]);

  if (!isTranscribeModalOpen) return null;

  const currentMediaName = videoFilename || (videoFile ? videoFile.name : 'Loaded Media');
  const isAudio = Boolean(currentMediaName.endsWith('.wav') || currentMediaName.endsWith('.mp3') || currentMediaName.endsWith('.m4a'));
  const isCancelling = transcribeJob?.stage === 'cancelling';

  const handleStartTranscription = async () => {
    if (isTranscribing) return;
    if (!videoFile && !videoFilename && !videoUrl && !linkedSourcePath) {
      setErrorMsg('No media file loaded. Please import a video or audio file first.');
      return;
    }
    if (!backendAvailable) {
      setErrorMsg('Backend server is offline. Please run the local FastAPI service.');
      return;
    }

    setErrorMsg(null);
    updateStyle({ maxWordsPerSegment: wordsPerChunk });
    setRemovePunctuation(stripPunct);

    try {
      let fileToUpload = videoFile;
      // If videoFile is missing from store but videoUrl is a local blob URL, recover the File from blob
      if (!fileToUpload && !linkedSourcePath && videoUrl && videoUrl.startsWith('blob:')) {
        try {
          const blobRes = await fetch(videoUrl);
          if (blobRes.ok) {
            const b = await blobRes.blob();
            fileToUpload = new File([b], videoFilename || 'video.mp4', { type: b.type || 'video/mp4' });
            useEditorStore.setState({ videoFile: fileToUpload });
          }
        } catch (_) {}
      }

      const effectiveFilename =
        (!fileToUpload || linkedSourcePath || (videoUrl && !videoUrl.startsWith('blob:')))
          ? (videoFilename || (linkedSourcePath ? linkedSourcePath.split(/[/\\]/).pop() : null))
          : null;

      const res = await startTranscriptionJob({
        file: linkedSourcePath ? null : fileToUpload,
        videoFilename: effectiveFilename,
        linkedPath: linkedSourcePath || null,
        modelName: selectedModel,
        language: language !== 'auto' ? language : null,
        maxWordsPerSegment: wordsPerChunk,
        removePunctuation: stripPunct,
        applyCleanupRules: Boolean(autoApplyCleanupRules)
      });

      if (res && res.success) {
        setTranscribeModalOpen(false);
      } else if (res && res.cancelled) {
        setErrorMsg(null);
      } else if (res && res.error) {
        setErrorMsg(res.error);
      }
    } catch (err) {
      if (err?.name !== 'AbortError') {
        console.error(err);
        setErrorMsg(err.message || 'An error occurred during transcription.');
      }
    }
  };

  return (
    <div className="modal-backdrop">
      <div 
        className="studio-panel apple-modal-content"
        style={{
          width: '100%',
          maxWidth: isTranscribing ? '580px' : '520px',
          borderRadius: 'var(--radius-xl)',
          overflow: 'hidden',
          boxShadow: 'var(--shadow-modal)',
          backgroundColor: 'var(--bg-panel)',
          transition: 'max-width 180ms ease'
        }}
      >
        {/* Modal Header */}
        <div style={{
          padding: '14px 18px',
          borderBottom: '1px solid var(--border-subtle)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          background: 'rgba(255, 255, 255, 0.02)'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Sparkles size={16} color="var(--accent-bright-blue)" />
            <span style={{ fontSize: '14px', fontWeight: '600', color: 'var(--text-primary)' }}>
              {isTranscribing ? 'Live Speech Transcription' : 'Auto-Caption Speech Settings'}
            </span>
          </div>
          <button
            onClick={() => setTranscribeModalOpen(false)}
            className="btn-ghost"
            style={{ padding: '4px' }}
            title={isTranscribing ? 'Minimize and keep transcribing in background' : 'Close'}
          >
            <X size={16} />
          </button>
        </div>

        {/* Modal Body */}
        <div style={{ padding: '18px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {/* Target Media Card */}
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            padding: '10px 12px',
            borderRadius: 'var(--radius-lg)',
            background: 'rgba(0, 113, 227, 0.08)',
            border: '1px solid rgba(0, 113, 227, 0.25)'
          }}>
            {isAudio ? <FileAudio size={20} color="var(--accent-bright-blue)" /> : <FileVideo size={20} color="var(--accent-bright-blue)" />}
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: '12px', fontWeight: '600', color: 'var(--text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {currentMediaName}
              </div>
              <div style={{ fontSize: '10px', color: 'var(--text-secondary)' }}>
                Duration: {duration ? (duration >= 60 ? formatDurationClock(duration) : `${duration.toFixed(2)}s`) : 'Ready for AI alignment'}
              </div>
            </div>
            <span style={{
              fontSize: '9px',
              fontWeight: '700',
              padding: '2px 6px',
              borderRadius: '4px',
              background: 'var(--accent-primary)',
              color: '#FFFFFF'
            }}>
              FASTER-WHISPER
            </span>
          </div>

          {/* Live Detailed Progress Panel while Transcribing */}
          {isTranscribing ? (
            <TranscriptionProgressPanel
              variant="modal"
              job={transcribeJob}
              onCancel={cancelTranscriptionJob}
              onMinimize={() => setTranscribeModalOpen(false)}
            />
          ) : (
            <>
              {/* Model & Language Row */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                {/* Speech Model */}
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                    <label style={{ fontSize: '11px', fontWeight: '600', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <Cpu size={11} color="var(--accent-bright-blue)" />
                      <span>AI Model</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setTranscribeModalOpen(false);
                        setSettingsModalOpen(true);
                      }}
                      className="btn-ghost"
                      style={{ fontSize: '10px', padding: '0', color: 'var(--accent-bright-blue)' }}
                    >
                      <Settings size={10} />
                      <span>Manage</span>
                    </button>
                  </div>
                  <select
                    value={selectedModel}
                    onChange={(e) => setSelectedModel(e.target.value)}
                    style={{
                      width: '100%',
                      background: 'var(--bg-surface)',
                      border: '1px solid var(--border-subtle)',
                      color: 'var(--text-primary)',
                      padding: '7px 8px',
                      borderRadius: 'var(--radius-md)',
                      fontSize: '11px',
                      cursor: 'pointer',
                      outline: 'none'
                    }}
                  >
                    {modelsData?.models && modelsData.models.length > 0 ? (
                      modelsData.models.map((m) => (
                        <option key={m.id} value={m.id} style={{ background: 'var(--bg-panel)', color: 'var(--text-primary)' }}>
                          {m.name} {m.is_downloaded ? '✓' : `[${m.size_label}]`}
                        </option>
                      ))
                    ) : (
                      <>
                        <option value="base" style={{ background: 'var(--bg-panel)', color: 'var(--text-primary)' }}>Base (Default)</option>
                        <option value="tiny" style={{ background: 'var(--bg-panel)', color: 'var(--text-primary)' }}>Tiny (Fast)</option>
                        <option value="small" style={{ background: 'var(--bg-panel)', color: 'var(--text-primary)' }}>Small (High Accuracy)</option>
                        <option value="medium" style={{ background: 'var(--bg-panel)', color: 'var(--text-primary)' }}>Medium (Studio)</option>
                        <option value="large-v3-turbo" style={{ background: 'var(--bg-panel)', color: 'var(--text-primary)' }}>Large v3 Turbo</option>
                        <option value="large-v3" style={{ background: 'var(--bg-panel)', color: 'var(--text-primary)' }}>Large v3</option>
                      </>
                    )}
                  </select>
                </div>

                {/* Language */}
                <div>
                  <label style={{ fontSize: '11px', fontWeight: '600', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: '4px', marginBottom: '4px' }}>
                    <Globe size={11} color="var(--accent-bright-blue)" />
                    <span>Spoken Language</span>
                  </label>
                  <select
                    value={language}
                    onChange={(e) => setLanguage(e.target.value)}
                    style={{
                      width: '100%',
                      background: 'var(--bg-surface)',
                      border: '1px solid var(--border-subtle)',
                      color: 'var(--text-primary)',
                      padding: '7px 8px',
                      borderRadius: 'var(--radius-md)',
                      fontSize: '11px',
                      cursor: 'pointer',
                      outline: 'none'
                    }}
                  >
                    <option value="auto" style={{ background: 'var(--bg-panel)', color: 'var(--text-primary)' }}>Auto-Detect</option>
                    <option value="en" style={{ background: 'var(--bg-panel)', color: 'var(--text-primary)' }}>English</option>
                    <option value="tl" style={{ background: 'var(--bg-panel)', color: 'var(--text-primary)' }}>Filipino / Tagalog</option>
                    <option value="es" style={{ background: 'var(--bg-panel)', color: 'var(--text-primary)' }}>Spanish</option>
                    <option value="fr" style={{ background: 'var(--bg-panel)', color: 'var(--text-primary)' }}>French</option>
                    <option value="de" style={{ background: 'var(--bg-panel)', color: 'var(--text-primary)' }}>German</option>
                    <option value="ja" style={{ background: 'var(--bg-panel)', color: 'var(--text-primary)' }}>Japanese</option>
                    <option value="pt" style={{ background: 'var(--bg-panel)', color: 'var(--text-primary)' }}>Portuguese</option>
                    <option value="zh" style={{ background: 'var(--bg-panel)', color: 'var(--text-primary)' }}>Chinese</option>
                  </select>
                </div>
              </div>

              {/* Words Per Line / Screen */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <label style={{ fontSize: '11px', fontWeight: '600', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <AlignLeft size={11} color="var(--accent-bright-blue)" />
                    <span>Words Per Screen</span>
                  </label>
                  <span style={{ fontSize: '11px', color: 'var(--accent-bright-blue)', fontWeight: '600' }}>
                    {wordsPerChunk} Words / Screen
                  </span>
                </div>
                <div className="segmented-control" style={{ width: '100%' }}>
                  {[1, 2, 3, 4, 5].map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => setWordsPerChunk(w)}
                      className={`segmented-control-item ${wordsPerChunk === w ? 'active' : ''}`}
                      style={{ flex: 1, padding: '6px 0', fontSize: '11px' }}
                    >
                      {w} {w === 1 ? 'Word' : 'Words'}
                    </button>
                  ))}
                </div>
              </div>

              {/* Remove Punctuation Option */}
              <div 
                onClick={() => setStripPunct(!stripPunct)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '10px 14px',
                  background: stripPunct ? 'rgba(0, 113, 227, 0.1)' : 'rgba(255, 255, 255, 0.03)',
                  borderRadius: 'var(--radius-lg)',
                  border: stripPunct ? '1px solid rgba(0, 113, 227, 0.45)' : '1px solid var(--border-subtle)',
                  cursor: 'pointer',
                  userSelect: 'none',
                  transition: 'all 140ms ease'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <div style={{
                    width: '28px',
                    height: '28px',
                    borderRadius: 'var(--radius-md)',
                    background: stripPunct ? 'var(--accent-primary)' : 'rgba(255, 255, 255, 0.06)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#FFFFFF'
                  }}>
                    <Scissors size={14} />
                  </div>
                  <div>
                    <div style={{ fontSize: '12px', fontWeight: '600', color: stripPunct ? 'var(--accent-bright-blue)' : 'var(--text-primary)' }}>
                      Remove All Punctuation
                    </div>
                    <div style={{ fontSize: '10px', color: 'var(--text-tertiary)', marginTop: '1px' }}>
                      Strip periods, commas, and quotation marks for clean viral text
                    </div>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={stripPunct}
                  onChange={(e) => setStripPunct(e.target.checked)}
                  style={{
                    width: '18px',
                    height: '18px',
                    accentColor: 'var(--accent-primary)',
                    cursor: 'pointer'
                  }}
                />
              </div>

              {/* Apply Saved Cleanup Rules Option */}
              {(cleanupRules || []).filter((r) => r.enabled).length > 0 && (
                <label style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '9px 14px',
                  background: autoApplyCleanupRules ? 'rgba(168, 85, 247, 0.08)' : 'rgba(255, 255, 255, 0.03)',
                  borderRadius: 'var(--radius-lg)',
                  border: autoApplyCleanupRules ? '1px solid rgba(168, 85, 247, 0.35)' : '1px solid var(--border-subtle)',
                  cursor: 'pointer',
                  userSelect: 'none'
                }}>
                  <div>
                    <div style={{ fontSize: '11.5px', fontWeight: '600', color: 'var(--text-primary)' }}>
                      Apply Saved Cleanup Rules ({(cleanupRules || []).filter((r) => r.enabled).length} active)
                    </div>
                    <div style={{ fontSize: '10px', color: 'var(--text-tertiary)' }}>
                      Auto-remove blocklist words &amp; apply saved replacements after transcription
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(autoApplyCleanupRules)}
                    onChange={(e) => setAutoApplyCleanupRules(e.target.checked)}
                    style={{ width: '16px', height: '16px', accentColor: '#A855F7', cursor: 'pointer' }}
                  />
                </label>
              )}
            </>
          )}

          {/* Error Message */}
          {errorMsg && (
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '8px 10px',
              borderRadius: 'var(--radius-md)',
              background: 'rgba(255, 69, 58, 0.12)',
              border: '1px solid rgba(255, 69, 58, 0.3)',
              color: 'var(--system-error)',
              fontSize: '11px'
            }}>
              <AlertCircle size={13} />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div style={{
          padding: '12px 18px',
          borderTop: '1px solid var(--border-subtle)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'flex-end',
          gap: '8px',
          background: 'var(--bg-surface)'
        }}>
          {isTranscribing ? (
            <>
              <button
                type="button"
                onClick={() => setTranscribeModalOpen(false)}
                className="btn-secondary"
                style={{ fontSize: '11px', padding: '6px 14px' }}
              >
                <Minimize2 size={12} />
                <span>Run in Background</span>
              </button>

              <button
                type="button"
                onClick={() => cancelTranscriptionJob()}
                disabled={isCancelling}
                className="btn-secondary"
                style={{
                  fontSize: '11px',
                  padding: '6px 14px',
                  color: 'var(--system-error)',
                  borderColor: 'rgba(255, 69, 58, 0.4)',
                  background: 'rgba(255, 69, 58, 0.1)'
                }}
              >
                {isCancelling ? (
                  <>
                    <Loader2 size={12} className="animate-spin" />
                    <span>Cancelling...</span>
                  </>
                ) : (
                  <>
                    <XCircle size={12} />
                    <span>Cancel Transcription</span>
                  </>
                )}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setTranscribeModalOpen(false)}
                className="btn-secondary"
                style={{ fontSize: '11px', padding: '6px 14px' }}
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={handleStartTranscription}
                className="btn-primary"
                style={{ fontSize: '11px', padding: '6px 18px' }}
              >
                <Sparkles size={13} />
                <span>Generate Captions</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
