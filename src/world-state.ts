import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";

export const WORLD_STATE_SCHEMA_VERSION = 1 as const;

export const WORLD_STATE_ENTITY_KINDS = [
  "character",
  "location",
  "faction",
  "lead",
  "clock",
  "relationship"
] as const;

export type WorldStateEntityKind = (typeof WORLD_STATE_ENTITY_KINDS)[number];

export type WorldStateConflictCode =
  | "authority-conflict"
  | "contradictory-evidence"
  | "duplicate-target"
  | "stale-baseline"
  | "manual-review-required";

export interface WorldStateConflict {
  code: WorldStateConflictCode;
  message: string;
  evidenceIds: readonly string[];
}

export interface WorldStateChangeInput {
  entityKind: WorldStateEntityKind;
  entityId: string;
  targetPath: string;
  evidenceIds: readonly string[];
  currentValue: string;
  proposedValue: string;
  expectedCurrentHash?: string;
  affectedBacklinks?: readonly string[];
  conflicts?: readonly WorldStateConflict[];
}

export interface WorldStateChange {
  schemaVersion: 1;
  recordKind: "world-state-change";
  id: string;
  entityKind: WorldStateEntityKind;
  entityId: string;
  targetPath: string;
  evidenceIds: readonly string[];
  currentValue: string;
  proposedValue: string;
  currentHash: string;
  proposedHash: string;
  expectedCurrentHash: string;
  exactDiff: string;
  affectedBacklinks: readonly string[];
  conflicts: readonly WorldStateConflict[];
  freshness: "fresh" | "stale";
  reviewStatus: "pending";
  fingerprint: string;
}

export interface WorldStateChangeSetInput {
  createdAt: string;
  changes: readonly WorldStateChangeInput[];
}

export interface WorldStateChangeSet {
  schemaVersion: 1;
  recordKind: "world-state-change-set";
  id: string;
  version: 1;
  createdAt: string;
  sourceEvidenceIds: readonly string[];
  changes: readonly WorldStateChange[];
  fingerprint: string;
}

export type WorldStateDecision = "approved" | "rejected";

export interface WorldStateReviewDecisionInput {
  changeId: string;
  decision: WorldStateDecision;
  reason?: string;
}

export interface WorldStateReviewInput {
  reviewer: string;
  reviewedAt: string;
  expectedChangeSetFingerprint: string;
  decisions: readonly WorldStateReviewDecisionInput[];
}

export interface WorldStateReviewDecision {
  changeId: string;
  decision: WorldStateDecision;
  reason: string;
}

export interface WorldStateReview {
  schemaVersion: 1;
  recordKind: "world-state-review";
  id: string;
  changeSetId: string;
  changeSetFingerprint: string;
  reviewer: string;
  reviewedAt: string;
  decisions: readonly WorldStateReviewDecision[];
  fingerprint: string;
}

export interface WorldStateTargetSnapshot {
  path: string;
  value: string;
}

export interface WorldStateWritePlan {
  changeId: string;
  path: string;
  beforeValue: string;
  afterValue: string;
  beforeHash: string;
  afterHash: string;
}

export interface RollbackManifestTarget {
  changeId: string;
  path: string;
  encoding: "base64";
  beforeBytesBase64: string;
  beforeByteLength: number;
  beforeHash: string;
  afterHash: string;
}

export interface WorldStateRollbackManifest {
  schemaVersion: 1;
  recordKind: "world-state-rollback-manifest";
  id: string;
  applicationId: string;
  changeSetId: string;
  changeSetFingerprint: string;
  reviewId: string;
  reviewFingerprint: string;
  createdAt: string;
  targets: readonly RollbackManifestTarget[];
  fingerprint: string;
}

export interface WorldStateApplicationPlan {
  schemaVersion: 1;
  recordKind: "world-state-application-plan";
  id: string;
  applicationId: string;
  changeSetId: string;
  reviewId: string;
  approvedChangeIds: readonly string[];
  rejectedChangeIds: readonly string[];
  writes: readonly WorldStateWritePlan[];
  rollbackManifestPath: string;
  rollbackManifest: WorldStateRollbackManifest;
  rollbackManifestJson: string;
  executionOrder: readonly [
    "write-rollback-manifest",
    "reread-rollback-manifest",
    "verify-rollback-manifest",
    "apply-selected-writes",
    "verify-selected-writes",
    "append-application-receipt"
  ];
  fingerprint: string;
}

export interface WorldStateApplicationReceipt {
  schemaVersion: 1;
  recordKind: "world-state-application-receipt";
  id: string;
  applicationId: string;
  planFingerprint: string;
  changeSetId: string;
  reviewId: string;
  appliedChangeIds: readonly string[];
  targetHashes: Readonly<Record<string, string>>;
  appliedAt: string;
  status: "applied";
  fingerprint: string;
}

export interface WorldStatePlanIssue {
  code: "conflict" | "stale-target" | "missing-target" | "review-mismatch";
  changeId?: string;
  path?: string;
  message: string;
}

export type WorldStateApplicationPlanningResult =
  | { status: "ready"; plan: WorldStateApplicationPlan }
  | { status: "already-applied"; applicationId: string; receipt: WorldStateApplicationReceipt }
  | { status: "nothing-to-apply"; rejectedChangeIds: readonly string[] }
  | { status: "blocked"; issues: readonly WorldStatePlanIssue[] };

export interface WorldStateRestorePlan {
  schemaVersion: 1;
  recordKind: "world-state-restore-plan";
  id: string;
  rollbackManifestId: string;
  applicationId: string;
  writes: readonly {
    changeId: string;
    path: string;
    expectedCurrentHash: string;
    restoreValue: string;
    restoreHash: string;
  }[];
  fingerprint: string;
}

const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const SAFE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,255}$/;
const MANAGED_ROOT_PATTERN = /^(?:1-Campaign|2-World|3-Library|9-System)\//;
const MAX_VALUE_BYTES = 4 * 1024 * 1024;

function invariant(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function assertPlainRecord<T>(value: T, label: string): asserts value is T & Record<string, unknown> {
  invariant(value !== null && typeof value === "object" && !Array.isArray(value), `${label} must be an object.`);
  const prototype = Object.getPrototypeOf(value);
  invariant(prototype === Object.prototype || prototype === null, `${label} must be a plain object.`);
}

function assertExactKeys(value: Record<string, unknown>, allowed: readonly string[], label: string): void {
  const allowedKeys = new Set(allowed);
  const unexpected = Object.keys(value).filter((key) => !allowedKeys.has(key));
  invariant(unexpected.length === 0, `${label} contains unsupported fields: ${unexpected.join(", ")}.`);
}

function assertBoundedString(value: unknown, label: string, maximum: number, allowEmpty = false): asserts value is string {
  invariant(typeof value === "string", `${label} must be a string.`);
  invariant(value === value.normalize("NFC"), `${label} must use NFC Unicode normalization.`);
  invariant(!value.includes("\u0000"), `${label} cannot contain a NUL byte.`);
  invariant(allowEmpty || value.trim().length > 0, `${label} cannot be empty.`);
  invariant(value.length <= maximum, `${label} exceeds ${maximum} characters.`);
}

function canonicalize(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    invariant(Number.isFinite(value), "Canonical JSON cannot contain a non-finite number.");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalize(entry)).join(",")}]`;
  assertPlainRecord(value, "Canonical JSON value");
  const pairs = Object.entries(value)
    .filter(([, entry]) => entry !== undefined)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalize(entry)}`);
  return `{${pairs.join(",")}}`;
}

/** Stable-key-order JSON used for fingerprints, manifests, and restart-safe comparisons. */
export function canonicalJson(value: unknown): string {
  return canonicalize(value);
}

/** SHA-256 of exact UTF-8 text bytes. */
export function hashWorldStateValue(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function hashRecord(value: unknown): string {
  return hashWorldStateValue(canonicalJson(value));
}

function stableId(kind: string, identity: unknown): string {
  return `vc4-${kind}-${hashRecord(identity).slice(0, 24)}`;
}

function canonicalTimestamp(value: unknown, label: string): string {
  assertBoundedString(value, label, 32);
  const parsed = new Date(value);
  invariant(!Number.isNaN(parsed.valueOf()) && parsed.toISOString() === value, `${label} must be a canonical UTC timestamp.`);
  return value;
}

function validHash(value: unknown, label: string): string {
  invariant(typeof value === "string" && SHA256_PATTERN.test(value), `${label} must be a lowercase SHA-256 hash.`);
  return value;
}

function validId(value: unknown, label: string): string {
  invariant(typeof value === "string" && SAFE_ID_PATTERN.test(value), `${label} must be a stable identifier.`);
  return value;
}

function uniqueSortedIds(values: unknown, label: string, allowEmpty = false): string[] {
  invariant(Array.isArray(values), `${label} must be an array.`);
  const normalized = values.map((value: unknown, index: number) => validId(value, `${label}[${index}]`));
  invariant(allowEmpty || normalized.length > 0, `${label} cannot be empty.`);
  invariant(new Set(normalized).size === normalized.length, `${label} must not contain duplicates.`);
  return normalized.slice().sort((left, right) => left.localeCompare(right));
}

function normalizedTargetPath(value: unknown, label = "targetPath"): string {
  assertBoundedString(value, label, 1024);
  invariant(value === value.trim(), `${label} cannot have surrounding whitespace.`);
  invariant(!value.startsWith("/") && !value.includes("\\"), `${label} must be a vault-relative POSIX path.`);
  invariant(!value.split("/").some((part) => part === "" || part === "." || part === ".."), `${label} contains an unsafe path segment.`);
  invariant(MANAGED_ROOT_PATTERN.test(value), `${label} must remain below one of the four managed roots.`);
  invariant(value.toLowerCase().endsWith(".md"), `${label} must identify a Markdown canonical owner.`);
  invariant(!value.toLowerCase().includes("/.obsidian/"), `${label} cannot target Obsidian configuration.`);
  return value;
}

function exactValue(value: unknown, label: string): string {
  invariant(typeof value === "string", `${label} must be a string.`);
  invariant(!value.includes("\u0000"), `${label} cannot contain a NUL byte.`);
  invariant(Buffer.byteLength(value, "utf8") <= MAX_VALUE_BYTES, `${label} exceeds ${MAX_VALUE_BYTES} UTF-8 bytes.`);
  return value;
}

function normalizeConflict(conflict: WorldStateConflict, label: string): WorldStateConflict {
  assertPlainRecord(conflict, label);
  assertExactKeys(conflict, ["code", "message", "evidenceIds"], label);
  invariant(
    ["authority-conflict", "contradictory-evidence", "duplicate-target", "stale-baseline", "manual-review-required"].includes(
      conflict.code
    ),
    `${label}.code is unsupported.`
  );
  assertBoundedString(conflict.message, `${label}.message`, 1000);
  return {
    code: conflict.code,
    message: conflict.message,
    evidenceIds: uniqueSortedIds(conflict.evidenceIds, `${label}.evidenceIds`, true)
  };
}

function sortConflicts(conflicts: readonly WorldStateConflict[]): WorldStateConflict[] {
  return conflicts
    .slice()
    .sort((left, right) => canonicalJson(left).localeCompare(canonicalJson(right)));
}

function exactReplacementDiff(path: string, before: string, after: string): string {
  return canonicalJson({
    format: "vc4-exact-replacement-v1",
    path,
    before: {
      sha256: hashWorldStateValue(before),
      utf8Bytes: Buffer.byteLength(before, "utf8"),
      value: before
    },
    after: {
      sha256: hashWorldStateValue(after),
      utf8Bytes: Buffer.byteLength(after, "utf8"),
      value: after
    }
  });
}

function withFingerprint<T extends Record<string, unknown>>(value: T): T & { fingerprint: string } {
  return { ...value, fingerprint: hashRecord(value) };
}

function buildChange(input: WorldStateChangeInput, duplicateTarget: boolean): WorldStateChange {
  assertPlainRecord(input, "World-state change input");
  assertExactKeys(
    input,
    [
      "entityKind",
      "entityId",
      "targetPath",
      "evidenceIds",
      "currentValue",
      "proposedValue",
      "expectedCurrentHash",
      "affectedBacklinks",
      "conflicts"
    ],
    "World-state change input"
  );
  invariant(WORLD_STATE_ENTITY_KINDS.includes(input.entityKind), "World-state change has an unsupported entity kind.");
  const entityId = validId(input.entityId, "entityId");
  const targetPath = normalizedTargetPath(input.targetPath);
  const evidenceIds = uniqueSortedIds(input.evidenceIds, "evidenceIds");
  const currentValue = exactValue(input.currentValue, "currentValue");
  const proposedValue = exactValue(input.proposedValue, "proposedValue");
  invariant(currentValue !== proposedValue, `World-state change for ${targetPath} does not change the exact value.`);
  const currentHash = hashWorldStateValue(currentValue);
  const proposedHash = hashWorldStateValue(proposedValue);
  const expectedCurrentHash = input.expectedCurrentHash === undefined
    ? currentHash
    : validHash(input.expectedCurrentHash, "expectedCurrentHash");
  const conflicts = (input.conflicts ?? []).map((conflict, index) => normalizeConflict(conflict, `conflicts[${index}]`));
  if (expectedCurrentHash !== currentHash) {
    conflicts.push({
      code: "stale-baseline",
      message: `Expected ${expectedCurrentHash} but the reviewed current value hashes to ${currentHash}.`,
      evidenceIds
    });
  }
  if (duplicateTarget) {
    conflicts.push({
      code: "duplicate-target",
      message: `More than one change in this set targets ${targetPath}.`,
      evidenceIds
    });
  }
  const affectedBacklinks = (input.affectedBacklinks ?? []).map((path, index) =>
    normalizedTargetPath(path, `affectedBacklinks[${index}]`)
  );
  invariant(new Set(affectedBacklinks).size === affectedBacklinks.length, "affectedBacklinks must not contain duplicates.");
  affectedBacklinks.sort((left, right) => left.localeCompare(right));
  const normalizedConflicts = sortConflicts(conflicts);
  const identity = {
    entityKind: input.entityKind,
    entityId,
    targetPath,
    evidenceIds,
    currentHash,
    proposedHash,
    affectedBacklinks,
    conflicts: normalizedConflicts
  };
  const base = {
    schemaVersion: WORLD_STATE_SCHEMA_VERSION,
    recordKind: "world-state-change" as const,
    id: stableId("world-state-change", identity),
    entityKind: input.entityKind,
    entityId,
    targetPath,
    evidenceIds,
    currentValue,
    proposedValue,
    currentHash,
    proposedHash,
    expectedCurrentHash,
    exactDiff: exactReplacementDiff(targetPath, currentValue, proposedValue),
    affectedBacklinks,
    conflicts: normalizedConflicts,
    freshness: expectedCurrentHash === currentHash ? ("fresh" as const) : ("stale" as const),
    reviewStatus: "pending" as const
  };
  return withFingerprint(base);
}

/** Build a deterministic, review-only change set. No canonical owner is mutated. */
export function buildWorldStateChangeSet(input: WorldStateChangeSetInput): WorldStateChangeSet {
  assertPlainRecord(input, "World-state change-set input");
  assertExactKeys(input, ["createdAt", "changes"], "World-state change-set input");
  const createdAt = canonicalTimestamp(input.createdAt, "createdAt");
  invariant(Array.isArray(input.changes) && input.changes.length > 0, "A world-state change set requires at least one change.");
  invariant(input.changes.length <= 100, "A world-state change set is limited to 100 changes.");
  const pathCounts = new Map<string, number>();
  for (const candidate of input.changes) {
    assertPlainRecord(candidate, "World-state change input");
    const path = normalizedTargetPath(candidate.targetPath);
    const key = path.toLowerCase();
    pathCounts.set(key, (pathCounts.get(key) ?? 0) + 1);
  }
  const changes = input.changes.map((candidate) => {
    const path = normalizedTargetPath(candidate.targetPath);
    return buildChange(candidate, (pathCounts.get(path.toLowerCase()) ?? 0) > 1);
  });
  changes.sort((left, right) => left.targetPath.localeCompare(right.targetPath) || left.id.localeCompare(right.id));
  const sourceEvidenceIds = Array.from(new Set(changes.flatMap((change) => change.evidenceIds))).sort((left, right) =>
    left.localeCompare(right)
  );
  const identity = { version: WORLD_STATE_SCHEMA_VERSION, changes: changes.map((change) => change.fingerprint) };
  const base = {
    schemaVersion: WORLD_STATE_SCHEMA_VERSION,
    recordKind: "world-state-change-set" as const,
    id: stableId("world-state-change-set", identity),
    version: WORLD_STATE_SCHEMA_VERSION,
    createdAt,
    sourceEvidenceIds,
    changes
  };
  return withFingerprint(base);
}

/** Bind explicit approve/reject decisions to the exact reviewed change-set bytes. */
export function reviewWorldStateChangeSet(
  changeSet: WorldStateChangeSet,
  input: WorldStateReviewInput
): WorldStateReview {
  assertPlainRecord(input, "World-state review input");
  assertExactKeys(input, ["reviewer", "reviewedAt", "expectedChangeSetFingerprint", "decisions"], "World-state review input");
  assertBoundedString(input.reviewer, "reviewer", 256);
  const reviewedAt = canonicalTimestamp(input.reviewedAt, "reviewedAt");
  validHash(input.expectedChangeSetFingerprint, "expectedChangeSetFingerprint");
  invariant(
    input.expectedChangeSetFingerprint === changeSet.fingerprint,
    "World-state review is stale because the change-set fingerprint changed after preview."
  );
  invariant(Array.isArray(input.decisions) && input.decisions.length > 0, "World-state review requires at least one decision.");
  const changesById = new Map(changeSet.changes.map((change) => [change.id, change]));
  const seen = new Set<string>();
  const decisions = input.decisions.map((decision, index): WorldStateReviewDecision => {
    assertPlainRecord(decision, `decisions[${index}]`);
    assertExactKeys(decision, ["changeId", "decision", "reason"], `decisions[${index}]`);
    const changeId = validId(decision.changeId, `decisions[${index}].changeId`);
    invariant(!seen.has(changeId), `World-state review repeats decision for ${changeId}.`);
    seen.add(changeId);
    const change = changesById.get(changeId);
    invariant(change !== undefined, `World-state review references unknown change ${changeId}.`);
    invariant(decision.decision === "approved" || decision.decision === "rejected", `Decision for ${changeId} is unsupported.`);
    if (decision.decision === "approved") {
      invariant(change.freshness === "fresh", `Stale change ${changeId} cannot be approved without a new review.`);
      invariant(change.conflicts.length === 0, `Conflicted change ${changeId} cannot unlock canonical application.`);
    }
    const reason = decision.reason ?? "";
    assertBoundedString(reason, `decisions[${index}].reason`, 2000, true);
    return { changeId, decision: decision.decision, reason };
  });
  const order = new Map(changeSet.changes.map((change, index) => [change.id, index]));
  decisions.sort((left, right) => (order.get(left.changeId) ?? 0) - (order.get(right.changeId) ?? 0));
  const identity = {
    changeSetId: changeSet.id,
    changeSetFingerprint: changeSet.fingerprint,
    reviewer: input.reviewer,
    reviewedAt,
    decisions
  };
  const base = {
    schemaVersion: WORLD_STATE_SCHEMA_VERSION,
    recordKind: "world-state-review" as const,
    id: stableId("world-state-review", identity),
    changeSetId: changeSet.id,
    changeSetFingerprint: changeSet.fingerprint,
    reviewer: input.reviewer,
    reviewedAt,
    decisions
  };
  return withFingerprint(base);
}

function normalizedSnapshots(snapshots: readonly WorldStateTargetSnapshot[]): Map<string, WorldStateTargetSnapshot> {
  invariant(Array.isArray(snapshots), "Current target snapshots must be an array.");
  const result = new Map<string, WorldStateTargetSnapshot>();
  snapshots.forEach((snapshot, index) => {
    assertPlainRecord(snapshot, `currentTargets[${index}]`);
    assertExactKeys(snapshot, ["path", "value"], `currentTargets[${index}]`);
    const path = normalizedTargetPath(snapshot.path, `currentTargets[${index}].path`);
    const value = exactValue(snapshot.value, `currentTargets[${index}].value`);
    invariant(!result.has(path.toLowerCase()), `Current target snapshots repeat ${path}.`);
    result.set(path.toLowerCase(), { path, value });
  });
  return result;
}

function buildRollbackManifest(
  applicationId: string,
  changeSet: WorldStateChangeSet,
  review: WorldStateReview,
  writes: readonly WorldStateWritePlan[]
): WorldStateRollbackManifest {
  const targets = writes.map((write): RollbackManifestTarget => ({
    changeId: write.changeId,
    path: write.path,
    encoding: "base64",
    beforeBytesBase64: Buffer.from(write.beforeValue, "utf8").toString("base64"),
    beforeByteLength: Buffer.byteLength(write.beforeValue, "utf8"),
    beforeHash: write.beforeHash,
    afterHash: write.afterHash
  }));
  const identity = {
    applicationId,
    changeSetId: changeSet.id,
    reviewId: review.id,
    targets
  };
  const base = {
    schemaVersion: WORLD_STATE_SCHEMA_VERSION,
    recordKind: "world-state-rollback-manifest" as const,
    id: stableId("rollback-manifest", identity),
    applicationId,
    changeSetId: changeSet.id,
    changeSetFingerprint: changeSet.fingerprint,
    reviewId: review.id,
    reviewFingerprint: review.fingerprint,
    createdAt: review.reviewedAt,
    targets
  };
  return withFingerprint(base);
}

function applicationIdentity(changeSet: WorldStateChangeSet, review: WorldStateReview): {
  applicationId: string;
  approvedChangeIds: string[];
  rejectedChangeIds: string[];
} {
  const approvedChangeIds = review.decisions
    .filter((decision) => decision.decision === "approved")
    .map((decision) => decision.changeId);
  const rejectedChangeIds = review.decisions
    .filter((decision) => decision.decision === "rejected")
    .map((decision) => decision.changeId);
  return {
    applicationId: stableId("world-state-application", {
      changeSetId: changeSet.id,
      reviewId: review.id,
      approvedChangeIds
    }),
    approvedChangeIds,
    rejectedChangeIds
  };
}

/** Validate a reread append-only receipt before it is allowed to suppress a repeated apply. */
export function validateWorldStateApplicationReceipt(value: unknown): WorldStateApplicationReceipt {
  assertPlainRecord(value, "World-state application receipt");
  assertExactKeys(
    value,
    [
      "schemaVersion",
      "recordKind",
      "id",
      "applicationId",
      "planFingerprint",
      "changeSetId",
      "reviewId",
      "appliedChangeIds",
      "targetHashes",
      "appliedAt",
      "status",
      "fingerprint"
    ],
    "World-state application receipt"
  );
  invariant(value.schemaVersion === WORLD_STATE_SCHEMA_VERSION, "Application receipt schema version is unsupported.");
  invariant(value.recordKind === "world-state-application-receipt", "Application receipt record kind is invalid.");
  const id = validId(value.id, "Application receipt id");
  const applicationId = validId(value.applicationId, "Application receipt applicationId");
  const planFingerprint = validHash(value.planFingerprint, "Application receipt planFingerprint");
  const changeSetId = validId(value.changeSetId, "Application receipt changeSetId");
  const reviewId = validId(value.reviewId, "Application receipt reviewId");
  const appliedChangeIds = uniqueSortedIds(value.appliedChangeIds, "Application receipt appliedChangeIds");
  assertPlainRecord(value.targetHashes, "Application receipt targetHashes");
  const targetHashes: Record<string, string> = {};
  for (const [pathInput, hashInput] of Object.entries(value.targetHashes)) {
    const path = normalizedTargetPath(pathInput, "Application receipt target hash path");
    targetHashes[path] = validHash(hashInput, `Application receipt targetHashes[${path}]`);
  }
  invariant(Object.keys(targetHashes).length === appliedChangeIds.length, "Application receipt target/change counts do not match.");
  const appliedAt = canonicalTimestamp(value.appliedAt, "Application receipt appliedAt");
  invariant(value.status === "applied", "Application receipt must record applied status.");
  const fingerprint = validHash(value.fingerprint, "Application receipt fingerprint");
  const base = {
    schemaVersion: WORLD_STATE_SCHEMA_VERSION,
    recordKind: "world-state-application-receipt" as const,
    id,
    applicationId,
    planFingerprint,
    changeSetId,
    reviewId,
    appliedChangeIds,
    targetHashes,
    appliedAt,
    status: "applied" as const
  };
  invariant(hashRecord(base) === fingerprint, "Application receipt fingerprint does not match its exact contents.");
  return { ...base, fingerprint };
}

/**
 * Plan selected, exactly-once writes. Callers must persist and reread the returned rollback manifest
 * before applying any write, then build one receipt only after every target verifies.
 */
export function planWorldStateApplication(
  changeSet: WorldStateChangeSet,
  review: WorldStateReview,
  currentTargets: readonly WorldStateTargetSnapshot[],
  priorReceipts: readonly WorldStateApplicationReceipt[] = []
): WorldStateApplicationPlanningResult {
  const issues: WorldStatePlanIssue[] = [];
  if (review.changeSetId !== changeSet.id || review.changeSetFingerprint !== changeSet.fingerprint) {
    return {
      status: "blocked",
      issues: [{ code: "review-mismatch", message: "Review does not bind the current change-set fingerprint." }]
    };
  }
  const { applicationId, approvedChangeIds, rejectedChangeIds } = applicationIdentity(changeSet, review);
  const matchingReceipts = priorReceipts
    .map((receipt) => validateWorldStateApplicationReceipt(receipt))
    .filter((receipt) => receipt.applicationId === applicationId);
  if (matchingReceipts.length > 1) {
    return {
      status: "blocked",
      issues: [{ code: "conflict", message: `Application ${applicationId} has duplicate durable receipts.` }]
    };
  }
  const replay = matchingReceipts[0];
  if (replay && (replay.changeSetId !== changeSet.id || replay.reviewId !== review.id)) {
    return {
      status: "blocked",
      issues: [{ code: "conflict", message: `Application receipt ${replay.id} does not bind the reviewed change set.` }]
    };
  }
  if (replay) return { status: "already-applied", applicationId, receipt: replay };
  if (approvedChangeIds.length === 0) return { status: "nothing-to-apply", rejectedChangeIds };

  const changesById = new Map(changeSet.changes.map((change) => [change.id, change]));
  const snapshots = normalizedSnapshots(currentTargets);
  const writes: WorldStateWritePlan[] = [];
  for (const changeId of approvedChangeIds) {
    const change = changesById.get(changeId);
    if (!change) {
      issues.push({ code: "review-mismatch", changeId, message: `Approved change ${changeId} is absent from the change set.` });
      continue;
    }
    if (change.conflicts.length > 0 || change.freshness === "stale") {
      issues.push({
        code: "conflict",
        changeId,
        path: change.targetPath,
        message: `Approved change ${changeId} is conflicted or stale and cannot be applied.`
      });
      continue;
    }
    const snapshot = snapshots.get(change.targetPath.toLowerCase());
    if (!snapshot) {
      issues.push({
        code: "missing-target",
        changeId,
        path: change.targetPath,
        message: `Current bytes for ${change.targetPath} were not supplied.`
      });
      continue;
    }
    const actualHash = hashWorldStateValue(snapshot.value);
    if (actualHash !== change.currentHash || snapshot.value !== change.currentValue) {
      issues.push({
        code: "stale-target",
        changeId,
        path: change.targetPath,
        message: `Target ${change.targetPath} changed after review; expected ${change.currentHash}, received ${actualHash}.`
      });
      continue;
    }
    writes.push({
      changeId,
      path: change.targetPath,
      beforeValue: change.currentValue,
      afterValue: change.proposedValue,
      beforeHash: change.currentHash,
      afterHash: change.proposedHash
    });
  }
  if (issues.length > 0) return { status: "blocked", issues };
  writes.sort((left, right) => left.path.localeCompare(right.path));
  const rollbackManifest = buildRollbackManifest(applicationId, changeSet, review, writes);
  const rollbackManifestJson = serializeRollbackManifest(rollbackManifest);
  const identity = {
    applicationId,
    changeSetId: changeSet.id,
    reviewId: review.id,
    approvedChangeIds,
    writes: writes.map(({ changeId, path, beforeHash, afterHash }) => ({ changeId, path, beforeHash, afterHash })),
    rollbackManifestFingerprint: rollbackManifest.fingerprint
  };
  const base = {
    schemaVersion: WORLD_STATE_SCHEMA_VERSION,
    recordKind: "world-state-application-plan" as const,
    id: stableId("world-state-plan", identity),
    applicationId,
    changeSetId: changeSet.id,
    reviewId: review.id,
    approvedChangeIds,
    rejectedChangeIds,
    writes,
    rollbackManifestPath: `9-System/Recovery/Veiled Chicago 4.0/${changeSet.id}.rollback.json`,
    rollbackManifest,
    rollbackManifestJson,
    executionOrder: [
      "write-rollback-manifest",
      "reread-rollback-manifest",
      "verify-rollback-manifest",
      "apply-selected-writes",
      "verify-selected-writes",
      "append-application-receipt"
    ] as const
  };
  return { status: "ready", plan: withFingerprint(base) };
}

/** Create the single replay guard only after all selected writes match their proposed bytes. */
export function buildWorldStateApplicationReceipt(
  plan: WorldStateApplicationPlan,
  actualTargets: readonly WorldStateTargetSnapshot[],
  appliedAt: string
): WorldStateApplicationReceipt {
  const timestamp = canonicalTimestamp(appliedAt, "appliedAt");
  const snapshots = normalizedSnapshots(actualTargets);
  const targetHashes: Record<string, string> = {};
  for (const write of plan.writes) {
    const snapshot = snapshots.get(write.path.toLowerCase());
    invariant(snapshot !== undefined, `Applied target ${write.path} is missing during verification.`);
    const actualHash = hashWorldStateValue(snapshot.value);
    invariant(
      snapshot.value === write.afterValue && actualHash === write.afterHash,
      `Applied target ${write.path} does not match the reviewed after bytes.`
    );
    targetHashes[write.path] = actualHash;
  }
  const identity = { applicationId: plan.applicationId, planFingerprint: plan.fingerprint };
  const base = {
    schemaVersion: WORLD_STATE_SCHEMA_VERSION,
    recordKind: "world-state-application-receipt" as const,
    id: stableId("world-state-application-receipt", identity),
    applicationId: plan.applicationId,
    planFingerprint: plan.fingerprint,
    changeSetId: plan.changeSetId,
    reviewId: plan.reviewId,
    appliedChangeIds: plan.approvedChangeIds.slice().sort((left, right) => left.localeCompare(right)),
    targetHashes,
    appliedAt: timestamp,
    status: "applied" as const
  };
  return withFingerprint(base);
}

export function serializeRollbackManifest(manifest: WorldStateRollbackManifest): string {
  validateRollbackManifest(manifest);
  return `${canonicalJson(manifest)}\n`;
}

/** Prove that the durable manifest was reread unchanged before any canonical replacement. */
export function verifyWorldStateRollbackReadback(
  plan: WorldStateApplicationPlan,
  serializedReadback: string
): WorldStateRollbackManifest {
  const reread = parseRollbackManifest(serializedReadback);
  invariant(reread.id === plan.rollbackManifest.id, "Reread rollback manifest ID does not match the application plan.");
  invariant(
    reread.fingerprint === plan.rollbackManifest.fingerprint,
    "Reread rollback manifest fingerprint does not match the application plan."
  );
  invariant(reread.applicationId === plan.applicationId, "Reread rollback manifest binds a different application.");
  invariant(
    serializeRollbackManifest(reread) === plan.rollbackManifestJson && serializedReadback === plan.rollbackManifestJson,
    "Reread rollback manifest bytes are not the canonical reviewed manifest."
  );
  return reread;
}

export function parseRollbackManifest(serialized: string): WorldStateRollbackManifest {
  assertBoundedString(serialized, "Serialized rollback manifest", MAX_VALUE_BYTES);
  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized);
  } catch {
    throw new Error("Serialized rollback manifest is not valid JSON.");
  }
  return validateRollbackManifest(parsed);
}

export function validateRollbackManifest(value: unknown): WorldStateRollbackManifest {
  assertPlainRecord(value, "Rollback manifest");
  assertExactKeys(
    value,
    [
      "schemaVersion",
      "recordKind",
      "id",
      "applicationId",
      "changeSetId",
      "changeSetFingerprint",
      "reviewId",
      "reviewFingerprint",
      "createdAt",
      "targets",
      "fingerprint"
    ],
    "Rollback manifest"
  );
  invariant(value.schemaVersion === WORLD_STATE_SCHEMA_VERSION, "Rollback manifest schema version is unsupported.");
  invariant(value.recordKind === "world-state-rollback-manifest", "Rollback manifest record kind is invalid.");
  const id = validId(value.id, "Rollback manifest id");
  const applicationId = validId(value.applicationId, "Rollback manifest applicationId");
  const changeSetId = validId(value.changeSetId, "Rollback manifest changeSetId");
  const changeSetFingerprint = validHash(value.changeSetFingerprint, "Rollback manifest changeSetFingerprint");
  const reviewId = validId(value.reviewId, "Rollback manifest reviewId");
  const reviewFingerprint = validHash(value.reviewFingerprint, "Rollback manifest reviewFingerprint");
  const createdAt = canonicalTimestamp(value.createdAt, "Rollback manifest createdAt");
  invariant(Array.isArray(value.targets) && value.targets.length > 0, "Rollback manifest requires at least one target.");
  const targets = value.targets.map((entry, index): RollbackManifestTarget => {
    assertPlainRecord(entry, `Rollback manifest targets[${index}]`);
    assertExactKeys(
      entry,
      ["changeId", "path", "encoding", "beforeBytesBase64", "beforeByteLength", "beforeHash", "afterHash"],
      `Rollback manifest targets[${index}]`
    );
    invariant(entry.encoding === "base64", `Rollback manifest targets[${index}] has unsupported encoding.`);
    const changeId = validId(entry.changeId, `Rollback manifest targets[${index}].changeId`);
    const path = normalizedTargetPath(entry.path, `Rollback manifest targets[${index}].path`);
    assertBoundedString(entry.beforeBytesBase64, `Rollback manifest targets[${index}].beforeBytesBase64`, MAX_VALUE_BYTES * 2, true);
    invariant(
      typeof entry.beforeByteLength === "number" && Number.isSafeInteger(entry.beforeByteLength) && entry.beforeByteLength >= 0,
      `Rollback manifest targets[${index}].beforeByteLength is invalid.`
    );
    const bytes = Buffer.from(entry.beforeBytesBase64, "base64");
    invariant(bytes.toString("base64") === entry.beforeBytesBase64, `Rollback manifest target ${path} has non-canonical base64.`);
    invariant(bytes.byteLength === entry.beforeByteLength, `Rollback manifest target ${path} byte length does not match.`);
    const beforeValue = bytes.toString("utf8");
    invariant(Buffer.from(beforeValue, "utf8").equals(bytes), `Rollback manifest target ${path} is not canonical UTF-8.`);
    const beforeHash = validHash(entry.beforeHash, `Rollback manifest targets[${index}].beforeHash`);
    invariant(hashWorldStateValue(beforeValue) === beforeHash, `Rollback manifest target ${path} before hash does not match.`);
    const afterHash = validHash(entry.afterHash, `Rollback manifest targets[${index}].afterHash`);
    return {
      changeId,
      path,
      encoding: "base64",
      beforeBytesBase64: entry.beforeBytesBase64,
      beforeByteLength: entry.beforeByteLength,
      beforeHash,
      afterHash
    };
  });
  invariant(new Set(targets.map((target) => target.path.toLowerCase())).size === targets.length, "Rollback manifest repeats a target path.");
  const fingerprint = validHash(value.fingerprint, "Rollback manifest fingerprint");
  const base = {
    schemaVersion: WORLD_STATE_SCHEMA_VERSION,
    recordKind: "world-state-rollback-manifest" as const,
    id,
    applicationId,
    changeSetId,
    changeSetFingerprint,
    reviewId,
    reviewFingerprint,
    createdAt,
    targets
  };
  invariant(hashRecord(base) === fingerprint, "Rollback manifest fingerprint does not match its exact contents.");
  return { ...base, fingerprint };
}

/** Build a fail-closed byte-for-byte restore plan from a reread manifest. */
export function buildWorldStateRestorePlan(
  manifestInput: WorldStateRollbackManifest,
  currentTargets: readonly WorldStateTargetSnapshot[]
): WorldStateRestorePlan {
  const manifest = validateRollbackManifest(manifestInput);
  const snapshots = normalizedSnapshots(currentTargets);
  const writes = manifest.targets.map((target) => {
    const snapshot = snapshots.get(target.path.toLowerCase());
    invariant(snapshot !== undefined, `Restore target ${target.path} is missing.`);
    const currentHash = hashWorldStateValue(snapshot.value);
    invariant(
      currentHash === target.afterHash || currentHash === target.beforeHash,
      `Restore target ${target.path} is neither reviewed before nor reviewed after bytes; received ${currentHash}.`
    );
    const restoreValue = Buffer.from(target.beforeBytesBase64, "base64").toString("utf8");
    invariant(hashWorldStateValue(restoreValue) === target.beforeHash, `Restore bytes for ${target.path} failed verification.`);
    return {
      changeId: target.changeId,
      path: target.path,
      expectedCurrentHash: currentHash,
      restoreValue,
      restoreHash: target.beforeHash
    };
  });
  const identity = { rollbackManifestId: manifest.id, applicationId: manifest.applicationId, writes };
  const base = {
    schemaVersion: WORLD_STATE_SCHEMA_VERSION,
    recordKind: "world-state-restore-plan" as const,
    id: stableId("world-state-restore", identity),
    rollbackManifestId: manifest.id,
    applicationId: manifest.applicationId,
    writes
  };
  return withFingerprint(base);
}

/** Verify that a completed restore is byte-identical to every manifest baseline. */
export function verifyWorldStateRestore(
  restorePlan: WorldStateRestorePlan,
  restoredTargets: readonly WorldStateTargetSnapshot[]
): boolean {
  const snapshots = normalizedSnapshots(restoredTargets);
  return restorePlan.writes.every((write) => {
    const snapshot = snapshots.get(write.path.toLowerCase());
    return snapshot !== undefined && snapshot.value === write.restoreValue && hashWorldStateValue(snapshot.value) === write.restoreHash;
  });
}
