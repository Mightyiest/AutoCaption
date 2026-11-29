/**
 * Single-Instance Tab Lock Engine
 * Ensures only ONE active AutoCaption Studio browser tab/window runs at a time.
 *
 * Uses dual transport:
 *  - BroadcastChannel for instant (<5ms) PING/PONG, CLAIM, TAKEOVER/YIELDED, RELEASE signaling
 *    (reliable even when Chrome/Edge throttle setInterval in background tabs).
 *  - localStorage heartbeat + storage events as persistence, crash-recovery, and fallback layer.
 */

export const LOCK_STORAGE_KEY = 'autocaption_studio_instance_lock_v1';
export const LOCK_CHANNEL_NAME = 'autocaption_studio_single_instance_v1';

export const HEARTBEAT_INTERVAL_MS = 2000;
export const STALE_LOCK_MS = 6500;
export const PROBE_TIMEOUT_MS = 350;
export const TAKEOVER_WAIT_MS = 600;

function defaultCreateTabId() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `tab-${crypto.randomUUID()}`;
    }
  } catch {}
  return `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function safeReadLock(storage, key) {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && typeof parsed.tabId === 'string') {
      return parsed;
    }
  } catch {}
  return null;
}

function safeWriteLock(storage, key, payload) {
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(payload));
  } catch {}
}

function safeRemoveOwnLock(storage, key, tabId) {
  if (!storage) return;
  try {
    const current = safeReadLock(storage, key);
    if (current && current.tabId === tabId) {
      storage.removeItem(key);
    }
  } catch {}
}

function isOtherHigherPriority(otherStartedAt, otherTabId, myStartedAt, myTabId) {
  const oStart = Number(otherStartedAt) || 0;
  const mStart = Number(myStartedAt) || 0;
  if (oStart !== mStart) return oStart < mStart;
  return String(otherTabId || '') < String(myTabId || '');
}

export function createTabInstanceLock({
  getMeta = () => ({}),
  onActive = () => {},
  onLocked = () => {},
  onBeforeYield = async () => {},
  onOwnerMetaUpdate = () => {},
  // Dependency injection overrides for deterministic unit testing
  tabId: customTabId = null,
  startedAt: customStartedAt = null,
  now = () => Date.now(),
  storage = typeof window !== 'undefined' ? window.localStorage : null,
  win = typeof window !== 'undefined' ? window : null,
  doc = typeof document !== 'undefined' ? document : null,
  channelFactory = null,
  storageKey = LOCK_STORAGE_KEY,
  channelName = LOCK_CHANNEL_NAME,
  heartbeatMs = HEARTBEAT_INTERVAL_MS,
  staleLockMs = STALE_LOCK_MS,
  probeTimeoutMs = PROBE_TIMEOUT_MS,
  takeoverWaitMs = TAKEOVER_WAIT_MS
} = {}) {
  const tabId = customTabId || defaultCreateTabId();
  const startedAt = typeof customStartedAt === 'number' ? customStartedAt : now();

  let status = 'idle'; // 'idle' | 'checking' | 'active' | 'locked' | 'stopped'
  let lockReason = null;
  let ownerMeta = null;
  let channel = null;
  let heartbeatTimer = null;
  let probeTimer = null;
  let takeoverWaitTimer = null;
  let takeoverResolve = null;
  let isYielding = false;
  let isTakingOver = false;
  let listenersAttached = false;

  const isLockStale = (lock) => {
    if (!lock || !lock.tabId) return true;
    const age = now() - (Number(lock.updatedAt) || 0);
    return age > staleLockMs;
  };

  const buildMeta = () => {
    try {
      const m = getMeta() || {};
      return {
        tabId,
        activeProjectId: m.activeProjectId || null,
        activeProjectTitle: m.activeProjectTitle || null,
        currentView: m.currentView || 'hub',
        hasActiveJob: Boolean(m.hasActiveJob),
        activeJobLabel: m.activeJobLabel || null,
        updatedAt: now()
      };
    } catch {
      return { tabId, currentView: 'hub', hasActiveJob: false, updatedAt: now() };
    }
  };

  const post = (msg) => {
    if (!channel || status === 'stopped') return;
    try {
      channel.postMessage(msg);
    } catch {}
  };

  const clearProbeTimer = () => {
    if (probeTimer !== null) {
      clearTimeout(probeTimer);
      probeTimer = null;
    }
  };

  const stopHeartbeat = () => {
    if (heartbeatTimer !== null) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  };

  const writeHeartbeat = ({ forced = false } = {}) => {
    if (status !== 'active') return;
    const meta = buildMeta();
    safeWriteLock(storage, storageKey, {
      tabId,
      startedAt,
      updatedAt: now(),
      forced,
      meta
    });
  };

  const startHeartbeat = () => {
    stopHeartbeat();
    writeHeartbeat();
    heartbeatTimer = setInterval(() => {
      if (status !== 'active') {
        stopHeartbeat();
        return;
      }
      // Check if another tab took over via localStorage fallback
      const current = safeReadLock(storage, storageKey);
      if (current && current.tabId !== tabId && !isLockStale(current)) {
        if (current.forced || isOtherHigherPriority(current.startedAt, current.tabId, startedAt, tabId)) {
          yieldToOtherTab(current.forced ? 'taken_over' : 'already_open', current.meta || { tabId: current.tabId });
          return;
        }
      }
      writeHeartbeat();
    }, heartbeatMs);
  };

  const setLocked = (reason, meta = null) => {
    if (status === 'stopped') return;
    clearProbeTimer();
    stopHeartbeat();
    const prevStatus = status;
    const prevReason = lockReason;
    status = 'locked';
    lockReason = reason || 'already_open';
    if (meta) {
      ownerMeta = meta;
    }
    if (prevStatus !== 'locked' || prevReason !== lockReason) {
      onLocked(lockReason, ownerMeta);
    } else if (meta) {
      onOwnerMetaUpdate(ownerMeta);
    }
  };

  const acquireLock = ({ tookOver = false, forced = false } = {}) => {
    if (status === 'stopped') return false;
    clearProbeTimer();
    const meta = buildMeta();
    status = 'active';
    lockReason = null;
    ownerMeta = null;
    safeWriteLock(storage, storageKey, {
      tabId,
      startedAt,
      updatedAt: now(),
      forced,
      meta
    });
    startHeartbeat();
    post({ type: 'CLAIM', from: tabId, startedAt, forced, meta });
    onActive({ tookOver, tabId });
    return true;
  };

  const yieldToOtherTab = async (reason, incomingMeta = null, replyToTabId = null) => {
    if (status === 'stopped' || isYielding) return;
    isYielding = true;
    stopHeartbeat();
    clearProbeTimer();
    try {
      await Promise.resolve(onBeforeYield({ reason, targetTabId: replyToTabId }));
    } catch {
      // Never block lock yield if flush fails
    } finally {
      isYielding = false;
    }
    if (status === 'stopped') return;
    safeRemoveOwnLock(storage, storageKey, tabId);
    setLocked(reason, incomingMeta);
    if (replyToTabId) {
      post({ type: 'YIELDED', from: tabId, to: replyToTabId });
    }
  };

  const isDocumentVisible = () => {
    if (!doc || typeof doc.visibilityState === 'undefined') return true;
    return doc.visibilityState !== 'hidden';
  };

  const tryAutoRecover = () => {
    if (status !== 'locked' || isTakingOver) return;
    const existing = safeReadLock(storage, storageKey);
    if (existing && existing.tabId !== tabId && !isLockStale(existing)) {
      if (existing.meta) {
        ownerMeta = existing.meta;
        onOwnerMetaUpdate(ownerMeta);
      }
      return;
    }
    // Re-probe briefly to ensure no throttled live tab owns the lock
    status = 'checking';
    clearProbeTimer();
    post({ type: 'PING', from: tabId });
    if (!channel) {
      acquireLock({ tookOver: false });
      return;
    }
    probeTimer = setTimeout(() => {
      probeTimer = null;
      if (status !== 'checking') return;
      const latest = safeReadLock(storage, storageKey);
      if (latest && latest.tabId !== tabId && !isLockStale(latest)) {
        setLocked('already_open', latest.meta || { tabId: latest.tabId });
      } else {
        acquireLock({ tookOver: false });
      }
    }, probeTimeoutMs);
  };

  const handleChannelMessage = (event) => {
    if (status === 'stopped') return;
    const msg = event?.data;
    if (!msg || typeof msg !== 'object' || msg.from === tabId) return;

    switch (msg.type) {
      case 'PING': {
        if (status === 'active') {
          writeHeartbeat();
          post({ type: 'PONG', from: tabId, startedAt, meta: buildMeta() });
        }
        break;
      }
      case 'PONG': {
        const meta = msg.meta || { tabId: msg.from };
        if (status === 'checking' || status === 'locked') {
          setLocked(lockReason || 'already_open', meta);
        } else if (status === 'active') {
          // Two active tabs detected; deterministic tie-break
          if (isOtherHigherPriority(msg.startedAt, msg.from, startedAt, tabId)) {
            yieldToOtherTab('already_open', meta);
          } else {
            writeHeartbeat();
            post({ type: 'CLAIM', from: tabId, startedAt, forced: false, meta: buildMeta() });
          }
        }
        break;
      }
      case 'CLAIM': {
        const meta = msg.meta || { tabId: msg.from };
        if (msg.forced) {
          if (status === 'active') {
            yieldToOtherTab('taken_over', meta);
          } else if (status === 'checking' || status === 'locked') {
            setLocked(lockReason === 'taken_over' ? 'taken_over' : 'already_open', meta);
          }
          break;
        }
        if (status === 'checking') {
          if (isOtherHigherPriority(msg.startedAt, msg.from, startedAt, tabId)) {
            setLocked('already_open', meta);
          } else {
            // Simultaneous startup race where this tab has higher priority: claim immediately
            acquireLock({ tookOver: false, forced: false });
          }
        } else if (status === 'active') {
          if (isOtherHigherPriority(msg.startedAt, msg.from, startedAt, tabId)) {
            yieldToOtherTab('already_open', meta);
          } else {
            // Re-assert our higher-priority lock
            writeHeartbeat();
            post({ type: 'CLAIM', from: tabId, startedAt, forced: false, meta: buildMeta() });
          }
        } else if (status === 'locked') {
          ownerMeta = meta;
          onOwnerMetaUpdate(ownerMeta);
        }
        break;
      }
      case 'TAKEOVER': {
        const meta = msg.meta || { tabId: msg.from };
        if (status === 'active') {
          yieldToOtherTab('taken_over', meta, msg.from);
        } else if (status === 'checking') {
          setLocked('taken_over', meta);
          post({ type: 'YIELDED', from: tabId, to: msg.from });
        } else if (status === 'locked') {
          ownerMeta = meta;
          onOwnerMetaUpdate(ownerMeta);
        }
        break;
      }
      case 'YIELDED': {
        if (msg.to === tabId && takeoverResolve) {
          const resolveFn = takeoverResolve;
          takeoverResolve = null;
          if (takeoverWaitTimer !== null) {
            clearTimeout(takeoverWaitTimer);
            takeoverWaitTimer = null;
          }
          resolveFn(true);
        }
        break;
      }
      case 'RELEASE': {
        if (status === 'locked' && isDocumentVisible()) {
          tryAutoRecover();
        }
        break;
      }
      default:
        break;
    }
  };

  const handleStorageEvent = (e) => {
    if (status === 'stopped' || !e || e.key !== storageKey) return;
    if (!e.newValue) {
      if (status === 'locked' && isDocumentVisible()) {
        tryAutoRecover();
      }
      return;
    }
    let parsed = null;
    try {
      parsed = JSON.parse(e.newValue);
    } catch {
      return;
    }
    if (!parsed || parsed.tabId === tabId) return;

    if (status === 'active') {
      if (parsed.forced || isOtherHigherPriority(parsed.startedAt, parsed.tabId, startedAt, tabId)) {
        yieldToOtherTab(parsed.forced ? 'taken_over' : 'already_open', parsed.meta || { tabId: parsed.tabId });
      }
    } else if (status === 'locked' && parsed.meta) {
      ownerMeta = parsed.meta;
      onOwnerMetaUpdate(ownerMeta);
    }
  };

  const handleVisibilityChange = () => {
    if (status === 'stopped') return;
    if (!isDocumentVisible()) return;
    if (status === 'active') {
      writeHeartbeat();
    } else if (status === 'locked') {
      tryAutoRecover();
    }
  };

  const handlePageExit = () => {
    if (status === 'active') {
      post({ type: 'RELEASE', from: tabId });
      safeRemoveOwnLock(storage, storageKey, tabId);
    }
  };

  const attachListeners = () => {
    if (listenersAttached) return;
    listenersAttached = true;

    try {
      if (typeof channelFactory === 'function') {
        channel = channelFactory(channelName);
      } else if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel(channelName);
      }
      if (channel) {
        channel.onmessage = handleChannelMessage;
      }
    } catch {
      channel = null;
    }

    if (win && typeof win.addEventListener === 'function') {
      win.addEventListener('storage', handleStorageEvent);
      win.addEventListener('pagehide', handlePageExit);
      win.addEventListener('beforeunload', handlePageExit);
    }
    if (doc && typeof doc.addEventListener === 'function') {
      doc.addEventListener('visibilitychange', handleVisibilityChange);
    }
  };

  const detachListeners = () => {
    if (!listenersAttached) return;
    listenersAttached = false;

    if (channel) {
      try {
        channel.onmessage = null;
        if (typeof channel.close === 'function') channel.close();
      } catch {}
      channel = null;
    }
    if (win && typeof win.removeEventListener === 'function') {
      win.removeEventListener('storage', handleStorageEvent);
      win.removeEventListener('pagehide', handlePageExit);
      win.removeEventListener('beforeunload', handlePageExit);
    }
    if (doc && typeof doc.removeEventListener === 'function') {
      doc.removeEventListener('visibilitychange', handleVisibilityChange);
    }
  };

  const start = () => {
    if (status !== 'idle') return;
    status = 'checking';
    attachListeners();

    const existing = safeReadLock(storage, storageKey);
    const otherActiveLock = existing && existing.tabId !== tabId && !isLockStale(existing);

    // Always broadcast PING so live (including throttled background) tabs respond immediately
    post({ type: 'PING', from: tabId });

    if (otherActiveLock) {
      setLocked('already_open', existing.meta || { tabId: existing.tabId });
      return;
    }

    if (!channel) {
      // No BroadcastChannel available: stale or missing lock can be claimed synchronously
      acquireLock({ tookOver: false });
      return;
    }

    clearProbeTimer();
    probeTimer = setTimeout(() => {
      probeTimer = null;
      if (status !== 'checking') return;
      const latest = safeReadLock(storage, storageKey);
      if (latest && latest.tabId !== tabId && !isLockStale(latest)) {
        setLocked('already_open', latest.meta || { tabId: latest.tabId });
      } else {
        acquireLock({ tookOver: false });
      }
    }, probeTimeoutMs);
  };

  const takeover = async () => {
    if (status === 'stopped') return false;
    if (status === 'active') return true;
    if (isTakingOver) return false;

    isTakingOver = true;
    clearProbeTimer();

    try {
      if (channel) {
        await new Promise((resolve) => {
          takeoverResolve = resolve;
          post({ type: 'TAKEOVER', from: tabId, meta: buildMeta() });
          takeoverWaitTimer = setTimeout(() => {
            takeoverWaitTimer = null;
            if (takeoverResolve) {
              const fn = takeoverResolve;
              takeoverResolve = null;
              fn(false);
            }
          }, takeoverWaitMs);
        });
      }

      if (status === 'stopped') return false;
      acquireLock({ tookOver: true, forced: true });
      return true;
    } finally {
      isTakingOver = false;
    }
  };

  const updateMeta = () => {
    if (status === 'active') {
      writeHeartbeat();
    }
  };

  const stop = () => {
    if (status === 'stopped') return;
    const wasActive = status === 'active';
    status = 'stopped';
    clearProbeTimer();
    stopHeartbeat();
    if (takeoverWaitTimer !== null) {
      clearTimeout(takeoverWaitTimer);
      takeoverWaitTimer = null;
    }
    if (takeoverResolve) {
      const fn = takeoverResolve;
      takeoverResolve = null;
      fn(false);
    }
    if (wasActive) {
      post({ type: 'RELEASE', from: tabId });
      safeRemoveOwnLock(storage, storageKey, tabId);
    }
    detachListeners();
  };

  return {
    tabId,
    startedAt,
    start,
    stop,
    takeover,
    updateMeta,
    getStatus: () => status,
    getLockReason: () => lockReason,
    getOwnerMeta: () => ownerMeta
  };
}
