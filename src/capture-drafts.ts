import { randomUUID } from "node:crypto";
import { sha256Hex } from "./evidence-ledger";
import type { WorkflowField, WorkflowValues } from "./workflow-ui";

export const CAPTURE_DRAFT_LIMITS = { count: 10, characters: 65_536, totalCharacters: 262_144, ageMs: 30 * 86_400_000 } as const;
export const CAPTURE_KINDS = ["quick", "event", "declaration", "selection", "table-state", "table-fact", "open-question", "ruling", "integration-failure"] as const;
export type CaptureKind = typeof CAPTURE_KINDS[number];
export interface CaptureScope {
  readonly vault: string;
  readonly roomPath: string | null;
  readonly displayName: string | null;
}
export interface CaptureDraft {
  readonly version: 1;
  readonly occurrenceId: string;
  readonly kind: CaptureKind;
  readonly scope: CaptureScope;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly submittedAt: string | null;
  readonly evidenceFingerprint?: string;
  readonly values: WorkflowValues;
}

export function newCaptureDraft(kind: CaptureKind, scope: CaptureScope, values: WorkflowValues, now = new Date().toISOString()): CaptureDraft {
  return { version: 1, occurrenceId: randomUUID(), kind, scope: { ...scope }, createdAt: now, updatedAt: now, submittedAt: null, values: { ...values } };
}

function canonicalTime(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}

export function readCaptureDrafts(value: unknown): CaptureDraft[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > CAPTURE_DRAFT_LIMITS.count || JSON.stringify(value).length > CAPTURE_DRAFT_LIMITS.totalCharacters) {
    throw new Error("Local capture drafts exceed their storage limit; preserve plugin state before repairing it.");
  }
  const ids = new Set<string>();
  for (const draft of value) {
    if (!draft || draft.version !== 1 || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(draft.occurrenceId) || ids.has(draft.occurrenceId) ||
      !CAPTURE_KINDS.includes(draft.kind) || !canonicalTime(draft.createdAt) || !canonicalTime(draft.updatedAt) ||
      (draft.submittedAt !== null && !canonicalTime(draft.submittedAt)) ||
      (draft.evidenceFingerprint !== undefined && (typeof draft.evidenceFingerprint !== "string" || !/^[0-9a-f]{64}$/.test(draft.evidenceFingerprint) || draft.submittedAt === null)) ||
      !draft.scope || !/^[0-9a-f]{64}$/.test(draft.scope.vault) ||
      ![draft.scope.roomPath, draft.scope.displayName].every((part) => part === null || (typeof part === "string" && part.length <= 1024)) ||
      ((draft.scope.roomPath === null) !== (draft.scope.displayName === null)) ||
      !draft.values || Array.isArray(draft.values) || typeof draft.values !== "object" || Object.keys(draft.values).length > 16 ||
      Object.entries(draft.values).some(([key, field]) => !/^[a-zA-Z][a-zA-Z0-9]*$/.test(key) || (typeof field !== "string" && typeof field !== "boolean")) ||
      JSON.stringify(draft).length > CAPTURE_DRAFT_LIMITS.characters) {
      throw new Error("Local capture draft is invalid; preserve plugin state before repairing it.");
    }
    ids.add(draft.occurrenceId);
  }
  return structuredClone(value) as CaptureDraft[];
}

export function captureDraftBlock(draft: CaptureDraft, scope: CaptureScope, now = Date.now()): string | null {
  if (draft.scope.vault !== scope.vault) return "This draft belongs to a different vault. Recovery and submission are blocked.";
  if (draft.scope.roomPath !== scope.roomPath || draft.scope.displayName !== scope.displayName) {
    return `This draft belongs to ${draft.scope.displayName ?? "the operations inbox"}. Select that original session before recovering it.`;
  }
  if (now - Date.parse(draft.updatedAt) > CAPTURE_DRAFT_LIMITS.ageMs || Date.parse(draft.createdAt) > now + 60_000) {
    return "This draft is stale (over 30 days) or has a future timestamp. Copy its original text and explicitly discard it before starting a new capture.";
  }
  return null;
}

export function captureDraftFieldsBlock(draft: CaptureDraft, fields: readonly WorkflowField[]): string | null {
  if (Object.keys(draft.values).length !== fields.length || fields.some((field) => {
    const value = draft.values[field.id];
    return typeof value !== (field.type === "toggle" ? "boolean" : "string") ||
      (field.type === "select" && !Object.prototype.hasOwnProperty.call(field.options, String(value)));
  })) return "This form's fields have changed. Copy the saved input and explicitly discard it before starting a new capture.";
  return null;
}

export function updateCaptureDraft(draft: CaptureDraft, values: WorkflowValues, submit = false, now = new Date().toISOString()): CaptureDraft {
  if (draft.submittedAt !== null && JSON.stringify(values) !== JSON.stringify(draft.values)) {
    throw new Error("This capture has already been attempted. Retry the unchanged capture, or explicitly discard it and start a new event.");
  }
  const next = { ...draft, values: { ...values }, updatedAt: now, submittedAt: draft.submittedAt ?? (submit ? now : null) };
  readCaptureDrafts([next]);
  return next;
}

export function storeCaptureDraft(drafts: readonly CaptureDraft[], draft: CaptureDraft): CaptureDraft[] {
  return readCaptureDrafts([...drafts.filter((entry) => entry.occurrenceId !== draft.occurrenceId), draft]);
}

export function captureProposalId(draft: CaptureDraft): string {
  return `vc4-capture-${sha256Hex(draft.occurrenceId).slice(0, 24)}`;
}
