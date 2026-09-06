import { ENVIRONMENT_TOOL_CHECKS, expandHomePath, isAbsoluteToolPath, type EnvironmentSettings } from "./environment";

export interface HealthCheck {
  label: string;
  state: "pass" | "attention" | "info";
  detail: string;
}

/** Everything the runtime health list needs, supplied by the plugin so the checks stay pure and testable. */
export interface HealthContext {
  readonly activeSession: { readonly roomPath: string; readonly displayName: string } | null;
  readonly activeContextProfile: string;
  readonly wrapperPath: string;
  readonly wrapperPresent: boolean;
  readonly environment: EnvironmentSettings;
  readonly homeDirectory: string | undefined;
  readonly pathExists: (path: string) => boolean;
}

export function buildHealthChecks(context: HealthContext): HealthCheck[] {
  const { activeSession, environment } = context;
  const checks: HealthCheck[] = [
    {
      label: "Active session registry",
      state: activeSession ? "pass" : "attention",
      detail: activeSession
        ? `${activeSession.displayName} · ${activeSession.roomPath}`
        : "Not selected; filename inference remains disabled."
    },
    {
      label: "AI mutation policy",
      state: "info",
      detail: "Plugin mutations are proposal-only; external AI/provider enforcement is not verified."
    },
    {
      label: "Context profile",
      state: "info",
      detail: `${context.activeContextProfile}; guarded configuration, not provider-enforced.`
    },
    {
      label: "Ollama contract",
      state: "info",
      detail: "Expected at 127.0.0.1:11434; this plugin performs no background network probe."
    },
    {
      label: "Automation wrapper",
      state: context.wrapperPresent ? "pass" : "attention",
      detail: context.wrapperPresent ? "Fixed-action wrapper present." : `${context.wrapperPath} is missing.`
    },
    {
      label: "Python interpreter",
      state: "info",
      detail: isAbsoluteToolPath(environment.pythonPath)
        ? `Wrapper launches ${environment.pythonPath}.`
        : `Wrapper launches ${environment.pythonPath} as resolved from the desktop app's PATH; set an absolute path in Settings → Environment to pin it.`
    }
  ];
  for (const { key, label } of ENVIRONMENT_TOOL_CHECKS) {
    const path = environment[key];
    const present = context.pathExists(path);
    checks.push({
      label,
      state: present ? "pass" : "attention",
      detail: present ? `Available at ${path}.` : `Not found at configured path ${path}.`
    });
  }
  const whisperModelPath = expandHomePath(environment.whisperModelPath, context.homeDirectory);
  checks.push({
    label: "Whisper model",
    state: context.pathExists(whisperModelPath) ? "pass" : "attention",
    detail: "Transcription remains receipt-only until a separate reviewed runner is enabled."
  });
  return checks;
}
