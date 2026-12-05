(function (global) {
  "use strict";

  const SAFE_ZONES = Object.freeze({
    "9:16": Object.freeze({
      top: 0.12,
      bottom: 0.15,
      left: 0.05,
      right: 0.15,
      lowerRightStartY: 0.45,
    }),
    "4:5": Object.freeze({
      top: 0.08,
      bottom: 0.10,
      left: 0.05,
      right: 0.05,
      lowerRightStartY: 1.0,
    }),
    "1:1": Object.freeze({
      top: 0.06,
      bottom: 0.08,
      left: 0.05,
      right: 0.05,
      lowerRightStartY: 1.0,
    }),
    "16:9": Object.freeze({
      top: 0.05,
      bottom: 0.10,
      left: 0.05,
      right: 0.05,
      lowerRightStartY: 1.0,
    }),
  });

  function clamp01(x) {
    const n = Number(x);
    if (!Number.isFinite(n)) return 0;
    return n < 0 ? 0 : n > 1 ? 1 : n;
  }

  const easings = Object.freeze({
    linear: function (t) {
      return clamp01(t);
    },
    outCubic: function (t) {
      const u = clamp01(t);
      return 1 - Math.pow(1 - u, 3);
    },
    inOutCubic: function (t) {
      const u = clamp01(t);
      return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
    },
    outExpo: function (t) {
      const u = clamp01(t);
      return u === 1 ? 1 : 1 - Math.pow(2, -10 * u);
    },
    inOutQuart: function (t) {
      const u = clamp01(t);
      return u < 0.5 ? 8 * u * u * u * u : 1 - Math.pow(-2 * u + 2, 4) / 2;
    },
  });

  function mulberry32(seed) {
    let a = (Number(seed) || 0) >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function seekTime(t) {
    const sec = Number.isFinite(Number(t)) ? Math.max(0, Number(t)) : 0;
    const ms = sec * 1000;

    if (global.gsap && global.gsap.ticker) {
      try {
        if (typeof global.gsap.ticker.lagSmoothing === "function") {
          global.gsap.ticker.lagSmoothing(0);
        }
        if (typeof global.gsap.ticker.sleep === "function") {
          global.gsap.ticker.sleep();
        }
      } catch (_err) {
        // ignore GSAP ticker errors
      }
    }

    if (global.document && typeof global.document.getAnimations === "function") {
      const anims = global.document.getAnimations();
      for (let i = 0; i < anims.length; i++) {
        const anim = anims[i];
        try {
          if (anim.playState !== "paused") {
            anim.pause();
          }
          if (anim.currentTime !== ms) {
            anim.currentTime = ms;
          }
        } catch (_err) {
          // ignore unseekable animations
        }
      }
    }
    return sec;
  }

  function doubleRaf() {
    return new Promise(function (resolve) {
      global.requestAnimationFrame(function () {
        global.requestAnimationFrame(resolve);
      });
    });
  }

  function _collectWords(ctx) {
    if (!ctx) return [];
    if (Array.isArray(ctx.words) && ctx.words.length > 0) {
      return ctx.words;
    }
    const out = [];
    const segs = Array.isArray(ctx.segments) ? ctx.segments : [];
    for (let i = 0; i < segs.length; i++) {
      const words = segs[i] && Array.isArray(segs[i].words) ? segs[i].words : [];
      for (let j = 0; j < words.length; j++) {
        out.push(words[j]);
      }
    }
    return out;
  }

  function getSegmentAt(ctx, t) {
    if (!ctx || !Array.isArray(ctx.segments)) return null;
    const sec = Number(t) || 0;
    const segs = ctx.segments;
    for (let i = 0; i < segs.length; i++) {
      const seg = segs[i];
      if (!seg) continue;
      const start = Number(seg.start ?? 0);
      const end = Number(seg.end ?? start);
      const isLast = i === segs.length - 1;
      if (sec >= start && (sec < end || (isLast && sec <= end + 1e-4))) {
        return seg;
      }
    }
    return null;
  }

  function getWordAt(ctx, t) {
    const words = _collectWords(ctx);
    if (!words.length) return null;
    const sec = Number(t) || 0;
    let fallback = null;
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      if (!w) continue;
      const start = Number(w.start ?? 0);
      const end = Number(w.end ?? start);
      const isLast = i === words.length - 1;
      if (sec >= start && (sec < end || (isLast && sec <= end + 1e-4))) {
        const text = w.word ?? w.text ?? "";
        if (w.word !== text || w.text !== text) {
          return Object.assign({}, w, { word: text, text: text });
        }
        return w;
      }
      if (sec >= start && sec <= end) {
        fallback = w;
      }
    }
    if (fallback) {
      const text = fallback.word ?? fallback.text ?? "";
      if (fallback.word !== text || fallback.text !== text) {
        return Object.assign({}, fallback, { word: text, text: text });
      }
      return fallback;
    }
    return null;
  }

  function wordProgress(word, t) {
    if (!word) return 0;
    const start = Number(word.start ?? 0);
    const end = Number(word.end ?? start);
    const dur = end - start;
    if (dur <= 1e-5) {
      return Number(t) >= start ? 1 : 0;
    }
    return clamp01((Number(t) - start) / dur);
  }

  function splitText(el, mode) {
    if (!el || !global.document) return [];
    const raw = String(el.textContent || "");
    const splitMode = mode === "chars" ? "chars" : "words";
    el.textContent = "";
    const spans = [];

    if (splitMode === "chars") {
      for (let i = 0; i < raw.length; i++) {
        const ch = raw[i];
        if (ch === "\n") {
          el.appendChild(global.document.createElement("br"));
          continue;
        }
        const span = global.document.createElement("span");
        span.className = "ac-char";
        span.dataset.index = String(spans.length);
        span.style.display = "inline-block";
        span.textContent = ch === " " ? "\u00a0" : ch;
        el.appendChild(span);
        spans.push(span);
      }
      return spans;
    }

    const parts = raw.split(/(\s+)/);
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (!part) continue;
      if (/^\s+$/.test(part)) {
        el.appendChild(global.document.createTextNode(part));
      } else {
        const span = global.document.createElement("span");
        span.className = "ac-word";
        span.dataset.index = String(spans.length);
        span.style.display = "inline-block";
        span.textContent = part;
        el.appendChild(span);
        spans.push(span);
      }
    }
    return spans;
  }

  global.acRuntime = Object.freeze({
    seekTime: seekTime,
    doubleRaf: doubleRaf,
    mulberry32: mulberry32,
    easings: easings,
    getWordAt: getWordAt,
    getSegmentAt: getSegmentAt,
    wordProgress: wordProgress,
    splitText: splitText,
    SAFE_ZONES: SAFE_ZONES,
  });
})(typeof window !== "undefined" ? window : globalThis);
