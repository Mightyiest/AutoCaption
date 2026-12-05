#!/usr/bin/env node
/**
 * AutoCaption Shared Remotion 4 Sidecar Renderer
 *
 * Programmatically bundles and renders any external Remotion entry file
 * (with zero local node_modules) using this shared sidecar's dependencies.
 *
 * Strict stdout hygiene:
 *   - All bundler/renderer/browser logs go strictly to process.stderr.
 *   - process.stdout receives ONLY a single final JSON line on success.
 *   - On error, writes {"ok": false, "error": "..."} to process.stderr and exits 1.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Capture raw stdout writer immediately and redirect all stray stdout writes to stderr
const rawStdoutWrite = process.stdout.write.bind(process.stdout);
process.stdout.write = (...args) => process.stderr.write(...args);
console.log = (...args) => console.error(...args);
console.info = (...args) => console.error(...args);
console.debug = (...args) => console.error(...args);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SIDECAR_NODE_MODULES = path.join(__dirname, "node_modules");

// Ensure @tailwindcss/node resolves `tailwindcss` from the shared sidecar node_modules
// even when compiling CSS files located in an external project folder with zero node_modules.
process.env.NODE_PATH = SIDECAR_NODE_MODULES;

const VALID_HW_MODES = new Set(["if-possible", "disable", "required"]);
const VALID_CODECS = new Set(["h264", "vp8", "vp9", "prores"]);
const NON_HW_CODECS = new Set(["vp8", "vp9", "prores"]);
const VALID_VIDEO_IMAGE_FORMATS = new Set(["jpeg", "png"]);
const VALID_STILL_IMAGE_FORMATS = new Set(["png", "jpeg", "webp", "pdf"]);
const VALID_PIXEL_FORMATS = new Set([
  "yuv420p",
  "yuva420p",
  "yuv422p",
  "yuv444p",
  "yuv420p10le",
  "yuv422p10le",
  "yuv444p10le",
  "yuva444p10le",
]);
const VALID_PRORES_PROFILES = new Set(["4444-xq", "4444", "hq", "standard", "light", "proxy"]);
const VALID_COLOR_SPACES = new Set(["default", "bt601", "bt709", "bt2020-ncl", "bt2020-cl"]);

function logStderr(message) {
  process.stderr.write(`[remotion-sidecar] ${message}\n`);
}

function writeSuccessJson(payload) {
  rawStdoutWrite(`${JSON.stringify(payload)}\n`);
}

function writeErrorAndExit(err) {
  const message =
    err instanceof Error ? err.message : typeof err === "string" ? err : String(err);
  process.stderr.write(`${JSON.stringify({ ok: false, error: message })}\n`);
  process.exit(1);
}

function parseBoolString(raw, flagName) {
  const norm = String(raw).trim().toLowerCase();
  if (norm === "true" || norm === "1" || norm === "yes") {
    return true;
  }
  if (norm === "false" || norm === "0" || norm === "no") {
    return false;
  }
  throw new Error(`Invalid boolean value for ${flagName}: ${raw}`);
}

function isBoolLiteral(raw) {
  if (typeof raw !== "string") {
    return false;
  }
  const norm = raw.trim().toLowerCase();
  return (
    norm === "true" ||
    norm === "false" ||
    norm === "1" ||
    norm === "0" ||
    norm === "yes" ||
    norm === "no"
  );
}

function parseFramesList(raw) {
  const parts = String(raw || "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (parts.length === 0) {
    throw new Error(`Invalid --frames value (empty list): ${raw}`);
  }
  const frames = [];
  for (const part of parts) {
    if (!/^\d+$/.test(part)) {
      throw new Error(`Invalid frame integer in --frames: "${part}"`);
    }
    const parsed = Number.parseInt(part, 10);
    if (!Number.isFinite(parsed) || parsed < 0) {
      throw new Error(`Invalid frame integer in --frames: "${part}"`);
    }
    frames.push(parsed);
  }
  return frames;
}

function parseCliArgs(argv) {
  const args = {
    entry: null,
    publicDir: null,
    compId: "MainScene",
    mode: "video",
    out: null,
    outDir: null,
    props: null,
    frame: 0,
    frames: null,
    browserExecutable: null,
    hardwareAcceleration: "if-possible",
    videoBitrate: "14M",
    videoBitrateProvided: false,
    crf: null,
    crfProvided: false,
    codec: "h264",
    transparent: false,
    imageFormat: null,
    pixelFormat: null,
    proresProfile: null,
    colorSpace: "bt709",
  };

  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i];
    if (!raw.startsWith("--")) {
      continue;
    }

    let flag = raw;
    let value;
    const eqIndex = raw.indexOf("=");
    if (eqIndex !== -1) {
      flag = raw.slice(0, eqIndex);
      value = raw.slice(eqIndex + 1);
    } else if (flag === "--transparent") {
      if (i + 1 < argv.length && isBoolLiteral(argv[i + 1])) {
        value = argv[++i];
      } else {
        args.transparent = true;
        continue;
      }
    } else {
      if (i + 1 >= argv.length) {
        throw new Error(`Missing value for CLI flag: ${flag}`);
      }
      value = argv[++i];
    }

    switch (flag) {
      case "--entry":
        args.entry = value;
        break;
      case "--public-dir":
        args.publicDir = value;
        break;
      case "--comp-id":
        args.compId = value;
        break;
      case "--mode":
        args.mode = value;
        break;
      case "--out":
        args.out = value;
        break;
      case "--out-dir":
        args.outDir = value;
        break;
      case "--props":
        args.props = value;
        break;
      case "--frame": {
        const parsed = Number.parseInt(value, 10);
        if (!Number.isFinite(parsed) || parsed < 0) {
          throw new Error(`Invalid --frame value: ${value}`);
        }
        args.frame = parsed;
        break;
      }
      case "--frames":
        args.frames = parseFramesList(value);
        break;
      case "--browser-executable":
        args.browserExecutable = value;
        break;
      case "--hardware-acceleration":
        args.hardwareAcceleration = value;
        break;
      case "--video-bitrate":
        args.videoBitrate = value;
        args.videoBitrateProvided = true;
        break;
      case "--crf": {
        const parsed = Number.parseInt(value, 10);
        if (!Number.isFinite(parsed) || parsed < 0) {
          throw new Error(`Invalid --crf value: ${value}`);
        }
        args.crf = parsed;
        args.crfProvided = true;
        break;
      }
      case "--codec":
        args.codec = String(value).trim().toLowerCase();
        break;
      case "--transparent":
        args.transparent = parseBoolString(value, "--transparent");
        break;
      case "--image-format":
        args.imageFormat = String(value).trim().toLowerCase();
        break;
      case "--pixel-format":
        args.pixelFormat = String(value).trim().toLowerCase();
        break;
      case "--prores-profile":
        args.proresProfile = String(value).trim().toLowerCase();
        break;
      case "--color-space":
        args.colorSpace = String(value).trim().toLowerCase();
        break;
      default:
        throw new Error(`Unknown CLI flag: ${flag}`);
    }
  }

  return args;
}

function inferSceneRootDir(entryPath) {
  const entryDir = path.dirname(entryPath);
  if (path.basename(entryDir).toLowerCase() === "src") {
    return path.dirname(entryDir);
  }
  return entryDir;
}

function inferStillImageFormat(outPath) {
  const ext = path.extname(outPath).toLowerCase();
  if (ext === ".jpg" || ext === ".jpeg") {
    return "jpeg";
  }
  if (ext === ".webp") {
    return "webp";
  }
  if (ext === ".pdf") {
    return "pdf";
  }
  return "png";
}

function stillExtensionForFormat(imageFormat) {
  if (imageFormat === "jpeg") {
    return ".jpg";
  }
  if (imageFormat === "webp") {
    return ".webp";
  }
  if (imageFormat === "pdf") {
    return ".pdf";
  }
  return ".png";
}

function buildTailwindBasePatchedConfig(config, sceneRootDir) {
  if (!config.module || !Array.isArray(config.module.rules)) {
    return config;
  }

  return {
    ...config,
    module: {
      ...config.module,
      rules: config.module.rules.map((rule) => {
        if (!rule || typeof rule !== "object" || !Array.isArray(rule.use)) {
          return rule;
        }
        const patchedUse = rule.use.map((entry) => {
          if (typeof entry === "string" && entry.includes("@tailwindcss")) {
            return {
              loader: entry,
              options: { base: sceneRootDir },
            };
          }
          if (
            entry &&
            typeof entry === "object" &&
            typeof entry.loader === "string" &&
            entry.loader.includes("@tailwindcss")
          ) {
            return {
              ...entry,
              options: {
                ...(entry.options || {}),
                base: sceneRootDir,
              },
            };
          }
          return entry;
        });
        return { ...rule, use: patchedUse };
      }),
    },
  };
}

function createExternalSceneWebpackOverride(sceneRootDir, enableTailwindFn) {
  return (currentConfiguration) => {
    let config = currentConfiguration;

    if (typeof enableTailwindFn === "function") {
      try {
        config = enableTailwindFn(config);
        config = buildTailwindBasePatchedConfig(config, sceneRootDir);
      } catch (twErr) {
        logStderr(
          `Warning: Tailwind v4 webpack setup skipped (${twErr instanceof Error ? twErr.message : String(twErr)})`
        );
      }
    }

    const existingResolveModules = Array.isArray(config.resolve?.modules)
      ? config.resolve.modules
      : [];
    const existingLoaderModules = Array.isArray(config.resolveLoader?.modules)
      ? config.resolveLoader.modules
      : [];

    const existingAlias =
      config.resolve?.alias &&
      typeof config.resolve.alias === "object" &&
      !Array.isArray(config.resolve.alias)
        ? config.resolve.alias
        : {};

    // Pin React single-instance to the shared sidecar node_modules so external projects
    // inside repositories containing another node_modules never trigger duplicate React instances.
    const pinnedAliases = { ...existingAlias };
    for (const pkg of ["react", "react-dom"]) {
      const candidate = path.join(SIDECAR_NODE_MODULES, pkg);
      if (fs.existsSync(candidate) && !pinnedAliases[pkg]) {
        pinnedAliases[pkg] = candidate;
      }
    }

    return {
      ...config,
      resolve: {
        ...config.resolve,
        modules: Array.from(
          new Set([SIDECAR_NODE_MODULES, "node_modules", ...existingResolveModules])
        ),
        alias: pinnedAliases,
      },
      resolveLoader: {
        ...config.resolveLoader,
        modules: Array.from(
          new Set([SIDECAR_NODE_MODULES, "node_modules", ...existingLoaderModules])
        ),
      },
    };
  };
}

function createBrowserLogger() {
  return (browserLog) => {
    if (browserLog.type === "error" || browserLog.type === "warning") {
      logStderr(`[browser:${browserLog.type}] ${browserLog.text}`);
    }
  };
}

async function main() {
  const startedAt = Date.now();
  const opts = parseCliArgs(process.argv.slice(2));

  if (!opts.entry) {
    throw new Error("Missing required --entry <abs_entry_ts> argument.");
  }

  const entryPath = path.resolve(opts.entry);
  if (!fs.existsSync(entryPath)) {
    throw new Error(`Entry file not found: ${entryPath}`);
  }

  if (opts.mode !== "video" && opts.mode !== "still") {
    throw new Error(`Invalid --mode "${opts.mode}". Expected "video" or "still".`);
  }

  const isBatchStills = opts.mode === "still" && Array.isArray(opts.frames) && opts.frames.length > 0;

  if (!isBatchStills && !opts.out) {
    throw new Error("Missing required --out <abs_out_path> argument.");
  }
  if (isBatchStills && !opts.outDir && !opts.out) {
    throw new Error(
      "Missing required --out-dir <abs_dir> (or --out <abs_out_path>) argument for batch --frames."
    );
  }

  if (!VALID_HW_MODES.has(opts.hardwareAcceleration)) {
    throw new Error(
      `Invalid --hardware-acceleration "${opts.hardwareAcceleration}". Expected if-possible, disable, or required.`
    );
  }

  if (!VALID_CODECS.has(opts.codec)) {
    throw new Error(
      `Invalid --codec "${opts.codec}". Expected h264, vp8, vp9, or prores.`
    );
  }

  if (opts.imageFormat) {
    const validFormats =
      opts.mode === "still" ? VALID_STILL_IMAGE_FORMATS : VALID_VIDEO_IMAGE_FORMATS;
    if (!validFormats.has(opts.imageFormat)) {
      throw new Error(
        `Invalid --image-format "${opts.imageFormat}" for mode "${opts.mode}". Expected ${Array.from(
          validFormats
        ).join(", ")}.`
      );
    }
  }

  if (opts.pixelFormat && !VALID_PIXEL_FORMATS.has(opts.pixelFormat)) {
    throw new Error(
      `Invalid --pixel-format "${opts.pixelFormat}". Expected one of: ${Array.from(
        VALID_PIXEL_FORMATS
      ).join(", ")}.`
    );
  }

  if (opts.proresProfile && !VALID_PRORES_PROFILES.has(opts.proresProfile)) {
    throw new Error(
      `Invalid --prores-profile "${opts.proresProfile}". Expected one of: ${Array.from(
        VALID_PRORES_PROFILES
      ).join(", ")}.`
    );
  }

  if (opts.colorSpace && !VALID_COLOR_SPACES.has(opts.colorSpace)) {
    throw new Error(
      `Invalid --color-space "${opts.colorSpace}". Expected default, bt601, bt709, bt2020-ncl, or bt2020-cl.`
    );
  }

  const outPath = opts.out ? path.resolve(opts.out) : null;
  const batchOutDir = isBatchStills
    ? path.resolve(opts.outDir || path.dirname(outPath))
    : null;

  if (batchOutDir) {
    fs.mkdirSync(batchOutDir, { recursive: true });
  } else if (outPath) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
  }

  const sceneRootDir = inferSceneRootDir(entryPath);

  let publicDir = null;
  if (opts.publicDir) {
    const resolvedPublic = path.resolve(opts.publicDir);
    if (fs.existsSync(resolvedPublic)) {
      publicDir = resolvedPublic;
    } else {
      logStderr(
        `Notice: --public-dir does not exist (${resolvedPublic}); continuing without publicDir.`
      );
    }
  } else {
    const defaultPublic = path.join(sceneRootDir, "public");
    if (fs.existsSync(defaultPublic)) {
      publicDir = defaultPublic;
    }
  }

  let inputProps = {};
  if (opts.props) {
    const propsPath = path.resolve(opts.props);
    if (!fs.existsSync(propsPath)) {
      throw new Error(`Props JSON file not found: ${propsPath}`);
    }
    const rawProps = fs.readFileSync(propsPath, "utf8").replace(/^\uFEFF/, "");
    const parsedProps = JSON.parse(rawProps);
    if (parsedProps && typeof parsedProps === "object" && !Array.isArray(parsedProps)) {
      inputProps = parsedProps;
    } else {
      throw new Error(`Props JSON must contain an object: ${propsPath}`);
    }
  }

  if (opts.transparent && inputProps.transparent === undefined) {
    inputProps = { ...inputProps, transparent: true };
  }

  const browserExecutableRaw =
    (opts.browserExecutable && opts.browserExecutable.trim()) ||
    (process.env.REMOTION_BROWSER_EXECUTABLE &&
      process.env.REMOTION_BROWSER_EXECUTABLE.trim()) ||
    null;
  let browserExecutable = null;
  if (browserExecutableRaw) {
    const resolvedBrowser = path.resolve(browserExecutableRaw);
    if (fs.existsSync(resolvedBrowser)) {
      browserExecutable = resolvedBrowser;
    } else {
      logStderr(
        `Warning: browser executable not found at ${resolvedBrowser}; falling back to Remotion default browser.`
      );
    }
  }

  // Dynamically import sidecar packages after NODE_PATH & stdout guard are active
  const [{ bundle }, { selectComposition, renderMedia, renderStill, openBrowser }] =
    await Promise.all([import("@remotion/bundler"), import("@remotion/renderer")]);

  let enableTailwindFn = null;
  if (fs.existsSync(path.join(SIDECAR_NODE_MODULES, "tailwindcss"))) {
    try {
      const tailwindPkg = await import("@remotion/tailwind-v4");
      if (typeof tailwindPkg.enableTailwind === "function") {
        enableTailwindFn = tailwindPkg.enableTailwind;
      }
    } catch (err) {
      logStderr(
        `Notice: @remotion/tailwind-v4 not enabled (${err instanceof Error ? err.message : String(err)})`
      );
    }
  }

  // Pre-create dedicated temp bundle output dir BEFORE bundle() so failed compiles or
  // SIGINT/SIGTERM aborts NEVER leak orphaned temp directories in %TEMP%.
  const bundleOutDir = fs.mkdtempSync(path.join(os.tmpdir(), "ac-remotion-bundle-"));
  let bundleLocation = null;
  let cleanedBundle = false;
  let sharedBrowser = null;

  const cleanupBundleDirs = () => {
    if (cleanedBundle) {
      return;
    }
    cleanedBundle = true;
    const dirsToRemove = new Set([bundleOutDir]);
    if (bundleLocation) {
      dirsToRemove.add(bundleLocation);
    }
    for (const dir of dirsToRemove) {
      if (dir && fs.existsSync(dir)) {
        try {
          fs.rmSync(dir, { recursive: true, force: true });
        } catch {
          // Non-fatal temp bundle cleanup failure
        }
      }
    }
  };

  const handleAbortSignal = (signal) => {
    logStderr(`Received ${signal}; cleaning up temporary bundle directory...`);
    cleanupBundleDirs();
    process.exit(signal === "SIGINT" ? 130 : 143);
  };

  process.once("SIGINT", handleAbortSignal);
  process.once("SIGTERM", handleAbortSignal);
  process.once("exit", cleanupBundleDirs);

  logStderr(`Bundling ${entryPath} (rootDir=${sceneRootDir})...`);
  let lastBundlePct = -1;
  const onBrowserLog = createBrowserLogger();

  try {
    bundleLocation = await bundle({
      entryPoint: entryPath,
      rootDir: sceneRootDir,
      publicDir,
      outDir: bundleOutDir,
      enableCaching: false,
      webpackOverride: createExternalSceneWebpackOverride(sceneRootDir, enableTailwindFn),
      onProgress: (pct) => {
        const rounded = Math.floor(pct);
        if (rounded >= lastBundlePct + 20 || rounded === 100) {
          lastBundlePct = rounded;
          logStderr(`Bundle progress: ${rounded}%`);
        }
      },
    });

    // For batch stills, open ONE browser instance up front and reuse it for both
    // selectComposition() and every renderStill() call in the loop.
    if (isBatchStills && typeof openBrowser === "function") {
      try {
        sharedBrowser = await openBrowser("chrome", {
          browserExecutable,
          logLevel: "error",
        });
      } catch (browserErr) {
        logStderr(
          `Notice: openBrowser reuse unavailable (${browserErr instanceof Error ? browserErr.message : String(browserErr)}); falling back to per-call browser.`
        );
        sharedBrowser = null;
      }
    }

    logStderr(`Selecting composition "${opts.compId}"...`);
    const composition = await selectComposition({
      serveUrl: bundleLocation,
      id: opts.compId,
      inputProps,
      ...(sharedBrowser ? { puppeteerInstance: sharedBrowser } : { browserExecutable }),
      logLevel: "error",
      onBrowserLog,
    });

    const maxFrameIdx = Math.max(0, composition.durationInFrames - 1);

    if (opts.mode === "still") {
      if (isBatchStills) {
        const imageFormat = opts.transparent
          ? "png"
          : opts.imageFormat || "png";
        const ext = stillExtensionForFormat(imageFormat);
        const outputs = [];
        const clampedFrames = [];
        const renderedPathByFrame = new Map();

        logStderr(
          `Rendering ${opts.frames.length} batch still(s) (${composition.width}x${composition.height}, format=${imageFormat}, transparent=${opts.transparent}) -> ${batchOutDir}`
        );

        for (const requestedFrame of opts.frames) {
          const clampedFrame = Math.min(Math.max(0, requestedFrame), maxFrameIdx);
          const frameOutPath = path.join(batchOutDir, `still_f${clampedFrame}${ext}`);

          if (!renderedPathByFrame.has(clampedFrame)) {
            logStderr(
              `Rendering still frame ${clampedFrame}/${maxFrameIdx} -> ${frameOutPath}`
            );
            await renderStill({
              composition,
              serveUrl: bundleLocation,
              output: frameOutPath,
              frame: clampedFrame,
              imageFormat,
              inputProps,
              overwrite: true,
              ...(sharedBrowser
                ? { puppeteerInstance: sharedBrowser }
                : { browserExecutable }),
              logLevel: "error",
              onBrowserLog,
            });
            renderedPathByFrame.set(clampedFrame, frameOutPath);
          }

          outputs.push({ frame: clampedFrame, outputPath: frameOutPath });
          clampedFrames.push(clampedFrame);
        }

        const elapsedSeconds = Number(((Date.now() - startedAt) / 1000).toFixed(2));
        writeSuccessJson({
          ok: true,
          mode: "still",
          outputPath: outputs[0].outputPath,
          outputs,
          frames: clampedFrames,
          compositionId: composition.id,
          width: composition.width,
          height: composition.height,
          fps: composition.fps,
          durationInFrames: composition.durationInFrames,
          elapsedSeconds,
          codec: imageFormat,
          transparent: opts.transparent,
          hardwareAcceleration: opts.hardwareAcceleration,
        });
        return;
      }

      const clampedFrame = Math.min(Math.max(0, opts.frame), maxFrameIdx);
      const imageFormat = opts.transparent
        ? "png"
        : opts.imageFormat || inferStillImageFormat(outPath);

      logStderr(
        `Rendering still frame ${clampedFrame}/${maxFrameIdx} (${composition.width}x${composition.height}, format=${imageFormat}, transparent=${opts.transparent}) -> ${outPath}`
      );

      await renderStill({
        composition,
        serveUrl: bundleLocation,
        output: outPath,
        frame: clampedFrame,
        imageFormat,
        inputProps,
        overwrite: true,
        browserExecutable,
        logLevel: "error",
        onBrowserLog,
      });

      const elapsedSeconds = Number(((Date.now() - startedAt) / 1000).toFixed(2));
      writeSuccessJson({
        ok: true,
        mode: "still",
        outputPath: outPath,
        compositionId: composition.id,
        width: composition.width,
        height: composition.height,
        fps: composition.fps,
        durationInFrames: composition.durationInFrames,
        frame: clampedFrame,
        elapsedSeconds,
        codec: imageFormat,
        transparent: opts.transparent,
        hardwareAcceleration: opts.hardwareAcceleration,
      });
      return;
    }

    // Video render mode
    let effectiveCodec = opts.codec;
    let effectiveHw = opts.hardwareAcceleration;
    let effectiveImageFormat = opts.imageFormat || null;
    let effectivePixelFormat = opts.pixelFormat || null;
    let effectiveProResProfile = opts.proresProfile || null;

    if (opts.transparent) {
      if (effectiveCodec === "h264") {
        logStderr(
          'Transparent render requested with codec="h264"; auto-switching codec to "vp9" for alpha channel support.'
        );
        effectiveCodec = "vp9";
      }
      if (effectiveImageFormat && effectiveImageFormat !== "png") {
        logStderr(
          `Transparent render requires PNG intermediate frames; overriding --image-format "${effectiveImageFormat}" to "png".`
        );
      }
      effectiveImageFormat = "png";

      if (effectiveCodec === "vp9" || effectiveCodec === "vp8") {
        effectivePixelFormat = effectivePixelFormat || "yuva420p";
        effectiveHw = "disable";
      } else if (effectiveCodec === "prores") {
        effectiveProResProfile = effectiveProResProfile || "4444";
        effectivePixelFormat = effectivePixelFormat || "yuva444p10le";
        effectiveHw = "disable";
      }
    } else if (NON_HW_CODECS.has(effectiveCodec) && effectiveHw === "required") {
      logStderr(
        `Codec "${effectiveCodec}" does not support hardware acceleration; coercing hardwareAcceleration from "required" to "disable".`
      );
      effectiveHw = "disable";
    }

    // Resolve colorSpace (default "bt709"; omit when explicitly "default"; map bt2020-cl -> bt2020-ncl for Remotion v4 compatibility)
    const requestedColorSpace = opts.colorSpace || "bt709";
    let resolvedColorSpace = requestedColorSpace;
    if (resolvedColorSpace === "bt2020-cl") {
      logStderr(
        'Notice: Remotion 4 supports "bt2020-ncl" rather than "bt2020-cl"; mapping colorSpace to "bt2020-ncl".'
      );
      resolvedColorSpace = "bt2020-ncl";
    }

    logStderr(
      `Rendering video "${composition.id}" (${composition.width}x${composition.height} @ ${composition.fps}fps, ${composition.durationInFrames} frames, codec=${effectiveCodec}, hw=${effectiveHw}, transparent=${opts.transparent}, pix_fmt=${effectivePixelFormat || "default"}, colorSpace=${resolvedColorSpace}) -> ${outPath}`
    );

    const renderOptions = {
      composition,
      serveUrl: bundleLocation,
      codec: effectiveCodec,
      outputLocation: outPath,
      inputProps,
      overwrite: true,
      hardwareAcceleration: effectiveHw,
      browserExecutable,
      logLevel: "error",
      onBrowserLog,
    };

    if (effectiveImageFormat) {
      renderOptions.imageFormat = effectiveImageFormat;
    }
    if (effectivePixelFormat) {
      renderOptions.pixelFormat = effectivePixelFormat;
    }
    if (effectiveCodec === "prores" && effectiveProResProfile) {
      renderOptions.proResProfile = effectiveProResProfile;
    }
    if (resolvedColorSpace !== "default") {
      renderOptions.colorSpace = resolvedColorSpace;
    }

    // Strict NVENC / CRF mutual-exclusion rule:
    // - ProRes ignores both crf and videoBitrate.
    // - When hardwareAcceleration !== "disable", NEVER pass crf (use videoBitrate so GPU encoding stays active cleanly).
    // - When hardwareAcceleration === "disable", pass videoBitrate if explicitly set (omitting crf), else crf if provided, else default videoBitrate.
    if (effectiveCodec !== "prores") {
      if (effectiveHw !== "disable") {
        if (opts.videoBitrate) {
          renderOptions.videoBitrate = opts.videoBitrate;
        }
      } else if (opts.videoBitrateProvided && opts.videoBitrate) {
        renderOptions.videoBitrate = opts.videoBitrate;
      } else if (opts.crfProvided && opts.crf !== null) {
        renderOptions.crf = opts.crf;
      } else if (opts.videoBitrate) {
        renderOptions.videoBitrate = opts.videoBitrate;
      }
    }

    let lastRenderPct = -1;
    renderOptions.onProgress = ({ progress, renderedFrames, encodedFrames, stitchStage }) => {
      const pct = Math.floor(progress * 100);
      if (pct >= lastRenderPct + 10 || pct === 100) {
        lastRenderPct = pct;
        logStderr(
          `Render progress: ${pct}% (rendered=${renderedFrames}, encoded=${encodedFrames}, stage=${stitchStage})`
        );
      }
    };

    await renderMedia(renderOptions);

    const elapsedSeconds = Number(((Date.now() - startedAt) / 1000).toFixed(2));
    writeSuccessJson({
      ok: true,
      mode: "video",
      outputPath: outPath,
      compositionId: composition.id,
      width: composition.width,
      height: composition.height,
      fps: composition.fps,
      durationInFrames: composition.durationInFrames,
      elapsedSeconds,
      codec: effectiveCodec,
      transparent: opts.transparent,
      imageFormat: effectiveImageFormat || "jpeg",
      pixelFormat: effectivePixelFormat || "yuv420p",
      ...(effectiveCodec === "prores" && effectiveProResProfile
        ? { proResProfile: effectiveProResProfile }
        : {}),
      colorSpace: resolvedColorSpace,
      hardwareAcceleration: effectiveHw,
    });
  } finally {
    if (sharedBrowser) {
      try {
        await sharedBrowser.close({ silent: true });
      } catch {
        // Non-fatal browser close failure
      }
    }
    process.off("SIGINT", handleAbortSignal);
    process.off("SIGTERM", handleAbortSignal);
    process.off("exit", cleanupBundleDirs);
    cleanupBundleDirs();
  }
}

main().catch((err) => {
  writeErrorAndExit(err);
});
