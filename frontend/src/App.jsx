import React, { useEffect } from 'react';
import { Sparkles, AlertTriangle } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { Navbar } from './components/Navbar';
import { VideoPlayer } from './components/VideoPlayer';
import { CaptionListEditor } from './components/CaptionListEditor';
import { StyleInspector } from './components/StyleInspector';
import { HorizontalTimeline } from './components/HorizontalTimeline';
import { ConsoleDrawer } from './components/ConsoleDrawer';
import { ProjectsHub } from './components/ProjectsHub';
import { ReplaceVideoModal } from './components/ReplaceVideoModal';
import { TranscribeModal } from './components/TranscribeModal';
import { ExportModal } from './components/ExportModal';
import { BatchExportModal } from './components/BatchExportModal';
import { SettingsModal } from './components/SettingsModal';
import { HelpModal } from './components/HelpModal';
import { KeywordLibraryModal } from './components/KeywordLibraryModal';
import { VocalExtractorModal } from './components/VocalExtractorModal';
import { VideoUpscaleModal } from './components/VideoUpscaleModal';
import { TabLockOverlay } from './components/TabLockOverlay';
import { useEditorStore, parseEditorHashProjectId } from './store/useEditorStore';
import { createTabInstanceLock } from './engine/tabInstanceLock';
import { useGlobalShortcuts } from './engine/useGlobalShortcuts';
import { browseLocalFile } from './engine/mediaLinker';
import './App.css';

const BACKEND_URL = 'http://127.0.0.1:8000';

export function App() {
  useGlobalShortcuts();

  const {
    currentView,
    setCurrentView,
    fetchProjectsList,
    fetchCustomPresets,
    fetchCleanupRules,
    setBackendAvailable,
    fetchModelsStatus,
    canvasLayout,
    registerVideoPickerTrigger,
    handleFileSelected,
    studioToast,
    hideStudioToast,
    pendingImportFile,
    isTranscribeModalOpen,
    isExportModalOpen,
    isBatchModalOpen,
    isSettingsModalOpen,
    isHelpModalOpen,
    isKeywordLibraryModalOpen,
    isVocalExtractorOpen,
    isUpscaleModalOpen,
    tabInstanceStatus,
    tabLockReason,
    tabLockOwnerMeta,
    activeProjectTitle,
    isTranscribing
  } = useEditorStore(useShallow((state) => ({
    currentView: state.currentView,
    setCurrentView: state.setCurrentView,
    fetchProjectsList: state.fetchProjectsList,
    fetchCustomPresets: state.fetchCustomPresets,
    fetchCleanupRules: state.fetchCleanupRules,
    setBackendAvailable: state.setBackendAvailable,
    fetchModelsStatus: state.fetchModelsStatus,
    canvasLayout: state.canvasLayout,
    registerVideoPickerTrigger: state.registerVideoPickerTrigger,
    handleFileSelected: state.handleFileSelected,
    studioToast: state.studioToast,
    hideStudioToast: state.hideStudioToast,
    pendingImportFile: state.pendingImportFile,
    isTranscribeModalOpen: state.isTranscribeModalOpen,
    isExportModalOpen: state.isExportModalOpen,
    isBatchModalOpen: state.isBatchModalOpen,
    isSettingsModalOpen: state.isSettingsModalOpen,
    isHelpModalOpen: state.isHelpModalOpen,
    isKeywordLibraryModalOpen: state.isKeywordLibraryModalOpen,
    isVocalExtractorOpen: state.isVocalExtractorOpen,
    isUpscaleModalOpen: state.isUpscaleModalOpen,
    tabInstanceStatus: state.tabInstanceStatus,
    tabLockReason: state.tabLockReason,
    tabLockOwnerMeta: state.tabLockOwnerMeta,
    activeProjectTitle: state.activeProjectTitle,
    isTranscribing: state.isTranscribing
  })));
  const fileInputRef = React.useRef(null);
  const tabLockRef = React.useRef(null);
  const [timelineHeight, setTimelineHeight] = React.useState(212);
  const [isResizingTimeline, setIsResizingTimeline] = React.useState(false);

  // Single-Instance Tab Lock lifecycle (BroadcastChannel + localStorage heartbeat)
  useEffect(() => {
    const lock = createTabInstanceLock({
      getMeta: () => {
        const st = useEditorStore.getState();
        let activeJobLabel = null;
        if (st.isTranscribing) activeJobLabel = 'AI Transcription';
        else if (st.isExportModalOpen) activeJobLabel = 'Video Export';
        else if (st.isBatchModalOpen) activeJobLabel = 'Batch Studio';
        else if (st.isUpscaleModalOpen) activeJobLabel = 'AI Video Upscale';
        else if (st.isVocalExtractorOpen) activeJobLabel = 'Vocal Extractor';
        return {
          activeProjectId: st.activeProjectId,
          activeProjectTitle: st.activeProjectTitle,
          currentView: st.currentView,
          hasActiveJob: Boolean(activeJobLabel),
          activeJobLabel
        };
      },
      onActive: ({ tookOver }) => {
        useEditorStore.getState().resumeFromTabLock({ tookOver });
      },
      onLocked: (reason, ownerMeta) => {
        useEditorStore.getState().suspendForTabLock({ reason, ownerMeta });
      },
      onBeforeYield: async ({ reason }) => {
        await useEditorStore.getState().suspendForTabLock({ reason });
      },
      onOwnerMetaUpdate: (ownerMeta) => {
        useEditorStore.getState().setTabInstanceState({ tabLockOwnerMeta: ownerMeta });
      }
    });
    tabLockRef.current = lock;
    lock.start();
    return () => {
      lock.stop();
      if (tabLockRef.current === lock) {
        tabLockRef.current = null;
      }
    };
  }, []);

  // Keep active tab metadata synced in heartbeat lock for other tabs' lock overlay
  useEffect(() => {
    if (tabInstanceStatus === 'active') {
      tabLockRef.current?.updateMeta();
    }
  }, [
    tabInstanceStatus,
    currentView,
    activeProjectTitle,
    isTranscribing,
    isExportModalOpen,
    isBatchModalOpen,
    isUpscaleModalOpen,
    isVocalExtractorOpen
  ]);

  // Sync route with URL hash (#projects vs #editor/<projectId>) when active instance
  useEffect(() => {
    if (tabInstanceStatus !== 'active') return;

    const handleHash = () => {
      const store = useEditorStore.getState();
      const rawHash = window.location.hash;
      const hashLower = rawHash.toLowerCase();
      const explicitProjectId = parseEditorHashProjectId(rawHash);

      if (explicitProjectId) {
        if (store.activeProjectId !== explicitProjectId) {
          store.loadProject(explicitProjectId);
        } else if (store.currentView !== 'editor') {
          setCurrentView('editor');
        }
      } else if (hashLower === '#editor') {
        if (store.activeProjectId) {
          const targetHash = `#editor/${encodeURIComponent(store.activeProjectId)}`;
          if (window.history && typeof window.history.replaceState === 'function') {
            window.history.replaceState(null, '', targetHash);
          }
          if (store.currentView !== 'editor') {
            setCurrentView('editor');
          }
        } else {
          // Bare #editor with no active project must never auto-open another project
          if (window.history && typeof window.history.replaceState === 'function') {
            window.history.replaceState(null, '', '#projects');
          } else {
            window.location.hash = 'projects';
          }
          setCurrentView('hub');
        }
      } else {
        // Navigating to #projects (including via Browser Back) closes any open project cleanly
        if (store.activeProjectId) {
          store.closeProject({ saveBeforeClose: true });
        } else if (store.currentView !== 'hub') {
          setCurrentView('hub');
        }
      }
    };

    handleHash();
    window.addEventListener('hashchange', handleHash);
    return () => window.removeEventListener('hashchange', handleHash);
  }, [tabInstanceStatus, setCurrentView]);

  useEffect(() => {
    registerVideoPickerTrigger(async () => {
      if (useEditorStore.getState().backendAvailable) {
        try {
          const res = await browseLocalFile();
          if (!res.cancelled && res.filePath) {
            const title = res.filename.replace(/\.[^/.]+$/, "");
            await useEditorStore.getState().createNewProject({
              aspect: res.width > res.height ? '16:9' : '9:16',
              title: title,
              linkedPath: res.filePath
            });
            useEditorStore.getState().setTranscribeModalOpen(true);
            return;
          } else if (res.cancelled) {
            return;
          }
        } catch (e) {
          console.warn('Native file picker failed, falling back to browser picker:', e);
        }
      }
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
        fileInputRef.current.click();
      }
    });
  }, [registerVideoPickerTrigger]);

  useEffect(() => {
    if (tabInstanceStatus !== 'active') return;
    // Check backend health and fetch model cache status
    fetch(`${BACKEND_URL}/api/health`)
      .then((res) => {
        if (res.ok) {
          setBackendAvailable(true);
          fetchModelsStatus();
          fetchCustomPresets();
          fetchCleanupRules();
          fetchProjectsList();
        } else {
          setBackendAvailable(false);
        }
      })
      .catch(() => {
        setBackendAvailable(false);
      });
  }, [tabInstanceStatus, setBackendAvailable, fetchModelsStatus, fetchCustomPresets, fetchCleanupRules, fetchProjectsList]);

  // Draggable timeline height resize handler
  const handleTimelineResizeStart = (e) => {
    e.preventDefault();
    setIsResizingTimeline(true);

    const startY = e.clientY;
    const startHeight = timelineHeight;

    const handleMouseMove = (moveEvent) => {
      const deltaY = startY - moveEvent.clientY; // moving up increases height
      const newHeight = Math.max(120, Math.min(440, startHeight + deltaY));
      setTimelineHeight(newHeight);
    };

    const handleMouseUp = () => {
      setIsResizingTimeline(false);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  };

  const layoutClass = `layout-${canvasLayout || 'right'}`;

  if (currentView === 'hub') {
    return (
      <div className="app-container" style={{ overflow: 'hidden', height: '100vh', display: 'flex', flexDirection: 'column' }}>
        <ProjectsHub />
        {isBatchModalOpen && <BatchExportModal />}
        {isSettingsModalOpen && <SettingsModal />}
        {isHelpModalOpen && <HelpModal />}
        {tabInstanceStatus === 'locked' && (
          <TabLockOverlay
            reason={tabLockReason}
            ownerMeta={tabLockOwnerMeta}
            onTakeover={() => tabLockRef.current?.takeover()}
          />
        )}
      </div>
    );
  }

  return (
    <div
      className="app-container"
      style={{ userSelect: isResizingTimeline ? 'none' : 'auto' }}
    >
      {/* 48px Translucent Apple Glass Header */}
      <Navbar />

      {/* Main Studio 3-Column Grid Stage */}
      <main className={`studio-grid ${layoutClass}`}>
        {canvasLayout === 'left' && (
          <>
            {/* Left: Video Player & Preview Canvas */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', height: '100%', position: 'relative' }}>
              <VideoPlayer />
            </div>
            {/* Center: Caption & Word Editor */}
            <div style={{ overflow: 'hidden', height: '100%' }}>
              <CaptionListEditor />
            </div>
            {/* Right: Style & Presets Inspector */}
            <div style={{ overflow: 'hidden', height: '100%' }}>
              <StyleInspector />
            </div>
          </>
        )}

        {canvasLayout === 'center' && (
          <>
            {/* Left: Caption & Word Editor */}
            <div style={{ overflow: 'hidden', height: '100%' }}>
              <CaptionListEditor />
            </div>
            {/* Center: Video Player & Preview Canvas */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', height: '100%', position: 'relative' }}>
              <VideoPlayer />
            </div>
            {/* Right: Style & Presets Inspector */}
            <div style={{ overflow: 'hidden', height: '100%' }}>
              <StyleInspector />
            </div>
          </>
        )}

        {(!canvasLayout || canvasLayout === 'right') && (
          <>
            {/* Left: Caption & Word Editor */}
            <div style={{ overflow: 'hidden', height: '100%' }}>
              <CaptionListEditor />
            </div>
            {/* Center: Style & Presets Inspector */}
            <div style={{ overflow: 'hidden', height: '100%' }}>
              <StyleInspector />
            </div>
            {/* Right: Dedicated Video Player & Preview Canvas Tower */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', height: '100%', position: 'relative' }}>
              <VideoPlayer />
            </div>
          </>
        )}
      </main>

      {/* Draggable Resizer Splitter Thumb */}
      <div 
        className={`timeline-splitter ${isResizingTimeline ? 'is-resizing' : ''}`}
        onMouseDown={handleTimelineResizeStart}
        title="Drag up/down to resize timeline"
      >
        <div className="timeline-splitter-thumb" />
      </div>

      {/* Bottom Docked Multi-Track Timeline */}
      <section 
        className="timeline-container"
        style={{
          height: `${timelineHeight}px`,
          transition: isResizingTimeline ? 'none' : 'height 100ms ease'
        }}
      >
        <HorizontalTimeline />
      </section>

      {/* Bottom Live Hardware Monitor & Console Drawer */}
      <ConsoleDrawer />

      {/* Hidden Global Video Picker Input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="video/*,audio/*"
        style={{ display: 'none' }}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            handleFileSelected(file);
          }
          e.target.value = '';
        }}
      />

      {/* Studio Sheets / Modals (conditionally mounted when open) */}
      {pendingImportFile && <ReplaceVideoModal />}
      {isTranscribeModalOpen && <TranscribeModal />}
      {isExportModalOpen && <ExportModal />}
      {isBatchModalOpen && <BatchExportModal />}
      {isSettingsModalOpen && <SettingsModal />}
      {isHelpModalOpen && <HelpModal />}
      {isKeywordLibraryModalOpen && <KeywordLibraryModal />}
      {isVocalExtractorOpen && <VocalExtractorModal />}
      {isUpscaleModalOpen && <VideoUpscaleModal />}

      {/* Apple Studio Global Toast Notification */}
      {studioToast && (
        <div
          onClick={hideStudioToast}
          style={{
            position: 'fixed',
            bottom: '28px',
            left: '50%',
            transform: 'translateX(-50%)',
            background: 'rgba(18, 20, 26, 0.92)',
            backdropFilter: 'blur(20px)',
            WebkitBackdropFilter: 'blur(20px)',
            border: studioToast.type === 'warning'
              ? '1px solid rgba(255, 153, 0, 0.45)'
              : studioToast.type === 'error'
              ? '1px solid rgba(255, 59, 48, 0.45)'
              : '1px solid rgba(255, 255, 255, 0.16)',
            boxShadow: '0 12px 36px rgba(0, 0, 0, 0.6), 0 0 0 1px rgba(255, 255, 255, 0.05)',
            borderRadius: '999px',
            padding: '10px 20px',
            color: '#FFFFFF',
            fontSize: '13px',
            fontWeight: '600',
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            zIndex: 9999,
            cursor: 'pointer',
            maxWidth: '90vw'
          }}
        >
          {studioToast.type === 'warning' ? (
            <AlertTriangle size={16} color="#FF9900" />
          ) : (
            <Sparkles size={16} color="var(--accent-primary)" />
          )}
          <span>{studioToast.message}</span>
        </div>
      )}
      {/* Single-Instance Tab Lock Blocking Overlay */}
      {tabInstanceStatus === 'locked' && (
        <TabLockOverlay
          reason={tabLockReason}
          ownerMeta={tabLockOwnerMeta}
          onTakeover={() => tabLockRef.current?.takeover()}
        />
      )}
    </div>
  );
}

export default App;
