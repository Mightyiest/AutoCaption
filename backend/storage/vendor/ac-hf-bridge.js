(function (global) {
  "use strict";

  function getContext() {
    return global.__AC_CTX__ || {};
  }

  function _getRuntime() {
    return global.acRuntime || null;
  }

  function getWordAt(t) {
    const rt = _getRuntime();
    if (!rt || typeof rt.getWordAt !== "function") return null;
    return rt.getWordAt(getContext(), t);
  }

  function getSegmentAt(t) {
    const rt = _getRuntime();
    if (!rt || typeof rt.getSegmentAt !== "function") return null;
    return rt.getSegmentAt(getContext(), t);
  }

  function getWordProgress(word, t) {
    const rt = _getRuntime();
    if (!rt || typeof rt.wordProgress !== "function") return 0;
    return rt.wordProgress(word, t);
  }

  function getSubjectBoxAt(t) {
    const ctx = getContext();
    const zones = Array.isArray(ctx.subjectZones) ? ctx.subjectZones : [];
    if (!zones.length) return null;
    const sec = Number(t);
    const curT = Number.isFinite(sec) ? sec : 0;

    for (let i = 0; i < zones.length; i++) {
      const z = zones[i];
      if (!z) continue;
      if (Array.isArray(z) && z.length >= 4) {
        return [
          Number(z[0]) || 0,
          Number(z[1]) || 0,
          Number(z[2]) || 0,
          Number(z[3]) || 0,
        ];
      }
      if (typeof z === "object") {
        const t0 = z.t0 !== undefined ? Number(z.t0) : 0;
        const t1 = z.t1 !== undefined ? Number(z.t1) : 1e9;
        if (curT >= t0 - 1e-6 && curT <= t1 + 1e-6) {
          if (Array.isArray(z.box) && z.box.length >= 4) {
            return {
              t0: t0,
              t1: t1,
              box: [
                Number(z.box[0]) || 0,
                Number(z.box[1]) || 0,
                Number(z.box[2]) || 0,
                Number(z.box[3]) || 0,
              ],
            };
          }
          if (
            z.x !== undefined &&
            z.y !== undefined &&
            z.w !== undefined &&
            z.h !== undefined
          ) {
            return {
              t0: t0,
              t1: t1,
              box: [
                Number(z.x) || 0,
                Number(z.y) || 0,
                Number(z.w) || 0,
                Number(z.h) || 0,
              ],
            };
          }
        }
      }
    }
    return null;
  }

  function _collectWords(ctx) {
    if (!ctx) return [];
    if (Array.isArray(ctx.words) && ctx.words.length > 0) {
      return ctx.words;
    }
    const out = [];
    const segs = Array.isArray(ctx.segments) ? ctx.segments : [];
    for (let i = 0; i < segs.length; i++) {
      const seg = segs[i];
      const words = seg && Array.isArray(seg.words) ? seg.words : [];
      for (let j = 0; j < words.length; j++) {
        out.push(words[j]);
      }
    }
    return out;
  }

  function bindRenderLoop(compositionId, duration, renderFn, opts) {
    const ctx = getContext();
    const o = opts || {};
    const compId = String(compositionId || "main").trim() || "main";
    const dur = Math.max(
      0.1,
      Number(duration) || Number(ctx.duration) || 1
    );
    const fps = Number(ctx.fps) || 60;

    let tl = o.timeline;
    if (!tl) {
      if (!global.gsap || typeof global.gsap.timeline !== "function") {
        throw new Error("acHF.bindRenderLoop requires GSAP (window.gsap)");
      }
      tl = global.gsap.timeline({ paused: true });
    }

    const driver = { __t: 0 };
    let renderedZero = false;

    function invokeAt(rawT) {
      const sec = Math.max(0, Math.min(dur, Number.isFinite(Number(rawT)) ? Number(rawT) : 0));
      if (sec <= 1e-6) {
        renderedZero = true;
      }
      const rt = _getRuntime();
      if (rt && typeof rt.seekTime === "function") {
        rt.seekTime(sec);
      }
      const activeSegment = getSegmentAt(sec);
      const activeWord = getWordAt(sec);
      const wp = getWordProgress(activeWord, sec);
      if (typeof renderFn === "function") {
        renderFn(sec, {
          time: sec,
          duration: dur,
          fps: fps,
          progress: dur > 0 ? sec / dur : 0,
          activeSegment: activeSegment,
          activeWord: activeWord,
          wordProgress: wp,
          ctx: ctx,
        });
      }
    }

    tl.fromTo(
      driver,
      { __t: 0 },
      {
        __t: dur,
        duration: dur,
        ease: "none",
        immediateRender: false,
        onUpdate: function () {
          const tVal = Number.isFinite(driver.__t) ? driver.__t : tl.time();
          invokeAt(tVal);
        },
      },
      0
    );

    if (typeof window !== "undefined") {
      window.__timelines = window.__timelines || {};
      window.__timelines[compId] = tl;
    } else {
      global.__timelines = global.__timelines || {};
      global.__timelines[compId] = tl;
    }

    tl.seek(0);
    if (!renderedZero) {
      invokeAt(0);
    }

    return tl;
  }

  function scheduleWordCues(tl, words, callback) {
    if (!tl || typeof tl.call !== "function" || typeof callback !== "function") {
      return [];
    }
    const list = Array.isArray(words) ? words : _collectWords(getContext());
    const scheduled = [];
    for (let i = 0; i < list.length; i++) {
      const w = list[i];
      if (!w) continue;
      const start = Math.max(0, Number(w.start ?? 0));
      if (!Number.isFinite(start)) continue;
      (function (wordItem, idx, cueTime) {
        tl.call(
          function () {
            callback(wordItem, idx, tl);
          },
          null,
          cueTime
        );
      })(w, i, start);
      scheduled.push({ word: w, index: i, time: start });
    }
    return scheduled;
  }

  function _normalizeBox(box, sw, sh) {
    if (!box) {
      return [sw * 0.25, sh * 0.2, sw * 0.5, sh * 0.45];
    }
    if (Array.isArray(box) && box.length >= 4) {
      return [
        Number(box[0]) || 0,
        Number(box[1]) || 0,
        Math.max(1, Number(box[2]) || sw * 0.4),
        Math.max(1, Number(box[3]) || sh * 0.4),
      ];
    }
    if (typeof box === "object") {
      if (Array.isArray(box.box) && box.box.length >= 4) {
        return _normalizeBox(box.box, sw, sh);
      }
      if (box.x !== undefined || box.y !== undefined || box.w !== undefined || box.h !== undefined) {
        return [
          Number(box.x) || 0,
          Number(box.y) || 0,
          Math.max(1, Number(box.w) || sw * 0.4),
          Math.max(1, Number(box.h) || sh * 0.4),
        ];
      }
    }
    return [sw * 0.25, sh * 0.2, sw * 0.5, sh * 0.45];
  }

  function layoutCardTransform(box, stageW, stageH) {
    const ctx = getContext();
    const sw = Math.max(1, Number(stageW) || Number(ctx.width) || 1080);
    const sh = Math.max(1, Number(stageH) || Number(ctx.height) || 1920);
    const [bx, by, bw, bh] = _normalizeBox(box, sw, sh);

    const subjCx = bx + bw * 0.5;
    const subjCy = by + bh * 0.5;
    const isLandscape = sw > sh;

    const marginX = Math.round(sw * 0.06);
    const marginTop = Math.round(sh * (isLandscape ? 0.06 : 0.12));
    const marginBot = Math.round(sh * (isLandscape ? 0.10 : 0.16));
    const safeW = Math.max(1, sw - marginX * 2);
    const safeH = Math.max(1, sh - marginTop - marginBot);

    let placement = "below";
    let cardW = Math.round(safeW * (isLandscape ? 0.44 : 0.92));
    let cardH = Math.round(safeH * (isLandscape ? 0.72 : 0.34));
    let cardX = Math.round((sw - cardW) * 0.5);
    let cardY = Math.round(sh - marginBot - cardH);

    if (isLandscape) {
      if (subjCx <= sw * 0.5) {
        placement = "right";
        cardX = Math.round(sw - marginX - cardW);
      } else {
        placement = "left";
        cardX = marginX;
      }
      cardY = Math.round(marginTop + (safeH - cardH) * 0.5);
    } else {
      const spaceAbove = by - marginTop;
      const spaceBelow = sh - marginBot - (by + bh);
      if (spaceAbove > spaceBelow && spaceAbove >= sh * 0.24) {
        placement = "above";
        cardH = Math.min(cardH, Math.max(160, Math.round(spaceAbove - 24)));
        cardY = marginTop;
      } else {
        placement = "below";
        const availBelow = Math.max(160, spaceBelow - 24);
        cardH = Math.min(cardH, Math.round(availBelow));
        cardY = Math.round(sh - marginBot - cardH);
      }
    }

    // Speaker PiP framing & split-screen rectangles
    const pipW = Math.round(sw * (isLandscape ? 0.26 : 0.34));
    const pipH = Math.round(pipW * (isLandscape ? 0.75 : 1.25));
    const pipX = subjCx <= sw * 0.5 ? marginX : sw - marginX - pipW;
    const pipY = marginTop;

    const targetScale = Math.max(0.25, Math.min(1.5, Math.min(pipW / bw, pipH / bh)));
    const pipCx = pipX + pipW * 0.5;
    const pipCy = pipY + pipH * 0.5;
    const tx = Math.round((pipCx - subjCx) * 100) / 100;
    const ty = Math.round((pipCy - subjCy) * 100) / 100;
    const sc = Math.round(targetScale * 1000) / 1000;
    const cssTransform = "translate3d(" + tx + "px, " + ty + "px, 0) scale(" + sc + ")";

    const split = isLandscape
      ? {
          orientation: "horizontal",
          speakerRect: {
            x: subjCx <= sw * 0.5 ? 0 : Math.round(sw * 0.5),
            y: 0,
            w: Math.round(sw * 0.5),
            h: sh,
          },
          cardRect: {
            x: subjCx <= sw * 0.5 ? Math.round(sw * 0.5) : 0,
            y: 0,
            w: Math.round(sw * 0.5),
            h: sh,
          },
        }
      : {
          orientation: "vertical",
          speakerRect: { x: 0, y: 0, w: sw, h: Math.round(sh * 0.48) },
          cardRect: { x: 0, y: Math.round(sh * 0.48), w: sw, h: Math.round(sh * 0.52) },
        };

    return {
      x: cardX,
      y: cardY,
      w: cardW,
      h: cardH,
      scale: sc,
      translateX: tx,
      translateY: ty,
      transform: cssTransform,
      placement: placement,
      subject: { x: bx, y: by, w: bw, h: bh, cx: subjCx, cy: subjCy },
      card: { x: cardX, y: cardY, w: cardW, h: cardH, placement: placement },
      pip: {
        x: pipX,
        y: pipY,
        w: pipW,
        h: pipH,
        scale: sc,
        translateX: tx,
        translateY: ty,
        transform: cssTransform,
      },
      split: split,
    };
  }

  global.acHF = Object.freeze({
    getContext: getContext,
    getWordAt: getWordAt,
    getSegmentAt: getSegmentAt,
    getWordProgress: getWordProgress,
    getSubjectBoxAt: getSubjectBoxAt,
    bindRenderLoop: bindRenderLoop,
    scheduleWordCues: scheduleWordCues,
    layoutCardTransform: layoutCardTransform,
  });
})(typeof window !== "undefined" ? window : globalThis);
