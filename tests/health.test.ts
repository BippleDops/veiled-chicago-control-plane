import assert from "node:assert/strict";

import { DEFAULT_ENVIRONMENT_SETTINGS, normalizeEnvironmentSettings } from "../src/environment";
import { buildHealthChecks, type HealthContext } from "../src/health";

function context(overrides: Partial<HealthContext> = {}): HealthContext {
  return {
    activeSession: null,
    activeContextProfile: "session-live",
    wrapperPath: "9-System/Automation/scripts/vcg_control.py",
    wrapperPresent: false,
    environment: normalizeEnvironmentSettings({}),
    homeDirectory: "/Users/dm",
    pathExists: () => false,
    ...overrides
  };
}

// With no saved environment settings the probes hit exactly the former compiled paths.
const probed: string[] = [];
const defaults = buildHealthChecks(
  context({
    pathExists: (path) => {
      probed.push(path);
      return false;
    }
  })
);
assert.deepEqual(probed, [
  "/opt/homebrew/bin/obsidian",
  "/opt/homebrew/bin/n8n",
  "/opt/homebrew/bin/ffmpeg",
  "/opt/homebrew/bin/whisper-cli",
  "/Users/dm/.cache/openwhispr/whisper-models/ggml-base.bin"
]);
assert.deepEqual(
  defaults.map((check) => check.label),
  [
    "Active session registry",
    "AI mutation policy",
    "Context profile",
    "Ollama contract",
    "Automation wrapper",
    "Python interpreter",
    "Obsidian CLI",
    "n8n",
    "ffmpeg",
    "whisper-cli",
    "Whisper model"
  ]
);
assert.deepEqual(
  defaults.filter((check) => check.state === "attention").map((check) => check.label),
  ["Active session registry", "Automation wrapper", "Obsidian CLI", "n8n", "ffmpeg", "whisper-cli", "Whisper model"]
);
assert.equal(defaults.find((check) => check.label === "n8n")?.detail, "Not found at configured path /opt/homebrew/bin/n8n.");
assert.match(defaults.find((check) => check.label === "Python interpreter")?.detail ?? "", /^Wrapper launches python3 as resolved from the desktop app's PATH/);
assert.equal(defaults.find((check) => check.label === "Automation wrapper")?.detail, "9-System/Automation/scripts/vcg_control.py is missing.");

// An unset HOME reproduces the old `${process.env.HOME ?? ""}` template.
const noHome: string[] = [];
buildHealthChecks(context({ homeDirectory: undefined, pathExists: (path) => (noHome.push(path), false) }));
assert.equal(noHome.at(-1), "/.cache/openwhispr/whisper-models/ggml-base.bin");

// Configured overrides are probed instead, and a pinned interpreter is reported as such.
const overridden: string[] = [];
const custom = buildHealthChecks(
  context({
    activeSession: { roomPath: "1-Campaign/Sessions/Session 12", displayName: "Session 12" },
    wrapperPresent: true,
    environment: {
      ...DEFAULT_ENVIRONMENT_SETTINGS,
      pythonPath: "/usr/local/bin/python3",
      ffmpegBinPath: "/usr/bin/ffmpeg",
      whisperModelPath: "/models/ggml-small.bin"
    },
    pathExists: (path) => {
      overridden.push(path);
      return path === "/usr/bin/ffmpeg";
    }
  })
);
assert.ok(overridden.includes("/usr/bin/ffmpeg"));
assert.ok(overridden.includes("/models/ggml-small.bin"));
assert.equal(custom.find((check) => check.label === "ffmpeg")?.state, "pass");
assert.equal(custom.find((check) => check.label === "ffmpeg")?.detail, "Available at /usr/bin/ffmpeg.");
assert.equal(custom.find((check) => check.label === "Python interpreter")?.detail, "Wrapper launches /usr/local/bin/python3.");
assert.equal(custom.find((check) => check.label === "Active session registry")?.detail, "Session 12 · 1-Campaign/Sessions/Session 12");
assert.equal(custom.find((check) => check.label === "Automation wrapper")?.detail, "Fixed-action wrapper present.");
assert.ok(custom.every((check) => ["pass", "attention", "info"].includes(check.state)));

console.log("health-tests PASS default probes, home expansion, configured overrides, and interpreter reporting");
