const esbuild = require("esbuild");
const fs = require("node:fs");
const path = require("node:path");
const {
  BUNDLED_OUTPUT_FILES,
  CHROME_DIST_DIR,
  PROJECT_ROOT,
  copyReleaseFiles,
  getExpectedChromeOutputPaths,
  normalizeReleaseTextFiles,
  readJson,
  validateManifestData,
  verifyChromeBuildOutput,
} = require("./lib/release-utils.cjs");

const ENTRY_POINTS = [
  { out: "background", in: path.join(PROJECT_ROOT, "src", "background", "index.js") },
  { out: "menu", in: path.join(PROJECT_ROOT, "src", "content", "bootstrap.js") },
  { out: "options", in: path.join(PROJECT_ROOT, "src", "options", "index.js") },
  { out: "popup", in: path.join(PROJECT_ROOT, "src", "popup", "index.js") },
  { out: "shared", in: path.join(PROJECT_ROOT, "src", "shared", "index.js") },
];

async function bundleChromeScripts(outputDir) {
  await esbuild.build({
    entryPoints: ENTRY_POINTS,
    outdir: outputDir,
    bundle: true,
    format: "iife",
    platform: "browser",
    target: ["chrome120"],
    sourcemap: false,
    write: true,
    logLevel: "silent",
    entryNames: "[name]",
  });

  return BUNDLED_OUTPUT_FILES.slice();
}

function replaceDir(sourceDir, targetDir) {
  const previousDir = `${targetDir}.old`;
  fs.rmSync(previousDir, { recursive: true, force: true });
  const hasPrevious = fs.existsSync(targetDir);
  if (hasPrevious) {
    fs.renameSync(targetDir, previousDir);
  }
  try {
    fs.renameSync(sourceDir, targetDir);
  } catch (error) {
    if (hasPrevious) {
      fs.renameSync(previousDir, targetDir);
    }
    throw error;
  }
  fs.rmSync(previousDir, { recursive: true, force: true });
}

async function buildChrome(outputDir = CHROME_DIST_DIR) {
  const manifest = readJson(path.join(PROJECT_ROOT, "manifest.json"));
  const pkg = readJson(path.join(PROJECT_ROOT, "package.json"));
  const errors = validateManifestData(manifest, pkg);
  if (errors.length) {
    throw new Error(errors.join("\n"));
  }

  // Chrome may be running from outputDir, so a failed or stopped build must not leave it half written.
  const stagingDir = `${outputDir}.tmp`;
  const previousDir = `${outputDir}.old`;
  if (!fs.existsSync(outputDir) && fs.existsSync(previousDir)) {
    // The last build was stopped between its two renames.
    fs.renameSync(previousDir, outputDir);
  }
  let verification;
  try {
    copyReleaseFiles(PROJECT_ROOT, stagingDir);
    await bundleChromeScripts(stagingDir);
    normalizeReleaseTextFiles(stagingDir);
    verification = verifyChromeBuildOutput(stagingDir, getExpectedChromeOutputPaths(PROJECT_ROOT));
    if (verification.missing.length || verification.extras.length) {
      const messages = [];
      if (verification.missing.length) {
        messages.push("Missing files: " + verification.missing.join(", "));
      }
      if (verification.extras.length) {
        messages.push("Unexpected files: " + verification.extras.join(", "));
      }
      throw new Error(messages.join("\n"));
    }

    replaceDir(stagingDir, outputDir);
  } finally {
    fs.rmSync(stagingDir, { recursive: true, force: true });
  }

  console.log(`Chrome build complete: ${verification.actual.length} file(s) -> ${outputDir}`);
  return {
    outputDir,
    files: verification.actual,
  };
}

if (require.main === module) {
  buildChrome().catch(function (error) {
    console.error("Chrome build failed.");
    console.error(error.message || error);
    process.exitCode = 1;
  });
}

module.exports = { buildChrome };
