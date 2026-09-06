import { createHash } from "node:crypto";

export const EVIDENCE_LEDGER_SCHEMA_VERSION = 1 as const;
export const LEGACY_DM_SELECTION_AUTHORITY_MODE = "dm-selected-from-live-handoff" as const;

export const EVIDENCE_TYPES = [
  "table-fact",
  "selection",
  "open-question",
  "ruling",
  "integration-failure"
] as const;
export type EvidenceType = (typeof EVIDENCE_TYPES)[number];

export const AUTHORITY_MODES = [
  "played-observation",
  "explicit-human-confirmation",
  "player-declaration",
  "dm-selection-live-handoff",
  "dm-ruling"
] as const;
export type AuthorityMode = (typeof AUTHORITY_MODES)[number];

export const SELECTION_AUTHORITY_MODES = ["player-declaration", "dm-selection-live-handoff"] as const;
export type SelectionAuthorityMode = (typeof SELECTION_AUTHORITY_MODES)[number];

export const REVIEW_STATUSES = ["pending", "approved", "rejected", "conflicted", "stale", "superseded"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];
export type FinalReviewStatus = Exclude<ReviewStatus, "pending">;

export const EVIDENCE_AUDIENCES = ["dm", "players", "both"] as const;
export type EvidenceAudience = (typeof EVIDENCE_AUDIENCES)[number];

export type EvidenceSource =
  | { readonly path: string; readonly runtimeOrigin?: never }
  | { readonly path?: never; readonly runtimeOrigin: string };

export type EvidenceContext =
  | { readonly kind: "attendance"; readonly participant: string; readonly status: "present" | "absent" | "uncertain"; readonly observationSource: string }
  | { readonly kind: "ruling"; readonly scope: string; readonly expiry: string; readonly citedSource: string; readonly laterReview: "needed" | "not-needed" | "uncertain" };

export interface EvidenceRecord {
  readonly schemaVersion: 1;
  readonly recordKind: "evidence";
  readonly id: string;
  readonly evidenceType: EvidenceType;
  readonly authorityMode: AuthorityMode;
  readonly audience: EvidenceAudience;
  readonly actor: string;
  readonly sessionOrConcern: string;
  readonly source: EvidenceSource;
  readonly sourceSnapshotHash: string;
  readonly payloadVerbatim: string;
  readonly captureTimestamp: string;
  readonly occurrenceId?: string;
  readonly context?: EvidenceContext;
  readonly disposition: "pending";
  readonly reviewStatus: "pending";
  readonly fingerprint: string;
}

export interface AcceptedSelectionSnapshot {
  readonly evidenceId: string;
  readonly authorityMode: SelectionAuthorityMode;
  readonly audience: EvidenceAudience;
  readonly actor: string;
  readonly source: EvidenceSource;
  readonly sessionOrConcern: string;
  readonly payloadVerbatim: string;
  readonly captureTimestamp: string;
  readonly sourceSnapshotHash: string;
  readonly disposition: "accepted";
  readonly reviewStatus: "approved";
  readonly evidenceFingerprint: string;
}

export interface EvidenceReviewRecord {
  readonly schemaVersion: 1;
  readonly recordKind: "review";
  readonly id: string;
  readonly evidenceId: string;
  readonly evidenceFingerprint: string;
  readonly reviewStatus: FinalReviewStatus;
  readonly disposition: "accepted" | "rejected" | "conflict-recorded" | "stale" | "superseded";
  readonly reviewer: string;
  readonly reviewedAt: string;
  readonly sourceSnapshotHashAtReview: string;
  readonly priorReviewSetHash: string;
  readonly reason: string;
  readonly acceptedSelection: AcceptedSelectionSnapshot | null;
  readonly fingerprint: string;
}

export const PROPOSAL_CLAIM_CLASSES = ["observed", "confirmed", "inferred-consequence", "operational"] as const;
export type ProposalClaimClass = (typeof PROPOSAL_CLAIM_CLASSES)[number];

export interface CanonProposalRecord {
  readonly schemaVersion: 1;
  readonly recordKind: "proposal";
  readonly id: string;
  readonly evidenceIds: readonly string[];
  readonly targetPath: string;
  readonly targetVersionHash: string;
  readonly currentValue: string;
  readonly proposedValue: string;
  readonly exactDiff: string;
  readonly affectedBacklinks: readonly string[];
  readonly claimClass: ProposalClaimClass;
  readonly reviewStatus: "pending";
  readonly createdAt: string;
  readonly fingerprint: string;
}

export interface MutationReceiptRecord {
  readonly schemaVersion: 1;
  readonly recordKind: "receipt";
  readonly id: string;
  readonly operation: string;
  readonly mutationId: string;
  readonly subjectIds: readonly string[];
  readonly actor: string;
  readonly timestamp: string;
  readonly outcome: "success";
  readonly resultHash: string;
  readonly fingerprint: string;
}

export type ConflictCandidateRecord =
  | EvidenceRecord
  | EvidenceReviewRecord
  | CanonProposalRecord
  | MutationReceiptRecord;

/** A visible block record. It carries no approval and cannot unlock a workflow. */
export interface LedgerConflictRecord {
  readonly schemaVersion: 1;
  readonly recordKind: "conflict";
  readonly id: string;
  readonly conflictType: "external-identity";
  readonly externalIdentityHash: string;
  readonly existingRecordId: string;
  readonly candidateRecordId: string;
  readonly existingFingerprint: string;
  readonly candidateFingerprint: string;
  readonly candidateRecord: ConflictCandidateRecord;
  readonly reason: string;
  readonly detectedAt: string;
  readonly disposition: "blocked";
  readonly reviewStatus: "conflicted";
  readonly fingerprint: string;
}

export type LedgerRecord =
  | EvidenceRecord
  | EvidenceReviewRecord
  | CanonProposalRecord
  | MutationReceiptRecord
  | LedgerConflictRecord;
export type LedgerRecordKind = LedgerRecord["recordKind"];

export const EVIDENCE_LEDGER_LIMITS = {
  actorCharacters: 160,
  sessionOrConcernCharacters: 240,
  pathCharacters: 1_024,
  runtimeOriginCharacters: 256,
  payloadCharacters: 32_768,
  reasonCharacters: 2_048,
  valueCharacters: 65_536,
  diffCharacters: 131_072,
  operationCharacters: 128,
  mutationIdCharacters: 256,
  idsPerRecord: 128,
  backlinksPerProposal: 512,
  recordsPerJsonl: 100_000,
  jsonlBytes: 64 * 1024 * 1024,
  lineBytes: 512 * 1024,
  maximumFreshnessMs: 366 * 24 * 60 * 60 * 1_000
} as const;

const HASH_PATTERN = /^[0-9a-f]{64}$/u;
const RECORD_ID_PATTERN = /^vc4-(evidence|review|proposal|receipt|conflict)-[0-9a-f]{24}$/u;
const SAFE_RUNTIME_ORIGIN_PATTERN = /^[a-z][a-z0-9+.-]*:[A-Za-z0-9][A-Za-z0-9._:/-]*$/u;
const SAFE_OPERATION_PATTERN = /^[a-z][a-z0-9.-]*$/u;
const MANAGED_ROOTS = new Set(["1-Campaign", "2-World", "3-Library", "9-System"]);
const textEncoder = new TextEncoder();

function fail(message: string): never {
  throw new Error(message);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function canonicalFragment(value: unknown, seen: Set<object>): string {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) fail("Canonical JSON does not permit non-finite numbers.");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) fail("Canonical JSON does not permit cyclic arrays.");
    seen.add(value);
    const serialized = `[${value.map((entry) => canonicalFragment(entry, seen)).join(",")}]`;
    seen.delete(value);
    return serialized;
  }
  if (isPlainObject(value)) {
    if (seen.has(value)) fail("Canonical JSON does not permit cyclic objects.");
    seen.add(value);
    const serialized = `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalFragment(value[key], seen)}`)
      .join(",")}}`;
    seen.delete(value);
    return serialized;
  }
  fail(`Canonical JSON does not permit values of type ${typeof value}.`);
}

/** RFC-8259 JSON with recursively sorted object keys and no insignificant whitespace. */
export function stableCanonicalJson(value: unknown): string {
  return canonicalFragment(value, new Set<object>());
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function canonicalContentHash(value: unknown): string {
  return sha256Hex(stableCanonicalJson(value));
}

function assertNoUnpairedSurrogates(value: string, field: string): void {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) fail(`${field} contains an unpaired Unicode surrogate.`);
      index += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      fail(`${field} contains an unpaired Unicode surrogate.`);
    }
  }
}

function assertPrintable(value: string, field: string, allowLineBreaks: boolean): void {
  assertNoUnpairedSurrogates(value, field);
  const prohibited = allowLineBreaks
    ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u
    : /[\u0000-\u001f\u007f]/u;
  if (prohibited.test(value)) fail(`${field} contains prohibited control characters.`);
  if (value.includes("\r")) fail(`${field} must use LF rather than CR line endings.`);
}

function boundedString(
  value: unknown,
  field: string,
  maximum: number,
  options: { readonly empty?: boolean; readonly lineBreaks?: boolean } = {}
): string {
  if (typeof value !== "string") fail(`${field} must be a string.`);
  if (value.length > maximum) fail(`${field} exceeds the ${maximum}-character limit.`);
  assertPrintable(value, field, options.lineBreaks === true);
  if (options.empty !== true && value.trim().length === 0) fail(`${field} must not be empty.`);
  return value;
}

function normalizedLabel(value: unknown, field: string, maximum: number): string {
  const input = boundedString(value, field, maximum);
  const normalized = input.normalize("NFC").trim();
  if (normalized.length === 0) fail(`${field} must not be empty.`);
  return normalized;
}

function validateNormalizedLabel(value: unknown, field: string, maximum: number): string {
  const normalized = normalizedLabel(value, field, maximum);
  if (value !== normalized) fail(`${field} is not in normalized form.`);
  return normalized;
}

function hashString(value: unknown, field: string): string {
  const hash = boundedString(value, field, 64);
  if (!HASH_PATTERN.test(hash)) fail(`${field} must be a 64-character lowercase SHA-256 hash.`);
  return hash;
}

function canonicalTimestamp(value: unknown, field: string): string {
  const timestamp = boundedString(value, field, 24);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(timestamp)) {
    fail(`${field} must be a canonical UTC timestamp with millisecond precision.`);
  }
  const parsed = new Date(timestamp);
  if (!Number.isFinite(parsed.valueOf()) || parsed.toISOString() !== timestamp) {
    fail(`${field} is not a valid canonical UTC timestamp.`);
  }
  return timestamp;
}

function literal<T extends string>(value: unknown, field: string, values: readonly T[]): T {
  if (typeof value !== "string" || !(values as readonly string[]).includes(value)) {
    fail(`${field} must be one of: ${values.join(", ")}.`);
  }
  return value as T;
}

function objectValue(value: unknown, field: string): Record<string, unknown> {
  if (!isPlainObject(value)) fail(`${field} must be a plain object.`);
  return value;
}

function exactKeys(
  value: Record<string, unknown>,
  field: string,
  required: readonly string[],
  optional: readonly string[] = []
): void {
  const allowed = new Set([...required, ...optional]);
  for (const key of required) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) fail(`${field} is missing required field ${key}.`);
  }
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) fail(`${field} contains unsupported field ${key}.`);
  }
}

function uniqueSortedStrings(
  values: unknown,
  field: string,
  maximum: number,
  validator: (value: unknown) => string,
  allowEmpty = false
): string[] {
  if (!Array.isArray(values)) fail(`${field} must be an array.`);
  if (!allowEmpty && values.length === 0) fail(`${field} must contain at least one entry.`);
  if (values.length > maximum) fail(`${field} exceeds the ${maximum}-entry limit.`);
  const normalized = values.map((entry) => validator(entry));
  if (new Set(normalized).size !== normalized.length) fail(`${field} must contain unique entries.`);
  return [...normalized].sort((left, right) => left.localeCompare(right, "en-US"));
}

export function normalizeLedgerPath(value: unknown): string {
  const path = normalizedLabel(value, "source path", EVIDENCE_LEDGER_LIMITS.pathCharacters);
  if (path.startsWith("/") || path.endsWith("/") || path.includes("\\") || path.includes("//")) {
    fail("source path must be a normalized vault-relative path using single forward slashes.");
  }
  const segments = path.split("/");
  if (!MANAGED_ROOTS.has(segments[0] ?? "")) fail("source path must remain below one of the four managed roots.");
  if (segments.some((segment) => segment.length === 0 || segment === "." || segment === "..")) {
    fail("source path contains an unsafe path segment.");
  }
  if (segments.some((segment) => segment.toLocaleLowerCase("en-US") === ".obsidian")) {
    fail("source path cannot target Obsidian configuration state.");
  }
  return path;
}

function validateLedgerPath(value: unknown, field = "source path"): string {
  const normalized = normalizeLedgerPath(value);
  if (value !== normalized) fail(`${field} is not in normalized form.`);
  return normalized;
}

export function normalizeRuntimeOrigin(value: unknown): string {
  const origin = normalizedLabel(value, "runtime origin", EVIDENCE_LEDGER_LIMITS.runtimeOriginCharacters);
  if (!SAFE_RUNTIME_ORIGIN_PATTERN.test(origin)) {
    fail("runtime origin must be a bounded explicit origin such as control-plane:selection-modal.");
  }
  return origin;
}

function validateRuntimeOrigin(value: unknown): string {
  const normalized = normalizeRuntimeOrigin(value);
  if (value !== normalized) fail("runtime origin is not in normalized form.");
  return normalized;
}

function normalizeSource(value: unknown): EvidenceSource {
  const source = objectValue(value, "source");
  exactKeys(source, "source", [], ["path", "runtimeOrigin"]);
  const hasPath = Object.prototype.hasOwnProperty.call(source, "path");
  const hasRuntime = Object.prototype.hasOwnProperty.call(source, "runtimeOrigin");
  if (hasPath === hasRuntime) fail("source must contain exactly one of path or runtimeOrigin.");
  return hasPath ? { path: normalizeLedgerPath(source.path) } : { runtimeOrigin: normalizeRuntimeOrigin(source.runtimeOrigin) };
}

function validateSource(value: unknown): EvidenceSource {
  const source = objectValue(value, "source");
  exactKeys(source, "source", [], ["path", "runtimeOrigin"]);
  const hasPath = Object.prototype.hasOwnProperty.call(source, "path");
  const hasRuntime = Object.prototype.hasOwnProperty.call(source, "runtimeOrigin");
  if (hasPath === hasRuntime) fail("source must contain exactly one of path or runtimeOrigin.");
  return hasPath ? { path: validateLedgerPath(source.path) } : { runtimeOrigin: validateRuntimeOrigin(source.runtimeOrigin) };
}

export function evidenceSourceIdentity(source: EvidenceSource): string {
  const validated = validateSource(source);
  return "path" in validated ? `path:${validated.path}` : `runtime:${validated.runtimeOrigin}`;
}

function recordId(value: unknown, expectedKind?: LedgerRecordKind): string {
  const id = boundedString(value, "record id", 48);
  const match = RECORD_ID_PATTERN.exec(id);
  if (!match) fail("record id must use vc4-<kind>-<24 lowercase hex> format.");
  if (expectedKind !== undefined && match[1] !== expectedKind) fail(`record id kind must be ${expectedKind}.`);
  return id;
}

function createRecordId(kind: LedgerRecordKind, identityPayload: unknown): string {
  return `vc4-${kind}-${canonicalContentHash(identityPayload).slice(0, 24)}`;
}

function recordFingerprint(recordWithoutFingerprint: unknown): string {
  return canonicalContentHash(recordWithoutFingerprint);
}

function evidenceIdentity(record: Omit<EvidenceRecord, "id" | "captureTimestamp" | "disposition" | "reviewStatus" | "fingerprint">): unknown {
  return {
    schemaVersion: record.schemaVersion,
    recordKind: record.recordKind,
    evidenceType: record.evidenceType,
    authorityMode: record.authorityMode,
    audience: record.audience,
    actor: record.actor,
    sessionOrConcern: record.sessionOrConcern,
    source: record.source,
    sourceSnapshotHash: record.sourceSnapshotHash,
    payloadVerbatim: record.payloadVerbatim,
    ...(record.occurrenceId === undefined ? {} : { occurrenceId: record.occurrenceId }),
    ...(record.context === undefined ? {} : { context: record.context })
  };
}

export function validateEvidenceContext(value: unknown, evidenceType: EvidenceType): EvidenceContext {
  const context = objectValue(value, "evidence context");
  const text = (field: string): string => {
    const result = boundedString(context[field], `context ${field}`, 2_048, { lineBreaks: true });
    if (!result.trim()) fail(`context ${field} must not be blank; state unknown explicitly where appropriate.`);
    return result;
  };
  if (context.kind === "attendance" && evidenceType === "table-fact") {
    exactKeys(context, "attendance context", ["kind", "participant", "status", "observationSource"]);
    return { kind: "attendance", participant: text("participant"), status: literal(context.status, "attendance status", ["present", "absent", "uncertain"]), observationSource: text("observationSource") };
  }
  if (context.kind === "ruling" && evidenceType === "ruling") {
    exactKeys(context, "ruling context", ["kind", "scope", "expiry", "citedSource", "laterReview"]);
    return { kind: "ruling", scope: text("scope"), expiry: text("expiry"), citedSource: text("citedSource"), laterReview: literal(context.laterReview, "later review", ["needed", "not-needed", "uncertain"]) };
  }
  fail("Attendance context requires table-fact evidence; ruling context requires ruling evidence.");
}

export function rulingExpiryReview(record: EvidenceRecord): "Declared expired" | "Declared continuing" | "Needs interpretation" | null {
  if (record.evidenceType !== "ruling") return null;
  if (!record.context) return "Needs interpretation";
  const context = validateEvidenceContext(record.context, record.evidenceType);
  if (context.kind !== "ruling") return "Needs interpretation";
  const declaration = context.expiry.trim().toLowerCase();
  if (declaration === "expired") return "Declared expired";
  if (declaration === "continuing") return "Declared continuing";
  return "Needs interpretation";
}

export function evidenceContextSummary(record: EvidenceRecord): string {
  if (!record.context) return "No structured attendance or ruling context was recorded; do not infer it.";
  const context = validateEvidenceContext(record.context, record.evidenceType);
  if (context.kind === "attendance") return `Attendance: ${context.participant} — ${context.status}. Observation source: ${context.observationSource}. Applies only to ${record.sessionOrConcern}; uncertainty remains unresolved.`;
  return `Ruling scope: ${context.scope}. Expiry / ending condition: ${context.expiry}. Expiry review: ${rulingExpiryReview(record)}; no ending event is inferred. Cited source: ${context.citedSource}. Later review: ${context.laterReview}. This does not adopt a lasting campaign rule.`;
}

function reviewDisposition(status: FinalReviewStatus): EvidenceReviewRecord["disposition"] {
  switch (status) {
    case "approved":
      return "accepted";
    case "rejected":
      return "rejected";
    case "conflicted":
      return "conflict-recorded";
    case "stale":
      return "stale";
    case "superseded":
      return "superseded";
  }
}

function isSelectionMode(value: AuthorityMode): value is SelectionAuthorityMode {
  return (SELECTION_AUTHORITY_MODES as readonly string[]).includes(value);
}

function assertEvidenceAuthorityCompatibility(evidenceType: EvidenceType, authorityMode: AuthorityMode): void {
  if (evidenceType === "selection" && !isSelectionMode(authorityMode)) {
    fail("selection evidence requires player-declaration or dm-selection-live-handoff authority.");
  }
  if (evidenceType !== "selection" && isSelectionMode(authorityMode)) {
    fail("selection authority modes cannot be used for non-selection evidence.");
  }
}

export interface EvidenceRecordInput {
  readonly evidenceType: EvidenceType;
  readonly authorityMode: AuthorityMode;
  readonly audience: EvidenceAudience;
  readonly actor: string;
  readonly sessionOrConcern: string;
  readonly source: EvidenceSource;
  readonly sourceSnapshotHash: string;
  readonly payloadVerbatim: string;
  readonly captureTimestamp: string;
  readonly occurrenceId?: string;
  readonly context?: EvidenceContext;
}

function occurrenceIdentity(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)) {
    fail("occurrenceId must be a lowercase UUID.");
  }
  return value;
}

export function createEvidenceRecord(input: EvidenceRecordInput): EvidenceRecord {
  const evidenceType = literal(input.evidenceType, "evidenceType", EVIDENCE_TYPES);
  const authorityMode = literal(input.authorityMode, "authorityMode", AUTHORITY_MODES);
  assertEvidenceAuthorityCompatibility(evidenceType, authorityMode);
  const core = {
    schemaVersion: EVIDENCE_LEDGER_SCHEMA_VERSION,
    recordKind: "evidence" as const,
    evidenceType,
    authorityMode,
    audience: literal(input.audience, "audience", EVIDENCE_AUDIENCES),
    actor: normalizedLabel(input.actor, "actor", EVIDENCE_LEDGER_LIMITS.actorCharacters),
    sessionOrConcern: normalizedLabel(
      input.sessionOrConcern,
      "sessionOrConcern",
      EVIDENCE_LEDGER_LIMITS.sessionOrConcernCharacters
    ),
    source: normalizeSource(input.source),
    sourceSnapshotHash: hashString(input.sourceSnapshotHash, "sourceSnapshotHash"),
    ...(input.occurrenceId === undefined ? {} : { occurrenceId: occurrenceIdentity(input.occurrenceId) }),
    ...(input.context === undefined ? {} : { context: validateEvidenceContext(input.context, evidenceType) }),
    payloadVerbatim: boundedString(
      input.payloadVerbatim,
      "payloadVerbatim",
      EVIDENCE_LEDGER_LIMITS.payloadCharacters,
      { lineBreaks: true }
    )
  };
  const id = createRecordId("evidence", evidenceIdentity(core));
  const withoutFingerprint = {
    ...core,
    id,
    captureTimestamp: canonicalTimestamp(input.captureTimestamp, "captureTimestamp"),
    disposition: "pending" as const,
    reviewStatus: "pending" as const
  };
  return { ...withoutFingerprint, fingerprint: recordFingerprint(withoutFingerprint) };
}

export interface NormalizedSelectionAuthorityMode {
  readonly authorityMode: SelectionAuthorityMode;
  readonly migratedFrom: typeof LEGACY_DM_SELECTION_AUTHORITY_MODE | null;
}

/** The legacy alias is accepted only when the caller explicitly selects legacy-migration mode. */
export function normalizeSelectionAuthorityMode(
  value: unknown,
  mode: "strict" | "legacy-migration" = "strict"
): NormalizedSelectionAuthorityMode {
  if ((SELECTION_AUTHORITY_MODES as readonly unknown[]).includes(value)) {
    return { authorityMode: value as SelectionAuthorityMode, migratedFrom: null };
  }
  if (value === LEGACY_DM_SELECTION_AUTHORITY_MODE) {
    if (mode !== "legacy-migration") {
      fail("Legacy dm-selected-from-live-handoff authority may only be normalized during explicit migration.");
    }
    return { authorityMode: "dm-selection-live-handoff", migratedFrom: LEGACY_DM_SELECTION_AUTHORITY_MODE };
  }
  fail("selection authority must be player-declaration or dm-selection-live-handoff.");
}

export interface LegacySelectionMigrationInput extends Omit<EvidenceRecordInput, "evidenceType" | "authorityMode"> {
  readonly authorityMode: unknown;
}

export interface LegacySelectionMigrationResult {
  readonly record: EvidenceRecord;
  readonly migratedFrom: typeof LEGACY_DM_SELECTION_AUTHORITY_MODE | null;
}

/** Produces a pending schema-1 record; migration never grants approval. */
export function migrateLegacySelectionEvidence(input: LegacySelectionMigrationInput): LegacySelectionMigrationResult {
  const normalized = normalizeSelectionAuthorityMode(input.authorityMode, "legacy-migration");
  return {
    record: createEvidenceRecord({ ...input, evidenceType: "selection", authorityMode: normalized.authorityMode }),
    migratedFrom: normalized.migratedFrom
  };
}

export function validateEvidenceRecord(value: unknown): EvidenceRecord {
  const object = objectValue(value, "evidence record");
  exactKeys(object, "evidence record", [
    "schemaVersion",
    "recordKind",
    "id",
    "evidenceType",
    "authorityMode",
    "audience",
    "actor",
    "sessionOrConcern",
    "source",
    "sourceSnapshotHash",
    "payloadVerbatim",
    "captureTimestamp",
    "disposition",
    "reviewStatus",
    "fingerprint"
  ], ["occurrenceId", "context"]);
  if (object.schemaVersion !== EVIDENCE_LEDGER_SCHEMA_VERSION) fail("evidence record schemaVersion must be 1.");
  if (object.recordKind !== "evidence") fail("evidence record recordKind must be evidence.");
  const evidenceType = literal(object.evidenceType, "evidenceType", EVIDENCE_TYPES);
  const authorityMode = literal(object.authorityMode, "authorityMode", AUTHORITY_MODES);
  assertEvidenceAuthorityCompatibility(evidenceType, authorityMode);
  const record: EvidenceRecord = {
    schemaVersion: EVIDENCE_LEDGER_SCHEMA_VERSION,
    recordKind: "evidence",
    id: recordId(object.id, "evidence"),
    evidenceType,
    authorityMode,
    audience: literal(object.audience, "audience", EVIDENCE_AUDIENCES),
    actor: validateNormalizedLabel(object.actor, "actor", EVIDENCE_LEDGER_LIMITS.actorCharacters),
    sessionOrConcern: validateNormalizedLabel(
      object.sessionOrConcern,
      "sessionOrConcern",
      EVIDENCE_LEDGER_LIMITS.sessionOrConcernCharacters
    ),
    source: validateSource(object.source),
    sourceSnapshotHash: hashString(object.sourceSnapshotHash, "sourceSnapshotHash"),
    ...(Object.prototype.hasOwnProperty.call(object, "occurrenceId") ? { occurrenceId: occurrenceIdentity(object.occurrenceId) } : {}),
    ...(Object.prototype.hasOwnProperty.call(object, "context") ? { context: validateEvidenceContext(object.context, evidenceType) } : {}),
    payloadVerbatim: boundedString(
      object.payloadVerbatim,
      "payloadVerbatim",
      EVIDENCE_LEDGER_LIMITS.payloadCharacters,
      { lineBreaks: true }
    ),
    captureTimestamp: canonicalTimestamp(object.captureTimestamp, "captureTimestamp"),
    disposition: literal(object.disposition, "disposition", ["pending"] as const),
    reviewStatus: literal(object.reviewStatus, "reviewStatus", ["pending"] as const),
    fingerprint: hashString(object.fingerprint, "fingerprint")
  };
  const expectedId = createRecordId("evidence", evidenceIdentity(record));
  if (record.id !== expectedId) fail("evidence record id does not match its canonical identity payload.");
  const { fingerprint: _fingerprint, ...withoutFingerprint } = record;
  if (record.fingerprint !== recordFingerprint(withoutFingerprint)) {
    fail("evidence record fingerprint does not match its canonical content.");
  }
  return record;
}

function acceptedSelectionFromEvidenceUnchecked(evidence: EvidenceRecord): AcceptedSelectionSnapshot {
  if (evidence.evidenceType !== "selection" || !isSelectionMode(evidence.authorityMode)) {
    fail("Only selection evidence can produce an accepted selection snapshot.");
  }
  return {
    evidenceId: evidence.id,
    authorityMode: evidence.authorityMode,
    audience: evidence.audience,
    actor: evidence.actor,
    source: evidence.source,
    sessionOrConcern: evidence.sessionOrConcern,
    payloadVerbatim: evidence.payloadVerbatim,
    captureTimestamp: evidence.captureTimestamp,
    sourceSnapshotHash: evidence.sourceSnapshotHash,
    disposition: "accepted",
    reviewStatus: "approved",
    evidenceFingerprint: evidence.fingerprint
  };
}

export function acceptedSelectionFromEvidence(value: unknown): AcceptedSelectionSnapshot {
  return acceptedSelectionFromEvidenceUnchecked(validateEvidenceRecord(value));
}

function validateAcceptedSelection(value: unknown): AcceptedSelectionSnapshot {
  const object = objectValue(value, "accepted selection snapshot");
  exactKeys(object, "accepted selection snapshot", [
    "evidenceId",
    "authorityMode",
    "audience",
    "actor",
    "source",
    "sessionOrConcern",
    "payloadVerbatim",
    "captureTimestamp",
    "sourceSnapshotHash",
    "disposition",
    "reviewStatus",
    "evidenceFingerprint"
  ]);
  return {
    evidenceId: recordId(object.evidenceId, "evidence"),
    authorityMode: literal(object.authorityMode, "accepted selection authorityMode", SELECTION_AUTHORITY_MODES),
    audience: literal(object.audience, "accepted selection audience", EVIDENCE_AUDIENCES),
    actor: validateNormalizedLabel(object.actor, "accepted selection actor", EVIDENCE_LEDGER_LIMITS.actorCharacters),
    source: validateSource(object.source),
    sessionOrConcern: validateNormalizedLabel(
      object.sessionOrConcern,
      "accepted selection sessionOrConcern",
      EVIDENCE_LEDGER_LIMITS.sessionOrConcernCharacters
    ),
    payloadVerbatim: boundedString(
      object.payloadVerbatim,
      "accepted selection payloadVerbatim",
      EVIDENCE_LEDGER_LIMITS.payloadCharacters,
      { lineBreaks: true }
    ),
    captureTimestamp: canonicalTimestamp(object.captureTimestamp, "accepted selection captureTimestamp"),
    sourceSnapshotHash: hashString(object.sourceSnapshotHash, "accepted selection sourceSnapshotHash"),
    disposition: literal(object.disposition, "accepted selection disposition", ["accepted"] as const),
    reviewStatus: literal(object.reviewStatus, "accepted selection reviewStatus", ["approved"] as const),
    evidenceFingerprint: hashString(object.evidenceFingerprint, "accepted selection evidenceFingerprint")
  };
}

export interface EvidenceReviewPreview {
  readonly evidenceId: string;
  readonly evidenceFingerprint: string;
  readonly sourceSnapshotHash: string;
  readonly priorReviewSetHash: string;
}

export function reviewSetHash(reviews: readonly unknown[]): string {
  const validated = reviews.map((review) => validateEvidenceReviewRecord(review));
  return canonicalContentHash(validated.map(({ id, fingerprint }) => ({ id, fingerprint })));
}

export function createEvidenceReviewPreview(
  evidenceValue: unknown,
  currentSourceSnapshotHashValue: unknown,
  priorReviews: readonly unknown[]
): EvidenceReviewPreview {
  const evidence = validateEvidenceRecord(evidenceValue);
  const currentSourceSnapshotHash = hashString(currentSourceSnapshotHashValue, "currentSourceSnapshotHash");
  if (currentSourceSnapshotHash !== evidence.sourceSnapshotHash) {
    fail("Source changed before review preview; capture fresh evidence before reviewing.");
  }
  return {
    evidenceId: evidence.id,
    evidenceFingerprint: evidence.fingerprint,
    sourceSnapshotHash: currentSourceSnapshotHash,
    priorReviewSetHash: reviewSetHash(priorReviews)
  };
}

export interface EvidenceReviewRecordInput {
  readonly evidence: EvidenceRecord;
  readonly reviewStatus: FinalReviewStatus;
  readonly reviewer: string;
  readonly reviewedAt: string;
  readonly reason: string;
  readonly preview: EvidenceReviewPreview;
  readonly currentSourceSnapshotHash: string;
  readonly priorReviews: readonly EvidenceReviewRecord[];
}

export function createEvidenceReviewRecord(input: EvidenceReviewRecordInput): EvidenceReviewRecord {
  const evidence = validateEvidenceRecord(input.evidence);
  const reviewStatus = literal(input.reviewStatus, "reviewStatus", REVIEW_STATUSES.filter((status) => status !== "pending") as FinalReviewStatus[]);
  const currentSourceSnapshotHash = hashString(input.currentSourceSnapshotHash, "currentSourceSnapshotHash");
  const currentReviewSetHash = reviewSetHash(input.priorReviews);
  if (input.preview.evidenceId !== evidence.id || input.preview.evidenceFingerprint !== evidence.fingerprint) {
    fail("Evidence changed after review preview; reopen the review.");
  }
  if (
    input.preview.sourceSnapshotHash !== evidence.sourceSnapshotHash ||
    currentSourceSnapshotHash !== input.preview.sourceSnapshotHash
  ) {
    fail("Source changed after review preview; capture fresh evidence and reopen the review.");
  }
  if (input.preview.priorReviewSetHash !== currentReviewSetHash) {
    fail("Review set changed after review preview; reopen the review.");
  }
  const acceptedSelection =
    reviewStatus === "approved" && evidence.evidenceType === "selection"
      ? acceptedSelectionFromEvidenceUnchecked(evidence)
      : null;
  const core = {
    schemaVersion: EVIDENCE_LEDGER_SCHEMA_VERSION,
    recordKind: "review" as const,
    evidenceId: evidence.id,
    evidenceFingerprint: evidence.fingerprint,
    reviewStatus,
    disposition: reviewDisposition(reviewStatus),
    reviewer: normalizedLabel(input.reviewer, "reviewer", EVIDENCE_LEDGER_LIMITS.actorCharacters),
    sourceSnapshotHashAtReview: currentSourceSnapshotHash,
    priorReviewSetHash: currentReviewSetHash,
    reason: normalizedLabel(input.reason, "reason", EVIDENCE_LEDGER_LIMITS.reasonCharacters),
    acceptedSelection
  };
  const identity = { ...core };
  const id = createRecordId("review", identity);
  const withoutFingerprint = {
    ...core,
    id,
    reviewedAt: canonicalTimestamp(input.reviewedAt, "reviewedAt")
  };
  return { ...withoutFingerprint, fingerprint: recordFingerprint(withoutFingerprint) };
}

export function validateEvidenceReviewRecord(value: unknown): EvidenceReviewRecord {
  const object = objectValue(value, "review record");
  exactKeys(object, "review record", [
    "schemaVersion",
    "recordKind",
    "id",
    "evidenceId",
    "evidenceFingerprint",
    "reviewStatus",
    "disposition",
    "reviewer",
    "reviewedAt",
    "sourceSnapshotHashAtReview",
    "priorReviewSetHash",
    "reason",
    "acceptedSelection",
    "fingerprint"
  ]);
  if (object.schemaVersion !== EVIDENCE_LEDGER_SCHEMA_VERSION) fail("review record schemaVersion must be 1.");
  if (object.recordKind !== "review") fail("review record recordKind must be review.");
  const reviewStatus = literal(
    object.reviewStatus,
    "reviewStatus",
    REVIEW_STATUSES.filter((status) => status !== "pending") as FinalReviewStatus[]
  );
  const disposition = literal(object.disposition, "review disposition", [
    "accepted",
    "rejected",
    "conflict-recorded",
    "stale",
    "superseded"
  ] as const);
  if (disposition !== reviewDisposition(reviewStatus)) fail("review disposition does not match reviewStatus.");
  const acceptedSelection = object.acceptedSelection === null ? null : validateAcceptedSelection(object.acceptedSelection);
  if (reviewStatus !== "approved" && acceptedSelection !== null) {
    fail("Only an approved selection review may contain an accepted selection snapshot.");
  }
  const record: EvidenceReviewRecord = {
    schemaVersion: EVIDENCE_LEDGER_SCHEMA_VERSION,
    recordKind: "review",
    id: recordId(object.id, "review"),
    evidenceId: recordId(object.evidenceId, "evidence"),
    evidenceFingerprint: hashString(object.evidenceFingerprint, "evidenceFingerprint"),
    reviewStatus,
    disposition,
    reviewer: validateNormalizedLabel(object.reviewer, "reviewer", EVIDENCE_LEDGER_LIMITS.actorCharacters),
    reviewedAt: canonicalTimestamp(object.reviewedAt, "reviewedAt"),
    sourceSnapshotHashAtReview: hashString(object.sourceSnapshotHashAtReview, "sourceSnapshotHashAtReview"),
    priorReviewSetHash: hashString(object.priorReviewSetHash, "priorReviewSetHash"),
    reason: validateNormalizedLabel(object.reason, "reason", EVIDENCE_LEDGER_LIMITS.reasonCharacters),
    acceptedSelection,
    fingerprint: hashString(object.fingerprint, "fingerprint")
  };
  const { id: _id, reviewedAt: _reviewedAt, fingerprint: _fingerprint, ...identity } = record;
  const expectedId = createRecordId("review", identity);
  if (record.id !== expectedId) fail("review record id does not match its canonical identity payload.");
  const { fingerprint: _ignored, ...withoutFingerprint } = record;
  if (record.fingerprint !== recordFingerprint(withoutFingerprint)) {
    fail("review record fingerprint does not match its canonical content.");
  }
  return record;
}

export interface CanonProposalRecordInput {
  readonly evidenceIds: readonly string[];
  readonly targetPath: string;
  readonly targetVersionHash: string;
  readonly currentValue: string;
  readonly proposedValue: string;
  readonly exactDiff: string;
  readonly affectedBacklinks: readonly string[];
  readonly claimClass: ProposalClaimClass;
  readonly createdAt: string;
}

function evidenceIdValue(value: unknown): string {
  return recordId(value, "evidence");
}

export function createCanonProposalRecord(input: CanonProposalRecordInput): CanonProposalRecord {
  const core = {
    schemaVersion: EVIDENCE_LEDGER_SCHEMA_VERSION,
    recordKind: "proposal" as const,
    evidenceIds: uniqueSortedStrings(
      input.evidenceIds,
      "evidenceIds",
      EVIDENCE_LEDGER_LIMITS.idsPerRecord,
      evidenceIdValue
    ),
    targetPath: normalizeLedgerPath(input.targetPath),
    targetVersionHash: hashString(input.targetVersionHash, "targetVersionHash"),
    currentValue: boundedString(input.currentValue, "currentValue", EVIDENCE_LEDGER_LIMITS.valueCharacters, {
      empty: true,
      lineBreaks: true
    }),
    proposedValue: boundedString(input.proposedValue, "proposedValue", EVIDENCE_LEDGER_LIMITS.valueCharacters, {
      empty: true,
      lineBreaks: true
    }),
    exactDiff: boundedString(input.exactDiff, "exactDiff", EVIDENCE_LEDGER_LIMITS.diffCharacters, {
      lineBreaks: true
    }),
    affectedBacklinks: uniqueSortedStrings(
      input.affectedBacklinks,
      "affectedBacklinks",
      EVIDENCE_LEDGER_LIMITS.backlinksPerProposal,
      (value) => normalizeLedgerPath(value),
      true
    ),
    claimClass: literal(input.claimClass, "claimClass", PROPOSAL_CLAIM_CLASSES),
    reviewStatus: "pending" as const
  };
  const id = createRecordId("proposal", core);
  const withoutFingerprint = { ...core, id, createdAt: canonicalTimestamp(input.createdAt, "createdAt") };
  return { ...withoutFingerprint, fingerprint: recordFingerprint(withoutFingerprint) };
}

export function validateCanonProposalRecord(value: unknown): CanonProposalRecord {
  const object = objectValue(value, "proposal record");
  exactKeys(object, "proposal record", [
    "schemaVersion",
    "recordKind",
    "id",
    "evidenceIds",
    "targetPath",
    "targetVersionHash",
    "currentValue",
    "proposedValue",
    "exactDiff",
    "affectedBacklinks",
    "claimClass",
    "reviewStatus",
    "createdAt",
    "fingerprint"
  ]);
  if (object.schemaVersion !== EVIDENCE_LEDGER_SCHEMA_VERSION) fail("proposal record schemaVersion must be 1.");
  if (object.recordKind !== "proposal") fail("proposal record recordKind must be proposal.");
  const record: CanonProposalRecord = {
    schemaVersion: EVIDENCE_LEDGER_SCHEMA_VERSION,
    recordKind: "proposal",
    id: recordId(object.id, "proposal"),
    evidenceIds: uniqueSortedStrings(
      object.evidenceIds,
      "evidenceIds",
      EVIDENCE_LEDGER_LIMITS.idsPerRecord,
      evidenceIdValue
    ),
    targetPath: validateLedgerPath(object.targetPath, "targetPath"),
    targetVersionHash: hashString(object.targetVersionHash, "targetVersionHash"),
    currentValue: boundedString(object.currentValue, "currentValue", EVIDENCE_LEDGER_LIMITS.valueCharacters, {
      empty: true,
      lineBreaks: true
    }),
    proposedValue: boundedString(object.proposedValue, "proposedValue", EVIDENCE_LEDGER_LIMITS.valueCharacters, {
      empty: true,
      lineBreaks: true
    }),
    exactDiff: boundedString(object.exactDiff, "exactDiff", EVIDENCE_LEDGER_LIMITS.diffCharacters, {
      lineBreaks: true
    }),
    affectedBacklinks: uniqueSortedStrings(
      object.affectedBacklinks,
      "affectedBacklinks",
      EVIDENCE_LEDGER_LIMITS.backlinksPerProposal,
      (entry) => validateLedgerPath(entry, "affected backlink"),
      true
    ),
    claimClass: literal(object.claimClass, "claimClass", PROPOSAL_CLAIM_CLASSES),
    reviewStatus: literal(object.reviewStatus, "proposal reviewStatus", ["pending"] as const),
    createdAt: canonicalTimestamp(object.createdAt, "createdAt"),
    fingerprint: hashString(object.fingerprint, "fingerprint")
  };
  const { id: _id, createdAt: _createdAt, fingerprint: _fingerprint, ...identity } = record;
  if (record.id !== createRecordId("proposal", identity)) {
    fail("proposal record id does not match its canonical identity payload.");
  }
  const { fingerprint: _ignored, ...withoutFingerprint } = record;
  if (record.fingerprint !== recordFingerprint(withoutFingerprint)) {
    fail("proposal record fingerprint does not match its canonical content.");
  }
  return record;
}

export interface MutationReceiptRecordInput {
  readonly operation: string;
  readonly mutationId: string;
  readonly subjectIds: readonly string[];
  readonly actor: string;
  readonly timestamp: string;
  readonly resultHash: string;
}

function subjectIdValue(value: unknown): string {
  const id = boundedString(value, "subject id", 256);
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(id)) fail("subject id contains unsupported characters.");
  return id;
}

export function createMutationReceiptRecord(input: MutationReceiptRecordInput): MutationReceiptRecord {
  const operation = normalizedLabel(input.operation, "operation", EVIDENCE_LEDGER_LIMITS.operationCharacters);
  if (!SAFE_OPERATION_PATTERN.test(operation)) fail("operation must be a lowercase stable operation identifier.");
  const core = {
    schemaVersion: EVIDENCE_LEDGER_SCHEMA_VERSION,
    recordKind: "receipt" as const,
    operation,
    mutationId: subjectIdValue(
      boundedString(input.mutationId, "mutationId", EVIDENCE_LEDGER_LIMITS.mutationIdCharacters)
    ),
    subjectIds: uniqueSortedStrings(
      input.subjectIds,
      "subjectIds",
      EVIDENCE_LEDGER_LIMITS.idsPerRecord,
      subjectIdValue
    ),
    actor: normalizedLabel(input.actor, "actor", EVIDENCE_LEDGER_LIMITS.actorCharacters),
    outcome: "success" as const,
    resultHash: hashString(input.resultHash, "resultHash")
  };
  const id = createRecordId("receipt", core);
  const withoutFingerprint = { ...core, id, timestamp: canonicalTimestamp(input.timestamp, "timestamp") };
  return { ...withoutFingerprint, fingerprint: recordFingerprint(withoutFingerprint) };
}

export function validateMutationReceiptRecord(value: unknown): MutationReceiptRecord {
  const object = objectValue(value, "receipt record");
  exactKeys(object, "receipt record", [
    "schemaVersion",
    "recordKind",
    "id",
    "operation",
    "mutationId",
    "subjectIds",
    "actor",
    "timestamp",
    "outcome",
    "resultHash",
    "fingerprint"
  ]);
  if (object.schemaVersion !== EVIDENCE_LEDGER_SCHEMA_VERSION) fail("receipt record schemaVersion must be 1.");
  if (object.recordKind !== "receipt") fail("receipt record recordKind must be receipt.");
  const operation = validateNormalizedLabel(
    object.operation,
    "operation",
    EVIDENCE_LEDGER_LIMITS.operationCharacters
  );
  if (!SAFE_OPERATION_PATTERN.test(operation)) fail("operation must be a lowercase stable operation identifier.");
  const record: MutationReceiptRecord = {
    schemaVersion: EVIDENCE_LEDGER_SCHEMA_VERSION,
    recordKind: "receipt",
    id: recordId(object.id, "receipt"),
    operation,
    mutationId: subjectIdValue(object.mutationId),
    subjectIds: uniqueSortedStrings(
      object.subjectIds,
      "subjectIds",
      EVIDENCE_LEDGER_LIMITS.idsPerRecord,
      subjectIdValue
    ),
    actor: validateNormalizedLabel(object.actor, "actor", EVIDENCE_LEDGER_LIMITS.actorCharacters),
    timestamp: canonicalTimestamp(object.timestamp, "timestamp"),
    outcome: literal(object.outcome, "receipt outcome", ["success"] as const),
    resultHash: hashString(object.resultHash, "resultHash"),
    fingerprint: hashString(object.fingerprint, "fingerprint")
  };
  const { id: _id, timestamp: _timestamp, fingerprint: _fingerprint, ...identity } = record;
  if (record.id !== createRecordId("receipt", identity)) {
    fail("receipt record id does not match its canonical identity payload.");
  }
  const { fingerprint: _ignored, ...withoutFingerprint } = record;
  if (record.fingerprint !== recordFingerprint(withoutFingerprint)) {
    fail("receipt record fingerprint does not match its canonical content.");
  }
  return record;
}

function externalClaimIdentity(record: LedgerRecord): string {
  if (record.recordKind === "evidence" && record.evidenceType === "selection") {
    return `selection:${record.sessionOrConcern}`;
  }
  if (record.recordKind === "evidence" && record.occurrenceId !== undefined) return `occurrence:${record.occurrenceId}`;
  if (record.recordKind === "proposal") {
    return `proposal:${record.targetPath}:${record.evidenceIds.join(",")}`;
  }
  if (record.recordKind === "review") return `review:${record.evidenceId}:${record.reviewer}`;
  if (record.recordKind === "receipt") return `receipt:${record.operation}:${record.mutationId}`;
  return `${record.recordKind}:${record.id}`;
}

export interface LedgerConflictRecordInput {
  readonly existing: LedgerRecord;
  readonly candidate: LedgerRecord;
  readonly reason: string;
  readonly detectedAt: string;
}

export function createLedgerConflictRecord(input: LedgerConflictRecordInput): LedgerConflictRecord {
  const existing = validateLedgerRecord(input.existing);
  const candidate = validateLedgerRecord(input.candidate);
  if (candidate.recordKind === "conflict") fail("A conflict record cannot embed another conflict as its candidate.");
  const existingIdentity = externalClaimIdentity(existing);
  if (existingIdentity !== externalClaimIdentity(candidate)) {
    fail("A conflict record requires records that claim the same external identity.");
  }
  if (existing.id === candidate.id) fail("Identical record IDs are idempotent duplicates, not conflicts.");
  const core = {
    schemaVersion: EVIDENCE_LEDGER_SCHEMA_VERSION,
    recordKind: "conflict" as const,
    conflictType: "external-identity" as const,
    externalIdentityHash: sha256Hex(existingIdentity),
    existingRecordId: existing.id,
    candidateRecordId: candidate.id,
    existingFingerprint: existing.fingerprint,
    candidateFingerprint: candidate.fingerprint,
    candidateRecord: candidate,
    reason: normalizedLabel(input.reason, "conflict reason", EVIDENCE_LEDGER_LIMITS.reasonCharacters),
    disposition: "blocked" as const,
    reviewStatus: "conflicted" as const
  };
  const id = createRecordId("conflict", core);
  const withoutFingerprint = { ...core, id, detectedAt: canonicalTimestamp(input.detectedAt, "detectedAt") };
  return { ...withoutFingerprint, fingerprint: recordFingerprint(withoutFingerprint) };
}

export function validateLedgerConflictRecord(value: unknown): LedgerConflictRecord {
  const object = objectValue(value, "conflict record");
  exactKeys(object, "conflict record", [
    "schemaVersion",
    "recordKind",
    "id",
    "conflictType",
    "externalIdentityHash",
    "existingRecordId",
    "candidateRecordId",
    "existingFingerprint",
    "candidateFingerprint",
    "candidateRecord",
    "reason",
    "detectedAt",
    "disposition",
    "reviewStatus",
    "fingerprint"
  ]);
  if (object.schemaVersion !== EVIDENCE_LEDGER_SCHEMA_VERSION) fail("conflict record schemaVersion must be 1.");
  if (object.recordKind !== "conflict") fail("conflict record recordKind must be conflict.");
  const candidateObject = objectValue(object.candidateRecord, "conflict candidate record");
  let candidateRecord: ConflictCandidateRecord;
  switch (candidateObject.recordKind) {
    case "evidence":
      candidateRecord = validateEvidenceRecord(candidateObject);
      break;
    case "review":
      candidateRecord = validateEvidenceReviewRecord(candidateObject);
      break;
    case "proposal":
      candidateRecord = validateCanonProposalRecord(candidateObject);
      break;
    case "receipt":
      candidateRecord = validateMutationReceiptRecord(candidateObject);
      break;
    default:
      fail("conflict candidate record must be evidence, review, proposal, or receipt.");
  }
  const record: LedgerConflictRecord = {
    schemaVersion: EVIDENCE_LEDGER_SCHEMA_VERSION,
    recordKind: "conflict",
    id: recordId(object.id, "conflict"),
    conflictType: literal(object.conflictType, "conflictType", ["external-identity"] as const),
    externalIdentityHash: hashString(object.externalIdentityHash, "externalIdentityHash"),
    existingRecordId: recordId(object.existingRecordId),
    candidateRecordId: recordId(object.candidateRecordId),
    existingFingerprint: hashString(object.existingFingerprint, "existingFingerprint"),
    candidateFingerprint: hashString(object.candidateFingerprint, "candidateFingerprint"),
    candidateRecord,
    reason: validateNormalizedLabel(object.reason, "conflict reason", EVIDENCE_LEDGER_LIMITS.reasonCharacters),
    detectedAt: canonicalTimestamp(object.detectedAt, "detectedAt"),
    disposition: literal(object.disposition, "conflict disposition", ["blocked"] as const),
    reviewStatus: literal(object.reviewStatus, "conflict reviewStatus", ["conflicted"] as const),
    fingerprint: hashString(object.fingerprint, "fingerprint")
  };
  if (record.candidateRecordId !== candidateRecord.id || record.candidateFingerprint !== candidateRecord.fingerprint) {
    fail("conflict candidate ID or fingerprint does not match the embedded candidate record.");
  }
  if (record.externalIdentityHash !== sha256Hex(externalClaimIdentity(candidateRecord))) {
    fail("conflict external identity does not match the embedded candidate record.");
  }
  const { id: _id, detectedAt: _detectedAt, fingerprint: _fingerprint, ...identity } = record;
  if (record.id !== createRecordId("conflict", identity)) {
    fail("conflict record id does not match its canonical identity payload.");
  }
  const { fingerprint: _ignored, ...withoutFingerprint } = record;
  if (record.fingerprint !== recordFingerprint(withoutFingerprint)) {
    fail("conflict record fingerprint does not match its canonical content.");
  }
  return record;
}

export function validateLedgerRecord(value: unknown): LedgerRecord {
  const object = objectValue(value, "ledger record");
  switch (object.recordKind) {
    case "evidence":
      return validateEvidenceRecord(object);
    case "review":
      return validateEvidenceReviewRecord(object);
    case "proposal":
      return validateCanonProposalRecord(object);
    case "receipt":
      return validateMutationReceiptRecord(object);
    case "conflict":
      return validateLedgerConflictRecord(object);
    default:
      fail("ledger record has an unsupported recordKind.");
  }
}

export interface ParseLedgerJsonlOptions {
  readonly allowedRecordKinds?: readonly LedgerRecordKind[];
}

export function serializeLedgerRecord(recordValue: unknown): string {
  const line = `${stableCanonicalJson(validateLedgerRecord(recordValue))}\n`;
  if (textEncoder.encode(line).byteLength > EVIDENCE_LEDGER_LIMITS.lineBytes) {
    fail(`serialized ledger record exceeds the ${EVIDENCE_LEDGER_LIMITS.lineBytes}-byte line limit.`);
  }
  return line;
}

export function serializeLedgerJsonl(records: readonly unknown[]): string {
  if (records.length > EVIDENCE_LEDGER_LIMITS.recordsPerJsonl) {
    fail(`ledger exceeds the ${EVIDENCE_LEDGER_LIMITS.recordsPerJsonl}-record limit.`);
  }
  const serialized = records.map((record) => serializeLedgerRecord(record)).join("");
  if (textEncoder.encode(serialized).byteLength > EVIDENCE_LEDGER_LIMITS.jsonlBytes) {
    fail(`serialized ledger exceeds the ${EVIDENCE_LEDGER_LIMITS.jsonlBytes}-byte limit.`);
  }
  return serialized;
}

export function parseLedgerJsonl(value: unknown, options: ParseLedgerJsonlOptions = {}): LedgerRecord[] {
  if (typeof value !== "string") fail("ledger JSONL must be a string.");
  if (textEncoder.encode(value).byteLength > EVIDENCE_LEDGER_LIMITS.jsonlBytes) {
    fail(`ledger JSONL exceeds the ${EVIDENCE_LEDGER_LIMITS.jsonlBytes}-byte limit.`);
  }
  if (value.length === 0) return [];
  if (value.includes("\r")) fail("ledger JSONL must use LF line endings.");
  if (!value.endsWith("\n")) fail("ledger JSONL must terminate every record with LF.");
  const lines = value.slice(0, -1).split("\n");
  if (lines.length > EVIDENCE_LEDGER_LIMITS.recordsPerJsonl) {
    fail(`ledger JSONL exceeds the ${EVIDENCE_LEDGER_LIMITS.recordsPerJsonl}-record limit.`);
  }
  const allowed = options.allowedRecordKinds === undefined ? null : new Set(options.allowedRecordKinds);
  return lines.map((line, index) => {
    const lineNumber = index + 1;
    if (line.length === 0) fail(`ledger JSONL line ${lineNumber} is blank.`);
    if (textEncoder.encode(line).byteLength > EVIDENCE_LEDGER_LIMITS.lineBytes) {
      fail(`ledger JSONL line ${lineNumber} exceeds the ${EVIDENCE_LEDGER_LIMITS.lineBytes}-byte limit.`);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(line) as unknown;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      fail(`ledger JSONL line ${lineNumber} is malformed JSON: ${detail}`);
    }
    try {
      const record = validateLedgerRecord(parsed);
      if (allowed !== null && !allowed.has(record.recordKind)) {
        fail(`recordKind ${record.recordKind} is not allowed in this ledger.`);
      }
      if (line !== stableCanonicalJson(record)) fail("record is not encoded as canonical JSON.");
      return record;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      fail(`ledger JSONL line ${lineNumber} is invalid: ${detail}`);
    }
  });
}

export type LedgerAppendPlan =
  | {
      readonly status: "append";
      readonly candidate: LedgerRecord;
      readonly recordsToAppend: readonly [LedgerRecord];
      readonly serializedAppend: string;
    }
  | {
      readonly status: "duplicate";
      readonly candidate: LedgerRecord;
      readonly existing: LedgerRecord;
      readonly recordsToAppend: readonly [];
      readonly serializedAppend: "";
    }
  | {
      readonly status: "conflict";
      readonly candidate: LedgerRecord;
      readonly existing: LedgerRecord;
      readonly conflict: LedgerConflictRecord;
      readonly recordsToAppend: readonly [LedgerConflictRecord];
      readonly serializedAppend: string;
    };

/** Plans an append without I/O. Duplicate IDs write nothing; identity collisions append only a block record. */
export function planLedgerAppend(
  existingValues: readonly unknown[],
  candidateValue: unknown,
  conflictDetectedAt: string
): LedgerAppendPlan {
  const existingRecords = existingValues.map((record) => validateLedgerRecord(record));
  const candidate = validateLedgerRecord(candidateValue);
  const duplicate = existingRecords.find((record) => record.id === candidate.id);
  if (duplicate !== undefined) {
    return { status: "duplicate", candidate, existing: duplicate, recordsToAppend: [], serializedAppend: "" };
  }
  const candidateIdentity = externalClaimIdentity(candidate);
  const conflictWith = existingRecords.find(
    (record) => record.recordKind !== "conflict" && externalClaimIdentity(record) === candidateIdentity
  );
  if (conflictWith !== undefined) {
    const conflict = createLedgerConflictRecord({
      existing: conflictWith,
      candidate,
      reason: `Candidate ${candidate.id} conflicts with ${conflictWith.id} for the same external identity.`,
      detectedAt: conflictDetectedAt
    });
    return {
      status: "conflict",
      candidate,
      existing: conflictWith,
      conflict,
      recordsToAppend: [conflict],
      serializedAppend: serializeLedgerRecord(conflict)
    };
  }
  return {
    status: "append",
    candidate,
    recordsToAppend: [candidate],
    serializedAppend: serializeLedgerRecord(candidate)
  };
}

export interface SelectionOriginRule {
  readonly pathPrefixes: readonly string[];
  readonly runtimeOrigins: readonly string[];
  readonly actors: readonly string[];
}

export type SelectionOriginPolicy = Readonly<Record<SelectionAuthorityMode, SelectionOriginRule>>;

export const DENY_ALL_SELECTION_ORIGIN_POLICY: SelectionOriginPolicy = {
  "player-declaration": { pathPrefixes: [], runtimeOrigins: [], actors: [] },
  "dm-selection-live-handoff": { pathPrefixes: [], runtimeOrigins: [], actors: [] }
} as const;

export type SelectionBlockCode =
  | "missing"
  | "malformed"
  | "duplicate"
  | "mixed-mode"
  | "spoofed-origin"
  | "conflict"
  | "contradictory"
  | "stale"
  | "changed-source"
  | "changed-after-review";

export type FreshSelectionResolution =
  | {
      readonly ok: true;
      readonly evidence: EvidenceRecord;
      readonly review: EvidenceReviewRecord;
      readonly acceptedSelection: AcceptedSelectionSnapshot;
    }
  | {
      readonly ok: false;
      readonly code: SelectionBlockCode;
      readonly message: string;
      readonly evidenceIds: readonly string[];
      readonly reviewIds: readonly string[];
    };

export interface ResolveFreshApprovedSelectionInput {
  /** The complete evidence ledger; malformed records fail closed. */
  readonly evidenceRecords: readonly unknown[];
  /** The complete append-order review ledger, required to verify review-set hashes. */
  readonly reviewRecords: readonly unknown[];
  readonly conflictRecords?: readonly unknown[];
  readonly expectedSessionOrConcern: string;
  readonly currentSourceSnapshotHashes: Readonly<Record<string, string>>;
  readonly originPolicy: SelectionOriginPolicy;
  readonly now: string;
  readonly maxEvidenceAgeMs: number;
  readonly maxReviewAgeMs: number;
}

function blocked(
  code: SelectionBlockCode,
  message: string,
  evidence: readonly EvidenceRecord[] = [],
  reviews: readonly EvidenceReviewRecord[] = []
): FreshSelectionResolution {
  return {
    ok: false,
    code,
    message,
    evidenceIds: evidence.map(({ id }) => id),
    reviewIds: reviews.map(({ id }) => id)
  };
}

function duplicateId<T extends { readonly id: string }>(records: readonly T[]): string | null {
  const seen = new Set<string>();
  for (const record of records) {
    if (seen.has(record.id)) return record.id;
    seen.add(record.id);
  }
  return null;
}

function validateFreshnessLimit(value: number, field: string): number {
  if (!Number.isSafeInteger(value) || value <= 0 || value > EVIDENCE_LEDGER_LIMITS.maximumFreshnessMs) {
    fail(`${field} must be a positive integer no greater than ${EVIDENCE_LEDGER_LIMITS.maximumFreshnessMs}.`);
  }
  return value;
}

function timestampIsFresh(timestamp: string, now: string, maximumAgeMs: number): boolean {
  const age = Date.parse(now) - Date.parse(timestamp);
  return age >= 0 && age <= maximumAgeMs;
}

function normalizedOriginRule(ruleValue: unknown, field: string): SelectionOriginRule {
  const rule = objectValue(ruleValue, field);
  exactKeys(rule, field, ["pathPrefixes", "runtimeOrigins", "actors"]);
  if (!Array.isArray(rule.pathPrefixes) || rule.pathPrefixes.length > 64) {
    fail(`${field}.pathPrefixes must be an array with at most 64 entries.`);
  }
  if (!Array.isArray(rule.runtimeOrigins) || rule.runtimeOrigins.length > 64) {
    fail(`${field}.runtimeOrigins must be an array with at most 64 entries.`);
  }
  if (!Array.isArray(rule.actors) || rule.actors.length > 64) {
    fail(`${field}.actors must be an array with at most 64 entries.`);
  }
  const pathPrefixes = rule.pathPrefixes.map((path) => normalizeLedgerPath(path));
  const runtimeOrigins = rule.runtimeOrigins.map((origin) => normalizeRuntimeOrigin(origin));
  const actors = rule.actors.map((actor) =>
    normalizedLabel(actor, `${field}.actor`, EVIDENCE_LEDGER_LIMITS.actorCharacters)
  );
  if (new Set(pathPrefixes).size !== pathPrefixes.length || new Set(runtimeOrigins).size !== runtimeOrigins.length) {
    fail(`${field} contains duplicate trusted origins.`);
  }
  if (new Set(actors).size !== actors.length) fail(`${field} contains duplicate actors.`);
  return { pathPrefixes, runtimeOrigins, actors };
}

function sourceMatchesRule(source: EvidenceSource, actor: string, rule: SelectionOriginRule): boolean {
  if (!rule.actors.includes(actor)) return false;
  if (source.path !== undefined) {
    const path = source.path;
    return rule.pathPrefixes.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
  }
  return rule.runtimeOrigins.includes(source.runtimeOrigin);
}

function currentSourceHash(
  hashes: Readonly<Record<string, string>>,
  source: EvidenceSource
): { readonly status: "missing" } | { readonly status: "present"; readonly hash: string } {
  const identity = evidenceSourceIdentity(source);
  if (!Object.prototype.hasOwnProperty.call(hashes, identity)) return { status: "missing" };
  return { status: "present", hash: hashString(hashes[identity], `current source hash for ${identity}`) };
}

/**
 * Resolves authority only when one selection, one approval, trusted origin, fresh timestamps,
 * an intact review chain, and unchanged source bytes all agree. Every uncertainty blocks.
 */
export function resolveFreshApprovedSelection(input: ResolveFreshApprovedSelectionInput): FreshSelectionResolution {
  let evidenceRecords: EvidenceRecord[];
  let reviewRecords: EvidenceReviewRecord[];
  let conflictRecords: LedgerConflictRecord[];
  let session: string;
  let now: string;
  let maxEvidenceAgeMs: number;
  let maxReviewAgeMs: number;
  let originRules: Record<SelectionAuthorityMode, SelectionOriginRule>;
  try {
    evidenceRecords = input.evidenceRecords.map((record) => validateEvidenceRecord(record));
    reviewRecords = input.reviewRecords.map((record) => validateEvidenceReviewRecord(record));
    conflictRecords = (input.conflictRecords ?? []).map((record) => validateLedgerConflictRecord(record));
    session = normalizedLabel(
      input.expectedSessionOrConcern,
      "expectedSessionOrConcern",
      EVIDENCE_LEDGER_LIMITS.sessionOrConcernCharacters
    );
    now = canonicalTimestamp(input.now, "now");
    maxEvidenceAgeMs = validateFreshnessLimit(input.maxEvidenceAgeMs, "maxEvidenceAgeMs");
    maxReviewAgeMs = validateFreshnessLimit(input.maxReviewAgeMs, "maxReviewAgeMs");
    originRules = {
      "player-declaration": normalizedOriginRule(
        input.originPolicy["player-declaration"],
        "originPolicy.player-declaration"
      ),
      "dm-selection-live-handoff": normalizedOriginRule(
        input.originPolicy["dm-selection-live-handoff"],
        "originPolicy.dm-selection-live-handoff"
      )
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return blocked("malformed", `Selection evidence is malformed: ${detail}`);
  }

  const selections = evidenceRecords.filter(
    (record) => record.evidenceType === "selection" && record.sessionOrConcern === session
  );
  if (selections.length === 0) {
    return blocked("missing", `No selection evidence exists for ${session}; capture and review an explicit selection.`);
  }
  const repeatedEvidenceId = duplicateId(selections);
  if (repeatedEvidenceId !== null) {
    return blocked(
      "duplicate",
      `Selection evidence ${repeatedEvidenceId} appears more than once; remove or reconcile the duplicated ledger line.`,
      selections
    );
  }
  const modes = new Set(selections.map(({ authorityMode }) => authorityMode));
  if (modes.size > 1) {
    return blocked(
      "mixed-mode",
      `Selection evidence for ${session} mixes player-declaration and dm-selection-live-handoff authority; reconcile to one mode.`,
      selections
    );
  }
  for (const selection of selections) {
    if (!isSelectionMode(selection.authorityMode)) {
      return blocked("malformed", `Selection ${selection.id} has an unsupported authority mode.`, selections);
    }
    if (!sourceMatchesRule(selection.source, selection.actor, originRules[selection.authorityMode])) {
      return blocked(
        "spoofed-origin",
        `Selection ${selection.id} does not match the allowlisted origin and actor for ${selection.authorityMode}.`,
        selections
      );
    }
  }
  const selectionClaimHashes = new Set(selections.map((selection) => sha256Hex(externalClaimIdentity(selection))));
  const relevantConflicts = conflictRecords.filter((conflict) => selectionClaimHashes.has(conflict.externalIdentityHash));
  if (relevantConflicts.length > 0) {
    return blocked(
      "conflict",
      `Selection evidence for ${session} has an unresolved external-identity conflict; review the conflict record.`,
      selections
    );
  }
  if (selections.length > 1) {
    return blocked(
      "contradictory",
      `More than one distinct ${[...modes][0] ?? "selection"} claim exists for ${session}; reconcile the contradictory evidence.`,
      selections
    );
  }
  const selection = selections[0];
  if (selection === undefined) return blocked("missing", `No selection evidence exists for ${session}.`);
  if (!timestampIsFresh(selection.captureTimestamp, now, maxEvidenceAgeMs)) {
    return blocked(
      "stale",
      `Selection ${selection.id} is outside the configured evidence freshness window; capture or reconfirm it.`,
      selections
    );
  }

  const selectionReviews = reviewRecords.filter(({ evidenceId }) => evidenceId === selection.id);
  const repeatedReviewId = duplicateId(selectionReviews);
  if (repeatedReviewId !== null) {
    return blocked(
      "duplicate",
      `Selection review ${repeatedReviewId} appears more than once; reconcile the duplicated ledger line.`,
      selections,
      selectionReviews
    );
  }
  for (let index = 0; index < reviewRecords.length; index += 1) {
    const review = reviewRecords[index];
    if (review === undefined) continue;
    const precedingHash = reviewSetHash(reviewRecords.slice(0, index));
    if (review.priorReviewSetHash !== precedingHash) {
      return blocked(
        "changed-after-review",
        `Review ${review.id} was committed against a different prior review set; reopen the review queue.`,
        selections,
        reviewRecords
      );
    }
  }
  if (selectionReviews.length === 0) {
    return blocked(
      "missing",
      `Selection ${selection.id} is pending review; approve exactly one fresh selection before preparing a RUN.`,
      selections
    );
  }
  if (selectionReviews.length > 1) {
    return blocked(
      "changed-after-review",
      `Selection ${selection.id} has multiple immutable review decisions; append an explicit reconciliation before use.`,
      selections,
      selectionReviews
    );
  }
  const review = selectionReviews[0];
  if (review === undefined || review.reviewStatus !== "approved" || review.acceptedSelection === null) {
    return blocked(
      "missing",
      `Selection ${selection.id} does not have one approved review; reopen the review queue.`,
      selections,
      selectionReviews
    );
  }
  if (!timestampIsFresh(review.reviewedAt, now, maxReviewAgeMs)) {
    return blocked(
      "stale",
      `Selection review ${review.id} is outside the configured review freshness window; re-review it.`,
      selections,
      selectionReviews
    );
  }
  if (
    review.evidenceFingerprint !== selection.fingerprint ||
    review.sourceSnapshotHashAtReview !== selection.sourceSnapshotHash ||
    stableCanonicalJson(review.acceptedSelection) !== stableCanonicalJson(acceptedSelectionFromEvidenceUnchecked(selection))
  ) {
    return blocked(
      "changed-after-review",
      `Selection ${selection.id} no longer matches its accepted review snapshot; reopen the review.`,
      selections,
      selectionReviews
    );
  }
  let sourceHash: ReturnType<typeof currentSourceHash>;
  try {
    sourceHash = currentSourceHash(input.currentSourceSnapshotHashes, selection.source);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return blocked("malformed", `Current source hash is malformed: ${detail}`, selections, selectionReviews);
  }
  if (sourceHash.status === "missing") {
    return blocked(
      "stale",
      `Current bytes for ${evidenceSourceIdentity(selection.source)} were not supplied; freshness cannot be proven.`,
      selections,
      selectionReviews
    );
  }
  if (sourceHash.hash !== selection.sourceSnapshotHash || sourceHash.hash !== review.sourceSnapshotHashAtReview) {
    return blocked(
      "changed-source",
      `Source bytes for selection ${selection.id} changed after capture or review; recapture and re-review.`,
      selections,
      selectionReviews
    );
  }
  return { ok: true, evidence: selection, review, acceptedSelection: review.acceptedSelection };
}
