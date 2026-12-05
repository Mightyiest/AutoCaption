(function (global) {
  "use strict";

  function clamp01(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0;
    return n < 0 ? 0 : n > 1 ? 1 : n;
  }

  function lerp(a, b, u) {
    return a + (b - a) * Number(u);
  }

  function mapRange(v, a, b, c, d, clamp) {
    if (clamp === undefined) clamp = true;
    const span = b - a;
    if (Math.abs(span) < 1e-9) return c;
    let u = (v - a) / span;
    if (clamp) u = clamp01(u);
    return lerp(c, d, u);
  }

  function progress(t, t0, dur) {
    if (!(dur > 1e-7)) return t >= t0 ? 1 : 0;
    return clamp01((t - t0) / dur);
  }

  function cubicBezier(x1, y1, x2, y2) {
    function sx(u) {
      const m = 1 - u;
      return 3 * m * m * u * x1 + 3 * m * u * u * x2 + u * u * u;
    }
    function sdx(u) {
      const m = 1 - u;
      return 3 * m * m * x1 + 6 * m * u * (x2 - x1) + 3 * u * u * (1 - x2);
    }
    function sy(u) {
      const m = 1 - u;
      return 3 * m * m * u * y1 + 3 * m * u * u * y2 + u * u * u;
    }
    return function (x) {
      const target = clamp01(x);
      if (target <= 0) return 0;
      if (target >= 1) return 1;
      let u = target;
      for (let i = 0; i < 6; i++) {
        const err = sx(u) - target;
        const dx = sdx(u);
        if (Math.abs(err) < 1e-5 || Math.abs(dx) < 1e-6) break;
        u = clamp01(u - err / dx);
      }
      return sy(u);
    };
  }

  const ease = Object.freeze({
    linear: function (u) { return clamp01(u); },
    expoOut: function (u) {
      const c = clamp01(u);
      return c >= 1 ? 1 : 1 - Math.pow(2, -10 * c);
    },
    expoIn: function (u) {
      const c = clamp01(u);
      return c <= 0 ? 0 : Math.pow(2, 10 * (c - 1));
    },
    expoInOut: function (u) {
      const c = clamp01(u);
      if (c <= 0) return 0;
      if (c >= 1) return 1;
      return c < 0.5 ? Math.pow(2, 20 * c - 10) / 2 : (2 - Math.pow(2, -20 * c + 10)) / 2;
    },
    quartOut: function (u) {
      const c = clamp01(u);
      return 1 - Math.pow(1 - c, 4);
    },
    quartIn: function (u) {
      const c = clamp01(u);
      return c * c * c * c;
    },
    hydraulic: cubicBezier(0.84, 0, 0.16, 1),
    backOut: function (s) {
      const k = Number.isFinite(Number(s)) ? Number(s) : 1.4;
      return function (u) {
        const c = clamp01(u) - 1;
        return 1 + (k + 1) * c * c * c + k * c * c;
      };
    },
  });

  function tween(t, t0, dur, from, to, easeFn) {
    const fn = typeof easeFn === "function" ? easeFn : ease.expoOut;
    return lerp(from, to, fn(progress(t, t0, dur)));
  }

  function spring(localT, opts) {
    const lt = Number(localT);
    if (!Number.isFinite(lt) || lt <= 0) return 0;
    const o = opts || {};
    const freq = Math.max(0.2, Number(o.freq !== undefined ? o.freq : 2.8));
    const zeta = Math.max(0.05, Math.min(0.995, Number(o.damping !== undefined ? o.damping : 0.55)));
    const omega = 2 * Math.PI * freq;
    const sqrtOneMinusZ2 = Math.sqrt(1 - zeta * zeta);
    const wd = omega * sqrtOneMinusZ2;
    const env = Math.exp(-zeta * omega * lt);
    if (env < 1e-4) return 1;
    return 1 - env * (Math.cos(wd * lt) + (zeta / sqrtOneMinusZ2) * Math.sin(wd * lt));
  }

  function slam(localT, dur, opts) {
    const lt = Number(localT);
    const d = Math.max(1e-4, Number(dur));
    if (!Number.isFinite(lt) || lt <= 0) return 0;
    const o = opts || {};
    const easeFn = typeof o.ease === "function" ? o.ease : ease.hydraulic;
    if (lt <= d) return easeFn(clamp01(lt / d));
    const overshoot = Number(o.overshoot !== undefined ? o.overshoot : 0.04);
    const freq = Number(o.freq !== undefined ? o.freq : 4.5);
    const decay = Number(o.decay !== undefined ? o.decay : 10);
    const u = lt - d;
    const env = Math.exp(-decay * u);
    if (env < 1e-4) return 1;
    return 1 + overshoot * Math.sin(2 * Math.PI * freq * u) * env;
  }

  function beatPulse(t, opts) {
    const o = opts || {};
    const bpm = Math.max(1, Number(o.bpm !== undefined ? o.bpm : 120));
    const offset = Number(o.offset !== undefined ? o.offset : 0);
    const decay = Number(o.decay !== undefined ? o.decay : 9);
    const every = Math.max(0.125, Number(o.every !== undefined ? o.every : 1));
    if (t < offset) return 0;
    const period = (60 / bpm) * every;
    let phase = ((t - offset) % period + period) % period;
    if (period - phase < 1e-7) phase = 0;
    return Math.exp(-decay * phase);
  }

  function beatIndex(t, opts) {
    const o = opts || {};
    const bpm = Math.max(1, Number(o.bpm !== undefined ? o.bpm : 120));
    const offset = Number(o.offset !== undefined ? o.offset : 0);
    const every = Math.max(0.125, Number(o.every !== undefined ? o.every : 1));
    if (t < offset) return -1;
    const period = (60 / bpm) * every;
    return Math.floor((t - offset + 1e-7) / period);
  }

  function drift(t, t0, t1, amount) {
    const p = progress(t, t0, Math.max(1e-5, t1 - t0));
    const eased = 0.5 * (1 - Math.cos(Math.PI * p));
    return amount * eased;
  }

  function breathe(t, opts) {
    const o = opts || {};
    const base = Number(o.base !== undefined ? o.base : 880);
    const amp = Number(o.amp !== undefined ? o.amp : 20);
    return base + amp * beatPulse(t, o);
  }

  function _mulberry32(seed) {
    let a = (Number(seed) || 0) >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let r = Math.imul(a ^ (a >>> 15), 1 | a);
      r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
      return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
  }

  function splitChars(el) {
    if (!el || !global.document) return [];
    if (Array.isArray(el.__acmChars)) return el.__acmChars;
    const raw = String(el.textContent || "");
    el.textContent = "";
    const chars = [];
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (ch === "\n") {
        el.appendChild(global.document.createElement("br"));
        continue;
      }
      if (ch === " ") {
        const sp = global.document.createElement("span");
        sp.className = "acm-char acm-space";
        sp.style.display = "inline-block";
        sp.textContent = "\u00a0";
        el.appendChild(sp);
        chars.push(sp);
        continue;
      }
      const mask = global.document.createElement("span");
      mask.className = "acm-mask";
      mask.style.display = "inline-block";
      mask.style.overflow = "hidden";
      mask.style.verticalAlign = "bottom";
      mask.style.padding = "0 0.04em 0.1em";
      mask.style.margin = "0 -0.04em -0.1em";
      const inner = global.document.createElement("span");
      inner.className = "acm-char";
      inner.style.display = "inline-block";
      inner.textContent = ch;
      mask.appendChild(inner);
      el.appendChild(mask);
      chars.push(inner);
    }
    el.__acmChars = chars;
    return chars;
  }

  function _orderPos(i, n, order) {
    if (order === "reverse") return n - 1 - i;
    if (order === "center") return Math.abs(i - (n - 1) / 2);
    return i;
  }

  function revealChars(chars, t, t0, opts) {
    if (!Array.isArray(chars) || chars.length === 0) return;
    const o = opts || {};
    const stagger = Number(o.stagger !== undefined ? o.stagger : 1 / 60);
    const dur = Math.max(0.05, Number(o.dur !== undefined ? o.dur : 0.32));
    const from = o.from === "above" ? "above" : "below";
    const sign = from === "above" ? -1 : 1;
    const freq = Number(o.freq !== undefined ? o.freq : 3);
    const damping = Number(o.damping !== undefined ? o.damping : 0.55);
    const order = o.order || "forward";
    const n = chars.length;

    for (let i = 0; i < n; i++) {
      const ch = chars[i];
      const idx = _orderPos(i, n, order);
      const localT = t - t0 - idx * stagger;
      if (localT <= 0) {
        ch.style.visibility = "hidden";
        ch.style.transform = "translateY(" + (sign * 110).toFixed(2) + "%)";
        continue;
      }
      ch.style.visibility = "visible";
      const sp = localT > dur * 1.45 ? 1 : spring(localT, { freq: freq, damping: damping });
      const pct = sign * (1 - sp) * 110;
      ch.style.transform = "translateY(" + pct.toFixed(2) + "%)";
    }
  }

  function exitChars(chars, t, t0, opts) {
    if (!Array.isArray(chars) || chars.length === 0) return;
    const o = opts || {};
    const stagger = Number(o.stagger !== undefined ? o.stagger : 1 / 90);
    const dur = Math.max(0.03, Number(o.dur !== undefined ? o.dur : 0.16));
    const to = o.to === "below" ? "below" : "above";
    const sign = to === "below" ? 1 : -1;
    const easeFn = typeof o.ease === "function" ? o.ease : ease.expoIn;
    const order = o.order || "reverse";
    const n = chars.length;

    for (let i = 0; i < n; i++) {
      const ch = chars[i];
      const idx = _orderPos(i, n, order);
      const localT = t - t0 - idx * stagger;
      if (localT <= 0) {
        ch.style.visibility = "visible";
        ch.style.transform = "translateY(0%)";
        continue;
      }
      if (localT >= dur) {
        ch.style.visibility = "hidden";
        ch.style.transform = "translateY(" + (sign * 110).toFixed(2) + "%)";
        continue;
      }
      ch.style.visibility = "visible";
      const pct = sign * easeFn(localT / dur) * 110;
      ch.style.transform = "translateY(" + pct.toFixed(2) + "%)";
    }
  }

  function animateChars(chars, t, opts) {
    const o = opts || {};
    const inAt = Number(o.inAt !== undefined ? o.inAt : 0);
    const outAt = Number(o.outAt !== undefined ? o.outAt : 1e9);
    if (t < outAt) {
      revealChars(chars, t, inAt, o);
    } else {
      exitChars(chars, t, outAt, {
        stagger: o.exitStagger !== undefined ? o.exitStagger : 1 / 90,
        dur: o.exitDur !== undefined ? o.exitDur : 0.16,
        to: o.to || "above",
        ease: o.exitEase || ease.expoIn,
        order: o.exitOrder || "reverse",
      });
    }
  }

  function tracking(el, t, t0, opts) {
    if (!el) return;
    const o = opts || {};
    const from = Number(o.from !== undefined ? o.from : 0.08);
    const to = Number(o.to !== undefined ? o.to : -0.02);
    const dur = Math.max(0.01, Number(o.dur !== undefined ? o.dur : 0.4));
    const unit = o.unit || "em";
    const val = tween(t, t0, dur, from, to, o.ease || ease.expoOut);
    el.style.letterSpacing = val.toFixed(4) + unit;
  }

  function axes(el, settings) {
    if (!el || !settings) return;
    const parts = [];
    const keys = Object.keys(settings);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const v = Math.round(Number(settings[k]));
      if (Number.isFinite(v)) {
        parts.push("'" + k + "' " + v);
      }
    }
    el.style.fontVariationSettings = parts.join(", ");
  }

  function counter(t, t0, dur, from, to, opts) {
    const o = opts || {};
    const pad = Math.max(0, Number(o.pad !== undefined ? o.pad : 4));
    const easeFn = typeof o.ease === "function" ? o.ease : ease.expoOut;
    const val = Math.round(tween(t, t0, dur, from, to, easeFn));
    const sign = val < 0 ? "-" : "";
    const abs = String(Math.abs(val));
    return sign + (abs.length >= pad ? abs : new Array(pad - abs.length + 1).join("0") + abs);
  }

  function scramble(text, t, t0, opts) {
    const str = String(text || "");
    const o = opts || {};
    const dur = Math.max(0.01, Number(o.dur !== undefined ? o.dur : 0.3));
    if (t >= t0 + dur) return str;
    if (t <= t0) return "";
    const seed = Number(o.seed !== undefined ? o.seed : 7);
    const charset = String(o.charset || "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789/·");
    const p = progress(t, t0, dur);
    const resolved = Math.floor(p * str.length);
    const tick = Math.floor(t * 30);
    let out = "";
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (i < resolved || ch === " " || ch === "\n") {
        out += ch;
      } else {
        const rng = _mulberry32(seed + tick * 131 + i);
        out += charset[Math.floor(rng() * charset.length)];
      }
    }
    return out;
  }

  function wipe(p, dir) {
    const u = clamp01(p);
    const pct = ((1 - u) * 100).toFixed(3);
    if (dir === "left") return "inset(0% 0% 0% " + pct + "%)";
    if (dir === "down") return "inset(0% 0% " + pct + "% 0%)";
    if (dir === "up") return "inset(" + pct + "% 0% 0% 0%)";
    return "inset(0% " + pct + "% 0% 0%)";
  }

  function iris(p, opts) {
    const u = clamp01(p);
    const o = opts || {};
    const f = o.from || { x: 0, y: 0, w: 0, h: 0 };
    const sw = Math.max(1, Number(o.stageW || 1920));
    const sh = Math.max(1, Number(o.stageH || 1080));
    const topPx = lerp(f.y, 0, u);
    const rightPx = lerp(Math.max(0, sw - (f.x + f.w)), 0, u);
    const botPx = lerp(Math.max(0, sh - (f.y + f.h)), 0, u);
    const leftPx = lerp(f.x, 0, u);
    return (
      "inset(" +
      topPx.toFixed(2) + "px " +
      rightPx.toFixed(2) + "px " +
      botPx.toFixed(2) + "px " +
      leftPx.toFixed(2) + "px)"
    );
  }

  function pastSamples(fn, t, opts) {
    const o = opts || {};
    const dt = Number(o.dt !== undefined ? o.dt : 1 / 120);
    const count = Math.max(1, Math.floor(Number(o.count !== undefined ? o.count : 3)));
    const out = [];
    for (let k = 1; k <= count; k++) {
      out.push({ v: fn(Math.max(0, t - k * dt)), k: k });
    }
    return out;
  }

  function speed(fn, t, dt) {
    const step = Number(dt !== undefined ? dt : 1 / 120);
    const tPrev = Math.max(0, t - step);
    const actualDt = t - tPrev;
    if (actualDt <= 1e-7) return 0;
    const dVal = Math.abs(fn(t) - fn(tPrev));
    return (dVal / actualDt) * (1 / 60);
  }

  function ghosts(el, count) {
    const n = Math.max(1, Math.floor(Number(count !== undefined ? count : 3)));
    const clones = [];
    if (el && el.parentNode) {
      for (let k = n; k >= 1; k--) {
        const cl = el.cloneNode(true);
        cl.removeAttribute("id");
        cl.setAttribute("aria-hidden", "true");
        cl.setAttribute("data-decorative", "true");
        cl.style.pointerEvents = "none";
        cl.style.opacity = "0";
        cl.style.visibility = "hidden";
        const decEls = cl.querySelectorAll("*");
        for (let d = 0; d < decEls.length; d++) {
          decEls[d].removeAttribute("id");
          decEls[d].setAttribute("data-decorative", "true");
        }
        el.parentNode.insertBefore(cl, el);
        clones.unshift({ el: cl, k: k });
      }
    }
    return {
      update: function (transformAt, t, opts) {
        const o = opts || {};
        const dt = Number(o.dt !== undefined ? o.dt : 1 / 120);
        const opacities = Array.isArray(o.opacities) ? o.opacities : [0.22, 0.12, 0.06];
        const minSpeed = Number(o.minSpeed !== undefined ? o.minSpeed : 12);
        const cur = transformAt(t);
        const prev = transformAt(Math.max(0, t - dt));
        function _xy(val) {
          if (typeof val === "number") return [val, 0];
          if (typeof val === "string") {
            const nums = val.match(/-?[\d.]+/g);
            return [nums && nums[0] ? parseFloat(nums[0]) : 0, nums && nums[1] ? parseFloat(nums[1]) : 0];
          }
          if (val && typeof val === "object") {
            if (val.x !== undefined || val.y !== undefined) return [Number(val.x || 0), Number(val.y || 0)];
            if (val.transform) return _xy(val.transform);
          }
          return [0, 0];
        }
        const [curX, curY] = _xy(cur);
        const [prevX, prevY] = _xy(prev);
        const actualDt = Math.max(1e-7, t - Math.max(0, t - dt));
        const spd = (Math.hypot(curX - prevX, curY - prevY) / actualDt) * (1 / 60);

        for (let i = 0; i < clones.length; i++) {
          const item = clones[i];
          if (spd < minSpeed || t <= 0) {
            item.el.style.visibility = "hidden";
            item.el.style.opacity = "0";
            continue;
          }
          const past = transformAt(Math.max(0, t - item.k * dt));
          const tf = typeof past === "string"
            ? past
            : (past && past.transform)
              ? past.transform
              : "translate3d(" + ((past && past.x) || 0).toFixed(2) + "px," + ((past && past.y) || 0).toFixed(2) + "px,0)";
          item.el.style.visibility = "visible";
          item.el.style.opacity = String(opacities[i] !== undefined ? opacities[i] : 0.05);
          item.el.style.transform = tf;
        }
      },
    };
  }

  global.acMotion = Object.freeze({
    clamp01: clamp01,
    lerp: lerp,
    mapRange: mapRange,
    progress: progress,
    cubicBezier: cubicBezier,
    ease: ease,
    tween: tween,
    spring: spring,
    slam: slam,
    beatPulse: beatPulse,
    beatIndex: beatIndex,
    drift: drift,
    breathe: breathe,
    splitChars: splitChars,
    revealChars: revealChars,
    exitChars: exitChars,
    animateChars: animateChars,
    tracking: tracking,
    axes: axes,
    counter: counter,
    scramble: scramble,
    wipe: wipe,
    iris: iris,
    pastSamples: pastSamples,
    speed: speed,
    ghosts: ghosts,
  });
})(typeof window !== "undefined" ? window : globalThis);
