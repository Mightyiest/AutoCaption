import React, { useState, useEffect } from 'react';
import { 
  UploadCloud, 
  X, 
  Sparkles, 
  FileVideo, 
  Play, 
  AlertCircle,
  Loader2,
  Settings,
  XCircle,
  Minimize2
} from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useEditorStore } from '../store/useEditorStore';
import { TranscriptionProgressPanel } from './TranscriptionProgressPanel';

const BACKEND_URL = 'http://127.0.0.1:8000';

export const UploadModal = () => {
  const {
    isUploadModalOpen,
    setUploadModalOpen,
    setSettingsModalOpen,
    modelsData,
    fetchModelsStatus,
    selectedModel,
    setSelectedModel,
    setVideo,
    isTranscribing,
    transcribeJob,
    startTranscriptionJob,
    cancelTranscriptionJob,
    backendAvailable,
    videoFilename,
    videoUrl,
    removePunctuation,
    setRemovePunctuation,
    linkedSourcePath,
    autoApplyCleanupRules
  } = useEditorStore(useShallow((s) => ({
    isUploadModalOpen: s.isUploadModalOpen,
    setUploadModalOpen: s.setUploadModalOpen,
    setSettingsModalOpen: s.setSettingsModalOpen,
    modelsData: s.modelsData,
    fetchModelsStatus: s.fetchModelsStatus,
    selectedModel: s.selectedModel,
    setSelectedModel: s.setSelectedModel,
    setVideo: s.setVideo,
    isTranscribing: s.isTranscribing,
    transcribeJob: s.transcribeJob,
    startTranscriptionJob: s.startTranscriptionJob,
    cancelTranscriptionJob: s.cancelTranscriptionJob,
    backendAvailable: s.backendAvailable,
    videoFilename: s.videoFilename,
    videoUrl: s.videoUrl,
    removePunctuation: s.removePunctuation,
    setRemovePunctuation: s.setRemovePunctuation,
    linkedSourcePath: s.linkedSourcePath,
    autoApplyCleanupRules: s.autoApplyCleanupRules
  })));

  const [selectedFile, setSelectedFile] = useState(null);
  const [language, setLanguage] = useState('auto');
  const [wordsPerChunk, setWordsPerChunk] = useState(3);
  const [stripPunct, setStripPunct] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);
  const [isUploadingPreview, setIsUploadingPreview] = useState(false);

  useEffect(() => {
    if (isUploadModalOpen) {
      fetchModelsStatus();
      setStripPunct(Boolean(removePunctuation));
    }
  }, [isUploadModalOpen, removePunctuation]);

  if (!isUploadModalOpen) return null;

  const isCancelling = transcribeJob?.stage === 'cancelling';

  const handleFileDrop = async (e) => {
    e.preventDefault();
    const file = e.dataTransfer ? e.dataTransfer.files[0] : e.target.files[0];
    if (file) {
      if (!file.type.startsWith('video/') && !file.type.startsWith('audio/')) {
        setErrorMsg('Please select a valid video file (.mp4, .mov, .webm, .mkv)');
        return;
      }
      setSelectedFile(file);
      setErrorMsg(null);

      const localBlobUrl = URL.createObjectURL(file);
      setVideo(file, localBlobUrl, file.name);

      if (backendAvailable) {
        setIsUploadingPreview(true);
        try {
          const formData = new FormData();
          formData.append('file', file);
          const res = await fetch(`${BACKEND_URL}/api/upload-preview`, {
            method: 'POST',
            body: formData
          });
          if (res.ok) {
            const data = await res.json();
            setVideo(file, `${BACKEND_URL}${data.video_url}`, data.video_filename);
          }
        } catch (err) {
          console.error('Preview upload error:', err);
        } finally {
          setIsUploadingPreview(false);
        }
      }
    }
  };

  const handleTranscribeNow = async () => {
    if ((!selectedFile && !videoFilename && !linkedSourcePath) || isTranscribing) return;
    if (!backendAvailable) {
      setErrorMsg('Backend server is offline. Please run the local FastAPI service.');
      return;
    }
    setErrorMsg(null);
    setRemovePunctuation(stripPunct);

    try {
      const hasBackendUpload = Boolean(
        videoFilename && (!selectedFile || (videoUrl && !videoUrl.startsWith('blob:')))
      );
      const effectiveFilename = linkedSourcePath
        ? (videoFilename || linkedSourcePath.split(/[/\\]/).pop())
        : (hasBackendUpload ? videoFilename : null);

      const res = await startTranscriptionJob({
        file: (linkedSourcePath || hasBackendUpload) ? null : selectedFile,
        videoFilename: effectiveFilename,
        linkedPath: linkedSourcePath || null,
        modelName: selectedModel,
        language: language !== 'auto' ? language : null,
        maxWordsPerSegment: wordsPerChunk,
        removePunctuation: stripPunct,
        applyCleanupRules: Boolean(autoApplyCleanupRules)
      });

      if (res && res.success) {
        setUploadModalOpen(false);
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

  const handlePreviewOnly = () => {
    setUploadModalOpen(false);
  };

  return (
    <div className="modal-backdrop">
      <div 
        className="studio-panel apple-modal-content"
        style={{
          width: '100%',
          maxWidth: '520px',
          borderRadius: 'var(--radius-xl)',
          overflow: 'hidden',
          boxShadow: 'var(--shadow-modal)',
          backgroundColor: 'var(--bg-panel)'
        }}
      >
        {/* Modal Header */}
        <div style={{
          padding: '14px 18px',
          borderBottom: '1px solid var(--border-subtle)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <UploadCloud size={16} color="var(--accent-bright-blue)" />
            <span style={{ fontSize: '14px', fontWeight: '600', color: 'var(--text-primary)' }}>Import Video</span>
          </div>
          <button
            onClick={() => setUploadModalOpen(false)}
            className="btn-ghost"
            style={{ padding: '4px' }}
          >
            <X size={16} />
          </button>
        </div>

        {/* Modal Body */}
        <div style={{ padding: '18px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {/* Dropzone */}
          <label
            onDragOver={(e) => e.preventDefault()}
            onDrop={handleFileDrop}
            style={{
              border: selectedFile ? '1px solid var(--accent-primary)' : '1px dashed var(--border-hover)',
              borderRadius: 'var(--radius-lg)',
              padding: '24px 16px',
              textAlign: 'center',
              cursor: 'pointer',
              background: selectedFile ? 'rgba(0, 113, 227, 0.08)' : 'rgba(255, 255, 255, 0.02)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '8px',
              transition: 'all var(--transition-fast)'
            }}
          >
            <input
              type="file"
              accept="video/*,audio/*"
              onChange={handleFileDrop}
              style={{ display: 'none' }}
            />

            {selectedFile ? (
              <>
                <FileVideo size={32} color="var(--accent-bright-blue)" />
                <span style={{ fontSize: '13px', fontWeight: '600', color: 'var(--text-primary)' }}>
                  {selectedFile.name}
                </span>
                <span style={{ fontSize: '11px', color: 'var(--text-tertiary)' }}>
                  {(selectedFile.size / (1024 * 1024)).toFixed(1)} MB • {isUploadingPreview ? 'Loading...' : 'Ready'}
                </span>
              </>
            ) : (
              <>
                <UploadCloud size={32} color="var(--text-tertiary)" />
                <span style={{ fontSize: '13px', fontWeight: '500', color: 'var(--text-primary)' }}>
                  Drag & drop video here, or <span style={{ color: 'var(--accent-bright-blue)' }}>browse</span>
                </span>
                <span style={{ fontSize: '11px', color: 'var(--text-tertiary)' }}>
                  Supports MP4, MOV, WebM, MKV, WAV, MP3
                </span>
              </>
            )}
          </label>

          {/* Model Options */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            {/* Whisper Model Size */}
            <div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                <label style={{ fontSize: '11px', fontWeight: '500', color: 'var(--text-secondary)' }}>
                  Speech Model
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setUploadModalOpen(false);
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
                  padding: '6px 8px',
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
              <label style={{ fontSize: '11px', fontWeight: '500', color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>
                Language
              </label>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                style={{
                  width: '100%',
                  background: 'var(--bg-surface)',
                  border: '1px solid var(--border-subtle)',
                  color: 'var(--text-primary)',
                  padding: '6px 8px',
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
              </select>
            </div>
          </div>

          {/* Words per chunk */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <label style={{ fontSize: '11px', fontWeight: '500', color: 'var(--text-secondary)' }}>
                Words per Line
              </label>
              <span style={{ fontSize: '11px', color: 'var(--accent-bright-blue)', fontWeight: '500' }}>
                {wordsPerChunk} Words
              </span>
            </div>
            <div className="segmented-control" style={{ width: '100%' }}>
              {[1, 2, 3, 4, 5].map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => setWordsPerChunk(w)}
                  className={`segmented-control-item ${wordsPerChunk === w ? 'active' : ''}`}
                  style={{ flex: 1, padding: '5px 0', fontSize: '11px' }}
                >
                  {w}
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
              padding: '9px 12px',
              background: stripPunct ? 'rgba(0, 113, 227, 0.08)' : 'rgba(255, 255, 255, 0.03)',
              borderRadius: 'var(--radius-md)',
              border: stripPunct ? '1px solid rgba(0, 113, 227, 0.4)' : '1px solid var(--border-subtle)',
              cursor: 'pointer',
              userSelect: 'none',
              transition: 'all 120ms ease'
            }}
          >
            <div>
              <div style={{ fontSize: '11px', fontWeight: '600', color: stripPunct ? 'var(--accent-bright-blue)' : 'var(--text-primary)' }}>
                Remove Punctuation
              </div>
              <div style={{ fontSize: '10px', color: 'var(--text-tertiary)', marginTop: '1px' }}>
                Strip periods, commas, and symbols for clean viral captions
              </div>
            </div>
            <input
              type="checkbox"
              checked={stripPunct}
              onChange={(e) => setStripPunct(e.target.checked)}
              style={{
                width: '16px',
                height: '16px',
                accentColor: 'var(--accent-primary)',
                cursor: 'pointer'
              }}
            />
          </div>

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

          {isTranscribing && (
            <TranscriptionProgressPanel
              variant="modal"
              job={transcribeJob}
              onCancel={cancelTranscriptionJob}
              onMinimize={() => setUploadModalOpen(false)}
            />
          )}
        </div>

        {/* Modal Footer */}
        <div style={{
          padding: '12px 18px',
          borderTop: '1px solid var(--border-subtle)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          background: 'var(--bg-surface)'
        }}>
          <button
            onClick={handlePreviewOnly}
            className="btn-ghost"
            disabled={!selectedFile || isTranscribing}
            style={{ fontSize: '12px' }}
          >
            <Play size={12} />
            <span>Preview in Player</span>
          </button>

          <div style={{ display: 'flex', gap: '6px' }}>
            {isTranscribing ? (
              <>
                <button
                  type="button"
                  onClick={() => setUploadModalOpen(false)}
                  className="btn-secondary"
                >
                  <Minimize2 size={12} />
                  <span>Background</span>
                </button>
                <button
                  type="button"
                  onClick={() => cancelTranscriptionJob()}
                  disabled={isCancelling}
                  className="btn-secondary"
                  style={{
                    color: 'var(--system-error)',
                    borderColor: 'rgba(255, 69, 58, 0.4)',
                    background: 'rgba(255, 69, 58, 0.1)'
                  }}
                >
                  {isCancelling ? <Loader2 size={12} className="animate-spin" /> : <XCircle size={12} />}
                  <span>{isCancelling ? 'Cancelling...' : 'Cancel'}</span>
                </button>
              </>
            ) : (
              <>
                <button
                  onClick={() => setUploadModalOpen(false)}
                  className="btn-secondary"
                >
                  Cancel
                </button>

                <button
                  onClick={handleTranscribeNow}
                  className="btn-primary"
                  disabled={!selectedFile && !videoFilename && !linkedSourcePath}
                  style={{ opacity: (!selectedFile && !videoFilename && !linkedSourcePath) ? 0.5 : 1 }}
                >
                  <Sparkles size={13} />
                  <span>Transcribe</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
