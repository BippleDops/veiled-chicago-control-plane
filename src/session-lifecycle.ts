import { createHash } from "node:crypto";

export const SESSION_PHASES = [
  "idle",
  "selected",
  "preflight",
  "ready",
  "live",
  "paused",
  "closeout",
  "reviewed",
  "closed"
] as const;

export type SessionPhase = (typeof SESSION_PHASES)[number];

export const LEGAL_SESSION_TRANSITIONS: Readonly<Record<SessionPhase, readonly SessionPhase[]>> = {
  idle: ["selected"],
  selected: ["preflight"],
  preflight: ["ready"],
  ready: ["live"],
  live: ["paused", "closeout"],
  paused: ["live", "closeout"],
  closeout: ["reviewed"],
  reviewed: ["closed"],
  closed: []
};

export const LIFECYCLE_GENESIS_HASH = "0".repeat(64);

const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const SAFE_IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,191}$/;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/;

export type SelectionAuthorityMode = "player-declaration" | "dm-selection-live-handoff";
export type SelectionReviewStatus = "pending" | "approved" | "rejected" | "conflicted" | "stale" | "superseded";

/**
 * A boundary value supplied by the evidence/review owner. The lifecycle core
 * checks it but never manufactures evidence or chooses a campaign direction.
 */
export interface SelectionAuthorization {
  reviewId: string;
  sessionId: string;
  authorityMode: SelectionAuthorityMode;
  reviewStatus: SelectionReviewStatus;
  isFresh: boolean;
  approvedSelectionCount: number;
  conflictCount: number;
  sourceOriginVerified: boolean;
  sourceSnapshotHash: string;
  currentSourceHash: string;
}

export interface OperatorCheckpoint {
  readonly roomPath: string;
  readonly sourcePath: string;
  readonly sourceHash: string;
  readonly situation: string;
  readonly openQuestions: string;
}

export interface LifecycleEvent {
  schemaVersion: 1;
  recordKind: "lifecycle";
  id: string;
  sessionId: string;
  from: SessionPhase;
  to: SessionPhase;
  selectionReviewId?: string;
  sourceHashes: Record<string, string>;
  checkpoint?: OperatorCheckpoint;
  actor: string;
  timestamp: string;
  receiptId: string;
  previousEventHash: string;
  eventHash: string;
}

export interface SessionLifecycleState {
  sessionId: string;
  phase: SessionPhase;
  selectionReviewId?: string;
  lastEventId: string;
  lastEventHash: string;
}

export interface LifecycleLedgerState {
  events: readonly LifecycleEvent[];
  sessions: readonly SessionLifecycleState[];
  activeSession: SessionLifecycleState | null;
  headHash: string;
}

export type LifecycleFailureCode =
  | "active-room-mismatch"
  | "broken-chain"
  | "duplicate-event"
  | "illegal-transition"
  | "invalid-event"
  | "invalid-request"
  | "malformed-jsonl"
  | "selection-conflict"
  | "selection-missing"
  | "selection-not-approved"
  | "selection-origin-unverified"
  | "selection-source-changed"
  | "selection-stale"
  | "selection-session-mismatch"
  | "split-active-sessions"
  | "unterminated-jsonl";

export interface LifecycleFailure {
  ok: false;
  canMutate: false;
  code: LifecycleFailureCode;
  message: string;
  line?: number;
}

export interface LifecycleSuccess {
  ok: true;
  canMutate: true;
  state: LifecycleLedgerState;
}

export type LifecycleStateResult = LifecycleSuccess | LifecycleFailure;

export interface LifecycleTransitionRequest {
  sessionId: string;
  to: SessionPhase;
  actor: string;
  timestamp: string;
  sourceHashes?: Readonly<Record<string, string>>;
  checkpoint?: OperatorCheckpoint;
  selection?: SelectionAuthorization;
}

export type LifecycleTransitionResult =
  | {
      ok: true;
      status: "applied";
      appended: true;
      event: LifecycleEvent;
      state: LifecycleLedgerState;
    }
  | {
      ok: true;
      status: "unchanged";
      appended: false;
      event: null;
      state: LifecycleLedgerState;
    }
  | (LifecycleFailure & {
      status: "blocked";
      appended: false;
      event: null;
    });

export interface RestartState {
  sessionId: string;
  phase: Exclude<SessionPhase, "idle" | "closed">;
  selectionReviewId?: string;
  lastEventId: string;
  lastEventHash: string;
}

export type LifecycleRestartResult =
  | (LifecycleSuccess & { restart: RestartState | null })
  | LifecycleFailure;

class LifecycleCoreError extends Error {
  constructor(
    readonly code: LifecycleFailureCode,
    message: string,
    readonly line?: number
  ) {
    super(message);
    this.name = "LifecycleCoreError";
  }
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "boolean" || typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("Canonical JSON cannot contain a non-finite number.");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  if (isPlainRecord(value)) {
    const fields = Object.keys(value)
      .sort(compareText)
      .map((key) => {
        const field = value[key];
        if (field === undefined) throw new TypeError(`Canonical JSON field ${key} cannot be undefined.`);
        return `${JSON.stringify(key)}:${canonicalJson(field)}`;
      });
    return `{${fields.join(",")}}`;
  }
  throw new TypeError("Canonical JSON accepts only JSON-compatible values.");
}

function normalizedText(value: unknown, label: string, maximumLength = 512): string {
  if (typeof value !== "string") throw new TypeError(`${label} must be a string.`);
  const normalized = value.trim();
  if (!normalized) throw new TypeError(`${label} cannot be empty.`);
  if (normalized !== value) throw new TypeError(`${label} cannot have leading or trailing whitespace.`);
  if (normalized.length > maximumLength) throw new TypeError(`${label} exceeds ${maximumLength} characters.`);
  if (CONTROL_CHARACTER_PATTERN.test(normalized)) throw new TypeError(`${label} cannot contain control characters.`);
  return normalized;
}

function normalizedIdentifier(value: unknown, label: string): string {
  const normalized = normalizedText(value, label, 192);
  if (!SAFE_IDENTIFIER_PATTERN.test(normalized)) {
    throw new TypeError(`${label} must be a stable identifier containing only letters, digits, dot, underscore, colon, or dash.`);
  }
  return normalized;
}

function normalizedHash(value: unknown, label: string): string {
  if (typeof value !== "string" || !SHA256_PATTERN.test(value)) {
    throw new TypeError(`${label} must be a 64-character lowercase SHA-256 hash.`);
  }
  return value;
}

function normalizedTimestamp(value: unknown, label: string): string {
  if (typeof value !== "string") throw new TypeError(`${label} must be a canonical UTC timestamp.`);
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString() !== value) {
    throw new TypeError(`${label} must use canonical ISO-8601 UTC milliseconds.`);
  }
  return value;
}

function isSessionPhase(value: unknown): value is SessionPhase {
  return typeof value === "string" && (SESSION_PHASES as readonly string[]).includes(value);
}

function normalizeSourceHashes(sourceHashes: unknown): Record<string, string> {
  if (!isPlainRecord(sourceHashes)) throw new TypeError("sourceHashes must be an object.");
  const normalized: Record<string, string> = {};
  for (const key of Object.keys(sourceHashes).sort(compareText)) {
    const normalizedKey = normalizedText(key, "source hash key", 1024);
    normalized[normalizedKey] = normalizedHash(sourceHashes[key], `source hash ${normalizedKey}`);
  }
  return normalized;
}

function validateOperatorCheckpoint(value: unknown, to: SessionPhase, sourceHashes: Readonly<Record<string, string>>): OperatorCheckpoint {
  if (to !== "paused" || !isPlainRecord(value)) throw new TypeError("An operator checkpoint belongs only to a paused event.");
  const keys = ["roomPath", "sourcePath", "sourceHash", "situation", "openQuestions"];
  if (Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) throw new TypeError("Operator checkpoint fields are invalid.");
  const roomPath = normalizeVaultTargetPath(value.roomPath, "checkpoint room");
  const sourcePath = normalizeVaultTargetPath(value.sourcePath, "checkpoint source");
  if (!roomPath.startsWith("1-Campaign/Sessions/") || !sourcePath.startsWith(`${roomPath}/`)) throw new TypeError("Checkpoint source must be inside its session room.");
  const sourceHash = normalizedHash(value.sourceHash, "checkpoint source hash");
  if (sourceHashes[sourcePath] !== sourceHash) throw new TypeError("Checkpoint source hash does not match lifecycle provenance.");
  const text = (field: string): string => {
    const input = value[field];
    if (typeof input !== "string" || input.length > 4_096 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(input)) throw new TypeError(`Checkpoint ${field} must be text of at most 4096 characters.`);
    return input;
  };
  const situation = text("situation");
  const openQuestions = text("openQuestions");
  if (!situation.trim() && !openQuestions.trim()) throw new TypeError("Empty checkpoint should be omitted.");
  return { roomPath, sourcePath, sourceHash, situation, openQuestions };
}

export function latestPauseCheckpoint(events: readonly LifecycleEvent[], sessionId: string): LifecycleEvent | null {
  const validated = validateLifecycleEvents(events);
  if (!validated.ok) throw new TypeError(validated.message);
  return [...validated.state.events].reverse().find((event) => event.sessionId === sessionId && event.to === "paused") ?? null;
}

function eventIdentity(input: {
  sessionId: string;
  from: SessionPhase;
  to: SessionPhase;
  selectionReviewId?: string;
  sourceHashes: Record<string, string>;
  checkpoint?: OperatorCheckpoint;
  actor: string;
  previousEventHash: string;
}): Record<string, unknown> {
  return {
    schemaVersion: 1,
    recordKind: "lifecycle",
    sessionId: input.sessionId,
    from: input.from,
    to: input.to,
    selectionReviewId: input.selectionReviewId ?? null,
    sourceHashes: input.sourceHashes,
    ...(input.checkpoint === undefined ? {} : { checkpoint: input.checkpoint }),
    actor: input.actor,
    previousEventHash: input.previousEventHash
  };
}

function eventHashPayload(event: Omit<LifecycleEvent, "eventHash">): Record<string, unknown> {
  return {
    schemaVersion: event.schemaVersion,
    recordKind: event.recordKind,
    id: event.id,
    sessionId: event.sessionId,
    from: event.from,
    to: event.to,
    ...(event.selectionReviewId ? { selectionReviewId: event.selectionReviewId } : {}),
    sourceHashes: event.sourceHashes,
    ...(event.checkpoint === undefined ? {} : { checkpoint: event.checkpoint }),
    actor: event.actor,
    timestamp: event.timestamp,
    receiptId: event.receiptId,
    previousEventHash: event.previousEventHash
  };
}

export function isLegalSessionTransition(from: SessionPhase, to: SessionPhase): boolean {
  return LEGAL_SESSION_TRANSITIONS[from].includes(to);
}

export function createLifecycleEvent(input: {
  sessionId: string;
  from: SessionPhase;
  to: SessionPhase;
  selectionReviewId?: string;
  sourceHashes?: Readonly<Record<string, string>>;
  checkpoint?: OperatorCheckpoint;
  actor: string;
  timestamp: string;
  previousEventHash: string;
}): LifecycleEvent {
  const sessionId = normalizedIdentifier(input.sessionId, "sessionId");
  if (!isSessionPhase(input.from) || !isSessionPhase(input.to)) throw new TypeError("Lifecycle phase is invalid.");
  if (!isLegalSessionTransition(input.from, input.to)) {
    throw new TypeError(`Illegal lifecycle transition ${input.from} -> ${input.to}.`);
  }
  const selectionReviewId = input.selectionReviewId
    ? normalizedIdentifier(input.selectionReviewId, "selectionReviewId")
    : undefined;
  if (input.from === "idle" && input.to === "selected" && !selectionReviewId) {
    throw new TypeError("idle -> selected requires an approved selectionReviewId.");
  }
  const sourceHashes = normalizeSourceHashes(input.sourceHashes ?? {});
  const checkpoint = input.checkpoint === undefined ? undefined : validateOperatorCheckpoint(input.checkpoint, input.to, sourceHashes);
  const actor = normalizedText(input.actor, "actor", 256);
  const timestamp = normalizedTimestamp(input.timestamp, "timestamp");
  const previousEventHash = normalizedHash(input.previousEventHash, "previousEventHash");
  const identity = eventIdentity({
    sessionId,
    from: input.from,
    to: input.to,
    selectionReviewId,
    sourceHashes,
    ...(checkpoint === undefined ? {} : { checkpoint }),
    actor,
    previousEventHash
  });
  const id = `vc4-lifecycle-${sha256(canonicalJson(identity)).slice(0, 24)}`;
  const receiptId = `vc4-receipt-${sha256(`lifecycle-receipt:${id}`).slice(0, 24)}`;
  const withoutHash: Omit<LifecycleEvent, "eventHash"> = {
    schemaVersion: 1,
    recordKind: "lifecycle",
    id,
    sessionId,
    from: input.from,
    to: input.to,
    ...(selectionReviewId ? { selectionReviewId } : {}),
    sourceHashes,
    ...(checkpoint === undefined ? {} : { checkpoint }),
    actor,
    timestamp,
    receiptId,
    previousEventHash
  };
  return { ...withoutHash, eventHash: sha256(canonicalJson(eventHashPayload(withoutHash))) };
}

function validateExactEventKeys(record: Record<string, unknown>): void {
  const required = new Set([
    "schemaVersion",
    "recordKind",
    "id",
    "sessionId",
    "from",
    "to",
    "sourceHashes",
    "actor",
    "timestamp",
    "receiptId",
    "previousEventHash",
    "eventHash"
  ]);
  const allowed = new Set([...required, "selectionReviewId", "checkpoint"]);
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) throw new TypeError(`Lifecycle event contains unsupported field ${key}.`);
  }
  for (const key of required) {
    if (!Object.hasOwn(record, key)) throw new TypeError(`Lifecycle event is missing field ${key}.`);
  }
}

function validateLifecycleEvent(value: unknown): LifecycleEvent {
  if (!isPlainRecord(value)) throw new TypeError("Lifecycle event must be an object.");
  validateExactEventKeys(value);
  if (value.schemaVersion !== 1 || value.recordKind !== "lifecycle") {
    throw new TypeError("Lifecycle event schemaVersion or recordKind is invalid.");
  }
  if (!isSessionPhase(value.from) || !isSessionPhase(value.to)) throw new TypeError("Lifecycle event phase is invalid.");
  const expected = createLifecycleEvent({
    sessionId: normalizedIdentifier(value.sessionId, "sessionId"),
    from: value.from,
    to: value.to,
    ...(value.selectionReviewId !== undefined
      ? { selectionReviewId: normalizedIdentifier(value.selectionReviewId, "selectionReviewId") }
      : {}),
    sourceHashes: normalizeSourceHashes(value.sourceHashes),
    ...(Object.hasOwn(value, "checkpoint") ? { checkpoint: validateOperatorCheckpoint(value.checkpoint, value.to, normalizeSourceHashes(value.sourceHashes)) } : {}),
    actor: normalizedText(value.actor, "actor", 256),
    timestamp: normalizedTimestamp(value.timestamp, "timestamp"),
    previousEventHash: normalizedHash(value.previousEventHash, "previousEventHash")
  });
  if (value.id !== expected.id) throw new TypeError("Lifecycle event ID does not match its deterministic identity.");
  if (value.receiptId !== expected.receiptId) throw new TypeError("Lifecycle receipt ID does not match its event.");
  if (value.eventHash !== expected.eventHash) throw new TypeError("Lifecycle event hash does not match its content.");
  return expected;
}

function failure(
  code: LifecycleFailureCode,
  message: string,
  line?: number
): LifecycleFailure {
  return { ok: false, canMutate: false, code, message, ...(line === undefined ? {} : { line }) };
}

function failureFrom(error: unknown, fallbackLine?: number): LifecycleFailure {
  if (error instanceof LifecycleCoreError) return failure(error.code, error.message, error.line ?? fallbackLine);
  return failure(
    "invalid-event",
    error instanceof Error ? error.message : "Lifecycle validation failed.",
    fallbackLine
  );
}

function deriveLifecycleState(events: readonly unknown[]): LifecycleLedgerState {
  const normalizedEvents: LifecycleEvent[] = [];
  const bySession = new Map<string, SessionLifecycleState>();
  const eventIds = new Set<string>();
  const receiptIds = new Set<string>();
  const eventHashes = new Set<string>();
  let headHash = LIFECYCLE_GENESIS_HASH;

  events.forEach((rawEvent, index) => {
    const line = index + 1;
    let event: LifecycleEvent;
    try {
      event = validateLifecycleEvent(rawEvent);
    } catch (error) {
      throw new LifecycleCoreError(
        "invalid-event",
        error instanceof Error ? error.message : "Lifecycle event is invalid.",
        line
      );
    }
    if (event.previousEventHash !== headHash) {
      throw new LifecycleCoreError("broken-chain", `Lifecycle hash chain breaks at event ${event.id}.`, line);
    }
    if (eventIds.has(event.id) || receiptIds.has(event.receiptId) || eventHashes.has(event.eventHash)) {
      throw new LifecycleCoreError("duplicate-event", `Lifecycle event ${event.id} is duplicated.`, line);
    }

    const prior = bySession.get(event.sessionId);
    const currentPhase = prior?.phase ?? "idle";
    if (event.from !== currentPhase || !isLegalSessionTransition(event.from, event.to)) {
      throw new LifecycleCoreError(
        "illegal-transition",
        `Lifecycle event ${event.id} requests ${event.from} -> ${event.to} while ${event.sessionId} is ${currentPhase}.`,
        line
      );
    }
    if (event.from === "idle" && event.to === "selected" && !event.selectionReviewId) {
      throw new LifecycleCoreError("selection-missing", `Lifecycle event ${event.id} has no selection review.`, line);
    }
    if (prior?.selectionReviewId && event.selectionReviewId && prior.selectionReviewId !== event.selectionReviewId) {
      throw new LifecycleCoreError(
        "selection-conflict",
        `Lifecycle event ${event.id} changes the session selection review.`,
        line
      );
    }

    const nextState: SessionLifecycleState = {
      sessionId: event.sessionId,
      phase: event.to,
      ...(event.selectionReviewId || prior?.selectionReviewId
        ? { selectionReviewId: event.selectionReviewId ?? prior?.selectionReviewId }
        : {}),
      lastEventId: event.id,
      lastEventHash: event.eventHash
    };
    bySession.set(event.sessionId, nextState);
    const activeSessions = [...bySession.values()].filter(
      (state) => state.phase !== "idle" && state.phase !== "closed"
    );
    if (activeSessions.length > 1) {
      throw new LifecycleCoreError(
        "split-active-sessions",
        `Lifecycle ledger contains multiple active sessions: ${activeSessions
          .map((state) => state.sessionId)
          .sort(compareText)
          .join(", ")}.`,
        line
      );
    }

    eventIds.add(event.id);
    receiptIds.add(event.receiptId);
    eventHashes.add(event.eventHash);
    normalizedEvents.push(event);
    headHash = event.eventHash;
  });

  const sessions = [...bySession.values()].sort((left, right) => compareText(left.sessionId, right.sessionId));
  const activeSession = sessions.find((state) => state.phase !== "idle" && state.phase !== "closed") ?? null;
  return { events: normalizedEvents, sessions, activeSession, headHash };
}

export function validateLifecycleEvents(events: readonly LifecycleEvent[]): LifecycleStateResult {
  try {
    return { ok: true, canMutate: true, state: deriveLifecycleState(events) };
  } catch (error) {
    return failureFrom(error);
  }
}

export function parseLifecycleJsonl(jsonl: string): LifecycleStateResult {
  if (typeof jsonl !== "string") return failure("malformed-jsonl", "Lifecycle JSONL must be a string.");
  if (!jsonl) return { ok: true, canMutate: true, state: deriveLifecycleState([]) };
  if (!jsonl.endsWith("\n")) {
    return failure(
      "unterminated-jsonl",
      "Lifecycle JSONL must end with a newline; the last event may be partially written.",
      jsonl.split("\n").length
    );
  }

  const lines = jsonl.slice(0, -1).split("\n");
  const records: unknown[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line) return failure("malformed-jsonl", "Lifecycle JSONL cannot contain blank records.", index + 1);
    try {
      records.push(JSON.parse(line));
    } catch {
      return failure("malformed-jsonl", "Lifecycle JSONL contains invalid JSON.", index + 1);
    }
  }
  try {
    return { ok: true, canMutate: true, state: deriveLifecycleState(records) };
  } catch (error) {
    return failureFrom(error);
  }
}

export function serializeLifecycleEvents(events: readonly LifecycleEvent[]): string {
  const validated = validateLifecycleEvents(events);
  if (!validated.ok) throw new LifecycleCoreError(validated.code, validated.message, validated.line);
  return validated.state.events.map((event) => canonicalJson(event)).join("\n") + (events.length > 0 ? "\n" : "");
}

function validateSelectionAuthorization(
  selection: SelectionAuthorization | undefined,
  sessionId: string
): SelectionAuthorization | LifecycleFailure {
  if (!selection) return failure("selection-missing", "Prepare Session requires one fresh approved selection review.");
  let reviewId: string;
  let selectedSessionId: string;
  try {
    reviewId = normalizedIdentifier(selection.reviewId, "selection review ID");
    selectedSessionId = normalizedIdentifier(selection.sessionId, "selection session ID");
    normalizedHash(selection.sourceSnapshotHash, "selection source snapshot hash");
    normalizedHash(selection.currentSourceHash, "selection current source hash");
  } catch (error) {
    return failure("invalid-request", error instanceof Error ? error.message : "Selection authorization is invalid.");
  }
  if (selectedSessionId !== sessionId) {
    return failure(
      "selection-session-mismatch",
      `Selection review ${reviewId} belongs to ${selectedSessionId}, not ${sessionId}.`
    );
  }
  if (selection.authorityMode !== "player-declaration" && selection.authorityMode !== "dm-selection-live-handoff") {
    return failure("invalid-request", "Selection authority mode is invalid or mixed.");
  }
  if (selection.reviewStatus !== "approved") {
    return failure("selection-not-approved", `Selection review ${reviewId} is not approved.`);
  }
  if (!selection.isFresh) return failure("selection-stale", `Selection review ${reviewId} is stale and requires re-review.`);
  if (!Number.isInteger(selection.approvedSelectionCount) || selection.approvedSelectionCount !== 1) {
    return failure("selection-conflict", "Exactly one approved selection is required for a session.");
  }
  if (!Number.isInteger(selection.conflictCount) || selection.conflictCount !== 0) {
    return failure("selection-conflict", `Selection review ${reviewId} has unresolved conflicts.`);
  }
  if (!selection.sourceOriginVerified) {
    return failure("selection-origin-unverified", `Selection review ${reviewId} has an unverified runtime or path origin.`);
  }
  if (selection.sourceSnapshotHash !== selection.currentSourceHash) {
    return failure(
      "selection-source-changed",
      `Selection review ${reviewId} changed at its source and requires re-review.`
    );
  }
  return selection;
}

export function transitionSession(
  events: readonly LifecycleEvent[],
  request: LifecycleTransitionRequest
): LifecycleTransitionResult {
  const current = validateLifecycleEvents(events);
  if (!current.ok) return { ...current, status: "blocked", appended: false, event: null };

  let sessionId: string;
  let actor: string;
  let timestamp: string;
  let sourceHashes: Record<string, string>;
  try {
    sessionId = normalizedIdentifier(request.sessionId, "sessionId");
    actor = normalizedText(request.actor, "actor", 256);
    timestamp = normalizedTimestamp(request.timestamp, "timestamp");
    sourceHashes = normalizeSourceHashes(request.sourceHashes ?? {});
    if (!isSessionPhase(request.to)) throw new TypeError("Requested lifecycle phase is invalid.");
  } catch (error) {
    const blocked = failure("invalid-request", error instanceof Error ? error.message : "Transition request is invalid.");
    return { ...blocked, status: "blocked", appended: false, event: null };
  }

  const prior = current.state.sessions.find((state) => state.sessionId === sessionId);
  const from = prior?.phase ?? "idle";
  if (request.to === from) {
    return { ok: true, status: "unchanged", appended: false, event: null, state: current.state };
  }
  if (!isLegalSessionTransition(from, request.to)) {
    const blocked = failure(
      "illegal-transition",
      `Cannot transition ${sessionId} from ${from} to ${request.to}. Allowed: ${
        LEGAL_SESSION_TRANSITIONS[from].join(", ") || "none"
      }.`
    );
    return { ...blocked, status: "blocked", appended: false, event: null };
  }

  let selectionReviewId = prior?.selectionReviewId;
  if (from === "idle" && request.to === "selected") {
    const selection = validateSelectionAuthorization(request.selection, sessionId);
    if ("ok" in selection) return { ...selection, status: "blocked", appended: false, event: null };
    selectionReviewId = selection.reviewId;
    const selectionSourceKey = `selection:${selection.reviewId}`;
    if (sourceHashes[selectionSourceKey] && sourceHashes[selectionSourceKey] !== selection.sourceSnapshotHash) {
      const blocked = failure(
        "selection-source-changed",
        `Transition source hash for selection review ${selection.reviewId} conflicts with the reviewed snapshot.`
      );
      return { ...blocked, status: "blocked", appended: false, event: null };
    }
    sourceHashes = {
      ...sourceHashes,
      [selectionSourceKey]: selection.sourceSnapshotHash
    };
  }

  let event: LifecycleEvent;
  try {
    event = createLifecycleEvent({
      sessionId,
      from,
      to: request.to,
      ...(selectionReviewId ? { selectionReviewId } : {}),
      sourceHashes,
      ...(request.checkpoint === undefined ? {} : { checkpoint: request.checkpoint }),
      actor,
      timestamp,
      previousEventHash: current.state.headHash
    });
  } catch (error) {
    const blocked = failure("invalid-request", error instanceof Error ? error.message : "Transition event is invalid.");
    return { ...blocked, status: "blocked", appended: false, event: null };
  }

  const next = validateLifecycleEvents([...current.state.events, event]);
  if (!next.ok) return { ...next, status: "blocked", appended: false, event: null };
  return { ok: true, status: "applied", appended: true, event, state: next.state };
}

export function recoverLifecycleFromJsonl(
  jsonl: string,
  activeRoomSessionId?: string | null
): LifecycleRestartResult {
  const parsed = parseLifecycleJsonl(jsonl);
  if (!parsed.ok) return parsed;

  if (activeRoomSessionId !== undefined) {
    let normalizedActiveRoom: string | null = null;
    try {
      normalizedActiveRoom = activeRoomSessionId === null
        ? null
        : normalizedIdentifier(activeRoomSessionId, "active room session ID");
    } catch (error) {
      return failure("active-room-mismatch", error instanceof Error ? error.message : "Active room is invalid.");
    }
    const ledgerActiveRoom = parsed.state.activeSession?.sessionId ?? null;
    if (normalizedActiveRoom !== ledgerActiveRoom) {
      return failure(
        "active-room-mismatch",
        `Runtime active room ${normalizedActiveRoom ?? "none"} does not match lifecycle session ${ledgerActiveRoom ?? "none"}.`
      );
    }
  }

  const active = parsed.state.activeSession;
  const restart: RestartState | null = active
    ? {
        sessionId: active.sessionId,
        phase: active.phase as Exclude<SessionPhase, "idle" | "closed">,
        ...(active.selectionReviewId ? { selectionReviewId: active.selectionReviewId } : {}),
        lastEventId: active.lastEventId,
        lastEventHash: active.lastEventHash
      }
    : null;
  return { ...parsed, restart };
}

export const REQUIRED_SURFACE_ROLES = [
  "run",
  "quick-sheet",
  "table-log",
  "people",
  "places",
  "maps",
  "operations"
] as const;

export type RequiredSurfaceRole = (typeof REQUIRED_SURFACE_ROLES)[number];

export interface RequiredSurfaceInput {
  role: RequiredSurfaceRole;
  targetPath: string;
  preferredLeafId?: string;
}

export interface ExistingSurfaceLeaf {
  leafId: string;
  targetPath: string;
}

export interface PlannedSurface {
  roles: readonly RequiredSurfaceRole[];
  targetPath: string;
  action: "open" | "reuse";
  leafId?: string;
}

export interface RequiredSurfacePlan {
  schemaVersion: 1;
  recordKind: "required-surface-plan";
  id: string;
  sessionId: string;
  surfaces: readonly PlannedSurface[];
  redundantLeafIds: readonly string[];
}

function normalizeVaultTargetPath(value: unknown, label: string): string {
  const path = normalizedText(value, label, 1024);
  if (path.startsWith("/") || path.includes("\\")) throw new TypeError(`${label} must be a vault-relative POSIX path.`);
  const components = path.split("/");
  if (components.some((component) => component === "" || component === "." || component === "..")) {
    throw new TypeError(`${label} contains an empty, current, or parent path segment.`);
  }
  return components.join("/");
}

function surfaceRoleIndex(role: RequiredSurfaceRole): number {
  return REQUIRED_SURFACE_ROLES.indexOf(role);
}

export function buildRequiredSurfacePlan(input: {
  sessionId: string;
  requirements: readonly RequiredSurfaceInput[];
  existingLeaves?: readonly ExistingSurfaceLeaf[];
}): RequiredSurfacePlan {
  const sessionId = normalizedIdentifier(input.sessionId, "sessionId");
  const byRole = new Map<RequiredSurfaceRole, { targetPath: string; preferredLeafId?: string }>();
  for (const requirement of input.requirements) {
    if (!(REQUIRED_SURFACE_ROLES as readonly string[]).includes(requirement.role)) {
      throw new TypeError(`Unknown required surface role ${String(requirement.role)}.`);
    }
    const targetPath = normalizeVaultTargetPath(requirement.targetPath, `${requirement.role} targetPath`);
    const preferredLeafId = requirement.preferredLeafId
      ? normalizedIdentifier(requirement.preferredLeafId, `${requirement.role} preferredLeafId`)
      : undefined;
    const prior = byRole.get(requirement.role);
    if (prior) {
      if (
        prior.targetPath !== targetPath ||
        (prior.preferredLeafId !== undefined && preferredLeafId !== undefined && prior.preferredLeafId !== preferredLeafId)
      ) {
        throw new TypeError(`Required surface role ${requirement.role} has conflicting targets.`);
      }
      byRole.set(requirement.role, {
        targetPath,
        ...(prior.preferredLeafId ?? preferredLeafId
          ? { preferredLeafId: prior.preferredLeafId ?? preferredLeafId }
          : {})
      });
      continue;
    }
    byRole.set(requirement.role, { targetPath, ...(preferredLeafId ? { preferredLeafId } : {}) });
  }
  const missingRoles = REQUIRED_SURFACE_ROLES.filter((role) => !byRole.has(role));
  if (missingRoles.length > 0) throw new TypeError(`Required surface plan is missing: ${missingRoles.join(", ")}.`);

  const leafById = new Map<string, string>();
  for (const leaf of input.existingLeaves ?? []) {
    const leafId = normalizedIdentifier(leaf.leafId, "existing leafId");
    const targetPath = normalizeVaultTargetPath(leaf.targetPath, `existing leaf ${leafId} targetPath`);
    const priorPath = leafById.get(leafId);
    if (priorPath && priorPath !== targetPath) throw new TypeError(`Existing leaf ${leafId} has conflicting targets.`);
    leafById.set(leafId, targetPath);
  }

  const rolesByPath = new Map<string, RequiredSurfaceRole[]>();
  const preferredByPath = new Map<string, string>();
  for (const role of REQUIRED_SURFACE_ROLES) {
    const requirement = byRole.get(role)!;
    const roles = rolesByPath.get(requirement.targetPath) ?? [];
    roles.push(role);
    rolesByPath.set(requirement.targetPath, roles);
    if (requirement.preferredLeafId) {
      const priorPreferred = preferredByPath.get(requirement.targetPath);
      if (priorPreferred && priorPreferred !== requirement.preferredLeafId) {
        throw new TypeError(`Target ${requirement.targetPath} has conflicting preferred leaves.`);
      }
      const existingPreferredTarget = leafById.get(requirement.preferredLeafId);
      if (existingPreferredTarget && existingPreferredTarget !== requirement.targetPath) {
        throw new TypeError(`Preferred leaf ${requirement.preferredLeafId} is open on a different target.`);
      }
      preferredByPath.set(requirement.targetPath, requirement.preferredLeafId);
    }
  }

  const redundantLeafIds = new Set<string>();
  const surfaces: PlannedSurface[] = [...rolesByPath.entries()]
    .map(([targetPath, roles]) => {
      const candidates = [...leafById.entries()]
        .filter(([, leafPath]) => leafPath === targetPath)
        .map(([leafId]) => leafId)
        .sort(compareText);
      const preferred = preferredByPath.get(targetPath);
      const reusableLeaf = preferred && candidates.includes(preferred) ? preferred : candidates[0];
      for (const leafId of candidates) {
        if (leafId !== reusableLeaf) redundantLeafIds.add(leafId);
      }
      return {
        roles: [...roles].sort((left, right) => surfaceRoleIndex(left) - surfaceRoleIndex(right)),
        targetPath,
        action: reusableLeaf ? "reuse" : "open",
        ...(reusableLeaf ? { leafId: reusableLeaf } : {})
      } satisfies PlannedSurface;
    })
    .sort((left, right) => {
      const roleDifference = surfaceRoleIndex(left.roles[0]!) - surfaceRoleIndex(right.roles[0]!);
      return roleDifference || compareText(left.targetPath, right.targetPath);
    });

  const redundant = [...redundantLeafIds].sort(compareText);
  const identity = { schemaVersion: 1, recordKind: "required-surface-plan", sessionId, surfaces, redundantLeafIds: redundant };
  return {
    schemaVersion: 1,
    recordKind: "required-surface-plan",
    id: `vc4-surface-plan-${sha256(canonicalJson(identity)).slice(0, 24)}`,
    sessionId,
    surfaces,
    redundantLeafIds: redundant
  };
}

export type ContextAuthorityLayer = 1 | 2 | 3 | 4 | 5 | 6 | 7;
export type SourceAudience = "dm" | "players" | "both";
export type ContextCanonStatus = "canonical" | "conditional" | "proposed" | "historical";
export type ContextLifecycleClassification = "played" | "current" | "operational" | "conditional" | "historical";

export const CONTEXT_AUTHORITY_LABELS: Readonly<Record<ContextAuthorityLayer, string>> = {
  1: "played-journal-or-explicit-confirmation",
  2: "canon-decisions-log",
  3: "current-state",
  4: "authoritative-entity-owner",
  5: "operational-board",
  6: "conditional-or-dormant-source",
  7: "historical-report-or-audit"
};

export interface ContextSourceInput {
  path: string;
  heading?: string;
  blockId?: string;
  authorityLayer: ContextAuthorityLayer;
  sourceHash: string;
  modifiedTimeMs: number;
  audience: SourceAudience;
  canonStatus: ContextCanonStatus;
  lifecycleClassification: ContextLifecycleClassification;
  whyIncluded: string;
}

export interface ContextManifestSource extends ContextSourceInput {
  id: string;
  authorityLabel: string;
}

export interface GeneratorIdentity {
  id: string;
  version: string;
}

export interface ManagedGenerationInput {
  generator: GeneratorIdentity;
  generatedAt: string;
  reviewOwner: string;
  retentionClassification: string;
  cleanupPolicy: string;
}

export interface ContextManifest {
  schemaVersion: 1;
  recordKind: "context-manifest";
  id: string;
  deterministicFilename: string;
  sessionId: string;
  selectionReviewId: string;
  lifecycleState: SessionPhase;
  provenance: { kind: "cited-vault-sources"; sourceIds: readonly string[] };
  sourceHashes: Record<string, string>;
  sources: readonly ContextManifestSource[];
  generator: GeneratorIdentity;
  generatedAt: string;
  audience: "dm";
  canonStatus: "conditional";
  reviewOwner: string;
  retentionClassification: string;
  cleanupPolicy: string;
}

function normalizeGenerator(input: GeneratorIdentity): GeneratorIdentity {
  return {
    id: normalizedIdentifier(input.id, "generator ID"),
    version: normalizedText(input.version, "generator version", 128)
  };
}

function normalizeManagedGeneration(input: ManagedGenerationInput): ManagedGenerationInput {
  return {
    generator: normalizeGenerator(input.generator),
    generatedAt: normalizedTimestamp(input.generatedAt, "generatedAt"),
    reviewOwner: normalizedText(input.reviewOwner, "reviewOwner", 256),
    retentionClassification: normalizedIdentifier(input.retentionClassification, "retentionClassification"),
    cleanupPolicy: normalizedText(input.cleanupPolicy, "cleanupPolicy", 512)
  };
}

function sessionSlug(sessionId: string): string {
  const slug = sessionId.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return slug || "session";
}

function normalizeContextSource(input: ContextSourceInput): ContextManifestSource {
  const path = normalizeVaultTargetPath(input.path, "context source path");
  const heading = input.heading === undefined ? undefined : normalizedText(input.heading, "context source heading", 512);
  const blockId = input.blockId === undefined
    ? undefined
    : normalizedIdentifier(input.blockId, "context source blockId");
  if (!Number.isInteger(input.authorityLayer) || !(input.authorityLayer in CONTEXT_AUTHORITY_LABELS)) {
    throw new TypeError("Context source authorityLayer must be an integer from 1 through 7.");
  }
  if (!Number.isInteger(input.modifiedTimeMs) || input.modifiedTimeMs < 0) {
    throw new TypeError("Context source modifiedTimeMs must be a non-negative integer.");
  }
  if (!["dm", "players", "both"].includes(input.audience)) throw new TypeError("Context source audience is invalid.");
  if (!["canonical", "conditional", "proposed", "historical"].includes(input.canonStatus)) {
    throw new TypeError("Context source canonStatus is invalid.");
  }
  if (!["played", "current", "operational", "conditional", "historical"].includes(input.lifecycleClassification)) {
    throw new TypeError("Context source lifecycleClassification is invalid.");
  }
  const sourceHash = normalizedHash(input.sourceHash, "context source hash");
  const identity = { path, heading: heading ?? null, blockId: blockId ?? null };
  return {
    id: `vc4-context-source-${sha256(canonicalJson(identity)).slice(0, 24)}`,
    path,
    ...(heading ? { heading } : {}),
    ...(blockId ? { blockId } : {}),
    authorityLayer: input.authorityLayer,
    authorityLabel: CONTEXT_AUTHORITY_LABELS[input.authorityLayer],
    sourceHash,
    modifiedTimeMs: input.modifiedTimeMs,
    audience: input.audience,
    canonStatus: input.canonStatus,
    lifecycleClassification: input.lifecycleClassification,
    whyIncluded: normalizedText(input.whyIncluded, "whyIncluded", 1024)
  };
}

export function buildContextManifest(input: {
  sessionId: string;
  selectionReviewId: string;
  lifecycleState: SessionPhase;
  sources: readonly ContextSourceInput[];
  generation: ManagedGenerationInput;
}): ContextManifest {
  const sessionId = normalizedIdentifier(input.sessionId, "sessionId");
  const selectionReviewId = normalizedIdentifier(input.selectionReviewId, "selectionReviewId");
  if (!isSessionPhase(input.lifecycleState)) throw new TypeError("Context manifest lifecycleState is invalid.");
  if (input.lifecycleState === "idle" || input.lifecycleState === "closed") {
    throw new TypeError("Context manifest requires an active selected-through-reviewed lifecycle state.");
  }
  if (input.sources.length === 0) throw new TypeError("Context manifest requires at least one cited source.");
  const generation = normalizeManagedGeneration(input.generation);
  const sourceById = new Map<string, ContextManifestSource>();
  for (const rawSource of input.sources) {
    const source = normalizeContextSource(rawSource);
    const prior = sourceById.get(source.id);
    if (prior && canonicalJson(prior) !== canonicalJson(source)) {
      throw new TypeError(`Context source ${source.path} has conflicting snapshots or metadata.`);
    }
    sourceById.set(source.id, source);
  }
  const sources = [...sourceById.values()].sort((left, right) =>
    left.authorityLayer - right.authorityLayer ||
    compareText(left.path, right.path) ||
    compareText(left.heading ?? "", right.heading ?? "") ||
    compareText(left.blockId ?? "", right.blockId ?? "")
  );
  const sourceHashes = Object.fromEntries(sources.map((source) => [source.id, source.sourceHash]));
  const provenance = { kind: "cited-vault-sources" as const, sourceIds: sources.map((source) => source.id) };
  const identity = {
    schemaVersion: 1,
    recordKind: "context-manifest",
    sessionId,
    selectionReviewId,
    lifecycleState: input.lifecycleState,
    provenance,
    sourceHashes,
    sources,
    generator: generation.generator,
    generatedAt: generation.generatedAt,
    audience: "dm",
    canonStatus: "conditional",
    reviewOwner: generation.reviewOwner,
    retentionClassification: generation.retentionClassification,
    cleanupPolicy: generation.cleanupPolicy
  } as const;
  const id = `vc4-context-manifest-${sha256(canonicalJson(identity)).slice(0, 24)}`;
  return {
    ...identity,
    id,
    deterministicFilename: `context-manifest-${sessionSlug(sessionId)}-${id.slice(-24)}.json`
  };
}

export type CloseoutReferenceKind = "evidence" | "open-question" | "ruling" | "canon-proposal" | "integration-failure";

export interface CloseoutRecordReference {
  kind: CloseoutReferenceKind;
  recordId: string;
  sourceHash: string;
}

export interface CloseoutPacket {
  schemaVersion: 1;
  recordKind: "closeout-packet";
  id: string;
  deterministicFilename: string;
  sessionId: string;
  lifecycleState: "closeout";
  lifecycleHeadHash: string;
  contextManifestId: string;
  contextManifestHash: string;
  recordReferences: readonly CloseoutRecordReference[];
  provenance: { kind: "review-proposal-inputs"; recordIds: readonly string[] };
  sourceHashes: Record<string, string>;
  generator: GeneratorIdentity;
  generatedAt: string;
  audience: "dm";
  canonStatus: "proposed";
  disposition: "proposal-only";
  reviewStatus: "pending";
  reviewOwner: string;
  retentionClassification: string;
  cleanupPolicy: string;
}

export function buildCloseoutPacket(input: {
  sessionId: string;
  lifecycleHeadHash: string;
  contextManifestId: string;
  contextManifestHash: string;
  recordReferences: readonly CloseoutRecordReference[];
  generation: ManagedGenerationInput;
}): CloseoutPacket {
  const sessionId = normalizedIdentifier(input.sessionId, "sessionId");
  const lifecycleHeadHash = normalizedHash(input.lifecycleHeadHash, "lifecycleHeadHash");
  const contextManifestId = normalizedIdentifier(input.contextManifestId, "contextManifestId");
  const contextManifestHash = normalizedHash(input.contextManifestHash, "contextManifestHash");
  const generation = normalizeManagedGeneration(input.generation);
  const referenceByIdentity = new Map<string, CloseoutRecordReference>();
  for (const reference of input.recordReferences) {
    if (!["evidence", "open-question", "ruling", "canon-proposal", "integration-failure"].includes(reference.kind)) {
      throw new TypeError(`Closeout reference kind ${String(reference.kind)} is invalid.`);
    }
    const normalized: CloseoutRecordReference = {
      kind: reference.kind,
      recordId: normalizedIdentifier(reference.recordId, "closeout recordId"),
      sourceHash: normalizedHash(reference.sourceHash, "closeout sourceHash")
    };
    const identity = `${normalized.kind}:${normalized.recordId}`;
    const prior = referenceByIdentity.get(identity);
    if (prior && prior.sourceHash !== normalized.sourceHash) {
      throw new TypeError(`Closeout reference ${identity} has conflicting source hashes.`);
    }
    referenceByIdentity.set(identity, normalized);
  }
  const recordReferences = [...referenceByIdentity.values()].sort(
    (left, right) => compareText(left.kind, right.kind) || compareText(left.recordId, right.recordId)
  );
  const recordIds = recordReferences.map((reference) => `${reference.kind}:${reference.recordId}`);
  const provenance = { kind: "review-proposal-inputs" as const, recordIds };
  const sourceHashes: Record<string, string> = {
    [`context-manifest:${contextManifestId}`]: contextManifestHash,
    ...Object.fromEntries(
      recordReferences.map((reference) => [`${reference.kind}:${reference.recordId}`, reference.sourceHash])
    )
  };
  const identity = {
    schemaVersion: 1,
    recordKind: "closeout-packet",
    sessionId,
    lifecycleState: "closeout",
    lifecycleHeadHash,
    contextManifestId,
    contextManifestHash,
    recordReferences,
    provenance,
    sourceHashes,
    generator: generation.generator,
    generatedAt: generation.generatedAt,
    audience: "dm",
    canonStatus: "proposed",
    disposition: "proposal-only",
    reviewStatus: "pending",
    reviewOwner: generation.reviewOwner,
    retentionClassification: generation.retentionClassification,
    cleanupPolicy: generation.cleanupPolicy
  } as const;
  const id = `vc4-closeout-${sha256(canonicalJson(identity)).slice(0, 24)}`;
  return {
    ...identity,
    id,
    deterministicFilename: `closeout-${sessionSlug(sessionId)}-${id.slice(-24)}.json`
  };
}

export interface LatencySummary {
  count: number;
  minimumMs: number | null;
  maximumMs: number | null;
  meanMs: number | null;
  p50Ms: number | null;
  p95Ms: number | null;
  targetMs: number;
  targetMet: boolean | null;
  baselineP95Ms: number | null;
  regressionPercent: number | null;
  regressionExceedsTenPercent: boolean | null;
}

function normalizedDurations(durationsMs: readonly number[]): number[] {
  return durationsMs.map((duration, index) => {
    if (!Number.isFinite(duration) || duration < 0) {
      throw new TypeError(`Latency sample ${index + 1} must be a finite non-negative number.`);
    }
    return duration;
  });
}

function rounded(value: number): number {
  return Math.round((value + Number.EPSILON) * 1_000) / 1_000;
}

/** Nearest-rank percentile, suitable for small bounded local latency samples. */
export function latencyPercentile(durationsMs: readonly number[], percentile: number): number | null {
  if (!Number.isFinite(percentile) || percentile < 0 || percentile > 100) {
    throw new TypeError("Percentile must be between 0 and 100.");
  }
  const sorted = normalizedDurations(durationsMs).sort((left, right) => left - right);
  if (sorted.length === 0) return null;
  if (percentile === 0) return sorted[0]!;
  const index = Math.ceil((percentile / 100) * sorted.length) - 1;
  return sorted[index]!;
}

export function p50(durationsMs: readonly number[]): number | null {
  return latencyPercentile(durationsMs, 50);
}

export function p95(durationsMs: readonly number[]): number | null {
  return latencyPercentile(durationsMs, 95);
}

export function summarizeLatency(
  durationsMs: readonly number[],
  options: { targetMs?: number; baselineP95Ms?: number } = {}
): LatencySummary {
  const durations = normalizedDurations(durationsMs);
  const targetMs = options.targetMs ?? 150;
  if (!Number.isFinite(targetMs) || targetMs < 0) throw new TypeError("Latency targetMs must be non-negative.");
  const baselineP95Ms = options.baselineP95Ms ?? null;
  if (baselineP95Ms !== null && (!Number.isFinite(baselineP95Ms) || baselineP95Ms <= 0)) {
    throw new TypeError("Latency baselineP95Ms must be greater than zero.");
  }
  if (durations.length === 0) {
    return {
      count: 0,
      minimumMs: null,
      maximumMs: null,
      meanMs: null,
      p50Ms: null,
      p95Ms: null,
      targetMs,
      targetMet: null,
      baselineP95Ms,
      regressionPercent: null,
      regressionExceedsTenPercent: null
    };
  }
  const minimumMs = Math.min(...durations);
  const maximumMs = Math.max(...durations);
  const meanMs = rounded(durations.reduce((sum, duration) => sum + duration, 0) / durations.length);
  const p50Ms = p50(durations)!;
  const p95Ms = p95(durations)!;
  const regressionPercent = baselineP95Ms === null
    ? null
    : rounded(((p95Ms - baselineP95Ms) / baselineP95Ms) * 100);
  return {
    count: durations.length,
    minimumMs,
    maximumMs,
    meanMs,
    p50Ms,
    p95Ms,
    targetMs,
    targetMet: p95Ms <= targetMs,
    baselineP95Ms,
    regressionPercent,
    regressionExceedsTenPercent: regressionPercent === null ? null : regressionPercent > 10
  };
}
