import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  DEFAULT_ENVIRONMENT_SETTINGS,
  ENVIRONMENT_SETTING_DEFINITIONS,
  ENVIRONMENT_TOOL_CHECKS,
  expandHomePath,
  isAbsoluteToolPath,
  normalizeEnvironmentSetting,
  normalizeEnvironmentSettings
} from "../src/environment";

// Defaults must reproduce the paths that were compiled in before they became settings.
assert.deepEqual(DEFAULT_ENVIRONMENT_SETTINGS, {
  obsidianBinPath: "/opt/homebrew/bin/obsidian",
  n8nBinPath: "/opt/homebrew/bin/n8n",
  ffmpegBinPath: "/opt/homebrew/bin/ffmpeg",
  whisperBinPath: "/opt/homebrew/bin/whisper-cli",
  whisperModelPath: "~/.cache/openwhispr/whisper-models/ggml-base.bin",
  pythonPath: "python3"
});

// Absent settings (fresh install or pre-1.4.2 data.json) resolve to every default.
assert.deepEqual(normalizeEnvironmentSettings({}), DEFAULT_ENVIRONMENT_SETTINGS);
assert.deepEqual(
  normalizeEnvironmentSettings({ automationEnabled: true, mapUrl: "http://127.0.0.1:5173/" }),
  DEFAULT_ENVIRONMENT_SETTINGS
);

// Invalid values fall back per key instead of poisoning the whole group.
assert.deepEqual(
  normalizeEnvironmentSettings({
    pythonPath: "",
    obsidianBinPath: "   ",
    n8nBinPath: 42,
    ffmpegBinPath: null,
    whisperBinPath: "/usr/local/bin/whisper\u0000-cli",
    whisperModelPath: "/models/\nggml.bin"
  }),
  DEFAULT_ENVIRONMENT_SETTINGS
);

// Valid overrides are trimmed and kept.
assert.equal(normalizeEnvironmentSetting("pythonPath", "  /usr/bin/python3 "), "/usr/bin/python3");
assert.equal(normalizeEnvironmentSetting("whisperModelPath", "~/models/ggml-small.bin"), "~/models/ggml-small.bin");
assert.deepEqual(normalizeEnvironmentSettings({ pythonPath: "/opt/python/bin/python3.12", n8nBinPath: "/usr/local/bin/n8n" }), {
  ...DEFAULT_ENVIRONMENT_SETTINGS,
  pythonPath: "/opt/python/bin/python3.12",
  n8nBinPath: "/usr/local/bin/n8n"
});

// Home expansion reproduces the previous `${process.env.HOME ?? ""}` template exactly.
assert.equal(expandHomePath("~/.cache/openwhispr/whisper-models/ggml-base.bin", "/Users/dm"), "/Users/dm/.cache/openwhispr/whisper-models/ggml-base.bin");
assert.equal(expandHomePath("~/.cache/openwhispr/whisper-models/ggml-base.bin", undefined), "/.cache/openwhispr/whisper-models/ggml-base.bin");
assert.equal(expandHomePath("~", "/Users/dm"), "/Users/dm");
assert.equal(expandHomePath("/opt/models/ggml.bin", "/Users/dm"), "/opt/models/ggml.bin");
assert.equal(expandHomePath("~user/models", "/Users/dm"), "~user/models");

assert.equal(isAbsoluteToolPath("/usr/bin/python3"), true);
assert.equal(isAbsoluteToolPath("C:\\Python312\\python.exe"), true);
assert.equal(isAbsoluteToolPath("python3"), false);
assert.equal(isAbsoluteToolPath("bin/python3"), false);

// Every setting is exposed once in the settings tab, and every tool check maps to a setting.
const definedKeys = ENVIRONMENT_SETTING_DEFINITIONS.map((definition) => definition.key);
assert.deepEqual([...definedKeys].sort(), Object.keys(DEFAULT_ENVIRONMENT_SETTINGS).sort());
assert.equal(new Set(definedKeys).size, definedKeys.length);
for (const check of ENVIRONMENT_TOOL_CHECKS) assert.ok(definedKeys.includes(check.key), `${check.key} has no setting`);

// The plugin must consume the settings instead of compiled literals.
const mainSource = readFileSync("src/main.ts", "utf8");
const healthSource = readFileSync("src/health.ts", "utf8");
for (const [file, source] of [["src/main.ts", mainSource], ["src/health.ts", healthSource]] as const) {
  assert.doesNotMatch(source, /\/opt\/homebrew/, `${file}: tool paths must come from environment settings`);
  assert.doesNotMatch(source, /openwhispr/, `${file}: the whisper model path must come from environment settings`);
}
assert.doesNotMatch(mainSource, /execFile\(\s*"python3"/, "the wrapper interpreter must come from environment settings");
assert.match(mainSource, /execFile\(\s*this\.settings\.pythonPath,/);
assert.match(mainSource, /normalizeEnvironmentSettings\(saved\)/);
assert.match(mainSource, /environment: this\.settings,/);
assert.match(healthSource, /ENVIRONMENT_TOOL_CHECKS/);
assert.match(readFileSync("src/settings-tab.ts", "utf8"), /ENVIRONMENT_SETTING_DEFINITIONS/);

console.log("environment-tests PASS compiled defaults, per-key fallback, home expansion, and settings wiring");
