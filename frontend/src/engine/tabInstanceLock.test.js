import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createTabInstanceLock,
  LOCK_STORAGE_KEY
} from './tabInstanceLock.js';

function createMockEnvironment() {
  const store = new Map();
  const listeners = new Map(); // window target -> { type -> Set<fn> }
  const channels = new Map(); // channelName -> Set<MockChannel>
  let currentTime = 1_700_000_000_000;

  const createTarget = () => {
    const map = new Map();
    return {
      addEventListener(type, fn) {
        if (!map.has(type)) map.set(type, new Set());
        map.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        map.get(type)?.delete(fn);
      },
      dispatch(type, event) {
        for (const fn of Array.from(map.get(type) || [])) {
          fn(event);
        }
      }
    };
  };

  const makeWindow = () => {
    const t = createTarget();
    listeners.set(t, t);
    return t;
  };

  const storage = {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      const oldValue = store.has(key) ? store.get(key) : null;
      store.set(key, String(value));
      // Simulate storage event fired on OTHER tabs (each tab checks e.newValue / tabId)
      for (const win of listeners.values()) {
        win.dispatch('storage', { key, oldValue, newValue: String(value) });
      }
    },
    removeItem(key) {
      const oldValue = store.has(key) ? store.get(key) : null;
      store.delete(key);
      for (const win of listeners.values()) {
        win.dispatch('storage', { key, oldValue, newValue: null });
      }
    }
  };

  const channelFactory = (name) => {
    if (!channels.has(name)) channels.set(name, new Set());
    const peerSet = channels.get(name);
    const ch = {
      name,
      closed: false,
      onmessage: null,
      postMessage(data) {
        if (ch.closed) return;
        const cloned = JSON.parse(JSON.stringify(data));
        for (const peer of Array.from(peerSet)) {
          if (peer !== ch && !peer.closed && typeof peer.onmessage === 'function') {
            queueMicrotask(() => {
              if (!peer.closed && typeof peer.onmessage === 'function') {
                peer.onmessage({ data: cloned });
              }
            });
          }
        }
      },
      close() {
        ch.closed = true;
        peerSet.delete(ch);
      }
    };
    peerSet.add(ch);
    return ch;
  };

  return {
    storage,
    channelFactory,
    makeWindow,
    makeDoc: (visibilityState = 'visible') => {
      const target = createTarget();
      return {
        get visibilityState() {
          return visibilityState;
        },
        setVisibility(v) {
          visibilityState = v;
          target.dispatch('visibilitychange', {});
        },
        addEventListener: target.addEventListener,
        removeEventListener: target.removeEventListener
      };
    },
    now: () => currentTime,
    advanceTime: (ms) => {
      currentTime += ms;
    }
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('single tab acquires lock cleanly and cleans up on stop', async () => {
  const env = createMockEnvironment();
  let activeCalls = 0;
  let lockedCalls = 0;

  const lock = createTabInstanceLock({
    tabId: 'tab-alpha',
    startedAt: 1000,
    now: env.now,
    storage: env.storage,
    win: env.makeWindow(),
    doc: env.makeDoc('visible'),
    channelFactory: env.channelFactory,
    probeTimeoutMs: 25,
    heartbeatMs: 5000,
    getMeta: () => ({ activeProjectTitle: 'Demo', currentView: 'editor' }),
    onActive: () => { activeCalls++; },
    onLocked: () => { lockedCalls++; }
  });

  lock.start();
  await sleep(45);

  assert.equal(lock.getStatus(), 'active');
  assert.equal(activeCalls, 1);
  assert.equal(lockedCalls, 0);

  const stored = JSON.parse(env.storage.getItem(LOCK_STORAGE_KEY));
  assert.equal(stored.tabId, 'tab-alpha');
  assert.equal(stored.meta.activeProjectTitle, 'Demo');

  lock.stop();
  assert.equal(env.storage.getItem(LOCK_STORAGE_KEY), null);
});

test('second tab detects active tab and starts in locked state with owner metadata', async () => {
  const env = createMockEnvironment();

  const tab1 = createTabInstanceLock({
    tabId: 'tab-1',
    startedAt: 1000,
    now: env.now,
    storage: env.storage,
    win: env.makeWindow(),
    doc: env.makeDoc('visible'),
    channelFactory: env.channelFactory,
    probeTimeoutMs: 20,
    heartbeatMs: 5000,
    getMeta: () => ({ activeProjectTitle: 'Main Edit', currentView: 'editor', hasActiveJob: true, activeJobLabel: 'Transcription' })
  });
  tab1.start();
  await sleep(40);
  assert.equal(tab1.getStatus(), 'active');

  let tab2Reason = null;
  let tab2Owner = null;
  const tab2 = createTabInstanceLock({
    tabId: 'tab-2',
    startedAt: 2000,
    now: env.now,
    storage: env.storage,
    win: env.makeWindow(),
    doc: env.makeDoc('visible'),
    channelFactory: env.channelFactory,
    probeTimeoutMs: 20,
    heartbeatMs: 5000,
    onLocked: (reason, meta) => {
      tab2Reason = reason;
      tab2Owner = meta;
    }
  });
  tab2.start();
  await sleep(40);

  assert.equal(tab2.getStatus(), 'locked');
  assert.equal(tab2Reason, 'already_open');
  assert.equal(tab2Owner?.activeProjectTitle, 'Main Edit');
  assert.equal(tab2Owner?.hasActiveJob, true);

  tab1.stop();
  tab2.stop();
});

test('simultaneous CLAIM tie-breaker resolves deterministically (earliest startedAt / smallest tabId wins)', async () => {
  const env = createMockEnvironment();

  const tabLate = createTabInstanceLock({
    tabId: 'tab-b',
    startedAt: 1000,
    now: env.now,
    storage: env.storage,
    win: env.makeWindow(),
    doc: env.makeDoc('visible'),
    channelFactory: env.channelFactory,
    probeTimeoutMs: 25,
    heartbeatMs: 5000
  });

  const tabEarly = createTabInstanceLock({
    tabId: 'tab-a',
    startedAt: 1000,
    now: env.now,
    storage: env.storage,
    win: env.makeWindow(),
    doc: env.makeDoc('visible'),
    channelFactory: env.channelFactory,
    probeTimeoutMs: 25,
    heartbeatMs: 5000
  });

  try {
    tabLate.start();
    tabEarly.start();
    await sleep(70);

    assert.equal(tabEarly.getStatus(), 'active');
    assert.equal(tabLate.getStatus(), 'locked');
    assert.equal(tabLate.getLockReason(), 'already_open');
  } finally {
    tabEarly.stop();
    tabLate.stop();
  }
});

test('graceful TAKEOVER flushes active tab before yielding and activates requesting tab', async () => {
  const env = createMockEnvironment();
  const events = [];

  const tab1 = createTabInstanceLock({
    tabId: 'tab-1',
    startedAt: 1000,
    now: env.now,
    storage: env.storage,
    win: env.makeWindow(),
    doc: env.makeDoc('visible'),
    channelFactory: env.channelFactory,
    probeTimeoutMs: 20,
    heartbeatMs: 5000,
    onBeforeYield: async () => {
      events.push('tab1-flush-start');
      await sleep(30);
      events.push('tab1-flush-done');
    },
    onLocked: (reason) => {
      events.push(`tab1-locked:${reason}`);
    }
  });

  tab1.start();
  await sleep(40);
  assert.equal(tab1.getStatus(), 'active');

  const tab2 = createTabInstanceLock({
    tabId: 'tab-2',
    startedAt: 2000,
    now: env.now,
    storage: env.storage,
    win: env.makeWindow(),
    doc: env.makeDoc('visible'),
    channelFactory: env.channelFactory,
    probeTimeoutMs: 20,
    takeoverWaitMs: 300,
    heartbeatMs: 5000,
    onActive: ({ tookOver }) => {
      events.push(`tab2-active:tookOver=${tookOver}`);
    }
  });

  tab2.start();
  await sleep(40);
  assert.equal(tab2.getStatus(), 'locked');

  const ok = await tab2.takeover();
  assert.equal(ok, true);
  assert.equal(tab2.getStatus(), 'active');
  assert.equal(tab1.getStatus(), 'locked');
  assert.equal(tab1.getLockReason(), 'taken_over');

  // Ensure tab1 finished flushing BEFORE tab2 became active
  assert.ok(events.indexOf('tab1-flush-done') < events.indexOf('tab2-active:tookOver=true'), `Unexpected order: ${events.join(', ')}`);

  tab1.stop();
  tab2.stop();
});

test('RELEASE from closing active tab lets visible locked tab auto-acquire', async () => {
  const env = createMockEnvironment();

  const tab1 = createTabInstanceLock({
    tabId: 'tab-1',
    startedAt: 1000,
    now: env.now,
    storage: env.storage,
    win: env.makeWindow(),
    doc: env.makeDoc('visible'),
    channelFactory: env.channelFactory,
    probeTimeoutMs: 20,
    heartbeatMs: 5000
  });
  tab1.start();
  await sleep(40);
  assert.equal(tab1.getStatus(), 'active');

  const tab2 = createTabInstanceLock({
    tabId: 'tab-2',
    startedAt: 2000,
    now: env.now,
    storage: env.storage,
    win: env.makeWindow(),
    doc: env.makeDoc('visible'),
    channelFactory: env.channelFactory,
    probeTimeoutMs: 20,
    heartbeatMs: 5000
  });
  tab2.start();
  await sleep(40);
  assert.equal(tab2.getStatus(), 'locked');

  // Close tab1 cleanly
  tab1.stop();
  await sleep(60);

  assert.equal(tab2.getStatus(), 'active');
  tab2.stop();
});

test('stale lock from crashed tab is recovered automatically when no PONG responds', async () => {
  const env = createMockEnvironment();

  // Seed a stale lock from a crashed tab (> 6500ms old)
  env.storage.setItem(LOCK_STORAGE_KEY, JSON.stringify({
    tabId: 'crashed-tab',
    startedAt: env.now() - 20_000,
    updatedAt: env.now() - 10_000,
    meta: { activeProjectTitle: 'Crashed Project' }
  }));

  const tab = createTabInstanceLock({
    tabId: 'recovered-tab',
    startedAt: env.now(),
    now: env.now,
    storage: env.storage,
    win: env.makeWindow(),
    doc: env.makeDoc('visible'),
    channelFactory: env.channelFactory,
    probeTimeoutMs: 25,
    staleLockMs: 6500,
    heartbeatMs: 5000
  });

  tab.start();
  await sleep(50);

  assert.equal(tab.getStatus(), 'active');
  const stored = JSON.parse(env.storage.getItem(LOCK_STORAGE_KEY));
  assert.equal(stored.tabId, 'recovered-tab');

  tab.stop();
});

test('throttled live background tab responds to PING with PONG and keeps lock even if localStorage timestamp is stale', async () => {
  const env = createMockEnvironment();

  const tab1 = createTabInstanceLock({
    tabId: 'bg-tab-1',
    startedAt: 1000,
    now: env.now,
    storage: env.storage,
    win: env.makeWindow(),
    doc: env.makeDoc('hidden'),
    channelFactory: env.channelFactory,
    probeTimeoutMs: 20,
    staleLockMs: 6500,
    heartbeatMs: 60_000, // simulates heavily throttled background interval
    getMeta: () => ({ activeProjectTitle: 'Background Render', currentView: 'editor' })
  });

  tab1.start();
  await sleep(40);
  assert.equal(tab1.getStatus(), 'active');

  // Advance clock past staleLockMs without tab1's heartbeat firing
  env.advanceTime(12_000);

  const tab2 = createTabInstanceLock({
    tabId: 'fg-tab-2',
    startedAt: env.now(),
    now: env.now,
    storage: env.storage,
    win: env.makeWindow(),
    doc: env.makeDoc('visible'),
    channelFactory: env.channelFactory,
    probeTimeoutMs: 40,
    staleLockMs: 6500,
    heartbeatMs: 5000
  });

  tab2.start();
  await sleep(70);

  // tab1 responded via BroadcastChannel PONG and refreshed its lock!
  assert.equal(tab1.getStatus(), 'active');
  assert.equal(tab2.getStatus(), 'locked');
  assert.equal(tab2.getOwnerMeta()?.activeProjectTitle, 'Background Render');

  tab1.stop();
  tab2.stop();
});
