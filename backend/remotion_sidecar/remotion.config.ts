import fs from "node:fs";
import path from "node:path";
import { Config } from "@remotion/cli/config";
import { enableTailwind } from "@remotion/tailwind-v4";

// Do not hardcode "jpeg" so transparent PNG renders (VP9/ProRes 4444) are never overridden.
// Allow explicit env opt-in when invoking Remotion CLI directly.
const envImageFormat = process.env.REMOTION_IMAGE_FORMAT?.trim().toLowerCase();
if (envImageFormat === "jpeg" || envImageFormat === "png" || envImageFormat === "none") {
  Config.setVideoImageFormat(envImageFormat);
}
Config.setOverwriteOutput(true);

const browserExecutable = process.env.REMOTION_BROWSER_EXECUTABLE?.trim();
if (browserExecutable) {
  Config.setBrowserExecutable(browserExecutable);
}

const sidecarNodeModules = path.join(__dirname, "node_modules");
if (!process.env.NODE_PATH) {
  process.env.NODE_PATH = sidecarNodeModules;
}

type WebpackConfigLike = Parameters<Parameters<typeof Config.overrideWebpackConfig>[0]>[0];

function patchTailwindBase(config: WebpackConfigLike, sceneRootDir: string): WebpackConfigLike {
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
            const existingOpts =
              entry.options && typeof entry.options === "object" ? entry.options : {};
            return {
              ...entry,
              options: {
                ...existingOpts,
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

Config.overrideWebpackConfig((currentConfiguration) => {
  const sceneRootDir = process.env.REMOTION_SCENE_ROOT_DIR?.trim() || process.cwd();
  const withTailwind = patchTailwindBase(enableTailwind(currentConfiguration), sceneRootDir);

  const existingResolveModules = Array.isArray(withTailwind.resolve?.modules)
    ? withTailwind.resolve.modules
    : [];
  const existingLoaderModules = Array.isArray(withTailwind.resolveLoader?.modules)
    ? withTailwind.resolveLoader.modules
    : [];

  const rawAlias = withTailwind.resolve?.alias;
  const existingAlias: Record<string, string | false | string[]> =
    rawAlias && typeof rawAlias === "object" && !Array.isArray(rawAlias)
      ? { ...(rawAlias as Record<string, string | false | string[]>) }
      : {};

  // Pin React single-instance to the shared sidecar node_modules so external projects
  // never resolve a duplicate React copy from a parent workspace.
  for (const pkg of ["react", "react-dom"]) {
    const candidate = path.join(sidecarNodeModules, pkg);
    if (fs.existsSync(candidate) && !existingAlias[pkg]) {
      existingAlias[pkg] = candidate;
    }
  }

  return {
    ...withTailwind,
    resolve: {
      ...withTailwind.resolve,
      modules: Array.from(
        new Set([sidecarNodeModules, "node_modules", ...existingResolveModules])
      ),
      alias: existingAlias,
    },
    resolveLoader: {
      ...withTailwind.resolveLoader,
      modules: Array.from(
        new Set([sidecarNodeModules, "node_modules", ...existingLoaderModules])
      ),
    },
  };
});
