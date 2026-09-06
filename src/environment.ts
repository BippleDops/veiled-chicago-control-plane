/**
 * Host-specific tool locations used by the runtime health checks and the
 * companion-wrapper launcher. Defaults reproduce the paths that were compiled
 * in before they became settings, so an absent or invalid setting keeps the
 * previous behaviour.
 */
export interface EnvironmentSettings {
  obsidianBinPath: string;
  n8nBinPath: string;
  ffmpegBinPath: string;
  whisperBinPath: string;
  whisperModelPath: string;
  pythonPath: string;
}

export type EnvironmentSettingKey = keyof EnvironmentSettings;

export const DEFAULT_ENVIRONMENT_SETTINGS: Readonly<EnvironmentSettings> = {
  obsidianBinPath: "/opt/homebrew/bin/obsidian",
  n8nBinPath: "/opt/homebrew/bin/n8n",
  ffmpegBinPath: "/opt/homebrew/bin/ffmpeg",
  whisperBinPath: "/opt/homebrew/bin/whisper-cli",
  whisperModelPath: "~/.cache/openwhispr/whisper-models/ggml-base.bin",
  pythonPath: "python3"
};

export interface EnvironmentSettingDefinition {
  readonly key: EnvironmentSettingKey;
  readonly name: string;
  readonly description: string;
}

export const ENVIRONMENT_SETTING_DEFINITIONS: readonly EnvironmentSettingDefinition[] = [
  {
    key: "pythonPath",
    name: "Python interpreter",
    description:
      "Executable used to launch the companion wrapper with exact action IDs. A bare name is resolved from the desktop app's PATH; an absolute path avoids that lookup."
  },
  {
    key: "obsidianBinPath",
    name: "Obsidian CLI path",
    description: "Display-only health check; nothing is executed."
  },
  {
    key: "n8nBinPath",
    name: "n8n path",
    description: "Display-only health check; nothing is executed."
  },
  {
    key: "ffmpegBinPath",
    name: "ffmpeg path",
    description: "Display-only health check; nothing is executed."
  },
  {
    key: "whisperBinPath",
    name: "whisper-cli path",
    description: "Display-only health check; nothing is executed."
  },
  {
    key: "whisperModelPath",
    name: "Whisper model path",
    description: "Display-only health check. A leading ~ expands to the home directory."
  }
];

/** Health-check rows that probe an executable path, in display order. */
export const ENVIRONMENT_TOOL_CHECKS: readonly { readonly key: EnvironmentSettingKey; readonly label: string }[] = [
  { key: "obsidianBinPath", label: "Obsidian CLI" },
  { key: "n8nBinPath", label: "n8n" },
  { key: "ffmpegBinPath", label: "ffmpeg" },
  { key: "whisperBinPath", label: "whisper-cli" }
];

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

/** Returns the trimmed value when it is a usable path token, otherwise the compiled default. */
export function normalizeEnvironmentSetting(key: EnvironmentSettingKey, value: unknown): string {
  if (typeof value !== "string") return DEFAULT_ENVIRONMENT_SETTINGS[key];
  const trimmed = value.trim();
  if (!trimmed || CONTROL_CHARACTERS.test(trimmed)) return DEFAULT_ENVIRONMENT_SETTINGS[key];
  return trimmed;
}

export function normalizeEnvironmentSettings(saved: Record<string, unknown>): EnvironmentSettings {
  return {
    obsidianBinPath: normalizeEnvironmentSetting("obsidianBinPath", saved.obsidianBinPath),
    n8nBinPath: normalizeEnvironmentSetting("n8nBinPath", saved.n8nBinPath),
    ffmpegBinPath: normalizeEnvironmentSetting("ffmpegBinPath", saved.ffmpegBinPath),
    whisperBinPath: normalizeEnvironmentSetting("whisperBinPath", saved.whisperBinPath),
    whisperModelPath: normalizeEnvironmentSetting("whisperModelPath", saved.whisperModelPath),
    pythonPath: normalizeEnvironmentSetting("pythonPath", saved.pythonPath)
  };
}

/**
 * Expands a leading `~` to the supplied home directory. An undefined home
 * expands to the empty string, matching the previous `${process.env.HOME ?? ""}`
 * template behaviour.
 */
export function expandHomePath(path: string, home: string | undefined): string {
  if (path === "~") return home ?? "";
  if (path.startsWith("~/")) return `${home ?? ""}${path.slice(1)}`;
  return path;
}

export function isAbsoluteToolPath(path: string): boolean {
  return path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(path) || path.startsWith("\\\\");
}
