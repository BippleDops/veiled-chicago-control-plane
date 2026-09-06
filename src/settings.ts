import { ACTION_BY_ID } from "./actions";
import { DEFAULT_ENVIRONMENT_SETTINGS, type EnvironmentSettings } from "./environment";
import { isCanonicalIsoTimestamp, type PrimaryRoute, type RecentActionRecord } from "./navigation";
import { CONTEXT_PROFILES, type ContextProfileId } from "./operating";
import type { StartupSurface } from "./ui-contract";

export interface ControlPlaneSettings extends EnvironmentSettings {
  automationEnabled: boolean;
  autoProfiles: boolean;
  openNotesInNewTab: boolean;
  confirmScriptActions: boolean;
  mapUrl: string;
  scriptTimeoutSeconds: number;
  maxOutputCharacters: number;
  activeSessionRoom: string | null;
  activeSessionName: string | null;
  activeContextProfile: ContextProfileId;
  activeRoute: PrimaryRoute;
  startupSurface: StartupSurface;
  favoriteActionIds: string[];
  recentActions: RecentActionRecord[];
  recentRuns: RunRecord[];
  recentTransactions: TransactionRecord[];
  proposalReplayIds: string[];
}

export interface RunRecord {
  actionId: string;
  title: string;
  ok: boolean;
  timestamp: string;
  durationMs: number;
  output: string;
}

export interface TransactionRecord {
  id: string;
  title: string;
  ok: boolean;
  timestamp: string;
  operationCount: number;
  summary: string;
}

export const DEFAULT_SETTINGS: ControlPlaneSettings = {
  ...DEFAULT_ENVIRONMENT_SETTINGS,
  automationEnabled: false,
  autoProfiles: true,
  openNotesInNewTab: true,
  confirmScriptActions: true,
  mapUrl: "http://127.0.0.1:5173/",
  scriptTimeoutSeconds: 45,
  maxOutputCharacters: 12000,
  activeSessionRoom: null,
  activeSessionName: null,
  activeContextProfile: "session-live",
  activeRoute: "home",
  startupSurface: "control-plane",
  favoriteActionIds: [],
  recentActions: [],
  recentRuns: [],
  recentTransactions: [],
  proposalReplayIds: []
};

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

export function isRunRecord(value: unknown): value is RunRecord {
  const record = asRecord(value);
  return (
    typeof record.actionId === "string" &&
    ACTION_BY_ID.has(record.actionId) &&
    typeof record.title === "string" &&
    typeof record.ok === "boolean" &&
    isCanonicalIsoTimestamp(record.timestamp) &&
    typeof record.durationMs === "number" &&
    Number.isFinite(record.durationMs) &&
    record.durationMs >= 0 &&
    typeof record.output === "string"
  );
}

export function isTransactionRecord(value: unknown): value is TransactionRecord {
  const record = asRecord(value);
  return (
    typeof record.id === "string" &&
    typeof record.title === "string" &&
    typeof record.ok === "boolean" &&
    isCanonicalIsoTimestamp(record.timestamp) &&
    typeof record.operationCount === "number" &&
    Number.isInteger(record.operationCount) &&
    record.operationCount >= 0 &&
    typeof record.summary === "string"
  );
}

export function isContextProfileId(value: unknown): value is ContextProfileId {
  return typeof value === "string" && CONTEXT_PROFILES.some((profile) => profile.id === value);
}
