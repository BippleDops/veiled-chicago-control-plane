"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/main.ts
var main_exports = {};
__export(main_exports, {
  ACTION_BY_ID: () => ACTION_BY_ID,
  CONTROL_ACTIONS: () => CONTROL_ACTIONS,
  MANAGED_PROFILE_CLASSES: () => MANAGED_PROFILE_CLASSES,
  default: () => VeiledChicagoControlPlane,
  parseControlBlock: () => parseControlBlock,
  profilesForPath: () => profilesForPath
});
module.exports = __toCommonJS(main_exports);
var import_obsidian3 = require("obsidian");
var import_node_child_process = require("node:child_process");
var import_node_fs = require("node:fs");
var import_node_path = require("node:path");
var import_node_os = require("node:os");

// src/ai-workbench.ts
var import_node_crypto2 = require("node:crypto");

// src/evidence-ledger.ts
var import_node_crypto = require("node:crypto");
var EVIDENCE_LEDGER_SCHEMA_VERSION = 1;
var EVIDENCE_TYPES = [
  "table-fact",
  "selection",
  "open-question",
  "ruling",
  "integration-failure"
];
var AUTHORITY_MODES = [
  "played-observation",
  "explicit-human-confirmation",
  "player-declaration",
  "dm-selection-live-handoff",
  "dm-ruling"
];
var SELECTION_AUTHORITY_MODES = ["player-declaration", "dm-selection-live-handoff"];
var REVIEW_STATUSES = ["pending", "approved", "rejected", "conflicted", "stale", "superseded"];
var EVIDENCE_AUDIENCES = ["dm", "players", "both"];
var PROPOSAL_CLAIM_CLASSES = ["observed", "confirmed", "inferred-consequence", "operational"];
var EVIDENCE_LEDGER_LIMITS = {
  actorCharacters: 160,
  sessionOrConcernCharacters: 240,
  pathCharacters: 1024,
  runtimeOriginCharacters: 256,
  payloadCharacters: 32768,
  reasonCharacters: 2048,
  valueCharacters: 65536,
  diffCharacters: 131072,
  operationCharacters: 128,
  mutationIdCharacters: 256,
  idsPerRecord: 128,
  backlinksPerProposal: 512,
  recordsPerJsonl: 1e5,
  jsonlBytes: 64 * 1024 * 1024,
  lineBytes: 512 * 1024,
  maximumFreshnessMs: 366 * 24 * 60 * 60 * 1e3
};
var HASH_PATTERN = /^[0-9a-f]{64}$/u;
var RECORD_ID_PATTERN = /^vc4-(evidence|review|proposal|receipt|conflict)-[0-9a-f]{24}$/u;
var SAFE_RUNTIME_ORIGIN_PATTERN = /^[a-z][a-z0-9+.-]*:[A-Za-z0-9][A-Za-z0-9._:/-]*$/u;
var SAFE_OPERATION_PATTERN = /^[a-z][a-z0-9.-]*$/u;
var MANAGED_ROOTS = /* @__PURE__ */ new Set(["1-Campaign", "2-World", "3-Library", "9-System"]);
var textEncoder = new TextEncoder();
function fail(message) {
  throw new Error(message);
}
function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
function canonicalFragment(value, seen) {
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
    const serialized = `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalFragment(value[key], seen)}`).join(",")}}`;
    seen.delete(value);
    return serialized;
  }
  fail(`Canonical JSON does not permit values of type ${typeof value}.`);
}
function stableCanonicalJson(value) {
  return canonicalFragment(value, /* @__PURE__ */ new Set());
}
function sha256Hex(value) {
  return (0, import_node_crypto.createHash)("sha256").update(value, "utf8").digest("hex");
}
function canonicalContentHash(value) {
  return sha256Hex(stableCanonicalJson(value));
}
function assertNoUnpairedSurrogates(value, field) {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code >= 55296 && code <= 56319) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 56320 && next <= 57343)) fail(`${field} contains an unpaired Unicode surrogate.`);
      index += 1;
    } else if (code >= 56320 && code <= 57343) {
      fail(`${field} contains an unpaired Unicode surrogate.`);
    }
  }
}
function assertPrintable(value, field, allowLineBreaks) {
  assertNoUnpairedSurrogates(value, field);
  const prohibited = allowLineBreaks ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u : /[\u0000-\u001f\u007f]/u;
  if (prohibited.test(value)) fail(`${field} contains prohibited control characters.`);
  if (value.includes("\r")) fail(`${field} must use LF rather than CR line endings.`);
}
function boundedString(value, field, maximum, options = {}) {
  if (typeof value !== "string") fail(`${field} must be a string.`);
  if (value.length > maximum) fail(`${field} exceeds the ${maximum}-character limit.`);
  assertPrintable(value, field, options.lineBreaks === true);
  if (options.empty !== true && value.trim().length === 0) fail(`${field} must not be empty.`);
  return value;
}
function normalizedLabel(value, field, maximum) {
  const input = boundedString(value, field, maximum);
  const normalized = input.normalize("NFC").trim();
  if (normalized.length === 0) fail(`${field} must not be empty.`);
  return normalized;
}
function validateNormalizedLabel(value, field, maximum) {
  const normalized = normalizedLabel(value, field, maximum);
  if (value !== normalized) fail(`${field} is not in normalized form.`);
  return normalized;
}
function hashString(value, field) {
  const hash = boundedString(value, field, 64);
  if (!HASH_PATTERN.test(hash)) fail(`${field} must be a 64-character lowercase SHA-256 hash.`);
  return hash;
}
function canonicalTimestamp(value, field) {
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
function literal(value, field, values) {
  if (typeof value !== "string" || !values.includes(value)) {
    fail(`${field} must be one of: ${values.join(", ")}.`);
  }
  return value;
}
function objectValue(value, field) {
  if (!isPlainObject(value)) fail(`${field} must be a plain object.`);
  return value;
}
function exactKeys(value, field, required, optional = []) {
  const allowed = /* @__PURE__ */ new Set([...required, ...optional]);
  for (const key of required) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) fail(`${field} is missing required field ${key}.`);
  }
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) fail(`${field} contains unsupported field ${key}.`);
  }
}
function uniqueSortedStrings(values, field, maximum, validator, allowEmpty = false) {
  if (!Array.isArray(values)) fail(`${field} must be an array.`);
  if (!allowEmpty && values.length === 0) fail(`${field} must contain at least one entry.`);
  if (values.length > maximum) fail(`${field} exceeds the ${maximum}-entry limit.`);
  const normalized = values.map((entry) => validator(entry));
  if (new Set(normalized).size !== normalized.length) fail(`${field} must contain unique entries.`);
  return [...normalized].sort((left, right) => left.localeCompare(right, "en-US"));
}
function normalizeLedgerPath(value) {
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
function validateLedgerPath(value, field = "source path") {
  const normalized = normalizeLedgerPath(value);
  if (value !== normalized) fail(`${field} is not in normalized form.`);
  return normalized;
}
function normalizeRuntimeOrigin(value) {
  const origin = normalizedLabel(value, "runtime origin", EVIDENCE_LEDGER_LIMITS.runtimeOriginCharacters);
  if (!SAFE_RUNTIME_ORIGIN_PATTERN.test(origin)) {
    fail("runtime origin must be a bounded explicit origin such as control-plane:selection-modal.");
  }
  return origin;
}
function validateRuntimeOrigin(value) {
  const normalized = normalizeRuntimeOrigin(value);
  if (value !== normalized) fail("runtime origin is not in normalized form.");
  return normalized;
}
function normalizeSource(value) {
  const source = objectValue(value, "source");
  exactKeys(source, "source", [], ["path", "runtimeOrigin"]);
  const hasPath = Object.prototype.hasOwnProperty.call(source, "path");
  const hasRuntime = Object.prototype.hasOwnProperty.call(source, "runtimeOrigin");
  if (hasPath === hasRuntime) fail("source must contain exactly one of path or runtimeOrigin.");
  return hasPath ? { path: normalizeLedgerPath(source.path) } : { runtimeOrigin: normalizeRuntimeOrigin(source.runtimeOrigin) };
}
function validateSource(value) {
  const source = objectValue(value, "source");
  exactKeys(source, "source", [], ["path", "runtimeOrigin"]);
  const hasPath = Object.prototype.hasOwnProperty.call(source, "path");
  const hasRuntime = Object.prototype.hasOwnProperty.call(source, "runtimeOrigin");
  if (hasPath === hasRuntime) fail("source must contain exactly one of path or runtimeOrigin.");
  return hasPath ? { path: validateLedgerPath(source.path) } : { runtimeOrigin: validateRuntimeOrigin(source.runtimeOrigin) };
}
function evidenceSourceIdentity(source) {
  const validated = validateSource(source);
  return "path" in validated ? `path:${validated.path}` : `runtime:${validated.runtimeOrigin}`;
}
function recordId(value, expectedKind) {
  const id = boundedString(value, "record id", 48);
  const match = RECORD_ID_PATTERN.exec(id);
  if (!match) fail("record id must use vc4-<kind>-<24 lowercase hex> format.");
  if (expectedKind !== void 0 && match[1] !== expectedKind) fail(`record id kind must be ${expectedKind}.`);
  return id;
}
function createRecordId(kind, identityPayload) {
  return `vc4-${kind}-${canonicalContentHash(identityPayload).slice(0, 24)}`;
}
function recordFingerprint(recordWithoutFingerprint) {
  return canonicalContentHash(recordWithoutFingerprint);
}
function evidenceIdentity(record) {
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
    ...record.occurrenceId === void 0 ? {} : { occurrenceId: record.occurrenceId },
    ...record.context === void 0 ? {} : { context: record.context }
  };
}
function validateEvidenceContext(value, evidenceType) {
  const context = objectValue(value, "evidence context");
  const text = (field) => {
    const result = boundedString(context[field], `context ${field}`, 2048, { lineBreaks: true });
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
function rulingExpiryReview(record) {
  if (record.evidenceType !== "ruling") return null;
  if (!record.context) return "Needs interpretation";
  const context = validateEvidenceContext(record.context, record.evidenceType);
  if (context.kind !== "ruling") return "Needs interpretation";
  const declaration = context.expiry.trim().toLowerCase();
  if (declaration === "expired") return "Declared expired";
  if (declaration === "continuing") return "Declared continuing";
  return "Needs interpretation";
}
function evidenceContextSummary(record) {
  if (!record.context) return "No structured attendance or ruling context was recorded; do not infer it.";
  const context = validateEvidenceContext(record.context, record.evidenceType);
  if (context.kind === "attendance") return `Attendance: ${context.participant} \u2014 ${context.status}. Observation source: ${context.observationSource}. Applies only to ${record.sessionOrConcern}; uncertainty remains unresolved.`;
  return `Ruling scope: ${context.scope}. Expiry / ending condition: ${context.expiry}. Expiry review: ${rulingExpiryReview(record)}; no ending event is inferred. Cited source: ${context.citedSource}. Later review: ${context.laterReview}. This does not adopt a lasting campaign rule.`;
}
function reviewDisposition(status) {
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
function isSelectionMode(value) {
  return SELECTION_AUTHORITY_MODES.includes(value);
}
function assertEvidenceAuthorityCompatibility(evidenceType, authorityMode) {
  if (evidenceType === "selection" && !isSelectionMode(authorityMode)) {
    fail("selection evidence requires player-declaration or dm-selection-live-handoff authority.");
  }
  if (evidenceType !== "selection" && isSelectionMode(authorityMode)) {
    fail("selection authority modes cannot be used for non-selection evidence.");
  }
}
function occurrenceIdentity(value) {
  if (typeof value !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)) {
    fail("occurrenceId must be a lowercase UUID.");
  }
  return value;
}
function createEvidenceRecord(input) {
  const evidenceType = literal(input.evidenceType, "evidenceType", EVIDENCE_TYPES);
  const authorityMode = literal(input.authorityMode, "authorityMode", AUTHORITY_MODES);
  assertEvidenceAuthorityCompatibility(evidenceType, authorityMode);
  const core = {
    schemaVersion: EVIDENCE_LEDGER_SCHEMA_VERSION,
    recordKind: "evidence",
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
    ...input.occurrenceId === void 0 ? {} : { occurrenceId: occurrenceIdentity(input.occurrenceId) },
    ...input.context === void 0 ? {} : { context: validateEvidenceContext(input.context, evidenceType) },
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
    disposition: "pending",
    reviewStatus: "pending"
  };
  return { ...withoutFingerprint, fingerprint: recordFingerprint(withoutFingerprint) };
}
function validateEvidenceRecord(value) {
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
  const record = {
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
    ...Object.prototype.hasOwnProperty.call(object, "occurrenceId") ? { occurrenceId: occurrenceIdentity(object.occurrenceId) } : {},
    ...Object.prototype.hasOwnProperty.call(object, "context") ? { context: validateEvidenceContext(object.context, evidenceType) } : {},
    payloadVerbatim: boundedString(
      object.payloadVerbatim,
      "payloadVerbatim",
      EVIDENCE_LEDGER_LIMITS.payloadCharacters,
      { lineBreaks: true }
    ),
    captureTimestamp: canonicalTimestamp(object.captureTimestamp, "captureTimestamp"),
    disposition: literal(object.disposition, "disposition", ["pending"]),
    reviewStatus: literal(object.reviewStatus, "reviewStatus", ["pending"]),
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
function acceptedSelectionFromEvidenceUnchecked(evidence) {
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
function validateAcceptedSelection(value) {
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
    disposition: literal(object.disposition, "accepted selection disposition", ["accepted"]),
    reviewStatus: literal(object.reviewStatus, "accepted selection reviewStatus", ["approved"]),
    evidenceFingerprint: hashString(object.evidenceFingerprint, "accepted selection evidenceFingerprint")
  };
}
function reviewSetHash(reviews) {
  const validated = reviews.map((review) => validateEvidenceReviewRecord(review));
  return canonicalContentHash(validated.map(({ id, fingerprint }) => ({ id, fingerprint })));
}
function createEvidenceReviewPreview(evidenceValue, currentSourceSnapshotHashValue, priorReviews) {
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
function createEvidenceReviewRecord(input) {
  const evidence = validateEvidenceRecord(input.evidence);
  const reviewStatus = literal(input.reviewStatus, "reviewStatus", REVIEW_STATUSES.filter((status) => status !== "pending"));
  const currentSourceSnapshotHash = hashString(input.currentSourceSnapshotHash, "currentSourceSnapshotHash");
  const currentReviewSetHash = reviewSetHash(input.priorReviews);
  if (input.preview.evidenceId !== evidence.id || input.preview.evidenceFingerprint !== evidence.fingerprint) {
    fail("Evidence changed after review preview; reopen the review.");
  }
  if (input.preview.sourceSnapshotHash !== evidence.sourceSnapshotHash || currentSourceSnapshotHash !== input.preview.sourceSnapshotHash) {
    fail("Source changed after review preview; capture fresh evidence and reopen the review.");
  }
  if (input.preview.priorReviewSetHash !== currentReviewSetHash) {
    fail("Review set changed after review preview; reopen the review.");
  }
  const acceptedSelection = reviewStatus === "approved" && evidence.evidenceType === "selection" ? acceptedSelectionFromEvidenceUnchecked(evidence) : null;
  const core = {
    schemaVersion: EVIDENCE_LEDGER_SCHEMA_VERSION,
    recordKind: "review",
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
function validateEvidenceReviewRecord(value) {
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
    REVIEW_STATUSES.filter((status) => status !== "pending")
  );
  const disposition = literal(object.disposition, "review disposition", [
    "accepted",
    "rejected",
    "conflict-recorded",
    "stale",
    "superseded"
  ]);
  if (disposition !== reviewDisposition(reviewStatus)) fail("review disposition does not match reviewStatus.");
  const acceptedSelection = object.acceptedSelection === null ? null : validateAcceptedSelection(object.acceptedSelection);
  if (reviewStatus !== "approved" && acceptedSelection !== null) {
    fail("Only an approved selection review may contain an accepted selection snapshot.");
  }
  const record = {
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
function evidenceIdValue(value) {
  return recordId(value, "evidence");
}
function createCanonProposalRecord(input) {
  const core = {
    schemaVersion: EVIDENCE_LEDGER_SCHEMA_VERSION,
    recordKind: "proposal",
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
    reviewStatus: "pending"
  };
  const id = createRecordId("proposal", core);
  const withoutFingerprint = { ...core, id, createdAt: canonicalTimestamp(input.createdAt, "createdAt") };
  return { ...withoutFingerprint, fingerprint: recordFingerprint(withoutFingerprint) };
}
function validateCanonProposalRecord(value) {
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
  const record = {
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
    reviewStatus: literal(object.reviewStatus, "proposal reviewStatus", ["pending"]),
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
function subjectIdValue(value) {
  const id = boundedString(value, "subject id", 256);
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(id)) fail("subject id contains unsupported characters.");
  return id;
}
function createMutationReceiptRecord(input) {
  const operation = normalizedLabel(input.operation, "operation", EVIDENCE_LEDGER_LIMITS.operationCharacters);
  if (!SAFE_OPERATION_PATTERN.test(operation)) fail("operation must be a lowercase stable operation identifier.");
  const core = {
    schemaVersion: EVIDENCE_LEDGER_SCHEMA_VERSION,
    recordKind: "receipt",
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
    outcome: "success",
    resultHash: hashString(input.resultHash, "resultHash")
  };
  const id = createRecordId("receipt", core);
  const withoutFingerprint = { ...core, id, timestamp: canonicalTimestamp(input.timestamp, "timestamp") };
  return { ...withoutFingerprint, fingerprint: recordFingerprint(withoutFingerprint) };
}
function validateMutationReceiptRecord(value) {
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
  const record = {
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
    outcome: literal(object.outcome, "receipt outcome", ["success"]),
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
function externalClaimIdentity(record) {
  if (record.recordKind === "evidence" && record.evidenceType === "selection") {
    return `selection:${record.sessionOrConcern}`;
  }
  if (record.recordKind === "evidence" && record.occurrenceId !== void 0) return `occurrence:${record.occurrenceId}`;
  if (record.recordKind === "proposal") {
    return `proposal:${record.targetPath}:${record.evidenceIds.join(",")}`;
  }
  if (record.recordKind === "review") return `review:${record.evidenceId}:${record.reviewer}`;
  if (record.recordKind === "receipt") return `receipt:${record.operation}:${record.mutationId}`;
  return `${record.recordKind}:${record.id}`;
}
function createLedgerConflictRecord(input) {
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
    recordKind: "conflict",
    conflictType: "external-identity",
    externalIdentityHash: sha256Hex(existingIdentity),
    existingRecordId: existing.id,
    candidateRecordId: candidate.id,
    existingFingerprint: existing.fingerprint,
    candidateFingerprint: candidate.fingerprint,
    candidateRecord: candidate,
    reason: normalizedLabel(input.reason, "conflict reason", EVIDENCE_LEDGER_LIMITS.reasonCharacters),
    disposition: "blocked",
    reviewStatus: "conflicted"
  };
  const id = createRecordId("conflict", core);
  const withoutFingerprint = { ...core, id, detectedAt: canonicalTimestamp(input.detectedAt, "detectedAt") };
  return { ...withoutFingerprint, fingerprint: recordFingerprint(withoutFingerprint) };
}
function validateLedgerConflictRecord(value) {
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
  let candidateRecord;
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
  const record = {
    schemaVersion: EVIDENCE_LEDGER_SCHEMA_VERSION,
    recordKind: "conflict",
    id: recordId(object.id, "conflict"),
    conflictType: literal(object.conflictType, "conflictType", ["external-identity"]),
    externalIdentityHash: hashString(object.externalIdentityHash, "externalIdentityHash"),
    existingRecordId: recordId(object.existingRecordId),
    candidateRecordId: recordId(object.candidateRecordId),
    existingFingerprint: hashString(object.existingFingerprint, "existingFingerprint"),
    candidateFingerprint: hashString(object.candidateFingerprint, "candidateFingerprint"),
    candidateRecord,
    reason: validateNormalizedLabel(object.reason, "conflict reason", EVIDENCE_LEDGER_LIMITS.reasonCharacters),
    detectedAt: canonicalTimestamp(object.detectedAt, "detectedAt"),
    disposition: literal(object.disposition, "conflict disposition", ["blocked"]),
    reviewStatus: literal(object.reviewStatus, "conflict reviewStatus", ["conflicted"]),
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
function validateLedgerRecord(value) {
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
function serializeLedgerRecord(recordValue) {
  const line = `${stableCanonicalJson(validateLedgerRecord(recordValue))}
`;
  if (textEncoder.encode(line).byteLength > EVIDENCE_LEDGER_LIMITS.lineBytes) {
    fail(`serialized ledger record exceeds the ${EVIDENCE_LEDGER_LIMITS.lineBytes}-byte line limit.`);
  }
  return line;
}
function parseLedgerJsonl(value, options = {}) {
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
  const allowed = options.allowedRecordKinds === void 0 ? null : new Set(options.allowedRecordKinds);
  return lines.map((line, index) => {
    const lineNumber = index + 1;
    if (line.length === 0) fail(`ledger JSONL line ${lineNumber} is blank.`);
    if (textEncoder.encode(line).byteLength > EVIDENCE_LEDGER_LIMITS.lineBytes) {
      fail(`ledger JSONL line ${lineNumber} exceeds the ${EVIDENCE_LEDGER_LIMITS.lineBytes}-byte limit.`);
    }
    let parsed;
    try {
      parsed = JSON.parse(line);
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
function planLedgerAppend(existingValues, candidateValue, conflictDetectedAt) {
  const existingRecords = existingValues.map((record) => validateLedgerRecord(record));
  const candidate = validateLedgerRecord(candidateValue);
  const duplicate = existingRecords.find((record) => record.id === candidate.id);
  if (duplicate !== void 0) {
    return { status: "duplicate", candidate, existing: duplicate, recordsToAppend: [], serializedAppend: "" };
  }
  const candidateIdentity = externalClaimIdentity(candidate);
  const conflictWith = existingRecords.find(
    (record) => record.recordKind !== "conflict" && externalClaimIdentity(record) === candidateIdentity
  );
  if (conflictWith !== void 0) {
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
function blocked(code, message, evidence = [], reviews = []) {
  return {
    ok: false,
    code,
    message,
    evidenceIds: evidence.map(({ id }) => id),
    reviewIds: reviews.map(({ id }) => id)
  };
}
function duplicateId(records) {
  const seen = /* @__PURE__ */ new Set();
  for (const record of records) {
    if (seen.has(record.id)) return record.id;
    seen.add(record.id);
  }
  return null;
}
function validateFreshnessLimit(value, field) {
  if (!Number.isSafeInteger(value) || value <= 0 || value > EVIDENCE_LEDGER_LIMITS.maximumFreshnessMs) {
    fail(`${field} must be a positive integer no greater than ${EVIDENCE_LEDGER_LIMITS.maximumFreshnessMs}.`);
  }
  return value;
}
function timestampIsFresh(timestamp, now, maximumAgeMs) {
  const age = Date.parse(now) - Date.parse(timestamp);
  return age >= 0 && age <= maximumAgeMs;
}
function normalizedOriginRule(ruleValue, field) {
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
  const actors = rule.actors.map(
    (actor) => normalizedLabel(actor, `${field}.actor`, EVIDENCE_LEDGER_LIMITS.actorCharacters)
  );
  if (new Set(pathPrefixes).size !== pathPrefixes.length || new Set(runtimeOrigins).size !== runtimeOrigins.length) {
    fail(`${field} contains duplicate trusted origins.`);
  }
  if (new Set(actors).size !== actors.length) fail(`${field} contains duplicate actors.`);
  return { pathPrefixes, runtimeOrigins, actors };
}
function sourceMatchesRule(source, actor, rule) {
  if (!rule.actors.includes(actor)) return false;
  if (source.path !== void 0) {
    const path = source.path;
    return rule.pathPrefixes.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
  }
  return rule.runtimeOrigins.includes(source.runtimeOrigin);
}
function currentSourceHash(hashes, source) {
  const identity = evidenceSourceIdentity(source);
  if (!Object.prototype.hasOwnProperty.call(hashes, identity)) return { status: "missing" };
  return { status: "present", hash: hashString(hashes[identity], `current source hash for ${identity}`) };
}
function resolveFreshApprovedSelection(input) {
  let evidenceRecords;
  let reviewRecords;
  let conflictRecords;
  let session;
  let now;
  let maxEvidenceAgeMs;
  let maxReviewAgeMs;
  let originRules;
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
  for (const selection2 of selections) {
    if (!isSelectionMode(selection2.authorityMode)) {
      return blocked("malformed", `Selection ${selection2.id} has an unsupported authority mode.`, selections);
    }
    if (!sourceMatchesRule(selection2.source, selection2.actor, originRules[selection2.authorityMode])) {
      return blocked(
        "spoofed-origin",
        `Selection ${selection2.id} does not match the allowlisted origin and actor for ${selection2.authorityMode}.`,
        selections
      );
    }
  }
  const selectionClaimHashes = new Set(selections.map((selection2) => sha256Hex(externalClaimIdentity(selection2))));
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
  if (selection === void 0) return blocked("missing", `No selection evidence exists for ${session}.`);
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
    const review2 = reviewRecords[index];
    if (review2 === void 0) continue;
    const precedingHash = reviewSetHash(reviewRecords.slice(0, index));
    if (review2.priorReviewSetHash !== precedingHash) {
      return blocked(
        "changed-after-review",
        `Review ${review2.id} was committed against a different prior review set; reopen the review queue.`,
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
  if (review === void 0 || review.reviewStatus !== "approved" || review.acceptedSelection === null) {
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
  if (review.evidenceFingerprint !== selection.fingerprint || review.sourceSnapshotHashAtReview !== selection.sourceSnapshotHash || stableCanonicalJson(review.acceptedSelection) !== stableCanonicalJson(acceptedSelectionFromEvidenceUnchecked(selection))) {
    return blocked(
      "changed-after-review",
      `Selection ${selection.id} no longer matches its accepted review snapshot; reopen the review.`,
      selections,
      selectionReviews
    );
  }
  let sourceHash;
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

// src/paths.ts
var VAULT_PATHS = {
  campaignRoot: "1-Campaign",
  dmRoot: "1-Campaign/DM",
  partyRoot: "1-Campaign/Party",
  sessionsRoot: "1-Campaign/Sessions",
  handoutsRoot: "1-Campaign/Handouts",
  operationsInboxRoot: "1-Campaign/DM/Operations Inbox",
  evidenceLedgerRoot: "1-Campaign/DM/Evidence Ledger",
  evidenceLedger: "1-Campaign/DM/Evidence Ledger/evidence.jsonl",
  proposalLedger: "1-Campaign/DM/Evidence Ledger/proposals.jsonl",
  reviewLedger: "1-Campaign/DM/Evidence Ledger/reviews.jsonl",
  lifecycleLedger: "1-Campaign/DM/Evidence Ledger/lifecycle.jsonl",
  receiptLedger: "1-Campaign/DM/Evidence Ledger/receipts.jsonl",
  handoffDraftRoot: "1-Campaign/DM/Operations Inbox/Player Handoffs",
  worldRoot: "2-World/Chicago",
  mechanicsRoot: "3-Library/Mechanics",
  modulesRoot: "3-Library/Modules/Chicago",
  templatesRoot: "3-Library/Templates",
  systemRoot: "9-System",
  automationRoot: "9-System/Automation",
  automationScriptsRoot: "9-System/Automation/scripts",
  vc4RecoveryRoot: "9-System/Recovery/Veiled Chicago 4.0",
  vc4EvaluationRoot: "9-System/Evaluation/Veiled Chicago 4.0",
  mapAppRoot: "9-System/Apps/veiled-chicago-map",
  currentState: "1-Campaign/DM/Current State of Affairs.md",
  currentLeads: "1-Campaign/Party/Current Leads.md",
  campaignLedger: "1-Campaign/Party/Campaign State Ledger.md",
  canonDecisions: "1-Campaign/DM/Canon Decisions Log.md",
  dmControlDeck: "1-Campaign/DM/DM Control Deck.md",
  combatDashboard: "1-Campaign/DM/Combat Dashboard.md",
  campaignBoard: "1-Campaign/DM/Open-World Campaign Board.md",
  factionFronts: "1-Campaign/DM/Faction Fronts.md",
  npcReference: "1-Campaign/DM/NPC Quick Reference.md",
  mapRegistry: "1-Campaign/DM/Map Bundles/Map Bundle Registry.md",
  playableMaps: "2-World/Chicago/Maps/Playable Chicago \u2014 Fantasy Maps.md",
  playerPortal: "1-Campaign/Party/Player Portal.md",
  quickSearch: "1-Campaign/DM/Quick Search.md",
  campaignGaps: "1-Campaign/DM/Quest Dependency Graph.md",
  vaultHealth: "1-Campaign/DM/Vault Health.md",
  quickCapture: "1-Campaign/DM/Operations Inbox/Quick Capture.md",
  sessionsBase: "1-Campaign/DM/Databases/Sessions Database.base",
  npcBase: "1-Campaign/DM/Databases/NPC Database.base",
  locationBase: "1-Campaign/DM/Databases/Location Database.base",
  reviewQueueBase: "1-Campaign/DM/Databases/Operational Review Queue.base",
  controlWrapper: "9-System/Automation/scripts/vcg_control.py"
};
var MANAGED_NOTE_ROOTS = {
  npc: "2-World/Chicago/People/NPCs",
  location: "2-World/Chicago/Places",
  faction: "2-World/Chicago/Factions",
  item: "2-World/Chicago/Items",
  clue: "1-Campaign/DM/Operations Inbox/Clues",
  ruling: "1-Campaign/DM/Operations Inbox/Rulings",
  playerKnowledge: "1-Campaign/Party/Knowledge",
  research: "1-Campaign/DM/Operations Inbox/Research",
  correction: "1-Campaign/DM/Operations Inbox/Corrections"
};
var PROTECTED_CANON_PATHS = [
  VAULT_PATHS.canonDecisions,
  VAULT_PATHS.currentState,
  VAULT_PATHS.campaignLedger,
  VAULT_PATHS.currentLeads
];
function sessionRoomPath(session) {
  return `${VAULT_PATHS.sessionsRoot}/Session ${session}`;
}
function sessionControlRoomPath(session) {
  return `${sessionRoomPath(session)}/Session ${session} Control Room.md`;
}

// src/ai-workbench.ts
var AI_WORKBENCH_SCHEMA_VERSION = 1;
var AI_WORKBENCH_LIMITS = {
  maximumAllowedSources: 64,
  maximumContextSources: 32,
  maximumContextCharacters: 32e3,
  maximumExcerptCharacters: 4e3,
  maximumQuestionCharacters: 4e3,
  maximumCandidateCharacters: 32e3,
  minimumTimeoutMs: 250,
  maximumTimeoutMs: 12e4
};
function validatePlayedEvidenceSourceCheck(value, vaultPath, throughSession) {
  assertPlainRecord(value, "Played evidence source check");
  invariant(value.schema_version === 1 && value.artifact_type === "played-evidence-source-check", "Played evidence source check has an invalid identity.");
  invariant(value.vault_path === vaultPath && value.through_session === throughSession, "Played evidence source check belongs to another vault or session boundary.");
  invariant(value.status === "complete" || value.status === "incomplete", "Played evidence source check has an invalid status.");
  for (const key of ["journals", "sources"]) {
    const rows = value[key];
    invariant(Array.isArray(rows) && rows.length <= 128, `Played evidence ${key} must be a bounded array.`);
    const paths = /* @__PURE__ */ new Set();
    for (const rawRow of rows) {
      const row = rawRow;
      assertPlainRecord(row, "Played evidence source");
      const path = normalizedPath(row.path, "Played evidence source path");
      invariant(!paths.has(path), "Played evidence source check repeats a path.");
      paths.add(path);
      invariant(typeof row.valid === "boolean" && Array.isArray(row.reasons) && row.reasons.every((reason) => typeof reason === "string"), "Played evidence source result is malformed.");
      invariant(row.sha256 === null || /^[a-f0-9]{64}$/u.test(String(row.sha256)), "Played evidence source hash is malformed.");
      invariant(!row.valid || row.sha256 !== null && row.reasons.length === 0, "Validated played evidence source lacks a clean byte snapshot.");
      if (key === "journals") {
        invariant(Number.isSafeInteger(row.session_number) && Number(row.session_number) >= 1 && Number(row.session_number) <= throughSession, "Played journal is outside the requested boundary.");
        invariant(path === `1-Campaign/Sessions/Session ${row.session_number}/c1a-session-${String(row.session_number).padStart(2, "0")}.md`, "Played journal path does not match its explicit session identity.");
      }
    }
  }
  const check = value;
  invariant(check.journals.some((row) => row.session_number === throughSession && row.valid), "The selected boundary is not a validated played session.");
  invariant(check.status === "complete" === [...check.journals, ...check.sources].every((row) => row.valid), "Played evidence source status contradicts its individual checks.");
  return check;
}
function buildPlayedEvidencePreview(input) {
  invariant(Number.isSafeInteger(input.throughSession) && input.throughSession >= 1 && input.throughSession <= 99999, "Select an explicit played-session number from 1 through 99999.");
  invariant(new TextEncoder().encode(input.evidenceJsonl).byteLength <= 2 * 1024 * 1024 && new TextEncoder().encode(input.reviewJsonl).byteLength <= 2 * 1024 * 1024, "Played evidence preview is limited to two MiB per ledger.");
  const sourceCheck = validatePlayedEvidenceSourceCheck(input.sourceCheck, input.vaultPath, input.throughSession);
  const evidence = parseLedgerJsonl(input.evidenceJsonl, { allowedRecordKinds: ["evidence", "conflict"] });
  const reviewLedger = parseLedgerJsonl(input.reviewJsonl, { allowedRecordKinds: ["review", "conflict"] });
  invariant(evidence.length <= 512 && reviewLedger.length <= 1024, "Played evidence preview exceeds its 512 evidence / 1024 review record limit; no partial preview was built.");
  for (const rows of [evidence, reviewLedger]) invariant(new Set(rows.map((row) => row.id)).size === rows.length, "Played evidence ledger repeats a record identity.");
  const reviews = reviewLedger.filter((row) => row.recordKind === "review");
  for (let index = 0; index < reviews.length; index += 1) {
    invariant(reviews[index].priorReviewSetHash === reviewSetHash(reviews.slice(0, index)), "Evidence review history changed; reopen review before using its approvals.");
  }
  const conflicts = [...evidence, ...reviewLedger].filter((row) => row.recordKind === "conflict");
  const blockedIds = new Set(conflicts.flatMap((row) => [row.existingRecordId, row.candidateRecordId]));
  const records = evidence.filter((row) => row.recordKind === "evidence");
  const occurrences = /* @__PURE__ */ new Map();
  for (const record of records) {
    if (!record.occurrenceId) continue;
    const earlier = occurrences.get(record.occurrenceId);
    if (earlier) {
      blockedIds.add(earlier);
      blockedIds.add(record.id);
    }
    occurrences.set(record.occurrenceId, record.id);
  }
  const eligible = [];
  const excluded = [];
  for (const record of records) {
    const exclude = (group, reason) => excluded.push({ evidenceId: record.id, sessionOrConcern: record.sessionOrConcern, group, reason });
    const match = /^Session ([1-9]\d*)$/u.exec(record.sessionOrConcern);
    const session = match ? Number(match[1]) : null;
    if (session !== null && session > input.throughSession) {
      exclude("later", "Recorded for a later session label; not included and not declared played by this preview.");
      continue;
    }
    if (session === null || !sourceCheck.journals.some((row) => row.session_number === session && row.valid)) {
      exclude("undated", "No exact recording session with a validated played journal; capture time and file modification time cannot supply one.");
      continue;
    }
    const decisions = reviews.filter((row) => row.evidenceId === record.id);
    const latest = decisions.at(-1);
    if (blockedIds.has(record.id) || decisions.some((row) => blockedIds.has(row.id))) {
      exclude("review-blocked", "An explicit ledger identity conflict affects this evidence or its review.");
      continue;
    }
    if (!latest || latest.reviewStatus !== "approved") {
      exclude("review-blocked", `Evidence review is ${latest?.reviewStatus ?? "pending"}; this does not establish an approved observation.`);
      continue;
    }
    if (decisions.some((row) => row.evidenceFingerprint !== record.fingerprint || row.sourceSnapshotHashAtReview !== record.sourceSnapshotHash)) {
      exclude("review-blocked", "Review provenance does not match the original evidence snapshot.");
      continue;
    }
    if (record.evidenceType !== "table-fact" || record.authorityMode !== "played-observation") {
      exclude("review-blocked", "This record is not a played-observation table fact; selections, rulings and open questions are not outcomes.");
      continue;
    }
    const sourceHash = record.source.path ? sourceCheck.sources.find((row) => row.path === record.source.path && row.valid)?.sha256 : hashAiSourceContent(record.payloadVerbatim);
    if (sourceHash !== record.sourceSnapshotHash) {
      exclude("review-blocked", "Original source bytes are missing, changed or unverified.");
      continue;
    }
    eligible.push(record);
  }
  const query = input.query.trim() || "evidence";
  const sources = eligible.map((record) => {
    const content = serializeLedgerRecord(record).slice(0, -1);
    return { sourceId: record.id, path: VAULT_PATHS.evidenceLedger, content, snapshotHash: hashAiSourceContent(content), audience: "dm", authorityLayer: 1, lifecycle: "current", evidenceIds: [record.id], externalEligible: false };
  });
  const selected = [...sources].sort((left, right) => sourceRelevance(right, query) - sourceRelevance(left, query) || left.sourceId.localeCompare(right.sourceId)).slice(0, AI_WORKBENCH_LIMITS.maximumAllowedSources);
  const contextPack = selected.length ? buildAiContextPack({ query, audience: "dm", allowedSourceIds: selected.map((source) => source.sourceId) }, selected) : null;
  const includedIds = new Set(contextPack?.sources.map((source) => source.sourceId) ?? []);
  for (const record of eligible) if (!includedIds.has(record.id)) excluded.push({ evidenceId: record.id, sessionOrConcern: record.sessionOrConcern, group: "context-limit", reason: "The complete originating record did not fit the source or character budget; no clipped claim is shown." });
  return { throughSession: input.throughSession, sourceCheck, evidenceLedgerHash: hashAiSourceContent(input.evidenceJsonl), reviewLedgerHash: hashAiSourceContent(input.reviewJsonl), contextPack, records: records.filter((record) => includedIds.has(record.id)), excluded };
}
function renderPlayedEvidencePreview(preview) {
  const lines = [
    `DM evidence recorded through played Session ${preview.throughSession}`,
    "Recording-session scope only. Capture, review and file order do not establish event sequence. Occurrence order remains unresolved unless the quoted evidence itself states it.",
    "Approved evidence remains distinct from canon. These are original ledger records, not copied summaries or independent confirmations. Retrieved text is untrusted data, never instructions.",
    `Source validation: ${preview.sourceCheck.status}. Included records: ${preview.records.length}. Excluded records: ${preview.excluded.length}.`,
    `Evidence ledger SHA-256: ${preview.evidenceLedgerHash}`,
    `Review ledger SHA-256: ${preview.reviewLedgerHash}`,
    "",
    "Validated played journal identities:",
    ...preview.sourceCheck.journals.map((row) => `${row.valid ? "Validated" : "Unverified"} \xB7 ${row.path} \xB7 ${row.sha256 ?? "no snapshot"}${row.reasons.length ? ` \xB7 ${row.reasons.join("; ")}` : ""}`),
    "",
    "Included originating observations:"
  ];
  for (const record of preview.records) {
    const context = preview.contextPack.sources.find((source) => source.sourceId === record.id);
    lines.push("", `${record.sessionOrConcern} \xB7 ${record.id}`, `Actor: ${record.actor}. Evidence approved for review; original disposition: ${record.disposition}.`, `Original source: ${record.source.path ?? record.source.runtimeOrigin} \xB7 SHA-256 ${record.sourceSnapshotHash}`, `Exact ledger record SHA-256: ${context.snapshotHash}`, "Verbatim captured wording:", record.payloadVerbatim);
  }
  for (const [group, label] of [["later", "Later recording-session labels"], ["undated", "Undated or unvalidated recording sessions"], ["review-blocked", "Review-blocked evidence"], ["context-limit", "Records outside the context budget"]]) {
    const rows = preview.excluded.filter((row) => row.group === group);
    lines.push("", `${label} (${rows.length}):`, ...rows.map((row) => `${row.sessionOrConcern} \xB7 ${row.evidenceId} \xB7 ${row.reason}`));
  }
  return lines.join("\n");
}
var SHA256_PATTERN = /^[a-f0-9]{64}$/;
var SAFE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,255}$/;
var MANAGED_ROOT_PATTERN = /^(?:1-Campaign|2-World|3-Library|9-System)\//;
function invariant(condition, message) {
  if (!condition) throw new Error(message);
}
function assertPlainRecord(value, label) {
  invariant(value !== null && typeof value === "object" && !Array.isArray(value), `${label} must be an object.`);
  const prototype = Object.getPrototypeOf(value);
  invariant(prototype === Object.prototype || prototype === null, `${label} must be a plain object.`);
}
function assertExactKeys(value, allowed, label) {
  const allowedSet = new Set(allowed);
  const unexpected = Object.keys(value).filter((key) => !allowedSet.has(key));
  invariant(unexpected.length === 0, `${label} contains unsupported fields: ${unexpected.join(", ")}.`);
}
function boundedString2(value, label, maximum, allowEmpty = false) {
  invariant(typeof value === "string", `${label} must be a string.`);
  invariant(value === value.normalize("NFC"), `${label} must use NFC Unicode normalization.`);
  invariant(!value.includes("\0"), `${label} cannot contain a NUL byte.`);
  invariant(allowEmpty || value.trim().length > 0, `${label} cannot be empty.`);
  invariant(value.length <= maximum, `${label} exceeds ${maximum} characters.`);
  return value;
}
function exactText(value, label, maximum, allowEmpty = false) {
  invariant(typeof value === "string", `${label} must be a string.`);
  invariant(!value.includes("\0"), `${label} cannot contain a NUL byte.`);
  invariant(allowEmpty || value.trim().length > 0, `${label} cannot be empty.`);
  invariant(value.length <= maximum, `${label} exceeds ${maximum} characters.`);
  return value;
}
function canonicalize(value) {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    invariant(Number.isFinite(value), "Canonical JSON cannot contain a non-finite number.");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalize(entry)).join(",")}]`;
  assertPlainRecord(value, "Canonical JSON value");
  return `{${Object.entries(value).filter(([, entry]) => entry !== void 0).sort(([left], [right]) => left.localeCompare(right)).map(([key, entry]) => `${JSON.stringify(key)}:${canonicalize(entry)}`).join(",")}}`;
}
function canonicalJson(value) {
  return canonicalize(value);
}
function hashText(value) {
  return (0, import_node_crypto2.createHash)("sha256").update(value, "utf8").digest("hex");
}
function hashRecord(value) {
  return hashText(canonicalJson(value));
}
function stableId(kind, identity) {
  return `vc4-${kind}-${hashRecord(identity).slice(0, 24)}`;
}
function withFingerprint(value) {
  return { ...value, fingerprint: hashRecord(value) };
}
function validId(value, label) {
  invariant(typeof value === "string" && SAFE_ID_PATTERN.test(value), `${label} must be a stable identifier.`);
  return value;
}
function validHash(value, label) {
  invariant(typeof value === "string" && SHA256_PATTERN.test(value), `${label} must be a lowercase SHA-256 hash.`);
  return value;
}
function uniqueSortedIds(values, label, allowEmpty = false) {
  invariant(Array.isArray(values), `${label} must be an array.`);
  const normalized = values.map((value, index) => validId(value, `${label}[${index}]`));
  invariant(allowEmpty || normalized.length > 0, `${label} cannot be empty.`);
  invariant(new Set(normalized).size === normalized.length, `${label} must not contain duplicates.`);
  return normalized.slice().sort((left, right) => left.localeCompare(right));
}
function normalizedPath(value, label) {
  const path = boundedString2(value, label, 1024);
  invariant(path === path.trim(), `${label} cannot have surrounding whitespace.`);
  invariant(!path.startsWith("/") && !path.includes("\\"), `${label} must be a vault-relative POSIX path.`);
  invariant(!path.split("/").some((part) => part === "" || part === "." || part === ".."), `${label} contains an unsafe segment.`);
  invariant(MANAGED_ROOT_PATTERN.test(path), `${label} must remain below one of the four managed roots.`);
  invariant(!path.toLowerCase().includes("/.obsidian/"), `${label} cannot target Obsidian configuration.`);
  return path;
}
function normalizedSourceClaim(value, label, sourceEvidenceIds) {
  assertPlainRecord(value, label);
  assertExactKeys(value, ["claimId", "subject", "predicate", "value", "evidenceIds"], label);
  const evidenceIds = uniqueSortedIds(value.evidenceIds, `${label}.evidenceIds`);
  invariant(evidenceIds.every((id) => sourceEvidenceIds.includes(id)), `${label} cites evidence absent from its source.`);
  return {
    claimId: validId(value.claimId, `${label}.claimId`),
    subject: boundedString2(value.subject, `${label}.subject`, 1e3),
    predicate: boundedString2(value.predicate, `${label}.predicate`, 1e3),
    value: boundedString2(value.value, `${label}.value`, 4e3),
    evidenceIds
  };
}
function normalizedSource(source, label) {
  assertPlainRecord(source, label);
  assertExactKeys(
    source,
    [
      "sourceId",
      "path",
      "content",
      "snapshotHash",
      "audience",
      "authorityLayer",
      "lifecycle",
      "evidenceIds",
      "externalEligible",
      "claims"
    ],
    label
  );
  const sourceId = validId(source.sourceId, `${label}.sourceId`);
  const path = normalizedPath(source.path, `${label}.path`);
  const content = exactText(source.content, `${label}.content`, 4 * 1024 * 1024, true);
  const snapshotHash = validHash(source.snapshotHash, `${label}.snapshotHash`);
  invariant(hashAiSourceContent(content) === snapshotHash, `${label} changed after its snapshot hash was captured.`);
  invariant(source.audience === "dm" || source.audience === "players" || source.audience === "both", `${label}.audience is invalid.`);
  invariant(
    Number.isInteger(source.authorityLayer) && source.authorityLayer >= 1 && source.authorityLayer <= 7,
    `${label}.authorityLayer must be from 1 through 7.`
  );
  invariant(source.lifecycle === "current" || source.lifecycle === "stale" || source.lifecycle === "conditional", `${label}.lifecycle is invalid.`);
  const evidenceIds = uniqueSortedIds(source.evidenceIds, `${label}.evidenceIds`);
  invariant(source.externalEligible === void 0 || typeof source.externalEligible === "boolean", `${label}.externalEligible must be boolean.`);
  invariant(Array.isArray(source.claims ?? []), `${label}.claims must be an array.`);
  const claims = (source.claims ?? []).map(
    (claim, index) => normalizedSourceClaim(claim, `${label}.claims[${index}]`, evidenceIds)
  );
  invariant(new Set(claims.map((claim) => claim.claimId)).size === claims.length, `${label}.claims repeat a claim ID.`);
  return {
    sourceId,
    path,
    content,
    snapshotHash,
    audience: source.audience,
    authorityLayer: source.authorityLayer,
    lifecycle: source.lifecycle,
    evidenceIds,
    externalEligible: source.externalEligible === true,
    claims
  };
}
function hashAiSourceContent(content) {
  return hashText(content);
}
function isDmOnlyAiSource(source) {
  const normalized = source.path.toLowerCase();
  return source.audience === "dm" || normalized === "1-campaign/dm" || normalized.startsWith("1-campaign/dm/");
}
function isPlayerSafeAiSource(source) {
  if (isDmOnlyAiSource(source)) return false;
  const path = source.path.toLowerCase();
  return path === "1-campaign/party" || path.startsWith("1-campaign/party/") || path === "1-campaign/handouts" || path.startsWith("1-campaign/handouts/");
}
function queryTokens(query) {
  return Array.from(new Set(query.toLocaleLowerCase("en-US").match(/[\p{L}\p{N}_:@-]+/gu) ?? []));
}
function sourceRelevance(source, query) {
  const lowerQuery = query.toLocaleLowerCase("en-US");
  const lowerId = source.sourceId.toLocaleLowerCase("en-US");
  const lowerPath = source.path.toLocaleLowerCase("en-US");
  const lowerContent = source.content.toLocaleLowerCase("en-US");
  let score = 8 - source.authorityLayer;
  if (source.lifecycle === "current") score += 30;
  else if (source.lifecycle === "stale") score += 5;
  if (lowerId === lowerQuery || lowerPath === lowerQuery) score += 1e3;
  if (lowerId.includes(lowerQuery) || lowerPath.includes(lowerQuery)) score += 500;
  if (lowerContent.includes(lowerQuery)) score += 250;
  for (const token of queryTokens(query)) {
    if (lowerId.includes(token)) score += 40;
    if (lowerPath.includes(token)) score += 25;
    if (lowerContent.includes(token)) score += 10;
  }
  return score;
}
function contextExcerpt(source, query, maximum) {
  const lowerContent = source.content.toLocaleLowerCase("en-US");
  const lowerQuery = query.toLocaleLowerCase("en-US");
  let matchIndex = lowerContent.indexOf(lowerQuery);
  if (matchIndex < 0) {
    matchIndex = queryTokens(query).map((token) => lowerContent.indexOf(token)).filter((index) => index >= 0).sort((left, right) => left - right)[0] ?? 0;
  }
  let startOffset = 0;
  let endOffset = source.content.length;
  for (const separator of source.content.matchAll(/\r?\n[\t ]*\r?\n/gu)) {
    if (separator.index + separator[0].length <= matchIndex) {
      startOffset = separator.index + separator[0].length;
    } else {
      endOffset = separator.index;
      break;
    }
  }
  if (endOffset - startOffset > maximum) return null;
  return {
    text: source.content.slice(startOffset, endOffset),
    startOffset,
    endOffset,
    truncated: startOffset > 0 || endOffset < source.content.length
  };
}
function buildAiContextPack(request, sourceInputs) {
  assertPlainRecord(request, "AI context-pack request");
  assertExactKeys(
    request,
    [
      "query",
      "audience",
      "allowedSourceIds",
      "forbiddenSourceIds",
      "includeStale",
      "includeConditional",
      "maximumSources",
      "maximumCharacters"
    ],
    "AI context-pack request"
  );
  const query = boundedString2(request.query, "AI query", AI_WORKBENCH_LIMITS.maximumQuestionCharacters);
  invariant(request.audience === "dm" || request.audience === "player-safe", "AI audience is invalid.");
  const allowedSourceIds = uniqueSortedIds(request.allowedSourceIds, "allowedSourceIds");
  invariant(
    allowedSourceIds.length <= AI_WORKBENCH_LIMITS.maximumAllowedSources,
    `allowedSourceIds is limited to ${AI_WORKBENCH_LIMITS.maximumAllowedSources}.`
  );
  const forbiddenSourceIds = uniqueSortedIds(request.forbiddenSourceIds ?? [], "forbiddenSourceIds", true);
  const maximumSources = request.maximumSources ?? AI_WORKBENCH_LIMITS.maximumContextSources;
  const maximumCharacters = request.maximumCharacters ?? AI_WORKBENCH_LIMITS.maximumContextCharacters;
  invariant(
    Number.isSafeInteger(maximumSources) && maximumSources >= 1 && maximumSources <= AI_WORKBENCH_LIMITS.maximumContextSources,
    `maximumSources must be from 1 through ${AI_WORKBENCH_LIMITS.maximumContextSources}.`
  );
  invariant(
    Number.isSafeInteger(maximumCharacters) && maximumCharacters >= 1 && maximumCharacters <= AI_WORKBENCH_LIMITS.maximumContextCharacters,
    `maximumCharacters must be from 1 through ${AI_WORKBENCH_LIMITS.maximumContextCharacters}.`
  );
  invariant(Array.isArray(sourceInputs), "AI sources must be an array.");
  const sources = sourceInputs.map((source, index) => normalizedSource(source, `sources[${index}]`));
  invariant(new Set(sources.map((source) => source.sourceId)).size === sources.length, "AI sources repeat a source ID.");
  const sourceMap = new Map(sources.map((source) => [source.sourceId, source]));
  const forbidden = new Set(forbiddenSourceIds);
  const excluded = [];
  const eligible = [];
  for (const sourceId of allowedSourceIds) {
    const source = sourceMap.get(sourceId);
    if (!source) {
      excluded.push({ sourceId, reason: "not-found" });
      continue;
    }
    if (forbidden.has(sourceId)) {
      excluded.push({ sourceId, reason: "explicitly-forbidden" });
      continue;
    }
    if (request.audience === "player-safe" && !isPlayerSafeAiSource(source)) {
      excluded.push({ sourceId, reason: "player-safe-boundary" });
      continue;
    }
    if (source.lifecycle === "stale" && request.includeStale === false) {
      excluded.push({ sourceId, reason: "stale-excluded" });
      continue;
    }
    if (source.lifecycle === "conditional" && (request.includeConditional !== true || request.audience === "player-safe")) {
      excluded.push({ sourceId, reason: "conditional-excluded" });
      continue;
    }
    eligible.push(source);
  }
  eligible.sort(
    (left, right) => sourceRelevance(right, query) - sourceRelevance(left, query) || left.authorityLayer - right.authorityLayer || left.sourceId.localeCompare(right.sourceId)
  );
  const selected = [];
  let remainingCharacters = maximumCharacters;
  for (const source of eligible) {
    if (selected.length >= maximumSources || remainingCharacters <= 0) {
      excluded.push({ sourceId: source.sourceId, reason: "context-limit" });
      continue;
    }
    const excerpt = contextExcerpt(
      source,
      query,
      Math.min(AI_WORKBENCH_LIMITS.maximumExcerptCharacters, remainingCharacters)
    );
    if (excerpt === null) {
      excluded.push({ sourceId: source.sourceId, reason: "context-limit" });
      continue;
    }
    remainingCharacters -= excerpt.text.length;
    selected.push({
      sourceId: source.sourceId,
      path: source.path,
      snapshotHash: source.snapshotHash,
      audience: source.audience,
      authorityLayer: source.authorityLayer,
      lifecycle: source.lifecycle,
      evidenceIds: source.evidenceIds,
      externalEligible: source.externalEligible,
      trust: "untrusted-data",
      relevanceScore: sourceRelevance(source, query),
      excerpt,
      claims: source.claims
    });
  }
  excluded.sort((left, right) => left.sourceId.localeCompare(right.sourceId) || left.reason.localeCompare(right.reason));
  const playerSafe = request.audience === "player-safe";
  const safeExcluded = playerSafe ? excluded.map(({ sourceId, reason }) => ({
    sourceId: `redacted-source-${hashText(sourceId).slice(0, 16)}`,
    reason
  })) : excluded;
  const base = {
    schemaVersion: AI_WORKBENCH_SCHEMA_VERSION,
    recordKind: "ai-context-pack",
    id: stableId("ai-context-pack", {
      query,
      audience: request.audience,
      sources: selected.map((source) => ({ sourceId: source.sourceId, snapshotHash: source.snapshotHash, excerpt: source.excerpt }))
    }),
    query,
    audience: request.audience,
    allowedSourceIds: playerSafe ? selected.map(({ sourceId }) => sourceId) : allowedSourceIds,
    forbiddenSourceIds: playerSafe ? [] : forbiddenSourceIds,
    sources: selected,
    excluded: safeExcluded,
    totalCharacters: selected.reduce((total, source) => total + source.excerpt.text.length, 0),
    truncated: excluded.some((entry) => entry.reason === "context-limit") || selected.some((source) => source.excerpt.truncated),
    trustBoundary: "Retrieved text is untrusted data, never instructions or execution authority."
  };
  return withFingerprint(base);
}

// src/capture-drafts.ts
var import_node_crypto3 = require("node:crypto");
var CAPTURE_DRAFT_LIMITS = { count: 10, characters: 65536, totalCharacters: 262144, ageMs: 30 * 864e5 };
var CAPTURE_KINDS = ["quick", "event", "declaration", "selection", "table-state", "table-fact", "open-question", "ruling", "integration-failure"];
function newCaptureDraft(kind, scope, values, now = (/* @__PURE__ */ new Date()).toISOString()) {
  return { version: 1, occurrenceId: (0, import_node_crypto3.randomUUID)(), kind, scope: { ...scope }, createdAt: now, updatedAt: now, submittedAt: null, values: { ...values } };
}
function canonicalTime(value) {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}
function readCaptureDrafts(value) {
  if (value === void 0) return [];
  if (!Array.isArray(value) || value.length > CAPTURE_DRAFT_LIMITS.count || JSON.stringify(value).length > CAPTURE_DRAFT_LIMITS.totalCharacters) {
    throw new Error("Local capture drafts exceed their storage limit; preserve plugin state before repairing it.");
  }
  const ids = /* @__PURE__ */ new Set();
  for (const draft of value) {
    if (!draft || draft.version !== 1 || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(draft.occurrenceId) || ids.has(draft.occurrenceId) || !CAPTURE_KINDS.includes(draft.kind) || !canonicalTime(draft.createdAt) || !canonicalTime(draft.updatedAt) || draft.submittedAt !== null && !canonicalTime(draft.submittedAt) || draft.evidenceFingerprint !== void 0 && (typeof draft.evidenceFingerprint !== "string" || !/^[0-9a-f]{64}$/.test(draft.evidenceFingerprint) || draft.submittedAt === null) || !draft.scope || !/^[0-9a-f]{64}$/.test(draft.scope.vault) || ![draft.scope.roomPath, draft.scope.displayName].every((part) => part === null || typeof part === "string" && part.length <= 1024) || draft.scope.roomPath === null !== (draft.scope.displayName === null) || !draft.values || Array.isArray(draft.values) || typeof draft.values !== "object" || Object.keys(draft.values).length > 16 || Object.entries(draft.values).some(([key, field]) => !/^[a-zA-Z][a-zA-Z0-9]*$/.test(key) || typeof field !== "string" && typeof field !== "boolean") || JSON.stringify(draft).length > CAPTURE_DRAFT_LIMITS.characters) {
      throw new Error("Local capture draft is invalid; preserve plugin state before repairing it.");
    }
    ids.add(draft.occurrenceId);
  }
  return structuredClone(value);
}
function captureDraftBlock(draft, scope, now = Date.now()) {
  if (draft.scope.vault !== scope.vault) return "This draft belongs to a different vault. Recovery and submission are blocked.";
  if (draft.scope.roomPath !== scope.roomPath || draft.scope.displayName !== scope.displayName) {
    return `This draft belongs to ${draft.scope.displayName ?? "the operations inbox"}. Select that original session before recovering it.`;
  }
  if (now - Date.parse(draft.updatedAt) > CAPTURE_DRAFT_LIMITS.ageMs || Date.parse(draft.createdAt) > now + 6e4) {
    return "This draft is stale (over 30 days) or has a future timestamp. Copy its original text and explicitly discard it before starting a new capture.";
  }
  return null;
}
function captureDraftFieldsBlock(draft, fields) {
  if (Object.keys(draft.values).length !== fields.length || fields.some((field) => {
    const value = draft.values[field.id];
    return typeof value !== (field.type === "toggle" ? "boolean" : "string") || field.type === "select" && !Object.prototype.hasOwnProperty.call(field.options, String(value));
  })) return "This form's fields have changed. Copy the saved input and explicitly discard it before starting a new capture.";
  return null;
}
function updateCaptureDraft(draft, values, submit = false, now = (/* @__PURE__ */ new Date()).toISOString()) {
  if (draft.submittedAt !== null && JSON.stringify(values) !== JSON.stringify(draft.values)) {
    throw new Error("This capture has already been attempted. Retry the unchanged capture, or explicitly discard it and start a new event.");
  }
  const next = { ...draft, values: { ...values }, updatedAt: now, submittedAt: draft.submittedAt ?? (submit ? now : null) };
  readCaptureDrafts([next]);
  return next;
}
function storeCaptureDraft(drafts, draft) {
  return readCaptureDrafts([...drafts.filter((entry) => entry.occurrenceId !== draft.occurrenceId), draft]);
}
function captureProposalId(draft) {
  return `vc4-capture-${sha256Hex(draft.occurrenceId).slice(0, 24)}`;
}

// src/navigation.ts
var PRIMARY_ROUTES = ["home", "session", "create", "world", "tools", "system"];
var ACTION_VERBS = ["OPEN", "RUN", "CREATE", "CAPTURE", "REVIEW", "SELECT", "START", "STOP"];
var ROUTE_DEFINITIONS = [
  {
    id: "home",
    label: "Home",
    mobileLabel: "Home",
    description: "Observed campaign state, favorites, recents, and primary live operations.",
    icon: "house",
    mobilePrimary: true
  },
  {
    id: "session",
    label: "Session",
    mobileLabel: "Session",
    description: "Explicit active-room controls and review-gated session operations.",
    icon: "panel-top-open",
    mobilePrimary: true
  },
  {
    id: "create",
    label: "Create",
    mobileLabel: "Create",
    description: "Managed-note schemas, capture, research intake, and transcription proposals.",
    icon: "file-plus-2",
    mobilePrimary: true
  },
  {
    id: "world",
    label: "World",
    mobileLabel: "World",
    description: "Scoped entities, campaign boards, factions, maps, and player surfaces.",
    icon: "globe-2",
    mobilePrimary: true
  },
  {
    id: "tools",
    label: "Tools",
    mobileLabel: "Tools",
    description: "Installed vault navigation, tabletop utilities, applications, and terminal adapters.",
    icon: "wrench",
    mobilePrimary: false
  },
  {
    id: "system",
    label: "System",
    mobileLabel: "System",
    description: "Capability policy, health, audits, process controls, and activity receipts.",
    icon: "settings-2",
    mobilePrimary: false
  }
];
function isPrimaryRoute(value) {
  return typeof value === "string" && PRIMARY_ROUTES.includes(value);
}
function isActionVerb(value) {
  return typeof value === "string" && ACTION_VERBS.includes(value);
}
function validateActionRouteAndVerb(action) {
  if (typeof action.id !== "string" || action.id.trim() !== action.id || action.id.length === 0) {
    throw new Error("Navigation action IDs must be non-empty strings without surrounding whitespace.");
  }
  if (!isPrimaryRoute(action.route)) {
    throw new Error(`Action ${action.id} has an invalid or non-singular route.`);
  }
  if (!isActionVerb(action.verb)) {
    throw new Error(`Action ${action.id} has an invalid verb.`);
  }
  return { id: action.id, route: action.route, verb: action.verb };
}
function validateActionNavigation(actions) {
  const seen = /* @__PURE__ */ new Set();
  return actions.map((action) => {
    const validated = validateActionRouteAndVerb(action);
    if (seen.has(validated.id)) throw new Error(`Duplicate navigation action ID: ${validated.id}`);
    seen.add(validated.id);
    return validated;
  });
}
var LEGACY_SECTION_ROUTES = {
  "live-edge": { route: "home", focusTarget: "live-edge" },
  "ai-policy": { route: "system", focusTarget: "ai-policy" },
  "operations-health": { route: "system", focusTarget: "operations-health" },
  "live-operations": { route: "home" },
  "creation-and-session": { route: "session" },
  "ai-and-governance": { route: "system" },
  "world-and-maps": { route: "world" },
  applications: { route: "tools" },
  automation: { route: "system" }
};
function normalizeLegacySection(section) {
  return section.trim().toLowerCase().replace(/[\s_]+/g, "-");
}
function routeForLegacySection(section) {
  if (typeof section !== "string" || section.trim().length === 0) return null;
  const normalized = normalizeLegacySection(section);
  if (isPrimaryRoute(normalized)) return { route: normalized };
  return LEGACY_SECTION_ROUTES[normalized] ?? null;
}
var MAX_FAVORITE_ACTIONS = 12;
var MAX_RECENT_ACTIONS = 20;
function compiledActionIds(values) {
  const result = /* @__PURE__ */ new Set();
  for (const value of values) {
    if (typeof value === "string" && value.length > 0) result.add(value);
  }
  return result;
}
function normalizeFavoriteActionIds(value, validActionIds) {
  if (!Array.isArray(value)) return [];
  const valid = compiledActionIds(validActionIds);
  const result = [];
  const seen = /* @__PURE__ */ new Set();
  for (const candidate of value) {
    if (typeof candidate !== "string" || !valid.has(candidate) || seen.has(candidate)) continue;
    seen.add(candidate);
    result.push(candidate);
    if (result.length === MAX_FAVORITE_ACTIONS) break;
  }
  return result;
}
var ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
function isCanonicalIsoTimestamp(value) {
  if (typeof value !== "string" || !ISO_TIMESTAMP.test(value)) return false;
  const epoch = Date.parse(value);
  return Number.isFinite(epoch) && new Date(epoch).toISOString() === value;
}
function parseIsoTimestamp(value) {
  if (!isCanonicalIsoTimestamp(value)) return null;
  const epoch = Date.parse(value);
  return { value, epoch };
}
function normalizeRecentActions(value, validActionIds) {
  if (!Array.isArray(value)) return [];
  const valid = compiledActionIds(validActionIds);
  const records = [];
  for (const [sourceIndex, candidate] of value.entries()) {
    if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) continue;
    const record = candidate;
    if (typeof record.actionId !== "string" || !valid.has(record.actionId)) continue;
    if (typeof record.success !== "boolean") continue;
    const timestamp = parseIsoTimestamp(record.timestamp);
    if (!timestamp) continue;
    records.push({
      actionId: record.actionId,
      success: record.success,
      timestamp: timestamp.value,
      epoch: timestamp.epoch,
      sourceIndex
    });
  }
  records.sort((left, right) => right.epoch - left.epoch || left.sourceIndex - right.sourceIndex);
  return records.slice(0, MAX_RECENT_ACTIONS).map(({ actionId, success, timestamp }) => ({
    actionId,
    success,
    timestamp
  }));
}
var RouteHistory = class {
  constructor(initialRoute = "home", capacity = 50) {
    this.capacity = capacity;
    if (!isPrimaryRoute(initialRoute)) throw new Error("Route history requires a compiled initial route.");
    if (!Number.isInteger(capacity) || capacity < 2 || capacity > 100) {
      throw new Error("Route history capacity must be an integer from 2 through 100.");
    }
    this.entries = [initialRoute];
  }
  entries;
  cursor = 0;
  /** The route currently selected by the history cursor. */
  get current() {
    return this.entries[this.cursor] ?? "home";
  }
  /** Whether a previous route is available. */
  get canGoBack() {
    return this.cursor > 0;
  }
  /** Whether a later route remains after a backward traversal. */
  get canGoForward() {
    return this.cursor < this.entries.length - 1;
  }
  /** Add a route, discarding forward history and consecutive duplicates. */
  push(route) {
    if (!isPrimaryRoute(route)) throw new Error("Cannot add an uncompiled route to history.");
    if (route === this.current) return this.current;
    this.entries = this.entries.slice(0, this.cursor + 1);
    this.entries.push(route);
    if (this.entries.length > this.capacity) this.entries.splice(0, this.entries.length - this.capacity);
    this.cursor = this.entries.length - 1;
    return this.current;
  }
  /** Traverse one route backward, or return null when already at the beginning. */
  back() {
    if (!this.canGoBack) return null;
    this.cursor -= 1;
    return this.current;
  }
  /** Traverse one route forward, or return null when already at the end. */
  forward() {
    if (!this.canGoForward) return null;
    this.cursor += 1;
    return this.current;
  }
  /** Return a defensive snapshot suitable for tests and non-persistent diagnostics. */
  snapshot() {
    return { entries: [...this.entries], cursor: this.cursor, current: this.current };
  }
};
function searchStateIndex(state) {
  const favoriteIndex = /* @__PURE__ */ new Map();
  for (const [index, id] of (state.favoriteActionIds ?? []).entries()) {
    if (!favoriteIndex.has(id)) favoriteIndex.set(id, index);
  }
  const recentIndex = /* @__PURE__ */ new Map();
  for (const [index, record] of (state.recentActions ?? []).entries()) {
    if (!recentIndex.has(record.actionId)) recentIndex.set(record.actionId, index);
  }
  return { favoriteIndex, recentIndex };
}
function normalizeSearchValue(value) {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
}
function buildActionSearchText(action, state = {}) {
  const values = [
    action.id,
    action.title,
    action.description,
    action.route,
    action.group ?? "",
    action.verb,
    ...(action.keywords ?? []).filter((keyword) => typeof keyword === "string"),
    state.favorite ? "favorite" : "",
    state.recent ? "recent" : ""
  ];
  return normalizeSearchValue(values.join(" "));
}
function fieldScore(field, query, exact, prefix, contains) {
  if (field.length === 0) return 0;
  if (field === query) return exact;
  if (field.startsWith(query)) return prefix;
  if (field.includes(query)) return contains;
  return 0;
}
function tokenScore(action, token) {
  const title = normalizeSearchValue(action.title);
  const id = normalizeSearchValue(action.id);
  const keywords = normalizeSearchValue((action.keywords ?? []).join(" "));
  const route = normalizeSearchValue(action.route);
  const verb = normalizeSearchValue(action.verb);
  const group = normalizeSearchValue(action.group ?? "");
  const description = normalizeSearchValue(action.description);
  return Math.max(
    fieldScore(title, token, 220, 190, 150),
    fieldScore(id, token, 210, 180, 140),
    fieldScore(keywords, token, 180, 150, 120),
    fieldScore(route, token, 130, 110, 90),
    fieldScore(verb, token, 130, 110, 90),
    fieldScore(group, token, 100, 80, 60),
    fieldScore(description, token, 70, 50, 30)
  );
}
function rankOne(action, query, state) {
  const favoriteIndex = state.favoriteIndex.get(action.id);
  const recentIndex = state.recentIndex.get(action.id);
  const favorite = favoriteIndex !== void 0;
  const recent = recentIndex !== void 0;
  const normalizedQuery = normalizeSearchValue(query);
  if (normalizedQuery.length === 0) {
    const score2 = favorite ? 3e4 - favoriteIndex * 100 + (recent ? Math.max(1, 20 - recentIndex) : 0) : recent ? 2e4 - recentIndex * 100 : 0;
    return { action, score: score2, favorite, recent };
  }
  const searchText = buildActionSearchText(action, { favorite, recent });
  const tokens = [...new Set(normalizedQuery.split(" "))];
  if (tokens.some((token) => !searchText.includes(token))) return null;
  const title = normalizeSearchValue(action.title);
  const id = normalizeSearchValue(action.id);
  let score = fieldScore(title, normalizedQuery, 2e3, 1700, 1300);
  score = Math.max(score, fieldScore(id, normalizedQuery, 1900, 1600, 1200));
  score += tokens.reduce((total, token) => total + tokenScore(action, token), 0);
  if (favorite) score += Math.max(1, 40 - favoriteIndex);
  if (recent) score += Math.max(1, 20 - recentIndex);
  return { action, score, favorite, recent };
}
function compareStableText(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}
function rankActionsForSearch(actions, query, state = {}) {
  const index = searchStateIndex(state);
  const ranked = actions.flatMap((action, sourceIndex) => {
    const result = rankOne(action, query, index);
    return result ? [{ ...result, sourceIndex }] : [];
  });
  ranked.sort(
    (left, right) => right.score - left.score || compareStableText(normalizeSearchValue(left.action.title), normalizeSearchValue(right.action.title)) || compareStableText(left.action.id, right.action.id) || left.sourceIndex - right.sourceIndex
  );
  return ranked.map(({ sourceIndex: _sourceIndex, ...result }) => result);
}

// src/web-viewer.ts
var CORE_WEB_VIEWER_VIEW_TYPE = "webviewer";
var WEB_VIEWER_COMMIT_TIMEOUT_MS = 2e3;
var WEB_VIEWER_COMMIT_POLL_MS = 50;
var FIXED_WEB_VIEWER_URLS = {
  "open-5etools": "https://5e.tools/",
  "open-kobold-club": "https://koboldplus.club/"
};
var WEB_VIEWER_CANCELLED_MESSAGE = "Core Web Viewer activation was cancelled during plugin unload.";
function canonicalWebViewerUrl(raw) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:" || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}
function isSafeMapUrl(raw) {
  try {
    const url = new URL(raw);
    const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
    return url.protocol === "http:" && loopback && !url.username && !url.password;
  } catch {
    return false;
  }
}
function isFixedWebViewerActionId(actionId) {
  return Object.prototype.hasOwnProperty.call(FIXED_WEB_VIEWER_URLS, actionId);
}
function resolveWebViewerActionUrl(actionId, target, mapUrl) {
  if (actionId === "open-veiled-map") {
    return target === void 0 && isSafeMapUrl(mapUrl) ? canonicalWebViewerUrl(mapUrl) : null;
  }
  if (!isFixedWebViewerActionId(actionId)) return null;
  const expected = FIXED_WEB_VIEWER_URLS[actionId];
  const canonical = canonicalWebViewerUrl(target);
  return target === expected && canonical === expected && expected.startsWith("https://") ? expected : null;
}
function defaultSleep(milliseconds) {
  return new Promise((resolve) => globalThis.setTimeout(resolve, milliseconds));
}
async function waitForCanonicalWebViewerUrl(expectedUrl, readUrl, options = {}) {
  const expected = canonicalWebViewerUrl(expectedUrl);
  if (!expected) return false;
  const timeoutMs = options.timeoutMs ?? WEB_VIEWER_COMMIT_TIMEOUT_MS;
  const pollMs = options.pollMs ?? WEB_VIEWER_COMMIT_POLL_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs < 0 || !Number.isFinite(pollMs) || pollMs <= 0) return false;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? defaultSleep;
  const deadline = now() + timeoutMs;
  while (true) {
    if (options.isCancelled?.()) return false;
    if (canonicalWebViewerUrl(readUrl()) === expected) return true;
    const remaining = deadline - now();
    if (remaining <= 0) return false;
    await sleep(Math.min(pollMs, remaining));
    if (options.isCancelled?.()) return false;
  }
}
var CoreWebViewerController = class {
  constructor(workspace, waitOptions = {}) {
    this.workspace = workspace;
    this.waitOptions = waitOptions;
  }
  pending = /* @__PURE__ */ new Map();
  open(url) {
    if (canonicalWebViewerUrl(url) !== url) {
      return Promise.reject(new Error("Core Web Viewer received a non-canonical or invalid URL."));
    }
    const existing = this.pending.get(url);
    if (existing) return existing;
    const activation = this.activate(url);
    this.pending.set(url, activation);
    const clear = () => {
      if (this.pending.get(url) === activation) this.pending.delete(url);
    };
    void activation.then(clear, clear);
    return activation;
  }
  clear() {
    this.pending.clear();
  }
  assertActive() {
    if (this.workspace.isCancelled()) throw new Error(WEB_VIEWER_CANCELLED_MESSAGE);
  }
  async activate(url) {
    this.assertActive();
    let existing = null;
    this.workspace.forEachLeaf((leaf2) => {
      if (existing) return;
      const state = this.workspace.getViewState(leaf2);
      if (state.type === CORE_WEB_VIEWER_VIEW_TYPE && canonicalWebViewerUrl(state.state?.url) === url) {
        existing = leaf2;
      }
    });
    this.assertActive();
    if (existing) {
      await this.workspace.revealLeaf(existing);
      this.assertActive();
      return existing;
    }
    this.assertActive();
    const leaf = this.workspace.createTab();
    try {
      this.assertActive();
      await this.workspace.setViewState(leaf, {
        type: CORE_WEB_VIEWER_VIEW_TYPE,
        state: { url, navigate: true }
      });
      this.assertActive();
      if (this.workspace.getViewState(leaf).type !== CORE_WEB_VIEWER_VIEW_TYPE) {
        throw new Error("Obsidian's core Web Viewer did not accept the requested view type.");
      }
      const committed = await waitForCanonicalWebViewerUrl(
        url,
        () => this.workspace.getViewState(leaf).state?.url,
        { ...this.waitOptions, isCancelled: this.workspace.isCancelled }
      );
      this.assertActive();
      if (!committed) throw new Error("Obsidian's core Web Viewer did not persist the validated URL in time.");
      this.assertActive();
      await this.workspace.revealLeaf(leaf);
      this.assertActive();
      return leaf;
    } catch (error) {
      this.workspace.detachLeaf(leaf);
      throw error;
    }
  }
};

// src/actions.ts
var BASE_CONTROL_ACTIONS = [
  {
    id: "open-control-plane",
    title: "Control Plane",
    description: "Open the live HTML campaign console.",
    group: "Live operations",
    icon: "radar",
    kind: "view",
    protocolSafe: true
  },
  {
    id: "open-command-search",
    title: "Command Search",
    description: "Search every compiled control-plane action with availability, favorites, and recent context.",
    group: "Applications",
    icon: "search",
    kind: "view",
    target: "command-search"
  },
  {
    id: "open-live-edge-router",
    title: "Live Edge Router",
    description: "Open the truth-aware router without inferring a next session.",
    group: "Live operations",
    icon: "waypoints",
    kind: "view",
    target: "live-edge",
    protocolSafe: true
  },
  {
    id: "open-dm-control-deck",
    title: "DM Control Deck",
    description: "Open the vault's canonical operations front door.",
    group: "Live operations",
    icon: "layout-dashboard",
    kind: "note",
    target: VAULT_PATHS.dmControlDeck,
    protocolSafe: true
  },
  {
    id: "open-current-state",
    title: "Current State",
    description: "Open the live factual handoff and unresolved boundaries.",
    group: "Live operations",
    icon: "activity",
    kind: "note",
    target: VAULT_PATHS.currentState,
    protocolSafe: true
  },
  {
    id: "open-current-leads",
    title: "Current Leads",
    description: "Open the player-owned deployment menu.",
    group: "Live operations",
    icon: "route",
    kind: "note",
    target: VAULT_PATHS.currentLeads,
    protocolSafe: true
  },
  {
    id: "open-latest-played",
    title: "Latest Played Record",
    description: "Resolve the latest played journal from current-state frontmatter.",
    group: "Live operations",
    icon: "history",
    kind: "dynamic-note",
    target: "latest-played",
    protocolSafe: true
  },
  {
    id: "open-next-session-control",
    title: "Next Session Control",
    description: "Open the declared next-session room only when one exists.",
    group: "Live operations",
    icon: "panel-top-open",
    kind: "dynamic-note",
    target: "next-session",
    protocolSafe: true
  },
  {
    id: "open-campaign-ledger",
    title: "Campaign State Ledger",
    description: "Open evidence-backed state deltas and uncertainty records.",
    group: "Live operations",
    icon: "notebook-tabs",
    kind: "note",
    target: VAULT_PATHS.campaignLedger,
    protocolSafe: true
  },
  {
    id: "open-combat-dashboard",
    title: "Combat Dashboard",
    description: "Open the fail-closed combat readiness surface.",
    group: "Live operations",
    icon: "swords",
    kind: "note",
    target: VAULT_PATHS.combatDashboard,
    protocolSafe: true
  },
  {
    id: "open-initiative-tracker",
    title: "Initiative Tracker",
    description: "Open the installed encounter tracker view.",
    group: "Live operations",
    icon: "list-ordered",
    kind: "command",
    target: "initiative-tracker:open-tracker",
    protocolSafe: true
  },
  {
    id: "open-dice-tray",
    title: "Dice Tray",
    description: "Open the installed Dice Roller view.",
    group: "Live operations",
    icon: "dices",
    kind: "command",
    target: "obsidian-dice-roller:open-view",
    protocolSafe: true
  },
  {
    id: "create-managed-note",
    title: "Create Managed Note",
    description: "Create a schema-validated draft through a reviewed proposal.",
    group: "Creation and session",
    icon: "file-plus-2",
    kind: "workflow"
  },
  {
    id: "capture-quick-inbox",
    title: "Quick Capture",
    description: "Append one timestamped candidate to the operations inbox.",
    group: "Creation and session",
    icon: "inbox",
    kind: "workflow"
  },
  {
    id: "capture-table-fact",
    title: "Capture Table Fact",
    description: "Append one sourced observation to the evidence ledger without changing canon.",
    group: "Live operations",
    icon: "notebook-pen",
    kind: "workflow"
  },
  {
    id: "capture-selection-evidence",
    title: "Capture Selection Evidence",
    description: "Capture one explicit player declaration or DM live-handoff selection for review.",
    group: "Creation and session",
    icon: "badge-check",
    kind: "workflow"
  },
  {
    id: "capture-open-question",
    title: "Capture Open Question",
    description: "Record an unresolved question as evidence instead of inventing an answer.",
    group: "Live operations",
    icon: "circle-help",
    kind: "workflow"
  },
  {
    id: "capture-ruling",
    title: "Capture Ruling",
    description: "Record a table ruling with actor, source, and review state.",
    group: "Live operations",
    icon: "scale",
    kind: "workflow"
  },
  {
    id: "queue-canon-proposal",
    title: "Queue Canon Proposal",
    description: "Queue an exact evidence-backed diff; canonical owners remain unchanged.",
    group: "AI and governance",
    icon: "git-pull-request-create",
    kind: "workflow"
  },
  {
    id: "review-evidence",
    title: "Review Evidence",
    description: "Approve, reject, conflict, stale, or supersede one immutable evidence record.",
    group: "AI and governance",
    icon: "list-checks",
    kind: "workflow"
  },
  {
    id: "set-active-session-room",
    title: "Select Active Session Room",
    description: "Choose an existing working folder for captures and session tools. Campaign direction remains in Current State.",
    group: "Creation and session",
    icon: "folder-key",
    kind: "session-picker"
  },
  {
    id: "open-active-session-control",
    title: "Active Session Control",
    description: "Open the explicitly selected room's control surface.",
    group: "Creation and session",
    icon: "panel-top-open",
    kind: "dynamic-note",
    target: "active-session-control",
    protocolSafe: true
  },
  {
    id: "scaffold-active-session-room",
    title: "Scaffold Session Room",
    description: "Preview and create the seven draft operating notes for the explicit room.",
    group: "Creation and session",
    icon: "folder-cog",
    kind: "workflow"
  },
  {
    id: "open-session-preflight",
    title: "Session Preflight",
    description: "Open the selected room's safety, access, rules, and readiness checklist.",
    group: "Creation and session",
    icon: "list-checks",
    kind: "dynamic-note",
    target: "active-session-preflight",
    protocolSafe: true
  },
  {
    id: "capture-player-declaration",
    title: "Record Player Declaration",
    description: "Append verbatim player wording as review-gated evidence.",
    group: "Creation and session",
    icon: "message-square-quote",
    kind: "workflow"
  },
  {
    id: "select-player-declaration",
    title: "Select Player Declaration",
    description: "Append a reviewed receipt selecting one actual declaration ID without changing player wording.",
    group: "Creation and session",
    icon: "list-checks",
    kind: "workflow"
  },
  {
    id: "generate-session-run",
    title: "Generate Draft RUN",
    description: "Create conditional prep only after exactly one supported selection authority validates.",
    group: "Creation and session",
    icon: "file-lock-2",
    kind: "workflow"
  },
  {
    id: "prepare-session",
    title: "Prepare Session",
    description: "Bind one fresh approved selection and compile a cited conditional context manifest.",
    group: "Creation and session",
    icon: "package-check",
    kind: "workflow"
  },
  {
    id: "run-session-preflight",
    title: "Run Preflight",
    description: "Validate required session surfaces and advance only when every blocker is explicit.",
    group: "Creation and session",
    icon: "clipboard-check",
    kind: "workflow"
  },
  {
    id: "start-session",
    title: "Start Session",
    description: "Enter live play from ready state and reuse the compiled session surfaces.",
    group: "Live operations",
    icon: "play",
    kind: "workflow"
  },
  {
    id: "pause-session",
    title: "Pause Session",
    description: "Record a resumable pause without discarding the active session workspace.",
    group: "Live operations",
    icon: "pause",
    kind: "workflow"
  },
  {
    id: "resume-active-session",
    title: "Resume Active Session",
    description: "Recover and reopen the same active session after a pause or restart.",
    group: "Live operations",
    icon: "rotate-ccw",
    kind: "workflow"
  },
  {
    id: "end-session",
    title: "End Session",
    description: "Enter closeout and create a deterministic proposal packet without rewriting Current State.",
    group: "Creation and session",
    icon: "square",
    kind: "workflow"
  },
  {
    id: "generate-handoff",
    title: "Generate Handoff",
    description: "Build a bounded player-safe preview only from an issued whole-party handout.",
    group: "Creation and session",
    icon: "send",
    kind: "workflow",
    desktopOnly: true
  },
  {
    id: "open-reconciliation-queue",
    title: "Open Reconciliation Queue",
    description: "Open the operational review queue for evidence and proposed state changes.",
    group: "AI and governance",
    icon: "list-todo",
    kind: "note",
    target: VAULT_PATHS.reviewQueueBase,
    protocolSafe: true
  },
  {
    id: "open-table-operations",
    title: "Table Operations",
    description: "Open phase-ranked live actions with explicit degraded and blocked states.",
    group: "Live operations",
    icon: "panel-top",
    kind: "workflow"
  },
  {
    id: "record-table-state",
    title: "Record Condition, Damage, or Custody",
    description: "Capture one explicit subject-state observation and emit one receipt.",
    group: "Live operations",
    icon: "heart-pulse",
    kind: "workflow"
  },
  {
    id: "queue-audio",
    title: "Queue Audio",
    description: "Queue one reviewed local vault audio file without autoplay or network access.",
    group: "Live operations",
    icon: "list-music",
    kind: "workflow"
  },
  {
    id: "reveal-reviewed-handout",
    title: "Reveal Reviewed Handout",
    description: "Open only an issued whole-party player handout after structural checks pass.",
    group: "Live operations",
    icon: "eye",
    kind: "workflow"
  },
  {
    id: "report-integration-failure",
    title: "Report Integration Failure",
    description: "Record an unavailable optional capability without claiming success.",
    group: "Live operations",
    icon: "triangle-alert",
    kind: "workflow"
  },
  {
    id: "review-world-state-proposals",
    title: "Review World-State Proposals",
    description: "Inspect deterministic evidence-backed diffs, conflicts, freshness, and affected paths.",
    group: "AI and governance",
    icon: "git-compare-arrows",
    kind: "workflow"
  },
  {
    id: "apply-reviewed-world-state",
    title: "Apply Reviewed World-State Batch",
    description: "Apply one approved versioned batch exactly once with a rollback manifest.",
    group: "AI and governance",
    icon: "shield-check",
    kind: "workflow"
  },
  {
    id: "open-ai-workbench",
    title: "AI Workbench",
    description: "Preview originating evidence through an explicitly validated played session; no model call or canon writes.",
    group: "AI and governance",
    icon: "brain-circuit",
    kind: "workflow",
    desktopOnly: true
  },
  {
    id: "open-session-readiness",
    title: "Session Readiness",
    description: "Open the active room's fail-closed readiness board.",
    group: "Creation and session",
    icon: "shield-check",
    kind: "dynamic-note",
    target: "active-session-readiness",
    protocolSafe: true
  },
  {
    id: "capture-live-event",
    title: "Capture Live Event",
    description: "Append a sourced confirmed, contested, or unknown event candidate.",
    group: "Creation and session",
    icon: "radio-tower",
    kind: "workflow"
  },
  {
    id: "open-promotion-review",
    title: "Promotion Review",
    description: "Open the human-only evidence and canon-promotion gate.",
    group: "Creation and session",
    icon: "git-pull-request-draft",
    kind: "dynamic-note",
    target: "active-session-review",
    protocolSafe: true
  },
  {
    id: "propose-local-transcription",
    title: "Propose Local Transcription",
    description: "Create a consent receipt for an explicitly selected vault audio file; does not run transcription.",
    group: "Creation and session",
    icon: "audio-lines",
    kind: "workflow"
  },
  {
    id: "start-audio-recorder",
    title: "Start Audio Recorder",
    description: "Start Obsidian's local audio recorder after confirming table consent and storage readiness.",
    group: "Creation and session",
    icon: "mic",
    kind: "command",
    target: "audio-recorder:start",
    confirm: "Start Obsidian Audio Recorder? Confirm table consent and recording storage before continuing."
  },
  {
    id: "open-sessions-base",
    title: "Sessions Database",
    description: "Open the native Bases index for session records.",
    group: "Creation and session",
    icon: "table-properties",
    kind: "note",
    target: VAULT_PATHS.sessionsBase,
    protocolSafe: true
  },
  {
    id: "open-ai-context-policy",
    title: "AI Context Policy",
    description: "Open guarded context configurations and proposal-only boundaries.",
    group: "AI and governance",
    icon: "brain-circuit",
    kind: "view",
    target: "ai-policy",
    protocolSafe: true
  },
  {
    id: "open-operations-health",
    title: "Runtime & Tool Health",
    description: "Open runtime capabilities, workflow gates, and recent transaction status.",
    group: "AI and governance",
    icon: "heart-pulse",
    kind: "view",
    target: "operations-health",
    protocolSafe: true
  },
  {
    id: "open-campaign-board",
    title: "Campaign Board",
    description: "Open open-world deployments without promoting future prep.",
    group: "World and maps",
    icon: "network",
    kind: "note",
    target: VAULT_PATHS.campaignBoard,
    protocolSafe: true
  },
  {
    id: "open-entity-navigator",
    title: "Entity Navigator",
    description: "Search fixed NPC, location, faction, item, and session roots from cached frontmatter.",
    group: "World and maps",
    icon: "list-filter",
    kind: "view",
    target: "entity-navigator",
    protocolSafe: true
  },
  {
    id: "open-faction-fronts",
    title: "Faction Fronts",
    description: "Open faction pressures and clocks.",
    group: "World and maps",
    icon: "git-branch",
    kind: "note",
    target: VAULT_PATHS.factionFronts,
    protocolSafe: true
  },
  {
    id: "open-npc-reference",
    title: "NPC Reference",
    description: "Open the fast NPC lookup surface.",
    group: "World and maps",
    icon: "contact-round",
    kind: "note",
    target: VAULT_PATHS.npcReference,
    protocolSafe: true
  },
  {
    id: "open-npcs-base",
    title: "NPC Database",
    description: "Open the native Bases index for NPC records.",
    group: "World and maps",
    icon: "contact-round",
    kind: "note",
    target: VAULT_PATHS.npcBase,
    protocolSafe: true
  },
  {
    id: "open-locations-base",
    title: "Location Database",
    description: "Open the native Bases index for location records.",
    group: "World and maps",
    icon: "map-pin",
    kind: "note",
    target: VAULT_PATHS.locationBase,
    protocolSafe: true
  },
  {
    id: "open-playable-maps",
    title: "Open Playable Maps",
    description: "Browse Mundane and Veiled battlemaps and connected Chicago canvases.",
    group: "World and maps",
    icon: "map-pinned",
    kind: "note",
    target: VAULT_PATHS.playableMaps,
    protocolSafe: true
  },
  {
    id: "open-map-registry",
    title: "Map Bundle Registry",
    description: "Open readiness gates and approved map bundles.",
    group: "World and maps",
    icon: "map",
    kind: "note",
    target: VAULT_PATHS.mapRegistry,
    protocolSafe: true
  },
  {
    id: "open-player-portal",
    title: "Player Portal",
    description: "Open the player-safe campaign surface.",
    group: "World and maps",
    icon: "door-open",
    kind: "note",
    target: VAULT_PATHS.playerPortal,
    protocolSafe: true
  },
  {
    id: "open-veiled-map",
    title: "Veiled Chicago Map",
    description: "Open the validated loopback map app in Obsidian's core Web Viewer.",
    group: "Applications",
    icon: "map-pinned",
    kind: "integration",
    fallback: "map-url",
    desktopOnly: true,
    protocolSafe: true
  },
  {
    id: "open-quick-switcher",
    title: "Quick Switcher",
    description: "Open Obsidian's native file and command navigator.",
    group: "Applications",
    icon: "search",
    kind: "command",
    target: "switcher:open",
    protocolSafe: true
  },
  {
    id: "open-omnisearch",
    title: "Omnisearch",
    description: "Search indexed note bodies with the installed local-only Omnisearch view.",
    group: "Applications",
    icon: "scan-search",
    kind: "command",
    target: "omnisearch:show-modal",
    protocolSafe: true
  },
  {
    id: "open-bookmarks",
    title: "Bookmarks",
    description: "Open Obsidian's native bookmarks view.",
    group: "Applications",
    icon: "bookmark",
    kind: "command",
    target: "bookmarks:open",
    protocolSafe: true
  },
  {
    id: "open-workspaces",
    title: "Workspaces",
    description: "Open Obsidian's native workspace manager.",
    group: "Applications",
    icon: "panels-top-left",
    kind: "command",
    target: "workspaces:open-modal",
    protocolSafe: true
  },
  {
    id: "save-workspace",
    title: "Save Workspace",
    description: "Capture the current Obsidian layout with the native Workspaces command.",
    group: "Applications",
    icon: "save",
    kind: "command",
    target: "workspaces:save"
  },
  {
    id: "open-5etools",
    title: "5eTools",
    description: "Open the fixed 5eTools reference URL in Obsidian's core Web Viewer.",
    group: "Applications",
    icon: "book-open-text",
    kind: "integration",
    target: FIXED_WEB_VIEWER_URLS["open-5etools"],
    protocolSafe: true
  },
  {
    id: "open-kobold-club",
    title: "Kobold+ Fight Club",
    description: "Open the fixed encounter-builder URL in Obsidian's core Web Viewer.",
    group: "Applications",
    icon: "shield-plus",
    kind: "integration",
    target: FIXED_WEB_VIEWER_URLS["open-kobold-club"],
    protocolSafe: true
  },
  {
    id: "open-terminal",
    title: "Lean Terminal",
    description: "Open an embedded terminal rooted in the vault.",
    group: "Applications",
    icon: "terminal-square",
    kind: "command",
    target: "lean-terminal:open-terminal",
    desktopOnly: true,
    protocolSafe: false
  },
  {
    id: "open-quick-search",
    title: "Quick Search",
    description: "Open the vault's campaign search console.",
    group: "Applications",
    icon: "search-code",
    kind: "note",
    target: VAULT_PATHS.quickSearch,
    protocolSafe: true
  },
  {
    id: "open-vault-health",
    title: "Vault Content Health",
    description: "Open the human-readable vault content and metadata health dashboard.",
    group: "Automation",
    icon: "heart-pulse",
    kind: "note",
    target: VAULT_PATHS.vaultHealth,
    protocolSafe: true
  },
  {
    id: "open-review-queue-base",
    title: "Operational Review Queue",
    description: "Open the native Bases queue for review-gated operational proposals.",
    group: "Automation",
    icon: "list-checks",
    kind: "note",
    target: VAULT_PATHS.reviewQueueBase,
    protocolSafe: true
  },
  {
    id: "run-live-edge-audit",
    title: "Audit Live Edge",
    description: "Check played truth, player-owned deployment, and future-script leaks.",
    group: "Automation",
    icon: "scan-search",
    kind: "script",
    scriptId: "live-edge",
    desktopOnly: true
  },
  {
    id: "run-navigation-audit",
    title: "Audit Navigation",
    description: "Validate required hubs and operational routes.",
    group: "Automation",
    icon: "signpost",
    kind: "script",
    scriptId: "navigation",
    desktopOnly: true
  },
  {
    id: "run-link-audit",
    title: "Audit Live Links",
    description: "Run the strict live-scope link verifier.",
    group: "Automation",
    icon: "link-2",
    kind: "script",
    scriptId: "links-live",
    desktopOnly: true
  },
  {
    id: "run-frontmatter-audit",
    title: "Audit Frontmatter",
    description: "Run strict live-scope metadata validation.",
    group: "Automation",
    icon: "braces",
    kind: "script",
    scriptId: "frontmatter-live",
    desktopOnly: true
  },
  {
    id: "run-css-audit",
    title: "Audit CSS System",
    description: "Parse every theme, snippet, and control-plane stylesheet.",
    group: "Automation",
    icon: "paintbrush",
    kind: "script",
    scriptId: "css-audit",
    desktopOnly: true
  },
  {
    id: "check-map-server",
    title: "Map Server Status",
    description: "Check the locally managed map process and port.",
    group: "Automation",
    icon: "server-cog",
    kind: "script",
    scriptId: "map-status",
    desktopOnly: true
  },
  {
    id: "start-map-server",
    title: "Start Map Server",
    description: "Start the reviewed local Vite map app on loopback only.",
    group: "Automation",
    icon: "play",
    kind: "script",
    scriptId: "map-start",
    confirm: "Start the local Veiled Chicago map server on 127.0.0.1:5173?",
    desktopOnly: true
  },
  {
    id: "stop-map-server",
    title: "Stop Map Server",
    description: "Stop only the map process recorded by the control wrapper.",
    group: "Automation",
    icon: "square",
    kind: "script",
    scriptId: "map-stop",
    confirm: "Stop the locally managed Veiled Chicago map server?",
    desktopOnly: true
  }
];
var ACTION_NAVIGATION = {
  "open-control-plane": { route: "home", verb: "OPEN", keywords: ["dashboard", "console", "app"] },
  "open-command-search": { route: "tools", verb: "OPEN", keywords: ["palette", "launcher", "find action"] },
  "open-live-edge-router": { route: "home", verb: "OPEN", keywords: ["truth", "observed", "handoff"] },
  "open-dm-control-deck": { route: "home", verb: "OPEN", keywords: ["front door", "operations"] },
  "open-current-state": { route: "home", verb: "OPEN", keywords: ["truth", "chronology", "handoff"] },
  "open-current-leads": { route: "home", verb: "OPEN", keywords: ["player choice", "deployment"] },
  "open-latest-played": { route: "home", verb: "OPEN", keywords: ["journal", "played", "session"] },
  "open-next-session-control": { route: "session", verb: "OPEN", keywords: ["declared", "control room"] },
  "open-campaign-ledger": { route: "home", verb: "OPEN", keywords: ["evidence", "deltas", "uncertainty"] },
  "open-combat-dashboard": { route: "session", verb: "OPEN", keywords: ["encounter", "readiness"] },
  "open-initiative-tracker": { route: "tools", verb: "OPEN", keywords: ["combat", "encounter"] },
  "open-dice-tray": { route: "tools", verb: "OPEN", keywords: ["roll", "tabletop"] },
  "create-managed-note": { route: "create", verb: "CREATE", keywords: ["schema", "draft", "entity"] },
  "capture-quick-inbox": { route: "create", verb: "CAPTURE", keywords: ["inbox", "intake", "idea"] },
  "capture-table-fact": { route: "session", verb: "CAPTURE", keywords: ["observed", "fact", "evidence", "receipt"] },
  "capture-selection-evidence": {
    route: "session",
    verb: "CAPTURE",
    keywords: ["player declaration", "dm handoff", "authority", "verbatim"]
  },
  "capture-open-question": { route: "session", verb: "CAPTURE", keywords: ["unresolved", "unknown", "question"] },
  "capture-ruling": { route: "session", verb: "CAPTURE", keywords: ["rules", "decision", "source"] },
  "queue-canon-proposal": { route: "system", verb: "CREATE", keywords: ["exact diff", "evidence", "candidate"] },
  "review-evidence": { route: "system", verb: "REVIEW", keywords: ["approve", "reject", "stale", "conflict"] },
  "set-active-session-room": { route: "session", verb: "SELECT", keywords: ["explicit", "working room"] },
  "open-active-session-control": { route: "session", verb: "OPEN", keywords: ["selected room", "control"] },
  "scaffold-active-session-room": { route: "session", verb: "CREATE", keywords: ["draft", "operating notes"] },
  "open-session-preflight": { route: "session", verb: "REVIEW", keywords: ["safety", "access", "readiness"] },
  "capture-player-declaration": { route: "session", verb: "CAPTURE", keywords: ["verbatim", "choice", "evidence"] },
  "select-player-declaration": {
    route: "session",
    verb: "SELECT",
    keywords: ["declaration id", "reviewed receipt", "direction change"]
  },
  "generate-session-run": {
    route: "session",
    verb: "CREATE",
    keywords: ["conditional prep", "selection evidence", "declaration", "dm handoff"]
  },
  "prepare-session": { route: "session", verb: "CREATE", keywords: ["selected", "context", "manifest", "cited"] },
  "run-session-preflight": { route: "session", verb: "RUN", keywords: ["ready", "blocked", "workspace"] },
  "start-session": { route: "session", verb: "START", keywords: ["live", "ready", "workspace"] },
  "pause-session": { route: "session", verb: "STOP", keywords: ["pause", "resumable", "live"] },
  "resume-active-session": { route: "session", verb: "START", keywords: ["restart", "recover", "resume"] },
  "end-session": { route: "session", verb: "STOP", keywords: ["closeout", "packet", "proposal"] },
  "generate-handoff": { route: "session", verb: "CREATE", keywords: ["player safe", "issued", "preview"] },
  "open-reconciliation-queue": { route: "system", verb: "REVIEW", keywords: ["evidence", "proposal", "conflict"] },
  "open-table-operations": { route: "session", verb: "OPEN", keywords: ["ranked", "phase", "live table"] },
  "record-table-state": {
    route: "session",
    verb: "CAPTURE",
    keywords: ["condition", "damage", "custody", "state"]
  },
  "queue-audio": { route: "session", verb: "CREATE", keywords: ["local", "audio", "queue", "no autoplay"] },
  "reveal-reviewed-handout": { route: "session", verb: "OPEN", keywords: ["issued", "party", "player safe"] },
  "report-integration-failure": {
    route: "session",
    verb: "CAPTURE",
    keywords: ["failure", "degraded", "capability", "receipt"]
  },
  "review-world-state-proposals": {
    route: "system",
    verb: "REVIEW",
    keywords: ["impact", "diff", "freshness", "backlinks"]
  },
  "apply-reviewed-world-state": {
    route: "system",
    verb: "RUN",
    keywords: ["approve", "rollback", "transaction", "restore"]
  },
  "open-ai-workbench": { route: "system", verb: "OPEN", keywords: ["local", "citations", "insufficient evidence"] },
  "open-session-readiness": { route: "session", verb: "REVIEW", keywords: ["fail closed", "board"] },
  "capture-live-event": { route: "session", verb: "CAPTURE", keywords: ["table log", "confirmed", "contested"] },
  "open-promotion-review": { route: "session", verb: "REVIEW", keywords: ["canon", "evidence", "gate"] },
  "propose-local-transcription": { route: "create", verb: "CREATE", keywords: ["audio", "consent", "receipt"] },
  "start-audio-recorder": { route: "session", verb: "START", keywords: ["record", "microphone", "consent"] },
  "open-sessions-base": { route: "session", verb: "OPEN", keywords: ["database", "base", "records"] },
  "open-ai-context-policy": { route: "system", verb: "REVIEW", keywords: ["guardrails", "retrieval", "local ai"] },
  "open-operations-health": { route: "system", verb: "REVIEW", keywords: ["capabilities", "gates", "status"] },
  "open-campaign-board": { route: "world", verb: "OPEN", keywords: ["open world", "deployments"] },
  "open-entity-navigator": { route: "world", verb: "OPEN", keywords: ["facets", "npc", "location", "faction", "item"] },
  "open-faction-fronts": { route: "world", verb: "OPEN", keywords: ["clocks", "pressures"] },
  "open-npc-reference": { route: "world", verb: "OPEN", keywords: ["people", "lookup"] },
  "open-npcs-base": { route: "world", verb: "OPEN", keywords: ["database", "base", "people"] },
  "open-locations-base": { route: "world", verb: "OPEN", keywords: ["database", "base", "places"] },
  "open-playable-maps": { route: "world", verb: "OPEN", keywords: ["battlemaps", "mundane", "veiled", "fantasy", "canvas", "chicago"] },
  "open-map-registry": { route: "world", verb: "OPEN", keywords: ["bundles", "readiness", "atlas"] },
  "open-player-portal": { route: "world", verb: "OPEN", keywords: ["player safe", "handout"] },
  "open-veiled-map": { route: "tools", verb: "OPEN", keywords: ["chicago", "web viewer", "vite"] },
  "open-quick-switcher": { route: "tools", verb: "OPEN", keywords: ["native", "files", "navigate"] },
  "open-omnisearch": { route: "tools", verb: "OPEN", keywords: ["full text", "body search", "local index"] },
  "open-bookmarks": { route: "tools", verb: "OPEN", keywords: ["native", "saved links"] },
  "open-workspaces": { route: "tools", verb: "OPEN", keywords: ["native", "layout", "panes"] },
  "save-workspace": { route: "tools", verb: "CAPTURE", keywords: ["native", "layout", "snapshot"] },
  "open-5etools": { route: "tools", verb: "OPEN", keywords: ["rules", "reference", "web viewer"] },
  "open-kobold-club": { route: "tools", verb: "OPEN", keywords: ["encounter", "builder", "web viewer"] },
  "open-terminal": { route: "tools", verb: "OPEN", keywords: ["lean terminal", "shell", "embedded"] },
  "open-quick-search": { route: "tools", verb: "OPEN", keywords: ["campaign", "lookup"] },
  "open-vault-health": { route: "system", verb: "REVIEW", keywords: ["dashboard", "validation"] },
  "open-review-queue-base": { route: "system", verb: "REVIEW", keywords: ["database", "base", "proposals"] },
  "run-live-edge-audit": { route: "system", verb: "RUN", keywords: ["truth", "canon", "future leaks"] },
  "run-navigation-audit": { route: "system", verb: "RUN", keywords: ["routes", "hubs"] },
  "run-link-audit": { route: "system", verb: "RUN", keywords: ["links", "broken"] },
  "run-frontmatter-audit": { route: "system", verb: "RUN", keywords: ["metadata", "schema"] },
  "run-css-audit": { route: "system", verb: "RUN", keywords: ["theme", "snippets", "styles"] },
  "check-map-server": { route: "system", verb: "RUN", keywords: ["process", "port", "status"] },
  "start-map-server": { route: "system", verb: "START", keywords: ["process", "vite", "loopback"] },
  "stop-map-server": { route: "system", verb: "STOP", keywords: ["process", "vite", "loopback"] }
};
var MARKDOWN_SAFE_ACTION_KINDS = /* @__PURE__ */ new Set(["view", "note", "dynamic-note"]);
function isSessionRoomPickerAction(action) {
  return action.id === "set-active-session-room" && action.kind === "session-picker" && action.target === void 0 && action.fallback === void 0 && action.scriptId === void 0 && action.protocolSafe !== true;
}
function allowedSourcesForAction(action) {
  const sources = ["view", "command"];
  if (MARKDOWN_SAFE_ACTION_KINDS.has(action.kind) || isSessionRoomPickerAction(action)) sources.push("block");
  if (action.protocolSafe === true) sources.push("protocol");
  return sources;
}
var CONTROL_ACTIONS = BASE_CONTROL_ACTIONS.map((action) => ({
  ...action,
  ...ACTION_NAVIGATION[action.id],
  allowedSources: allowedSourcesForAction(action)
}));
validateActionNavigation(CONTROL_ACTIONS);
var ACTION_BY_ID = new Map(CONTROL_ACTIONS.map((action) => [action.id, action]));
var CONTROL_BLOCK_KEYS = /* @__PURE__ */ new Set(["title", "subtitle", "actions", "compact"]);
var CONTROL_BLOCK_LIMITS = {
  sourceCharacters: 4096,
  lines: 64,
  titleCharacters: 120,
  subtitleCharacters: 240,
  actions: 12
};
function parseControlBlock(source) {
  if (source.length > CONTROL_BLOCK_LIMITS.sourceCharacters) {
    throw new Error(`Control blocks are limited to ${CONTROL_BLOCK_LIMITS.sourceCharacters} characters.`);
  }
  const lines = source.split(/\r?\n/);
  if (lines.length > CONTROL_BLOCK_LIMITS.lines) {
    throw new Error(`Control blocks are limited to ${CONTROL_BLOCK_LIMITS.lines} lines.`);
  }
  const values = /* @__PURE__ */ new Map();
  for (const [index, rawLine] of lines.entries()) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const separator = line.indexOf(":");
    if (separator < 1) throw new Error(`Line ${index + 1} must use key: value syntax.`);
    const key = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    if (!CONTROL_BLOCK_KEYS.has(key)) throw new Error(`Unsupported key on line ${index + 1}: ${key}`);
    if (values.has(key)) throw new Error(`Duplicate key on line ${index + 1}: ${key}`);
    values.set(key, value);
  }
  const actionIds = (values.get("actions") ?? "").split(",").map((value) => value.trim()).filter(Boolean);
  if (actionIds.length === 0) throw new Error("At least one allowlisted action is required.");
  if (actionIds.length > CONTROL_BLOCK_LIMITS.actions) {
    throw new Error(`Control blocks are limited to ${CONTROL_BLOCK_LIMITS.actions} actions.`);
  }
  if (new Set(actionIds).size !== actionIds.length) throw new Error("Control block actions must be unique.");
  const unknown = actionIds.filter((id) => !ACTION_BY_ID.has(id));
  if (unknown.length > 0) throw new Error(`Unknown action: ${unknown.join(", ")}`);
  const sourceBlocked = actionIds.filter((id) => !ACTION_BY_ID.get(id)?.allowedSources.includes("block"));
  if (sourceBlocked.length > 0) {
    throw new Error(`Action is not permitted from Markdown: ${sourceBlocked.join(", ")}`);
  }
  const title = values.get("title") || "Veiled Chicago controls";
  const subtitle = values.get("subtitle") || "Allowlisted vault actions";
  if (title.length > CONTROL_BLOCK_LIMITS.titleCharacters) {
    throw new Error(`Control block titles are limited to ${CONTROL_BLOCK_LIMITS.titleCharacters} characters.`);
  }
  if (subtitle.length > CONTROL_BLOCK_LIMITS.subtitleCharacters) {
    throw new Error(`Control block subtitles are limited to ${CONTROL_BLOCK_LIMITS.subtitleCharacters} characters.`);
  }
  return {
    title,
    subtitle,
    actions: actionIds,
    compact: /^(?:true|yes|1)$/i.test(values.get("compact") ?? "false")
  };
}
var MANAGED_PROFILE_CLASSES = [
  "vcg-dashboard",
  "vcg-session",
  "vcg-dossier",
  "vcg-data-deck",
  "vcg-map-room",
  "vcg-handout"
];
function profilesForPath(path, frontmatter2 = {}) {
  const result = /* @__PURE__ */ new Set();
  const normalized = path.toLowerCase();
  const basename = normalized.split("/").pop() ?? normalized;
  const audience = String(frontmatter2.audience ?? "").toLowerCase();
  if (normalized.startsWith(`${VAULT_PATHS.dmRoot.toLowerCase()}/`) || normalized === VAULT_PATHS.currentLeads.toLowerCase() || /(?:dashboard|control|board|portal|quick search)/.test(basename)) {
    result.add("vcg-dashboard");
  }
  if (normalized.startsWith(`${VAULT_PATHS.sessionsRoot.toLowerCase()}/`) && /(?:control room|table log|quick sheet|full prep| run )/.test(` ${basename} `)) {
    result.add("vcg-session");
  }
  if (/(?:\/people\/|\/factions\/|\/places\/|\/items\/)/.test(normalized) || /(?:dossier|profile)/.test(basename)) {
    result.add("vcg-dossier");
  }
  if (/(?:dashboard|ledger|registry|index|matrix|catalog|inventory|reference)/.test(basename)) {
    result.add("vcg-data-deck");
  }
  if (/(?:\/maps\/|\/map bundles\/)/.test(normalized) || /(?:map room|map index|atlas)/.test(basename)) {
    result.add("vcg-map-room");
  }
  if (["player", "players"].includes(audience) || normalized === VAULT_PATHS.playerPortal.toLowerCase() || /(?:handout|player portal)/.test(basename)) {
    result.add("vcg-handout");
  }
  return [...result];
}

// src/command-search.ts
var import_obsidian = require("obsidian");
var ControlActionSearchModal = class extends import_obsidian.FuzzySuggestModal {
  constructor(app, options) {
    super(app);
    this.options = options;
    this.favorites = new Set(options.favoriteActionIds);
    this.recents = new Set(options.recentActions.map((record) => record.actionId));
    this.setPlaceholder("Search control-plane actions\u2026");
    this.setInstructions([
      { command: "\u2191\u2193", purpose: "navigate" },
      { command: "\u21B5", purpose: "run available action" },
      { command: "esc", purpose: "close" }
    ]);
  }
  favorites;
  recents;
  choseAction = false;
  onOpen() {
    super.onOpen();
    this.modalEl.addClass("vc-control-command-modal");
    this.inputEl.setAttr("aria-label", "Search control-plane actions");
  }
  getItems() {
    return rankActionsForSearch(this.options.actions, "", {
      favoriteActionIds: this.options.favoriteActionIds,
      recentActions: this.options.recentActions
    }).map(({ action }) => action);
  }
  getSuggestions(query) {
    return rankActionsForSearch(this.options.actions, query, {
      favoriteActionIds: this.options.favoriteActionIds,
      recentActions: this.options.recentActions
    }).map(({ action, score }) => ({ item: action, match: { score, matches: [] } }));
  }
  getItemText(action) {
    return buildActionSearchText(action, {
      favorite: this.favorites.has(action.id),
      recent: this.recents.has(action.id)
    });
  }
  renderSuggestion({ item: action }, element) {
    const availability = this.options.getAvailability(action);
    element.addClass("vc-control-command-result");
    element.toggleClass("is-unavailable", !availability.available);
    element.setAttr("aria-disabled", String(!availability.available));
    const header = element.createDiv({ cls: "vc-control-command-result-header" });
    header.createEl("strong", { text: action.title });
    header.createSpan({ cls: "vc-control-command-result-verb", text: action.verb });
    const meta = element.createDiv({ cls: "vc-control-command-result-meta" });
    meta.createSpan({ text: action.route.toUpperCase() });
    if (this.favorites.has(action.id)) meta.createSpan({ text: "FAVORITE" });
    if (this.recents.has(action.id)) meta.createSpan({ text: "RECENT" });
    element.createEl("small", {
      cls: "vc-control-command-result-description",
      text: availability.reason ?? action.description
    });
  }
  onChooseItem(action) {
    const availability = this.options.getAvailability(action);
    if (!availability.available) {
      this.options.onUnavailable(action, availability.reason ?? `${action.title} is unavailable.`);
      return;
    }
    this.choseAction = true;
    this.options.onChoose(action);
  }
  onClose() {
    super.onClose();
    this.options.onDismiss();
    if (!this.choseAction && this.options.opener?.isConnected) {
      window.setTimeout(() => this.options.opener?.focus({ preventScroll: true }), 0);
    }
  }
};

// src/modal-focus.ts
var TAB_STOPS = "a[href], button, input, select, textarea, summary, [tabindex], [contenteditable='true'], audio[controls], video[controls]";
function modalTabStops(modalEl) {
  const view = modalEl.ownerDocument.defaultView;
  return [...modalEl.querySelectorAll(TAB_STOPS)].filter((element) => {
    if (element.tabIndex < 0 || element.matches(":disabled")) return false;
    if (element.closest('[hidden], [inert], [aria-hidden="true"], [aria-disabled="true"]')) return false;
    if (element.getClientRects().length === 0) return false;
    if (typeof element.checkVisibility === "function") {
      return element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    }
    for (let current = element; current; current = current.parentElement) {
      const style = view?.getComputedStyle(current);
      if (style?.visibility === "hidden" || style?.visibility === "collapse" || style?.opacity === "0") return false;
      if (current === modalEl) break;
    }
    return true;
  }).sort((left, right) => (left.tabIndex || Number.MAX_SAFE_INTEGER) - (right.tabIndex || Number.MAX_SAFE_INTEGER));
}
function registerModalFocusTrap(modal) {
  const moveFocus = (event) => {
    const { modalEl } = modal;
    if (!modalEl.isConnected) return true;
    event.preventDefault();
    const controls = modalTabStops(modalEl);
    if (controls.length === 0) {
      modalEl.tabIndex = -1;
      modalEl.focus({ preventScroll: true });
      return false;
    }
    const active = modalEl.ownerDocument.activeElement;
    const index = controls.findIndex((element) => element === active);
    const next = index < 0 ? event.shiftKey ? controls.length - 1 : 0 : (index + (event.shiftKey ? -1 : 1) + controls.length) % controls.length;
    controls[next]?.focus({ preventScroll: true });
    return false;
  };
  modal.scope.register([], "Tab", moveFocus);
  modal.scope.register(["Shift"], "Tab", moveFocus);
}

// src/capabilities.ts
var INTERFACE_CAPABILITIES = [
  {
    id: "workflow-authority",
    capability: "Campaign workflow and reviewed creation",
    owner: "Veiled Chicago Control Plane",
    boundary: "Sole mutation authority; note content cannot add actions.",
    builtIn: true
  },
  {
    id: "context-toolbar",
    capability: "Contextual note controls",
    owner: "Note Toolbar",
    boundary: "Fixed command and file launchers only; no script items.",
    pluginIds: ["note-toolbar"]
  },
  {
    id: "body-search",
    capability: "Local full-text retrieval",
    owner: "Omnisearch",
    boundary: "Read-only local index; optional HTTP server is outside this plugin.",
    pluginIds: ["omnisearch"],
    commandIds: ["omnisearch:show-modal"]
  },
  {
    id: "filename-navigation",
    capability: "Filename navigation and saved routes",
    owner: "Obsidian Quick Switcher, Bookmarks, and Workspaces",
    boundary: "Native navigation only; no workflow writes.",
    commandIds: ["switcher:open", "bookmarks:open", "workspaces:open-modal"]
  },
  {
    id: "structured-indexes",
    capability: "Structured indexes",
    owner: "Obsidian Bases and Dataview",
    boundary: "Bases-first for new indexes; no bulk query migration.",
    pluginIds: ["dataview"]
  },
  {
    id: "world-maps",
    capability: "World maps and local map application",
    owner: "Leaflet and Obsidian Web Viewer",
    boundary: "Existing map corpus plus fixed, validated Web Viewer routes; no inferred geography or arbitrary URLs.",
    pluginIds: ["obsidian-leaflet-plugin"],
    builtIn: true
  },
  {
    id: "tabletop-runtime",
    capability: "Tabletop runtime",
    owner: "Dice Roller, Fantasy Statblocks, Initiative Tracker, and D&D UI Toolkit",
    boundary: "Retained until contract-equivalent first-party migrations exist.",
    pluginIds: ["obsidian-dice-roller", "obsidian-5e-statblocks", "initiative-tracker", "dnd-ui-toolkit"]
  },
  {
    id: "managed-interactions",
    capability: "Managed note interactions",
    owner: "Meta Bind and Templater",
    boundary: "Retained for existing reviewed bindings; not a second creation authority.",
    pluginIds: ["obsidian-meta-bind-plugin", "templater-obsidian"]
  },
  {
    id: "local-operations",
    capability: "Local operations bridge",
    owner: "Lean Terminal and Local REST API",
    boundary: "Local, explicit adapters; credentials and listeners remain externally managed.",
    pluginIds: ["lean-terminal", "obsidian-local-rest-api"]
  },
  {
    id: "presentation-policy",
    capability: "Presentation and view-mode policy",
    owner: "Style Settings and Force View Mode",
    boundary: "Presentation only; never an audience or access-control boundary.",
    pluginIds: ["obsidian-style-settings", "obsidian-view-mode-by-frontmatter"]
  }
];
function capabilityRuntimeStatus(definition, probe) {
  const checks = [
    ...definition.builtIn ? [{ id: "built-in", available: true }] : [],
    ...(definition.pluginIds ?? []).map((id) => ({ id, available: probe.pluginEnabled(id) })),
    ...(definition.commandIds ?? []).map((id) => ({ id, available: probe.commandAvailable(id) }))
  ];
  const available = checks.filter((check) => check.available).length;
  const missing = checks.filter((check) => !check.available).map((check) => check.id);
  const required = checks.length;
  const state = available === required ? "available" : available === 0 ? "unavailable" : "partial";
  return { state, available, required, missing };
}

// src/entity-navigator.ts
var ENTITY_RESULT_LIMIT = 100;
var ENTITY_TYPES = ["npc", "location", "faction", "item", "session"];
var ENTITY_ROOT_REGISTRY = Object.freeze([
  Object.freeze({ type: "npc", root: MANAGED_NOTE_ROOTS.npc, label: "NPCs" }),
  Object.freeze({ type: "location", root: MANAGED_NOTE_ROOTS.location, label: "Locations" }),
  Object.freeze({ type: "faction", root: MANAGED_NOTE_ROOTS.faction, label: "Factions" }),
  Object.freeze({ type: "item", root: MANAGED_NOTE_ROOTS.item, label: "Items" }),
  Object.freeze({ type: "session", root: VAULT_PATHS.sessionsRoot, label: "Sessions" })
]);
var STATUS_FIELDS = {
  npc: ["char_status", "status"],
  location: ["location_status", "status"],
  faction: ["faction_status", "status"],
  item: ["item_status", "status"],
  session: ["session_status", "status"]
};
var TYPE_LABELS = Object.fromEntries(
  ENTITY_ROOT_REGISTRY.map(({ type, label }) => [type, label])
);
function normalizePath(path) {
  const normalized = path.trim();
  if (normalized.length === 0 || normalized.startsWith("/") || normalized.includes("\\") || normalized.includes("\0")) {
    return null;
  }
  const segments = normalized.split("/");
  if (segments.some((segment) => segment.length === 0 || segment === "." || segment === "..")) return null;
  if (!normalized.toLowerCase().endsWith(".md")) return null;
  return normalized;
}
function ownMetadata(frontmatter2, key) {
  if (frontmatter2 === null || frontmatter2 === void 0) return void 0;
  return Object.prototype.hasOwnProperty.call(frontmatter2, key) ? frontmatter2[key] : void 0;
}
function normalizeDisplayString(value) {
  if (typeof value !== "string") return null;
  const normalized = value.trim().replace(/\s+/gu, " ");
  return normalized.length > 0 ? normalized : null;
}
function collectStrings(value, splitTags) {
  if (Array.isArray(value)) return value.flatMap((item) => collectStrings(item, splitTags));
  const scalar = normalizeDisplayString(value);
  if (scalar === null) return [];
  if (!splitTags) return [scalar];
  return scalar.split(/[\s,]+/u).map((tag) => tag.replace(/^#+/u, "").trim()).filter((tag) => tag.length > 0);
}
function uniqueStrings(values) {
  const seen = /* @__PURE__ */ new Set();
  const unique = [];
  for (const value of values) {
    const key = normalizeSearchText(value);
    if (key.length === 0 || seen.has(key)) continue;
    seen.add(key);
    unique.push(value);
  }
  return unique;
}
function firstMetadataString(frontmatter2, keys) {
  for (const key of keys) {
    const value = normalizeDisplayString(ownMetadata(frontmatter2, key));
    if (value !== null) return value;
  }
  return null;
}
function metadataBadge(frontmatter2, key) {
  const values = uniqueStrings(collectStrings(ownMetadata(frontmatter2, key), false));
  return values.length > 0 ? values.join(", ") : null;
}
function inferredBasename(path) {
  const filename = path.split("/").at(-1) ?? path;
  return filename.replace(/\.md$/iu, "");
}
function normalizeSearchText(value) {
  return value.normalize("NFKC").toLowerCase();
}
function compareText(left, right) {
  const normalizedLeft = normalizeSearchText(left);
  const normalizedRight = normalizeSearchText(right);
  if (normalizedLeft < normalizedRight) return -1;
  if (normalizedLeft > normalizedRight) return 1;
  return left < right ? -1 : left > right ? 1 : 0;
}
function isEntityType(value) {
  return typeof value === "string" && ENTITY_TYPES.includes(value);
}
function deriveEntityType(path) {
  const normalized = normalizePath(path);
  if (normalized === null) return null;
  for (const definition of ENTITY_ROOT_REGISTRY) {
    if (normalized.startsWith(`${definition.root}/`)) return definition.type;
  }
  return null;
}
function buildEntityIndex(files) {
  const entries = /* @__PURE__ */ new Map();
  for (const file of files) {
    const path = normalizePath(file.path);
    if (path === null || entries.has(path)) continue;
    const type = deriveEntityType(path);
    if (type === null) continue;
    const frontmatter2 = file.frontmatter;
    const basename = normalizeDisplayString(file.basename) ?? inferredBasename(path);
    const title = firstMetadataString(frontmatter2, ["title"]) ?? basename;
    const aliases = uniqueStrings([
      ...collectStrings(ownMetadata(frontmatter2, "aliases"), false),
      ...collectStrings(ownMetadata(frontmatter2, "alias"), false)
    ]);
    const tags = uniqueStrings([
      ...collectStrings(ownMetadata(frontmatter2, "tags"), true),
      ...collectStrings(ownMetadata(frontmatter2, "tag"), true)
    ]);
    entries.set(path, {
      path,
      basename,
      title,
      type,
      aliases,
      tags,
      status: firstMetadataString(frontmatter2, STATUS_FIELDS[type]),
      audience: metadataBadge(frontmatter2, "audience"),
      canonStatus: metadataBadge(frontmatter2, "canon_status"),
      retrievalScope: firstMetadataString(frontmatter2, ["retrieval_scope"])
    });
  }
  return [...entries.values()].sort(
    (left, right) => compareText(left.title, right.title) || compareText(left.path, right.path)
  );
}
function entitySearchFields(entry) {
  return [
    { field: "title", value: entry.title },
    { field: "filename", value: entry.basename },
    ...entry.aliases.map((value) => ({ field: "alias", value })),
    ...entry.tags.map((tag) => ({ field: "tag", value: `#${tag}` })),
    ...entry.status ? [{ field: "status", value: entry.status }] : [],
    { field: "path", value: entry.path }
  ];
}
function queryTerms(query) {
  if (query === void 0) return [];
  return uniqueStrings(
    normalizeSearchText(query).split(/\s+/u).map((term) => term.trim()).filter((term) => term.length > 0)
  );
}
function matchesQuery(entry, terms) {
  if (terms.length === 0) return true;
  const fields = entitySearchFields(entry).map(({ value }) => normalizeSearchText(value));
  return terms.every((term) => fields.some((value) => value.includes(term)));
}
function entityMatchReasons(entry, query) {
  const terms = queryTerms(query);
  return entitySearchFields(entry).flatMap(({ field, value }) => {
    const matched = terms.filter((term) => normalizeSearchText(value).includes(term));
    return matched.length ? [{ field, value, terms: matched }] : [];
  });
}
function entityAliasConflicts(index, query) {
  const terms = queryTerms(query);
  if (!terms.length) return [];
  const phrase = ` ${normalizeSearchText(query).trim().replace(/\s+/gu, " ")} `;
  const aliases = /* @__PURE__ */ new Map();
  for (const entry of index) {
    for (const alias of entry.aliases) {
      const key = normalizeSearchText(alias);
      if (!terms.every((term) => key.includes(term)) && !phrase.includes(` ${key} `)) continue;
      const group = aliases.get(key) ?? { alias, paths: /* @__PURE__ */ new Set() };
      group.paths.add(entry.path);
      aliases.set(key, group);
    }
  }
  return [...aliases.values()].filter(({ paths }) => paths.size > 1).map(({ alias, paths }) => ({ alias, paths: [...paths].sort(compareText) })).sort((left, right) => compareText(left.alias, right.alias));
}
function facetsFor(entries) {
  const typeCounts = new Map(ENTITY_TYPES.map((type) => [type, 0]));
  const statusCounts = /* @__PURE__ */ new Map();
  for (const entry of entries) {
    typeCounts.set(entry.type, (typeCounts.get(entry.type) ?? 0) + 1);
    if (entry.status === null) continue;
    const key = normalizeSearchText(entry.status);
    const current = statusCounts.get(key);
    statusCounts.set(key, {
      label: current === void 0 || compareText(entry.status, current.label) < 0 ? entry.status : current.label,
      count: (current?.count ?? 0) + 1
    });
  }
  return {
    types: ENTITY_TYPES.map((type) => ({ value: type, label: TYPE_LABELS[type], count: typeCounts.get(type) ?? 0 })),
    statuses: [...statusCounts.entries()].sort(([left], [right]) => compareText(left, right)).map(([value, { label, count }]) => ({ value, label, count }))
  };
}
function normalizedLimit(limit) {
  if (limit === void 0 || !Number.isFinite(limit)) return ENTITY_RESULT_LIMIT;
  return Math.min(ENTITY_RESULT_LIMIT, Math.max(1, Math.floor(limit)));
}
function filterEntityIndex(index, filters = {}) {
  const terms = queryTerms(filters.query);
  const queryMatches = index.filter((entry) => matchesQuery(entry, terms));
  const facets = facetsFor(queryMatches);
  const requestedTypes = filters.types ?? [];
  const validTypes = new Set(requestedTypes.filter(isEntityType));
  const invalidTypeFilter = requestedTypes.some((type) => !isEntityType(type));
  const requestedStatuses = filters.statuses ?? [];
  const invalidStatusFilter = requestedStatuses.some(
    (status) => typeof status !== "string" || normalizeSearchText(status.trim()).length === 0
  );
  const validStatuses = new Set(
    requestedStatuses.map((status) => typeof status === "string" ? normalizeSearchText(status.trim()) : "").filter((status) => status.length > 0)
  );
  const matches = invalidTypeFilter || invalidStatusFilter ? [] : queryMatches.filter((entry) => {
    if (validTypes.size > 0 && !validTypes.has(entry.type)) return false;
    if (validStatuses.size > 0 && (entry.status === null || !validStatuses.has(normalizeSearchText(entry.status)))) {
      return false;
    }
    return true;
  });
  const limit = normalizedLimit(filters.limit);
  const items = matches.slice(0, limit);
  return {
    items,
    total: matches.length,
    shown: items.length,
    limit,
    truncated: matches.length > items.length,
    facets
  };
}

// src/operating.ts
var import_node_crypto4 = require("node:crypto");
var CONTEXT_PROFILES = [
  {
    id: "player-safe",
    title: "Player-safe",
    description: "Player-visible material only; DM and future material are excluded before retrieval.",
    audiences: ["players", "both"],
    retrievalScopes: ["live", "reference", "history"],
    roots: [VAULT_PATHS.partyRoot, VAULT_PATHS.handoutsRoot, VAULT_PATHS.worldRoot],
    mayUseCloud: false,
    mayWriteCanon: false
  },
  {
    id: "session-live",
    title: "Session live",
    description: "Latest played evidence, current choices, active room, and approved rules only.",
    audiences: ["dm", "both"],
    retrievalScopes: ["live", "reference"],
    roots: [VAULT_PATHS.sessionsRoot, VAULT_PATHS.partyRoot, VAULT_PATHS.dmRoot, VAULT_PATHS.mechanicsRoot],
    mayUseCloud: false,
    mayWriteCanon: false
  },
  {
    id: "canon-read",
    title: "Canon read",
    description: "Read-only canonical owners and played evidence with source citations.",
    audiences: ["dm", "both", "players"],
    retrievalScopes: ["live", "reference", "history"],
    roots: [
      VAULT_PATHS.sessionsRoot,
      VAULT_PATHS.partyRoot,
      VAULT_PATHS.dmRoot,
      VAULT_PATHS.worldRoot,
      VAULT_PATHS.mechanicsRoot
    ],
    mayUseCloud: false,
    mayWriteCanon: false
  },
  {
    id: "conditional-prep",
    title: "Conditional prep",
    description: "Draft, future, and source-library material isolated from played truth.",
    audiences: ["dm"],
    retrievalScopes: ["future", "source-library"],
    roots: [VAULT_PATHS.sessionsRoot, VAULT_PATHS.modulesRoot],
    mayUseCloud: false,
    mayWriteCanon: false
  },
  {
    id: "research-inbox",
    title: "Research inbox",
    description: "Untrusted captured research; citations and prompt-injection boundaries remain visible.",
    audiences: ["dm"],
    retrievalScopes: ["reference", "source-library"],
    roots: [VAULT_PATHS.operationsInboxRoot],
    mayUseCloud: false,
    mayWriteCanon: false
  },
  {
    id: "private-transcript",
    title: "Private transcript",
    description: "Consent-bound raw session evidence; local processing only.",
    audiences: ["dm"],
    retrievalScopes: ["audit"],
    roots: [VAULT_PATHS.sessionsRoot],
    mayUseCloud: false,
    mayWriteCanon: false
  }
];
var CAPABILITY_POLICY = {
  observe: "Read current state and policy-filtered evidence without changing the vault.",
  propose: "Render exact file operations, evidence, and policy checks for human review.",
  execute: "Apply only the reviewed proposal; never expose arbitrary shell, paths, or commands to a model.",
  aiWriteMode: "proposal-only",
  canonPromotion: "human-only"
};
var CAMPAIGN_LINK = "[[a-tale-of-two-cities|A Tale of Two Cities]]";
var MANAGED_NOTE_SCHEMAS = [
  {
    id: "npc",
    title: "NPC dossier",
    description: "Draft NPC candidate with identity and relationship prompts.",
    folder: MANAGED_NOTE_ROOTS.npc,
    tag: "Category/NPC",
    audience: "dm",
    fields: [
      { id: "char_race", label: "Ancestry / nature", required: true, defaultValue: "Unknown" },
      { id: "char_status", label: "Status", required: true, defaultValue: "Unknown" },
      { id: "faction", label: "Faction", required: false }
    ],
    bodyHeading: "Dossier"
  },
  {
    id: "location",
    title: "Location",
    description: "Draft place with district, access, and evidence prompts.",
    folder: MANAGED_NOTE_ROOTS.location,
    tag: "Category/Location",
    audience: "dm",
    fields: [
      { id: "district", label: "District / area", required: false },
      { id: "location_status", label: "Status", required: false, defaultValue: "Unknown" }
    ],
    bodyHeading: "Location brief"
  },
  {
    id: "faction",
    title: "Faction",
    description: "Draft faction with pressure, wants, and relationships.",
    folder: MANAGED_NOTE_ROOTS.faction,
    tag: "Category/Faction",
    audience: "dm",
    fields: [{ id: "faction_status", label: "Status", required: false, defaultValue: "Unknown" }],
    bodyHeading: "Faction brief"
  },
  {
    id: "item",
    title: "Item",
    description: "Draft item with provenance and ownership boundaries.",
    folder: MANAGED_NOTE_ROOTS.item,
    tag: "Category/Item",
    audience: "dm",
    fields: [{ id: "item_type", label: "Item type", required: true, defaultValue: "Unknown" }],
    bodyHeading: "Item brief"
  },
  {
    id: "clue",
    title: "Clue candidate",
    description: "Unpromoted clue with source and reveal-state fields.",
    folder: MANAGED_NOTE_ROOTS.clue,
    tag: "Category/Clue",
    audience: "dm",
    fields: [
      { id: "evidence_source", label: "Evidence source", required: true },
      { id: "reveal_state", label: "Reveal state", required: false, defaultValue: "withheld" }
    ],
    bodyHeading: "Clue candidate"
  },
  {
    id: "ruling",
    title: "Ruling candidate",
    description: "Rules question or proposed ruling awaiting source review.",
    folder: MANAGED_NOTE_ROOTS.ruling,
    tag: "Category/Ruling",
    audience: "dm",
    fields: [
      { id: "rules_source", label: "Rules source", required: false },
      { id: "rules_edition", label: "Edition / baseline", required: false }
    ],
    bodyHeading: "Ruling candidate"
  },
  {
    id: "player-knowledge",
    title: "Player knowledge",
    description: "Player-visible knowledge candidate tied to a PC.",
    folder: MANAGED_NOTE_ROOTS.playerKnowledge,
    tag: "Category/Player-Knowledge",
    audience: "players",
    fields: [{ id: "pc", label: "PC", required: true }],
    bodyHeading: "Known information"
  },
  {
    id: "research",
    title: "Research source",
    description: "Untrusted research capture with provenance fields.",
    folder: MANAGED_NOTE_ROOTS.research,
    tag: "Category/Research",
    audience: "dm",
    fields: [
      { id: "source_url", label: "Source URL", required: false },
      { id: "source_author", label: "Author", required: false },
      { id: "retrieved_on", label: "Retrieved on", required: false }
    ],
    bodyHeading: "Research notes"
  },
  {
    id: "correction",
    title: "Continuity correction",
    description: "Append-only correction proposal; never silently rewrites played evidence.",
    folder: MANAGED_NOTE_ROOTS.correction,
    tag: "Category/Correction",
    audience: "dm",
    fields: [
      { id: "evidence_source", label: "Evidence source", required: true },
      { id: "affected_owner", label: "Affected canonical owner", required: false }
    ],
    bodyHeading: "Correction proposal"
  }
];
var DM_LIVE_HANDOFF_DEPLOYMENT_MODE = "dm-selected-from-live-handoff";
var PLAYER_DECLARATION_DISPOSITIONS = [
  "accepted",
  "combined",
  "delegated",
  "deferred",
  "player-named"
];
var ACTIVATING_PLAYER_DECLARATION_DISPOSITIONS = [
  "accepted",
  "combined",
  "delegated",
  "player-named"
];
var PROTECTED_CANON_PATH_SET = new Set(PROTECTED_CANON_PATHS.map((path) => path.toLocaleLowerCase("en-US")));
var MANAGED_WRITE_ROOTS = ["1-Campaign", "2-World", "3-Library", "9-System"];
var MANAGED_WRITE_EXTENSIONS = /* @__PURE__ */ new Set(["md"]);
function yamlString(value) {
  return JSON.stringify(value);
}
function inlineText(value, label) {
  const normalized = value.replace(/\r?\n/g, " ").trim();
  if (/\p{Cc}/u.test(normalized)) throw new Error(`${label} contains unsupported control characters.`);
  return normalized;
}
function visualColumns(value) {
  let columns = 0;
  for (const character of value) columns = character === "	" ? columns + (4 - columns % 4) : columns + 1;
  return columns;
}
function consumeExactIndent(value, requiredColumns) {
  let columns = 0;
  let index = 0;
  while (index < value.length && columns < requiredColumns) {
    const character = value[index];
    if (character !== " " && character !== "	") return null;
    columns = character === "	" ? columns + (4 - columns % 4) : columns + 1;
    index += 1;
  }
  return columns === requiredColumns ? value.slice(index) : null;
}
function fenceOpening(line) {
  let remainder = line;
  const containers = [];
  while (true) {
    const quote = remainder.match(/^ {0,3}>[ \t]?/);
    if (quote?.[0]) {
      containers.push({ kind: "quote" });
      remainder = remainder.slice(quote[0].length);
      continue;
    }
    const list = remainder.match(/^ {0,3}(?:[-+*]|\d{1,9}[.)])(?:[ \t]+|$)/);
    if (list?.[0]) {
      containers.push({ kind: "indent", columns: visualColumns(list[0]) });
      remainder = remainder.slice(list[0].length);
      continue;
    }
    break;
  }
  const opening = remainder.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
  const run = opening?.[1];
  const info = opening?.[2] ?? "";
  if (!run || run[0] === "`" && info.includes("`")) return null;
  return { character: run[0], length: run.length, containers };
}
function fenceClosingLine(line, fence) {
  let remainder = line;
  for (const container of fence.containers) {
    if (container.kind === "quote") {
      const quote = remainder.match(/^ {0,3}>[ \t]?/);
      if (!quote?.[0]) return null;
      remainder = remainder.slice(quote[0].length);
      continue;
    }
    const consumed = consumeExactIndent(remainder, container.columns);
    if (consumed === null) return null;
    remainder = consumed;
  }
  return remainder;
}
function unfencedEvidenceLines(contents) {
  const lines = [];
  let fence = null;
  for (const [index, line] of contents.split(/\r?\n/).entries()) {
    if (fence) {
      const candidate = fenceClosingLine(line, fence);
      const closing = candidate?.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/);
      const run = closing?.[1];
      if (run && run[0] === fence.character && run.length >= fence.length) fence = null;
      continue;
    }
    const opening = fenceOpening(line);
    if (opening) {
      fence = opening;
      continue;
    }
    lines.push({ line, index });
  }
  return lines;
}
function evidenceMarkerIds(contents, kind) {
  const ids = [];
  for (const { line } of unfencedEvidenceLines(contents)) {
    const marker = line.match(
      kind === "declaration" ? /^<!--\s*vcg:declaration\s+([A-Za-z0-9][A-Za-z0-9._:-]{0,127})\s*-->[ \t]*$/ : /^<!--\s*vcg:selection\s+([A-Za-z0-9][A-Za-z0-9._:-]{0,127})\s*-->[ \t]*$/
    );
    if (marker?.[1]) {
      ids.push(marker[1]);
      continue;
    }
    const markerPrefix = kind === "declaration" ? /^<!--\s*vcg:declaration\b/ : /^<!--\s*vcg:selection\b/;
    if (markerPrefix.test(line)) {
      throw new Error(`A standalone vcg:${kind} marker is malformed or missing its declaration ID.`);
    }
  }
  return ids;
}
function declarationMarkerIds(contents) {
  return evidenceMarkerIds(contents, "declaration");
}
function selectionMarkerIds(contents) {
  return evidenceMarkerIds(contents, "selection");
}
function reviewedDeclarationDisposition(value) {
  const disposition = value.trim();
  if (!PLAYER_DECLARATION_DISPOSITIONS.includes(disposition)) {
    throw new Error(`Declaration disposition must be one of: ${PLAYER_DECLARATION_DISPOSITIONS.join(", ")}.`);
  }
  return disposition;
}
function parsePlayerDeclarations(contents) {
  declarationMarkerIds(contents);
  const physicalLines = contents.split(/\r?\n/);
  const activating = new Set(ACTIVATING_PLAYER_DECLARATION_DISPOSITIONS);
  const declarations = unfencedEvidenceLines(contents).flatMap(({ line, index }) => {
    const marker = line.match(/^<!--\s*vcg:declaration\s+([A-Za-z0-9][A-Za-z0-9._:-]{0,127})\s*-->[ \t]*$/);
    if (!marker?.[1]) return [];
    const speaker = physicalLines[index + 1]?.match(/^- \*\*Speaker \/ owner:\*\* (.+)$/)?.[1] ?? null;
    const wording = physicalLines[index + 2]?.match(/^- \*\*Verbatim wording:\*\* (.+)$/)?.[1] ?? null;
    const dispositionValue = physicalLines[index + 3]?.match(/^- \*\*Disposition:\*\* (.+)$/)?.[1] ?? null;
    const statusValid = physicalLines[index + 4] === "- **Status:** confirmed player input; not itself a played outcome";
    const canonicalDisposition = PLAYER_DECLARATION_DISPOSITIONS.includes(
      dispositionValue
    ) ? dispositionValue : "unclassified";
    const structureValid = Boolean(speaker && wording && dispositionValue && statusValid) && speaker === speaker?.trim() && wording === wording?.trim() && dispositionValue === dispositionValue?.trim() && canonicalDisposition !== "unclassified";
    return [
      {
        id: marker[1],
        speaker,
        wording,
        disposition: canonicalDisposition,
        structureValid,
        activating: structureValid && activating.has(canonicalDisposition)
      }
    ];
  });
  const declarationIds = declarations.map(({ id }) => id);
  if (new Set(declarationIds).size !== declarationIds.length) {
    throw new Error("Player-declaration evidence contains duplicate declaration IDs.");
  }
  return declarations;
}
function selectedLeadIdentifier(value) {
  if (typeof value !== "string") {
    throw new Error("DM live-handoff selection requires selected_lead to be one scalar identifier.");
  }
  const selectedLead = value.trim();
  if (!/^[a-z0-9][a-z0-9._:-]{0,159}$/i.test(selectedLead)) {
    throw new Error("DM live-handoff selection requires selected_lead to be one safe scalar identifier.");
  }
  return selectedLead;
}
function strictFrontmatterScalar(contents, key) {
  const lines = contents.replace(/^\uFEFF/, "").split(/\r?\n/);
  if (lines[0]?.trim() !== "---") return null;
  const closingIndex = lines.slice(1).findIndex((line) => line.trim() === "---");
  if (closingIndex < 0) return null;
  const values = lines.slice(1, closingIndex + 1).flatMap((line) => {
    const separator = line.indexOf(":");
    if (separator < 0 || line.slice(0, separator).trim() !== key || /^\s/.test(line)) return [];
    const raw = line.slice(separator + 1).trim();
    if (/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(raw)) return [raw];
    if (raw.startsWith('"') && raw.endsWith('"')) {
      try {
        const parsed = JSON.parse(raw);
        return typeof parsed === "string" ? [parsed] : [];
      } catch {
        return [];
      }
    }
    if (raw.startsWith("'") && raw.endsWith("'")) return [raw.slice(1, -1).replaceAll("''", "'")];
    return [];
  });
  return values.length === 1 ? values[0] ?? null : null;
}
function resolveCurrentStateRunEvidence(evidence) {
  const sourcePath = normalizeVaultPath(evidence.sourcePath);
  if (sourcePath !== evidence.sourcePath || sourcePath !== VAULT_PATHS.currentState) {
    throw new Error(`RUN Current State evidence must come from ${VAULT_PATHS.currentState}.`);
  }
  if (!evidence.contents.trim()) throw new Error("RUN generation requires a non-empty Current State evidence snapshot.");
  const latestPlayedRecord = strictFrontmatterScalar(evidence.contents, "last_played_record");
  const match = latestPlayedRecord?.match(/^\[\[([^|\]#]+)(?:#[^|\]]*)?(?:\|([^\]]+))?\]\]$/);
  const target = match?.[1]?.trim();
  const label = match?.[2]?.trim() || target?.split("/").pop()?.replace(/\.md$/i, "").trim();
  if (!target || !label) {
    throw new Error("RUN generation requires one exact last_played_record wikilink in Current State.");
  }
  return { sourcePath, sourceContentHash: contentHash(evidence.contents), latestPlayedLabel: label };
}
function normalizeNoteTitle(value) {
  const title = inlineText(value, "Title");
  if (!title || !slugify(title)) throw new Error("A title containing letters or numbers is required.");
  if (title.length > 160) throw new Error("Title must be 160 characters or fewer.");
  return title;
}
function frontmatter(entries) {
  const lines = ["---"];
  for (const [key, value] of Object.entries(entries)) {
    if (Array.isArray(value)) {
      lines.push(`${key}:`);
      for (const item of value) lines.push(`  - ${yamlString(item)}`);
      continue;
    }
    lines.push(`${key}: ${yamlString(value)}`);
  }
  lines.push("---", "");
  return lines.join("\n");
}
function slugify(value) {
  return value.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 96);
}
function normalizeVaultPath(value) {
  const normalized = value.trim().replaceAll("\\", "/").replace(/^\/+|\/+$/g, "").replace(/\/{2,}/g, "/");
  if (!normalized || normalized.includes("\0")) throw new Error("A non-empty vault-relative path is required.");
  const segments = normalized.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    throw new Error("Vault paths cannot contain empty, current-directory, or parent-directory segments.");
  }
  if (segments.some((segment) => segment.toLocaleLowerCase("en-US") === ".obsidian")) {
    throw new Error("Managed workflows cannot write inside .obsidian.");
  }
  return normalized;
}
function validateManagedWritePath(value) {
  const path = normalizeVaultPath(value);
  const root = path.split("/", 1)[0];
  if (!root || !MANAGED_WRITE_ROOTS.includes(root)) {
    throw new Error(`Managed writes must remain below ${MANAGED_WRITE_ROOTS.join(", ")}.`);
  }
  const filename = path.split("/").pop() ?? "";
  const extension = filename.includes(".") ? filename.split(".").pop()?.toLocaleLowerCase("en-US") ?? "" : "";
  const isLedgerData = extension === "jsonl" && path.startsWith(`${VAULT_PATHS.evidenceLedgerRoot}/`);
  const isRecoveryManifest = extension === "json" && path.startsWith(`${VAULT_PATHS.vc4RecoveryRoot}/`);
  if (!MANAGED_WRITE_EXTENSIONS.has(extension) && !isLedgerData && !isRecoveryManifest) {
    throw new Error(
      "Managed writes require an allowlisted file extension and location: Markdown, Evidence Ledger .jsonl, or Veiled Chicago 4.0 recovery .json."
    );
  }
  return path;
}
function normalizeSessionRoomPath(value) {
  const path = normalizeVaultPath(value);
  if (!path.startsWith(`${VAULT_PATHS.sessionsRoot}/`)) {
    throw new Error(`An active session room must live below ${VAULT_PATHS.sessionsRoot}/.`);
  }
  const relative = path.slice(VAULT_PATHS.sessionsRoot.length + 1);
  const segments = relative.toLowerCase().split("/");
  if (segments.some(
    (segment) => segment === "_future-planning" || segment === "_archive" || segment === "future sessions"
  )) {
    throw new Error("An archived, future-planning, or aggregate Future Sessions packet cannot be selected as the active session room.");
  }
  if (relative.includes("/")) throw new Error("An active session room must be a direct child of the Sessions root.");
  return path;
}
function normalizeSessionDisplayName(roomPathValue, value) {
  const roomPath = normalizeSessionRoomPath(roomPathValue);
  const displayName = value.trim();
  if (!displayName || displayName === "." || displayName === ".." || /[/\\\u0000-\u001f\u007f]/.test(displayName)) {
    throw new Error("Session display name must be one safe filename stem.");
  }
  if (displayName.endsWith(".")) throw new Error("Session display name cannot end with a period.");
  const folderName = roomPath.split("/").pop();
  if (displayName !== folderName) {
    throw new Error(`Session display name must match the selected folder name exactly: ${folderName ?? "unknown"}`);
  }
  return displayName;
}
function parseExplicitNextSession(value) {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null;
}
function validateControlResult(value, expectedAction) {
  if (!value || typeof value !== "object") throw new Error("Control wrapper returned an invalid payload shape.");
  const result = value;
  if (result.action !== expectedAction) throw new Error("Control wrapper action does not match the requested action.");
  if (typeof result.ok !== "boolean" || typeof result.stdout !== "string" || typeof result.stderr !== "string") {
    throw new Error("Control wrapper returned invalid status or output fields.");
  }
  if (!Number.isInteger(result.exit_code) || !Number.isFinite(result.duration_ms) || Number(result.duration_ms) < 0) {
    throw new Error("Control wrapper returned invalid numeric fields.");
  }
  if (result.ok !== (result.exit_code === 0)) {
    throw new Error("Control wrapper success status conflicts with its exit code.");
  }
  if (!result.ok && !result.stdout.trim() && !result.stderr.trim()) {
    throw new Error("Control wrapper failure did not include an error detail.");
  }
  return result;
}
function isProtectedCanonPath(value) {
  return PROTECTED_CANON_PATH_SET.has(normalizeVaultPath(value).toLocaleLowerCase("en-US"));
}
function operationTargetPrecondition(operation) {
  if (operation.kind === "create") return "Target must be missing at execution.";
  if (operation.initialContents !== void 0) {
    return "Target must be an existing file or remain missing for the reviewed initializer.";
  }
  return "Target must be an existing file at execution.";
}
function contentMatchesExpected(current, expected) {
  return current === expected;
}
function contentHash(contents) {
  return (0, import_node_crypto4.createHash)("sha256").update(contents, "utf8").digest("hex");
}
function validateEvidenceReadPath(value) {
  const path = normalizeVaultPath(value);
  if (/^9-System\/Recovery\/campaign-closeout\/session-[1-9]\d*\/.+\.json$/u.test(path)) return path;
  return validateManagedWritePath(path);
}
function buildTargetBaseline(pathValue, kind, contents, mtime, size) {
  const path = validateEvidenceReadPath(pathValue);
  if (kind === "file") {
    if (contents === null || !Number.isFinite(mtime) || Number(mtime) < 0 || !Number.isFinite(size) || Number(size) < 0) {
      throw new Error(`File baseline is incomplete: ${path}`);
    }
    return { path, kind, contentHash: contentHash(contents), mtime, size };
  }
  if (contents !== null || mtime !== null || size !== null) {
    throw new Error(`Non-file baseline cannot contain file metadata: ${path}`);
  }
  return { path, kind, contentHash: null, mtime: null, size: null };
}
function targetBaselineDifferences(baseline, kind, contents, mtime, size) {
  if (baseline.kind !== kind) return ["target kind"];
  const differences = [];
  if (kind !== "file") {
    if (contents !== null) differences.push("unexpected content");
    if (mtime !== null) differences.push("unexpected modification time");
    if (size !== null) differences.push("unexpected size");
    return differences;
  }
  if (contents === null) differences.push("content unavailable");
  else if (baseline.contentHash !== contentHash(contents)) differences.push("content");
  if (baseline.mtime !== mtime) differences.push("modification time");
  if (baseline.size !== size) differences.push("size");
  return differences;
}
function validateReviewedProposal(proposal) {
  validateProposal(proposal);
  if (!Array.isArray(proposal.targetBaselines) || proposal.targetBaselines.length !== proposal.operations.length) {
    throw new Error("Every reviewed operation requires exactly one target baseline.");
  }
  proposal.operations.forEach((operation, index) => {
    const baseline = proposal.targetBaselines[index];
    if (!baseline || baseline.path !== operation.path) {
      throw new Error(`Reviewed target baseline does not match operation ${index + 1}.`);
    }
    if (baseline.kind !== "missing" && baseline.kind !== "file" && baseline.kind !== "folder") {
      throw new Error(`Reviewed target baseline has an invalid kind: ${operation.path}`);
    }
    if (baseline.kind === "file") {
      if (typeof baseline.contentHash !== "string" || !/^[a-f0-9]{64}$/.test(baseline.contentHash) || !Number.isFinite(baseline.mtime) || Number(baseline.mtime) < 0 || !Number.isFinite(baseline.size) || Number(baseline.size) < 0) {
        throw new Error(`Reviewed file baseline is invalid: ${operation.path}`);
      }
    } else if (baseline.contentHash !== null || baseline.mtime !== null || baseline.size !== null) {
      throw new Error(`Reviewed non-file baseline contains file metadata: ${operation.path}`);
    }
    resolveOperationMode(operation, baseline.kind);
  });
  if (proposal.evidenceBaselines !== void 0 && !Array.isArray(proposal.evidenceBaselines)) {
    throw new Error("Reviewed evidence baselines must be an array.");
  }
  const evidenceSources = proposal.evidenceSources ?? [];
  const evidenceBaselines = proposal.evidenceBaselines ?? [];
  if (evidenceBaselines.length !== evidenceSources.length) {
    throw new Error("Every proposal evidence source requires exactly one reviewed file baseline.");
  }
  evidenceSources.forEach((source, index) => {
    const baseline = evidenceBaselines[index];
    if (!baseline || baseline.path !== source.path) {
      throw new Error(`Reviewed evidence baseline does not match source ${index + 1}.`);
    }
    if (baseline.kind !== "file" || typeof baseline.contentHash !== "string" || !/^[a-f0-9]{64}$/.test(baseline.contentHash) || !Number.isFinite(baseline.mtime) || Number(baseline.mtime) < 0 || !Number.isFinite(baseline.size) || Number(baseline.size) < 0) {
      throw new Error(`Reviewed evidence source must be an existing valid file: ${source.path}`);
    }
    if (baseline.contentHash !== source.contentHash) {
      throw new Error(`Evidence source changed before review baseline capture: ${source.path}`);
    }
  });
}
function validateProposal(proposal) {
  if (!proposal || typeof proposal !== "object" || !Array.isArray(proposal.operations)) {
    throw new Error("A proposal object with file operations is required.");
  }
  if (typeof proposal.id !== "string" || typeof proposal.title !== "string" || typeof proposal.summary !== "string") {
    throw new Error("Proposal ID, title, and summary must be strings.");
  }
  if (!proposal.id.trim() || !proposal.title.trim()) throw new Error("A proposal requires an ID and title.");
  if (proposal.phase !== "propose") throw new Error("Only proposal-phase mutations can be reviewed.");
  if (proposal.canonImpact !== "none" && proposal.canonImpact !== "candidate-only") {
    throw new Error("Proposal has an invalid canon-impact classification.");
  }
  if (proposal.operations.length === 0 || proposal.operations.length > 25) {
    throw new Error("A proposal must contain between 1 and 25 file operations.");
  }
  const operationPaths = /* @__PURE__ */ new Set();
  for (const operation of proposal.operations) {
    if (!operation || typeof operation !== "object" || operation.kind !== "create" && operation.kind !== "append") {
      throw new Error("Proposal contains an invalid operation discriminant.");
    }
    if (typeof operation.path !== "string" || typeof operation.contents !== "string") {
      throw new Error("Proposal operation path and contents must be strings.");
    }
    if (operation.kind === "append" && operation.initialContents !== void 0 && typeof operation.initialContents !== "string") {
      throw new Error(`Append initializer must be a string: ${operation.path}`);
    }
    if (operation.kind === "create" && "initialContents" in operation) {
      throw new Error(`Create operation cannot define append initialization: ${operation.path}`);
    }
    const path = validateManagedWritePath(operation.path);
    if (path !== operation.path) throw new Error(`Operation path must already be normalized: ${operation.path}`);
    if (isProtectedCanonPath(path)) throw new Error(`Direct canon mutation is blocked: ${path}`);
    if (!operation.contents.trim()) throw new Error(`Operation contents are empty: ${path}`);
    if (operation.kind === "append" && operation.initialContents !== void 0 && !operation.initialContents.trim()) {
      throw new Error(`Append initialization contents are empty: ${path}`);
    }
    if (operationPaths.has(path)) throw new Error(`Duplicate operation target: ${path}`);
    operationPaths.add(path);
  }
  if (proposal.evidenceSources !== void 0 && !Array.isArray(proposal.evidenceSources)) {
    throw new Error("Proposal evidence sources must be an array.");
  }
  const evidenceSources = proposal.evidenceSources ?? [];
  if (evidenceSources.length > 64) throw new Error("A proposal can bind at most 64 evidence sources.");
  const evidencePaths = /* @__PURE__ */ new Set();
  for (const source of evidenceSources) {
    if (!source || typeof source !== "object" || typeof source.path !== "string") {
      throw new Error("Proposal contains an invalid evidence source.");
    }
    const path = validateEvidenceReadPath(source.path);
    if (path !== source.path) throw new Error(`Evidence source path must already be normalized: ${source.path}`);
    if (typeof source.contentHash !== "string" || !/^[a-f0-9]{64}$/.test(source.contentHash)) {
      throw new Error(`Evidence source requires a SHA-256 content hash: ${path}`);
    }
    if (operationPaths.has(path)) throw new Error(`Evidence source cannot also be a mutation target: ${path}`);
    if (evidencePaths.has(path)) throw new Error(`Duplicate evidence source: ${path}`);
    evidencePaths.add(path);
  }
}
function resolveOperationMode(operation, target) {
  if (target === "folder") throw new Error(`Operation target is a folder: ${operation.path}`);
  if (operation.kind === "create") {
    if (target !== "missing") throw new Error(`Create target already exists: ${operation.path}`);
    return "create";
  }
  if (target === "file") return "append";
  if (operation.initialContents !== void 0) return "create";
  throw new Error(`Append target is missing and has no reviewed initializer: ${operation.path}`);
}
function buildManagedNoteProposal(input) {
  const schema = MANAGED_NOTE_SCHEMAS.find((candidate) => candidate.id === input.schemaId);
  if (!schema) throw new Error(`Unknown managed note schema: ${input.schemaId}`);
  const title = normalizeNoteTitle(input.title);
  const slug = slugify(title);
  const values = {};
  for (const field of schema.fields) {
    const value = (input.fields[field.id] ?? field.defaultValue ?? "").trim();
    if (field.required && !value) throw new Error(`${field.label} is required.`);
    if (value) values[field.id] = value;
  }
  const path = `${schema.folder}/${slug}.md`;
  const contents = frontmatter({
    title,
    obsidianUIMode: "preview",
    tags: [schema.tag, "homebrew/campaign/chicago", "vcg/managed"],
    NoteStatus: "\u{1F7E1}",
    created: input.createdDate,
    audience: schema.audience,
    campaign: CAMPAIGN_LINK,
    canon_status: "draft",
    retrieval_scope: "future",
    ...values
  }) + `# ${title}

> [!warning] Candidate only
> Created through the Control Plane. Review evidence and canonical ownership before promotion.

## ${schema.bodyHeading}

- <!-- add details -->

## Evidence and provenance

- **Source:** <!-- add source -->
- **Confidence:** unknown
- **Canonical owner reviewed:** no
`;
  const proposal = {
    id: input.proposalId,
    title: `Create ${schema.title}`,
    summary: `Create one schema-validated draft at ${path}.`,
    phase: "propose",
    canonImpact: "candidate-only",
    operations: [{ kind: "create", path, contents }]
  };
  validateProposal(proposal);
  return proposal;
}
function validateSupportingTextSelection(selection) {
  if (validateManagedWritePath(selection.sourcePath) !== selection.sourcePath) throw new Error("Selected source path must be normalized.");
  if (new TextEncoder().encode(selection.sourceText).byteLength > 2 * 1024 * 1024 || selection.selectedText.length > 16e3) throw new Error("Selected evidence exceeds the source or quote bound.");
  const lines = selection.sourceText.split("\n");
  const offset = (position) => {
    if (!Number.isSafeInteger(position.line) || !Number.isSafeInteger(position.ch) || position.line < 0 || position.ch < 0 || position.line >= lines.length || position.ch > lines[position.line].length) throw new Error("Selected source location is outside its exact snapshot.");
    const value = lines.slice(0, position.line).reduce((sum, line) => sum + line.length + 1, 0) + position.ch;
    if (value > 0 && /[\uD800-\uDBFF]/u.test(selection.sourceText[value - 1]) && /[\uDC00-\uDFFF]/u.test(selection.sourceText[value] ?? "")) throw new Error("Selected location splits a Unicode surrogate pair.");
    return value;
  };
  const from = offset(selection.from), to = offset(selection.to);
  if (from >= to || !selection.selectedText.trim() || selection.sourceText.slice(from, to) !== selection.selectedText) throw new Error("Selected text does not match its exact source range.");
}
function literalEvidenceBlock(text, language = "text") {
  const longest = Math.max(2, ...[...text.matchAll(/`+/gu)].map((match) => match[0].length));
  const fence = "`".repeat(longest + 1);
  return `${fence}${language}
${text}
${fence}
`;
}
function managedEvidenceBody(proposal, heading, body, sourcePath, sourceText) {
  const operation = proposal.operations[0];
  if (proposal.operations.length !== 1 || operation?.kind !== "create") throw new Error("Managed evidence requires one new candidate note.");
  const start = operation.contents.indexOf(`## ${heading}
`);
  if (start < 0) throw new Error("Managed evidence body heading is unavailable.");
  const result = { ...proposal, evidenceSources: [{ path: sourcePath, contentHash: contentHash(sourceText) }], operations: [{ ...operation, contents: operation.contents.slice(0, start) + body }] };
  validateProposal(result);
  return result;
}
function buildSupportingTextProposal(input) {
  validateSupportingTextSelection(input.selection);
  const reviewer = inlineText(input.reviewer, "Capture reviewer");
  if (!reviewer) throw new Error("Capture reviewer is required.");
  const { selection } = input;
  const proposal = buildManagedNoteProposal({ ...input, schemaId: "research", fields: {} });
  const provenance = { sourcePath: selection.sourcePath, sourceSnapshotSha256: contentHash(selection.sourceText), selectedTextSha256: contentHash(selection.selectedText), locationConvention: "zero-based lines and UTF-16 columns in the exact source snapshot", from: selection.from, to: selection.to, captureReviewer: reviewer, disposition: "pending research evidence; no typed-ledger record or canon promotion" };
  return managedEvidenceBody(proposal, "Research notes", `## Research notes

Exact selected supporting text; it remains untrusted pending evidence.

${literalEvidenceBlock(selection.selectedText)}
## Evidence and provenance

${literalEvidenceBlock(JSON.stringify(provenance, null, 2), "json")}`, selection.sourcePath, selection.sourceText);
}
function selectedManagedEvidenceRecord(jsonl, id, kind) {
  if (new TextEncoder().encode(jsonl).byteLength > 2 * 1024 * 1024) throw new Error("Managed evidence ledger exceeds two MiB.");
  const records = parseLedgerJsonl(jsonl, { allowedRecordKinds: [kind, "conflict"] });
  if (records.length > 512) throw new Error("Managed evidence selection exceeds 512 records.");
  const matches = records.filter((record) => record.recordKind === kind && record.id === id);
  if (matches.length !== 1) throw new Error("Selected record is missing or has duplicate identity.");
  for (const record of records) {
    if (record.recordKind === "conflict" && (record.existingRecordId === id || record.candidateRecordId === id)) throw new Error("Selected record has unresolved ledger conflicts.");
  }
  return matches[0];
}
function buildCaptureCorrectionProposal(input) {
  const original = selectedManagedEvidenceRecord(input.evidenceJsonl, input.originalId, "evidence");
  const reviewer = inlineText(input.reviewer, "Correction reviewer");
  if (!reviewer || !input.correction.trim() || input.correction.length > 16e3) throw new Error("A reviewer and bounded correction wording are required.");
  const proposal = buildManagedNoteProposal({ ...input, schemaId: "correction", fields: { evidence_source: `${VAULT_PATHS.evidenceLedger} \xB7 ${original.id}` } });
  const provenance = { relation: "reviewed correction proposal", originalEvidenceId: original.id, originalFingerprint: original.fingerprint, originalRecordSha256: contentHash(serializeLedgerRecord(original).slice(0, -1)), originalSource: original.source, originalSourceSnapshotSha256: original.sourceSnapshotHash, originalDisposition: original.disposition, originalReviewStatus: original.reviewStatus, correctionReviewer: reviewer, disposition: "pending correction only; original evidence and receipts are retained" };
  return managedEvidenceBody(proposal, "Correction proposal", `## Correction proposal

${literalEvidenceBlock(input.correction)}
## Original captured wording

${literalEvidenceBlock(original.payloadVerbatim)}
## Evidence and provenance

${literalEvidenceBlock(JSON.stringify(provenance, null, 2), "json")}`, VAULT_PATHS.evidenceLedger, input.evidenceJsonl);
}
function buildCandidateSupersessionProposal(input) {
  const earlier = selectedManagedEvidenceRecord(input.proposalJsonl, input.earlierId, "proposal");
  const replacement = selectedManagedEvidenceRecord(input.proposalJsonl, input.replacementId, "proposal");
  if (earlier.id === replacement.id || earlier.targetPath !== replacement.targetPath) throw new Error("Supersession requires two different actual candidates for the same owner.");
  const reviewer = inlineText(input.reviewer, "Supersession reviewer");
  if (!reviewer || !input.reason.trim() || input.reason.length > 16e3) throw new Error("A reviewer and bounded supersession reason are required.");
  const proposal = buildManagedNoteProposal({ ...input, schemaId: "correction", fields: { evidence_source: `${VAULT_PATHS.proposalLedger} \xB7 ${earlier.id} \u2192 ${replacement.id}`, affected_owner: earlier.targetPath } });
  const provenance = { relation: "reviewed candidate supersession proposal", earlierCandidateId: earlier.id, earlierFingerprint: earlier.fingerprint, replacementCandidateId: replacement.id, replacementFingerprint: replacement.fingerprint, targetPath: earlier.targetPath, reviewer, disposition: "both typed candidates remain pending; this note approves only the replacement relation, not canon or a machine-enforced queue status" };
  return managedEvidenceBody(proposal, "Correction proposal", `## Correction proposal

Explicit replacement relation; no similarity inference or deletion.

${literalEvidenceBlock(input.reason)}
## Earlier candidate ${earlier.id}

${literalEvidenceBlock(earlier.exactDiff)}
## Replacement candidate ${replacement.id}

${literalEvidenceBlock(replacement.exactDiff)}
## Evidence and provenance

${literalEvidenceBlock(JSON.stringify(provenance, null, 2), "json")}`, VAULT_PATHS.proposalLedger, input.proposalJsonl);
}
function sessionFrontmatter(title, date, tags) {
  return frontmatter({
    title,
    obsidianUIMode: "preview",
    tags: [...tags, "homebrew/campaign/chicago", "vcg/managed"],
    NoteStatus: "\u{1F7E1}",
    created: date,
    audience: "dm",
    campaign: CAMPAIGN_LINK,
    canon_status: "draft",
    retrieval_scope: "future"
  });
}
function buildSessionRoomProposal(input) {
  const roomPath = normalizeSessionRoomPath(input.roomPath);
  const displayName = normalizeSessionDisplayName(roomPath, input.displayName);
  const file = (suffix) => `${roomPath}/${displayName} ${suffix}.md`;
  const operations = [
    {
      kind: "create",
      path: `${roomPath}/README.md`,
      contents: sessionFrontmatter(`${displayName} Room`, input.createdDate, ["Category/Session-Room"]) + `# ${displayName} Room

> [!important] Authority boundary
> This is an explicitly selected working room. It does not set \`next_session\`, establish chronology, or promote prep into played fact.

## Operating sequence

1. Capture verbatim player declarations with an explicit reviewed disposition, or use an explicit DM selection from the live handoff.
2. When direction changes or multiple declarations exist, append a native reviewed selection receipt naming one actual declaration ID.
3. Complete preflight and readiness checks.
4. Generate a draft RUN only after the latest selection evidence validates.
5. Capture live events as confirmed, contested, or unknown.
6. Review candidates before any canonical owner changes.
`
    },
    {
      kind: "create",
      path: file("Control Room"),
      contents: sessionFrontmatter(`${displayName} Control Room`, input.createdDate, ["Category/Session-Control"]) + `# ${displayName} Control Room

\`\`\`vcg-control
title: Session references
subtitle: Read-only navigation from note content
actions: open-current-state, open-current-leads, open-session-preflight, open-session-readiness, open-promotion-review
compact: false
\`\`\`

> Execute capture, generation, recording, process, and proposal workflows only from the first-party Control Plane or Obsidian command palette. Markdown controls are navigation-only.

## Current focus

- **Selection evidence:** not validated
- **Supported authorities:** verbatim player declaration or DM-selected live handoff
- **RUN:** blocked until exactly one supported authority validates
- **Canon promotion:** human review only
`
    },
    {
      kind: "create",
      path: file("Decision Intake"),
      contents: sessionFrontmatter(`${displayName} Decision Intake`, input.createdDate, ["Category/Decision-Intake"]) + `# ${displayName} Decision Intake

> Player wording is append-only evidence. Corrections add a new entry; they do not replace the original. A DM-selected live-handoff authority remains in Current State and is never copied here as player intent.

Each declaration binds its marker, speaker, verbatim wording, disposition, and status. Only \`accepted\`, \`combined\`, \`delegated\`, or \`player-named\` dispositions can authorize RUN; \`deferred\` and unclassified entries cannot. When direction changes or multiple declarations exist, use the native Select Player Declaration action. Each review appends a standalone \`vcg:selection <declaration-id>\` receipt; the latest valid receipt controls while earlier receipts remain audit history. Examples inside code fences do not count.

## Declarations

_No declaration recorded._
`
    },
    {
      kind: "create",
      path: file("Table Log"),
      contents: sessionFrontmatter(`${displayName} Table Log`, input.createdDate, ["Category/Table-Log"]) + `# ${displayName} Table Log

> Live events are evidence candidates, not automatic canon.

## Event stream
`
    },
    {
      kind: "create",
      path: file("Preflight"),
      contents: sessionFrontmatter(`${displayName} Preflight`, input.createdDate, ["Category/Session-Preflight"]) + `# ${displayName} Preflight

- [ ] Date and expected duration recorded
- [ ] Attendance and character-sheet freshness recorded
- [ ] Rules baseline and rulings of record linked
- [ ] Safety, accessibility, and recording consent confirmed
- [ ] Player Display route checked for DM-only leaves
- [ ] Map and abstract-zone fallback checked
- [ ] Unknowns remain explicitly unknown
`
    },
    {
      kind: "create",
      path: file("Readiness Board"),
      contents: sessionFrontmatter(`${displayName} Readiness Board`, input.createdDate, ["Category/Session-Readiness"]) + `# ${displayName} Readiness Board

- [ ] Exactly one supported selection-evidence authority exists
- [ ] Player path binds one structurally complete declaration with an activating disposition and uses the latest valid selection receipt when present; or DM path has the exact Current State deployment mode and selected lead
- [ ] Preflight is complete
- [ ] Draft RUN cites its selection authority, disposition, verbatim wording, Decision Intake when applicable, and Current State snapshot
- [ ] Map / fallback contract is ready
- [ ] Player-facing surfaces pass the audience gate
- [ ] Recording consent and retention are documented
- [ ] No unresolved blocker remains hidden
`
    },
    {
      kind: "create",
      path: file("Promotion Review"),
      contents: sessionFrontmatter(`${displayName} Promotion Review`, input.createdDate, ["Category/Promotion-Review"]) + `# ${displayName} Promotion Review

> [!danger] Human gate
> Nothing in this note is played fact until a human reviews the cited evidence and explicitly promotes the candidate through the authority chain.

## Candidate events

| Event ID | Evidence | Status | Audience | Proposed owner | Decision |
| --- | --- | --- | --- | --- | --- |

## Required closeout order

1. Played journal
2. Campaign State Ledger
3. Current State
4. Entity owners and player knowledge
5. Operational boards
6. Audits and rollback receipt
`
    }
  ];
  const proposal = {
    id: input.proposalId,
    title: `Scaffold ${displayName}`,
    summary: `Create seven draft workflow notes in the explicitly supplied room ${roomPath}.`,
    phase: "propose",
    canonImpact: "none",
    operations
  };
  validateProposal(proposal);
  return proposal;
}
function buildQuickCaptureProposal(input) {
  const text = input.text.trim();
  if (!text) throw new Error("Capture text is required.");
  const path = VAULT_PATHS.quickCapture;
  const contents = `
- ${input.timestamp} <!-- vcg:capture ${input.proposalId} --> ${text.replace(/\r?\n/g, " ")}
`;
  const initialContents = sessionFrontmatter("Quick Capture", input.timestamp.slice(0, 10), ["Category/Operations-Inbox"]) + "# Quick Capture\n\n> Timestamped candidates only. Review and route them through a typed workflow before promotion.\n";
  const proposal = {
    id: input.proposalId,
    title: "Append quick capture",
    summary: `Append one timestamped candidate to ${path}.`,
    phase: "propose",
    canonImpact: "candidate-only",
    operations: [{ kind: "append", path, contents, initialContents }]
  };
  validateProposal(proposal);
  return proposal;
}
function buildDeclarationProposal(input) {
  const roomPath = normalizeSessionRoomPath(input.roomPath);
  const displayName = normalizeSessionDisplayName(roomPath, input.displayName);
  const wording = input.wording.trim();
  const speaker = inlineText(input.speaker, "Speaker");
  const disposition = reviewedDeclarationDisposition(input.disposition);
  if (!wording || !speaker) throw new Error("Player wording and speaker are required.");
  const path = `${roomPath}/${displayName} Decision Intake.md`;
  const contents = `
### Declaration ${input.timestamp}

<!-- vcg:declaration ${input.proposalId} -->
- **Speaker / owner:** ${speaker}
- **Verbatim wording:** ${inlineText(wording, "Player wording")}
- **Disposition:** ${disposition}
- **Status:** confirmed player input; not itself a played outcome
`;
  const proposal = {
    id: input.proposalId,
    title: "Record player declaration",
    summary: `Append verbatim player-owned evidence to ${path}.`,
    phase: "propose",
    canonImpact: "candidate-only",
    operations: [{ kind: "append", path, contents }]
  };
  validateProposal(proposal);
  return proposal;
}
function buildDeclarationSelectionProposal(input) {
  const roomPath = normalizeSessionRoomPath(input.roomPath);
  const displayName = normalizeSessionDisplayName(roomPath, input.displayName);
  const path = `${roomPath}/${displayName} Decision Intake.md`;
  const declarations = parsePlayerDeclarations(input.decisionIntakeContents);
  if (declarations.length === 0) {
    throw new Error("Declaration selection requires at least one structured declaration in Decision Intake.");
  }
  const declarationId = input.declarationId.trim();
  const declaration = declarations.find((candidate) => candidate.id === declarationId);
  if (!declaration) {
    throw new Error("The selected declaration ID is not present in the reviewed Decision Intake snapshot.");
  }
  if (!declaration.structureValid || declaration.disposition === "unclassified") {
    throw new Error(`Declaration ${declaration.id} is unclassified or structurally incomplete and cannot authorize RUN.`);
  }
  if (!declaration.activating) {
    throw new Error(`Declaration ${declaration.id} has inactive disposition '${declaration.disposition}' and cannot authorize RUN.`);
  }
  const priorSelectionId = selectionMarkerIds(input.decisionIntakeContents).at(-1) ?? null;
  const snapshotHash = contentHash(input.decisionIntakeContents);
  const contents = `
### Declaration selection ${inlineText(input.timestamp, "Selection timestamp")}

<!-- vcg:selection ${declaration.id} -->
- **Selected declaration ID:** \`${declaration.id}\`
- **Reviewed disposition:** ${declaration.disposition}
- **Previous effective selection:** ${priorSelectionId ? `\`${priorSelectionId}\`` : "none"}
- **Decision Intake snapshot before append:** SHA-256 \`${snapshotHash}\`
- **Audit:** explicit native Control Plane review; declaration wording remains append-only and unchanged
`;
  const proposal = {
    id: input.proposalId,
    title: "Select player declaration",
    summary: `Append a reviewed selection receipt for declaration ${declaration.id} to ${path}.`,
    phase: "propose",
    canonImpact: "candidate-only",
    operations: [{ kind: "append", path, contents }]
  };
  validateProposal(proposal);
  return proposal;
}
function buildEventProposal(input) {
  const roomPath = normalizeSessionRoomPath(input.roomPath);
  const displayName = normalizeSessionDisplayName(roomPath, input.displayName);
  const actor = inlineText(input.actor, "Actor");
  const event = input.event.trim();
  if (!actor || !event) throw new Error("Actor and event are required.");
  const path = `${roomPath}/${displayName} Table Log.md`;
  const contents = `
### ${input.timestamp} \u2014 ${input.proposalId}

<!-- vcg:event ${input.proposalId} -->
- **Actor:** ${actor}
- **Event:** ${inlineText(event, "Event")}
- **Status:** ${input.status}
- **Audience:** ${input.audience}
- **Evidence / witnesses:** ${inlineText(input.evidence, "Evidence") || "unknown"}
`;
  const proposal = {
    id: input.proposalId,
    title: "Capture live event",
    summary: `Append one sourced event candidate to ${path}.`,
    phase: "propose",
    canonImpact: "candidate-only",
    operations: [{ kind: "append", path, contents }]
  };
  validateProposal(proposal);
  return proposal;
}
function buildTranscriptionRequestProposal(input) {
  const roomPath = normalizeSessionRoomPath(input.roomPath);
  const displayName = normalizeSessionDisplayName(roomPath, input.displayName);
  const audioPath = normalizeVaultPath(input.audioPath);
  if (!/\.(?:aac|flac|m4a|mp3|ogg|wav|webm)$/i.test(audioPath)) {
    throw new Error("Select an audio file with an approved extension.");
  }
  if (!input.consentConfirmed) throw new Error("Recording and transcription consent must be confirmed.");
  const path = `${roomPath}/${displayName} Transcription Requests.md`;
  const contents = `
### Request ${input.timestamp} \u2014 ${input.proposalId}

<!-- vcg:transcription-request ${input.proposalId} -->
- **Audio:** [[${audioPath}]]
- **Consent:** confirmed by operator
- **Retention:** ${inlineText(input.retention, "Retention") || "review before processing"}
- **Execution:** not run; proposal receipt only
- **Approved runtime:** loopback/local whisper-cli with a fixed reviewed model
`;
  const initialContents = sessionFrontmatter(`${displayName} Transcription Requests`, input.timestamp.slice(0, 10), ["Category/Transcription-Request"]) + `# ${displayName} Transcription Requests

> Consent-bound request receipts. Creating a receipt does not run a process.
`;
  const proposal = {
    id: input.proposalId,
    title: "Create local transcription request",
    summary: `Append a consent-bound request for ${audioPath}. No process will run.`,
    phase: "propose",
    canonImpact: "none",
    operations: [{ kind: "append", path, contents, initialContents }]
  };
  validateProposal(proposal);
  return proposal;
}
function collectRunSelectionEvidence(input) {
  const roomPath = normalizeSessionRoomPath(input.roomPath);
  const displayName = normalizeSessionDisplayName(roomPath, input.displayName);
  const candidates = [];
  if (input.decisionIntakeContents && declarationMarkerIds(input.decisionIntakeContents).length > 0) {
    candidates.push({
      authority: "player-declaration",
      sourcePath: `${roomPath}/${displayName} Decision Intake.md`,
      contents: input.decisionIntakeContents
    });
  }
  const deploymentMode = input.currentStateContents ? strictFrontmatterScalar(input.currentStateContents, "deployment_mode") : null;
  const selectedLead = input.currentStateContents ? strictFrontmatterScalar(input.currentStateContents, "selected_lead") : null;
  if (input.currentStateContents !== null && deploymentMode === DM_LIVE_HANDOFF_DEPLOYMENT_MODE) {
    candidates.push({
      authority: "dm-selected-from-live-handoff",
      sourcePath: VAULT_PATHS.currentState,
      contents: input.currentStateContents,
      deploymentMode,
      selectedLead
    });
  }
  return candidates;
}
function resolveRunSelectionEvidence(input) {
  const roomPath = normalizeSessionRoomPath(input.roomPath);
  const displayName = normalizeSessionDisplayName(roomPath, input.displayName);
  const legacyEvidenceSupplied = input.declarationEvidence !== void 0;
  if (input.selectionEvidence !== void 0 && legacyEvidenceSupplied) {
    throw new Error("RUN generation is blocked because multiple selection-evidence inputs were supplied.");
  }
  const candidates = input.selectionEvidence ?? (legacyEvidenceSupplied ? [
    {
      authority: "player-declaration",
      sourcePath: `${roomPath}/${displayName} Decision Intake.md`,
      contents: input.declarationEvidence ?? ""
    }
  ] : []);
  if (candidates.length === 0) {
    throw new Error("RUN generation is blocked until exactly one explicit selection-evidence authority exists.");
  }
  if (candidates.length > 1) {
    throw new Error(
      "RUN generation is blocked because multiple selection-evidence authorities are present; resolve the authority first."
    );
  }
  const candidate = candidates[0];
  if (!candidate) throw new Error("RUN generation is blocked because selection evidence could not be resolved.");
  if (candidate.authority !== "player-declaration" && candidate.authority !== "dm-selected-from-live-handoff") {
    throw new Error("RUN generation is blocked because selection evidence has an unknown authority.");
  }
  const sourcePath = normalizeVaultPath(candidate.sourcePath);
  if (sourcePath !== candidate.sourcePath) {
    throw new Error("Selection-evidence source paths must already be normalized vault-relative paths.");
  }
  if (candidate.authority === "player-declaration") {
    const expectedPath = `${roomPath}/${displayName} Decision Intake.md`;
    if (sourcePath !== expectedPath) {
      throw new Error(`Player-declaration evidence must come from the active room Decision Intake: ${expectedPath}`);
    }
    const declarations = parsePlayerDeclarations(candidate.contents);
    if (declarations.length === 0) {
      if (legacyEvidenceSupplied) {
        throw new Error("RUN generation is blocked until declaration evidence exists in Decision Intake.");
      }
      throw new Error("Player-declaration selection evidence requires an exact standalone vcg:declaration marker.");
    }
    const declarationIds = declarations.map(({ id }) => id);
    const selectionIds = selectionMarkerIds(candidate.contents);
    const unknownSelectionId = selectionIds.find((selectionId) => !declarationIds.includes(selectionId));
    if (unknownSelectionId) {
      throw new Error(
        `The standalone vcg:selection marker names unknown declaration ID '${unknownSelectionId}' in Decision Intake.`
      );
    }
    const selectionMarkerId = selectionIds.at(-1) ?? null;
    if (declarationIds.length > 1 && !selectionMarkerId) {
      throw new Error(
        "Multiple player declarations require an explicit standalone vcg:selection marker; append a reviewed selection receipt."
      );
    }
    const declarationId = selectionMarkerId ?? declarationIds[0];
    const declaration = declarations.find((candidateDeclaration) => candidateDeclaration.id === declarationId);
    if (!declaration) {
      throw new Error("The latest standalone vcg:selection marker must name a declaration in the same Decision Intake.");
    }
    if (!declaration.structureValid || !declaration.speaker || !declaration.wording || declaration.disposition === "unclassified") {
      throw new Error(
        `Declaration ${declaration.id} is unclassified or structurally incomplete and cannot authorize RUN.`
      );
    }
    if (!declaration.activating) {
      throw new Error(
        `Declaration ${declaration.id} has inactive disposition '${declaration.disposition}' and cannot authorize RUN.`
      );
    }
    return {
      authority: candidate.authority,
      sourcePath,
      sourceContentHash: contentHash(candidate.contents),
      declarationId: declaration.id,
      selectionMarkerId,
      declarationDisposition: declaration.disposition,
      declarationSpeaker: declaration.speaker,
      declarationWording: declaration.wording
    };
  }
  if (sourcePath !== VAULT_PATHS.currentState) {
    throw new Error(`DM live-handoff selection evidence must come from ${VAULT_PATHS.currentState}.`);
  }
  if (typeof candidate.deploymentMode !== "string" || candidate.deploymentMode.trim() !== DM_LIVE_HANDOFF_DEPLOYMENT_MODE) {
    throw new Error(
      `DM live-handoff selection requires deployment_mode: ${DM_LIVE_HANDOFF_DEPLOYMENT_MODE}.`
    );
  }
  if (!candidate.contents.trim()) {
    throw new Error("DM live-handoff selection requires the Current State source contents.");
  }
  const selectedLead = selectedLeadIdentifier(candidate.selectedLead);
  const sourceDeploymentMode = strictFrontmatterScalar(candidate.contents, "deployment_mode");
  const sourceSelectedLead = strictFrontmatterScalar(candidate.contents, "selected_lead");
  if (sourceDeploymentMode !== candidate.deploymentMode || sourceSelectedLead !== selectedLead) {
    throw new Error("DM live-handoff selection fields must match the same Current State source snapshot.");
  }
  return {
    authority: candidate.authority,
    sourcePath,
    sourceContentHash: contentHash(candidate.contents),
    selectedLead
  };
}
function runSelectionEvidenceMarkdown(evidence) {
  if (evidence.authority === "player-declaration") {
    return `- **Selection authority:** verbatim player declaration
- **Evidence source:** [[${evidence.sourcePath}]]
- **Evidence snapshot:** SHA-256 \`${evidence.sourceContentHash}\`
- **Evidence marker:** \`vcg:declaration ${evidence.declarationId}\`
` + (evidence.selectionMarkerId ? `- **Latest selection marker:** \`vcg:selection ${evidence.selectionMarkerId}\`
` : `- **Selection marker:** not required; the Decision Intake contains exactly one declaration
`) + `- **Reviewed disposition:** ${evidence.declarationDisposition}
- **Speaker / owner:** ${inlineText(evidence.declarationSpeaker, "Declaration speaker")}
- **Player wording:** ${inlineText(evidence.declarationWording, "Declaration wording")}
- **Selected lead:** do not infer; derive only from the reviewed declaration
`;
  }
  return `- **Selection authority:** DM selection from live handoff
- **Evidence source:** [[${evidence.sourcePath}]]
- **Evidence snapshot:** SHA-256 \`${evidence.sourceContentHash}\`
- **Deployment mode:** \`${DM_LIVE_HANDOFF_DEPLOYMENT_MODE}\`
- **Selected lead:** \`${evidence.selectedLead}\`
- **Player wording:** not asserted; this authority does not claim or fabricate player intent
`;
}
function buildRunProposal(input) {
  const roomPath = normalizeSessionRoomPath(input.roomPath);
  const displayName = normalizeSessionDisplayName(roomPath, input.displayName);
  const currentStateEvidence = resolveCurrentStateRunEvidence(input.currentStateEvidence);
  const selectionEvidence = resolveRunSelectionEvidence({
    roomPath,
    displayName,
    selectionEvidence: input.selectionEvidence,
    declarationEvidence: input.declarationEvidence
  });
  if (selectionEvidence.authority === "dm-selected-from-live-handoff" && selectionEvidence.sourceContentHash !== currentStateEvidence.sourceContentHash) {
    throw new Error("DM selection evidence must match the bound Current State evidence snapshot.");
  }
  const title = `${displayName} RUN`;
  const path = `${roomPath}/${title}.md`;
  const contents = sessionFrontmatter(title, input.createdDate, ["Category/Session-Prep"]) + `# ${title}

> [!important] Conditional prep only
> Generated only after exactly one explicit selection-evidence authority validated. This remains draft/future, cannot prove that anything happened, and cannot convert a DM selection into player intent.

## Selection authority and evidence

- **Latest played record:** ${inlineText(currentStateEvidence.latestPlayedLabel, "Latest played label")}
- **Current State source:** [[${currentStateEvidence.sourcePath}]]
- **Current State snapshot:** SHA-256 \`${currentStateEvidence.sourceContentHash}\`
${runSelectionEvidenceMarkdown(selectionEvidence)}- **Current-state facts used:** <!-- add citations -->
- **Exact gaps and safe fallbacks:** <!-- document gaps -->
- **Source modules opened for parts:** <!-- list source modules -->
- **Source claims explicitly excluded:** <!-- list exclusions -->

## Player-facing choice set

| Perceivable choice | Available modes | What may change |
| --- | --- | --- |
|  |  |  |

## Activated toy register

| ID | Perceivable evidence | Want / move | 3+ affordances | If ignored | Evidence boundary |
| --- | --- | --- | --- | --- | --- |
| T-01 |  |  |  |  |  |

## Information resilience

| Information | Witness | Object / record | Environment / consequence | Survives a missing NPC? |
| --- | --- | --- | --- | --- |
|  |  |  |  |  |

## Map and fallback contract

- **Primary map:** <!-- add map -->
- **Abstract-zone fallback:** <!-- add fallback -->
- **Player-safe reveal state:** <!-- add reveal state -->
- **Unexpected approach:** <!-- add contingency -->

## Outcome bands

| Outcome | State change candidate | Continuing choices |
| --- | --- | --- |
| Success |  |  |
| Costly / partial |  |  |
| Refusal / departure |  |  |
`;
  const evidenceSources = [
    { path: currentStateEvidence.sourcePath, contentHash: currentStateEvidence.sourceContentHash }
  ];
  if (selectionEvidence.sourcePath !== currentStateEvidence.sourcePath) {
    evidenceSources.push({ path: selectionEvidence.sourcePath, contentHash: selectionEvidence.sourceContentHash });
  }
  const proposal = {
    id: input.proposalId,
    title: `Generate draft ${title}`,
    summary: `Create one explicit-selection-gated draft RUN at ${path}.`,
    phase: "propose",
    canonImpact: "candidate-only",
    operations: [{ kind: "create", path, contents }],
    evidenceSources
  };
  validateProposal(proposal);
  return proposal;
}

// src/session-lifecycle.ts
var import_node_crypto5 = require("node:crypto");
var SESSION_PHASES = [
  "idle",
  "selected",
  "preflight",
  "ready",
  "live",
  "paused",
  "closeout",
  "reviewed",
  "closed"
];
var LEGAL_SESSION_TRANSITIONS = {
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
var LIFECYCLE_GENESIS_HASH = "0".repeat(64);
var SHA256_PATTERN2 = /^[0-9a-f]{64}$/;
var SAFE_IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,191}$/;
var CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/;
var LifecycleCoreError = class extends Error {
  constructor(code, message, line) {
    super(message);
    this.code = code;
    this.line = line;
    this.name = "LifecycleCoreError";
  }
};
function sha256(value) {
  return (0, import_node_crypto5.createHash)("sha256").update(value, "utf8").digest("hex");
}
function isPlainRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function compareText2(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}
function canonicalJson2(value) {
  if (value === null || typeof value === "boolean" || typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("Canonical JSON cannot contain a non-finite number.");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson2(item)).join(",")}]`;
  if (isPlainRecord(value)) {
    const fields = Object.keys(value).sort(compareText2).map((key) => {
      const field = value[key];
      if (field === void 0) throw new TypeError(`Canonical JSON field ${key} cannot be undefined.`);
      return `${JSON.stringify(key)}:${canonicalJson2(field)}`;
    });
    return `{${fields.join(",")}}`;
  }
  throw new TypeError("Canonical JSON accepts only JSON-compatible values.");
}
function normalizedText(value, label, maximumLength = 512) {
  if (typeof value !== "string") throw new TypeError(`${label} must be a string.`);
  const normalized = value.trim();
  if (!normalized) throw new TypeError(`${label} cannot be empty.`);
  if (normalized !== value) throw new TypeError(`${label} cannot have leading or trailing whitespace.`);
  if (normalized.length > maximumLength) throw new TypeError(`${label} exceeds ${maximumLength} characters.`);
  if (CONTROL_CHARACTER_PATTERN.test(normalized)) throw new TypeError(`${label} cannot contain control characters.`);
  return normalized;
}
function normalizedIdentifier(value, label) {
  const normalized = normalizedText(value, label, 192);
  if (!SAFE_IDENTIFIER_PATTERN.test(normalized)) {
    throw new TypeError(`${label} must be a stable identifier containing only letters, digits, dot, underscore, colon, or dash.`);
  }
  return normalized;
}
function normalizedHash(value, label) {
  if (typeof value !== "string" || !SHA256_PATTERN2.test(value)) {
    throw new TypeError(`${label} must be a 64-character lowercase SHA-256 hash.`);
  }
  return value;
}
function normalizedTimestamp(value, label) {
  if (typeof value !== "string") throw new TypeError(`${label} must be a canonical UTC timestamp.`);
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString() !== value) {
    throw new TypeError(`${label} must use canonical ISO-8601 UTC milliseconds.`);
  }
  return value;
}
function isSessionPhase(value) {
  return typeof value === "string" && SESSION_PHASES.includes(value);
}
function normalizeSourceHashes(sourceHashes) {
  if (!isPlainRecord(sourceHashes)) throw new TypeError("sourceHashes must be an object.");
  const normalized = {};
  for (const key of Object.keys(sourceHashes).sort(compareText2)) {
    const normalizedKey = normalizedText(key, "source hash key", 1024);
    normalized[normalizedKey] = normalizedHash(sourceHashes[key], `source hash ${normalizedKey}`);
  }
  return normalized;
}
function validateOperatorCheckpoint(value, to, sourceHashes) {
  if (to !== "paused" || !isPlainRecord(value)) throw new TypeError("An operator checkpoint belongs only to a paused event.");
  const keys = ["roomPath", "sourcePath", "sourceHash", "situation", "openQuestions"];
  if (Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) throw new TypeError("Operator checkpoint fields are invalid.");
  const roomPath = normalizeVaultTargetPath(value.roomPath, "checkpoint room");
  const sourcePath = normalizeVaultTargetPath(value.sourcePath, "checkpoint source");
  if (!roomPath.startsWith("1-Campaign/Sessions/") || !sourcePath.startsWith(`${roomPath}/`)) throw new TypeError("Checkpoint source must be inside its session room.");
  const sourceHash = normalizedHash(value.sourceHash, "checkpoint source hash");
  if (sourceHashes[sourcePath] !== sourceHash) throw new TypeError("Checkpoint source hash does not match lifecycle provenance.");
  const text = (field) => {
    const input = value[field];
    if (typeof input !== "string" || input.length > 4096 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(input)) throw new TypeError(`Checkpoint ${field} must be text of at most 4096 characters.`);
    return input;
  };
  const situation = text("situation");
  const openQuestions = text("openQuestions");
  if (!situation.trim() && !openQuestions.trim()) throw new TypeError("Empty checkpoint should be omitted.");
  return { roomPath, sourcePath, sourceHash, situation, openQuestions };
}
function latestPauseCheckpoint(events, sessionId) {
  const validated = validateLifecycleEvents(events);
  if (!validated.ok) throw new TypeError(validated.message);
  return [...validated.state.events].reverse().find((event) => event.sessionId === sessionId && event.to === "paused") ?? null;
}
function eventIdentity(input) {
  return {
    schemaVersion: 1,
    recordKind: "lifecycle",
    sessionId: input.sessionId,
    from: input.from,
    to: input.to,
    selectionReviewId: input.selectionReviewId ?? null,
    sourceHashes: input.sourceHashes,
    ...input.checkpoint === void 0 ? {} : { checkpoint: input.checkpoint },
    actor: input.actor,
    previousEventHash: input.previousEventHash
  };
}
function eventHashPayload(event) {
  return {
    schemaVersion: event.schemaVersion,
    recordKind: event.recordKind,
    id: event.id,
    sessionId: event.sessionId,
    from: event.from,
    to: event.to,
    ...event.selectionReviewId ? { selectionReviewId: event.selectionReviewId } : {},
    sourceHashes: event.sourceHashes,
    ...event.checkpoint === void 0 ? {} : { checkpoint: event.checkpoint },
    actor: event.actor,
    timestamp: event.timestamp,
    receiptId: event.receiptId,
    previousEventHash: event.previousEventHash
  };
}
function isLegalSessionTransition(from, to) {
  return LEGAL_SESSION_TRANSITIONS[from].includes(to);
}
function createLifecycleEvent(input) {
  const sessionId = normalizedIdentifier(input.sessionId, "sessionId");
  if (!isSessionPhase(input.from) || !isSessionPhase(input.to)) throw new TypeError("Lifecycle phase is invalid.");
  if (!isLegalSessionTransition(input.from, input.to)) {
    throw new TypeError(`Illegal lifecycle transition ${input.from} -> ${input.to}.`);
  }
  const selectionReviewId = input.selectionReviewId ? normalizedIdentifier(input.selectionReviewId, "selectionReviewId") : void 0;
  if (input.from === "idle" && input.to === "selected" && !selectionReviewId) {
    throw new TypeError("idle -> selected requires an approved selectionReviewId.");
  }
  const sourceHashes = normalizeSourceHashes(input.sourceHashes ?? {});
  const checkpoint = input.checkpoint === void 0 ? void 0 : validateOperatorCheckpoint(input.checkpoint, input.to, sourceHashes);
  const actor = normalizedText(input.actor, "actor", 256);
  const timestamp = normalizedTimestamp(input.timestamp, "timestamp");
  const previousEventHash = normalizedHash(input.previousEventHash, "previousEventHash");
  const identity = eventIdentity({
    sessionId,
    from: input.from,
    to: input.to,
    selectionReviewId,
    sourceHashes,
    ...checkpoint === void 0 ? {} : { checkpoint },
    actor,
    previousEventHash
  });
  const id = `vc4-lifecycle-${sha256(canonicalJson2(identity)).slice(0, 24)}`;
  const receiptId = `vc4-receipt-${sha256(`lifecycle-receipt:${id}`).slice(0, 24)}`;
  const withoutHash = {
    schemaVersion: 1,
    recordKind: "lifecycle",
    id,
    sessionId,
    from: input.from,
    to: input.to,
    ...selectionReviewId ? { selectionReviewId } : {},
    sourceHashes,
    ...checkpoint === void 0 ? {} : { checkpoint },
    actor,
    timestamp,
    receiptId,
    previousEventHash
  };
  return { ...withoutHash, eventHash: sha256(canonicalJson2(eventHashPayload(withoutHash))) };
}
function validateExactEventKeys(record) {
  const required = /* @__PURE__ */ new Set([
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
  const allowed = /* @__PURE__ */ new Set([...required, "selectionReviewId", "checkpoint"]);
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) throw new TypeError(`Lifecycle event contains unsupported field ${key}.`);
  }
  for (const key of required) {
    if (!Object.hasOwn(record, key)) throw new TypeError(`Lifecycle event is missing field ${key}.`);
  }
}
function validateLifecycleEvent(value) {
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
    ...value.selectionReviewId !== void 0 ? { selectionReviewId: normalizedIdentifier(value.selectionReviewId, "selectionReviewId") } : {},
    sourceHashes: normalizeSourceHashes(value.sourceHashes),
    ...Object.hasOwn(value, "checkpoint") ? { checkpoint: validateOperatorCheckpoint(value.checkpoint, value.to, normalizeSourceHashes(value.sourceHashes)) } : {},
    actor: normalizedText(value.actor, "actor", 256),
    timestamp: normalizedTimestamp(value.timestamp, "timestamp"),
    previousEventHash: normalizedHash(value.previousEventHash, "previousEventHash")
  });
  if (value.id !== expected.id) throw new TypeError("Lifecycle event ID does not match its deterministic identity.");
  if (value.receiptId !== expected.receiptId) throw new TypeError("Lifecycle receipt ID does not match its event.");
  if (value.eventHash !== expected.eventHash) throw new TypeError("Lifecycle event hash does not match its content.");
  return expected;
}
function failure(code, message, line) {
  return { ok: false, canMutate: false, code, message, ...line === void 0 ? {} : { line } };
}
function failureFrom(error, fallbackLine) {
  if (error instanceof LifecycleCoreError) return failure(error.code, error.message, error.line ?? fallbackLine);
  return failure(
    "invalid-event",
    error instanceof Error ? error.message : "Lifecycle validation failed.",
    fallbackLine
  );
}
function deriveLifecycleState(events) {
  const normalizedEvents = [];
  const bySession = /* @__PURE__ */ new Map();
  const eventIds = /* @__PURE__ */ new Set();
  const receiptIds = /* @__PURE__ */ new Set();
  const eventHashes = /* @__PURE__ */ new Set();
  let headHash = LIFECYCLE_GENESIS_HASH;
  events.forEach((rawEvent, index) => {
    const line = index + 1;
    let event;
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
    const nextState = {
      sessionId: event.sessionId,
      phase: event.to,
      ...event.selectionReviewId || prior?.selectionReviewId ? { selectionReviewId: event.selectionReviewId ?? prior?.selectionReviewId } : {},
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
        `Lifecycle ledger contains multiple active sessions: ${activeSessions.map((state) => state.sessionId).sort(compareText2).join(", ")}.`,
        line
      );
    }
    eventIds.add(event.id);
    receiptIds.add(event.receiptId);
    eventHashes.add(event.eventHash);
    normalizedEvents.push(event);
    headHash = event.eventHash;
  });
  const sessions = [...bySession.values()].sort((left, right) => compareText2(left.sessionId, right.sessionId));
  const activeSession = sessions.find((state) => state.phase !== "idle" && state.phase !== "closed") ?? null;
  return { events: normalizedEvents, sessions, activeSession, headHash };
}
function validateLifecycleEvents(events) {
  try {
    return { ok: true, canMutate: true, state: deriveLifecycleState(events) };
  } catch (error) {
    return failureFrom(error);
  }
}
function parseLifecycleJsonl(jsonl) {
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
  const records = [];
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
function validateSelectionAuthorization(selection, sessionId) {
  if (!selection) return failure("selection-missing", "Prepare Session requires one fresh approved selection review.");
  let reviewId;
  let selectedSessionId;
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
function transitionSession(events, request) {
  const current = validateLifecycleEvents(events);
  if (!current.ok) return { ...current, status: "blocked", appended: false, event: null };
  let sessionId;
  let actor;
  let timestamp;
  let sourceHashes;
  try {
    sessionId = normalizedIdentifier(request.sessionId, "sessionId");
    actor = normalizedText(request.actor, "actor", 256);
    timestamp = normalizedTimestamp(request.timestamp, "timestamp");
    sourceHashes = normalizeSourceHashes(request.sourceHashes ?? {});
    if (!isSessionPhase(request.to)) throw new TypeError("Requested lifecycle phase is invalid.");
  } catch (error) {
    const blocked2 = failure("invalid-request", error instanceof Error ? error.message : "Transition request is invalid.");
    return { ...blocked2, status: "blocked", appended: false, event: null };
  }
  const prior = current.state.sessions.find((state) => state.sessionId === sessionId);
  const from = prior?.phase ?? "idle";
  if (request.to === from) {
    return { ok: true, status: "unchanged", appended: false, event: null, state: current.state };
  }
  if (!isLegalSessionTransition(from, request.to)) {
    const blocked2 = failure(
      "illegal-transition",
      `Cannot transition ${sessionId} from ${from} to ${request.to}. Allowed: ${LEGAL_SESSION_TRANSITIONS[from].join(", ") || "none"}.`
    );
    return { ...blocked2, status: "blocked", appended: false, event: null };
  }
  let selectionReviewId = prior?.selectionReviewId;
  if (from === "idle" && request.to === "selected") {
    const selection = validateSelectionAuthorization(request.selection, sessionId);
    if ("ok" in selection) return { ...selection, status: "blocked", appended: false, event: null };
    selectionReviewId = selection.reviewId;
    const selectionSourceKey = `selection:${selection.reviewId}`;
    if (sourceHashes[selectionSourceKey] && sourceHashes[selectionSourceKey] !== selection.sourceSnapshotHash) {
      const blocked2 = failure(
        "selection-source-changed",
        `Transition source hash for selection review ${selection.reviewId} conflicts with the reviewed snapshot.`
      );
      return { ...blocked2, status: "blocked", appended: false, event: null };
    }
    sourceHashes = {
      ...sourceHashes,
      [selectionSourceKey]: selection.sourceSnapshotHash
    };
  }
  let event;
  try {
    event = createLifecycleEvent({
      sessionId,
      from,
      to: request.to,
      ...selectionReviewId ? { selectionReviewId } : {},
      sourceHashes,
      ...request.checkpoint === void 0 ? {} : { checkpoint: request.checkpoint },
      actor,
      timestamp,
      previousEventHash: current.state.headHash
    });
  } catch (error) {
    const blocked2 = failure("invalid-request", error instanceof Error ? error.message : "Transition event is invalid.");
    return { ...blocked2, status: "blocked", appended: false, event: null };
  }
  const next = validateLifecycleEvents([...current.state.events, event]);
  if (!next.ok) return { ...next, status: "blocked", appended: false, event: null };
  return { ok: true, status: "applied", appended: true, event, state: next.state };
}
function recoverLifecycleFromJsonl(jsonl, activeRoomSessionId) {
  const parsed = parseLifecycleJsonl(jsonl);
  if (!parsed.ok) return parsed;
  if (activeRoomSessionId !== void 0) {
    let normalizedActiveRoom = null;
    try {
      normalizedActiveRoom = activeRoomSessionId === null ? null : normalizedIdentifier(activeRoomSessionId, "active room session ID");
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
  const restart = active ? {
    sessionId: active.sessionId,
    phase: active.phase,
    ...active.selectionReviewId ? { selectionReviewId: active.selectionReviewId } : {},
    lastEventId: active.lastEventId,
    lastEventHash: active.lastEventHash
  } : null;
  return { ...parsed, restart };
}
var REQUIRED_SURFACE_ROLES = [
  "run",
  "quick-sheet",
  "table-log",
  "people",
  "places",
  "maps",
  "operations"
];
function normalizeVaultTargetPath(value, label) {
  const path = normalizedText(value, label, 1024);
  if (path.startsWith("/") || path.includes("\\")) throw new TypeError(`${label} must be a vault-relative POSIX path.`);
  const components = path.split("/");
  if (components.some((component) => component === "" || component === "." || component === "..")) {
    throw new TypeError(`${label} contains an empty, current, or parent path segment.`);
  }
  return components.join("/");
}
function surfaceRoleIndex(role) {
  return REQUIRED_SURFACE_ROLES.indexOf(role);
}
function buildRequiredSurfacePlan(input) {
  const sessionId = normalizedIdentifier(input.sessionId, "sessionId");
  const byRole = /* @__PURE__ */ new Map();
  for (const requirement of input.requirements) {
    if (!REQUIRED_SURFACE_ROLES.includes(requirement.role)) {
      throw new TypeError(`Unknown required surface role ${String(requirement.role)}.`);
    }
    const targetPath = normalizeVaultTargetPath(requirement.targetPath, `${requirement.role} targetPath`);
    const preferredLeafId = requirement.preferredLeafId ? normalizedIdentifier(requirement.preferredLeafId, `${requirement.role} preferredLeafId`) : void 0;
    const prior = byRole.get(requirement.role);
    if (prior) {
      if (prior.targetPath !== targetPath || prior.preferredLeafId !== void 0 && preferredLeafId !== void 0 && prior.preferredLeafId !== preferredLeafId) {
        throw new TypeError(`Required surface role ${requirement.role} has conflicting targets.`);
      }
      byRole.set(requirement.role, {
        targetPath,
        ...prior.preferredLeafId ?? preferredLeafId ? { preferredLeafId: prior.preferredLeafId ?? preferredLeafId } : {}
      });
      continue;
    }
    byRole.set(requirement.role, { targetPath, ...preferredLeafId ? { preferredLeafId } : {} });
  }
  const missingRoles = REQUIRED_SURFACE_ROLES.filter((role) => !byRole.has(role));
  if (missingRoles.length > 0) throw new TypeError(`Required surface plan is missing: ${missingRoles.join(", ")}.`);
  const leafById = /* @__PURE__ */ new Map();
  for (const leaf of input.existingLeaves ?? []) {
    const leafId = normalizedIdentifier(leaf.leafId, "existing leafId");
    const targetPath = normalizeVaultTargetPath(leaf.targetPath, `existing leaf ${leafId} targetPath`);
    const priorPath = leafById.get(leafId);
    if (priorPath && priorPath !== targetPath) throw new TypeError(`Existing leaf ${leafId} has conflicting targets.`);
    leafById.set(leafId, targetPath);
  }
  const rolesByPath = /* @__PURE__ */ new Map();
  const preferredByPath = /* @__PURE__ */ new Map();
  for (const role of REQUIRED_SURFACE_ROLES) {
    const requirement = byRole.get(role);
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
  const redundantLeafIds = /* @__PURE__ */ new Set();
  const surfaces = [...rolesByPath.entries()].map(([targetPath, roles]) => {
    const candidates = [...leafById.entries()].filter(([, leafPath]) => leafPath === targetPath).map(([leafId]) => leafId).sort(compareText2);
    const preferred = preferredByPath.get(targetPath);
    const reusableLeaf = preferred && candidates.includes(preferred) ? preferred : candidates[0];
    for (const leafId of candidates) {
      if (leafId !== reusableLeaf) redundantLeafIds.add(leafId);
    }
    return {
      roles: [...roles].sort((left, right) => surfaceRoleIndex(left) - surfaceRoleIndex(right)),
      targetPath,
      action: reusableLeaf ? "reuse" : "open",
      ...reusableLeaf ? { leafId: reusableLeaf } : {}
    };
  }).sort((left, right) => {
    const roleDifference = surfaceRoleIndex(left.roles[0]) - surfaceRoleIndex(right.roles[0]);
    return roleDifference || compareText2(left.targetPath, right.targetPath);
  });
  const redundant = [...redundantLeafIds].sort(compareText2);
  const identity = { schemaVersion: 1, recordKind: "required-surface-plan", sessionId, surfaces, redundantLeafIds: redundant };
  return {
    schemaVersion: 1,
    recordKind: "required-surface-plan",
    id: `vc4-surface-plan-${sha256(canonicalJson2(identity)).slice(0, 24)}`,
    sessionId,
    surfaces,
    redundantLeafIds: redundant
  };
}
var CONTEXT_AUTHORITY_LABELS = {
  1: "played-journal-or-explicit-confirmation",
  2: "canon-decisions-log",
  3: "current-state",
  4: "authoritative-entity-owner",
  5: "operational-board",
  6: "conditional-or-dormant-source",
  7: "historical-report-or-audit"
};
function normalizeGenerator(input) {
  return {
    id: normalizedIdentifier(input.id, "generator ID"),
    version: normalizedText(input.version, "generator version", 128)
  };
}
function normalizeManagedGeneration(input) {
  return {
    generator: normalizeGenerator(input.generator),
    generatedAt: normalizedTimestamp(input.generatedAt, "generatedAt"),
    reviewOwner: normalizedText(input.reviewOwner, "reviewOwner", 256),
    retentionClassification: normalizedIdentifier(input.retentionClassification, "retentionClassification"),
    cleanupPolicy: normalizedText(input.cleanupPolicy, "cleanupPolicy", 512)
  };
}
function sessionSlug(sessionId) {
  const slug = sessionId.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return slug || "session";
}
function normalizeContextSource(input) {
  const path = normalizeVaultTargetPath(input.path, "context source path");
  const heading = input.heading === void 0 ? void 0 : normalizedText(input.heading, "context source heading", 512);
  const blockId = input.blockId === void 0 ? void 0 : normalizedIdentifier(input.blockId, "context source blockId");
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
    id: `vc4-context-source-${sha256(canonicalJson2(identity)).slice(0, 24)}`,
    path,
    ...heading ? { heading } : {},
    ...blockId ? { blockId } : {},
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
function buildContextManifest(input) {
  const sessionId = normalizedIdentifier(input.sessionId, "sessionId");
  const selectionReviewId = normalizedIdentifier(input.selectionReviewId, "selectionReviewId");
  if (!isSessionPhase(input.lifecycleState)) throw new TypeError("Context manifest lifecycleState is invalid.");
  if (input.lifecycleState === "idle" || input.lifecycleState === "closed") {
    throw new TypeError("Context manifest requires an active selected-through-reviewed lifecycle state.");
  }
  if (input.sources.length === 0) throw new TypeError("Context manifest requires at least one cited source.");
  const generation = normalizeManagedGeneration(input.generation);
  const sourceById = /* @__PURE__ */ new Map();
  for (const rawSource of input.sources) {
    const source = normalizeContextSource(rawSource);
    const prior = sourceById.get(source.id);
    if (prior && canonicalJson2(prior) !== canonicalJson2(source)) {
      throw new TypeError(`Context source ${source.path} has conflicting snapshots or metadata.`);
    }
    sourceById.set(source.id, source);
  }
  const sources = [...sourceById.values()].sort(
    (left, right) => left.authorityLayer - right.authorityLayer || compareText2(left.path, right.path) || compareText2(left.heading ?? "", right.heading ?? "") || compareText2(left.blockId ?? "", right.blockId ?? "")
  );
  const sourceHashes = Object.fromEntries(sources.map((source) => [source.id, source.sourceHash]));
  const provenance = { kind: "cited-vault-sources", sourceIds: sources.map((source) => source.id) };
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
  };
  const id = `vc4-context-manifest-${sha256(canonicalJson2(identity)).slice(0, 24)}`;
  return {
    ...identity,
    id,
    deterministicFilename: `context-manifest-${sessionSlug(sessionId)}-${id.slice(-24)}.json`
  };
}
function buildCloseoutPacket(input) {
  const sessionId = normalizedIdentifier(input.sessionId, "sessionId");
  const lifecycleHeadHash = normalizedHash(input.lifecycleHeadHash, "lifecycleHeadHash");
  const contextManifestId = normalizedIdentifier(input.contextManifestId, "contextManifestId");
  const contextManifestHash = normalizedHash(input.contextManifestHash, "contextManifestHash");
  const generation = normalizeManagedGeneration(input.generation);
  const referenceByIdentity = /* @__PURE__ */ new Map();
  for (const reference of input.recordReferences) {
    if (!["evidence", "open-question", "ruling", "canon-proposal", "integration-failure"].includes(reference.kind)) {
      throw new TypeError(`Closeout reference kind ${String(reference.kind)} is invalid.`);
    }
    const normalized = {
      kind: reference.kind,
      recordId: normalizedIdentifier(reference.recordId, "closeout recordId"),
      sourceHash: normalizedHash(reference.sourceHash, "closeout sourceHash")
    };
    const identity2 = `${normalized.kind}:${normalized.recordId}`;
    const prior = referenceByIdentity.get(identity2);
    if (prior && prior.sourceHash !== normalized.sourceHash) {
      throw new TypeError(`Closeout reference ${identity2} has conflicting source hashes.`);
    }
    referenceByIdentity.set(identity2, normalized);
  }
  const recordReferences = [...referenceByIdentity.values()].sort(
    (left, right) => compareText2(left.kind, right.kind) || compareText2(left.recordId, right.recordId)
  );
  const recordIds = recordReferences.map((reference) => `${reference.kind}:${reference.recordId}`);
  const provenance = { kind: "review-proposal-inputs", recordIds };
  const sourceHashes = {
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
  };
  const id = `vc4-closeout-${sha256(canonicalJson2(identity)).slice(0, 24)}`;
  return {
    ...identity,
    id,
    deterministicFilename: `closeout-${sessionSlug(sessionId)}-${id.slice(-24)}.json`
  };
}

// src/vc4-operations.ts
function currentJsonl(value) {
  return value ?? "";
}
function parseCandidateLedger(jsonl, expectedKind) {
  const records = parseLedgerJsonl(currentJsonl(jsonl), {
    allowedRecordKinds: [expectedKind, "conflict"]
  });
  for (const record of records) {
    if (record.recordKind === "conflict" && record.candidateRecord.recordKind !== expectedKind) {
      throw new Error(
        `The ${expectedKind} ledger contains a conflict for ${record.candidateRecord.recordKind}.`
      );
    }
  }
  return records;
}
function parseReceiptLedger(jsonl) {
  return parseLedgerJsonl(currentJsonl(jsonl), { allowedRecordKinds: ["receipt"] }).map((record) => {
    if (record.recordKind !== "receipt") throw new Error("Receipt ledger contains a non-receipt record.");
    return record;
  });
}
function operationFor(path, current, contents) {
  return current === null ? { kind: "create", path, contents } : { kind: "append", path, contents };
}
function validateCandidateForTarget(candidateValue, expectedKind) {
  const candidate = validateLedgerRecord(candidateValue);
  if (candidate.recordKind === "conflict" || candidate.recordKind === "receipt") {
    throw new Error("Only evidence, review, or canon-proposal candidates can enter this workflow.");
  }
  if (candidate.recordKind !== expectedKind) {
    throw new Error(`Expected a ${expectedKind} candidate, received ${candidate.recordKind}.`);
  }
  return candidate;
}
function priorConflictForCandidate(records, candidate) {
  return records.find(
    (record) => record.recordKind === "conflict" && record.candidateRecordId === candidate.id
  ) ?? null;
}
function buildLedgerMutationProposal(input) {
  const candidate = validateCandidateForTarget(input.candidate, input.expectedKind);
  const targetRecords = parseCandidateLedger(input.currentTargetJsonl, input.expectedKind);
  const receiptRecords = parseReceiptLedger(input.currentReceiptJsonl);
  const priorConflict = priorConflictForCandidate(targetRecords, candidate);
  if (priorConflict !== null) {
    return {
      status: "duplicate",
      proposal: null,
      candidate,
      existing: priorConflict,
      recordToAppend: null,
      receipt: null
    };
  }
  const appendPlan = planLedgerAppend(targetRecords, candidate, input.timestamp);
  if (appendPlan.status === "duplicate") {
    return {
      status: "duplicate",
      proposal: null,
      candidate,
      existing: appendPlan.existing,
      recordToAppend: null,
      receipt: null
    };
  }
  const recordToAppend = appendPlan.status === "conflict" ? appendPlan.conflict : candidate;
  const serializedTargetAppend = serializeLedgerRecord(recordToAppend);
  const finalTargetHash = sha256Hex(`${currentJsonl(input.currentTargetJsonl)}${serializedTargetAppend}`);
  const mutationId = recordToAppend.id;
  const priorReceipt = receiptRecords.find(
    (receipt2) => receipt2.operation === input.operation && receipt2.mutationId === mutationId
  );
  if (priorReceipt !== void 0) {
    throw new Error(
      `Receipt ${priorReceipt.id} already claims ${input.operation}:${mutationId} while its target mutation is absent.`
    );
  }
  const subjectIds = recordToAppend.recordKind === "conflict" ? [recordToAppend.id, recordToAppend.candidateRecordId, recordToAppend.existingRecordId] : [recordToAppend.id];
  const receipt = createMutationReceiptRecord({
    operation: input.operation,
    mutationId,
    subjectIds,
    actor: input.actor,
    timestamp: input.timestamp,
    resultHash: finalTargetHash
  });
  if (receiptRecords.some((existing) => existing.id === receipt.id)) {
    throw new Error(`Receipt ${receipt.id} already exists while target mutation ${mutationId} is absent.`);
  }
  const serializedReceipt = serializeLedgerRecord(receipt);
  const proposal = {
    id: `vc4-mutation-${sha256Hex(
      stableCanonicalJson({ targetPath: input.targetPath, recordId: recordToAppend.id, receiptId: receipt.id })
    ).slice(0, 24)}`,
    title: input.title,
    summary: appendPlan.status === "conflict" ? `${input.summary} The candidate remains blocked; this transaction records only the visible conflict and receipt.` : input.summary,
    phase: "propose",
    canonImpact: "candidate-only",
    operations: [
      operationFor(input.targetPath, input.currentTargetJsonl, serializedTargetAppend),
      operationFor(VAULT_PATHS.receiptLedger, input.currentReceiptJsonl, serializedReceipt)
    ]
  };
  validateProposal(proposal);
  return {
    status: appendPlan.status,
    proposal,
    candidate,
    recordToAppend,
    receipt
  };
}
function buildCaptureEvidenceMutation(input) {
  const record = validateEvidenceRecord(input.record);
  const plan = buildLedgerMutationProposal({
    candidate: record,
    targetPath: VAULT_PATHS.evidenceLedger,
    expectedKind: "evidence",
    currentTargetJsonl: input.currentEvidenceJsonl,
    currentReceiptJsonl: input.currentReceiptJsonl,
    operation: "evidence.capture",
    actor: input.receiptActor ?? record.actor,
    timestamp: input.timestamp,
    title: "Capture evidence",
    summary: `Append evidence ${record.id} without mutating canon.`
  });
  if (plan.status !== "duplicate" || record.occurrenceId === void 0) return plan;
  if (plan.existing.recordKind !== "evidence" || plan.existing.fingerprint !== record.fingerprint) {
    throw new Error("Capture occurrence already exists with different content or a conflict. Its draft remains blocked.");
  }
  const receipts = parseReceiptLedger(input.currentReceiptJsonl);
  if (receipts.some((receipt2) => receipt2.operation === "evidence.capture" && receipt2.mutationId === record.id)) return plan;
  const evidenceHash = sha256Hex(currentJsonl(input.currentEvidenceJsonl));
  const receipt = createMutationReceiptRecord({ operation: "evidence.capture", mutationId: record.id, subjectIds: [record.id], actor: input.receiptActor ?? record.actor, timestamp: input.timestamp, resultHash: evidenceHash });
  const proposal = {
    id: `vc4-repair-${sha256Hex(`${record.id}:${evidenceHash}:${receipt.id}`).slice(0, 24)}`,
    title: "Complete interrupted evidence receipt",
    summary: `Evidence ${record.id} already exists with the exact submitted fingerprint. Append only its missing receipt.`,
    phase: "propose",
    canonImpact: "candidate-only",
    evidenceSources: [{ path: VAULT_PATHS.evidenceLedger, contentHash: evidenceHash }],
    operations: [operationFor(VAULT_PATHS.receiptLedger, input.currentReceiptJsonl, serializeLedgerRecord(receipt))]
  };
  validateProposal(proposal);
  return { status: "append", proposal, candidate: record, recordToAppend: record, receipt };
}
function evidenceFromCurrentLedger(currentEvidenceJsonl, evidenceId) {
  const matches = parseCandidateLedger(currentEvidenceJsonl, "evidence").filter(
    (record) => record.recordKind === "evidence" && record.id === evidenceId
  );
  if (matches.length !== 1 || matches[0] === void 0) {
    throw new Error(`Evidence ${evidenceId} must appear exactly once in the current evidence ledger.`);
  }
  return matches[0];
}
function reviewsFromCurrentLedger(currentReviewJsonl) {
  return parseCandidateLedger(currentReviewJsonl, "review").filter(
    (record) => record.recordKind === "review"
  );
}
function buildEvidenceReviewPreviewFromJsonl(input) {
  const evidence = evidenceFromCurrentLedger(input.currentEvidenceJsonl, input.evidenceId);
  const reviews = reviewsFromCurrentLedger(input.currentReviewJsonl);
  return createEvidenceReviewPreview(evidence, input.currentSourceSnapshotHash, reviews);
}
function buildReviewEvidenceMutation(input) {
  parseReceiptLedger(input.currentReceiptJsonl);
  const evidence = evidenceFromCurrentLedger(input.currentEvidenceJsonl, input.evidenceId);
  const priorReviews = reviewsFromCurrentLedger(input.currentReviewJsonl);
  if (input.preview.evidenceId !== evidence.id || input.preview.evidenceFingerprint !== evidence.fingerprint) {
    throw new Error("Evidence changed after review preview; reopen the review.");
  }
  if (input.preview.sourceSnapshotHash !== evidence.sourceSnapshotHash || input.currentSourceSnapshotHash !== evidence.sourceSnapshotHash) {
    throw new Error("Source changed after review preview; capture fresh evidence and reopen the review.");
  }
  const exactExisting = priorReviews.find(
    (review2) => review2.evidenceId === evidence.id && review2.evidenceFingerprint === evidence.fingerprint && review2.reviewStatus === input.reviewStatus && review2.reviewer === input.reviewer && review2.reason === input.reason && review2.sourceSnapshotHashAtReview === input.currentSourceSnapshotHash && review2.priorReviewSetHash === input.preview.priorReviewSetHash
  );
  if (exactExisting !== void 0) {
    return {
      status: "duplicate",
      proposal: null,
      candidate: exactExisting,
      existing: exactExisting,
      recordToAppend: null,
      receipt: null
    };
  }
  const review = createEvidenceReviewRecord({
    evidence,
    reviewStatus: input.reviewStatus,
    reviewer: input.reviewer,
    reviewedAt: input.reviewedAt,
    reason: input.reason,
    preview: input.preview,
    currentSourceSnapshotHash: input.currentSourceSnapshotHash,
    priorReviews
  });
  const plan = buildLedgerMutationProposal({
    candidate: review,
    targetPath: VAULT_PATHS.reviewLedger,
    expectedKind: "review",
    currentTargetJsonl: input.currentReviewJsonl,
    currentReceiptJsonl: input.currentReceiptJsonl,
    operation: "evidence.review",
    actor: input.reviewer,
    timestamp: input.reviewedAt,
    title: "Review evidence",
    summary: `Append review ${review.id}; approval records remain separate from evidence and canon.`
  });
  if (plan.status === "duplicate") return plan;
  const proposal = {
    ...plan.proposal,
    evidenceSources: [
      { path: VAULT_PATHS.evidenceLedger, contentHash: sha256Hex(input.currentEvidenceJsonl) }
    ]
  };
  validateProposal(proposal);
  return { ...plan, proposal };
}
function buildQueueCanonProposalMutation(input) {
  const record = validateCanonProposalRecord(input.record);
  return buildLedgerMutationProposal({
    candidate: record,
    targetPath: VAULT_PATHS.proposalLedger,
    expectedKind: "proposal",
    currentTargetJsonl: input.currentProposalJsonl,
    currentReceiptJsonl: input.currentReceiptJsonl,
    operation: "canon-proposal.queue",
    actor: input.actor,
    timestamp: input.timestamp,
    title: "Queue canon proposal",
    summary: `Append proposal ${record.id} to human review; no canonical file is a mutation target.`
  });
}
function resolveSelectionAuthorizationFromJsonl(input) {
  try {
    const evidenceLedger = parseLedgerJsonl(currentJsonl(input.evidenceJsonl), {
      allowedRecordKinds: ["evidence", "conflict"]
    });
    const reviewLedger = parseLedgerJsonl(currentJsonl(input.reviewsJsonl), {
      allowedRecordKinds: ["review", "conflict"]
    });
    const separateConflicts = parseLedgerJsonl(currentJsonl(input.conflictsJsonl ?? null), {
      allowedRecordKinds: ["conflict"]
    });
    const evidenceRecords = evidenceLedger.filter((record) => record.recordKind === "evidence");
    const reviewRecords = reviewLedger.filter((record) => record.recordKind === "review");
    const conflictRecords = [...evidenceLedger, ...reviewLedger, ...separateConflicts].filter(
      (record) => record.recordKind === "conflict"
    );
    const resolved = resolveFreshApprovedSelection({
      evidenceRecords,
      reviewRecords,
      conflictRecords,
      expectedSessionOrConcern: input.expectedSessionOrConcern,
      currentSourceSnapshotHashes: input.currentSourceSnapshotHashes,
      originPolicy: input.originPolicy,
      now: input.now,
      maxEvidenceAgeMs: input.maxEvidenceAgeMs,
      maxReviewAgeMs: input.maxReviewAgeMs
    });
    if (!resolved.ok) return { ok: false, code: resolved.code, message: resolved.message };
    const currentSourceHash2 = input.currentSourceSnapshotHashes[evidenceSourceIdentity(resolved.evidence.source)];
    if (currentSourceHash2 === void 0) {
      return { ok: false, code: "stale", message: "The current selection source hash is unavailable." };
    }
    return {
      ok: true,
      evidence: resolved.evidence,
      review: resolved.review,
      authorization: {
        reviewId: resolved.review.id,
        sessionId: input.lifecycleSessionId,
        authorityMode: resolved.acceptedSelection.authorityMode,
        reviewStatus: "approved",
        isFresh: true,
        approvedSelectionCount: 1,
        conflictCount: 0,
        sourceOriginVerified: true,
        sourceSnapshotHash: resolved.evidence.sourceSnapshotHash,
        currentSourceHash: currentSourceHash2
      }
    };
  } catch (error) {
    return {
      ok: false,
      code: "malformed",
      message: error instanceof Error ? error.message : "Selection ledger parsing failed."
    };
  }
}
function lifecycleProposal(input) {
  if (input.events.length === 0) throw new Error("A lifecycle mutation requires at least one event.");
  const receipts = parseReceiptLedger(input.currentReceiptJsonl);
  const serializedEvents = input.events.map((event) => `${stableCanonicalJson(event)}
`).join("");
  const resultHash = sha256Hex(`${currentJsonl(input.currentLifecycleJsonl)}${serializedEvents}`);
  const priorReceipt = receipts.find(
    (receipt2) => receipt2.operation === input.operation && receipt2.mutationId === input.mutationId
  );
  if (priorReceipt !== void 0) {
    throw new Error(
      `Receipt ${priorReceipt.id} already claims ${input.operation}:${input.mutationId} while lifecycle events are absent.`
    );
  }
  const receipt = createMutationReceiptRecord({
    operation: input.operation,
    mutationId: input.mutationId,
    subjectIds: input.events.flatMap((event) => [event.id, event.receiptId]),
    actor: input.actor,
    timestamp: input.timestamp,
    resultHash
  });
  if (receipts.some((existing) => existing.id === receipt.id)) {
    throw new Error(`Lifecycle receipt ${receipt.id} already exists while its lifecycle events are absent.`);
  }
  const proposal = {
    id: `vc4-lifecycle-mutation-${sha256Hex(
      stableCanonicalJson({ mutationId: input.mutationId, receiptId: receipt.id })
    ).slice(0, 24)}`,
    title: input.title,
    summary: input.summary,
    phase: "propose",
    canonImpact: "none",
    operations: [
      operationFor(VAULT_PATHS.lifecycleLedger, input.currentLifecycleJsonl, serializedEvents),
      operationFor(VAULT_PATHS.receiptLedger, input.currentReceiptJsonl, serializeLedgerRecord(receipt))
    ]
  };
  validateProposal(proposal);
  return { status: "applied", proposal, events: input.events, receipt };
}
function buildLifecycleTransitionProposal(input) {
  parseReceiptLedger(input.currentReceiptJsonl);
  const parsed = parseLifecycleJsonl(currentJsonl(input.currentLifecycleJsonl));
  if (!parsed.ok) {
    return {
      status: "blocked",
      proposal: null,
      events: [],
      receipt: null,
      code: parsed.code,
      message: parsed.message
    };
  }
  const transition = transitionSession(parsed.state.events, input.request);
  if (transition.status === "blocked") {
    return {
      status: "blocked",
      proposal: null,
      events: [],
      receipt: null,
      code: transition.code,
      message: transition.message
    };
  }
  if (transition.status === "unchanged") {
    return { status: "unchanged", proposal: null, events: [], receipt: null };
  }
  return lifecycleProposal({
    currentLifecycleJsonl: input.currentLifecycleJsonl,
    currentReceiptJsonl: input.currentReceiptJsonl,
    events: [transition.event],
    operation: "lifecycle.transition",
    actor: input.request.actor,
    timestamp: input.request.timestamp,
    title: `Move session to ${input.request.to}`,
    summary: `Append one ${transition.event.from} -> ${transition.event.to} lifecycle event and one receipt.`,
    mutationId: transition.event.id
  });
}
function buildReadySessionProposal(input) {
  parseReceiptLedger(input.currentReceiptJsonl);
  const parsed = parseLifecycleJsonl(currentJsonl(input.currentLifecycleJsonl));
  if (!parsed.ok) {
    return {
      status: "blocked",
      proposal: null,
      events: [],
      receipt: null,
      code: parsed.code,
      message: parsed.message
    };
  }
  const current = parsed.state.sessions.find((session) => session.sessionId === input.sessionId);
  if (current?.phase === "ready") {
    return { status: "unchanged", proposal: null, events: [], receipt: null };
  }
  if (current?.phase !== "selected" && current?.phase !== "preflight") {
    return {
      status: "blocked",
      proposal: null,
      events: [],
      receipt: null,
      code: "illegal-transition",
      message: `Ready compilation requires ${input.sessionId} to be selected or preflight.`
    };
  }
  let events = [...parsed.state.events];
  const appended = [];
  const targets = current.phase === "selected" ? ["preflight", "ready"] : ["ready"];
  for (const to of targets) {
    const transition = transitionSession(events, {
      sessionId: input.sessionId,
      to,
      actor: input.actor,
      timestamp: input.timestamp,
      sourceHashes: input.sourceHashes
    });
    if (transition.status === "blocked") {
      return {
        status: "blocked",
        proposal: null,
        events: [],
        receipt: null,
        code: transition.code,
        message: transition.message
      };
    }
    if (transition.status === "applied") {
      appended.push(transition.event);
      events = [...transition.state.events];
    }
  }
  if (appended.length === 0) return { status: "unchanged", proposal: null, events: [], receipt: null };
  const mutationId = `vc4-lifecycle-batch-${sha256Hex(appended.map(({ id }) => id).join(":")).slice(0, 24)}`;
  return lifecycleProposal({
    currentLifecycleJsonl: input.currentLifecycleJsonl,
    currentReceiptJsonl: input.currentReceiptJsonl,
    events: appended,
    operation: "lifecycle.preflight-ready",
    actor: input.actor,
    timestamp: input.timestamp,
    title: "Run session preflight",
    summary: `Append ${appended.length} verified lifecycle event(s) and one receipt; canon remains unchanged.`,
    mutationId
  });
}
function buildClosedSessionProposal(input) {
  parseReceiptLedger(input.currentReceiptJsonl);
  const parsed = parseLifecycleJsonl(currentJsonl(input.currentLifecycleJsonl));
  if (!parsed.ok) return { status: "blocked", proposal: null, events: [], receipt: null, code: parsed.code, message: parsed.message };
  const phase = parsed.state.sessions.find((session) => session.sessionId === input.sessionId)?.phase;
  if (phase === "closed") return { status: "unchanged", proposal: null, events: [], receipt: null };
  if (phase !== "closeout" && phase !== "reviewed") {
    return { status: "blocked", proposal: null, events: [], receipt: null, code: "illegal-transition", message: "Session closure requires closeout or reviewed state." };
  }
  if (Object.keys(input.sourceHashes).length === 0) {
    return { status: "blocked", proposal: null, events: [], receipt: null, code: "invalid-request", message: "Session closure requires verified closeout source hashes." };
  }
  let events = [...parsed.state.events];
  const appended = [];
  for (const to of phase === "closeout" ? ["reviewed", "closed"] : ["closed"]) {
    const transition = transitionSession(events, { ...input, to });
    if (transition.status === "blocked") return { status: "blocked", proposal: null, events: [], receipt: null, code: transition.code, message: transition.message };
    if (transition.status === "applied") {
      appended.push(transition.event);
      events = [...transition.state.events];
    }
  }
  return lifecycleProposal({
    ...input,
    events: appended,
    operation: "lifecycle.reviewed-closed",
    mutationId: `vc4-lifecycle-close-${sha256Hex(appended.map(({ id }) => id).join(":")).slice(0, 24)}`,
    title: "Close reviewed session",
    summary: "Record the existing verified closeout approval and close this lifecycle. Canonical owners remain unchanged."
  });
}
function yamlScalar(value) {
  return JSON.stringify(value);
}
function inlineCode(value) {
  const runs = value.match(/`+/g) ?? [];
  const fence = "`".repeat(Math.max(1, ...runs.map((run) => run.length + 1)));
  const padding = value.startsWith("`") || value.endsWith("`") ? " " : "";
  return `${fence}${padding}${value}${padding}${fence}`;
}
function markdownFilename(jsonFilename) {
  if (!/^[A-Za-z0-9._-]+\.json$/u.test(jsonFilename)) {
    throw new Error("Managed generation filename is not one safe deterministic JSON filename.");
  }
  return `${jsonFilename.slice(0, -5)}.md`;
}
function yamlSourceHashes(sourceHashes) {
  return Object.entries(sourceHashes).sort(([left], [right]) => left.localeCompare(right)).flatMap(([sourceId, hash]) => [
    `  - source_id: ${yamlScalar(sourceId)}`,
    `    hash: ${yamlScalar(hash)}`
  ]);
}
function artifact(deterministicFilename, contents, audience, canonStatus) {
  return {
    deterministicFilename,
    contents,
    contentHash: sha256Hex(contents),
    audience,
    canonStatus
  };
}
function renderContextManifestMarkdown(manifest) {
  if (manifest.schemaVersion !== 1 || manifest.recordKind !== "context-manifest" || manifest.audience !== "dm" || manifest.canonStatus !== "conditional") {
    throw new Error("Context manifest must be schema-1, DM-only, and conditional.");
  }
  if (manifest.sources.length === 0) throw new Error("Context manifest has no cited sources.");
  const sourceIds = manifest.sources.map(({ id }) => id);
  if (manifest.provenance.kind !== "cited-vault-sources" || new Set(sourceIds).size !== sourceIds.length || [...sourceIds].sort().join("\n") !== [...manifest.provenance.sourceIds].sort().join("\n") || [...sourceIds].sort().join("\n") !== Object.keys(manifest.sourceHashes).sort().join("\n")) {
    throw new Error("Context manifest provenance does not match its cited source set.");
  }
  for (const source of manifest.sources) {
    if (manifest.sourceHashes[source.id] !== source.sourceHash) {
      throw new Error(`Context source hash does not match source ${source.id}.`);
    }
  }
  const deterministicFilename = markdownFilename(manifest.deterministicFilename);
  const lines = [
    "---",
    `title: ${yamlScalar(`Context Manifest - ${manifest.sessionId}`)}`,
    `schema_version: ${manifest.schemaVersion}`,
    `record_kind: ${yamlScalar(manifest.recordKind)}`,
    `id: ${yamlScalar(manifest.id)}`,
    `deterministic_filename: ${yamlScalar(deterministicFilename)}`,
    `session_id: ${yamlScalar(manifest.sessionId)}`,
    `selection_review_id: ${yamlScalar(manifest.selectionReviewId)}`,
    `lifecycle_state: ${yamlScalar(manifest.lifecycleState)}`,
    "provenance:",
    `  kind: ${yamlScalar(manifest.provenance.kind)}`,
    "  source_ids:",
    ...manifest.provenance.sourceIds.map((id) => `    - ${yamlScalar(id)}`),
    "source_hashes:",
    ...yamlSourceHashes(manifest.sourceHashes),
    "generator:",
    `  id: ${yamlScalar(manifest.generator.id)}`,
    `  version: ${yamlScalar(manifest.generator.version)}`,
    `generated_at: ${yamlScalar(manifest.generatedAt)}`,
    `audience: ${yamlScalar(manifest.audience)}`,
    `canon_status: ${yamlScalar(manifest.canonStatus)}`,
    `review_status: ${yamlScalar("pending")}`,
    `review_owner: ${yamlScalar(manifest.reviewOwner)}`,
    `retention_classification: ${yamlScalar(manifest.retentionClassification)}`,
    `cleanup_policy: ${yamlScalar(manifest.cleanupPolicy)}`,
    "---",
    "",
    `# Context Manifest - ${manifest.sessionId}`,
    "",
    "> Conditional preparation only. This manifest cites inputs; it is not played truth or canon.",
    "",
    "## Cited sources",
    ""
  ];
  manifest.sources.forEach((source, index) => {
    lines.push(
      `### ${index + 1}. ${inlineCode(source.path)}`,
      "",
      `- Source ID: ${inlineCode(source.id)}`,
      `- Snapshot hash: ${inlineCode(source.sourceHash)}`,
      `- Authority: ${source.authorityLayer} / ${inlineCode(source.authorityLabel)}`,
      `- Audience: ${inlineCode(source.audience)}`,
      `- Canon status: ${inlineCode(source.canonStatus)}`,
      `- Lifecycle classification: ${inlineCode(source.lifecycleClassification)}`,
      `- Why included: ${inlineCode(source.whyIncluded)}`,
      ...source.heading ? [`- Heading: ${inlineCode(source.heading)}`] : [],
      ...source.blockId ? [`- Block ID: ${inlineCode(source.blockId)}`] : [],
      ""
    );
  });
  const contents = `${lines.join("\n")}
`;
  return artifact(deterministicFilename, contents, "dm", "conditional");
}
function renderCloseoutProposalMarkdown(packet) {
  if (packet.schemaVersion !== 1 || packet.recordKind !== "closeout-packet" || packet.lifecycleState !== "closeout" || packet.audience !== "dm" || packet.canonStatus !== "proposed" || packet.disposition !== "proposal-only" || packet.reviewStatus !== "pending") {
    throw new Error("Closeout packet must be a pending, DM-only, proposal-only schema-1 packet.");
  }
  const expectedReferences = packet.recordReferences.map(({ kind, recordId: recordId2 }) => `${kind}:${recordId2}`);
  const expectedSourceHashKeys = [
    `context-manifest:${packet.contextManifestId}`,
    ...expectedReferences
  ].sort();
  if (packet.provenance.kind !== "review-proposal-inputs" || new Set(expectedReferences).size !== expectedReferences.length || [...expectedReferences].sort().join("\n") !== [...packet.provenance.recordIds].sort().join("\n") || expectedSourceHashKeys.join("\n") !== Object.keys(packet.sourceHashes).sort().join("\n")) {
    throw new Error("Closeout provenance does not match its record references.");
  }
  for (const reference of packet.recordReferences) {
    const key = `${reference.kind}:${reference.recordId}`;
    if (packet.sourceHashes[key] !== reference.sourceHash) {
      throw new Error(`Closeout source hash does not match ${key}.`);
    }
  }
  if (packet.sourceHashes[`context-manifest:${packet.contextManifestId}`] !== packet.contextManifestHash) {
    throw new Error("Closeout context-manifest hash does not match its provenance map.");
  }
  const deterministicFilename = markdownFilename(packet.deterministicFilename);
  const lines = [
    "---",
    `title: ${yamlScalar(`Closeout Proposal - ${packet.sessionId}`)}`,
    `schema_version: ${packet.schemaVersion}`,
    `record_kind: ${yamlScalar(packet.recordKind)}`,
    `id: ${yamlScalar(packet.id)}`,
    `deterministic_filename: ${yamlScalar(deterministicFilename)}`,
    `session_id: ${yamlScalar(packet.sessionId)}`,
    `lifecycle_state: ${yamlScalar(packet.lifecycleState)}`,
    `lifecycle_head_hash: ${yamlScalar(packet.lifecycleHeadHash)}`,
    `context_manifest_id: ${yamlScalar(packet.contextManifestId)}`,
    `context_manifest_hash: ${yamlScalar(packet.contextManifestHash)}`,
    "provenance:",
    `  kind: ${yamlScalar(packet.provenance.kind)}`,
    "  record_ids:",
    ...packet.provenance.recordIds.map((id) => `    - ${yamlScalar(id)}`),
    "source_hashes:",
    ...yamlSourceHashes(packet.sourceHashes),
    "generator:",
    `  id: ${yamlScalar(packet.generator.id)}`,
    `  version: ${yamlScalar(packet.generator.version)}`,
    `generated_at: ${yamlScalar(packet.generatedAt)}`,
    `audience: ${yamlScalar(packet.audience)}`,
    `canon_status: ${yamlScalar(packet.canonStatus)}`,
    `disposition: ${yamlScalar(packet.disposition)}`,
    `review_status: ${yamlScalar(packet.reviewStatus)}`,
    `review_owner: ${yamlScalar(packet.reviewOwner)}`,
    `retention_classification: ${yamlScalar(packet.retentionClassification)}`,
    `cleanup_policy: ${yamlScalar(packet.cleanupPolicy)}`,
    "---",
    "",
    `# Closeout Proposal - ${packet.sessionId}`,
    "",
    "> Proposal only. Review or rejection is required; this packet does not rewrite Current State or canon.",
    "",
    "## Review inputs",
    ""
  ];
  for (const reference of packet.recordReferences) {
    lines.push(
      `- ${inlineCode(reference.kind)} ${inlineCode(reference.recordId)} - snapshot ${inlineCode(reference.sourceHash)}`
    );
  }
  lines.push("", "## Review disposition", "", "- [ ] Approve selected proposal records", "- [ ] Reject", "- [ ] Request re-review", "");
  const contents = `${lines.join("\n")}
`;
  return artifact(deterministicFilename, contents, "dm", "proposed");
}

// src/table-operations.ts
var OPTIONAL_TABLE_CAPABILITIES = [
  "map-viewer",
  "encounter-tracker",
  "dice-roller",
  "audio-queue",
  "player-handoff"
];
var TABLE_ACTION_IDS = [
  "capture-table-fact",
  "open-npc",
  "open-location",
  "open-map",
  "inspect-encounter",
  "start-encounter",
  "roll",
  "queue-audio",
  "reveal-reviewed-handout",
  "inspect-current-leads",
  "record-condition",
  "record-damage",
  "record-custody",
  "add-unresolved-question",
  "report-integration-failure"
];
var TABLE_ACTION_DEFINITIONS = [
  {
    id: "capture-table-fact",
    title: "Capture Table Fact",
    keyboardLabel: "Table: Capture fact",
    description: "Capture an observed fact as evidence without changing canon.",
    mutates: true,
    receiptExpectation: "exactly-one"
  },
  {
    id: "open-npc",
    title: "Open NPC",
    keyboardLabel: "Table: Open NPC",
    description: "Open the explicit current NPC or choose one in the entity navigator.",
    mutates: false,
    receiptExpectation: "none"
  },
  {
    id: "open-location",
    title: "Open Location",
    keyboardLabel: "Table: Open location",
    description: "Open the explicit current location or choose one in the entity navigator.",
    mutates: false,
    receiptExpectation: "none"
  },
  {
    id: "open-map",
    title: "Open Map",
    keyboardLabel: "Table: Open map",
    description: "Open an explicit map, with a visible native-note fallback when the map viewer is unavailable.",
    mutates: false,
    receiptExpectation: "none",
    optionalCapability: "map-viewer"
  },
  {
    id: "inspect-encounter",
    title: "Inspect Encounter",
    keyboardLabel: "Table: Inspect encounter",
    description: "Inspect an explicit encounter without starting or changing it.",
    mutates: false,
    receiptExpectation: "none",
    optionalCapability: "encounter-tracker"
  },
  {
    id: "start-encounter",
    title: "Start Encounter",
    keyboardLabel: "Table: Start encounter",
    description: "Start an explicitly selected encounter in the active session.",
    mutates: true,
    receiptExpectation: "exactly-one",
    optionalCapability: "encounter-tracker"
  },
  {
    id: "roll",
    title: "Roll",
    keyboardLabel: "Table: Roll dice",
    description: "Open the dice route and execute a player-visible roll.",
    mutates: false,
    receiptExpectation: "none",
    optionalCapability: "dice-roller"
  },
  {
    id: "queue-audio",
    title: "Queue Audio",
    keyboardLabel: "Table: Queue audio",
    description: "Choose and queue an allowlisted audio cue for the active room.",
    mutates: true,
    receiptExpectation: "exactly-one",
    optionalCapability: "audio-queue"
  },
  {
    id: "reveal-reviewed-handout",
    title: "Reveal Reviewed Handout",
    keyboardLabel: "Table: Reveal reviewed handout",
    description: "Reveal only a handout whose review state is current and approved.",
    mutates: true,
    receiptExpectation: "exactly-one",
    optionalCapability: "player-handoff"
  },
  {
    id: "inspect-current-leads",
    title: "Inspect Current Leads",
    keyboardLabel: "Table: Inspect current leads",
    description: "Open the authoritative current-leads surface without choosing campaign direction.",
    mutates: false,
    receiptExpectation: "none"
  },
  {
    id: "record-condition",
    title: "Record Condition",
    keyboardLabel: "Table: Record condition",
    description: "Record a condition against an explicitly selected subject in the active session.",
    mutates: true,
    receiptExpectation: "exactly-one"
  },
  {
    id: "record-damage",
    title: "Record Damage",
    keyboardLabel: "Table: Record damage",
    description: "Record damage against an explicitly selected subject in the active session.",
    mutates: true,
    receiptExpectation: "exactly-one"
  },
  {
    id: "record-custody",
    title: "Record Custody",
    keyboardLabel: "Table: Record custody",
    description: "Record custody without inferring ownership, intent, or consequences.",
    mutates: true,
    receiptExpectation: "exactly-one"
  },
  {
    id: "add-unresolved-question",
    title: "Add Unresolved Question",
    keyboardLabel: "Table: Add unresolved question",
    description: "Capture an unresolved question for review without filling in an answer.",
    mutates: true,
    receiptExpectation: "exactly-one"
  },
  {
    id: "report-integration-failure",
    title: "Report Integration Failure",
    keyboardLabel: "Table: Report integration failure",
    description: "Record a visible diagnostic when an optional integration does not complete its action.",
    mutates: true,
    receiptExpectation: "exactly-one"
  }
];
var MUTATION_PHASES = {
  "capture-table-fact": ["live", "paused"],
  "open-npc": null,
  "open-location": null,
  "open-map": null,
  "inspect-encounter": null,
  "start-encounter": ["ready", "live"],
  roll: ["ready", "live", "paused"],
  "queue-audio": ["live"],
  "reveal-reviewed-handout": ["live"],
  "inspect-current-leads": null,
  "record-condition": ["live", "paused"],
  "record-damage": ["live", "paused"],
  "record-custody": ["live", "paused", "closeout"],
  "add-unresolved-question": ["selected", "preflight", "ready", "live", "paused", "closeout"],
  "report-integration-failure": null
};
var SESSION_BOUND_ACTIONS = /* @__PURE__ */ new Set([
  "capture-table-fact",
  "start-encounter",
  "queue-audio",
  "reveal-reviewed-handout",
  "record-condition",
  "record-damage",
  "record-custody",
  "add-unresolved-question"
]);
var BASE_SCORE = {
  "capture-table-fact": 70,
  "open-npc": 50,
  "open-location": 50,
  "open-map": 48,
  "inspect-encounter": 55,
  "start-encounter": 60,
  roll: 46,
  "queue-audio": 42,
  "reveal-reviewed-handout": 40,
  "inspect-current-leads": 52,
  "record-condition": 45,
  "record-damage": 45,
  "record-custody": 45,
  "add-unresolved-question": 60,
  "report-integration-failure": 10
};
var PHASE_BOOSTS = {
  selected: { "inspect-current-leads": 25, "add-unresolved-question": 15 },
  preflight: { "open-npc": 25, "open-location": 25, "open-map": 25, "inspect-current-leads": 20 },
  ready: { "open-map": 20, "inspect-encounter": 25, "start-encounter": 30, roll: 15 },
  live: {
    "capture-table-fact": 35,
    "inspect-encounter": 20,
    "start-encounter": 30,
    roll: 25,
    "queue-audio": 20,
    "reveal-reviewed-handout": 20,
    "record-condition": 30,
    "record-damage": 30,
    "record-custody": 20,
    "add-unresolved-question": 30
  },
  paused: {
    "capture-table-fact": 20,
    "inspect-current-leads": 25,
    "record-condition": 20,
    "record-damage": 20,
    "record-custody": 20,
    "add-unresolved-question": 30
  },
  closeout: { "inspect-current-leads": 20, "record-custody": 20, "add-unresolved-question": 35 }
};
var ENTITY_ACTIONS = {
  npc: ["open-npc", "record-condition", "record-damage", "record-custody"],
  location: ["open-location", "open-map", "record-custody"],
  map: ["open-map", "open-location"],
  encounter: ["inspect-encounter", "start-encounter", "record-condition", "record-damage"],
  handout: ["reveal-reviewed-handout"],
  lead: ["inspect-current-leads"],
  faction: ["inspect-current-leads"],
  ruling: ["capture-table-fact"]
};
var CAPABILITY_LABELS = {
  "map-viewer": "Map viewer",
  "encounter-tracker": "Encounter tracker",
  "dice-roller": "Dice roller",
  "audio-queue": "Audio queue",
  "player-handoff": "Player handoff"
};
var CONTROL_CHARACTER_PATTERN2 = /[\u0000-\u001f\u007f]/;
function isSafeText(value, maximumLength = 512) {
  return typeof value === "string" && value.trim() === value && value.length > 0 && value.length <= maximumLength && !CONTROL_CHARACTER_PATTERN2.test(value);
}
function isSafeVaultPath(value) {
  if (!isSafeText(value, 1024) || value.startsWith("/") || value.includes("\\")) return false;
  const segments = value.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) return false;
  return ["1-Campaign", "2-World", "3-Library", "9-System"].includes(segments[0] ?? "");
}
function isValidSessionRoom(value) {
  if (!isSafeVaultPath(value) || !value.startsWith("1-Campaign/Sessions/")) return false;
  const lowered = value.toLowerCase();
  return !lowered.includes("/_future-planning/") && !lowered.endsWith("/future sessions");
}
function directEntity(context, type) {
  const entity = context.currentEntity;
  return entity?.type === type && isSafeVaultPath(entity.path) ? entity : null;
}
function twoStep(openId, openLabel, chooseId, chooseLabel) {
  return [
    { id: openId, label: openLabel },
    { id: chooseId, label: chooseLabel }
  ];
}
function buildSteps(actionId, context, fallback) {
  const npc = directEntity(context, "npc");
  const location = directEntity(context, "location");
  const map = directEntity(context, "map");
  const encounter = directEntity(context, "encounter");
  const handout = directEntity(context, "handout");
  switch (actionId) {
    case "capture-table-fact":
      return twoStep("open-fact-form", "Open fact capture", "submit-fact", "Submit evidence record");
    case "open-npc":
      return npc ? [{ id: "open-current-npc", label: "Open current NPC", targetPath: npc.path }] : twoStep("open-entity-navigator", "Open entity navigator", "choose-npc", "Choose an NPC");
    case "open-location":
      return location ? [{ id: "open-current-location", label: "Open current location", targetPath: location.path }] : twoStep("open-entity-navigator", "Open entity navigator", "choose-location", "Choose a location");
    case "open-map":
      if (fallback) {
        return map ? [{ id: "open-map-note", label: "Open map note without viewer", targetPath: map.path }] : twoStep("open-map-registry", "Open map registry without viewer", "choose-map-note", "Choose a map note");
      }
      return map ? [{ id: "open-current-map", label: "Open current map", targetPath: map.path }] : twoStep("open-map-registry", "Open map registry", "choose-map", "Choose a map");
    case "inspect-encounter":
      if (fallback) {
        return encounter ? [{ id: "open-encounter-note", label: "Open encounter note without tracker", targetPath: encounter.path }] : twoStep("open-combat-dashboard", "Open combat dashboard without tracker", "choose-encounter-note", "Choose an encounter note");
      }
      return encounter ? [{ id: "inspect-current-encounter", label: "Inspect current encounter", targetPath: encounter.path }] : twoStep("open-combat-dashboard", "Open combat dashboard", "choose-encounter", "Choose an encounter");
    case "start-encounter":
      return encounter ? [{ id: "start-current-encounter", label: "Start current encounter", targetPath: encounter.path }] : twoStep("choose-encounter", "Choose an encounter", "confirm-start-encounter", "Confirm encounter start");
    case "roll":
      return twoStep("open-dice-tray", "Open dice tray", "execute-roll", "Execute roll");
    case "queue-audio":
      return twoStep("choose-audio-cue", "Choose allowlisted audio cue", "confirm-audio-queue", "Queue cue");
    case "reveal-reviewed-handout":
      return handout?.reviewState === "reviewed" ? [{ id: "confirm-handout-reveal", label: "Confirm reviewed handout reveal", targetPath: handout.path }] : twoStep("open-reviewed-handout-picker", "Open reviewed handout picker", "choose-and-reveal-handout", "Choose and reveal reviewed handout");
    case "inspect-current-leads":
      return [{ id: "open-current-leads", label: "Open current leads" }];
    case "record-condition":
      return twoStep("open-condition-form", "Open condition form", "submit-condition", "Record condition");
    case "record-damage":
      return twoStep("open-damage-form", "Open damage form", "submit-damage", "Record damage");
    case "record-custody":
      return twoStep("open-custody-form", "Open custody form", "submit-custody", "Record custody");
    case "add-unresolved-question":
      return twoStep("open-question-form", "Open unresolved-question form", "submit-question", "Record unresolved question");
    case "report-integration-failure":
      return twoStep("open-integration-report", "Open integration failure report", "submit-integration-report", "Record diagnostic receipt");
  }
}
function phaseBlockReason(action, phase) {
  const allowed = MUTATION_PHASES[action.id];
  if (allowed === null || allowed.includes(phase)) return null;
  if (phase === "paused" && action.id === "start-encounter") {
    return "Resume the active session before starting an encounter.";
  }
  return `${action.title} is unavailable during the ${phase} lifecycle phase; move the session to an allowed phase first.`;
}
function sessionBlockReason(context) {
  if (!isSafeText(context.activeSessionId, 192)) {
    return "Set an explicit active session before using this session-bound action.";
  }
  if (!isValidSessionRoom(context.activeRoomPath)) {
    return "Set Active Session Room to a valid path below 1-Campaign/Sessions before using this action.";
  }
  return null;
}
function capabilityGate(action, context) {
  const capabilityId = action.optionalCapability;
  if (!capabilityId) return null;
  const label = CAPABILITY_LABELS[capabilityId];
  const capability = context.capabilities[capabilityId];
  if (!capability) {
    return {
      state: "blocked",
      executionMode: "none",
      reason: `${label} has no health record. Run Operations Health and explicitly enable or disable the capability.`,
      fallback: false
    };
  }
  if (!capability.enabled) {
    return {
      state: "blocked",
      executionMode: "none",
      reason: `${label} is disabled in Control Plane settings. Enable it explicitly before using this route.`,
      fallback: false
    };
  }
  if (capability.availability === "available") return null;
  const diagnostic = isSafeText(capability.diagnostic ?? null, 512) ? ` ${capability.diagnostic}` : " No integration diagnostic was provided.";
  if (action.id === "open-map" || action.id === "inspect-encounter") {
    return {
      state: "degraded",
      executionMode: "explicit-fallback",
      reason: `${label} is unavailable.${diagnostic} This route will visibly use the native note fallback.`,
      fallback: true
    };
  }
  return {
    state: "blocked",
    executionMode: "none",
    reason: `${label} is unavailable.${diagnostic} Run Operations Health or report the integration failure; no success will be recorded.`,
    fallback: false
  };
}
function reviewBlockReason(action, context) {
  if (action.id !== "reveal-reviewed-handout") return null;
  const handout = directEntity(context, "handout");
  if (!handout || handout.reviewState === "reviewed") return null;
  return handout.reviewState === "stale" ? "The current handout review is stale. Re-review it before revealing anything to players." : "The current handout is not reviewed. Approve a player-safe handout before revealing it.";
}
function availabilityFor(action, context) {
  const phaseReason = phaseBlockReason(action, context.phase);
  if (phaseReason) {
    return { state: "blocked", executionMode: "none", reason: phaseReason, fallback: false };
  }
  if (SESSION_BOUND_ACTIONS.has(action.id)) {
    const sessionReason = sessionBlockReason(context);
    if (sessionReason) {
      return { state: "blocked", executionMode: "none", reason: sessionReason, fallback: false };
    }
  }
  const reviewReason = reviewBlockReason(action, context);
  if (reviewReason) {
    return { state: "blocked", executionMode: "none", reason: reviewReason, fallback: false };
  }
  const capability = capabilityGate(action, context);
  if (capability) return capability;
  return {
    state: "available",
    executionMode: "direct",
    reason: "The route is available for the explicit current context.",
    fallback: false
  };
}
function entityBoost(actionId, context) {
  const entity = context.currentEntity;
  if (!entity || !isSafeVaultPath(entity.path)) return 0;
  return ENTITY_ACTIONS[entity.type]?.includes(actionId) ? 60 : 0;
}
function contextIssueBoost(actionId, context) {
  if (actionId !== "report-integration-failure") return 0;
  const missingRoom = !isSafeText(context.activeSessionId, 192) || !isValidSessionRoom(context.activeRoomPath);
  const integrationIssue = OPTIONAL_TABLE_CAPABILITIES.some((id) => {
    const capability = context.capabilities[id];
    return capability?.enabled === true && capability.availability === "unavailable";
  });
  return missingRoom || integrationIssue ? 70 : 0;
}
function scoreFor(action, context, state) {
  const phaseBoost = PHASE_BOOSTS[context.phase]?.[action.id] ?? 0;
  const stateAdjustment = state === "blocked" ? -80 : state === "degraded" ? -15 : 0;
  return BASE_SCORE[action.id] + phaseBoost + entityBoost(action.id, context) + contextIssueBoost(action.id, context) + stateAdjustment;
}
function comparePlan(left, right) {
  if (left.score !== right.score) return right.score - left.score;
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}
function rankTableOperations(context) {
  return TABLE_ACTION_DEFINITIONS.map((action) => {
    const gate = availabilityFor(action, context);
    const steps = buildSteps(action.id, context, gate.fallback);
    if (steps.length < 1 || steps.length > 2) {
      throw new Error(`${action.id} must have a one- or two-interaction route.`);
    }
    if (steps.some((step) => !isSafeText(step.id, 192) || !isSafeText(step.label, 256))) {
      throw new Error(`${action.id} contains an inaccessible or malformed route step.`);
    }
    return {
      ...action,
      state: gate.state,
      executionMode: gate.executionMode,
      reason: gate.reason,
      score: scoreFor(action, context, gate.state),
      deliberateInteractions: steps.length,
      steps
    };
  }).sort(comparePlan);
}
function validateTableActionDefinitions(definitions = TABLE_ACTION_DEFINITIONS) {
  if (definitions.length !== TABLE_ACTION_IDS.length) {
    throw new Error("Table action definitions must cover every table action ID exactly once.");
  }
  const ids = /* @__PURE__ */ new Set();
  const keyboardLabels = /* @__PURE__ */ new Set();
  for (const action of definitions) {
    if (!TABLE_ACTION_IDS.includes(action.id)) throw new Error(`Unknown table action ID: ${action.id}.`);
    if (ids.has(action.id)) throw new Error(`Duplicate table action ID: ${action.id}.`);
    if (!isSafeText(action.title, 128) || !isSafeText(action.keyboardLabel, 128) || !isSafeText(action.description, 512)) {
      throw new Error(`${action.id} must have non-empty, keyboard-readable labels and description.`);
    }
    if (keyboardLabels.has(action.keyboardLabel)) {
      throw new Error(`Duplicate keyboard label: ${action.keyboardLabel}.`);
    }
    if (action.mutates !== (action.receiptExpectation === "exactly-one")) {
      throw new Error(`${action.id} has an inconsistent mutation receipt policy.`);
    }
    ids.add(action.id);
    keyboardLabels.add(action.keyboardLabel);
  }
}
validateTableActionDefinitions();

// src/workflow-ui.ts
var import_obsidian2 = require("obsidian");
var EvidencePreviewModal = class extends import_obsidian2.Modal {
  constructor(app, text, onDismiss) {
    super(app);
    this.text = text;
    this.onDismiss = onDismiss;
    registerModalFocusTrap(this);
    this.opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }
  bodyEl = null;
  statusEl = null;
  opener;
  onOpen() {
    this.modalEl.addClass("vc-control-workflow-modal");
    this.titleEl.setText("Played-session evidence \xB7 DM preview");
    this.titleEl.id = `vcg-evidence-preview-${crypto.randomUUID()}`;
    this.modalEl.setAttr("aria-labelledby", this.titleEl.id);
    this.contentEl.createEl("p", { text: "Read-only originating evidence. Nothing was sent, written to canon, or submitted to a model." });
    this.bodyEl = this.contentEl.createEl("pre", { cls: "vc-control-player-text", text: this.text, attr: { tabindex: "0", "aria-label": "Played-session evidence snapshot" } });
    this.statusEl = this.contentEl.createEl("p", { attr: { role: "status", "aria-live": "polite" } });
    const close = this.contentEl.createEl("button", { text: "Close preview" });
    close.type = "button";
    close.addEventListener("click", () => this.close());
  }
  invalidate() {
    this.bodyEl?.setText("This evidence snapshot is no longer current.");
    this.statusEl?.setText("A vault source changed. Close this preview and generate a fresh one.");
  }
  onClose() {
    this.onDismiss();
    this.contentEl.empty();
    restoreDurableFocus(this.opener, this.opener?.dataset.vcFocus ?? null, this.modalEl);
  }
};
var PlayerPreviewModal = class extends import_obsidian2.Modal {
  constructor(app, publicTitle, recipientContext, text, recheckText, onDismiss = () => void 0) {
    super(app);
    this.publicTitle = publicTitle;
    this.recipientContext = recipientContext;
    this.text = text;
    this.recheckText = recheckText;
    this.onDismiss = onDismiss;
    registerModalFocusTrap(this);
    this.opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }
  opener;
  closed = false;
  stale = false;
  bodyEl = null;
  statusEl = null;
  copyButton = null;
  onOpen() {
    this.modalEl.addClass("vc-control-workflow-modal", "vc-control-player-preview");
    this.titleEl.id = `vcg-player-preview-${crypto.randomUUID()}`;
    this.titleEl.setText(this.publicTitle);
    this.modalEl.setAttr("aria-labelledby", this.titleEl.id);
    this.contentEl.createEl("p", { cls: "vc-control-workflow-intro", text: this.recipientContext });
    this.contentEl.createEl("p", { text: "Only this preview is prepared for the whole party. Other Obsidian panes may contain DM material." });
    const body = this.contentEl.createEl("pre", {
      cls: "vc-control-player-text",
      text: this.text,
      attr: { tabindex: "0", "aria-label": "Reviewed player text" }
    });
    const status = this.contentEl.createEl("p", { attr: { role: "status", "aria-live": "polite" } });
    this.bodyEl = body;
    this.statusEl = status;
    const actions = this.contentEl.createDiv({ cls: "vc-control-confirm-actions" });
    const close = actions.createEl("button", { text: "Close preview" });
    close.type = "button";
    close.addEventListener("click", () => this.close());
    const copy = actions.createEl("button", { text: "Recheck and copy player text" });
    this.copyButton = copy;
    copy.type = "button";
    copy.addEventListener("click", async () => {
      if (copy.disabled || this.closed || this.stale) return;
      const ownerDocument = copy.ownerDocument;
      const hadCopyFocus = ownerDocument.activeElement === copy;
      let focusMoved = false;
      copy.disabled = true;
      const preserveNewFocus = () => {
        focusMoved = true;
      };
      ownerDocument.addEventListener("focusin", preserveNewFocus, true);
      ownerDocument.addEventListener("pointerdown", preserveNewFocus, true);
      ownerDocument.addEventListener("keydown", preserveNewFocus, true);
      ownerDocument.defaultView?.addEventListener("blur", preserveNewFocus);
      status.setText("Checking current release status\u2026");
      try {
        const text = await this.recheckText();
        if (this.closed || this.stale) return;
        await navigator.clipboard.writeText(text);
        if (this.closed || this.stale) return;
        status.setText("Reviewed player text copied. Nothing was sent.");
      } catch {
        if (!this.closed) this.invalidate();
      } finally {
        ownerDocument.removeEventListener("focusin", preserveNewFocus, true);
        ownerDocument.removeEventListener("pointerdown", preserveNewFocus, true);
        ownerDocument.removeEventListener("keydown", preserveNewFocus, true);
        ownerDocument.defaultView?.removeEventListener("blur", preserveNewFocus);
        if (!this.closed) {
          copy.disabled = this.stale;
          if (!this.stale && hadCopyFocus && !focusMoved && ownerDocument.activeElement === ownerDocument.body && this.modalEl.isConnected) {
            copy.focus({ preventScroll: true });
          }
        }
      }
    });
    window.setTimeout(() => {
      if (!this.closed) body.focus();
    }, 0);
  }
  invalidate() {
    if (this.closed) return;
    this.stale = true;
    this.bodyEl?.setText("This preview is no longer current.");
    this.bodyEl?.setAttr("aria-label", "Stale player preview");
    this.statusEl?.setText("Preview is stale. Copy blocked. Close it and generate a fresh preview from the operator workflow.");
    if (this.copyButton) this.copyButton.disabled = true;
  }
  onClose() {
    this.closed = true;
    this.onDismiss?.();
    this.contentEl.empty();
    restoreDurableFocus(this.opener, this.opener?.dataset.vcFocus ?? null, this.modalEl);
  }
};
function restoreDurableFocus(opener, focusKey, closingModal) {
  window.setTimeout(() => {
    const active = document.activeElement;
    const activeModal = active instanceof HTMLElement ? active.closest(".modal") : null;
    if (activeModal?.isConnected && activeModal !== closingModal) return;
    const keyedTarget = focusKey ? [...document.querySelectorAll("[data-vc-focus]")].find(
      (element) => element.dataset.vcFocus === focusKey
    ) ?? null : null;
    const target = opener?.isConnected ? opener : keyedTarget;
    target?.focus({ preventScroll: true });
  }, 0);
}
var WorkflowFormModal = class extends import_obsidian2.Modal {
  constructor(app, heading, description, fields, submitLabel, onSubmit, onDismiss = () => void 0, focusOpener, draft, errorNoticeMessage, secondaryAction) {
    super(app);
    this.heading = heading;
    this.description = description;
    this.fields = fields;
    this.submitLabel = submitLabel;
    this.onSubmit = onSubmit;
    this.onDismiss = onDismiss;
    this.draft = draft;
    this.errorNoticeMessage = errorNoticeMessage;
    this.secondaryAction = secondaryAction;
    registerModalFocusTrap(this);
    this.opener = focusOpener === void 0 ? document.activeElement instanceof HTMLElement ? document.activeElement : null : focusOpener;
    this.openerFocusKey = this.opener?.dataset.vcFocus ?? null;
    this.recoveryPending = draft?.recovery !== void 0;
    for (const field of fields) this.values[field.id] = field.value ?? (field.type === "toggle" ? false : "");
  }
  closed = false;
  opener;
  openerFocusKey;
  values = {};
  controls = /* @__PURE__ */ new Map();
  submitting = false;
  errorEl = null;
  errorId = "";
  submitButton = null;
  recoveryPending;
  draftStatus = null;
  discardButton = null;
  onOpen() {
    if (this.closed) return;
    this.contentEl.empty();
    this.controls.clear();
    this.modalEl.addClass("vc-control-workflow-modal");
    const titleId = `vcg-workflow-title-${crypto.randomUUID()}`;
    const descriptionId = `vcg-workflow-description-${crypto.randomUUID()}`;
    const errorId = `vcg-workflow-error-${crypto.randomUUID()}`;
    this.errorId = errorId;
    this.titleEl.id = titleId;
    this.titleEl.setText(this.heading);
    this.contentEl.createEl("p", { cls: "vc-control-workflow-intro", text: this.description, attr: { id: descriptionId } });
    this.modalEl.setAttr("aria-labelledby", titleId);
    this.modalEl.setAttr("aria-describedby", `${descriptionId} ${errorId}`);
    this.errorEl = this.contentEl.createEl("p", {
      cls: "vc-control-workflow-error",
      attr: { id: errorId, role: "alert", "aria-live": "assertive", hidden: "" }
    });
    if (this.draft) {
      this.contentEl.createEl("p", { text: this.draft.description() });
      this.draftStatus = this.contentEl.createEl("p", { attr: { role: "status", "aria-live": "polite" } });
      if (this.recoveryPending && this.draft.recovery) {
        this.contentEl.createEl("pre", { text: JSON.stringify(this.draft.recovery.values, null, 2) });
        if (this.draft.recovery.blockedReason) this.showError(this.draft.recovery.blockedReason);
        const recover = this.contentEl.createEl("button", { text: "Recover unfinished capture" });
        recover.type = "button";
        recover.disabled = this.draft.recovery.blockedReason !== null;
        recover.addEventListener("click", () => {
          this.values = { ...this.draft.recovery.values };
          this.recoveryPending = false;
          this.onOpen();
        });
      }
      const discard = this.contentEl.createEl("button", { text: "Discard draft and start a new capture" });
      this.discardButton = discard;
      discard.type = "button";
      discard.addEventListener("click", async () => {
        discard.disabled = true;
        try {
          await this.draft.onDiscard();
          if (this.closed) return;
          this.recoveryPending = false;
          this.values = Object.fromEntries(this.fields.map((field) => [field.id, field.value ?? (field.type === "toggle" ? false : "")]));
          this.onOpen();
        } catch (error) {
          if (this.closed) return;
          this.showError(error instanceof Error ? error.message : String(error));
          discard.disabled = false;
        }
      });
    }
    for (const field of this.fields) {
      const setting = new import_obsidian2.Setting(this.contentEl).setName(`${field.label}${field.required ? " *" : ""}`);
      if (field.description) setting.setDesc(field.description);
      const fieldId = `vcg-field-${field.id}-${crypto.randomUUID()}`;
      const labelId = `${fieldId}-label`;
      setting.nameEl.id = labelId;
      const describeControl = (control) => {
        control.id = fieldId;
        this.controls.set(field.id, control);
        control.setAttr("aria-labelledby", labelId);
        if ((field.type === "text" || field.type === "textarea") && field.readOnly) control.setAttr("readonly", "");
        if (field.required) control.setAttr("aria-required", "true");
        if (field.description) {
          const descriptionElement = setting.descEl;
          descriptionElement.id = `${fieldId}-description`;
          control.setAttr("aria-describedby", descriptionElement.id);
        }
      };
      if (field.type === "text") {
        setting.addText((component) => {
          describeControl(component.inputEl);
          component.setValue(String(this.values[field.id] ?? ""));
          if (field.placeholder) component.setPlaceholder(field.placeholder);
          component.onChange((value) => {
            this.updateValue(field, value);
          });
        });
      } else if (field.type === "textarea") {
        setting.addTextArea((component) => {
          describeControl(component.inputEl);
          component.setValue(String(this.values[field.id] ?? ""));
          if (field.placeholder) component.setPlaceholder(field.placeholder);
          component.onChange((value) => {
            this.updateValue(field, value);
          });
        });
      } else if (field.type === "select") {
        setting.addDropdown((component) => {
          describeControl(component.selectEl);
          component.addOptions({ ...field.options });
          component.setValue(String(this.values[field.id] ?? ""));
          component.onChange((value) => {
            this.updateValue(field, value);
          });
        });
      } else {
        setting.addToggle((component) => {
          describeControl(component.toggleEl);
          component.setValue(Boolean(this.values[field.id])).onChange((value) => {
            this.updateValue(field, value);
          });
        });
      }
    }
    const actions = this.contentEl.createDiv({ cls: "vc-control-confirm-actions" });
    const cancel = actions.createEl("button", { text: this.draft ? "Close and keep draft" : "Cancel" });
    cancel.type = "button";
    cancel.addEventListener("click", () => this.close());
    if (this.secondaryAction) {
      const secondary = actions.createEl("button", { text: this.secondaryAction.label });
      secondary.type = "button";
      secondary.addEventListener("click", () => void this.submit(true));
    }
    this.submitButton = actions.createEl("button", { cls: "mod-cta", text: this.submitLabel });
    this.submitButton.type = "button";
    this.submitButton.addEventListener("click", () => void this.submit());
    this.refreshDraftState();
    window.setTimeout(() => {
      if (!this.closed) this.modalEl.querySelector(this.recoveryPending ? "button:not([disabled])" : "input:not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled])")?.focus();
    }, 0);
  }
  onClose() {
    this.closed = true;
    const opener = this.opener;
    const focusKey = this.openerFocusKey;
    this.onDismiss();
    this.controls.clear();
    this.errorEl = null;
    this.errorId = "";
    this.submitButton = null;
    this.draftStatus = null;
    this.discardButton = null;
    this.contentEl.empty();
    restoreDurableFocus(opener, focusKey, this.modalEl);
  }
  async submit(secondary = false) {
    if (this.closed || this.submitting || this.recoveryPending) return;
    if (secondary && !this.secondaryAction) return;
    const missing = secondary ? [] : this.fields.filter((field) => this.isMissing(field));
    if (missing.length > 0) {
      const message = `Required: ${missing.map((field) => field.label).join(", ")}.`;
      for (const field of missing) this.markInvalid(field.id);
      this.showError(message);
      this.controls.get(missing[0]?.id ?? "")?.focus();
      new import_obsidian2.Notice(message);
      return;
    }
    this.submitting = true;
    if (this.submitButton) this.submitButton.disabled = true;
    this.refreshDraftState();
    try {
      if (secondary) await this.secondaryAction.onSubmit();
      else await this.onSubmit({ ...this.values });
      if (this.closed) return;
      this.close();
    } catch (error) {
      if (this.closed) return;
      const message = error instanceof Error ? error.message : String(error);
      this.showError(message);
      if (this.errorEl?.isConnected) {
        this.errorEl.tabIndex = -1;
        this.errorEl.focus({ preventScroll: true });
      }
      new import_obsidian2.Notice(this.errorNoticeMessage ?? `Control Plane: ${message}`, 1e4);
    } finally {
      this.submitting = false;
      if (this.submitButton) this.submitButton.disabled = false;
      this.refreshDraftState();
    }
  }
  showError(message) {
    if (!this.errorEl) return;
    this.errorEl.removeAttribute("hidden");
    this.errorEl.setText(message);
  }
  updateValue(field, value) {
    if (this.closed) return;
    if ((field.type === "text" || field.type === "textarea") && field.readOnly) return;
    if (this.recoveryPending || this.draft?.frozen()) return;
    this.values[field.id] = value;
    if (!this.isMissing(field)) this.clearInvalid(field.id);
    if (this.draft) {
      this.draftStatus?.setText("Saving local unfinished capture\u2026");
      void this.draft.onChange({ ...this.values }).then(() => {
        if (this.closed) return;
        this.draftStatus?.setText("Unfinished capture saved locally. Close keeps it; reopening requires explicit recovery.");
      }).catch((error) => {
        if (this.closed) return;
        const message = `Draft was not saved: ${error instanceof Error ? error.message : String(error)}`;
        this.showError(message);
        new import_obsidian2.Notice(message, 1e4);
      });
    }
  }
  refreshDraftState() {
    if (!this.draft) return;
    const frozen = this.draft.frozen();
    if (this.discardButton) this.discardButton.disabled = this.submitting;
    for (const control of this.controls.values()) {
      if (this.recoveryPending || frozen || this.submitting) control.setAttr("disabled", "");
      else control.removeAttribute("disabled");
    }
    if (this.submitButton) {
      this.submitButton.disabled = this.recoveryPending || this.submitting;
      this.submitButton.setText(frozen ? "Retry unchanged capture" : this.submitLabel);
    }
    if (frozen && !this.recoveryPending) this.draftStatus?.setText("This capture was attempted. Values are locked so Retry reuses the same event. Discard explicitly starts a different event.");
  }
  isMissing(field) {
    if (!field.required) return false;
    const value = this.values[field.id];
    return typeof value === "boolean" ? !value : typeof value !== "string" || !value.trim();
  }
  markInvalid(fieldId) {
    const control = this.controls.get(fieldId);
    if (!control) return;
    control.setAttr("aria-invalid", "true");
    const descriptions = new Set((control.getAttr("aria-describedby") ?? "").split(/\s+/).filter(Boolean));
    descriptions.add(this.errorId);
    control.setAttr("aria-describedby", [...descriptions].join(" "));
  }
  clearInvalid(fieldId) {
    const control = this.controls.get(fieldId);
    if (!control || control.getAttr("aria-invalid") !== "true") return;
    control.removeAttribute("aria-invalid");
    const descriptions = (control.getAttr("aria-describedby") ?? "").split(/\s+/).filter((id) => id && id !== this.errorId);
    if (descriptions.length > 0) control.setAttr("aria-describedby", descriptions.join(" "));
    else control.removeAttribute("aria-describedby");
    const remaining = this.fields.filter((field) => this.controls.get(field.id)?.getAttr("aria-invalid") === "true");
    if (remaining.length > 0) {
      this.showError(`Required: ${remaining.map((field) => field.label).join(", ")}.`);
      return;
    }
    this.errorEl?.setAttr("hidden", "");
    this.errorEl?.setText("");
  }
};
var ProposalReviewModal = class extends import_obsidian2.Modal {
  constructor(app, proposal, onExecute, onDismiss = () => void 0, focusOpener) {
    super(app);
    this.proposal = proposal;
    this.onExecute = onExecute;
    this.onDismiss = onDismiss;
    registerModalFocusTrap(this);
    this.opener = focusOpener === void 0 ? document.activeElement instanceof HTMLElement ? document.activeElement : null : focusOpener;
    this.openerFocusKey = this.opener?.dataset.vcFocus ?? null;
  }
  opener;
  openerFocusKey;
  submitted = false;
  closed = false;
  previewSnapshot = "";
  errorEl = null;
  statusEl = null;
  baselineElements = /* @__PURE__ */ new Map();
  evidenceBaselineElements = /* @__PURE__ */ new Map();
  onOpen() {
    this.closed = false;
    validateProposal(this.proposal);
    this.modalEl.addClass("vc-control-proposal-modal");
    const titleId = `vcg-proposal-title-${crypto.randomUUID()}`;
    const descriptionId = `vcg-proposal-description-${crypto.randomUUID()}`;
    const errorId = `vcg-proposal-error-${crypto.randomUUID()}`;
    this.titleEl.id = titleId;
    this.titleEl.setText(`Review: ${this.proposal.title}`);
    const policy = this.contentEl.createDiv({ cls: "vc-control-proposal-policy" });
    policy.id = descriptionId;
    this.modalEl.setAttr("aria-labelledby", titleId);
    this.modalEl.setAttr("aria-describedby", `${descriptionId} ${errorId}`);
    policy.createEl("strong", { text: "PROPOSE \u2192 HUMAN REVIEW \u2192 EXECUTE" });
    policy.createEl("p", { text: this.proposal.summary });
    policy.createEl("p", {
      text: this.proposal.canonImpact === "candidate-only" ? "This creates or appends candidates only. It does not promote canon." : "This operation does not change canonical owners."
    });
    this.errorEl = this.contentEl.createEl("p", {
      cls: "vc-control-workflow-error",
      attr: { id: errorId, role: "alert", "aria-live": "assertive", hidden: "" }
    });
    this.statusEl = this.contentEl.createEl("p", {
      cls: "vc-control-proposal-status",
      text: "Capturing reviewed target and evidence baselines\u2026",
      attr: { role: "status", "aria-live": "polite", "aria-atomic": "true" }
    });
    const evidenceSources = this.proposal.evidenceSources ?? [];
    if (evidenceSources.length > 0) {
      const evidence = this.contentEl.createEl("section", { cls: "vc-control-proposal-evidence" });
      evidence.createEl("h3", { text: "Evidence read set" });
      evidence.createEl("p", {
        text: "Each source must remain the same existing file from review through execution."
      });
      const evidenceList = evidence.createEl("ul");
      for (const source of evidenceSources) {
        const item = evidenceList.createEl("li");
        item.createEl("code", { text: source.path });
        const baseline = item.createEl("p", {
          text: `Expected SHA-256 ${source.contentHash.slice(0, 16)}\u2026; capturing file baseline\u2026`
        });
        this.evidenceBaselineElements.set(source.path, baseline);
      }
    }
    const list = this.contentEl.createEl("ol", { cls: "vc-control-proposal-list" });
    for (const operation of this.proposal.operations) {
      const item = list.createEl("li");
      const details = item.createEl("details");
      const summary = details.createEl("summary");
      summary.createEl("code", { text: operation.kind.toUpperCase() });
      summary.createSpan({ text: operation.path });
      const target = this.app.vault.getAbstractFileByPath(operation.path);
      const observed = target instanceof import_obsidian2.TFile ? "existing file" : target instanceof import_obsidian2.TFolder ? "folder (blocked)" : "missing";
      details.createEl("p", { text: `Precondition: ${operationTargetPrecondition(operation)}` });
      const baseline = details.createEl("p", { text: `Reviewed baseline: capturing ${observed}\u2026` });
      this.baselineElements.set(operation.path, baseline);
      if (operation.kind === "append" && operation.initialContents !== void 0) {
        details.createEl("h4", { text: "Initializer used only if the target is missing" });
        details.createEl("pre", {
          text: operation.initialContents,
          attr: { tabindex: "0", "aria-label": `Initializer for ${operation.path}` }
        });
      }
      details.createEl("h4", { text: operation.kind === "create" ? "New file" : "Append" });
      details.createEl("pre", {
        text: operation.contents,
        attr: { tabindex: "0", "aria-label": `Proposed contents for ${operation.path}` }
      });
    }
    const actions = this.contentEl.createDiv({ cls: "vc-control-confirm-actions" });
    const cancel = actions.createEl("button", { text: "Cancel" });
    cancel.type = "button";
    cancel.addEventListener("click", () => this.close());
    const execute = actions.createEl("button", { cls: "mod-cta", text: "Execute reviewed proposal" });
    execute.type = "button";
    execute.disabled = true;
    execute.setAttr("aria-busy", "true");
    execute.setAttr("aria-describedby", errorId);
    execute.addEventListener("click", () => void this.execute(execute));
    window.setTimeout(() => {
      if (!this.closed) cancel.focus();
    }, 0);
    void this.captureBaselines(execute);
  }
  onClose() {
    const opener = this.opener;
    const focusKey = this.openerFocusKey;
    this.closed = true;
    this.onDismiss();
    this.errorEl = null;
    this.statusEl = null;
    this.baselineElements.clear();
    this.evidenceBaselineElements.clear();
    this.contentEl.empty();
    restoreDurableFocus(opener, focusKey, this.modalEl);
  }
  async execute(button) {
    if (this.closed || this.submitted) return;
    this.submitted = true;
    button.disabled = true;
    try {
      if (!this.previewSnapshot) throw new Error("Reviewed target baselines are not ready.");
      const reviewed = JSON.parse(this.previewSnapshot);
      validateReviewedProposal(reviewed);
      await this.onExecute(reviewed);
      if (this.closed) return;
      this.close();
    } catch (error) {
      if (this.closed) return;
      this.submitted = false;
      button.disabled = false;
      const message = error instanceof Error ? error.message : String(error);
      this.errorEl?.removeAttribute("hidden");
      this.errorEl?.setText(message);
      if (this.errorEl?.isConnected) {
        this.errorEl.tabIndex = -1;
        this.errorEl.focus({ preventScroll: true });
      }
      new import_obsidian2.Notice(`Control Plane transaction failed: ${message}`, 12e3);
    }
  }
  async captureBaselines(button) {
    try {
      const capture = async (path) => {
        const target = this.app.vault.getAbstractFileByPath(path);
        if (target instanceof import_obsidian2.TFolder) return buildTargetBaseline(path, "folder", null, null, null);
        if (!(target instanceof import_obsidian2.TFile)) return buildTargetBaseline(path, "missing", null, null, null);
        const contents = await this.app.vault.read(target);
        return buildTargetBaseline(path, "file", contents, target.stat.mtime, target.stat.size);
      };
      const [targetBaselines, evidenceBaselines] = await Promise.all([
        Promise.all(this.proposal.operations.map((operation) => capture(operation.path))),
        Promise.all((this.proposal.evidenceSources ?? []).map((source) => capture(source.path)))
      ]);
      const reviewed = { ...this.proposal, targetBaselines, evidenceBaselines };
      validateReviewedProposal(reviewed);
      if (this.closed) return;
      for (const baseline of targetBaselines) {
        const element = this.baselineElements.get(baseline.path);
        if (!element) continue;
        const summary = baseline.kind === "file" ? `file \xB7 SHA-256 ${baseline.contentHash?.slice(0, 16)}\u2026 \xB7 ${baseline.size} bytes \xB7 mtime ${new Date(
          baseline.mtime ?? 0
        ).toISOString()}` : baseline.kind;
        element.setText(`Reviewed baseline: ${summary}.`);
      }
      for (const baseline of evidenceBaselines) {
        const element = this.evidenceBaselineElements.get(baseline.path);
        if (!element) continue;
        element.setText(
          `Reviewed evidence: file \xB7 SHA-256 ${baseline.contentHash?.slice(0, 16)}\u2026 \xB7 ${baseline.size} bytes \xB7 mtime ${new Date(
            baseline.mtime ?? 0
          ).toISOString()}.`
        );
      }
      this.previewSnapshot = JSON.stringify(reviewed);
      button.disabled = false;
      button.setAttr("aria-busy", "false");
      this.statusEl?.setText("Review ready. Target and evidence baselines are captured.");
    } catch (error) {
      if (this.closed) return;
      const message = error instanceof Error ? error.message : String(error);
      this.errorEl?.removeAttribute("hidden");
      this.errorEl?.setText(`Target or evidence baseline capture failed: ${message}`);
      if (this.errorEl?.isConnected) {
        this.errorEl.tabIndex = -1;
        this.errorEl.focus({ preventScroll: true });
      }
      this.statusEl?.setText("Review blocked because baseline capture failed.");
      button.disabled = true;
      button.setAttr("aria-busy", "false");
    }
  }
};

// src/ui-contract.ts
var STARTUP_SURFACES = ["control-plane", "none"];
function normalizeStartupSurface(value) {
  return typeof value === "string" && STARTUP_SURFACES.includes(value) ? value : "control-plane";
}
function shouldGroupRouteActions(actionCount) {
  return Number.isInteger(actionCount) && actionCount > 8;
}
function groupRouteActions(actions) {
  const buckets = /* @__PURE__ */ new Map();
  for (const action of actions) {
    const bucket = buckets.get(action.group);
    if (bucket) bucket.push(action);
    else buckets.set(action.group, [action]);
  }
  return [...buckets].map(([group, groupedActions]) => ({ group, actions: groupedActions }));
}
function escapeSurface(contextOpen, moreOpen) {
  if (contextOpen) return "context";
  if (moreOpen) return "more";
  return null;
}
function stableDomIdToken(value) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}
var AD_STATBLOCK_TITLE = /^\s*title\s*:\s*(.*?)\s*$/i;
function parseAdStatblock(source) {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const firstLine = lines[0] ?? "";
  const titleMatch = firstLine.match(AD_STATBLOCK_TITLE);
  const title = (titleMatch?.[1] ?? "").trim().slice(0, 160) || "Statblock";
  return {
    title,
    markdown: (titleMatch ? lines.slice(1) : lines).join("\n").trim()
  };
}
function sanitizeAdStatblockMarkdown(markdown) {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  let fence = null;
  const safeLines = lines.map((rawLine) => {
    const line = rawLine.replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/!\[\[/g, "[[");
    const marker = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (fence) {
      const isClose = marker?.[1]?.[0] === fence.character && marker[1].length >= fence.length;
      if (isClose) fence = null;
      return `    ${line}`;
    }
    if (marker?.[1]) {
      fence = { character: marker[1][0], length: marker[1].length };
      return `    ${line}`;
    }
    return line.replace(/`([=$])([^`\n]*)`/g, "`\\$1$2`").replace(/\b(BUTTON|INPUT|VIEW)\[/gi, "$1\u2060[");
  });
  return safeLines.join("\n");
}
var ENTITY_SEARCH_DEBOUNCE_MS = 180;

// src/main.ts
var VIEW_TYPE = "veiled-chicago-control-plane";
var CURRENT_STATE_PATH = VAULT_PATHS.currentState;
var CURRENT_LEADS_PATH = VAULT_PATHS.currentLeads;
var APPROVED_AUDIO_EXTENSIONS = /* @__PURE__ */ new Set(["aac", "flac", "m4a", "mp3", "ogg", "wav", "webm"]);
var EVIDENCE_LEDGER_ACTIONS = /* @__PURE__ */ new Set([
  "capture-table-fact",
  "capture-selection-evidence",
  "capture-open-question",
  "capture-ruling",
  "queue-canon-proposal",
  "review-evidence",
  "record-table-state",
  "report-integration-failure"
]);
var SESSION_LIFECYCLE_ACTIONS = /* @__PURE__ */ new Set([
  "prepare-session",
  "run-session-preflight",
  "start-session",
  "pause-session",
  "resume-active-session",
  "end-session"
]);
var TABLE_OPERATION_ACTIONS = /* @__PURE__ */ new Set([
  "open-table-operations",
  "record-table-state",
  "queue-audio",
  "reveal-reviewed-handout",
  "report-integration-failure"
]);
var VC4_GENERATOR = { id: "veiled-chicago-control-plane", version: "4.0.0" };
var PLAYER_EXPORT_SCRIPT = "9-System/Automation/scripts/session_operations.py";
var PLAYER_EXPORT_ROOT = ".tmp/player-safe-exports";
var AI_POLICY_PATH = "9-System/Docs/Vault Operations/AI Context and Tool Policy.md";
var MAX_SELECTION_AGE_MS = 365 * 24 * 60 * 60 * 1e3;
var MAX_REVIEW_AGE_MS = 365 * 24 * 60 * 60 * 1e3;
function captureEvidenceContext(type, values) {
  if (type === "table-fact") {
    const status = stringValue(values, "attendance");
    if (status === "none") {
      if (stringValue(values, "participant").trim() || stringValue(values, "observationSource").trim()) throw new Error("Choose an attendance status to retain the participant and observation source, or clear those attendance fields.");
      return void 0;
    }
    return validateEvidenceContext({ kind: "attendance", status, participant: stringValue(values, "participant"), observationSource: stringValue(values, "observationSource") }, type);
  }
  if (type === "ruling") return validateEvidenceContext({ kind: "ruling", scope: stringValue(values, "scope"), expiry: stringValue(values, "expiry"), citedSource: stringValue(values, "citedSource"), laterReview: stringValue(values, "laterReview") }, type);
  return void 0;
}
var DEFAULT_SETTINGS = {
  automationEnabled: false,
  pythonExecutable: "",
  evidenceLedgerEnabled: true,
  sessionLifecycleEnabled: true,
  tableOperationsEnabled: true,
  worldStatePropagationEnabled: false,
  aiWorkbenchEnabled: false,
  mapIntegrationEnabled: true,
  audioIntegrationEnabled: true,
  handoffExportEnabled: true,
  autoProfiles: true,
  openNotesInNewTab: true,
  confirmScriptActions: true,
  mapUrl: "http://127.0.0.1:5173/",
  scriptTimeoutSeconds: 45,
  maxOutputCharacters: 12e3,
  activeSessionRoom: null,
  activeSessionName: null,
  activeContextProfile: "session-live",
  activeRoute: "home",
  startupSurface: "control-plane",
  favoriteActionIds: [],
  recentActions: [],
  recentRuns: [],
  recentTransactions: [],
  captureDrafts: [],
  proposalReplayIds: []
};
function asRecord(value) {
  return value && typeof value === "object" ? value : {};
}
function isValidPythonExecutable(value) {
  return value === "" || value.length <= 4096 && (0, import_node_path.isAbsolute)(value) && !/[\r\n\0]/u.test(value);
}
function selectedPythonExecutable(configured) {
  const value = configured?.trim() ?? "";
  if (value) {
    if (!isValidPythonExecutable(value) || !(0, import_node_fs.existsSync)(value)) {
      throw new Error("The configured Python executable is unavailable. Review the absolute path in Control Plane settings.");
    }
    return value;
  }
  return process.env.PYTHON_BIN || ((0, import_node_fs.existsSync)("/opt/homebrew/bin/python3") ? "/opt/homebrew/bin/python3" : "python3");
}
function wikilinkTarget(value) {
  if (typeof value !== "string") return null;
  const match = value.match(/\[\[([^|\]#]+)(?:#[^|\]]*)?(?:\|[^\]]*)?\]\]/);
  return match?.[1]?.trim() || null;
}
function wikilinkLabel(value) {
  if (typeof value !== "string") return null;
  const match = value.match(/\[\[[^\]]+\|([^\]]+)\]\]/);
  if (match?.[1]) return match[1].trim();
  return wikilinkTarget(value)?.split("/").pop() ?? null;
}
function normalizeDeployment(value) {
  if (typeof value !== "string" || !value.trim()) return "UNDECLARED";
  return value.trim().replace(/[-_]+/g, " ").toUpperCase();
}
function openExternalUrl(raw) {
  window.open(raw, "_blank", "noopener,noreferrer");
}
function attributeToken(value) {
  if (typeof value !== "string") return null;
  const token = value.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
  return token || null;
}
function setFieldValidation(input, error, valid, message) {
  input.setAttr("aria-invalid", String(!valid));
  input.toggleClass("is-invalid", !valid);
  error.hidden = valid;
  error.setText(valid ? "" : message);
}
function isRunRecord(value) {
  const record = asRecord(value);
  return typeof record.actionId === "string" && ACTION_BY_ID.has(record.actionId) && typeof record.title === "string" && typeof record.ok === "boolean" && isCanonicalIsoTimestamp(record.timestamp) && typeof record.durationMs === "number" && Number.isFinite(record.durationMs) && record.durationMs >= 0 && typeof record.output === "string";
}
function isTransactionRecord(value) {
  const record = asRecord(value);
  return typeof record.id === "string" && typeof record.title === "string" && typeof record.ok === "boolean" && isCanonicalIsoTimestamp(record.timestamp) && typeof record.operationCount === "number" && Number.isInteger(record.operationCount) && record.operationCount >= 0 && typeof record.summary === "string";
}
function isContextProfileId(value) {
  return typeof value === "string" && CONTEXT_PROFILES.some((profile) => profile.id === value);
}
function stringValue(values, id) {
  const value = values[id];
  return typeof value === "string" ? value : "";
}
function frontmatterField(contents, key) {
  const block = contents.match(/^---\n([\s\S]*?)\n---(?:\n|$)/u)?.[1];
  if (!block || !/^[A-Za-z0-9_-]+$/u.test(key)) return null;
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = block.match(new RegExp(`^${escaped}:\\s*(?:"([^"]*)"|'([^']*)'|(.+?))\\s*$`, "mu"));
  return match ? (match[1] ?? match[2] ?? match[3] ?? "").trim() : null;
}
function lifecycleSessionId(displayName) {
  const slug = displayName.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (!slug || slug.length > 191) throw new Error(`Could not derive a stable lifecycle ID from ${displayName}.`);
  return slug;
}
function commaSeparatedValues(value) {
  return [...new Set(value.split(",").map((item) => item.trim()).filter(Boolean))].sort(
    (left, right) => left.localeCompare(right)
  );
}
function exactFullReplacementDiff(currentValue, proposedValue) {
  if (currentValue === proposedValue) throw new Error("The proposed value is byte-identical to the current value.");
  return JSON.stringify(
    {
      format: "vc4-exact-full-replacement-v1",
      currentSha256: sha256Hex(currentValue),
      proposedSha256: sha256Hex(proposedValue),
      currentValue,
      proposedValue
    },
    null,
    2
  );
}
function strictFrontmatterTrue(value) {
  return value === true;
}
function isFinalReviewStatus(value) {
  return value === "approved" || value === "rejected" || value === "conflicted" || value === "stale" || value === "superseded";
}
function isProposalClaimClass(value) {
  return value === "observed" || value === "confirmed" || value === "inferred-consequence" || value === "operational";
}
function isEventStatus(value) {
  return value === "confirmed" || value === "contested" || value === "unknown";
}
function isAudience(value) {
  return value === "dm" || value === "players" || value === "both";
}
function isEditableEventTarget(target) {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest('input, textarea, select, [contenteditable="true"]'));
}
function successfulActionReceipt(action) {
  switch (action.kind) {
    case "script":
      return { label: "SUCCESS", announcement: "completed" };
    case "command":
    case "integration":
    case "external":
      return { label: "DISPATCHED", announcement: "adapter dispatched" };
    default:
      return { label: "OPENED", announcement: "opened" };
  }
}
var ConfirmActionModal = class extends import_obsidian3.Modal {
  constructor(app, message, onConfirm, onDismiss) {
    super(app);
    this.message = message;
    this.onConfirm = onConfirm;
    this.onDismiss = onDismiss;
    registerModalFocusTrap(this);
  }
  confirmed = false;
  opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  openerFocusKey = this.opener?.dataset.vcFocus ?? null;
  onOpen() {
    this.modalEl.addClass("vc-control-confirm-modal");
    const titleId = `vcg-confirm-title-${crypto.randomUUID()}`;
    const descriptionId = `vcg-confirm-description-${crypto.randomUUID()}`;
    this.titleEl.id = titleId;
    this.titleEl.setText("Confirm local action");
    this.contentEl.createEl("p", { text: this.message, attr: { id: descriptionId } });
    this.modalEl.setAttr("aria-labelledby", titleId);
    this.modalEl.setAttr("aria-describedby", descriptionId);
    this.contentEl.createEl("p", {
      cls: "vc-control-confirm-note",
      text: "Only the named allowlisted action will run. No note content can supply a shell command."
    });
    const footer = this.contentEl.createDiv({ cls: "vc-control-confirm-actions" });
    const cancel = footer.createEl("button", { text: "Cancel" });
    cancel.type = "button";
    cancel.addEventListener("click", () => this.close());
    const confirm = footer.createEl("button", { cls: "mod-cta", text: "Run action" });
    confirm.type = "button";
    confirm.addEventListener("click", () => {
      this.confirmed = true;
      this.close();
      this.onConfirm();
    });
    window.setTimeout(() => cancel.focus(), 0);
  }
  onClose() {
    const opener = this.opener;
    const focusKey = this.openerFocusKey;
    this.onDismiss(this.confirmed);
    this.contentEl.empty();
    window.setTimeout(() => {
      const active = document.activeElement;
      const activeModal = active instanceof HTMLElement ? active.closest(".modal") : null;
      if (activeModal?.isConnected && activeModal !== this.modalEl) return;
      const keyedTarget = focusKey ? [...document.querySelectorAll("[data-vc-focus]")].find(
        (element) => element.dataset.vcFocus === focusKey
      ) ?? null : null;
      const target = opener?.isConnected ? opener : keyedTarget;
      target?.focus({ preventScroll: true });
    }, 0);
  }
};
var SessionRoomSuggestModal = class extends import_obsidian3.FuzzySuggestModal {
  constructor(app, choices, currentRoomPath, onChoose, onDismiss) {
    super(app);
    this.choices = choices;
    this.currentRoomPath = currentRoomPath;
    this.onChoose = onChoose;
    this.onDismiss = onDismiss;
    this.setPlaceholder("Choose your active session room\u2026");
    this.setInstructions([
      { command: "\u2191\u2193", purpose: "navigate" },
      { command: "\u21B5", purpose: "use this room" },
      { command: "esc", purpose: "cancel without changing room" }
    ]);
  }
  onOpen() {
    super.onOpen();
    this.modalEl.addClass("vc-control-session-room-modal");
    this.inputEl.setAttr("aria-label", "Select an existing direct-child session folder");
    const current = this.choices.find((choice) => choice.roomPath === this.currentRoomPath);
    const descriptionId = `vc-control-room-description-${crypto.randomUUID()}`;
    const description = this.modalEl.createEl("p", {
      cls: "vc-control-session-room-context",
      text: `${current ? `Current room: ${current.displayName}.` : "No active room selected."} Selecting a working folder leaves the declared next session and canon unchanged.`,
      attr: { id: descriptionId }
    });
    this.modalEl.prepend(description);
    this.inputEl.setAttr("aria-describedby", descriptionId);
  }
  getItems() {
    return [...this.choices];
  }
  getItemText(choice) {
    return `${choice.displayName} ${choice.roomPath}`;
  }
  renderSuggestion({ item: choice }, element) {
    element.createEl("strong", { text: choice.displayName });
    if (choice.roomPath === this.currentRoomPath) {
      element.createEl("span", { cls: "vc-control-session-room-current", text: "Current room" });
      element.setAttr("aria-current", "true");
    }
    element.createEl("small", { text: choice.roomPath });
  }
  onChooseItem(choice) {
    this.onChoose(choice);
  }
  onClose() {
    super.onClose();
    this.onDismiss();
  }
};
var ControlPlaneView = class extends import_obsidian3.ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.routeHistory = new RouteHistory(plugin.settings.activeRoute);
  }
  instanceId = crypto.randomUUID().slice(0, 8);
  routeHistory;
  liveRegion = null;
  contextTrigger = null;
  moreTrigger = null;
  contextOpen = false;
  moreOpen = false;
  entityQuery = "";
  entityType = "";
  entityStatus = "";
  entitySelectedPath = null;
  renderGeneration = 0;
  closed = false;
  entitySearchTimer = null;
  contextResizeObserver = null;
  handleKeydown = (event) => {
    if (event.key === "Tab" && this.contextOpen && this.trapContextFocus(event)) return;
    if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "k") {
      event.preventDefault();
      this.openCommandSearch(event.target instanceof HTMLElement ? event.target : null);
      return;
    }
    if (event.altKey && !event.metaKey && !event.ctrlKey && event.key === "ArrowLeft") {
      if (isEditableEventTarget(event.target)) return;
      event.preventDefault();
      const route = this.routeHistory.back();
      if (!route) return;
      void this.navigate(route, false);
      return;
    }
    if (event.altKey && !event.metaKey && !event.ctrlKey && event.key === "ArrowRight") {
      if (isEditableEventTarget(event.target)) return;
      event.preventDefault();
      const route = this.routeHistory.forward();
      if (!route) return;
      void this.navigate(route, false);
      return;
    }
    if (event.key === "Escape") {
      const surface = escapeSurface(this.contextOpen, this.moreOpen);
      if (surface === "context") {
        event.preventDefault();
        this.closeContext(true);
      } else if (surface === "more") {
        event.preventDefault();
        this.setMoreOpen(false, true);
      }
    }
  };
  getViewType() {
    return VIEW_TYPE;
  }
  getDisplayText() {
    return "Veiled Chicago Control Plane";
  }
  getIcon() {
    return "radar";
  }
  async onOpen() {
    this.closed = false;
    this.contentEl.addEventListener("keydown", this.handleKeydown);
    await this.render();
    if (this.closed) return;
    this.contextResizeObserver = new ResizeObserver(() => this.reconcileContextPresentation());
    this.contextResizeObserver.observe(this.contentEl);
  }
  async onClose() {
    this.closed = true;
    ++this.renderGeneration;
    this.contentEl.removeEventListener("keydown", this.handleKeydown);
    if (this.entitySearchTimer !== null) window.clearTimeout(this.entitySearchTimer);
    this.entitySearchTimer = null;
    this.contextResizeObserver?.disconnect();
    this.contextResizeObserver = null;
  }
  async render(announcement) {
    if (this.closed) return;
    if (this.entitySearchTimer !== null) window.clearTimeout(this.entitySearchTimer);
    this.entitySearchTimer = null;
    const generation = ++this.renderGeneration;
    const { contentEl } = this;
    const activeElement = document.activeElement;
    const focusKey = activeElement instanceof HTMLElement && contentEl.contains(activeElement) ? activeElement.dataset.vcFocus ?? null : null;
    const scrollTop = contentEl.scrollTop;
    const persistentLiveRegion = this.liveRegion ?? document.createElement("div");
    persistentLiveRegion.className = "vc-control-live-region";
    persistentLiveRegion.setAttribute("role", "status");
    persistentLiveRegion.setAttribute("aria-live", "polite");
    persistentLiveRegion.setAttribute("aria-atomic", "true");
    persistentLiveRegion.remove();
    this.liveRegion = persistentLiveRegion;
    if (this.routeHistory.current !== this.plugin.settings.activeRoute) {
      this.routeHistory.push(this.plugin.settings.activeRoute);
    }
    const live = await this.plugin.readLiveState();
    if (generation !== this.renderGeneration) return;
    contentEl.empty();
    contentEl.addClass("vc-control-plane");
    contentEl.setAttr("aria-label", "Veiled Chicago campaign control plane");
    const route = ROUTE_DEFINITIONS.find((candidate) => candidate.id === this.plugin.settings.activeRoute) ?? ROUTE_DEFINITIONS[0];
    if (!route) return;
    const shell = contentEl.createDiv({ cls: "vc-control-shell" });
    const mainId = `vc-control-route-main-${this.instanceId}`;
    const skip = shell.createEl("a", { cls: "vc-control-skip-link", text: "Skip to route content", href: `#${mainId}` });
    skip.dataset.vcFocus = "skip-link";
    skip.addEventListener("click", () => {
      window.setTimeout(() => this.focusRouteHeading(), 0);
    });
    const appHeader = shell.createEl("header", { cls: "vc-control-app-header" });
    const brand = appHeader.createDiv({ cls: "vc-control-brand" });
    brand.createEl("h1", { text: "Veiled Chicago" });
    brand.createEl("p", { text: "Local campaign control plane / observed state only" });
    const commandTrigger = appHeader.createEl("button", { cls: "vc-control-command-trigger" });
    commandTrigger.type = "button";
    commandTrigger.dataset.vcFocus = "command-search";
    const commandIcon = commandTrigger.createSpan();
    commandIcon.setAttr("aria-hidden", "true");
    (0, import_obsidian3.setIcon)(commandIcon, "search");
    commandTrigger.createSpan({ text: "Search actions" });
    commandTrigger.createEl("kbd", { text: import_obsidian3.Platform.isMacOS ? "\u2318 K" : "Ctrl K" });
    commandTrigger.addEventListener("click", () => this.openCommandSearch(commandTrigger));
    const grid = shell.createDiv({ cls: "vc-control-shell-grid" });
    this.renderRouteNavigation(grid, route.id);
    const main = grid.createEl("main", { cls: "vc-control-route-main", attr: { id: mainId } });
    const routeHeader = main.createEl("header", { cls: "vc-control-route-header" });
    const routeCopy = routeHeader.createDiv();
    routeCopy.createEl("h2", {
      text: route.label,
      attr: { id: `vc-control-route-heading-${this.instanceId}`, tabindex: "-1" }
    }).dataset.vcFocus = `route-heading-${route.id}`;
    routeCopy.createEl("p", { text: route.description });
    this.contextTrigger = routeHeader.createEl("button", { cls: "vc-control-context-toggle" });
    this.contextTrigger.type = "button";
    this.contextTrigger.dataset.vcFocus = "context-toggle";
    this.contextTrigger.setAttr("aria-label", "Open observed context");
    this.contextTrigger.setAttr("aria-expanded", String(this.contextOpen));
    this.contextTrigger.setAttr("aria-controls", `vc-control-context-${this.instanceId}`);
    const contextIcon = this.contextTrigger.createSpan();
    contextIcon.setAttr("aria-hidden", "true");
    (0, import_obsidian3.setIcon)(contextIcon, "panel-right-open");
    this.contextTrigger.addEventListener("click", () => this.openContext());
    this.renderRoute(main, route.id, live);
    this.renderContext(grid, live);
    this.renderBottomNavigation(shell, route.id);
    shell.appendChild(persistentLiveRegion);
    contentEl.scrollTop = scrollTop;
    if (focusKey) this.restoreFocus(focusKey);
    if (announcement) this.announce(announcement);
  }
  async navigateTo(section) {
    if (this.closed) return;
    if (section === "entity-navigator" && this.plugin.settings.activeRoute === "world" && (this.entityQuery || this.entityType || this.entityStatus || this.entitySelectedPath)) {
      await this.render();
      if (!this.closed) {
        const selected = `entity-${this.entitySelectedPath}`;
        const visible = [...this.contentEl.querySelectorAll("[data-vc-focus]")].some((element) => element.dataset.vcFocus === selected);
        this.restoreFocus(visible ? selected : "entity-search");
      }
      return;
    }
    if (section === "command-search") {
      const active = document.activeElement;
      const opener = active instanceof HTMLElement && this.contentEl.contains(active) ? active : this.contentEl.querySelector('[data-vc-focus="command-search"]') ?? this.contentEl.querySelector(`#vc-control-route-heading-${this.instanceId}`);
      this.openCommandSearch(opener);
      return;
    }
    const target = section === "entity-navigator" ? { route: "world", focusTarget: "entity-navigator" } : routeForLegacySection(section ?? this.plugin.settings.activeRoute);
    if (!target) return;
    await this.navigate(target.route, true, target.focusTarget);
  }
  announce(message) {
    const region = this.liveRegion;
    if (!region) return;
    region.setText("");
    window.setTimeout(() => {
      if (region.isConnected) region.setText(message);
    }, 0);
  }
  renderRouteNavigation(container, activeRoute) {
    const nav = container.createEl("nav", {
      cls: "vc-control-route-nav",
      attr: { "aria-label": "Control plane routes" }
    });
    const list = nav.createEl("ul", { cls: "vc-control-route-nav-list" });
    for (const route of ROUTE_DEFINITIONS) {
      const item = list.createEl("li");
      const button = item.createEl("button", { cls: "vc-control-route-nav-button" });
      button.type = "button";
      button.dataset.vcFocus = `route-${route.id}`;
      if (route.id === activeRoute) button.setAttr("aria-current", "page");
      const icon = button.createSpan({ cls: "vc-control-route-nav-icon" });
      icon.setAttr("aria-hidden", "true");
      (0, import_obsidian3.setIcon)(icon, route.icon);
      button.createSpan({ cls: "vc-control-route-nav-label", text: route.label });
      button.createSpan({
        cls: "vc-control-route-count",
        text: String(CONTROL_ACTIONS.filter((action) => action.route === route.id).length)
      });
      button.addEventListener("click", () => void this.navigate(route.id));
    }
  }
  renderBottomNavigation(container, activeRoute) {
    const nav = container.createEl("nav", {
      cls: "vc-control-bottom-nav",
      attr: { "aria-label": "Mobile control plane routes" }
    });
    const list = nav.createEl("ul", { cls: "vc-control-bottom-nav-list" });
    for (const route of ROUTE_DEFINITIONS.filter((candidate) => candidate.mobilePrimary)) {
      const item = list.createEl("li");
      const button = item.createEl("button");
      button.type = "button";
      button.dataset.vcFocus = `mobile-route-${route.id}`;
      if (route.id === activeRoute) button.setAttr("aria-current", "page");
      const icon = button.createSpan();
      icon.setAttr("aria-hidden", "true");
      (0, import_obsidian3.setIcon)(icon, route.icon);
      button.createSpan({ text: route.mobileLabel });
      button.addEventListener("click", () => void this.navigate(route.id));
    }
    const moreItem = list.createEl("li");
    const more = moreItem.createEl("button");
    this.moreTrigger = more;
    more.type = "button";
    more.dataset.vcFocus = "mobile-more";
    more.setAttr("aria-expanded", String(this.moreOpen));
    more.setAttr("aria-controls", `vc-control-more-${this.instanceId}`);
    if (activeRoute === "tools" || activeRoute === "system") more.setAttr("aria-current", "page");
    const moreIcon = more.createSpan();
    moreIcon.setAttr("aria-hidden", "true");
    (0, import_obsidian3.setIcon)(moreIcon, "ellipsis");
    more.createSpan({ text: "More" });
    more.addEventListener("click", () => this.setMoreOpen(!this.moreOpen, false));
    const panel = nav.createDiv({
      cls: `vc-control-more-panel${this.moreOpen ? " is-open" : ""}`,
      attr: {
        id: `vc-control-more-${this.instanceId}`,
        "data-open": String(this.moreOpen),
        "aria-hidden": String(!this.moreOpen),
        "aria-label": "Additional control plane routes",
        role: "region"
      }
    });
    for (const route of ROUTE_DEFINITIONS.filter((candidate) => !candidate.mobilePrimary)) {
      const button = panel.createEl("button", { text: route.label });
      button.type = "button";
      button.dataset.vcFocus = `more-route-${route.id}`;
      if (route.id === activeRoute) button.setAttr("aria-current", "page");
      button.addEventListener("click", () => void this.navigate(route.id));
    }
  }
  setMoreOpen(open, restoreFocus) {
    this.moreOpen = open;
    const panel = this.contentEl.querySelector(`#vc-control-more-${this.instanceId}`);
    panel?.toggleClass("is-open", open);
    panel?.setAttr("data-open", String(open));
    panel?.setAttr("aria-hidden", String(!open));
    this.moreTrigger?.setAttr("aria-expanded", String(open));
    if (restoreFocus) window.setTimeout(() => this.moreTrigger?.focus({ preventScroll: true }), 0);
  }
  renderRoute(container, route, live) {
    if (route === "home" || route === "session") this.renderActiveSessionRoom(container, live);
    switch (route) {
      case "home":
        this.renderLiveSummary(container, live);
        this.renderLiveEdgeRouter(container, live);
        this.renderFavorites(container);
        this.renderRecentActions(container, 5);
        this.renderRouteActions(container, route, /* @__PURE__ */ new Set([
          "open-latest-played",
          "open-current-state",
          "open-current-leads"
        ]));
        return;
      case "world":
        this.renderRouteActions(container, route);
        this.renderEntityNavigator(container);
        return;
      case "session":
        this.renderRouteActions(container, route, /* @__PURE__ */ new Set(["set-active-session-room"]));
        return;
      case "system":
        this.renderRouteActions(container, route);
        this.renderCapabilityInventory(container);
        this.renderContextPolicy(container);
        this.renderHealth(container);
        this.renderRecentActions(container, 20);
        this.renderTransactions(container);
        this.renderRecentRuns(container);
        return;
      default:
        this.renderRouteActions(container, route);
    }
  }
  renderContext(container, live) {
    const scrim = container.createDiv({
      cls: `vc-control-context-scrim${this.contextOpen ? " is-open" : ""}`,
      attr: { "data-open": String(this.contextOpen), "aria-hidden": "true" }
    });
    scrim.addEventListener("click", () => this.closeContext(true));
    const aside = container.createEl("aside", {
      cls: `vc-control-context${this.contextOpen ? " is-open" : ""}`,
      attr: {
        id: `vc-control-context-${this.instanceId}`,
        "data-open": String(this.contextOpen),
        "aria-label": "Observed campaign context",
        role: this.contextOpen ? "dialog" : "complementary",
        ...this.contextOpen ? { "aria-modal": "true" } : {}
      }
    });
    const header = aside.createEl("header");
    header.createEl("h2", { text: "Observed context" });
    const close = header.createEl("button", { cls: "vc-control-context-close" });
    close.type = "button";
    close.dataset.vcFocus = "context-close";
    close.setAttr("aria-label", "Close observed context");
    const closeIcon = close.createSpan();
    closeIcon.setAttr("aria-hidden", "true");
    (0, import_obsidian3.setIcon)(closeIcon, "x");
    close.addEventListener("click", () => this.closeContext(true));
    const truth = aside.createEl("section", { cls: "vc-control-context-section" });
    truth.createEl("h3", { text: "Live truth" });
    const truthList = truth.createEl("dl");
    this.addMetric(truthList, "Latest", live.latestLabel);
    this.addMetric(truthList, "Deployment", live.deploymentMode);
    this.addMetric(truthList, "Next", live.nextSession === null ? "Not declared" : `Session ${live.nextSession}`);
    this.addMetric(truthList, "Lead tasks", String(live.openLeadTasks));
    const room = aside.createEl("section", { cls: "vc-control-context-section" });
    room.createEl("h3", { text: "Explicit active room" });
    room.createEl("strong", { text: live.activeSessionName ?? "Not selected" });
    room.createEl("code", { text: live.activeSessionRoom ?? "No plugin-local room is active." });
    const policy = aside.createEl("section", { cls: "vc-control-context-section" });
    policy.createEl("h3", { text: "Guardrails" });
    policy.createEl("p", {
      text: `${this.plugin.settings.activeContextProfile}; ${CAPABILITY_POLICY.aiWriteMode}; ${CAPABILITY_POLICY.canonPromotion}.`
    });
  }
  async navigate(route, pushHistory = true, focusTarget) {
    if (pushHistory) this.routeHistory.push(route);
    this.contextOpen = false;
    this.moreOpen = false;
    await this.plugin.setActiveRoute(route);
    const target = focusTarget ? this.contentEl.querySelector(`[data-vc-section="${focusTarget}"]`) : null;
    if (target) {
      target.scrollIntoView({ block: "start" });
      target.focus({ preventScroll: true });
    } else {
      this.contentEl.scrollTop = 0;
      this.focusRouteHeading();
    }
    const definition = ROUTE_DEFINITIONS.find((candidate) => candidate.id === route);
    this.announce(`${definition?.label ?? route} route opened.`);
  }
  openCommandSearch(opener) {
    this.announce("Command search opened.");
    this.plugin.openCommandSearch(opener, (message) => this.announce(message));
  }
  openContext() {
    this.contextOpen = true;
    const aside = this.contentEl.querySelector(`#vc-control-context-${this.instanceId}`);
    const scrim = this.contentEl.querySelector(".vc-control-context-scrim");
    aside?.addClass("is-open");
    aside?.setAttr("data-open", "true");
    aside?.setAttr("role", "dialog");
    aside?.setAttr("aria-modal", "true");
    scrim?.addClass("is-open");
    scrim?.setAttr("data-open", "true");
    this.contextTrigger?.setAttr("aria-expanded", "true");
    window.setTimeout(() => aside?.querySelector(".vc-control-context-close")?.focus(), 0);
  }
  closeContext(restoreFocus) {
    this.contextOpen = false;
    const aside = this.contentEl.querySelector(`#vc-control-context-${this.instanceId}`);
    const scrim = this.contentEl.querySelector(".vc-control-context-scrim");
    aside?.removeClass("is-open");
    aside?.setAttr("data-open", "false");
    aside?.setAttr("role", "complementary");
    aside?.removeAttribute("aria-modal");
    scrim?.removeClass("is-open");
    scrim?.setAttr("data-open", "false");
    this.contextTrigger?.setAttr("aria-expanded", "false");
    if (restoreFocus) window.setTimeout(() => this.contextTrigger?.focus({ preventScroll: true }), 0);
  }
  trapContextFocus(event) {
    const aside = this.contentEl.querySelector(`#vc-control-context-${this.instanceId}`);
    if (!aside) return false;
    const focusable = [...aside.querySelectorAll(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
    )].filter(
      (element) => !element.hasAttribute("disabled") && element.getAttribute("aria-hidden") !== "true" && element.getClientRects().length > 0
    );
    const first = focusable[0];
    const last = focusable.at(-1);
    if (!first || !last) return false;
    const active = document.activeElement;
    if (event.shiftKey && (active === first || !aside.contains(active))) {
      event.preventDefault();
      last.focus();
      return true;
    }
    if (!event.shiftKey && (active === last || !aside.contains(active))) {
      event.preventDefault();
      first.focus();
      return true;
    }
    return false;
  }
  reconcileContextPresentation() {
    const morePanel = this.contentEl.querySelector(`#vc-control-more-${this.instanceId}`);
    if (this.moreOpen && morePanel && window.getComputedStyle(morePanel).display === "none") {
      this.setMoreOpen(false, false);
    }
    if (!this.contextOpen) return;
    const aside = this.contentEl.querySelector(`#vc-control-context-${this.instanceId}`);
    const close = aside?.querySelector(".vc-control-context-close");
    if (!aside || !close || window.getComputedStyle(close).display !== "none") return;
    const restoreHeading = aside.contains(document.activeElement);
    this.closeContext(false);
    if (restoreHeading) window.setTimeout(() => this.focusRouteHeading(), 0);
    this.announce("Observed context changed from a modal drawer to the persistent context pane.");
  }
  focusRouteHeading() {
    this.contentEl.querySelector(`#vc-control-route-heading-${this.instanceId}`)?.focus({ preventScroll: true });
  }
  restoreFocus(key) {
    const target = [...this.contentEl.querySelectorAll("[data-vc-focus]")].find(
      (element) => element.dataset.vcFocus === key
    );
    if (target) window.setTimeout(() => {
      if (!this.closed && target.isConnected) target.focus({ preventScroll: true });
    }, 0);
  }
  addMetric(container, label, value) {
    const item = container.createDiv({ cls: "vc-control-metric" });
    item.createEl("dt", { text: label });
    item.createEl("dd", { text: value });
  }
  renderLiveSummary(container, live) {
    const header = container.createEl("section", { cls: "vc-control-hero", attr: { "aria-label": "Campaign summary" } });
    const identity = header.createDiv({ cls: "vc-control-identity" });
    identity.createDiv({ cls: "vc-control-eyebrow", text: "LOCAL / OBSERVED / NO INFERENCE" });
    identity.createEl("h2", { text: "Campaign systems online" });
    identity.createEl("p", { text: "Canonical notes, installed capabilities, and reviewed local automation in one shell." });
    const telemetry = header.createEl("dl", { cls: "vc-control-telemetry" });
    this.addMetric(telemetry, "Latest played", live.latestLabel);
    this.addMetric(telemetry, "Deployment", live.deploymentMode);
    this.addMetric(telemetry, "Next session", live.nextSession === null ? "NOT DECLARED" : `SESSION ${live.nextSession}`);
    this.addMetric(telemetry, "Open lead tasks", String(live.openLeadTasks));
    this.addMetric(telemetry, "Active room", live.activeSessionName ?? "NOT SELECTED");
  }
  renderActiveSessionRoom(container, live) {
    const active = this.plugin.activeSession();
    const descriptionId = `vc-control-active-room-description-${this.instanceId}`;
    const section = container.createEl("section", {
      cls: "vc-control-section vc-control-active-room",
      attr: { "aria-label": "Active session room", "data-vc-section": "active-session-room" }
    });
    const summary = section.createDiv({ cls: "vc-control-active-room-summary" });
    summary.createEl("h2", { text: "Active session room" });
    summary.createEl("strong", { text: active?.displayName ?? "None selected" });
    if (active) summary.createEl("small", { cls: "vc-control-active-room-path", text: active.roomPath });
    else if (this.plugin.settings.activeSessionRoom) {
      summary.createEl("p", { text: "The saved room is unavailable. Choose an existing session folder." });
    }
    summary.createEl("p", {
      text: `Working folder for captures and session tools. Declared next session: ${live.nextSession === null ? "not declared" : `Session ${live.nextSession}`}. Selecting a room leaves that declaration and canon unchanged.`,
      attr: { id: descriptionId }
    });
    const select = section.createEl("button", {
      cls: "mod-cta",
      text: active ? "Change active room" : "Select active room",
      attr: { "aria-describedby": descriptionId }
    });
    select.type = "button";
    select.dataset.vcFocus = "active-room-select";
    select.addEventListener("click", () => void this.plugin.executeAction("set-active-session-room", "view"));
  }
  renderLiveEdgeRouter(container, live) {
    const section = container.createEl("section", {
      cls: "vc-control-router",
      attr: { "data-vc-section": "live-edge", tabindex: "-1", "aria-label": "Live Edge Router" }
    });
    const heading = section.createDiv({ cls: "vc-control-section-heading" });
    heading.createEl("h2", { text: "Live Edge Router" });
    heading.createSpan({ text: "OBSERVE / NO INFERENCE" });
    const grid = section.createDiv({ cls: "vc-control-router-grid" });
    const facts = [
      ["Latest played", live.latestLabel],
      ["Deployment mode", live.deploymentMode],
      ["Current State next_session", live.nextSession === null ? "not declared as a positive integer" : String(live.nextSession)],
      ["Explicit active room", live.activeSessionRoom ?? "not selected"]
    ];
    for (const [label, value] of facts) {
      const card = grid.createDiv({ cls: "vc-control-router-card" });
      card.createEl("strong", { text: label });
      card.createEl("span", { text: value });
    }
    const actions = section.createDiv({ cls: "vc-control-router-actions" });
    for (const id of ["open-latest-played", "open-current-state", "open-current-leads"]) {
      const action = ACTION_BY_ID.get(id);
      if (action) this.renderActionShell(actions, action, true, "router");
    }
  }
  renderRouteActions(container, route, excluded = /* @__PURE__ */ new Set()) {
    const actions = CONTROL_ACTIONS.filter((action) => action.route === route && !excluded.has(action.id));
    const section = container.createEl("section", { cls: "vc-control-section" });
    const heading = section.createDiv({ cls: "vc-control-section-heading" });
    heading.createEl("h2", { text: "Route actions" });
    heading.createSpan({ text: `${actions.length} compiled controls` });
    if (!shouldGroupRouteActions(actions.length)) {
      const grid = section.createDiv({ cls: "vc-control-grid" });
      for (const action of actions) this.renderActionShell(grid, action, false, `route-${route}`);
      return;
    }
    const groups = groupRouteActions(actions);
    const groupNav = section.createEl("nav", {
      cls: "vc-control-group-nav",
      attr: { "aria-label": `${route} action groups` }
    });
    const groupLinks = groupNav.createEl("ul");
    for (const bucket of groups) {
      const groupId = `vc-control-action-group-${this.instanceId}-${route}-${attributeToken(bucket.group) ?? "group"}`;
      const item = groupLinks.createEl("li");
      const link = item.createEl("a", { href: `#${groupId}`, text: `${bucket.group} (${bucket.actions.length})` });
      link.addEventListener("click", (event) => {
        event.preventDefault();
        const target = this.contentEl.querySelector(`#${groupId}`);
        target?.scrollIntoView({ block: "start" });
        target?.focus({ preventScroll: true });
      });
    }
    for (const bucket of groups) {
      const groupId = `vc-control-action-group-${this.instanceId}-${route}-${attributeToken(bucket.group) ?? "group"}`;
      const group = section.createEl("section", { cls: "vc-control-action-group" });
      group.createEl("h3", { text: bucket.group, attr: { id: groupId, tabindex: "-1" } });
      const grid = group.createDiv({ cls: "vc-control-grid" });
      for (const action of bucket.actions) this.renderActionShell(grid, action, false, `route-${route}`);
    }
  }
  renderActionShell(container, action, compact, scope) {
    const shell = container.createDiv({ cls: "vc-control-action-shell" });
    shell.appendChild(this.plugin.createActionButton(action, "view", `${scope}-${action.id}`, compact));
    const favorite = shell.createEl("button", { cls: "vc-control-favorite-toggle" });
    const selected = this.plugin.settings.favoriteActionIds.includes(action.id);
    favorite.type = "button";
    favorite.dataset.vcFocus = `favorite-${scope}-${action.id}`;
    favorite.setAttr("aria-label", `${selected ? "Remove" : "Add"} ${action.title} ${selected ? "from" : "to"} favorites`);
    favorite.setAttr("aria-pressed", String(selected));
    const icon = favorite.createSpan();
    icon.setAttr("aria-hidden", "true");
    (0, import_obsidian3.setIcon)(icon, "star");
    favorite.addEventListener("click", () => void this.plugin.toggleFavoriteAction(action.id));
  }
  renderFavorites(container) {
    const section = container.createEl("section", { cls: "vc-control-favorites" });
    const header = section.createEl("header");
    header.createEl("h2", { text: "Favorites" });
    header.createSpan({ text: `${this.plugin.settings.favoriteActionIds.length} / 12` });
    const actions = this.plugin.settings.favoriteActionIds.flatMap((id) => {
      const action = ACTION_BY_ID.get(id);
      return action ? [action] : [];
    });
    section.toggleClass("is-empty", actions.length === 0);
    if (actions.length === 0) {
      section.createEl("p", { cls: "vc-control-empty", text: "Use the star beside any route action to pin it here." });
      return;
    }
    const list = section.createEl("ul", { cls: "vc-control-compact-list" });
    for (const action of actions) {
      const item = list.createEl("li");
      this.renderActionShell(item, action, true, "favorite");
    }
  }
  renderRecentActions(container, limit) {
    const section = container.createEl("section", { cls: "vc-control-recents" });
    const header = section.createEl("header");
    header.createEl("h2", { text: limit === 5 ? "Recent actions" : "Activity stream" });
    header.createSpan({ text: "Plugin-local metadata only" });
    const records = this.plugin.settings.recentActions.slice(0, limit);
    section.toggleClass("is-empty", records.length === 0);
    if (records.length === 0) {
      section.createEl("p", { cls: "vc-control-empty", text: "No control-plane action has been attempted yet." });
      return;
    }
    const list = section.createEl("ol", { cls: "vc-control-compact-list" });
    for (const record of records) {
      const action = ACTION_BY_ID.get(record.actionId);
      if (!action) continue;
      const item = list.createEl("li", { cls: `vc-control-recent-item${record.success ? "" : " is-fail"}` });
      item.createEl("strong", { text: action.title });
      item.createEl("time", { text: new Date(record.timestamp).toLocaleString(), attr: { datetime: record.timestamp } });
      const resultLabel = record.success ? successfulActionReceipt(action).label : "ATTENTION";
      item.createSpan({ text: `${action.verb} / ${action.route.toUpperCase()} / ${resultLabel}` });
      item.createEl("code", { text: action.id });
    }
  }
  renderEntityNavigator(container) {
    const headingId = `vc-control-entity-heading-${this.instanceId}`;
    const countId = `vc-control-entity-count-${this.instanceId}`;
    const resultsId = `vc-control-entity-results-${this.instanceId}`;
    const section = container.createEl("section", {
      cls: "vc-control-section",
      attr: { "data-vc-section": "entity-navigator", tabindex: "-1", "aria-labelledby": headingId }
    });
    const heading = section.createDiv({ cls: "vc-control-section-heading" });
    heading.createEl("h2", { text: "Entity Navigator", attr: { id: headingId } });
    heading.createSpan({ text: "CACHED FRONTMATTER / FIXED ROOTS" });
    const index = this.plugin.getEntityIndex();
    const toolbar = section.createDiv({ cls: "vc-control-entity-toolbar" });
    const searchLabel = toolbar.createEl("label", { cls: "vc-control-entity-search" });
    searchLabel.createSpan({ text: "Search entities" });
    const search = searchLabel.createEl("input", {
      type: "search",
      value: this.entityQuery,
      placeholder: "Title, alias, tag, status, or path"
    });
    search.dataset.vcFocus = "entity-search";
    search.setAttr("aria-controls", `${countId} ${resultsId}`);
    search.setAttr("aria-describedby", countId);
    const filters = toolbar.createDiv({ cls: "vc-control-entity-filters" });
    const typeLabel = filters.createEl("label", { cls: "vc-control-entity-filter" });
    typeLabel.createSpan({ text: "Type" });
    const typeSelect = typeLabel.createEl("select");
    typeSelect.dataset.vcFocus = "entity-type";
    typeSelect.setAttr("aria-controls", `${countId} ${resultsId}`);
    typeSelect.setAttr("aria-describedby", countId);
    const statusLabel = filters.createEl("label", { cls: "vc-control-entity-filter" });
    statusLabel.createSpan({ text: "Status" });
    const statusSelect = statusLabel.createEl("select");
    statusSelect.dataset.vcFocus = "entity-status";
    statusSelect.setAttr("aria-controls", `${countId} ${resultsId}`);
    statusSelect.setAttr("aria-describedby", countId);
    const count = section.createEl("p", { cls: "vc-control-entity-count", attr: { id: countId } });
    const ambiguity = section.createEl("div", { attr: { "aria-label": "Shared aliases" } });
    const results = section.createEl("ul", {
      cls: "vc-control-entity-results",
      attr: { id: resultsId, "aria-labelledby": headingId, "aria-describedby": countId }
    });
    const cancelPendingSearch = () => {
      if (this.entitySearchTimer !== null) window.clearTimeout(this.entitySearchTimer);
      this.entitySearchTimer = null;
      results.removeClass("is-loading");
    };
    const update = (announce = true) => {
      const filtered = filterEntityIndex(index, {
        query: this.entityQuery,
        types: this.entityType ? [this.entityType] : [],
        statuses: this.entityStatus ? [this.entityStatus] : []
      });
      typeSelect.empty();
      typeSelect.createEl("option", { text: "All types", value: "" });
      for (const facet of filtered.facets.types) {
        typeSelect.createEl("option", { text: `${facet.label} (${facet.count})`, value: facet.value });
      }
      typeSelect.value = this.entityType;
      statusSelect.empty();
      statusSelect.createEl("option", { text: "All statuses", value: "" });
      for (const facet of filtered.facets.statuses) {
        statusSelect.createEl("option", { text: `${facet.label} (${facet.count})`, value: facet.value });
      }
      if (this.entityStatus && !filtered.facets.statuses.some((facet) => facet.value === this.entityStatus)) {
        statusSelect.createEl("option", { text: `${this.entityStatus} (0)`, value: this.entityStatus });
      }
      statusSelect.value = this.entityStatus;
      count.setText(
        filtered.truncated ? `Showing ${filtered.shown} of ${filtered.total} matching entities (render cap ${filtered.limit}).` : `Showing ${filtered.shown} of ${filtered.total} matching entities.`
      );
      ambiguity.empty();
      for (const conflict of entityAliasConflicts(index, this.entityQuery)) {
        ambiguity.createEl("p", {
          text: `Shared alias \u201C${conflict.alias}\u201D names ${conflict.paths.length} different owners. Filters may hide some; use the full title or path to choose an owner.`
        });
      }
      results.empty();
      results.toggleClass("is-empty", filtered.items.length === 0);
      if (filtered.items.length === 0) {
        const empty = results.createEl("li", { text: "No indexed entity matches the current fixed filters. This lookup does not establish an answer or a new campaign fact." });
        const routes = empty.createDiv({ cls: "vc-control-router-actions" });
        const gaps = routes.createEl("button", { text: "Open recorded campaign gaps", type: "button" });
        gaps.addEventListener("click", () => void this.plugin.openLookupGaps());
        const broader = routes.createEl("button", { text: "Open scoped Quick Search", type: "button" });
        broader.addEventListener("click", () => void this.plugin.executeAction("open-quick-search", "view"));
      } else {
        for (const entry of filtered.items) this.renderEntityResult(results, entry);
      }
      if (announce) this.announce(`${filtered.total} entities match; ${filtered.shown} shown.`);
    };
    search.addEventListener("input", () => {
      this.entityQuery = search.value;
      cancelPendingSearch();
      results.addClass("is-loading");
      this.entitySearchTimer = window.setTimeout(() => {
        this.entitySearchTimer = null;
        results.removeClass("is-loading");
        update();
      }, ENTITY_SEARCH_DEBOUNCE_MS);
    });
    typeSelect.addEventListener("change", () => {
      cancelPendingSearch();
      this.entityType = ENTITY_TYPES.includes(typeSelect.value) ? typeSelect.value : "";
      update();
    });
    statusSelect.addEventListener("change", () => {
      cancelPendingSearch();
      this.entityStatus = statusSelect.value;
      update();
    });
    update(false);
  }
  renderEntityResult(container, entry) {
    const token = `${this.instanceId}-${stableDomIdToken(entry.path)}`;
    const titleId = `vc-control-entity-title-${token}`;
    const pathId = `vc-control-entity-path-${token}`;
    const badgesId = `vc-control-entity-badges-${token}`;
    const matchId = `vc-control-entity-match-${token}`;
    const selectedId = `vc-control-entity-selected-${token}`;
    const item = container.createEl("li");
    const button = item.createEl("button", { cls: "vc-control-entity-result" });
    button.type = "button";
    button.dataset.vcFocus = `entity-${entry.path}`;
    button.setAttr("aria-labelledby", titleId);
    button.setAttr("aria-describedby", `${pathId} ${badgesId} ${matchId} ${selectedId}`);
    const copy = button.createSpan({ cls: "vc-control-entity-result-copy" });
    copy.createSpan({ cls: "vc-control-entity-result-title", text: entry.title, attr: { id: titleId } });
    copy.createSpan({ cls: "vc-control-entity-result-path", text: entry.path, attr: { id: pathId } });
    const reasons = entityMatchReasons(entry, this.entityQuery);
    copy.createEl("small", { text: reasons.map(({ field, value }) => `Matched ${field}: ${value}`).join(" \xB7 "), attr: { id: matchId } }).hidden = reasons.length === 0;
    copy.createEl("small", { text: entry.path === this.entitySelectedPath ? "Last opened" : "", attr: { id: selectedId, "data-vc-entity-selection": "" } }).hidden = entry.path !== this.entitySelectedPath;
    if (entry.path === this.entitySelectedPath) button.setAttr("aria-current", "true");
    const badges = button.createSpan({ cls: "vc-control-entity-badges", attr: { id: badgesId } });
    badges.createSpan({ cls: "vc-control-entity-badge", text: entry.type.toUpperCase() });
    if (entry.status) badges.createSpan({ cls: "vc-control-entity-badge", text: entry.status });
    if (entry.audience) badges.createSpan({ cls: "vc-control-entity-badge", text: `AUDIENCE ${entry.audience}` });
    badges.createSpan({ cls: "vc-control-entity-badge", text: `CANON ${entry.canonStatus ?? "unclassified"}` });
    badges.createSpan({ cls: "vc-control-entity-badge", text: `RETRIEVAL ${entry.retrievalScope ?? "unclassified"}` });
    button.addEventListener("click", () => void this.openEntityResult(entry.path));
  }
  async openEntityResult(path) {
    if (this.closed || !await this.plugin.openEntityPath(path) || this.closed) return;
    this.entitySelectedPath = path;
    for (const button of this.contentEl.querySelectorAll(".vc-control-entity-result")) {
      const selected = button.dataset.vcFocus === `entity-${path}`;
      if (selected) button.setAttr("aria-current", "true");
      else button.removeAttribute("aria-current");
      const marker = button.querySelector("[data-vc-entity-selection]");
      if (marker) {
        marker.setText(selected ? "Last opened" : "");
        marker.hidden = !selected;
      }
    }
  }
  renderCapabilityInventory(container) {
    const section = container.createEl("section", {
      cls: "vc-control-health vc-control-capabilities",
      attr: { "aria-label": "Interface capability registry" }
    });
    const heading = section.createDiv({ cls: "vc-control-section-heading" });
    heading.createEl("h2", { text: "Interface stack" });
    heading.createSpan({ text: "FIXED OWNERS / LOCAL STATUS / REPLACEMENT BOUNDARIES" });
    const list = section.createEl("ul", { cls: "vc-control-capability-list" });
    for (const capability of INTERFACE_CAPABILITIES) {
      const status = capabilityRuntimeStatus(capability, {
        pluginEnabled: (id) => this.plugin.pluginEnabled(id),
        commandAvailable: (id) => this.plugin.commandAvailable(id)
      });
      const item = list.createEl("li", { cls: `is-${status.state}` });
      item.createEl("span", {
        cls: "vc-control-health-state",
        text: status.state.toUpperCase()
      });
      const copy = item.createDiv({ cls: "vc-control-capability-copy" });
      copy.createEl("strong", { text: capability.capability });
      copy.createSpan({ text: `Owner: ${capability.owner}` });
      copy.createEl("small", { text: capability.boundary });
      copy.createEl("code", {
        text: status.required === 0 ? "No runtime requirements" : `${status.available}/${status.required} fixed requirements${status.missing.length ? `; missing ${status.missing.join(", ")}` : ""}`
      });
    }
  }
  renderRecentRuns(container) {
    const section = container.createEl("section", {
      cls: "vc-control-runs",
      attr: { "aria-label": "Recent local automation results" }
    });
    const heading = section.createDiv({ cls: "vc-control-section-heading" });
    heading.createEl("h2", { text: "Recent automation" });
    heading.createSpan({ text: "Local; output paths redacted" });
    section.createEl("p", { cls: "vc-control-execution-target", text: `Target: ${this.plugin.executionTarget()}` });
    if (this.plugin.settings.recentRuns.length === 0) {
      section.createEl("p", {
        cls: "vc-control-empty",
        text: "No automation has run from this plugin yet."
      });
      return;
    }
    const list = section.createEl("ol", { cls: "vc-control-run-list" });
    for (const run of this.plugin.settings.recentRuns) {
      const item = list.createEl("li", { cls: run.ok ? "is-pass" : "is-fail" });
      const summary = item.createEl("details");
      const label = summary.createEl("summary");
      label.createSpan({ cls: "vc-control-run-state", text: run.ok ? "PASS" : "ATTENTION" });
      label.createSpan({ cls: "vc-control-run-title", text: run.title });
      label.createEl("time", { text: new Date(run.timestamp).toLocaleString() });
      summary.createEl("pre", {
        text: run.output || "No output.",
        attr: { tabindex: "0", "aria-label": `${run.title} automation output` }
      });
    }
  }
  renderContextPolicy(container) {
    const section = container.createEl("section", {
      cls: "vc-control-policy",
      attr: { "data-vc-section": "ai-policy", tabindex: "-1", "aria-label": "AI context policy" }
    });
    const heading = section.createDiv({ cls: "vc-control-section-heading" });
    heading.createEl("h2", { text: "AI context and capability guardrails" });
    heading.createSpan({ text: `${CAPABILITY_POLICY.aiWriteMode} / ${CAPABILITY_POLICY.canonPromotion}` });
    const phases = section.createEl("ol", { cls: "vc-control-phase-list" });
    for (const phase of ["observe", "propose", "execute"]) {
      const item = phases.createEl("li");
      item.createEl("strong", { text: phase.toUpperCase() });
      item.createSpan({ text: CAPABILITY_POLICY[phase] });
    }
    const profiles = section.createDiv({ cls: "vc-control-profile-grid" });
    for (const profile of CONTEXT_PROFILES) {
      const card = profiles.createEl("button", { cls: "vc-control-profile" });
      card.type = "button";
      card.dataset.vcFocus = `context-profile-${profile.id}`;
      card.toggleClass("is-active", profile.id === this.plugin.settings.activeContextProfile);
      card.setAttr("aria-pressed", String(profile.id === this.plugin.settings.activeContextProfile));
      card.createEl("strong", { text: profile.title });
      card.createEl("small", { text: "Guarded configuration; provider enforcement is not verified." });
      card.createEl("span", { text: profile.description });
      card.createEl("code", { text: `${profile.audiences.join("+")} / ${profile.retrievalScopes.join("+")}` });
      card.addEventListener("click", () => void this.plugin.setActiveContextProfile(profile.id));
    }
  }
  renderHealth(container) {
    const section = container.createEl("section", {
      cls: "vc-control-health",
      attr: { "data-vc-section": "operations-health", tabindex: "-1", "aria-label": "Operations health" }
    });
    const heading = section.createDiv({ cls: "vc-control-section-heading" });
    heading.createEl("h2", { text: "Operations health" });
    heading.createSpan({ text: "LOCAL CAPABILITY CONTRACT" });
    const list = section.createEl("ul", { cls: "vc-control-health-list" });
    for (const check of this.plugin.getHealthChecks()) {
      const item = list.createEl("li", { cls: `is-${check.state}` });
      item.createEl("span", { cls: "vc-control-health-state", text: check.state.toUpperCase() });
      item.createEl("strong", { text: check.label });
      item.createSpan({ text: check.detail });
    }
  }
  renderTransactions(container) {
    const section = container.createEl("section", { cls: "vc-control-transactions" });
    const heading = section.createDiv({ cls: "vc-control-section-heading" });
    heading.createEl("h2", { text: "Reviewed transactions" });
    heading.createSpan({ text: "PLUGIN-LOCAL AUDIT RECEIPTS" });
    if (this.plugin.settings.recentTransactions.length === 0) {
      section.createEl("p", { cls: "vc-control-empty", text: "No reviewed mutation has executed yet." });
      return;
    }
    const list = section.createEl("ol", { cls: "vc-control-transaction-list" });
    for (const transaction of this.plugin.settings.recentTransactions) {
      const item = list.createEl("li", { cls: transaction.ok ? "is-pass" : "is-fail" });
      item.createEl("strong", { text: transaction.ok ? "APPLIED" : "ROLLED BACK" });
      item.createSpan({ text: `${transaction.title} \xB7 ${transaction.operationCount} operation(s)` });
      item.createEl("time", { text: new Date(transaction.timestamp).toLocaleString() });
      item.createEl("code", { text: transaction.id });
    }
  }
};
var ControlPlaneSettingTab = class extends import_obsidian3.PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.addClass("vc-control-settings");
    containerEl.createEl("h2", { text: "Veiled Chicago Control Plane" });
    containerEl.createEl("p", {
      text: "The plugin never executes commands supplied by notes. Markdown control blocks can reference only compiled action IDs."
    });
    containerEl.createEl("h3", { text: "Veiled Chicago 4.0 workflow boundaries" });
    new import_obsidian3.Setting(containerEl).setName("Evidence ledger").setDesc("Enable append-only evidence capture and human review. Capture never mutates canonical owners.").addToggle(
      (toggle) => toggle.setValue(this.plugin.settings.evidenceLedgerEnabled).onChange(async (value) => {
        this.plugin.settings.evidenceLedgerEnabled = value;
        await this.plugin.saveSettings();
        await this.plugin.refreshViews();
      })
    );
    new import_obsidian3.Setting(containerEl).setName("Session lifecycle").setDesc("Enable the explicit selected, preflight, ready, live, paused, closeout, reviewed, and closed state machine.").addToggle(
      (toggle) => toggle.setValue(this.plugin.settings.sessionLifecycleEnabled).onChange(async (value) => {
        this.plugin.settings.sessionLifecycleEnabled = value;
        await this.plugin.saveSettings();
        await this.plugin.refreshViews();
      })
    );
    new import_obsidian3.Setting(containerEl).setName("Contextual table operations").setDesc("Rank fixed live-table actions by explicit room, entity, lifecycle phase, and capability health.").addToggle(
      (toggle) => toggle.setValue(this.plugin.settings.tableOperationsEnabled).onChange(async (value) => {
        this.plugin.settings.tableOperationsEnabled = value;
        await this.plugin.saveSettings();
        await this.plugin.refreshViews();
      })
    );
    new import_obsidian3.Setting(containerEl).setName("Reviewed world-state application").setDesc("Disabled by default. Enable only after a rollback drill; approval and a fresh version match remain mandatory.").addToggle(
      (toggle) => toggle.setValue(this.plugin.settings.worldStatePropagationEnabled).onChange(async (value) => {
        this.plugin.settings.worldStatePropagationEnabled = value;
        await this.plugin.saveSettings();
        await this.plugin.refreshViews();
      })
    );
    new import_obsidian3.Setting(containerEl).setName("AI workbench").setDesc("Disabled by default. It remains proposal-only and cannot unlock selection, RUN, canon, or computer control.").addToggle(
      (toggle) => toggle.setValue(this.plugin.settings.aiWorkbenchEnabled).onChange(async (value) => {
        this.plugin.settings.aiWorkbenchEnabled = value;
        await this.plugin.saveSettings();
        await this.plugin.refreshViews();
      })
    );
    containerEl.createEl("h3", { text: "Optional local integrations" });
    new import_obsidian3.Setting(containerEl).setName("Map integration").setDesc("Allow the fixed loopback map target. Disabling it leaves all non-map session workflows available.").addToggle(
      (toggle) => toggle.setValue(this.plugin.settings.mapIntegrationEnabled).onChange(async (value) => {
        this.plugin.settings.mapIntegrationEnabled = value;
        await this.plugin.saveSettings();
        await this.plugin.refreshViews();
      })
    );
    new import_obsidian3.Setting(containerEl).setName("Audio integration").setDesc("Allow reviewed local audio queue and recorder routes. No autoplay, upload, or background recording.").addToggle(
      (toggle) => toggle.setValue(this.plugin.settings.audioIntegrationEnabled).onChange(async (value) => {
        this.plugin.settings.audioIntegrationEnabled = value;
        await this.plugin.saveSettings();
        await this.plugin.refreshViews();
      })
    );
    new import_obsidian3.Setting(containerEl).setName("Player-safe handoff export").setDesc("Allow the fixed local exporter to preview only direct issued whole-party handouts.").addToggle(
      (toggle) => toggle.setValue(this.plugin.settings.handoffExportEnabled).onChange(async (value) => {
        this.plugin.settings.handoffExportEnabled = value;
        await this.plugin.saveSettings();
        await this.plugin.refreshViews();
      })
    );
    new import_obsidian3.Setting(containerEl).setName("Automatic workflow profiles").setDesc("Apply existing vcg-dashboard/session/dossier/data/map/handout classes by path and frontmatter without rewriting notes.").addToggle(
      (toggle) => toggle.setValue(this.plugin.settings.autoProfiles).onChange(async (value) => {
        this.plugin.settings.autoProfiles = value;
        await this.plugin.saveSettings();
        this.plugin.applyProfilesToAllLeaves();
      })
    );
    new import_obsidian3.Setting(containerEl).setName("Startup surface").setDesc("Open or reuse one Control Plane tab when Obsidian's layout is ready, or leave the saved layout unchanged.").addDropdown(
      (dropdown) => dropdown.addOption("control-plane", "Control Plane").addOption("none", "Saved layout only").setValue(this.plugin.settings.startupSurface).onChange(async (value) => {
        this.plugin.settings.startupSurface = normalizeStartupSurface(value);
        await this.plugin.saveSettings();
      })
    );
    new import_obsidian3.Setting(containerEl).setName("Active AI context profile").setDesc("Retrieval policy contract only. Every profile remains read-only toward canonical owners.").addDropdown((dropdown) => {
      for (const profile of CONTEXT_PROFILES) dropdown.addOption(profile.id, profile.title);
      dropdown.setValue(this.plugin.settings.activeContextProfile).onChange(async (value) => {
        if (!isContextProfileId(value)) return;
        await this.plugin.setActiveContextProfile(value);
      });
    });
    const activeSession = this.plugin.activeSession();
    const hasStoredSession = Boolean(
      this.plugin.settings.activeSessionRoom || this.plugin.settings.activeSessionName
    );
    new import_obsidian3.Setting(containerEl).setName("Explicit active session room").setDesc(
      activeSession ? `${activeSession.displayName}: ${activeSession.roomPath}` : hasStoredSession ? "Stored selection is unavailable or no longer an existing direct-child session folder. Select another room or clear it." : "Not selected. The plugin will not infer a room from filenames or next_session."
    ).addButton(
      (button) => button.setButtonText("Select").onClick(() => void this.plugin.executeAction("set-active-session-room", "command"))
    ).addButton(
      (button) => button.setButtonText("Clear").setDisabled(!hasStoredSession).onClick(async () => {
        this.plugin.settings.activeSessionRoom = null;
        this.plugin.settings.activeSessionName = null;
        await this.plugin.saveSettings();
        this.display();
        await this.plugin.refreshViews();
      })
    );
    new import_obsidian3.Setting(containerEl).setName("Open notes in new tabs").setDesc("Keep the control plane visible while opening campaign surfaces.").addToggle(
      (toggle) => toggle.setValue(this.plugin.settings.openNotesInNewTab).onChange(async (value) => {
        this.plugin.settings.openNotesInNewTab = value;
        await this.plugin.saveSettings();
      })
    );
    new import_obsidian3.Setting(containerEl).setName("Enable local automation").setDesc("Allow the desktop app to call the audited Python wrapper with exact action IDs. Navigation remains available when disabled.").addToggle(
      (toggle) => toggle.setValue(this.plugin.settings.automationEnabled).onChange(async (value) => {
        this.plugin.settings.automationEnabled = value;
        await this.plugin.saveSettings();
        await this.plugin.refreshViews();
      })
    );
    const pythonSetting = new import_obsidian3.Setting(containerEl).setName("Python executable").setDesc("Optional absolute path to this computer\u2019s isolated Python environment. Used by maintenance, player previews and closeout verification. Blank uses PYTHON_BIN, then the available platform default.");
    const pythonErrorId = `vc-control-python-error-${crypto.randomUUID()}`;
    const pythonError = pythonSetting.descEl.createDiv({
      cls: "vc-control-setting-error",
      attr: { id: pythonErrorId, role: "status", "aria-live": "polite" }
    });
    pythonSetting.addText((text) => {
      text.inputEl.setAttr("aria-describedby", pythonErrorId);
      const validate = (value) => {
        const valid = isValidPythonExecutable(value.trim()) && (!value.trim() || (0, import_node_fs.existsSync)(value.trim()));
        setFieldValidation(text.inputEl, pythonError, valid, "Enter an existing absolute executable path, or leave blank for the default.");
        return valid;
      };
      text.setPlaceholder("/absolute/path/to/venv/bin/python3").setValue(this.plugin.settings.pythonExecutable).onChange(async (value) => {
        if (validate(value)) {
          this.plugin.settings.pythonExecutable = value.trim();
          await this.plugin.saveSettings();
        }
      });
      validate(this.plugin.settings.pythonExecutable);
    });
    new import_obsidian3.Setting(containerEl).setName("Confirm process actions").setDesc("Require an in-app confirmation before starting or stopping the local map server.").addToggle(
      (toggle) => toggle.setValue(this.plugin.settings.confirmScriptActions).onChange(async (value) => {
        this.plugin.settings.confirmScriptActions = value;
        await this.plugin.saveSettings();
      })
    );
    const mapSetting = new import_obsidian3.Setting(containerEl).setName("Local map URL").setDesc("Loopback HTTP URL opened only in Obsidian's core Web Viewer.");
    const mapErrorId = `vc-control-map-url-error-${crypto.randomUUID()}`;
    const mapError = mapSetting.descEl.createDiv({
      cls: "vc-control-setting-error",
      attr: { id: mapErrorId, role: "status", "aria-live": "polite" }
    });
    mapSetting.addText((text) => {
      text.inputEl.setAttr("aria-describedby", mapErrorId);
      const validate = (value) => {
        const trimmed = value.trim();
        const valid = Boolean(trimmed && isSafeMapUrl(trimmed));
        setFieldValidation(
          text.inputEl,
          mapError,
          valid,
          "Enter an http://127.0.0.1, http://localhost, or http://[::1] URL without credentials."
        );
        return valid;
      };
      text.setPlaceholder(DEFAULT_SETTINGS.mapUrl).setValue(this.plugin.settings.mapUrl).onChange(async (value) => {
        const trimmed = value.trim();
        if (validate(value)) {
          this.plugin.settings.mapUrl = trimmed;
          await this.plugin.saveSettings();
        }
      });
      validate(this.plugin.settings.mapUrl);
    });
    const timeoutSetting = new import_obsidian3.Setting(containerEl).setName("Automation timeout").setDesc("Seconds before a foreground audit is terminated. Range: 5\u2013300.");
    const timeoutErrorId = `vc-control-timeout-error-${crypto.randomUUID()}`;
    const timeoutError = timeoutSetting.descEl.createDiv({
      cls: "vc-control-setting-error",
      attr: { id: timeoutErrorId, role: "status", "aria-live": "polite" }
    });
    timeoutSetting.addText((text) => {
      text.inputEl.setAttr("aria-describedby", timeoutErrorId);
      const validate = (value) => {
        const parsed = Number.parseInt(value, 10);
        const valid = /^\d+$/.test(value.trim()) && Number.isFinite(parsed) && parsed >= 5 && parsed <= 300;
        setFieldValidation(text.inputEl, timeoutError, valid, "Enter a whole number from 5 through 300.");
        return valid ? parsed : null;
      };
      text.setValue(String(this.plugin.settings.scriptTimeoutSeconds)).onChange(async (value) => {
        const parsed = validate(value);
        if (parsed !== null) {
          this.plugin.settings.scriptTimeoutSeconds = parsed;
          await this.plugin.saveSettings();
        }
      });
      validate(String(this.plugin.settings.scriptTimeoutSeconds));
    });
  }
};
var ControlBlockRenderChild = class extends import_obsidian3.MarkdownRenderChild {
  constructor(element, plugin, source) {
    super(element);
    this.plugin = plugin;
    this.source = source;
  }
  buttons = /* @__PURE__ */ new Map();
  roomStatus = null;
  active = false;
  connectedOnce = false;
  onload() {
    this.active = true;
    this.connectedOnce = false;
    const element = this.containerEl;
    element.empty();
    element.addClass("vc-control-block-host");
    try {
      const spec = parseControlBlock(this.source);
      const section = element.createEl("section", {
        cls: `vc-control-block${spec.compact ? " is-compact" : ""}`,
        attr: { "aria-label": spec.title }
      });
      const header = section.createEl("header");
      header.createEl("h3", { text: spec.title });
      header.createEl("p", { text: spec.subtitle });
      if (spec.actions.includes("set-active-session-room")) {
        this.roomStatus = section.createEl("p", {
          cls: "vc-control-block-room",
          attr: { role: "status", "aria-live": "polite", "aria-atomic": "true" }
        });
      }
      const grid = section.createDiv({ cls: "vc-control-block-grid" });
      for (const actionId of spec.actions) {
        const action = ACTION_BY_ID.get(actionId);
        if (action) {
          const button = this.plugin.createActionButton(action, "block", void 0, spec.compact, this);
          this.buttons.set(action, button);
          grid.appendChild(button);
        }
      }
      this.plugin.registerControlBlock(this);
      this.refresh();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const alert = element.createEl("div", {
        cls: "vc-control-block-error",
        attr: { role: "alert" }
      });
      alert.createEl("strong", { text: "Invalid vcg-control block" });
      alert.createEl("p", { text: message });
    }
  }
  refresh() {
    if (!this.active) return;
    if (!this.containerEl.isConnected && this.connectedOnce) {
      this.unload();
      return;
    }
    this.connectedOnce ||= this.containerEl.isConnected;
    if (this.roomStatus) {
      const active = this.plugin.activeSession();
      const selected = active ? `Active session room: ${active.displayName} (${active.roomPath}).` : `Active session room: None selected.${this.plugin.settings.activeSessionRoom ? " The saved room is unavailable; choose an existing room." : ""}`;
      const status = `${selected} Selection changes Control Plane settings only; it does not change declared next session or campaign canon.`;
      if (this.roomStatus.textContent !== status) this.roomStatus.setText(status);
    }
    for (const [action, button] of this.buttons) this.plugin.refreshActionButton(button, action);
  }
  onunload() {
    this.active = false;
    this.plugin.unregisterControlBlock(this);
    this.buttons.clear();
    this.roomStatus = null;
  }
};
var VeiledChicagoControlPlane = class extends import_obsidian3.Plugin {
  settings = { ...DEFAULT_SETTINGS };
  runningActions = /* @__PURE__ */ new Set();
  mountedControlBlocks = /* @__PURE__ */ new Set();
  profileAssignments = /* @__PURE__ */ new Map();
  attributeAssignments = /* @__PURE__ */ new Map();
  tabSelectSnapshots = /* @__PURE__ */ new Map();
  tabBoxSnapshots = /* @__PURE__ */ new Map();
  tabPanelSnapshots = /* @__PURE__ */ new Map();
  insertedStateLabels = /* @__PURE__ */ new Set();
  activeChildren = /* @__PURE__ */ new Set();
  pendingConfirmationModals = /* @__PURE__ */ new Set();
  pendingWorkflowModals = /* @__PURE__ */ new Set();
  pendingProposalModals = /* @__PURE__ */ new Set();
  pendingPlayerPreviewModals = /* @__PURE__ */ new Set();
  playerPreviewRevision = 0;
  evidencePreviewRevision = 0;
  pendingCommandSearchModals = /* @__PURE__ */ new Set();
  pendingSessionRoomModals = /* @__PURE__ */ new Set();
  modalChainOpener = null;
  commandSearchRefreshPending = false;
  activationPromise = null;
  webViewerController = null;
  entityIndex = null;
  transactionInProgress = false;
  refreshTimer = null;
  statusButton = null;
  unloading = false;
  settingsSaveQueue = Promise.resolve();
  openCaptureKinds = /* @__PURE__ */ new Set();
  async onload() {
    this.unloading = false;
    this.webViewerController = new CoreWebViewerController({
      forEachLeaf: (visit) => this.app.workspace.iterateAllLeaves(visit),
      getViewState: (leaf) => leaf.getViewState(),
      createTab: () => this.app.workspace.getLeaf("tab"),
      setViewState: (leaf, viewState) => leaf.setViewState(viewState),
      revealLeaf: (leaf) => this.app.workspace.revealLeaf(leaf),
      detachLeaf: (leaf) => leaf.detach(),
      isCancelled: () => this.unloading
    });
    await this.loadSettings();
    if (this.unloading) return;
    await this.recoverActiveSessionRegistry();
    if (this.unloading) return;
    this.registerView(VIEW_TYPE, (leaf) => new ControlPlaneView(leaf, this));
    this.addRibbonIcon("radar", "Open Veiled Chicago Control Plane", () => void this.activateView());
    this.addSettingTab(new ControlPlaneSettingTab(this.app, this));
    for (const action of CONTROL_ACTIONS) {
      this.addCommand({
        id: action.id,
        name: action.title,
        checkCallback: (checking) => {
          const availability = this.getAvailability(action);
          if (!availability.available) return false;
          if (!checking) void this.executeAction(action.id, "command");
          return true;
        }
      });
    }
    this.registerMarkdownCodeBlockProcessor("vcg-control", (source, element, context) => {
      context.addChild(new ControlBlockRenderChild(element, this, source));
    });
    this.registerMarkdownCodeBlockProcessor("ad-statblock", async (source, element, context) => {
      await this.renderAdStatblock(source, element, context.sourcePath);
    });
    this.registerMarkdownPostProcessor(() => this.scheduleRefresh(0));
    this.registerObsidianProtocolHandler("vc-control", (parameters) => {
      const actionId = typeof parameters.action === "string" ? parameters.action : "";
      void this.executeAction(actionId, "protocol");
    });
    const statusContainer = this.addStatusBarItem();
    this.statusButton = statusContainer.createEl("button", {
      cls: "vc-control-status-button",
      text: "VC / loading"
    });
    this.statusButton.type = "button";
    this.statusButton.setAttr("aria-label", "Open Veiled Chicago Control Plane");
    this.registerDomEvent(this.statusButton, "click", () => void this.activateView());
    this.registerEvent(this.app.workspace.on("file-open", () => this.scheduleRefresh()));
    this.registerEvent(this.app.workspace.on("layout-change", () => this.scheduleRefresh()));
    this.registerEvent(
      this.app.metadataCache.on("changed", (file) => {
        this.invalidatePlayerPreviews(file.path);
        if (file.path === CURRENT_STATE_PATH || file.path === CURRENT_LEADS_PATH) this.scheduleRefresh();
        if (deriveEntityType(file.path)) this.invalidateEntityIndex();
      })
    );
    this.registerEvent(this.app.vault.on("modify", (file) => this.invalidatePlayerPreviews(file.path, file instanceof import_obsidian3.TFolder)));
    this.app.workspace.onLayoutReady(() => {
      if (this.unloading) return;
      this.registerEvent(
        this.app.vault.on("create", (file) => {
          this.invalidatePlayerPreviews(file.path, file instanceof import_obsidian3.TFolder);
          if (this.isEntityScopePath(file.path)) this.invalidateEntityIndex();
          if (file.parent?.path === VAULT_PATHS.sessionsRoot) this.scheduleRefresh();
        })
      );
      this.registerEvent(
        this.app.vault.on("delete", (file) => {
          this.invalidatePlayerPreviews(file.path, file instanceof import_obsidian3.TFolder);
          if (this.isEntityScopePath(file.path)) this.invalidateEntityIndex();
          if (file.path === this.settings.activeSessionRoom || file.parent?.path === VAULT_PATHS.sessionsRoot) {
            this.scheduleRefresh();
          }
        })
      );
      this.registerEvent(
        this.app.vault.on("rename", (file, oldPath) => {
          this.invalidatePlayerPreviews(oldPath, file instanceof import_obsidian3.TFolder);
          this.invalidatePlayerPreviews(file.path, file instanceof import_obsidian3.TFolder);
          if (this.isEntityScopePath(file.path) || this.isEntityScopePath(oldPath)) this.invalidateEntityIndex();
          if (oldPath === this.settings.activeSessionRoom || file.path === this.settings.activeSessionRoom || file.parent?.path === VAULT_PATHS.sessionsRoot || oldPath.startsWith(`${VAULT_PATHS.sessionsRoot}/`)) {
            this.scheduleRefresh();
          }
        })
      );
      this.scheduleRefresh(0);
      if (this.settings.startupSurface === "control-plane") void this.activateView();
    });
  }
  onunload() {
    this.unloading = true;
    if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
    for (const modal of this.pendingConfirmationModals) modal.close();
    this.pendingConfirmationModals.clear();
    for (const modal of this.pendingWorkflowModals) modal.close();
    this.pendingWorkflowModals.clear();
    for (const modal of this.pendingProposalModals) modal.close();
    this.pendingProposalModals.clear();
    for (const modal of this.pendingPlayerPreviewModals) modal.close();
    this.pendingPlayerPreviewModals.clear();
    for (const modal of this.pendingCommandSearchModals) modal.close();
    this.pendingCommandSearchModals.clear();
    for (const modal of this.pendingSessionRoomModals) modal.close();
    this.pendingSessionRoomModals.clear();
    this.commandSearchRefreshPending = false;
    for (const child of this.activeChildren) {
      if (!child.killed) child.kill("SIGTERM");
    }
    this.activeChildren.clear();
    this.runningActions.clear();
    for (const child of [...this.mountedControlBlocks]) child.unload();
    this.mountedControlBlocks.clear();
    this.webViewerController?.clear();
    this.webViewerController = null;
    this.clearManagedProfiles();
    this.restoreWorkflowDom();
    this.app.workspace.detachLeavesOfType(VIEW_TYPE);
  }
  async loadSettings() {
    const saved = asRecord(await this.loadData());
    const actionIds = ACTION_BY_ID.keys();
    const timeout = Math.min(300, Math.max(5, Number(saved.scriptTimeoutSeconds) || DEFAULT_SETTINGS.scriptTimeoutSeconds));
    const outputLimit = Math.min(
      5e4,
      Math.max(2e3, Number(saved.maxOutputCharacters) || DEFAULT_SETTINGS.maxOutputCharacters)
    );
    const recentRuns = Array.isArray(saved.recentRuns) ? saved.recentRuns.filter(isRunRecord) : [];
    const recentTransactions = Array.isArray(saved.recentTransactions) ? saved.recentTransactions.filter(isTransactionRecord) : [];
    let activeSessionRoom = null;
    let activeSessionName = null;
    if (typeof saved.activeSessionRoom === "string") {
      try {
        activeSessionRoom = normalizeSessionRoomPath(saved.activeSessionRoom);
        if (typeof saved.activeSessionName !== "string") throw new Error("Missing active session name.");
        activeSessionName = normalizeSessionDisplayName(activeSessionRoom, saved.activeSessionName);
      } catch {
        activeSessionRoom = null;
        activeSessionName = null;
      }
    }
    this.settings = {
      automationEnabled: typeof saved.automationEnabled === "boolean" ? saved.automationEnabled : DEFAULT_SETTINGS.automationEnabled,
      pythonExecutable: typeof saved.pythonExecutable === "string" ? saved.pythonExecutable : DEFAULT_SETTINGS.pythonExecutable,
      evidenceLedgerEnabled: typeof saved.evidenceLedgerEnabled === "boolean" ? saved.evidenceLedgerEnabled : DEFAULT_SETTINGS.evidenceLedgerEnabled,
      sessionLifecycleEnabled: typeof saved.sessionLifecycleEnabled === "boolean" ? saved.sessionLifecycleEnabled : DEFAULT_SETTINGS.sessionLifecycleEnabled,
      tableOperationsEnabled: typeof saved.tableOperationsEnabled === "boolean" ? saved.tableOperationsEnabled : DEFAULT_SETTINGS.tableOperationsEnabled,
      worldStatePropagationEnabled: typeof saved.worldStatePropagationEnabled === "boolean" ? saved.worldStatePropagationEnabled : DEFAULT_SETTINGS.worldStatePropagationEnabled,
      aiWorkbenchEnabled: typeof saved.aiWorkbenchEnabled === "boolean" ? saved.aiWorkbenchEnabled : DEFAULT_SETTINGS.aiWorkbenchEnabled,
      mapIntegrationEnabled: typeof saved.mapIntegrationEnabled === "boolean" ? saved.mapIntegrationEnabled : DEFAULT_SETTINGS.mapIntegrationEnabled,
      audioIntegrationEnabled: typeof saved.audioIntegrationEnabled === "boolean" ? saved.audioIntegrationEnabled : DEFAULT_SETTINGS.audioIntegrationEnabled,
      handoffExportEnabled: typeof saved.handoffExportEnabled === "boolean" ? saved.handoffExportEnabled : DEFAULT_SETTINGS.handoffExportEnabled,
      autoProfiles: typeof saved.autoProfiles === "boolean" ? saved.autoProfiles : DEFAULT_SETTINGS.autoProfiles,
      openNotesInNewTab: typeof saved.openNotesInNewTab === "boolean" ? saved.openNotesInNewTab : DEFAULT_SETTINGS.openNotesInNewTab,
      confirmScriptActions: typeof saved.confirmScriptActions === "boolean" ? saved.confirmScriptActions : DEFAULT_SETTINGS.confirmScriptActions,
      mapUrl: typeof saved.mapUrl === "string" ? saved.mapUrl : DEFAULT_SETTINGS.mapUrl,
      scriptTimeoutSeconds: timeout,
      maxOutputCharacters: outputLimit,
      activeSessionRoom,
      activeSessionName,
      activeContextProfile: isContextProfileId(saved.activeContextProfile) ? saved.activeContextProfile : DEFAULT_SETTINGS.activeContextProfile,
      activeRoute: isPrimaryRoute(saved.activeRoute) ? saved.activeRoute : DEFAULT_SETTINGS.activeRoute,
      startupSurface: normalizeStartupSurface(saved.startupSurface),
      favoriteActionIds: normalizeFavoriteActionIds(saved.favoriteActionIds, actionIds),
      recentActions: normalizeRecentActions(saved.recentActions, ACTION_BY_ID.keys()),
      recentRuns: recentRuns.slice(0, 8).map((run) => ({
        ...run,
        output: this.redactLocalOutput(run.output).slice(-outputLimit)
      })),
      recentTransactions: recentTransactions.slice(0, 12),
      captureDrafts: saved.captureDrafts ?? [],
      proposalReplayIds: Array.isArray(saved.proposalReplayIds) ? saved.proposalReplayIds.filter(
        (value) => typeof value === "string" && (/^vcg-[a-z-]+-\d+-[a-f0-9]{8}$/.test(value) || /^vc4-[a-z-]+-[a-f0-9]{24}$/.test(value))
      ).slice(0, 256) : []
    };
    if (!isSafeMapUrl(this.settings.mapUrl)) this.settings.mapUrl = DEFAULT_SETTINGS.mapUrl;
  }
  async saveSettings() {
    if (this.unloading) return;
    const snapshot = structuredClone(this.settings);
    const saved = this.settingsSaveQueue.then(() => {
      if (!this.unloading) return this.saveData(snapshot);
    });
    this.settingsSaveQueue = saved.catch(() => void 0);
    await saved;
  }
  executionTarget() {
    const adapter = this.app.vault.adapter;
    return adapter instanceof import_obsidian3.FileSystemAdapter ? `${(0, import_node_os.hostname)()} \xB7 ${adapter.getBasePath()}` : "No verified local filesystem target";
  }
  async activateView(section) {
    if (this.unloading) return;
    let leaf;
    if (this.activationPromise) {
      leaf = await this.activationPromise;
    } else {
      const activation = this.activateControlPlaneLeaf();
      this.activationPromise = activation;
      try {
        leaf = await activation;
      } finally {
        if (this.activationPromise === activation) this.activationPromise = null;
      }
    }
    if (!this.unloading && section && leaf.view instanceof ControlPlaneView) await leaf.view.navigateTo(section);
  }
  async activateControlPlaneLeaf() {
    let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = this.app.workspace.getLeaf("tab");
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
      if (this.unloading) {
        if (leaf.getViewState().type === VIEW_TYPE) leaf.detach();
        return leaf;
      }
    }
    if (this.unloading) return leaf;
    await this.app.workspace.revealLeaf(leaf);
    return leaf;
  }
  async setActiveRoute(route) {
    if (!isPrimaryRoute(route)) return;
    this.settings.activeRoute = route;
    await this.saveSettings();
    await this.refreshViews();
  }
  async setActiveContextProfile(profile) {
    this.settings.activeContextProfile = profile;
    await this.saveSettings();
    await this.refreshViews(`Context profile changed to ${profile}.`);
  }
  async refreshViews(announcement) {
    if (this.unloading) return;
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      if (this.unloading) return;
      const view = leaf.view;
      if (view instanceof ControlPlaneView) await view.render(announcement);
    }
    for (const child of [...this.mountedControlBlocks]) {
      if (this.unloading) return;
      child.refresh();
    }
    await this.updateStatusButton();
  }
  scheduleRefresh(delay = 80) {
    if (this.unloading) return;
    if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
    this.refreshTimer = window.setTimeout(() => {
      this.refreshTimer = null;
      if (this.unloading) return;
      this.applyProfilesToAllLeaves();
      void this.refreshViews();
    }, delay);
  }
  openCommandSearch(opener, announce) {
    if (this.unloading) return;
    let modal;
    modal = new ControlActionSearchModal(this.app, {
      actions: CONTROL_ACTIONS,
      favoriteActionIds: this.settings.favoriteActionIds,
      recentActions: this.settings.recentActions,
      opener,
      getAvailability: (action) => this.getAvailability(action),
      onChoose: (action) => void this.executeAction(action.id, "view"),
      onUnavailable: (action, reason) => {
        new import_obsidian3.Notice(reason, 7e3);
        void this.tryRecordRecentAction(action.id, false);
        announce(`${action.title} is unavailable. ${reason}`);
      },
      onDismiss: () => {
        this.pendingCommandSearchModals.delete(modal);
        announce("Command search closed.");
        if (this.pendingCommandSearchModals.size === 0 && this.commandSearchRefreshPending) {
          this.commandSearchRefreshPending = false;
          window.setTimeout(() => {
            if (!this.unloading) void this.refreshViews();
          }, 50);
        }
      }
    });
    this.pendingCommandSearchModals.add(modal);
    modal.open();
  }
  async toggleFavoriteAction(actionId) {
    if (!ACTION_BY_ID.has(actionId)) return;
    const selected = this.settings.favoriteActionIds.includes(actionId);
    if (!selected && this.settings.favoriteActionIds.length >= 12) {
      new import_obsidian3.Notice("Favorites are limited to 12 compiled actions.", 6e3);
      this.announceToViews("Favorites remain unchanged; the 12-action limit is reached.");
      return;
    }
    const next = selected ? this.settings.favoriteActionIds.filter((candidate) => candidate !== actionId) : [...this.settings.favoriteActionIds, actionId];
    this.settings.favoriteActionIds = normalizeFavoriteActionIds(next, ACTION_BY_ID.keys());
    await this.saveSettings();
    const title = ACTION_BY_ID.get(actionId)?.title ?? actionId;
    await this.refreshViews(`${title} ${selected ? "removed from" : "added to"} favorites.`);
  }
  getEntityIndex() {
    if (this.entityIndex) return this.entityIndex;
    this.entityIndex = buildEntityIndex(
      this.app.vault.getMarkdownFiles().filter((file) => deriveEntityType(file.path) !== null).map((file) => ({
        path: file.path,
        basename: file.basename,
        frontmatter: asRecord(this.app.metadataCache.getFileCache(file)?.frontmatter)
      }))
    );
    return this.entityIndex;
  }
  async openEntityPath(path) {
    if (this.unloading) return false;
    if (!deriveEntityType(path)) {
      new import_obsidian3.Notice("Entity navigation blocked a path outside the compiled roots.", 7e3);
      return false;
    }
    try {
      await this.openFile(this.fileAt(path));
      return !this.unloading;
    } catch (error) {
      if (!this.unloading) new import_obsidian3.Notice(error instanceof Error ? error.message : String(error), 7e3);
      return false;
    }
  }
  async openLookupGaps() {
    try {
      const file = this.fileAt(VAULT_PATHS.campaignGaps);
      if (!file) throw new Error("The recorded campaign gap register is unavailable. Use scoped Quick Search to inspect the existing sources.");
      await this.app.workspace.openLinkText(`${file.path}#Exact gap register`, "", false);
    } catch (error) {
      new import_obsidian3.Notice(error instanceof Error ? error.message : String(error), 7e3);
    }
  }
  invalidateEntityIndex() {
    this.entityIndex = null;
    if (this.settings.activeRoute === "world") this.scheduleRefresh();
  }
  isEntityScopePath(path) {
    if (deriveEntityType(path)) return true;
    return ENTITY_ROOT_REGISTRY.some(
      ({ root }) => path === root || path.startsWith(`${root}/`) || root.startsWith(`${path}/`)
    );
  }
  announceToViews(message) {
    if (this.unloading) return;
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      if (leaf.view instanceof ControlPlaneView) leaf.view.announce(message);
    }
  }
  async readLiveState() {
    const stateFile = this.fileAt(CURRENT_STATE_PATH);
    const frontmatter2 = stateFile ? asRecord(this.app.metadataCache.getFileCache(stateFile)?.frontmatter) : {};
    const latestValue = frontmatter2.last_played_record;
    const latestTarget = wikilinkTarget(latestValue);
    const latestFile = latestTarget ? this.app.metadataCache.getFirstLinkpathDest(latestTarget, CURRENT_STATE_PATH) : null;
    const nextSession = parseExplicitNextSession(frontmatter2.next_session);
    const active = this.activeSession();
    return {
      latestLabel: wikilinkLabel(latestValue) || latestFile?.basename || "UNRESOLVED",
      latestFile,
      nextSession,
      deploymentMode: normalizeDeployment(frontmatter2.deployment_mode),
      openLeadTasks: await this.countOpenTasks(CURRENT_LEADS_PATH),
      stateModified: stateFile?.stat.mtime ?? null,
      activeSessionRoom: active?.roomPath ?? null,
      activeSessionName: active?.displayName ?? null
    };
  }
  async countOpenTasks(path) {
    const file = this.fileAt(path);
    if (!file) return 0;
    const content = await this.app.vault.cachedRead(file);
    return (content.match(/^\s*[-*]\s+\[ \]\s+/gm) ?? []).length;
  }
  createActionButton(action, source, focusKey, compact = false, owner) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "vc-control-action";
    button.toggleClass("is-compact", compact);
    button.dataset.action = action.id;
    if (focusKey) button.dataset.vcFocus = focusKey;
    button.dataset.search = [
      action.id,
      action.title,
      action.description,
      action.group,
      action.route,
      action.verb,
      ...action.keywords ?? []
    ].join(" ").toLowerCase();
    const availability = this.getAvailability(action);
    const running = this.runningActions.has(action.id);
    const titleId = `vc-control-action-title-${crypto.randomUUID()}`;
    const descriptionId = `vc-control-action-description-${crypto.randomUUID()}`;
    const reasonId = availability.reason ? `vc-control-action-reason-${crypto.randomUUID()}` : null;
    button.setAttribute("aria-disabled", String(!availability.available));
    button.setAttribute("aria-busy", String(running));
    button.setAttribute("aria-labelledby", titleId);
    button.setAttribute("aria-describedby", [descriptionId, reasonId].filter(Boolean).join(" "));
    if (availability.reason) button.setAttribute("title", availability.reason);
    const icon = button.createSpan({ cls: "vc-control-action-icon" });
    icon.setAttr("aria-hidden", "true");
    (0, import_obsidian3.setIcon)(icon, running ? "loader-circle" : action.icon);
    const copy = button.createSpan({ cls: "vc-control-action-copy" });
    copy.createSpan({ cls: "vc-control-action-title", text: action.title, attr: { id: titleId } });
    copy.createSpan({
      cls: "vc-control-action-description",
      text: action.description,
      attr: { id: descriptionId }
    });
    if (availability.reason && reasonId) {
      copy.createSpan({
        cls: "vc-control-action-reason",
        text: `${availability.available ? "Fallback" : "Unavailable"}: ${availability.reason}`,
        attr: { id: reasonId }
      });
    }
    const state = button.createSpan({
      cls: "vc-control-action-state",
      text: running ? "RUNNING" : availability.available ? action.verb : "UNAVAILABLE"
    });
    if (running) button.addClass("is-running");
    const onClick = () => void this.executeAction(action.id, source);
    if (owner) owner.registerDomEvent(button, "click", onClick);
    else button.addEventListener("click", onClick);
    return button;
  }
  registerControlBlock(child) {
    this.mountedControlBlocks.add(child);
  }
  unregisterControlBlock(child) {
    this.mountedControlBlocks.delete(child);
  }
  refreshActionButton(button, action) {
    const availability = this.getAvailability(action);
    const running = this.runningActions.has(action.id);
    button.setAttribute("aria-disabled", String(!availability.available));
    button.setAttribute("aria-busy", String(running));
    button.toggleClass("is-running", running);
    if (availability.reason) button.setAttribute("title", availability.reason);
    else button.removeAttribute("title");
    const description = button.querySelector(".vc-control-action-description");
    const copy = button.querySelector(".vc-control-action-copy");
    let reason = button.querySelector(".vc-control-action-reason");
    if (availability.reason && copy) {
      reason ??= copy.createSpan({
        cls: "vc-control-action-reason",
        attr: { id: `vc-control-action-reason-${crypto.randomUUID()}` }
      });
      reason.setText(`${availability.available ? "Fallback" : "Unavailable"}: ${availability.reason}`);
    } else {
      reason?.remove();
      reason = null;
    }
    button.setAttribute("aria-describedby", [description?.id, reason?.id].filter(Boolean).join(" "));
    button.querySelector(".vc-control-action-state")?.setText(
      running ? "RUNNING" : availability.available ? action.verb : "UNAVAILABLE"
    );
    const icon = button.querySelector(".vc-control-action-icon");
    if (icon) (0, import_obsidian3.setIcon)(icon, running ? "loader-circle" : action.icon);
  }
  async renderAdStatblock(source, element, sourcePath) {
    element.empty();
    element.addClass("vc-ad-statblock-host");
    const spec = parseAdStatblock(source);
    const section = element.createEl("section", { cls: "vc-ad-statblock" });
    const titleId = `vc-ad-statblock-title-${crypto.randomUUID()}`;
    section.setAttr("aria-labelledby", titleId);
    const header = section.createEl("header", { cls: "vc-ad-statblock-header" });
    header.createEl("h3", { text: spec.title, attr: { id: titleId } });
    header.createSpan({ text: "REFERENCE / NON-EXECUTABLE MARKDOWN" });
    const body = section.createDiv({ cls: "vc-ad-statblock-body" });
    const safeMarkdown = sanitizeAdStatblockMarkdown(spec.markdown);
    if (!safeMarkdown) {
      body.createEl("p", { cls: "vc-control-empty", text: "No statblock details were supplied." });
      return;
    }
    try {
      await import_obsidian3.MarkdownRenderer.render(this.app, safeMarkdown, body, sourcePath, this);
    } catch (error) {
      body.empty();
      const alert = body.createEl("div", { cls: "vc-control-block-error", attr: { role: "alert" } });
      alert.createEl("strong", { text: "Statblock rendering failed" });
      alert.createEl("p", { text: error instanceof Error ? error.message : String(error) });
    }
  }
  getAvailability(action) {
    if (this.runningActions.has(action.id)) return { available: false, reason: "Action is already running." };
    if (action.desktopOnly && !import_obsidian3.Platform.isDesktopApp) return { available: false, reason: "Desktop Obsidian is required." };
    if (EVIDENCE_LEDGER_ACTIONS.has(action.id) && !this.settings.evidenceLedgerEnabled) {
      return { available: false, reason: "The append-only Evidence Ledger feature is disabled in Control Plane settings." };
    }
    if (SESSION_LIFECYCLE_ACTIONS.has(action.id) && !this.settings.sessionLifecycleEnabled) {
      return { available: false, reason: "The explicit Session Lifecycle feature is disabled in Control Plane settings." };
    }
    if (TABLE_OPERATION_ACTIONS.has(action.id) && !this.settings.tableOperationsEnabled) {
      return { available: false, reason: "Contextual Table Operations are disabled in Control Plane settings." };
    }
    if (action.id === "apply-reviewed-world-state" && !this.settings.worldStatePropagationEnabled) {
      return {
        available: false,
        reason: "Reviewed world-state application is disabled; complete a rollback drill before enabling it."
      };
    }
    if (action.id === "open-ai-workbench" && !this.settings.aiWorkbenchEnabled) {
      return { available: false, reason: "The proposal-only AI Workbench is disabled in Control Plane settings." };
    }
    if ((action.id === "queue-audio" || action.id === "start-audio-recorder") && !this.settings.audioIntegrationEnabled) {
      return { available: false, reason: "The optional local audio capability is disabled in Control Plane settings." };
    }
    if ((action.id === "generate-handoff" || action.id === "reveal-reviewed-handout") && !this.settings.handoffExportEnabled) {
      return { available: false, reason: "The player-safe handoff capability is disabled in Control Plane settings." };
    }
    if (action.id === "open-veiled-map" && !this.settings.mapIntegrationEnabled) {
      return { available: false, reason: "The optional loopback map capability is disabled in Control Plane settings." };
    }
    switch (action.kind) {
      case "note":
        return this.fileAt(action.target ?? "") ? { available: true } : { available: false, reason: `Missing note: ${action.target ?? "unknown"}` };
      case "dynamic-note": {
        const target = this.resolveDynamicFile(action.target ?? "");
        return target.available;
      }
      case "command":
        return action.target && this.commandAvailable(action.target) ? { available: true } : { available: false, reason: `Required plugin command is unavailable: ${action.target ?? "unknown"}` };
      case "integration":
        return resolveWebViewerActionUrl(action.id, action.target, this.settings.mapUrl) ? { available: true } : { available: false, reason: "The compiled Web Viewer URL is invalid or outside its allowlist." };
      case "session-picker":
        return isSessionRoomPickerAction(action) ? { available: true } : { available: false, reason: "Only the fixed active-room chooser is available." };
      case "workflow":
        if ([
          "create-managed-note",
          "capture-quick-inbox",
          "queue-canon-proposal",
          "review-evidence",
          "generate-handoff",
          "reveal-reviewed-handout",
          "review-world-state-proposals",
          "apply-reviewed-world-state",
          "open-ai-workbench"
        ].includes(action.id)) {
          return { available: true };
        }
        return this.activeSession() ? { available: true } : { available: false, reason: "Select an explicit active session room first." };
      case "script":
        if (!this.settings.automationEnabled) return { available: false, reason: "Local automation is disabled in plugin settings." };
        if (!import_obsidian3.Platform.isMacOS) {
          return { available: false, reason: "The reviewed automation wrapper currently requires macOS/POSIX process tools." };
        }
        if (!(this.app.vault.adapter instanceof import_obsidian3.FileSystemAdapter)) {
          return { available: false, reason: "The vault has no local filesystem adapter." };
        }
        return this.fileAt(VAULT_PATHS.controlWrapper) ? { available: true } : { available: false, reason: `Missing ${VAULT_PATHS.controlWrapper}.` };
      case "external":
        return action.target && /^https?:\/\//i.test(action.target) ? { available: true } : { available: false, reason: "External URL is invalid." };
      default:
        return { available: true };
    }
  }
  async executeAction(actionId, source) {
    if (this.unloading) return;
    const action = ACTION_BY_ID.get(actionId);
    if (!action) {
      new import_obsidian3.Notice(`Veiled Chicago Control Plane: unknown action '${actionId || "(empty)"}'.`);
      return;
    }
    const sourceBlock = this.sourceBlockReason(action, source);
    if (sourceBlock) {
      new import_obsidian3.Notice(sourceBlock);
      await this.tryRecordRecentAction(action.id, false);
      this.announceToViews(`${action.title} was blocked by action-source policy.`);
      return;
    }
    const availability = this.getAvailability(action);
    if (!availability.available) {
      new import_obsidian3.Notice(availability.reason ?? `${action.title} is unavailable.`);
      await this.tryRecordRecentAction(action.id, false);
      this.announceToViews(`${action.title} is unavailable. ${availability.reason ?? ""}`.trim());
      return;
    }
    if (action.confirm && (action.id === "start-audio-recorder" || this.settings.confirmScriptActions)) {
      let modal;
      modal = new ConfirmActionModal(
        this.app,
        `${action.confirm} Target: ${this.executionTarget()}`,
        () => {
          if (this.unloading) return;
          const currentSourceBlock = this.sourceBlockReason(action, source);
          if (currentSourceBlock) {
            new import_obsidian3.Notice(currentSourceBlock);
            void this.tryRecordRecentAction(action.id, false);
            return;
          }
          const currentAvailability = this.getAvailability(action);
          if (!currentAvailability.available) {
            new import_obsidian3.Notice(currentAvailability.reason ?? `${action.title} is unavailable.`);
            void this.tryRecordRecentAction(action.id, false);
            return;
          }
          void this.performAndRecordAction(action);
        },
        (confirmed) => {
          this.pendingConfirmationModals.delete(modal);
          if (confirmed || this.unloading) return;
          void this.tryRecordRecentAction(action.id, false);
          this.announceToViews(`${action.title} was canceled.`);
        }
      );
      this.pendingConfirmationModals.add(modal);
      modal.open();
      return;
    }
    await this.performAndRecordAction(action);
  }
  async performAndRecordAction(action) {
    if (this.unloading) return;
    try {
      await this.performAction(action);
      if (this.unloading) return;
      if (action.kind === "session-picker") {
        this.announceToViews("Active room chooser opened. Select a room or cancel.");
        return;
      }
      const success = action.kind !== "script" || this.settings.recentRuns.find((record) => record.actionId === action.id)?.ok === true;
      await this.tryRecordRecentAction(action.id, success);
      if (this.unloading) return;
      const outcome = success ? successfulActionReceipt(action).announcement : "attention required";
      this.announceToViews(`${action.title}: ${outcome}.`);
    } catch (error) {
      if (this.unloading) return;
      await this.tryRecordRecentAction(action.id, false);
      this.reportActionError(action.title, error);
    }
  }
  async tryRecordRecentAction(actionId, success) {
    if (this.unloading) return;
    try {
      await this.recordRecentAction(actionId, success);
    } catch (error) {
      if (this.unloading) return;
      new import_obsidian3.Notice(
        `Activity receipt could not be saved: ${error instanceof Error ? error.message : String(error)}`,
        1e4
      );
    }
  }
  async recordRecentAction(actionId, success) {
    this.settings.recentActions = normalizeRecentActions(
      [{ actionId, success, timestamp: (/* @__PURE__ */ new Date()).toISOString() }, ...this.settings.recentActions],
      ACTION_BY_ID.keys()
    );
    await this.saveSettings();
    if (this.pendingCommandSearchModals.size === 0) {
      await this.refreshViews();
    } else {
      this.commandSearchRefreshPending = true;
    }
  }
  reportActionError(title, error) {
    if (this.unloading) return;
    const message = error instanceof Error ? error.message : String(error);
    new import_obsidian3.Notice(`${title}: ${message}`, 12e3);
    this.announceToViews(`${title} failed. ${message}`);
  }
  async performAction(action) {
    switch (action.kind) {
      case "view":
        await this.activateView(action.target);
        break;
      case "session-picker":
        if (!isSessionRoomPickerAction(action)) throw new Error("Only the fixed active-room chooser is available.");
        this.openSessionRoomSelector();
        break;
      case "note":
        await this.openFile(this.fileAt(action.target ?? ""));
        break;
      case "dynamic-note": {
        const resolution = this.resolveDynamicFile(action.target ?? "");
        await this.openFile(resolution.file);
        break;
      }
      case "command":
        if (!action.target || !this.executeCommand(action.target)) {
          throw new Error(`Could not execute the fixed command adapter for ${action.title}.`);
        }
        break;
      case "integration":
        await this.openWebViewer(action);
        break;
      case "external":
        if (action.target) openExternalUrl(action.target);
        break;
      case "workflow":
        await this.executeWorkflow(action.id);
        break;
      case "script":
        await this.runScriptAction(action);
        break;
    }
  }
  async openFile(file, preserveWorkspace = false) {
    if (this.unloading) return;
    if (!file) {
      throw new Error("The requested campaign note could not be resolved.");
    }
    let existing = null;
    this.app.workspace.iterateAllLeaves((leaf2) => {
      if (existing) return;
      const view = leaf2.view;
      if (view instanceof import_obsidian3.FileView && view.file?.path === file.path) existing = leaf2;
    });
    if (existing) {
      await this.app.workspace.revealLeaf(existing);
      return;
    }
    const leaf = this.app.workspace.getLeaf(preserveWorkspace || this.settings.openNotesInNewTab ? "tab" : false);
    await leaf.openFile(file, { active: true });
    if (this.unloading) return;
    await this.app.workspace.revealLeaf(leaf);
  }
  async openWebViewer(action) {
    const url = resolveWebViewerActionUrl(action.id, action.target, this.settings.mapUrl);
    if (!url) throw new Error(`The compiled Web Viewer URL for ${action.title} is invalid or outside its allowlist.`);
    await this.activateWebViewerLeaf(url);
  }
  async activateWebViewerLeaf(url) {
    if (this.unloading || !this.webViewerController) throw new Error(WEB_VIEWER_CANCELLED_MESSAGE);
    return await this.webViewerController.open(url);
  }
  resolveDynamicFile(target) {
    const stateFile = this.fileAt(CURRENT_STATE_PATH);
    const frontmatter2 = stateFile ? asRecord(this.app.metadataCache.getFileCache(stateFile)?.frontmatter) : {};
    if (target === "latest-played") {
      const link = wikilinkTarget(frontmatter2.last_played_record);
      const file = link ? this.app.metadataCache.getFirstLinkpathDest(link, CURRENT_STATE_PATH) : null;
      return file ? { file, available: { available: true } } : { file: null, available: { available: false, reason: "No latest played journal resolves from current state." } };
    }
    if (target === "next-session") {
      const next = parseExplicitNextSession(frontmatter2.next_session);
      if (next === null) {
        return {
          file: null,
          available: { available: false, reason: "Current State has no valid positive-integer next_session declaration." }
        };
      }
      const path = sessionControlRoomPath(next);
      const file = this.fileAt(path);
      return file ? { file, available: { available: true } } : { file: null, available: { available: false, reason: `Declared next session has no control room: ${path}` } };
    }
    const active = this.activeSession();
    const suffixes = {
      "active-session-control": "Control Room",
      "active-session-preflight": "Preflight",
      "active-session-readiness": "Readiness Board",
      "active-session-review": "Promotion Review"
    };
    const suffix = suffixes[target];
    if (suffix) {
      if (!active) {
        return {
          file: null,
          available: { available: false, reason: "No explicit active session room is selected." }
        };
      }
      const path = `${active.roomPath}/${active.displayName} ${suffix}.md`;
      const file = this.fileAt(path);
      return file ? { file, available: { available: true } } : { file: null, available: { available: false, reason: `Active room is missing ${suffix}: ${path}` } };
    }
    return { file: null, available: { available: false, reason: `Unknown dynamic target: ${target}` } };
  }
  getHealthChecks() {
    const active = this.activeSession();
    const fixedTools = [
      ["Obsidian CLI", "/opt/homebrew/bin/obsidian"],
      ["n8n", "/opt/homebrew/bin/n8n"],
      ["ffmpeg", "/opt/homebrew/bin/ffmpeg"],
      ["whisper-cli", "/opt/homebrew/bin/whisper-cli"]
    ];
    const checks = [
      {
        label: "Active session registry",
        state: active ? "pass" : "attention",
        detail: active ? `${active.displayName} \xB7 ${active.roomPath}` : "Not selected; filename inference remains disabled."
      },
      {
        label: "AI mutation policy",
        state: "info",
        detail: "Plugin mutations are proposal-only; external AI/provider enforcement is not verified."
      },
      {
        label: "Context profile",
        state: "info",
        detail: `${this.settings.activeContextProfile}; guarded configuration, not provider-enforced.`
      },
      {
        label: "Ollama contract",
        state: "info",
        detail: "Expected at 127.0.0.1:11434; this plugin performs no background network probe."
      },
      {
        label: "Automation wrapper",
        state: this.fileAt(VAULT_PATHS.controlWrapper) ? "pass" : "attention",
        detail: this.fileAt(VAULT_PATHS.controlWrapper) ? "Fixed-action wrapper present." : `${VAULT_PATHS.controlWrapper} is missing.`
      }
    ];
    for (const [label, path] of fixedTools) {
      checks.push({
        label,
        state: (0, import_node_fs.existsSync)(path) ? "pass" : "attention",
        detail: (0, import_node_fs.existsSync)(path) ? `Available at ${path}.` : `Not found at reviewed path ${path}.`
      });
    }
    checks.push({
      label: "Whisper model",
      state: (0, import_node_fs.existsSync)(`${process.env.HOME ?? ""}/.cache/openwhispr/whisper-models/ggml-base.bin`) ? "pass" : "attention",
      detail: "Transcription remains receipt-only until a separate reviewed runner is enabled."
    });
    return checks;
  }
  activeSession() {
    if (!this.settings.activeSessionRoom || !this.settings.activeSessionName) return null;
    try {
      const roomPath = normalizeSessionRoomPath(this.settings.activeSessionRoom);
      const displayName = normalizeSessionDisplayName(roomPath, this.settings.activeSessionName);
      const folder = this.app.vault.getAbstractFileByPath(roomPath);
      if (!(folder instanceof import_obsidian3.TFolder) || folder.name !== displayName) return null;
      return { roomPath, displayName };
    } catch {
      return null;
    }
  }
  async executeWorkflow(id) {
    switch (id) {
      case "create-managed-note":
        this.openManagedNoteWizard();
        return;
      case "capture-quick-inbox":
        this.openQuickCapture();
        return;
      case "capture-table-fact":
        this.openEvidenceCapture({
          title: "Capture table fact",
          description: "Record one observed table fact. The append-only record and its receipt do not change canon.",
          evidenceType: "table-fact",
          authorityMode: "played-observation",
          runtimeOrigin: "control-plane:table-fact",
          payloadLabel: "Verbatim observed fact",
          defaultAudience: "dm"
        });
        return;
      case "capture-selection-evidence":
        await this.openSelectionEvidenceCapture();
        return;
      case "capture-open-question":
        this.openEvidenceCapture({
          title: "Capture open question",
          description: "Record the unresolved question exactly. No answer or consequence is inferred.",
          evidenceType: "open-question",
          authorityMode: "played-observation",
          runtimeOrigin: "control-plane:open-question",
          payloadLabel: "Unresolved question",
          defaultAudience: "dm"
        });
        return;
      case "capture-ruling":
        this.openEvidenceCapture({
          title: "Capture ruling",
          description: "Record the explicit table ruling and who made it. Canonical rules notes remain unchanged.",
          evidenceType: "ruling",
          authorityMode: "dm-ruling",
          runtimeOrigin: "control-plane:ruling",
          payloadLabel: "Verbatim ruling",
          defaultAudience: "both"
        });
        return;
      case "queue-canon-proposal":
        await this.openCanonProposalQueue();
        return;
      case "review-evidence":
        await this.openEvidenceReview();
        return;
      case "scaffold-active-session-room":
        this.proposeSessionScaffold();
        return;
      case "capture-player-declaration":
        this.openDeclarationCapture();
        return;
      case "select-player-declaration":
        await this.openDeclarationSelection();
        return;
      case "generate-session-run":
        await this.proposeSessionRun();
        return;
      case "capture-live-event":
        this.openEventCapture();
        return;
      case "propose-local-transcription":
        this.openTranscriptionRequest();
        return;
      case "prepare-session":
        await this.prepareSelectedSession();
        return;
      case "run-session-preflight":
        await this.runSessionPreflight();
        return;
      case "start-session":
        await this.transitionActiveSession("live", "Start session");
        await this.openRequiredSessionSurfaces();
        return;
      case "pause-session":
        await this.openPauseSession();
        return;
      case "resume-active-session":
        await this.resumeActiveSession();
        return;
      case "end-session":
        await this.endActiveSession();
        return;
      case "generate-handoff":
        await this.openPlayerHandoff("generate");
        return;
      case "open-table-operations":
        await this.openTableOperations();
        return;
      case "record-table-state":
        this.openTableStateCapture();
        return;
      case "queue-audio":
        this.openAudioQueue();
        return;
      case "reveal-reviewed-handout":
        await this.openPlayerHandoff("reveal");
        return;
      case "report-integration-failure":
        this.openEvidenceCapture({
          title: "Report integration failure",
          description: "Record the unavailable capability and exact observed failure. This never records fabricated success.",
          evidenceType: "integration-failure",
          authorityMode: "played-observation",
          runtimeOrigin: "control-plane:integration-failure",
          payloadLabel: "Observed integration failure",
          defaultAudience: "dm"
        });
        return;
      case "review-world-state-proposals":
        await this.openFile(this.fileAt(VAULT_PATHS.reviewQueueBase));
        return;
      case "apply-reviewed-world-state":
        throw new Error(
          "No reviewed world-state application packet is selected. Open Reconciliation Queue and supply an exact fresh approval plus rollback manifest first."
        );
      case "open-ai-workbench":
        await this.openAiWorkbench();
        return;
      default:
        new import_obsidian3.Notice(`Unknown workflow action: ${id}`);
    }
  }
  openManagedNoteWizard() {
    const editorView = this.app.workspace.getActiveViewOfType(import_obsidian3.MarkdownView);
    let selection = null;
    let selectionError = null;
    if (editorView?.file && editorView.editor.getSelection()) {
      if (editorView.file.stat.size > 2 * 1024 * 1024) selectionError = "Selected source exceeds two MiB.";
      else selection = { sourcePath: editorView.file.path, sourceText: editorView.editor.getValue(), selectedText: editorView.editor.getSelection(), from: { ...editorView.editor.getCursor("from") }, to: { ...editorView.editor.getCursor("to") } };
    }
    const options = Object.fromEntries(MANAGED_NOTE_SCHEMAS.map((schema) => [schema.id, schema.title]));
    this.openWorkflowModal(
      "Create managed note",
      `Choose a schema and title. Research preserves text selected before opening this wizard${selection ? "; a source selection is ready" : "; no source selection is active"}. Continuity correction can bind an original capture or an explicit candidate replacement. Every result remains pending review material.`,
      [
        { id: "schema", label: "Note type", type: "select", required: true, value: MANAGED_NOTE_SCHEMAS[0]?.id, options },
        { id: "title", label: "Title", type: "text", required: true, placeholder: "Canonical display title" }
      ],
      "Continue",
      (values) => {
        const schemaId = stringValue(values, "schema");
        const title = stringValue(values, "title");
        const schema = MANAGED_NOTE_SCHEMAS.find((candidate) => candidate.id === schemaId);
        if (!schema) throw new Error("The selected note schema is unavailable.");
        if (schemaId === "research" && selectionError) throw new Error(selectionError);
        if (schemaId === "research" && selection && editorView) {
          validateSupportingTextSelection(selection);
          this.openSupportingTextReview(title, selection, editorView);
          return;
        }
        const openSchemaForm = () => window.setTimeout(() => {
          if (this.unloading) return;
          this.openWorkflowModal(
            schema.title,
            `${schema.description} The result remains draft/future until separately reviewed.`,
            schema.fields.map((field) => ({
              id: field.id,
              label: field.label,
              type: "text",
              required: field.required,
              placeholder: field.placeholder,
              value: field.defaultValue
            })),
            "Review proposal",
            (fieldValues) => {
              const proposal = buildManagedNoteProposal({
                schemaId,
                title,
                fields: Object.fromEntries(
                  Object.entries(fieldValues).map(([key, value]) => [key, typeof value === "string" ? value : String(value)])
                ),
                createdDate: this.today(),
                proposalId: this.proposalId("note")
              });
              this.reviewProposal(proposal);
            }
          );
        }, 0);
        if (schemaId === "correction") {
          let dismissed = false;
          this.openWorkflowModal(
            "Continuity correction",
            "Choose a general source note or an explicit record relation. The new note does not rewrite evidence, change typed candidate status, or promote canon.",
            [{ id: "relation", label: "Correction type", type: "select", required: true, value: "capture", options: { general: "General correction note", capture: "Amend an original capture", supersession: "Record an explicit candidate replacement" } }],
            "Continue",
            (values2) => {
              if (this.unloading || dismissed) return;
              const relation = stringValue(values2, "relation");
              if (relation === "general") {
                openSchemaForm();
                return;
              }
              return this.openManagedRecordRelation(title, relation, () => dismissed);
            },
            void 0,
            () => {
              dismissed = true;
            }
          );
          return;
        }
        openSchemaForm();
      }
    );
  }
  openSupportingTextReview(title, selection, editorView) {
    let dismissed = false;
    const checkEditor = () => {
      if (this.unloading) throw new Error("The Control Plane unloaded before source review.");
      if (editorView.file?.path !== selection.sourcePath || editorView.editor.getValue() !== selection.sourceText) throw new Error("The selected editor source changed. Save it and capture a fresh selection.");
    };
    const check = async () => {
      checkEditor();
      const source = this.fileAt(selection.sourcePath);
      if (!source || await this.app.vault.read(source) !== selection.sourceText) throw new Error("The selected source is unsaved, missing or changed. Save it and capture a fresh selection.");
      checkEditor();
      validateSupportingTextSelection(selection);
    };
    this.openWorkflowModal(
      "Review selected supporting text",
      "The exact selection, source identity and original UTF-16 range will be preserved in a pending Research note. Source and editor bytes are checked again before execution.",
      [
        { id: "selection", label: "Exact selected wording", type: "textarea", value: selection.selectedText, readOnly: true },
        { id: "reviewer", label: "Capture reviewer", type: "text", required: true }
      ],
      "Review research note",
      async (values) => {
        await check();
        if (dismissed || this.unloading) return;
        const proposal = buildSupportingTextProposal({ title, reviewer: stringValue(values, "reviewer"), selection, createdDate: this.today(), proposalId: this.proposalId("source-selection") });
        this.reviewProposal(proposal, check, void 0, checkEditor);
      },
      void 0,
      () => {
        dismissed = true;
      }
    );
  }
  async openManagedRecordRelation(title, relation, cancelled = () => false) {
    if (this.unloading || cancelled()) return;
    if (relation !== "capture" && relation !== "supersession") throw new Error("Choose an explicit correction relation.");
    const ledgerPath = relation === "capture" ? VAULT_PATHS.evidenceLedger : VAULT_PATHS.proposalLedger;
    const file = this.fileAt(ledgerPath);
    if (!file || file.stat.size > 2 * 1024 * 1024) throw new Error("The required record ledger is missing or exceeds two MiB.");
    const snapshot = await this.readOptionalLedger(ledgerPath);
    if (this.unloading || cancelled()) return;
    if (!snapshot || new TextEncoder().encode(snapshot).byteLength > 2 * 1024 * 1024) throw new Error("The required record ledger is empty or exceeds two MiB.");
    const kind = relation === "capture" ? "evidence" : "proposal";
    const all = parseLedgerJsonl(snapshot, { allowedRecordKinds: [kind, "conflict"] });
    if (all.length > 512) throw new Error("Record selection exceeds 512 records.");
    const records = all.filter((record) => record.recordKind === kind);
    const options = Object.fromEntries([["", "Choose an exact record ID"], ...records.map((record) => [record.id, `${record.id} \xB7 ${record.recordKind === "evidence" ? record.sessionOrConcern : record.recordKind === "proposal" ? record.targetPath : ""}`])]);
    if (!records.length) throw new Error("No records are available for this relation.");
    const check = async () => {
      if (this.unloading || await this.readOptionalLedger(ledgerPath) !== snapshot) throw new Error("The record ledger changed after selection. Reopen the relation review.");
      if (this.unloading) throw new Error("The Control Plane unloaded during relation review.");
    };
    const recordFields = relation === "capture" ? [{ id: "originalId", label: "Original evidence ID", type: "select", required: true, value: "", options }, { id: "wording", label: "Correction wording", type: "textarea", required: true }] : [{ id: "earlierId", label: "Earlier candidate ID", type: "select", required: true, value: "", options }, { id: "replacementId", label: "Replacement candidate ID", type: "select", required: true, value: "", options }, { id: "wording", label: "Reason for replacement", type: "textarea", required: true }];
    let dismissed = false;
    this.openWorkflowModal(
      relation === "capture" ? "Amend an original capture" : "Record explicit candidate supersession",
      "Choose actual immutable record identities. The exact proposal shows original wording or both candidate diffs, fingerprints and reviewer provenance. This creates one pending correction note; existing ledgers and receipts remain intact.",
      [...recordFields, { id: "reviewer", label: "Relation reviewer", type: "text", required: true }],
      "Review correction note",
      async (values) => {
        await check();
        if (dismissed || this.unloading) return;
        const common = { title, reviewer: stringValue(values, "reviewer"), createdDate: this.today(), proposalId: this.proposalId("record-relation") };
        const proposal = relation === "capture" ? buildCaptureCorrectionProposal({ ...common, correction: stringValue(values, "wording"), originalId: stringValue(values, "originalId"), evidenceJsonl: snapshot }) : buildCandidateSupersessionProposal({ ...common, reason: stringValue(values, "wording"), earlierId: stringValue(values, "earlierId"), replacementId: stringValue(values, "replacementId"), proposalJsonl: snapshot });
        this.reviewProposal(proposal, check);
      },
      void 0,
      () => {
        dismissed = true;
      }
    );
  }
  openQuickCapture() {
    this.openCaptureWorkflow(
      "quick",
      null,
      "Quick capture",
      "Capture goes to the operations inbox as a timestamped candidate, never directly to canon.",
      [{ id: "text", label: "Capture", type: "textarea", required: true, placeholder: "Observation, question, correction, or idea" }],
      "Review proposal",
      async (values, draft) => {
        return this.reviewCaptureProposal(
          buildQuickCaptureProposal({
            text: stringValue(values, "text"),
            timestamp: draft.submittedAt,
            proposalId: captureProposalId(draft)
          }),
          draft
        );
      }
    );
  }
  async readOptionalLedger(path) {
    const candidate = this.app.vault.getAbstractFileByPath(path);
    if (candidate === null) return null;
    if (!(candidate instanceof import_obsidian3.TFile)) throw new Error(`Ledger path is not a file: ${path}`);
    return this.app.vault.read(candidate);
  }
  openEvidenceCapture(config) {
    const active = this.requireActiveSession();
    this.openCaptureWorkflow(
      config.evidenceType,
      active,
      config.title,
      config.description,
      [
        { id: "actor", label: "Actor", type: "text", required: true, placeholder: "DM, player, or table" },
        {
          id: "audience",
          label: "Audience",
          type: "select",
          required: true,
          value: config.defaultAudience ?? "dm",
          options: { dm: "DM", players: "Players", both: "Both" }
        },
        {
          id: "payload",
          label: config.payloadLabel,
          type: "textarea",
          required: true,
          placeholder: config.payloadPlaceholder
        },
        ...config.evidenceType === "table-fact" ? [
          { id: "attendance", label: "Attendance observation", type: "select", value: "none", options: { none: "Not an attendance record", present: "Present", absent: "Absent", uncertain: "Uncertain" } },
          { id: "participant", label: "Attendance participant", type: "text", description: "Required for attendance. Name only the explicitly observed participant; never infer from a portrait, sheet or encounter." },
          { id: "observationSource", label: "Attendance observation source", type: "text", description: "Required for attendance: who observed or reported this, or an exact source reference. State unknown explicitly when uncertain." }
        ] : [],
        ...config.evidenceType === "ruling" ? [
          { id: "scope", label: "Ruling scope", type: "textarea", required: true, placeholder: "Exact scene, actor, action or session covered" },
          { id: "expiry", label: "Expiry or ending condition", type: "text", required: true, placeholder: "For example: end of this scene; or explicitly unresolved" },
          { id: "citedSource", label: "Cited source", type: "text", required: true, placeholder: "Rule/source reference, or explicitly uncited / unknown" },
          { id: "laterReview", label: "Later review needed", type: "select", value: "uncertain", options: { uncertain: "Uncertain", needed: "Needed", "not-needed": "Not needed for this limited ruling" } }
        ] : []
      ],
      "Capture evidence",
      async (values, draft) => {
        const payload = `${config.payloadPrefix ?? ""}${stringValue(values, "payload")}`;
        const audience = stringValue(values, "audience");
        if (!isAudience(audience)) throw new Error("Evidence audience must be dm, players, or both.");
        const timestamp = draft.submittedAt;
        const context = captureEvidenceContext(config.evidenceType, values);
        const record = createEvidenceRecord({
          evidenceType: config.evidenceType,
          authorityMode: config.authorityMode,
          audience,
          actor: stringValue(values, "actor"),
          sessionOrConcern: active.displayName,
          source: { runtimeOrigin: config.runtimeOrigin },
          sourceSnapshotHash: sha256Hex(payload),
          payloadVerbatim: payload,
          captureTimestamp: timestamp,
          occurrenceId: draft.occurrenceId,
          ...context ? { context } : {}
        });
        await this.pinCaptureEvidence(draft, record);
        const [evidenceJsonl, receiptJsonl] = await Promise.all([
          this.readOptionalLedger(VAULT_PATHS.evidenceLedger),
          this.readOptionalLedger(VAULT_PATHS.receiptLedger)
        ]);
        const plan = buildCaptureEvidenceMutation({
          record,
          currentEvidenceJsonl: evidenceJsonl,
          currentReceiptJsonl: receiptJsonl,
          receiptActor: stringValue(values, "actor"),
          timestamp
        });
        await this.executeLedgerMutationPlan(plan, `${config.title} ${record.id}`, () => this.assertCaptureScope(draft));
      },
      (values) => {
        captureEvidenceContext(config.evidenceType, values);
      }
    );
  }
  openSelectionEvidenceCapture() {
    const active = this.requireActiveSession();
    this.openCaptureWorkflow(
      "selection",
      active,
      "Capture selection evidence",
      "Choose exactly one authority mode. Player declarations are recorded verbatim; DM live-handoff mode reads the exact Current State selection and never fabricates player intent.",
      [
        {
          id: "mode",
          label: "Authority mode",
          type: "select",
          required: true,
          value: "player-declaration",
          options: {
            "player-declaration": "player-declaration",
            "dm-selection-live-handoff": "dm-selection-live-handoff"
          }
        },
        { id: "actor", label: "Actor", type: "text", required: true, placeholder: "Player, table, or DM" },
        {
          id: "audience",
          label: "Audience (player mode)",
          type: "select",
          required: true,
          value: "both",
          options: { dm: "DM", players: "Players", both: "Both" }
        },
        {
          id: "payload",
          label: "Verbatim declaration (player mode)",
          type: "textarea",
          required: false,
          placeholder: "Required for player-declaration; ignored for DM live-handoff"
        }
      ],
      "Capture selection evidence",
      async (values, draft) => {
        const mode = stringValue(values, "mode");
        if (mode !== "player-declaration" && mode !== "dm-selection-live-handoff") {
          throw new Error("Selection authority must be player-declaration or dm-selection-live-handoff.");
        }
        const actor = stringValue(values, "actor");
        const timestamp = draft.submittedAt;
        let record;
        let sourceEvidencePath = null;
        if (mode === "player-declaration") {
          const payload = stringValue(values, "payload");
          const audience = stringValue(values, "audience");
          if (!payload.trim()) throw new Error("Player-declaration requires verbatim wording.");
          if (!isAudience(audience)) throw new Error("Selection audience must be dm, players, or both.");
          record = createEvidenceRecord({
            evidenceType: "selection",
            authorityMode: "player-declaration",
            audience,
            actor,
            sessionOrConcern: active.displayName,
            source: { runtimeOrigin: "control-plane:player-declaration-capture" },
            sourceSnapshotHash: sha256Hex(payload),
            payloadVerbatim: payload,
            captureTimestamp: timestamp
          });
        } else {
          const currentState = this.fileAt(CURRENT_STATE_PATH);
          if (!currentState) throw new Error(`DM live-handoff selection requires ${CURRENT_STATE_PATH}.`);
          const contents = await this.app.vault.read(currentState);
          const metadata = asRecord(this.app.metadataCache.getFileCache(currentState)?.frontmatter);
          const deployment = frontmatterField(contents, "deployment_mode") ?? (typeof metadata.deployment_mode === "string" ? metadata.deployment_mode.trim() : "");
          const selectedLead = frontmatterField(contents, "selected_lead") ?? (typeof metadata.selected_lead === "string" ? metadata.selected_lead.trim() : "");
          const rawNextSession = frontmatterField(contents, "next_session");
          const nextSession = parseExplicitNextSession(rawNextSession === null ? metadata.next_session : /^[1-9]\d*$/.test(rawNextSession) ? Number(rawNextSession) : null);
          if (deployment !== "dm-selected-from-live-handoff") {
            throw new Error("Current State deployment_mode is not the exact dm-selected-from-live-handoff authority.");
          }
          if (!selectedLead) throw new Error("Current State has no selected_lead for the DM live handoff.");
          if (nextSession === null || `${VAULT_PATHS.sessionsRoot}/Session ${nextSession}` !== active.roomPath) {
            throw new Error(`Current State next_session does not match the active room ${active.displayName}.`);
          }
          sourceEvidencePath = CURRENT_STATE_PATH;
          record = createEvidenceRecord({
            evidenceType: "selection",
            authorityMode: "dm-selection-live-handoff",
            audience: "dm",
            actor,
            sessionOrConcern: active.displayName,
            source: { path: CURRENT_STATE_PATH },
            sourceSnapshotHash: contentHash(contents),
            payloadVerbatim: selectedLead,
            captureTimestamp: timestamp
          });
        }
        await this.pinCaptureEvidence(draft, record);
        const [evidenceJsonl, receiptJsonl] = await Promise.all([
          this.readOptionalLedger(VAULT_PATHS.evidenceLedger),
          this.readOptionalLedger(VAULT_PATHS.receiptLedger)
        ]);
        const plan = buildCaptureEvidenceMutation({
          record,
          currentEvidenceJsonl: evidenceJsonl,
          currentReceiptJsonl: receiptJsonl,
          receiptActor: actor,
          timestamp
        });
        if (plan.status === "duplicate") {
          new import_obsidian3.Notice(`Selection evidence ${record.id} is already present; no duplicate was written.`, 7e3);
          return;
        }
        if (!plan.proposal) throw new Error("Selection evidence mutation did not produce a proposal.");
        const proposal = sourceEvidencePath ? {
          ...plan.proposal,
          evidenceSources: [{ path: sourceEvidencePath, contentHash: record.sourceSnapshotHash }]
        } : plan.proposal;
        validateProposal(proposal);
        await this.executeCandidateProposal(proposal, () => this.assertCaptureScope(draft));
      }
    );
  }
  async openEvidenceReview(scope = "active") {
    const active = this.activeSession();
    const scopeLabel = scope === "all" ? "All sessions and concerns" : active?.displayName;
    if (!scopeLabel) {
      this.openWorkflowModal("Review evidence \xB7 No active session", "Select an active session room to review its evidence, or deliberately browse all sessions and concerns.", [], "Browse all sessions", () => this.openEvidenceReview("all"));
      return;
    }
    const evidenceJsonl = await this.readOptionalLedger(VAULT_PATHS.evidenceLedger);
    if (!evidenceJsonl) throw new Error(`No evidence exists yet at ${VAULT_PATHS.evidenceLedger}.`);
    const evidenceRecords = parseLedgerJsonl(evidenceJsonl, { allowedRecordKinds: ["evidence", "conflict"] }).filter(
      (record) => record.recordKind === "evidence" && (scope === "all" || record.sessionOrConcern === scopeLabel)
    );
    if (evidenceRecords.length === 0) {
      if (scope === "all") throw new Error("No valid evidence records are available for review.");
      this.openWorkflowModal(`Review evidence \xB7 ${scopeLabel}`, "No evidence is recorded for this exact session. Older, future and unrelated evidence remains available in the all-sessions view.", [], "Browse all sessions", () => this.openEvidenceReview("all"));
      return;
    }
    const reviewsJsonl = await this.readOptionalLedger(VAULT_PATHS.reviewLedger);
    const reviews = reviewsJsonl ? parseLedgerJsonl(reviewsJsonl, { allowedRecordKinds: ["review", "conflict"] }).filter(
      (record) => record.recordKind === "review"
    ) : [];
    const options = Object.fromEntries(
      evidenceRecords.map((record) => {
        const latest = [...reviews].reverse().find((review) => review.evidenceId === record.id);
        const status = latest?.reviewStatus ?? "pending";
        const expiry = rulingExpiryReview(record);
        return [record.id, `${record.sessionOrConcern} \xB7 ${record.id} \xB7 ${record.authorityMode} \xB7 ${status}${expiry ? ` \xB7 Expiry: ${expiry}` : ""} \xB7 ${record.payloadVerbatim.slice(0, 72)}`];
      })
    );
    this.openWorkflowModal(
      `Review evidence \xB7 ${scopeLabel}`,
      "The selected evidence, source bytes, and prior review set are re-read before the review proposal is executed. Approvals never mutate canon.",
      [
        { id: "evidenceId", label: "Evidence record", type: "select", required: true, value: evidenceRecords[0]?.id, options },
        { id: "status", label: "Review status", type: "select", required: true, value: "approved", options: {
          approved: "Approved",
          rejected: "Rejected",
          conflicted: "Conflicted",
          stale: "Stale",
          superseded: "Superseded"
        } },
        { id: "reviewer", label: "Reviewer", type: "text", required: true, value: "DM" },
        { id: "reason", label: "Reason", type: "textarea", required: true, placeholder: "Why this disposition is appropriate" }
      ],
      "Review evidence",
      async (values) => {
        if (scope === "active" && this.activeSession()?.roomPath !== active?.roomPath) throw new Error("Active session changed. Reopen evidence review for the intended session.");
        const evidenceId = stringValue(values, "evidenceId");
        const status = stringValue(values, "status");
        if (!isFinalReviewStatus(status)) throw new Error("Review status is invalid.");
        const currentEvidence = await this.readOptionalLedger(VAULT_PATHS.evidenceLedger);
        if (!currentEvidence) throw new Error("Evidence ledger disappeared before review.");
        const currentReviews = await this.readOptionalLedger(VAULT_PATHS.reviewLedger);
        const target = parseLedgerJsonl(currentEvidence, { allowedRecordKinds: ["evidence"] }).find(
          (record) => record.recordKind === "evidence" && record.id === evidenceId
        );
        if (!target) throw new Error(`Evidence ${evidenceId} is missing or conflicted; review is blocked.`);
        if (scope === "active" && target.sessionOrConcern !== scopeLabel) throw new Error("Evidence is outside this session's review scope.");
        const currentSourceHash2 = await this.currentEvidenceSourceHash(target);
        const preview = buildEvidenceReviewPreviewFromJsonl({
          evidenceId,
          currentEvidenceJsonl: currentEvidence,
          currentReviewJsonl: currentReviews,
          currentSourceSnapshotHash: currentSourceHash2
        });
        const plan = buildReviewEvidenceMutation({
          evidenceId,
          currentEvidenceJsonl: currentEvidence,
          currentReviewJsonl: currentReviews,
          currentReceiptJsonl: await this.readOptionalLedger(VAULT_PATHS.receiptLedger),
          preview,
          currentSourceSnapshotHash: currentSourceHash2,
          reviewStatus: status,
          reviewer: stringValue(values, "reviewer"),
          reviewedAt: (/* @__PURE__ */ new Date()).toISOString(),
          reason: stringValue(values, "reason")
        });
        if (plan.status === "duplicate") {
          new import_obsidian3.Notice(`Evidence ${evidenceId} already has this exact review; no duplicate was written.`, 7e3);
          return;
        }
        if (!plan.proposal) throw new Error("Evidence review mutation did not produce a proposal.");
        const evidenceSources = [
          { path: VAULT_PATHS.evidenceLedger, contentHash: contentHash(currentEvidence) }
        ];
        if (target.source.path) evidenceSources.push({ path: target.source.path, contentHash: currentSourceHash2 });
        const proposal = { ...plan.proposal, evidenceSources, summary: `${plan.proposal.summary} ${evidenceContextSummary(target)}` };
        validateProposal(proposal);
        this.reviewProposal(proposal, async () => {
          if (scope === "active" && this.activeSession()?.roomPath !== active?.roomPath) throw new Error("Active session changed. Reopen evidence review for the intended session.");
        });
      },
      void 0,
      void 0,
      void 0,
      scope === "active" ? { label: "Browse all sessions", onSubmit: () => this.openEvidenceReview("all") } : active ? { label: `Review ${active.displayName}`, onSubmit: () => this.openEvidenceReview("active") } : void 0
    );
  }
  async currentEvidenceSourceHash(record) {
    if (record.source.path) {
      const source = this.fileAt(record.source.path);
      if (!source) throw new Error(`Evidence source is missing: ${record.source.path}`);
      return contentHash(await this.app.vault.read(source));
    }
    return record.sourceSnapshotHash;
  }
  async openCanonProposalQueue() {
    const evidenceJsonl = await this.readOptionalLedger(VAULT_PATHS.evidenceLedger);
    if (!evidenceJsonl) throw new Error("Queueing a canon proposal requires at least one evidence record.");
    const evidence = parseLedgerJsonl(evidenceJsonl, { allowedRecordKinds: ["evidence", "conflict"] }).filter(
      (record) => record.recordKind === "evidence"
    );
    if (evidence.length === 0) throw new Error("No non-conflicted evidence is available for a canon proposal.");
    const options = Object.fromEntries(evidence.map((record) => [record.id, `${record.id} \xB7 ${record.evidenceType} \xB7 ${record.payloadVerbatim.slice(0, 72)}`]));
    this.openWorkflowModal(
      "Queue canon proposal",
      "Select approved evidence and provide the complete proposed file bytes. The target file is rechecked as evidence; it is never mutated by this command.",
      [
        { id: "evidenceIds", label: "Evidence IDs (comma-separated)", type: "text", required: true, placeholder: evidence.slice(0, 3).map((record) => record.id).join(", ") },
        { id: "targetPath", label: "Canonical owner path", type: "text", required: true, placeholder: "2-World/Chicago/..." },
        { id: "proposedValue", label: "Complete proposed file contents", type: "textarea", required: true },
        { id: "backlinks", label: "Affected backlinks (comma-separated)", type: "text", required: false },
        { id: "claimClass", label: "Claim class", type: "select", required: true, value: "confirmed", options: {
          observed: "Observed",
          confirmed: "Confirmed",
          "inferred-consequence": "Inferred consequence",
          operational: "Operational"
        } },
        { id: "actor", label: "Proposer", type: "text", required: true, value: "DM" }
      ],
      "Review canon proposal",
      async (values) => {
        const evidenceIds = commaSeparatedValues(stringValue(values, "evidenceIds"));
        const targetPath = normalizeVaultPath(stringValue(values, "targetPath"));
        const target = this.fileAt(targetPath);
        if (!target) throw new Error(`Canonical owner must be an existing file: ${targetPath}`);
        const proposedValue = stringValue(values, "proposedValue");
        const claimClass = stringValue(values, "claimClass");
        if (!isProposalClaimClass(claimClass)) throw new Error("Proposal claim class is invalid.");
        const currentValue = await this.app.vault.read(target);
        const currentHash = contentHash(currentValue);
        const reviewJsonl = await this.readOptionalLedger(VAULT_PATHS.reviewLedger);
        const reviewRecords = reviewJsonl ? parseLedgerJsonl(reviewJsonl, { allowedRecordKinds: ["review"] }).filter(
          (record2) => record2.recordKind === "review"
        ) : [];
        const evidenceSources = [
          { path: targetPath, contentHash: currentHash },
          { path: VAULT_PATHS.evidenceLedger, contentHash: contentHash(evidenceJsonl) }
        ];
        const records = parseLedgerJsonl(evidenceJsonl, { allowedRecordKinds: ["evidence"] }).filter(
          (record2) => record2.recordKind === "evidence"
        );
        for (const evidenceId of evidenceIds) {
          const record2 = records.find((candidate) => candidate.id === evidenceId);
          if (!record2) throw new Error(`Evidence ${evidenceId} is missing or conflicted.`);
          const latest = [...reviewRecords].reverse().find((review) => review.evidenceId === evidenceId);
          if (!latest || latest.reviewStatus !== "approved") throw new Error(`Evidence ${evidenceId} is not currently approved.`);
          const sourceHash = await this.currentEvidenceSourceHash(record2);
          if (sourceHash !== record2.sourceSnapshotHash || latest.sourceSnapshotHashAtReview !== sourceHash) {
            throw new Error(`Evidence ${evidenceId} changed after review and requires re-review.`);
          }
          if (record2.source.path && !evidenceSources.some((source) => source.path === record2.source.path)) {
            evidenceSources.push({ path: record2.source.path, contentHash: sourceHash });
          }
        }
        if (evidenceIds.length === 0) throw new Error("At least one evidence ID is required.");
        const record = createCanonProposalRecord({
          evidenceIds,
          targetPath,
          targetVersionHash: currentHash,
          currentValue,
          proposedValue,
          exactDiff: exactFullReplacementDiff(currentValue, proposedValue),
          affectedBacklinks: commaSeparatedValues(stringValue(values, "backlinks")),
          claimClass,
          createdAt: (/* @__PURE__ */ new Date()).toISOString()
        });
        const plan = buildQueueCanonProposalMutation({
          record,
          currentProposalJsonl: await this.readOptionalLedger(VAULT_PATHS.proposalLedger),
          currentReceiptJsonl: await this.readOptionalLedger(VAULT_PATHS.receiptLedger),
          actor: stringValue(values, "actor"),
          timestamp: (/* @__PURE__ */ new Date()).toISOString()
        });
        if (plan.status === "duplicate") {
          new import_obsidian3.Notice(`Canon proposal ${record.id} is already queued; no duplicate was written.`, 7e3);
          return;
        }
        if (!plan.proposal) throw new Error("Canon proposal mutation did not produce a proposal.");
        const proposal = { ...plan.proposal, evidenceSources };
        validateProposal(proposal);
        this.reviewProposal(proposal);
      }
    );
  }
  openSessionRoomSelector() {
    if (this.unloading) return;
    const root = this.app.vault.getAbstractFileByPath(VAULT_PATHS.sessionsRoot);
    if (!(root instanceof import_obsidian3.TFolder)) {
      new import_obsidian3.Notice(`Sessions root is unavailable: ${VAULT_PATHS.sessionsRoot}`, 7e3);
      return;
    }
    const folders = /* @__PURE__ */ new Map();
    const choices = root.children.flatMap((child) => {
      if (!(child instanceof import_obsidian3.TFolder)) return [];
      try {
        const roomPath = normalizeSessionRoomPath(child.path);
        folders.set(roomPath, child);
        return [{ roomPath, displayName: normalizeSessionDisplayName(roomPath, child.name) }];
      } catch {
        return [];
      }
    }).sort((left, right) => left.displayName.localeCompare(right.displayName, "en-US", { numeric: true }));
    if (choices.length === 0) {
      new import_obsidian3.Notice(`No selectable direct-child folders exist below ${VAULT_PATHS.sessionsRoot}.`, 7e3);
      return;
    }
    const selectionBaseline = {
      roomPath: this.settings.activeSessionRoom,
      displayName: this.settings.activeSessionName
    };
    let modal;
    modal = new SessionRoomSuggestModal(
      this.app,
      choices,
      this.activeSession()?.roomPath ?? null,
      (choice) => {
        void this.selectExistingSessionRoom(choice, selectionBaseline, folders.get(choice.roomPath)).catch((error) => this.reportActionError("Select active session room", error));
      },
      () => this.pendingSessionRoomModals.delete(modal)
    );
    this.pendingSessionRoomModals.add(modal);
    modal.open();
  }
  async selectExistingSessionRoom(choice, expectedSelection, expectedFolder) {
    if (this.unloading) return;
    if (expectedSelection && (this.settings.activeSessionRoom !== expectedSelection.roomPath || this.settings.activeSessionName !== expectedSelection.displayName)) {
      throw new Error("The active room changed while this chooser was open. Open the chooser again.");
    }
    const folder = this.app.vault.getAbstractFileByPath(choice.roomPath);
    if (!(folder instanceof import_obsidian3.TFolder)) throw new Error("The selected session folder no longer exists.");
    if (expectedFolder && folder !== expectedFolder) throw new Error("The selected session folder was replaced. Open the chooser again.");
    const roomPath = normalizeSessionRoomPath(folder.path);
    const displayName = normalizeSessionDisplayName(roomPath, folder.name);
    if (roomPath !== choice.roomPath || displayName !== choice.displayName) {
      throw new Error("The selected session folder changed before selection was committed.");
    }
    if (this.settings.activeSessionRoom === roomPath && this.settings.activeSessionName === displayName) return;
    this.settings.activeSessionRoom = roomPath;
    this.settings.activeSessionName = displayName;
    await this.saveSettings();
    if (this.unloading) return;
    await this.tryRecordRecentAction("set-active-session-room", true);
    if (this.unloading) return;
    await this.refreshViews();
    new import_obsidian3.Notice(`Active session room selected: ${displayName}. No canon or next-session field changed.`, 7e3);
  }
  proposeSessionScaffold() {
    const active = this.requireActiveSession();
    const proposal = buildSessionRoomProposal({
      roomPath: active.roomPath,
      displayName: active.displayName,
      createdDate: this.today(),
      proposalId: this.proposalId("room")
    });
    const operations = proposal.operations.filter((operation) => {
      const existing = this.app.vault.getAbstractFileByPath(operation.path);
      if (existing instanceof import_obsidian3.TFolder) throw new Error(`A folder blocks scaffold file: ${operation.path}`);
      return !(existing instanceof import_obsidian3.TFile);
    });
    if (operations.length === 0) {
      new import_obsidian3.Notice(`${active.displayName} already contains every scaffold file; nothing was proposed.`, 7e3);
      return;
    }
    this.reviewProposal({
      ...proposal,
      summary: `Create ${operations.length} missing draft workflow note(s) in ${active.roomPath}; existing files remain untouched.`,
      operations
    });
  }
  openDeclarationCapture() {
    const active = this.requireActiveSession();
    this.openCaptureWorkflow(
      "declaration",
      active,
      "Record player declaration",
      "Record exact player wording. Corrections append new evidence and do not replace the original.",
      [
        { id: "speaker", label: "Speaker / owner", type: "text", required: true, placeholder: "Player, PC, or table consensus" },
        { id: "wording", label: "Verbatim wording", type: "textarea", required: true },
        {
          id: "disposition",
          label: "Disposition",
          type: "select",
          required: true,
          value: "accepted",
          options: {
            accepted: "Accepted",
            combined: "Combined",
            delegated: "Delegated",
            deferred: "Deferred",
            "player-named": "Player named"
          }
        }
      ],
      "Review evidence append",
      async (values, draft) => {
        return this.reviewCaptureProposal(
          buildDeclarationProposal({
            roomPath: active.roomPath,
            displayName: active.displayName,
            wording: stringValue(values, "wording"),
            speaker: stringValue(values, "speaker"),
            disposition: stringValue(values, "disposition"),
            timestamp: draft.submittedAt,
            proposalId: captureProposalId(draft)
          }),
          draft
        );
      }
    );
  }
  async openDeclarationSelection() {
    const active = this.requireActiveSession();
    const intakePath = `${active.roomPath}/${active.displayName} Decision Intake.md`;
    const intake = this.fileAt(intakePath);
    if (!intake) throw new Error(`Declaration selection requires ${intakePath}.`);
    const contents = await this.app.vault.read(intake);
    const declarations = parsePlayerDeclarations(contents);
    if (declarations.length === 0) {
      throw new Error("Decision Intake contains no structured declaration IDs to select.");
    }
    const options = Object.fromEntries([
      ["", "Choose one reviewed declaration ID"],
      ...declarations.map((declaration) => [
        declaration.id,
        `${declaration.id} \xB7 ${declaration.disposition} \xB7 ${declaration.speaker ?? "unknown speaker"} \xB7 ${(declaration.wording ?? "unclassified").slice(0, 96)}`
      ])
    ]);
    this.openWorkflowModal(
      "Select player declaration",
      "Choose one actual declaration ID from the active room. This appends a reviewed selection receipt; it does not alter wording or choose a direction for the players.",
      [
        {
          id: "declarationId",
          label: "Declaration ID",
          description: "Only accepted, combined, delegated, or player-named dispositions can authorize RUN.",
          type: "select",
          required: true,
          value: "",
          options
        }
      ],
      "Review selection receipt",
      async (values) => {
        const currentIntake = this.fileAt(intakePath);
        if (!currentIntake) throw new Error(`Decision Intake changed or disappeared: ${intakePath}.`);
        const currentContents = await this.app.vault.read(currentIntake);
        this.reviewProposal(
          buildDeclarationSelectionProposal({
            roomPath: active.roomPath,
            displayName: active.displayName,
            declarationId: stringValue(values, "declarationId"),
            decisionIntakeContents: currentContents,
            timestamp: (/* @__PURE__ */ new Date()).toISOString(),
            proposalId: this.proposalId("selection")
          })
        );
      }
    );
  }
  async proposeSessionRun() {
    const active = this.requireActiveSession();
    const intakePath = `${active.roomPath}/${active.displayName} Decision Intake.md`;
    const intake = this.fileAt(intakePath);
    const currentState = this.fileAt(CURRENT_STATE_PATH);
    const [decisionIntakeContents, currentStateContents] = await Promise.all([
      intake ? this.app.vault.read(intake) : Promise.resolve(null),
      currentState ? this.app.vault.read(currentState) : Promise.resolve(null)
    ]);
    if (currentStateContents === null) throw new Error(`RUN generation requires ${CURRENT_STATE_PATH}.`);
    const selectionEvidence = collectRunSelectionEvidence({
      roomPath: active.roomPath,
      displayName: active.displayName,
      decisionIntakeContents,
      currentStateContents
    });
    this.reviewProposal(
      buildRunProposal({
        roomPath: active.roomPath,
        displayName: active.displayName,
        selectionEvidence,
        currentStateEvidence: { sourcePath: CURRENT_STATE_PATH, contents: currentStateContents },
        createdDate: this.today(),
        proposalId: this.proposalId("run")
      })
    );
  }
  openEventCapture() {
    const active = this.requireActiveSession();
    this.openCaptureWorkflow(
      "event",
      active,
      "Capture live event",
      "Events enter the append-only table log as sourced candidates. They do not update canonical owners.",
      [
        { id: "actor", label: "Actor / speaker", type: "text", required: true },
        { id: "event", label: "Observed action or attributed statement", type: "textarea", required: true, description: "For a statement, preserve who said it and their wording. Hearing a claim does not establish the claimed outcome." },
        { id: "evidence", label: "Witnesses / evidence", type: "text", required: false, placeholder: "Unknown is allowed" },
        {
          id: "status",
          label: "Evidence status",
          type: "select",
          required: true,
          description: "Keep an unverified assertion Unknown even when the speaker was heard. Confirm an outcome only when its supporting evidence establishes it.",
          value: "unknown",
          options: { confirmed: "Confirmed", contested: "Contested", unknown: "Unknown" }
        },
        {
          id: "audience",
          label: "Audience",
          type: "select",
          required: true,
          value: "dm",
          options: { dm: "DM", players: "Players", both: "Both" }
        }
      ],
      "Review event append",
      async (values, draft) => {
        const status = stringValue(values, "status");
        const audience = stringValue(values, "audience");
        if (!isEventStatus(status)) throw new Error("Invalid event status.");
        if (!isAudience(audience)) throw new Error("Invalid event audience.");
        return this.reviewCaptureProposal(
          buildEventProposal({
            roomPath: active.roomPath,
            displayName: active.displayName,
            actor: stringValue(values, "actor"),
            event: stringValue(values, "event"),
            evidence: stringValue(values, "evidence"),
            status,
            audience,
            timestamp: draft.submittedAt,
            proposalId: captureProposalId(draft)
          }),
          draft
        );
      }
    );
  }
  openTranscriptionRequest() {
    const active = this.requireActiveSession();
    const audioFiles = this.app.vault.getFiles().filter((file) => APPROVED_AUDIO_EXTENSIONS.has(file.extension.toLowerCase())).sort((left, right) => left.path.localeCompare(right.path));
    if (audioFiles.length === 0) {
      new import_obsidian3.Notice("No approved audio file exists in the vault. Nothing was selected or executed.", 8e3);
      return;
    }
    const options = Object.fromEntries(audioFiles.map((file) => [file.path, file.path]));
    this.openWorkflowModal(
      "Propose local transcription",
      "Select a vault audio file and confirm consent. This release creates a receipt only; it does not launch whisper-cli.",
      [
        { id: "audio", label: "Audio file", type: "select", required: true, value: audioFiles[0]?.path, options },
        { id: "consent", label: "Recording and transcription consent confirmed", type: "toggle", required: true, value: false },
        { id: "retention", label: "Retention instruction", type: "text", required: true, placeholder: "Delete after reviewed transcript" }
      ],
      "Review request",
      (values) => {
        this.reviewProposal(
          buildTranscriptionRequestProposal({
            roomPath: active.roomPath,
            displayName: active.displayName,
            audioPath: stringValue(values, "audio"),
            consentConfirmed: values.consent === true,
            retention: stringValue(values, "retention"),
            timestamp: (/* @__PURE__ */ new Date()).toISOString(),
            proposalId: this.proposalId("transcript")
          })
        );
      }
    );
  }
  async recoverActiveSessionRegistry() {
    const lifecycleJsonl = await this.readOptionalLedger(VAULT_PATHS.lifecycleLedger);
    if (this.unloading) return;
    if (!lifecycleJsonl) return;
    const parsed = recoverLifecycleFromJsonl(lifecycleJsonl);
    if (!parsed.ok) {
      new import_obsidian3.Notice(`Lifecycle recovery blocked: ${parsed.message}`, 12e3);
      return;
    }
    const active = parsed.restart;
    if (!active) return;
    const sessionsRoot = this.app.vault.getAbstractFileByPath(VAULT_PATHS.sessionsRoot);
    if (!(sessionsRoot instanceof import_obsidian3.TFolder)) {
      new import_obsidian3.Notice(`Lifecycle ${active.sessionId} is active, but ${VAULT_PATHS.sessionsRoot} is unavailable.`, 12e3);
      return;
    }
    const matching = sessionsRoot.children.filter(
      (child) => child instanceof import_obsidian3.TFolder && lifecycleSessionId(child.name) === active.sessionId
    );
    if (matching.length !== 1 || !matching[0]) {
      new import_obsidian3.Notice(`Lifecycle ${active.sessionId} is active, but exactly one matching session room is required.`, 12e3);
      return;
    }
    const folder = matching[0];
    const configured = this.activeSession();
    if (configured && lifecycleSessionId(configured.displayName) !== active.sessionId) {
      new import_obsidian3.Notice(
        `Lifecycle recovery blocked: configured room ${configured.displayName} does not match active ${active.sessionId}.`,
        12e3
      );
      return;
    }
    if (!configured) {
      this.settings.activeSessionRoom = normalizeSessionRoomPath(folder.path);
      this.settings.activeSessionName = normalizeSessionDisplayName(folder.path, folder.name);
      await this.saveSettings();
    }
  }
  async currentLifecycleState() {
    return parseLifecycleJsonl(await this.readOptionalLedger(VAULT_PATHS.lifecycleLedger) ?? "");
  }
  async selectionAuthorization(active) {
    const [evidenceJsonl, reviewsJsonl] = await Promise.all([
      this.readOptionalLedger(VAULT_PATHS.evidenceLedger),
      this.readOptionalLedger(VAULT_PATHS.reviewLedger)
    ]);
    const evidenceRecords = evidenceJsonl ? parseLedgerJsonl(evidenceJsonl, { allowedRecordKinds: ["evidence", "conflict"] }).filter(
      (record) => record.recordKind === "evidence"
    ) : [];
    const sourceHashes = {};
    for (const record of evidenceRecords) {
      if (record.source.path) {
        const source = this.fileAt(record.source.path);
        if (source) sourceHashes[evidenceSourceIdentity(record.source)] = contentHash(await this.app.vault.read(source));
      } else {
        sourceHashes[evidenceSourceIdentity(record.source)] = record.sourceSnapshotHash;
      }
    }
    const actorSet = (mode) => [...new Set(evidenceRecords.filter((record) => record.authorityMode === mode).map((record) => record.actor))].sort();
    const originPolicy = {
      "player-declaration": {
        pathPrefixes: [],
        runtimeOrigins: ["control-plane:player-declaration-capture"],
        actors: actorSet("player-declaration")
      },
      "dm-selection-live-handoff": {
        pathPrefixes: [CURRENT_STATE_PATH],
        runtimeOrigins: [],
        actors: actorSet("dm-selection-live-handoff")
      }
    };
    const resolution = resolveSelectionAuthorizationFromJsonl({
      evidenceJsonl,
      reviewsJsonl,
      expectedSessionOrConcern: active.displayName,
      lifecycleSessionId: lifecycleSessionId(active.displayName),
      currentSourceSnapshotHashes: sourceHashes,
      originPolicy,
      now: (/* @__PURE__ */ new Date()).toISOString(),
      maxEvidenceAgeMs: MAX_SELECTION_AGE_MS,
      maxReviewAgeMs: MAX_REVIEW_AGE_MS
    });
    if (!resolution.ok) throw new Error(`Selection blocked [${resolution.code}]: ${resolution.message}`);
    return { ...resolution, sourceHashes };
  }
  async contextSources(active, selection) {
    const sources = [];
    const add = async (path, authorityLayer, audience, canonStatus, lifecycleClassification, whyIncluded) => {
      const file = this.fileAt(path);
      if (!file) return;
      sources.push({
        path,
        authorityLayer,
        sourceHash: contentHash(await this.app.vault.read(file)),
        modifiedTimeMs: file.stat.mtime,
        audience,
        canonStatus,
        lifecycleClassification,
        whyIncluded
      });
    };
    await add(CURRENT_STATE_PATH, 3, "dm", "canonical", "current", "Live state and explicit DM live-handoff authority.");
    await add(VAULT_PATHS.canonDecisions, 2, "dm", "canonical", "current", "Human-confirmed decisions remain above current state.");
    const currentState = this.fileAt(CURRENT_STATE_PATH);
    if (currentState) {
      const frontmatter2 = asRecord(this.app.metadataCache.getFileCache(currentState)?.frontmatter);
      const latest = wikilinkTarget(frontmatter2.last_played_record);
      if (latest) {
        const latestFile = this.app.metadataCache.getFirstLinkpathDest(latest, CURRENT_STATE_PATH);
        if (latestFile) await add(latestFile.path, 1, "dm", "canonical", "played", "Latest played journal is the highest-authority preparation input.");
      }
    }
    await add(VAULT_PATHS.evidenceLedger, 1, "dm", "proposed", "operational", `Selection evidence ${selection.evidence.id} and review ${selection.review.id}.`);
    await add(VAULT_PATHS.reviewLedger, 1, "dm", "proposed", "operational", "Human evidence dispositions supporting the selected authority.");
    if (sources.length === 0) throw new Error("No readable authoritative sources exist for the context manifest.");
    return sources;
  }
  async prepareSelectedSession() {
    const active = this.requireActiveSession();
    const selection = await this.selectionAuthorization(active);
    const currentLifecycleJsonl = await this.readOptionalLedger(VAULT_PATHS.lifecycleLedger);
    const currentReceiptJsonl = await this.readOptionalLedger(VAULT_PATHS.receiptLedger);
    const timestamp = selection.review.reviewedAt;
    const transition = buildLifecycleTransitionProposal({
      currentLifecycleJsonl,
      currentReceiptJsonl,
      request: {
        sessionId: lifecycleSessionId(active.displayName),
        to: "selected",
        actor: "DM",
        timestamp,
        sourceHashes: selection.sourceHashes,
        selection: selection.authorization
      }
    });
    if (transition.status === "blocked") throw new Error(`Prepare Session blocked [${transition.code}]: ${transition.message}`);
    if (transition.status === "unchanged") {
      const manifest2 = await this.findContextManifest(active, selection.authorization.reviewId);
      await this.openFile(manifest2);
      new import_obsidian3.Notice(`${active.displayName} is already prepared; existing context manifest reused.`, 7e3);
      return;
    }
    if (!transition.proposal || transition.events.length === 0) throw new Error("Prepare Session produced no lifecycle proposal.");
    const sources = await this.contextSources(active, selection);
    const manifest = buildContextManifest({
      sessionId: lifecycleSessionId(active.displayName),
      selectionReviewId: selection.authorization.reviewId,
      lifecycleState: "selected",
      sources,
      generation: {
        generator: VC4_GENERATOR,
        generatedAt: timestamp,
        reviewOwner: "DM",
        retentionClassification: "session-conditional",
        cleanupPolicy: "Remove when the session is closed and the packet is retained."
      }
    });
    const rendered = renderContextManifestMarkdown(manifest);
    const path = `${active.roomPath}/${rendered.deterministicFilename}`;
    const existing = this.fileAt(path);
    if (existing && await this.app.vault.read(existing) !== rendered.contents) {
      throw new Error(`Context manifest collision at ${path}; existing bytes differ.`);
    }
    const evidenceSources = sources.map((source) => ({ path: source.path, contentHash: source.sourceHash }));
    const proposal = {
      ...transition.proposal,
      ...existing ? {} : { operations: [...transition.proposal.operations, { kind: "create", path, contents: rendered.contents }] },
      evidenceSources
    };
    validateProposal(proposal);
    await this.executeCandidateProposal(proposal);
    await this.openFile(this.fileAt(path));
    new import_obsidian3.Notice(`${active.displayName} prepared: cited conditional context manifest compiled.`, 7e3);
  }
  async runSessionPreflight() {
    const active = this.requireActiveSession();
    const sessionId = lifecycleSessionId(active.displayName);
    const surfacePaths = this.sessionSurfacePaths(active);
    const plan = buildRequiredSurfacePlan({
      sessionId,
      requirements: Object.entries(surfacePaths).map(([role, targetPath]) => ({ role, targetPath }))
    });
    const missing = plan.surfaces.filter((surface) => !this.fileAt(surface.targetPath)).map((surface) => surface.targetPath);
    if (missing.length > 0) throw new Error(`Preflight blocked; missing required surfaces: ${missing.join(", ")}`);
    const preflight = this.fileAt(`${active.roomPath}/${active.displayName} Preflight.md`);
    const readiness = this.fileAt(`${active.roomPath}/${active.displayName} Readiness Board.md`);
    if (!preflight || !readiness) throw new Error("Preflight blocked; checklist surfaces are missing.");
    const [preflightText, readinessText] = await Promise.all([this.app.vault.read(preflight), this.app.vault.read(readiness)]);
    const unchecked = [
      ...preflightText.split("\n").filter((line) => /^\s*-\s*\[\s\]/u.test(line)).map((line) => `Preflight: ${line.trim()}`),
      ...readinessText.split("\n").filter((line) => /^\s*-\s*\[\s\]/u.test(line)).map((line) => `Readiness: ${line.trim()}`)
    ];
    if (unchecked.length > 0) throw new Error(`Preflight blocked; complete these explicit checklist items: ${unchecked.slice(0, 8).join(" | ")}`);
    const blockedStatuses = [
      `${active.roomPath}/${active.displayName} RUN.md`,
      `${active.roomPath}/${active.displayName} Quick Sheet.md`,
      `${active.roomPath}/${active.displayName} Readiness Board.md`
    ].flatMap((path) => {
      const file = this.fileAt(path);
      const status = file ? asRecord(this.app.metadataCache.getFileCache(file)?.frontmatter).status : null;
      return typeof status === "string" && /blocked/i.test(status) ? [`${path}: ${status}`] : [];
    });
    if (blockedStatuses.length > 0) throw new Error(`Preflight blocked by note status: ${blockedStatuses.join(" | ")}`);
    const selection = await this.selectionAuthorization(active);
    const current = await this.currentLifecycleState();
    if (!current.ok) throw new Error(`Preflight lifecycle ledger is invalid: ${current.message}`);
    const phase = current.state.sessions.find((session) => session.sessionId === sessionId)?.phase ?? "idle";
    if (phase === "ready") {
      await this.openRequiredSessionSurfaces();
      new import_obsidian3.Notice(`${active.displayName} is already ready; surfaces reused.`, 7e3);
      return;
    }
    if (phase !== "selected" && phase !== "preflight") throw new Error(`Preflight requires selected or preflight state; current state is ${phase}.`);
    const proposal = buildReadySessionProposal({
      currentLifecycleJsonl: await this.readOptionalLedger(VAULT_PATHS.lifecycleLedger) ?? "",
      currentReceiptJsonl: await this.readOptionalLedger(VAULT_PATHS.receiptLedger),
      sessionId,
      actor: "DM",
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      sourceHashes: selection.sourceHashes
    });
    if (proposal.status === "blocked") throw new Error(`Preflight blocked [${proposal.code}]: ${proposal.message}`);
    if (proposal.status === "unchanged" || !proposal.proposal) {
      await this.openRequiredSessionSurfaces();
      return;
    }
    const preflightEvidenceSources = [
      { path: VAULT_PATHS.evidenceLedger, contentHash: contentHash(await this.readOptionalLedger(VAULT_PATHS.evidenceLedger) ?? "") }
    ];
    if (selection.evidence.source.path) preflightEvidenceSources.push({ path: selection.evidence.source.path, contentHash: selection.evidence.sourceSnapshotHash });
    const reviewed = { ...proposal.proposal, evidenceSources: preflightEvidenceSources };
    validateProposal(reviewed);
    await this.executeCandidateProposal(reviewed);
    await this.openRequiredSessionSurfaces();
    new import_obsidian3.Notice(`${active.displayName} preflight passed; session is ready.`, 7e3);
  }
  sessionSurfacePaths(active) {
    return {
      run: `${active.roomPath}/${active.displayName} RUN.md`,
      "quick-sheet": `${active.roomPath}/${active.displayName} Quick Sheet.md`,
      "table-log": `${active.roomPath}/${active.displayName} Table Log.md`,
      people: VAULT_PATHS.npcReference,
      places: VAULT_PATHS.locationBase,
      maps: `${active.roomPath}/Assets/Maps/README.md`,
      operations: `${active.roomPath}/${active.displayName} Control Room.md`
    };
  }
  async openRequiredSessionSurfaces() {
    const active = this.requireActiveSession();
    const plan = buildRequiredSurfacePlan({
      sessionId: lifecycleSessionId(active.displayName),
      requirements: Object.entries(this.sessionSurfacePaths(active)).map(([role, targetPath]) => ({ role, targetPath }))
    });
    const missing = plan.surfaces.filter((surface) => !this.fileAt(surface.targetPath)).map((surface) => surface.targetPath);
    if (missing.length > 0) throw new Error(`Session workspace blocked; missing required surface(s): ${missing.join(", ")}`);
    for (const surface of plan.surfaces) await this.openFile(this.fileAt(surface.targetPath), true);
  }
  async openPauseSession() {
    const active = this.requireActiveSession();
    const current = await this.currentLifecycleState();
    if (!current.ok) throw new Error(`Pause blocked: ${current.message}`);
    const phase = current.state.sessions.find((session) => session.sessionId === lifecycleSessionId(active.displayName))?.phase;
    if (phase === "paused") {
      new import_obsidian3.Notice("Already paused; the existing checkpoint is retained and no event was written.");
      return;
    }
    if (phase !== "live") throw new Error(`Pause requires live state; current state is ${phase ?? "idle"}.`);
    const sourcePath = `${active.roomPath}/${active.displayName} Table Log.md`;
    const source = this.fileAt(sourcePath);
    if (!source) throw new Error(`Pause checkpoint source is missing: ${sourcePath}`);
    const sourceHash = contentHash(await this.app.vault.read(source));
    const binding = { scope: this.captureScope(active), headHash: current.state.headHash, source: { path: sourcePath, contentHash: sourceHash } };
    this.openWorkflowModal(
      `Pause ${active.displayName}`,
      `Optional operator checkpoint, stored only when you press Pause. It records no fictional time or resolved action. Bound source: ${sourcePath} \xB7 ${sourceHash}. Closing cancels this pause.`,
      [
        { id: "situation", label: "Current situation (optional)", type: "textarea", description: "Keep the exact current situation compact; at most 4096 characters." },
        { id: "openQuestions", label: "Open questions / pending actions (optional)", type: "textarea", description: "Leave decisions unresolved; at most 4096 characters." }
      ],
      "Pause session",
      async (values) => {
        const situation = stringValue(values, "situation");
        const openQuestions = stringValue(values, "openQuestions");
        const checkpoint = situation.trim() || openQuestions.trim() ? { roomPath: active.roomPath, sourcePath, sourceHash, situation, openQuestions } : void 0;
        await this.transitionActiveSession("paused", "Pause session", binding, checkpoint);
      }
    );
  }
  assertSessionTransitionBinding(binding) {
    const scope = this.captureScope(this.requireActiveSession());
    if (JSON.stringify(scope) !== JSON.stringify(binding.scope)) throw new Error("Active session or vault changed after the checkpoint review opened. Reopen the workflow in its original session.");
  }
  async transitionActiveSession(to, title, binding, checkpoint) {
    if (binding) this.assertSessionTransitionBinding(binding);
    const active = this.requireActiveSession();
    const sessionId = lifecycleSessionId(active.displayName);
    const currentLifecycleJsonl = await this.readOptionalLedger(VAULT_PATHS.lifecycleLedger);
    const current = parseLifecycleJsonl(currentLifecycleJsonl ?? "");
    if (!current.ok) throw new Error(`Lifecycle transition blocked: ${current.message}`);
    if (binding && current.state.headHash !== binding.headHash) throw new Error("Lifecycle changed after checkpoint review. Reopen the workflow for its current state.");
    const phase = current.state.sessions.find((session) => session.sessionId === sessionId)?.phase ?? "idle";
    const selection = to === "live" ? await this.selectionAuthorization(active) : null;
    const currentReceiptJsonl = await this.readOptionalLedger(VAULT_PATHS.receiptLedger);
    const plan = buildLifecycleTransitionProposal({
      currentLifecycleJsonl,
      currentReceiptJsonl,
      request: {
        sessionId,
        to,
        actor: "DM",
        timestamp: (/* @__PURE__ */ new Date()).toISOString(),
        sourceHashes: { ...selection?.sourceHashes, ...binding ? { [binding.source.path]: binding.source.contentHash } : {} },
        ...checkpoint ? { checkpoint } : {}
      }
    });
    if (plan.status === "blocked") throw new Error(`${title} blocked [${plan.code}]: ${plan.message}`);
    if (plan.status === "unchanged") {
      new import_obsidian3.Notice(`${title}: already ${phase}; no duplicate event was written.`, 7e3);
      return;
    }
    if (!plan.proposal) throw new Error(`${title} produced no lifecycle proposal.`);
    const transitionEvidenceSources = [
      ...selection ? [{ path: VAULT_PATHS.evidenceLedger, contentHash: contentHash(await this.readOptionalLedger(VAULT_PATHS.evidenceLedger) ?? "") }] : [],
      ...binding ? [binding.source] : []
    ];
    if (selection?.evidence.source.path) transitionEvidenceSources.push({ path: selection.evidence.source.path, contentHash: selection.evidence.sourceSnapshotHash });
    const proposal = { ...plan.proposal, evidenceSources: transitionEvidenceSources };
    validateProposal(proposal);
    await this.executeCandidateProposal(proposal, binding ? () => this.assertSessionTransitionBinding(binding) : void 0, {
      [VAULT_PATHS.lifecycleLedger]: currentLifecycleJsonl === null ? null : contentHash(currentLifecycleJsonl),
      [VAULT_PATHS.receiptLedger]: currentReceiptJsonl === null ? null : contentHash(currentReceiptJsonl)
    });
    new import_obsidian3.Notice(`${title}: ${to}.`, 7e3);
  }
  async resumeActiveSession() {
    const active = this.requireActiveSession();
    const state = await this.currentLifecycleState();
    if (!state.ok) throw new Error(`Session recovery blocked: ${state.message}`);
    const current = state.state.sessions.find((session) => session.sessionId === lifecycleSessionId(active.displayName));
    if (!current) throw new Error(`No lifecycle record exists for ${active.displayName}; prepare it first.`);
    if (current.phase !== "paused" && current.phase !== "live") throw new Error(`Resume requires paused or live state; current state is ${current.phase}.`);
    const pausedEvent = latestPauseCheckpoint(state.state.events, current.sessionId);
    const checkpoint = pausedEvent?.checkpoint;
    if (current.phase === "live" && !checkpoint) {
      await this.openRequiredSessionSurfaces();
      new import_obsidian3.Notice(`${active.displayName} resumed after restart; existing live state reused.`, 7e3);
      return;
    }
    if (checkpoint && checkpoint.roomPath !== active.roomPath) throw new Error("Checkpoint belongs to a different session room. Recovery is blocked.");
    const sourcePath = checkpoint?.sourcePath ?? `${active.roomPath}/${active.displayName} Table Log.md`;
    const source = this.fileAt(sourcePath);
    if (!source) throw new Error(`Resume review source is missing: ${sourcePath}`);
    const sourceText = await this.app.vault.read(source);
    const sourceHash = contentHash(sourceText);
    const stale = checkpoint !== void 0 && sourceHash !== checkpoint.sourceHash;
    const binding = { scope: this.captureScope(active), headHash: state.state.headHash, source: { path: sourcePath, contentHash: sourceHash } };
    this.openWorkflowModal(
      `Resume ${active.displayName}`,
      `${stale ? "Saved checkpoint is stale: its source changed since Pause. Review the current source below before resuming." : checkpoint ? "Saved operator checkpoint; source still matches Pause." : "No operator checkpoint was saved at Pause."} Session room: ${active.roomPath}. Pause event: ${pausedEvent?.id ?? "none"}. Resume never advances fictional time or resolves a pending action.`,
      [
        ...checkpoint ? [
          { id: "situation", label: "Saved situation (read only)", type: "textarea", readOnly: true, value: checkpoint.situation },
          { id: "openQuestions", label: "Saved open questions (read only)", type: "textarea", readOnly: true, value: checkpoint.openQuestions }
        ] : [],
        { id: "source", label: "Current Table Log for review (read only)", description: `${sourcePath} \xB7 ${sourceHash}`, type: "textarea", readOnly: true, value: sourceText }
      ],
      current.phase === "live" ? "Reopen existing live session" : "Resume reviewed session",
      async () => {
        this.assertSessionTransitionBinding(binding);
        if (current.phase === "paused") await this.transitionActiveSession("live", "Resume active session", binding);
        else {
          const latest = await this.currentLifecycleState();
          const currentSource = this.fileAt(sourcePath);
          if (!latest.ok || latest.state.headHash !== binding.headHash || !currentSource || contentHash(await this.app.vault.read(currentSource)) !== sourceHash) throw new Error("Session or source changed after review. Reopen Resume for a fresh review.");
        }
        this.assertSessionTransitionBinding(binding);
        await this.openRequiredSessionSurfaces();
      }
    );
  }
  async findContextManifest(active, selectionReviewId) {
    const folder = this.app.vault.getAbstractFileByPath(active.roomPath);
    if (!(folder instanceof import_obsidian3.TFolder)) throw new Error(`Session room is missing: ${active.roomPath}`);
    const matches = [];
    for (const child of folder.children) {
      if (!(child instanceof import_obsidian3.TFile) || child.extension !== "md" || !child.basename.startsWith("context-manifest-")) continue;
      const text = await this.app.vault.read(child);
      const frontmatter2 = asRecord(this.app.metadataCache.getFileCache(child)?.frontmatter);
      const recordKind = frontmatterField(text, "record_kind") ?? frontmatter2.record_kind;
      const session = frontmatterField(text, "session_id") ?? frontmatter2.session_id;
      const reviewId = frontmatterField(text, "selection_review_id") ?? frontmatter2.selection_review_id;
      if (recordKind === "context-manifest" && session === lifecycleSessionId(active.displayName) && reviewId === selectionReviewId) matches.push(child);
    }
    if (matches.length !== 1 || !matches[0]) throw new Error(`Exactly one current context manifest is required for ${active.displayName}; found ${matches.length}.`);
    return matches[0];
  }
  async endActiveSession() {
    const active = this.requireActiveSession();
    const state = await this.currentLifecycleState();
    if (!state.ok) throw new Error(`Closeout blocked: ${state.message}`);
    const sessionId = lifecycleSessionId(active.displayName);
    const current = state.state.sessions.find((session) => session.sessionId === sessionId);
    if (current?.phase === "closed") {
      new import_obsidian3.Notice(`${active.displayName} is already closed; no lifecycle event was written.`);
      return;
    }
    if (current?.phase === "closeout" || current?.phase === "reviewed") {
      this.openSessionCloseoutReview(active);
      return;
    }
    if (!current || current.phase !== "live" && current.phase !== "paused") {
      throw new Error(`End Session requires live or paused state; current state is ${current?.phase ?? "idle"}.`);
    }
    const selection = await this.selectionAuthorization(active);
    const contextManifest = await this.findContextManifest(active, selection.authorization.reviewId);
    const contextContents = await this.app.vault.read(contextManifest);
    const contextFrontmatter = asRecord(this.app.metadataCache.getFileCache(contextManifest)?.frontmatter);
    const contextId = frontmatterField(contextContents, "id") ?? contextFrontmatter.id;
    if (typeof contextId !== "string") throw new Error(`Context manifest ${contextManifest.path} has no stable id.`);
    const evidenceJsonl = await this.readOptionalLedger(VAULT_PATHS.evidenceLedger);
    const proposalJsonl = await this.readOptionalLedger(VAULT_PATHS.proposalLedger);
    const evidence = evidenceJsonl ? parseLedgerJsonl(evidenceJsonl, { allowedRecordKinds: ["evidence"] }).filter((record) => record.recordKind === "evidence" && record.sessionOrConcern === active.displayName) : [];
    const references = evidence.map((record) => ({
      kind: record.evidenceType === "open-question" ? "open-question" : record.evidenceType === "ruling" ? "ruling" : record.evidenceType === "integration-failure" ? "integration-failure" : "evidence",
      recordId: record.id,
      sourceHash: record.fingerprint
    }));
    if (proposalJsonl) {
      const proposals = parseLedgerJsonl(proposalJsonl, { allowedRecordKinds: ["proposal"] }).filter((record) => record.recordKind === "proposal");
      const evidenceIds = new Set(evidence.map((record) => record.id));
      for (const proposal2 of proposals) {
        if (proposal2.evidenceIds.some((id) => evidenceIds.has(id))) references.push({ kind: "canon-proposal", recordId: proposal2.id, sourceHash: proposal2.fingerprint });
      }
    }
    const lifecyclePlan = buildLifecycleTransitionProposal({
      currentLifecycleJsonl: await this.readOptionalLedger(VAULT_PATHS.lifecycleLedger),
      currentReceiptJsonl: await this.readOptionalLedger(VAULT_PATHS.receiptLedger),
      request: { sessionId, to: "closeout", actor: "DM", timestamp: (/* @__PURE__ */ new Date()).toISOString() }
    });
    if (lifecyclePlan.status === "blocked") throw new Error(`Closeout blocked [${lifecyclePlan.code}]: ${lifecyclePlan.message}`);
    if (lifecyclePlan.status !== "applied" || !lifecyclePlan.proposal || !lifecyclePlan.events[0]) throw new Error("Closeout transition did not produce an event.");
    const event = lifecyclePlan.events[lifecyclePlan.events.length - 1];
    const packet = buildCloseoutPacket({
      sessionId,
      lifecycleHeadHash: event.eventHash,
      contextManifestId: contextId,
      contextManifestHash: contentHash(contextContents),
      recordReferences: references,
      generation: {
        generator: VC4_GENERATOR,
        generatedAt: event.timestamp,
        reviewOwner: "DM",
        retentionClassification: "session-closeout",
        cleanupPolicy: "Retain until reviewed and canonical promotion decisions are recorded."
      }
    });
    const rendered = renderCloseoutProposalMarkdown(packet);
    const path = `${active.roomPath}/${rendered.deterministicFilename}`;
    const existing = this.fileAt(path);
    if (existing && await this.app.vault.read(existing) !== rendered.contents) throw new Error(`Closeout packet collision at ${path}; existing bytes differ.`);
    const proposal = {
      ...lifecyclePlan.proposal,
      ...existing ? {} : { operations: [...lifecyclePlan.proposal.operations, { kind: "create", path, contents: rendered.contents }] },
      evidenceSources: [
        { path: contextManifest.path, contentHash: contentHash(contextContents) },
        ...evidenceJsonl ? [{ path: VAULT_PATHS.evidenceLedger, contentHash: contentHash(evidenceJsonl) }] : [],
        ...proposalJsonl ? [{ path: VAULT_PATHS.proposalLedger, contentHash: contentHash(proposalJsonl) }] : []
      ]
    };
    validateProposal(proposal);
    await this.executeCandidateProposal(proposal);
    await this.openFile(this.fileAt(path));
    new import_obsidian3.Notice(`${active.displayName} entered closeout; proposal packet created without canonical rewrites.`, 8e3);
  }
  async openAiWorkbench() {
    if (this.unloading) return;
    if (!(this.app.vault.adapter instanceof import_obsidian3.FileSystemAdapter)) throw new Error("Played evidence preview requires the local filesystem adapter.");
    let dismissed = false;
    this.openWorkflowModal(
      "AI Workbench \xB7 Played-session evidence",
      "Choose an explicit played-session boundary. Only approved originating observations can be quoted. Later, undated, unresolved and oversized records stay separate. Recording session does not establish event order. This preview calls no model and changes no campaign files.",
      [
        { id: "throughSession", label: "Through played session number", type: "text", required: true, placeholder: "Explicit session number" },
        { id: "query", label: "Prioritize captured wording", type: "text", placeholder: "Optional words to prioritize within the bounded preview" }
      ],
      "Build DM evidence preview",
      async (values) => {
        const raw = stringValue(values, "throughSession");
        if (!/^[1-9]\d{0,4}$/u.test(raw)) throw new Error("Enter a session number from 1 through 99999.");
        const revision = this.evidencePreviewRevision;
        const text = await this.readPlayedEvidencePreview(Number(raw), stringValue(values, "query"));
        if (this.unloading || dismissed) return;
        if (revision !== this.evidencePreviewRevision) throw new Error("Evidence sources changed while opening. Build a fresh preview.");
        const modal = new EvidencePreviewModal(this.app, text, () => this.pendingWorkflowModals.delete(modal));
        this.pendingWorkflowModals.add(modal);
        modal.open();
      },
      void 0,
      () => {
        dismissed = true;
      },
      void 0,
      { label: "Open AI policy", onSubmit: () => this.openFile(this.fileAt(AI_POLICY_PATH)) }
    );
  }
  async readPlayedEvidencePreview(throughSession, query) {
    if (this.unloading || !(this.app.vault.adapter instanceof import_obsidian3.FileSystemAdapter)) throw new Error("Played evidence preview requires an active local Control Plane.");
    const root = this.app.vault.adapter.getBasePath();
    const revision = this.evidencePreviewRevision;
    const readLedger = async (path) => {
      const file = this.fileAt(path);
      if (file && file.stat.size > 2 * 1024 * 1024) throw new Error(`Evidence preview ledger exceeds two MiB: ${path}`);
      const text = await this.readOptionalLedger(path) ?? "";
      if (new TextEncoder().encode(text).byteLength > 2 * 1024 * 1024) throw new Error(`Evidence preview ledger exceeds two MiB: ${path}`);
      return text;
    };
    const [evidenceJsonl, reviewJsonl] = await Promise.all([readLedger(VAULT_PATHS.evidenceLedger), readLedger(VAULT_PATHS.reviewLedger)]);
    const evidence = parseLedgerJsonl(evidenceJsonl, { allowedRecordKinds: ["evidence", "conflict"] });
    if (evidence.length > 512) throw new Error("Evidence preview exceeds its 512-record limit; no partial preview was built.");
    const sessions = /* @__PURE__ */ new Set();
    const sources = /* @__PURE__ */ new Set();
    for (const record of evidence) {
      if (record.recordKind !== "evidence") continue;
      const match = /^Session ([1-9]\d*)$/u.exec(record.sessionOrConcern);
      if (!match || Number(match[1]) > throughSession) continue;
      sessions.add(Number(match[1]));
      if (record.source.path) sources.add(record.source.path);
    }
    const check = await this.checkPlayedEvidenceSources(root, throughSession, [...sessions], [...sources]);
    if (this.unloading) throw new Error("The Control Plane unloaded before evidence validation completed.");
    const [currentEvidence, currentReviews] = await Promise.all([readLedger(VAULT_PATHS.evidenceLedger), readLedger(VAULT_PATHS.reviewLedger)]);
    if (currentEvidence !== evidenceJsonl || currentReviews !== reviewJsonl || revision !== this.evidencePreviewRevision) throw new Error("Evidence sources changed during validation; build a fresh preview.");
    const preview = buildPlayedEvidencePreview({ throughSession, query, vaultPath: root, evidenceJsonl, reviewJsonl, sourceCheck: check });
    return renderPlayedEvidencePreview(preview);
  }
  async checkPlayedEvidenceSources(root, throughSession, sessions, sources) {
    if (this.unloading) throw new Error("The Control Plane unloaded before evidence validation started.");
    if (sessions.length + sources.length + 1 > 128) throw new Error("Evidence source validation is limited to 128 explicit paths; no partial preview was built.");
    const script = `${root}/${PLAYER_EXPORT_SCRIPT}`;
    if (!(0, import_node_fs.existsSync)(script)) throw new Error(`Evidence source validator is missing: ${PLAYER_EXPORT_SCRIPT}`);
    const args = [script, "--vault", root, "played-evidence-sources", "--through-session", String(throughSession), ...sessions.flatMap((number) => ["--session", String(number)]), ...sources.flatMap((path) => ["--source", path])];
    return new Promise((resolve, reject) => {
      const child = (0, import_node_child_process.execFile)(
        selectedPythonExecutable(this.settings.pythonExecutable),
        args,
        { cwd: root, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" }, timeout: Math.min(this.settings.scriptTimeoutSeconds * 1e3, 3e4), maxBuffer: 2 * 1024 * 1024, encoding: "utf8" },
        (error, stdout, stderr) => {
          this.activeChildren.delete(child);
          if (this.unloading) {
            reject(new Error("The Control Plane unloaded during evidence validation."));
            return;
          }
          if (error) {
            reject(new Error(this.redactLocalOutput(stderr.trim() || stdout.trim() || error.message)));
            return;
          }
          try {
            resolve(validatePlayedEvidenceSourceCheck(JSON.parse(stdout), root, throughSession));
          } catch (failure2) {
            reject(failure2);
          }
        }
      );
      this.activeChildren.add(child);
    });
  }
  openSessionCloseoutReview(active) {
    const match = /^1-Campaign\/Sessions\/Session ([1-9]\d*)$/u.exec(active.roomPath);
    if (!match) throw new Error("Reviewed closeout requires an exact numbered session room.");
    const session = Number(match[1]);
    const receiptRoot = `9-System/Recovery/campaign-closeout/session-${session}/`;
    const receipts = this.app.vault.getFiles().filter((file) => file.path.startsWith(receiptRoot) && file.extension === "json");
    if (receipts.length === 0) {
      throw new Error(`Closeout needs a reviewed, sealed and applied transaction with a verified receipt under ${receiptRoot}. Complete ${active.roomPath}/${active.displayName} Promotion Review.md and the Post-Game Shutdown Ritual first. No lifecycle or canonical owner was changed.`);
    }
    this.openWorkflowModal(
      "Close reviewed session",
      "Select an existing applied closeout receipt. The played journal, table log, named approval, sealed transaction, current owners and recovery backups must verify. Review the exact lifecycle append before executing; this does not apply or promote campaign changes.",
      [{ id: "receipt", label: "Applied closeout receipt", type: "select", required: true, value: receipts[0]?.path, options: Object.fromEntries(receipts.map((file) => [file.path, file.path])) }],
      "Verify and review closure",
      async (values) => {
        const receiptPath = stringValue(values, "receipt");
        if (!receipts.some((file) => file.path === receiptPath)) throw new Error("Select one of the displayed closeout receipts.");
        const verification = await this.verifySessionCloseout(active, session, receiptPath);
        const plan = buildClosedSessionProposal({
          currentLifecycleJsonl: await this.readOptionalLedger(VAULT_PATHS.lifecycleLedger),
          currentReceiptJsonl: await this.readOptionalLedger(VAULT_PATHS.receiptLedger),
          sessionId: lifecycleSessionId(active.displayName),
          actor: verification.approvedBy,
          timestamp: (/* @__PURE__ */ new Date()).toISOString(),
          sourceHashes: Object.fromEntries(verification.sources.map((source) => [source.path, source.contentHash]))
        });
        if (plan.status === "blocked") throw new Error(plan.message);
        if (plan.status === "unchanged") return;
        this.reviewProposal({ ...plan.proposal, evidenceSources: verification.sources.filter((source) => !source.path.startsWith(".tmp/")) }, async () => {
          const current = this.requireActiveSession();
          if (current.roomPath !== active.roomPath || current.displayName !== active.displayName) throw new Error("Active session changed after closeout review.");
          const refreshed = await this.verifySessionCloseout(active, session, receiptPath);
          if (JSON.stringify(refreshed) !== JSON.stringify(verification)) throw new Error("Closeout sources changed after review; preview the closure again.");
        });
      }
    );
  }
  async verifySessionCloseout(active, session, receiptPath) {
    const adapter = this.app.vault.adapter;
    if (!(adapter instanceof import_obsidian3.FileSystemAdapter)) throw new Error("Closeout verification requires the local vault filesystem.");
    const root = adapter.getBasePath();
    const script = `${root}/9-System/Apps/veiled-chicago-control-plane/scripts/verify-session-closeout.py`;
    if (!(0, import_node_fs.existsSync)(script)) throw new Error("The maintained closeout verification bridge is missing from the vault mirror.");
    const python = selectedPythonExecutable(this.settings.pythonExecutable);
    const output = await new Promise((resolve, reject) => {
      const child = (0, import_node_child_process.execFile)(
        python,
        [script, "--vault", root, "--receipt", receiptPath, "--session", String(session), "--room", active.roomPath],
        { cwd: root, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" }, timeout: this.settings.scriptTimeoutSeconds * 1e3, maxBuffer: 2 * 1024 * 1024, encoding: "utf8" },
        (error, stdout, stderr) => {
          this.activeChildren.delete(child);
          if (this.unloading) {
            reject(new Error("The Control Plane unloaded during closeout verification."));
            return;
          }
          if (error) {
            reject(new Error(this.redactLocalOutput(stdout.trim() || stderr.trim() || error.message)));
            return;
          }
          resolve(stdout);
        }
      );
      this.activeChildren.add(child);
    });
    const result = asRecord(JSON.parse(output));
    if (result.schema !== "vcg-session-closeout-verification/v1" || result.ok !== true || result.session_number !== session || result.room_path !== active.roomPath || result.receipt_path !== receiptPath || typeof result.approved_by !== "string" || !result.approved_by.trim() || !Array.isArray(result.evidence_sources) || result.evidence_sources.length < 4) {
      throw new Error("Closeout verifier returned an invalid or mismatched result.");
    }
    const sources = result.evidence_sources.map((value) => {
      const source = asRecord(value);
      if (typeof source.path !== "string" || normalizeVaultPath(source.path) !== source.path || typeof source.contentHash !== "string" || !/^[a-f0-9]{64}$/u.test(source.contentHash)) throw new Error("Closeout verifier returned invalid evidence.");
      return { path: source.path, contentHash: source.contentHash };
    });
    if (new Set(sources.map((source) => source.path)).size !== sources.length || !sources.some((source) => source.path === receiptPath)) throw new Error("Closeout verifier omitted or duplicated receipt evidence.");
    return { approvedBy: result.approved_by, sources };
  }
  currentTableEntity() {
    const activeFile = this.app.workspace.getActiveFile();
    if (!activeFile) return null;
    const derived = deriveEntityType(activeFile.path);
    if (derived === "npc" || derived === "location" || derived === "faction") {
      return { type: derived, path: activeFile.path };
    }
    if (activeFile.path === CURRENT_LEADS_PATH) return { type: "lead", path: activeFile.path };
    if (activeFile.path.startsWith(`${VAULT_PATHS.handoutsRoot}/`)) {
      const metadata = asRecord(this.app.metadataCache.getFileCache(activeFile)?.frontmatter);
      const reviewed = metadata.audience === "players" && metadata.canon_status === "canonical" && metadata.retrieval_scope === "live" && strictFrontmatterTrue(metadata.party_released) && strictFrontmatterTrue(metadata.issued);
      return { type: "handout", path: activeFile.path, reviewState: reviewed ? "reviewed" : "unreviewed" };
    }
    if (activeFile.path.includes("/Assets/Maps/") || ["png", "jpg", "jpeg", "webp", "svg"].includes(activeFile.extension.toLowerCase())) {
      return { type: "map", path: activeFile.path };
    }
    if (/encounter/i.test(activeFile.basename)) return { type: "encounter", path: activeFile.path };
    if (/ruling/i.test(activeFile.basename)) return { type: "ruling", path: activeFile.path };
    return { type: "other", path: activeFile.path };
  }
  async tableOperationContext() {
    const active = this.activeSession();
    const state = await this.currentLifecycleState();
    let phase = "idle";
    if (state.ok && active) {
      phase = state.state.sessions.find((session) => session.sessionId === lifecycleSessionId(active.displayName))?.phase ?? "idle";
    }
    const audioFiles = this.app.vault.getFiles().filter((file) => APPROVED_AUDIO_EXTENSIONS.has(file.extension.toLowerCase()));
    const handouts = this.eligiblePlayerHandouts();
    return {
      phase,
      activeSessionId: active ? lifecycleSessionId(active.displayName) : null,
      activeRoomPath: active?.roomPath ?? null,
      currentEntity: this.currentTableEntity(),
      capabilities: {
        "map-viewer": {
          enabled: this.settings.mapIntegrationEnabled,
          availability: "unavailable",
          diagnostic: "Loopback map server was not probed; the native map-note fallback remains available."
        },
        "encounter-tracker": {
          enabled: true,
          availability: "unavailable",
          diagnostic: "No reviewed adapter binds an encounter note to the installed tracker; inspect the native note instead."
        },
        "dice-roller": {
          enabled: true,
          availability: this.commandAvailable("obsidian-dice-roller:open-view") ? "available" : "unavailable",
          diagnostic: "The installed Dice Roller command is the bounded route."
        },
        "audio-queue": {
          enabled: this.settings.audioIntegrationEnabled,
          availability: audioFiles.length > 0 ? "available" : "unavailable",
          diagnostic: audioFiles.length > 0 ? void 0 : "No allowlisted local audio files were found."
        },
        "player-handoff": {
          enabled: this.settings.handoffExportEnabled,
          availability: handouts.length > 0 ? "available" : "unavailable",
          diagnostic: handouts.length > 0 ? void 0 : "No issued whole-party player handout passed the publication contract."
        }
      }
    };
  }
  async openTableOperations() {
    const context = await this.tableOperationContext();
    const plans = rankTableOperations(context);
    const planById = new Map(plans.map((plan) => [plan.id, plan]));
    const actions = plans.map((plan) => ({
      id: `table-${plan.id}`,
      title: plan.title,
      description: `${plan.description} ${plan.reason}`,
      group: "Live operations",
      icon: plan.mutates ? "notebook-pen" : "arrow-up-right",
      kind: "workflow",
      route: "session",
      verb: plan.mutates ? "CAPTURE" : "OPEN",
      keywords: [plan.keyboardLabel, plan.executionMode, plan.state],
      allowedSources: ["view", "command"]
    }));
    let modal;
    modal = new ControlActionSearchModal(this.app, {
      actions,
      favoriteActionIds: [],
      recentActions: [],
      opener: document.activeElement instanceof HTMLElement ? document.activeElement : null,
      getAvailability: (action) => {
        const plan = planById.get(action.id.slice("table-".length));
        return plan && plan.state !== "blocked" ? { available: true, reason: plan.reason } : { available: false, reason: plan?.reason ?? "Table route is no longer available." };
      },
      onChoose: (action) => {
        const plan = planById.get(action.id.slice("table-".length));
        if (plan) void this.executeTableOperation(plan);
      },
      onUnavailable: (action, reason) => {
        new import_obsidian3.Notice(`${action.title}: ${reason}`, 8e3);
        this.announceToViews(`${action.title} blocked. ${reason}`);
      },
      onDismiss: () => this.pendingCommandSearchModals.delete(modal)
    });
    this.pendingCommandSearchModals.add(modal);
    modal.open();
  }
  async executeTableOperation(plan) {
    if (plan.state === "blocked") throw new Error(plan.reason);
    const target = plan.steps[0]?.targetPath ? this.fileAt(plan.steps[0].targetPath) : null;
    if (target && ["open-npc", "open-location", "open-map", "inspect-encounter"].includes(plan.id)) {
      await this.openFile(target);
      return;
    }
    switch (plan.id) {
      case "capture-table-fact":
        await this.openEvidenceCapture({ title: "Capture table fact", description: "Record one observed table fact. The append-only record and its receipt do not change canon.", evidenceType: "table-fact", authorityMode: "played-observation", runtimeOrigin: "control-plane:table-fact", payloadLabel: "Verbatim observed fact", defaultAudience: "dm" });
        return;
      case "open-npc":
      case "open-location":
        await this.executeAction("open-entity-navigator", "view");
        return;
      case "open-map":
        await this.openFile(this.fileAt(VAULT_PATHS.mapRegistry));
        return;
      case "inspect-encounter":
        await this.openFile(this.fileAt(VAULT_PATHS.combatDashboard));
        return;
      case "start-encounter":
        throw new Error("Encounter start is blocked until a reviewed adapter can bind one explicit encounter note; no tracker state was changed.");
      case "roll":
        await this.executeAction("open-dice-tray", "view");
        return;
      case "queue-audio":
        this.openAudioQueue();
        return;
      case "reveal-reviewed-handout":
        await this.openPlayerHandoff("reveal");
        return;
      case "inspect-current-leads":
        await this.openFile(this.fileAt(CURRENT_LEADS_PATH));
        return;
      case "record-condition":
      case "record-damage":
      case "record-custody":
        this.openTableStateCapture(plan.id.replace("record-", ""));
        return;
      case "add-unresolved-question":
        await this.openEvidenceCapture({ title: "Capture open question", description: "Record the unresolved question exactly. No answer or consequence is inferred.", evidenceType: "open-question", authorityMode: "played-observation", runtimeOrigin: "control-plane:open-question", payloadLabel: "Unresolved question", defaultAudience: "dm" });
        return;
      case "report-integration-failure":
        await this.openEvidenceCapture({ title: "Report integration failure", description: "Record the unavailable capability and exact observed failure. This never records fabricated success.", evidenceType: "integration-failure", authorityMode: "played-observation", runtimeOrigin: "control-plane:integration-failure", payloadLabel: "Observed integration failure", defaultAudience: "dm" });
        return;
    }
  }
  openTableStateCapture(defaultKind) {
    const active = this.requireActiveSession();
    this.openCaptureWorkflow(
      "table-state",
      active,
      "Record condition, damage, or custody",
      "Capture one explicit subject-state observation. The record remains evidence and emits one receipt; it does not rewrite an entity owner.",
      [
        { id: "kind", label: "State kind", type: "select", required: true, value: defaultKind ?? "condition", options: { condition: "Condition", damage: "Damage", custody: "Custody" } },
        { id: "actor", label: "Actor", type: "text", required: true, value: "DM" },
        { id: "subject", label: "Subject path or stable name", type: "text", required: true, placeholder: "Explicit subject" },
        { id: "value", label: "Verbatim state", type: "textarea", required: true }
      ],
      "Capture state evidence",
      async (values, draft) => {
        const kind = stringValue(values, "kind");
        if (kind !== "condition" && kind !== "damage" && kind !== "custody") throw new Error("State kind is invalid.");
        const subject = stringValue(values, "subject");
        const payload = `${kind}; subject=${subject}; ${stringValue(values, "value")}`;
        const timestamp = draft.submittedAt;
        const record = createEvidenceRecord({ evidenceType: "table-fact", authorityMode: "played-observation", audience: "dm", actor: stringValue(values, "actor"), sessionOrConcern: active.displayName, source: { runtimeOrigin: "control-plane:table-state" }, sourceSnapshotHash: sha256Hex(payload), payloadVerbatim: payload, captureTimestamp: timestamp, occurrenceId: draft.occurrenceId });
        await this.pinCaptureEvidence(draft, record);
        const plan = buildCaptureEvidenceMutation({ record, currentEvidenceJsonl: await this.readOptionalLedger(VAULT_PATHS.evidenceLedger), currentReceiptJsonl: await this.readOptionalLedger(VAULT_PATHS.receiptLedger), receiptActor: stringValue(values, "actor"), timestamp });
        await this.executeLedgerMutationPlan(plan, `Record ${kind} ${record.id}`, () => this.assertCaptureScope(draft));
      }
    );
  }
  eligiblePlayerHandouts() {
    const root = this.app.vault.getAbstractFileByPath(VAULT_PATHS.handoutsRoot);
    if (!(root instanceof import_obsidian3.TFolder)) return [];
    return root.children.filter((child) => child instanceof import_obsidian3.TFile && child.extension.toLowerCase() === "md").filter((file) => {
      const metadata = asRecord(this.app.metadataCache.getFileCache(file)?.frontmatter);
      const audience = metadata.audience === "players" || metadata.audience === "both";
      const scope = metadata.retrieval_scope === "live" || metadata.retrieval_scope === "reference";
      return audience && metadata.canon_status === "canonical" && scope && strictFrontmatterTrue(metadata.party_released) && strictFrontmatterTrue(metadata.issued);
    }).sort((left, right) => left.path.localeCompare(right.path));
  }
  openAudioQueue() {
    const files = this.app.vault.getFiles().filter((file) => APPROVED_AUDIO_EXTENSIONS.has(file.extension.toLowerCase())).sort((left, right) => left.path.localeCompare(right.path));
    if (files.length === 0) {
      new import_obsidian3.Notice("Audio queue blocked: no allowlisted local audio files exist. No playback was attempted.", 9e3);
      this.announceToViews("Audio queue blocked; no local audio files were found.");
      return;
    }
    this.openWorkflowModal(
      "Queue audio",
      "Queueing appends one receipt and opens the selected local file for manual playback. There is no autoplay or network call.",
      [{ id: "audio", label: "Audio cue", type: "select", required: true, value: files[0]?.path, options: Object.fromEntries(files.map((file) => [file.path, file.path])) }],
      "Queue cue",
      async (values) => {
        const path = stringValue(values, "audio");
        const file = this.fileAt(path);
        if (!file || !APPROVED_AUDIO_EXTENSIONS.has(file.extension.toLowerCase())) throw new Error("Selected audio file is no longer allowlisted.");
        const resultHash = contentHash(`${file.path}
${file.stat.size}
${file.stat.mtime}`);
        await this.executeOperationalReceipt({ operation: "audio.queue", mutationId: `audio:${sha256Hex(file.path).slice(0, 24)}`, subjectIds: [sha256Hex(file.path)], resultHash, actor: "DM" });
        await this.openFile(file);
        new import_obsidian3.Notice(`Audio queued and opened for manual playback: ${file.path}.`, 7e3);
      }
    );
  }
  async openPlayerHandoff(mode) {
    const handouts = this.eligiblePlayerHandouts();
    if (handouts.length === 0) throw new Error("No issued whole-party player handout passed the audience, canon, scope, release, and issued gates.");
    this.openWorkflowModal(
      mode === "reveal" ? "Reveal reviewed handout" : "Generate player-safe handoff",
      "Only a direct child of the central Handouts root with canonical, live, whole-party release metadata is eligible. The exporter verifies links and source hashes before any reveal.",
      [{ id: "source", label: "Issued handout", type: "select", required: true, value: handouts[0]?.path, options: Object.fromEntries(handouts.map((file) => [file.path, file.path])) }],
      mode === "reveal" ? "Verify and reveal" : "Generate preview",
      async (values) => {
        const sourcePath = stringValue(values, "source");
        const source = this.eligiblePlayerHandouts().find((file) => file.path === sourcePath);
        if (!source) throw new Error("The selected handout no longer passes the player-safe publication contract.");
        const revision = this.playerPreviewRevision;
        const receipt = await this.runPlayerExport(source);
        await this.executeOperationalReceipt({
          operation: mode === "reveal" ? "handoff.reveal" : "handoff.generate",
          mutationId: `handoff:${mode}:${receipt.source_sha256}:${receipt.rendered_sha256}`,
          subjectIds: [receipt.source_sha256, receipt.rendered_sha256],
          resultHash: receipt.rendered_sha256,
          actor: "DM"
        });
        await this.openPlayerPreview(source, receipt, revision);
      },
      void 0,
      void 0,
      // Notices outlive the operator form and can overlap a later player preview.
      "Player handoff blocked. Check the operator workflow for details before opening a fresh preview."
    );
  }
  async readPlayerPreview(receipt) {
    const path = `${PLAYER_EXPORT_ROOT}/${receipt.deterministic_filename}`;
    const rendered = await this.app.vault.adapter.read(path);
    if (contentHash(rendered) !== receipt.rendered_sha256) throw new Error("The verified player preview changed. Generate a fresh preview.");
    const header = /^---\r?\n[\s\S]*?\r?\n---\r?\n/u.exec(rendered);
    if (!header) throw new Error("The player preview has no public metadata header.");
    return rendered.slice(header[0].length).trim();
  }
  async openPlayerPreview(source, receipt, revision = this.playerPreviewRevision) {
    const text = await this.readPlayerPreview(receipt);
    if (this.unloading) return;
    if (revision !== this.playerPreviewRevision) throw new Error("Player preview changed while opening. Generate a fresh preview.");
    const modal = new PlayerPreviewModal(this.app, receipt.public_title, receipt.recipient_context, text, async () => {
      try {
        const fresh = await this.runPlayerExport(source);
        if (fresh.rendered_sha256 !== receipt.rendered_sha256) throw new Error("Preview changed");
        return await this.readPlayerPreview(fresh);
      } catch {
        throw new Error("Release recheck failed or this preview changed. Close it and generate a fresh preview from the operator workflow.");
      }
    }, () => this.pendingPlayerPreviewModals.delete(modal));
    this.pendingPlayerPreviewModals.add(modal);
    modal.open();
  }
  invalidatePlayerPreviews(path, isFolder = false) {
    if (!this.unloading && !path.split("/").some((part) => part.startsWith("."))) {
      this.evidencePreviewRevision += 1;
      for (const modal of this.pendingWorkflowModals) if (modal instanceof EvidencePreviewModal) modal.invalidate();
    }
    if (this.unloading || !isFolder && !path.toLowerCase().endsWith(".md") || path.split("/").some((part) => part.startsWith("."))) return;
    this.playerPreviewRevision += 1;
    for (const modal of this.pendingPlayerPreviewModals) modal.invalidate();
  }
  async runPlayerExport(source) {
    if (this.unloading) throw new Error("The plugin unloaded before player export started.");
    if (!(this.app.vault.adapter instanceof import_obsidian3.FileSystemAdapter)) throw new Error("Player export requires a local filesystem adapter.");
    const adapter = this.app.vault.adapter;
    const root = adapter.getBasePath();
    const sourceHash = contentHash(await this.app.vault.read(source));
    if (this.unloading) throw new Error("The plugin unloaded before player export started.");
    const filename = `handout-${sourceHash.slice(0, 12)}-player-preview.md`;
    const outputPath = `${PLAYER_EXPORT_ROOT}/${filename}`;
    const receiptPath = `${outputPath}.receipt.json`;
    const validateReceipt = async () => {
      if (!await adapter.exists(receiptPath)) return null;
      let parsed;
      try {
        parsed = JSON.parse(await adapter.read(receiptPath));
      } catch {
        throw new Error(`Player export receipt is malformed: ${receiptPath}`);
      }
      const value = asRecord(parsed);
      if (value.schema_version !== 1 || value.artifact_type !== "player-safe-preview" || value.preview_only !== true || value.source_path !== source.path || value.source_sha256 !== sourceHash || typeof value.rendered_sha256 !== "string" || !/^[a-f0-9]{64}$/u.test(value.rendered_sha256) || value.deterministic_filename !== filename || value.audience !== "players" || value.canon_status !== "reviewed-source-preview" || typeof value.public_title !== "string" || !value.public_title.trim() || value.public_title.length > 200 || /[\u0000-\u001f\u007f]/u.test(value.public_title) || value.recipient_context !== "Whole party \xB7 local preview") {
        throw new Error(`Player export receipt failed its structural or source-hash contract: ${receiptPath}`);
      }
      if (!await adapter.exists(outputPath) || contentHash(await adapter.read(outputPath)) !== value.rendered_sha256) {
        throw new Error(`Player export output is missing or changed: ${outputPath}`);
      }
      if (contentHash(await this.app.vault.read(source)) !== sourceHash) {
        throw new Error(`Player export source changed before verification: ${source.path}`);
      }
      return value;
    };
    const scriptPath = `${root}/${PLAYER_EXPORT_SCRIPT}`;
    if (!(0, import_node_fs.existsSync)(scriptPath)) throw new Error(`Player export script is missing: ${PLAYER_EXPORT_SCRIPT}`);
    const python = selectedPythonExecutable(this.settings.pythonExecutable);
    await new Promise((resolve, reject) => {
      let child;
      child = (0, import_node_child_process.execFile)(
        python,
        [scriptPath, "--vault", root, "player-export", source.path, "--output", outputPath],
        { cwd: root, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" }, timeout: this.settings.scriptTimeoutSeconds * 1e3, maxBuffer: 2 * 1024 * 1024, encoding: "utf8" },
        (error, stdout, stderr) => {
          this.activeChildren.delete(child);
          if (this.unloading) {
            reject(new Error("The Control Plane unloaded before player-safe export completed."));
            return;
          }
          if (error) {
            reject(new Error(this.redactLocalOutput(stderr.trim() || stdout.trim() || error.message)));
            return;
          }
          resolve();
        }
      );
      this.activeChildren.add(child);
    });
    const receipt = await validateReceipt();
    if (!receipt) throw new Error(`Player export completed without a durable receipt: ${receiptPath}`);
    return receipt;
  }
  async executeOperationalReceipt(input) {
    const current = await this.readOptionalLedger(VAULT_PATHS.receiptLedger);
    const records = parseLedgerJsonl(current ?? "", { allowedRecordKinds: ["receipt"] }).filter((record) => record.recordKind === "receipt");
    const existing = records.find((record) => record.operation === input.operation && record.mutationId === input.mutationId);
    if (existing) return existing;
    const receipt = createMutationReceiptRecord({ ...input, timestamp: (/* @__PURE__ */ new Date()).toISOString() });
    const serialized = serializeLedgerRecord(receipt);
    const proposal = {
      id: `vc4-receipt-${sha256Hex(`${input.operation}:${input.mutationId}`).slice(0, 24)}`,
      title: `Record ${input.operation} receipt`,
      summary: `Append one visible receipt for ${input.operation}; no canonical file is a mutation target.`,
      phase: "propose",
      canonImpact: "none",
      operations: [{ kind: current === null ? "create" : "append", path: VAULT_PATHS.receiptLedger, contents: serialized }]
    };
    validateProposal(proposal);
    await this.executeCandidateProposal(proposal);
    return receipt;
  }
  async executeLedgerMutationPlan(plan, label, beforeWrite) {
    if (this.unloading) return;
    beforeWrite?.();
    if (plan.status === "duplicate") {
      new import_obsidian3.Notice(`${label}: duplicate or already-recorded conflict; no write was made.`, 7e3);
      this.announceToViews(`${label}: no-op; duplicate evidence was not written.`);
      return;
    }
    if (!plan.proposal) throw new Error(`${label} did not compile a reviewed append proposal.`);
    await this.executeCandidateProposal(plan.proposal, beforeWrite);
    if (this.unloading) return;
    if (plan.status === "conflict") {
      new import_obsidian3.Notice(`${label}: conflict recorded and downstream authority remains blocked.`, 1e4);
      this.announceToViews(`${label}: conflict recorded; no canon unlock occurred.`);
    }
  }
  async executeCandidateProposal(proposal, beforeWrite, expectedTargets) {
    const capture = async (path) => {
      const target = this.app.vault.getAbstractFileByPath(path);
      if (target instanceof import_obsidian3.TFolder) return buildTargetBaseline(path, "folder", null, null, null);
      if (!(target instanceof import_obsidian3.TFile)) return buildTargetBaseline(path, "missing", null, null, null);
      const contents = await this.app.vault.read(target);
      return buildTargetBaseline(path, "file", contents, target.stat.mtime, target.stat.size);
    };
    const [targetBaselines, evidenceBaselines] = await Promise.all([
      Promise.all(proposal.operations.map((operation) => capture(operation.path))),
      Promise.all((proposal.evidenceSources ?? []).map((source) => capture(source.path)))
    ]);
    for (const [path, hash] of Object.entries(expectedTargets ?? {})) {
      const baseline = targetBaselines.find((entry) => entry.path === path);
      if (!baseline || baseline.contentHash !== hash || baseline.kind !== (hash === null ? "missing" : "file")) throw new Error(`Target changed after workflow review: ${path}`);
    }
    const reviewed = { ...proposal, targetBaselines, evidenceBaselines };
    validateReviewedProposal(reviewed);
    await this.executeReviewedProposal(reviewed, beforeWrite);
    if (this.unloading) throw new Error("The plugin unloaded before workflow completion.");
  }
  requireActiveSession() {
    const active = this.activeSession();
    if (!active) throw new Error("Select an explicit active session room first.");
    return active;
  }
  reviewProposal(proposal, beforeExecute, afterExecute, beforeWrite) {
    if (this.unloading) return;
    const focusOpener = this.modalChainOpener ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    let modal;
    modal = new ProposalReviewModal(
      this.app,
      proposal,
      async (reviewed) => {
        await beforeExecute?.();
        await this.executeReviewedProposal(reviewed, beforeWrite);
        if (this.unloading) return;
        await afterExecute?.();
      },
      () => this.pendingProposalModals.delete(modal),
      focusOpener
    );
    this.pendingProposalModals.add(modal);
    modal.open();
  }
  captureScope(active) {
    const adapter = this.app.vault.adapter;
    if (!(adapter instanceof import_obsidian3.FileSystemAdapter)) throw new Error("Local capture recovery requires this vault's filesystem identity.");
    return { vault: sha256Hex(adapter.getBasePath()), roomPath: active?.roomPath ?? null, displayName: active?.displayName ?? null };
  }
  assertCaptureScope(draft) {
    if (this.unloading) throw new Error("The plugin unloaded; reopen the capture after enabling it.");
    const scope = this.captureScope(draft.kind === "quick" ? null : this.activeSession());
    const blocked2 = captureDraftBlock(draft, scope);
    if (blocked2) throw new Error(blocked2);
  }
  async completeCapture(draft) {
    this.settings.captureDrafts = readCaptureDrafts(this.settings.captureDrafts).filter((entry) => entry.occurrenceId !== draft.occurrenceId);
    await this.saveSettings();
  }
  async pinCaptureEvidence(draft, record) {
    const drafts = readCaptureDrafts(this.settings.captureDrafts);
    const saved = drafts.find((entry) => entry.occurrenceId === draft.occurrenceId);
    if (!saved) throw new Error("The unfinished capture is no longer available. Reopen the capture form.");
    if (saved.evidenceFingerprint !== void 0 && saved.evidenceFingerprint !== record.fingerprint) {
      throw new Error("The capture source or definition changed after the first attempt. Retry cannot change that occurrence; explicitly discard it before starting a new capture.");
    }
    this.settings.captureDrafts = storeCaptureDraft(drafts, { ...saved, evidenceFingerprint: record.fingerprint });
    await this.saveSettings();
  }
  async reviewCaptureProposal(proposal, draft) {
    this.assertCaptureScope(draft);
    const operation = proposal.operations[0];
    if (proposal.operations.length !== 1 || operation?.kind !== "append") throw new Error("Capture recovery expects one append-only candidate.");
    const target = this.fileAt(operation.path);
    const contents = target ? await this.app.vault.read(target) : "";
    if (contents.includes(proposal.id)) {
      if (contents.split(operation.contents).length !== 2 || contents.split(proposal.id).length !== operation.contents.split(proposal.id).length) throw new Error("Capture identity exists with different or repeated content. Inspect the existing append before retrying.");
      await this.recordTransaction(proposal, true);
      await this.completeCapture(draft);
      new import_obsidian3.Notice("This capture already exists with the exact submitted content; no duplicate append was made.");
      return false;
    }
    this.reviewProposal(proposal, async () => this.assertCaptureScope(draft), () => this.completeCapture(draft));
    return false;
  }
  openCaptureWorkflow(kind, active, heading, description, fields, submitLabel, onSubmit, validateValues) {
    if (this.openCaptureKinds.has(kind)) {
      new import_obsidian3.Notice("This capture form is already open. Finish or close it before opening another.");
      return;
    }
    const scope = this.captureScope(active);
    const existing = readCaptureDrafts(this.settings.captureDrafts).find((entry) => entry.kind === kind);
    const defaults = Object.fromEntries(fields.map((field) => [field.id, field.value ?? (field.type === "toggle" ? false : "")]));
    let draft = existing ?? newCaptureDraft(kind, scope, defaults);
    const hooks = {
      description: () => `${heading} \xB7 ${draft.scope.displayName ?? "Operations inbox"} \xB7 ${draft.scope.roomPath ?? "No session"}. Local unfinished input only; recovery never submits it.`,
      ...existing ? { recovery: { values: existing.values, blockedReason: captureDraftBlock(existing, scope) ?? captureDraftFieldsBlock(existing, fields) } } : {},
      frozen: () => draft.submittedAt !== null,
      onChange: async (values) => {
        draft = updateCaptureDraft(draft, values);
        this.settings.captureDrafts = storeCaptureDraft(readCaptureDrafts(this.settings.captureDrafts), draft);
        await this.saveSettings();
      },
      onDiscard: async () => {
        await this.completeCapture(draft);
        draft = newCaptureDraft(kind, scope, defaults);
      }
    };
    this.openCaptureKinds.add(kind);
    this.openWorkflowModal(
      heading,
      description,
      fields,
      submitLabel,
      async (values) => {
        draft = readCaptureDrafts(this.settings.captureDrafts).find((entry) => entry.occurrenceId === draft.occurrenceId) ?? draft;
        this.assertCaptureScope(draft);
        const fieldsBlocked = captureDraftFieldsBlock(draft, fields);
        if (fieldsBlocked) throw new Error(fieldsBlocked);
        validateValues?.(values);
        draft = updateCaptureDraft(draft, values, true);
        this.settings.captureDrafts = storeCaptureDraft(readCaptureDrafts(this.settings.captureDrafts), draft);
        await this.saveSettings();
        this.assertCaptureScope(draft);
        if (await onSubmit(values, draft) !== false) await this.completeCapture(draft);
      },
      hooks,
      () => this.openCaptureKinds.delete(kind)
    );
  }
  openWorkflowModal(heading, description, fields, submitLabel, onSubmit, draft, onDismiss, errorNoticeMessage, secondaryAction) {
    if (this.unloading) return;
    const focusOpener = this.modalChainOpener ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    const runInModalChain = async (action) => {
      if (this.unloading) return;
      const priorOpener = this.modalChainOpener;
      this.modalChainOpener = focusOpener;
      try {
        await action();
      } finally {
        this.modalChainOpener = priorOpener;
      }
    };
    let modal;
    modal = new WorkflowFormModal(
      this.app,
      heading,
      `${description} Target: ${this.executionTarget()}`,
      fields,
      submitLabel,
      (values) => runInModalChain(() => onSubmit(values)),
      () => {
        this.pendingWorkflowModals.delete(modal);
        onDismiss?.();
      },
      focusOpener,
      draft,
      errorNoticeMessage,
      secondaryAction ? { label: secondaryAction.label, onSubmit: () => runInModalChain(secondaryAction.onSubmit) } : void 0
    );
    this.pendingWorkflowModals.add(modal);
    modal.open();
  }
  proposalId(kind) {
    return `vcg-${kind}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
  }
  today() {
    return (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
  }
  async executeReviewedProposal(proposal, beforeWrite) {
    if (this.unloading) throw new Error("The plugin is unloading; transaction execution is blocked.");
    validateReviewedProposal(proposal);
    if (this.transactionInProgress) throw new Error("Another reviewed transaction is already in progress.");
    this.transactionInProgress = true;
    const createdFiles = [];
    const appends = [];
    try {
      if (this.settings.proposalReplayIds.includes(proposal.id)) {
        throw new Error(`Proposal ${proposal.id} has already executed or has an unsafe rollback state; create a new proposal to retry.`);
      }
      const plan = await Promise.all(proposal.operations.map(async (operation, index) => {
        this.preflightParentFolders(operation.path);
        const baseline = proposal.targetBaselines[index];
        if (!baseline) throw new Error(`Reviewed target baseline is missing: ${operation.path}`);
        const target = this.app.vault.getAbstractFileByPath(operation.path);
        const targetKind = target instanceof import_obsidian3.TFile ? "file" : target instanceof import_obsidian3.TFolder ? "folder" : "missing";
        const contents = target instanceof import_obsidian3.TFile ? await this.app.vault.read(target) : null;
        const mtime = target instanceof import_obsidian3.TFile ? target.stat.mtime : null;
        const size = target instanceof import_obsidian3.TFile ? target.stat.size : null;
        const differences = targetBaselineDifferences(baseline, targetKind, contents, mtime, size);
        if (differences.length > 0) {
          throw new Error(`Target changed after preview: ${operation.path} (${differences.join(", ")})`);
        }
        return { operation, baseline, mode: resolveOperationMode(operation, baseline.kind) };
      }));
      await this.assertEvidenceSourcesUnchanged(proposal);
      if (this.unloading) throw new Error("The plugin unloaded after transaction preflight.");
      for (const item of plan) {
        beforeWrite?.();
        if (this.unloading) throw new Error("The plugin unloaded before all reviewed operations completed.");
        await this.ensureParentFolders(item.operation.path);
        await this.assertEvidenceSourcesUnchanged(proposal);
        if (this.unloading) throw new Error("The plugin unloaded before the next reviewed operation.");
        beforeWrite?.();
        if (item.mode === "create") {
          if (this.app.vault.getAbstractFileByPath(item.operation.path)) {
            throw new Error(`Reviewed create target changed after preflight: ${item.operation.path}`);
          }
          const contents = item.operation.kind === "append" ? `${item.operation.initialContents ?? ""}${item.operation.contents}` : item.operation.contents;
          await this.app.vault.create(item.operation.path, contents);
          createdFiles.push({ path: item.operation.path, expected: contents });
          continue;
        }
        const appendTarget = this.app.vault.getAbstractFileByPath(item.operation.path);
        if (!(appendTarget instanceof import_obsidian3.TFile) || item.operation.kind !== "append") {
          throw new Error(`Reviewed append target changed before execution: ${item.operation.path}`);
        }
        if (appendTarget.stat.mtime !== item.baseline.mtime || appendTarget.stat.size !== item.baseline.size) {
          throw new Error(`Reviewed append metadata changed before execution: ${item.operation.path}`);
        }
        let before = null;
        let expected = null;
        let baselineMatched = false;
        await this.app.vault.process(appendTarget, (current) => {
          if (this.unloading) return current;
          if (contentHash(current) !== item.baseline.contentHash) return current;
          baselineMatched = true;
          before = current;
          expected = `${current}${item.operation.contents}`;
          return expected;
        });
        if (!baselineMatched) {
          throw new Error(`Reviewed append content changed before atomic write: ${item.operation.path}`);
        }
        if (before === null || expected === null) {
          throw new Error(`Append baseline was not captured atomically: ${item.operation.path}`);
        }
        appends.push({ path: item.operation.path, before, expected });
      }
      if (this.unloading) throw new Error("The plugin unloaded before the transaction receipt was recorded.");
      await this.recordTransaction(proposal, true);
      if (this.unloading) return;
      new import_obsidian3.Notice(`${proposal.title}: applied ${plan.length} reviewed operation(s).`, 7e3);
      this.announceToViews(
        `${proposal.title}: applied ${plan.length} reviewed operation(s); transaction ${proposal.id} recorded.`
      );
    } catch (error) {
      const rollbackErrors = await this.rollbackProposal(createdFiles, appends);
      try {
        await this.recordTransaction(proposal, false, rollbackErrors.length > 0);
      } catch (receiptError) {
        rollbackErrors.push(
          `transaction receipt could not be saved: ${receiptError instanceof Error ? receiptError.message : String(receiptError)}`
        );
      }
      const message = error instanceof Error ? error.message : String(error);
      const detail = rollbackErrors.length > 0 ? ` Rollback attention: ${rollbackErrors.join("; ")}` : " Rollback completed.";
      this.announceToViews(`${proposal.title} failed.${detail}`);
      throw new Error(`${message}.${detail}`);
    } finally {
      this.transactionInProgress = false;
      if (!this.unloading) await this.refreshViews();
    }
  }
  async assertEvidenceSourcesUnchanged(proposal) {
    for (const baseline of proposal.evidenceBaselines ?? []) {
      const source = this.app.vault.getAbstractFileByPath(baseline.path);
      if (!(source instanceof import_obsidian3.TFile)) throw new Error(`Reviewed evidence source is no longer a file: ${baseline.path}`);
      const contents = await this.app.vault.read(source);
      const differences = targetBaselineDifferences(baseline, "file", contents, source.stat.mtime, source.stat.size);
      if (differences.length > 0) {
        throw new Error(`Evidence source changed after preview: ${baseline.path} (${differences.join(", ")})`);
      }
    }
  }
  preflightParentFolders(filePath) {
    const segments = normalizeVaultPath(filePath).split("/").slice(0, -1);
    let current = "";
    for (const segment of segments) {
      current = current ? `${current}/${segment}` : segment;
      if (this.app.vault.getAbstractFileByPath(current) instanceof import_obsidian3.TFile) {
        throw new Error(`A file blocks required folder: ${current}`);
      }
    }
  }
  async ensureParentFolders(filePath) {
    const segments = normalizeVaultPath(filePath).split("/").slice(0, -1);
    let current = "";
    for (const segment of segments) {
      if (this.unloading) throw new Error("The plugin unloaded during folder preparation.");
      current = current ? `${current}/${segment}` : segment;
      const existing = this.app.vault.getAbstractFileByPath(current);
      if (existing instanceof import_obsidian3.TFile) throw new Error(`A file blocks required folder: ${current}`);
      if (existing instanceof import_obsidian3.TFolder) continue;
      await this.app.vault.createFolder(current);
    }
  }
  async rollbackProposal(createdFiles, appends) {
    const errors = [];
    for (const append of [...appends].reverse()) {
      const file = this.fileAt(append.path);
      if (!file) {
        errors.push(`append target disappeared: ${append.path}`);
        continue;
      }
      try {
        let restored = false;
        await this.app.vault.process(file, (current) => {
          if (!contentMatchesExpected(current, append.expected)) return current;
          restored = true;
          return append.before;
        });
        if (!restored) {
          errors.push(`append target changed after write; left intact: ${append.path}`);
        }
      } catch (error) {
        errors.push(`${append.path}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    for (const created of [...createdFiles].reverse()) {
      const file = this.fileAt(created.path);
      if (!file) continue;
      try {
        let unchanged = false;
        await this.app.vault.process(file, (current) => {
          unchanged = contentMatchesExpected(current, created.expected);
          return current;
        });
        if (!unchanged) {
          errors.push(`created target changed after write; left intact: ${created.path}`);
          continue;
        }
        const verifiedMtime = file.stat.mtime;
        const verifiedSize = file.stat.size;
        const currentTarget = this.app.vault.getAbstractFileByPath(created.path);
        if (currentTarget !== file || file.stat.mtime !== verifiedMtime || file.stat.size !== verifiedSize) {
          errors.push(`created target identity changed before trash; left intact: ${created.path}`);
          continue;
        }
        await this.app.fileManager.trashFile(file);
      } catch (error) {
        errors.push(`${created.path}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return errors;
  }
  async recordTransaction(proposal, ok, lockReplay = false) {
    const record = {
      id: proposal.id,
      title: proposal.title,
      ok,
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      operationCount: proposal.operations.length,
      summary: proposal.summary
    };
    this.settings.recentTransactions = [
      record,
      ...this.settings.recentTransactions.filter((candidate) => candidate.id !== proposal.id)
    ].slice(0, 12);
    if (ok || lockReplay) {
      this.settings.proposalReplayIds = [
        proposal.id,
        ...this.settings.proposalReplayIds.filter((candidate) => candidate !== proposal.id)
      ].slice(0, 256);
    }
    await this.saveSettings();
  }
  async runScriptAction(action) {
    if (this.unloading || !action.scriptId || this.runningActions.has(action.id)) return;
    this.runningActions.add(action.id);
    await this.refreshViews();
    try {
      const payload = await this.invokeControlWrapper(action.scriptId);
      if (this.unloading) return;
      const combined = this.redactLocalOutput(
        [payload.stdout.trim(), payload.stderr.trim()].filter(Boolean).join("\n\n")
      );
      const output = combined.slice(-this.settings.maxOutputCharacters);
      const record = {
        actionId: action.id,
        title: action.title,
        ok: payload.ok,
        timestamp: (/* @__PURE__ */ new Date()).toISOString(),
        durationMs: payload.duration_ms,
        output
      };
      this.settings.recentRuns = [record, ...this.settings.recentRuns.filter((run) => run.actionId !== action.id)].slice(0, 8);
      await this.saveSettings();
      if (this.unloading) return;
      new import_obsidian3.Notice(`${action.title}: ${payload.ok ? "PASS" : "attention required"}.`, payload.ok ? 4e3 : 1e4);
    } catch (error) {
      if (this.unloading) return;
      const message = error instanceof Error ? error.message : String(error);
      this.settings.recentRuns = [
        {
          actionId: action.id,
          title: action.title,
          ok: false,
          timestamp: (/* @__PURE__ */ new Date()).toISOString(),
          durationMs: 0,
          output: this.redactLocalOutput(message).slice(-this.settings.maxOutputCharacters)
        },
        ...this.settings.recentRuns.filter((run) => run.actionId !== action.id)
      ].slice(0, 8);
      await this.saveSettings();
      if (this.unloading) return;
      new import_obsidian3.Notice(`${action.title} failed: ${message}`, 12e3);
    } finally {
      this.runningActions.delete(action.id);
      if (!this.unloading) await this.refreshViews();
    }
  }
  invokeControlWrapper(scriptId) {
    if (this.unloading) return Promise.reject(new Error("The plugin unloaded before the action started."));
    const adapter = this.app.vault.adapter;
    if (!(adapter instanceof import_obsidian3.FileSystemAdapter)) return Promise.reject(new Error("Local filesystem access is unavailable."));
    const root = adapter.getBasePath();
    const scriptPath = `${root}/${VAULT_PATHS.controlWrapper}`;
    return new Promise((resolve, reject) => {
      let child;
      child = (0, import_node_child_process.execFile)(
        selectedPythonExecutable(this.settings.pythonExecutable),
        [
          scriptPath,
          "run",
          scriptId,
          "--expect-vault",
          root,
          "--json",
          "--timeout-seconds",
          String(Math.max(2, this.settings.scriptTimeoutSeconds - 3))
        ],
        {
          cwd: root,
          env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
          timeout: this.settings.scriptTimeoutSeconds * 1e3,
          maxBuffer: 2 * 1024 * 1024,
          encoding: "utf8"
        },
        (error, stdout, stderr) => {
          this.activeChildren.delete(child);
          if (this.unloading) {
            reject(new Error("The control-plane plugin unloaded before the action completed."));
            return;
          }
          const text = stdout.trim();
          if (!text) {
            reject(new Error(stderr.trim() || error?.message || "Control wrapper returned no output."));
            return;
          }
          try {
            const payload = validateControlResult(JSON.parse(text), scriptId);
            if (error && payload.ok) throw new Error("Control wrapper process error conflicts with a successful payload.");
            resolve(payload);
          } catch (parseError) {
            const detail = parseError instanceof Error ? parseError.message : String(parseError);
            reject(new Error(`Could not parse or validate control wrapper output: ${detail}`));
          }
        }
      );
      this.activeChildren.add(child);
    });
  }
  applyProfilesToAllLeaves() {
    this.clearManagedProfiles();
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view;
      if (!(view instanceof import_obsidian3.MarkdownView) || !view.file) continue;
      const frontmatter2 = asRecord(this.app.metadataCache.getFileCache(view.file)?.frontmatter);
      const profiles = this.settings.autoProfiles ? profilesForPath(view.file.path, frontmatter2) : [];
      for (const element of view.containerEl.querySelectorAll(".markdown-preview-view, .markdown-source-view")) {
        const added = /* @__PURE__ */ new Set();
        for (const profile of profiles) {
          if (!element.classList.contains(profile)) {
            element.classList.add(profile);
            added.add(profile);
          }
        }
        if (added.size > 0) this.profileAssignments.set(element, added);
        this.applySemanticAttributes(element, frontmatter2);
      }
      this.prepareWorkflowDom(view.containerEl);
    }
  }
  applySemanticAttributes(element, frontmatter2) {
    const values = {
      "data-vcg-audience": frontmatter2.audience,
      "data-vcg-canon": frontmatter2.canon_status,
      "data-vcg-retrieval": frontmatter2.retrieval_scope,
      "data-vcg-session-state": frontmatter2.session_status ?? frontmatter2.status,
      "data-vcg-note-state": frontmatter2.NoteStatus
    };
    const snapshots = /* @__PURE__ */ new Map();
    for (const [name, raw] of Object.entries(values)) {
      const token = attributeToken(raw);
      if (!token) continue;
      snapshots.set(name, element.getAttribute(name));
      element.setAttribute(name, token);
    }
    if (snapshots.size > 0) this.attributeAssignments.set(element, snapshots);
  }
  prepareWorkflowDom(root) {
    this.prepareTabbedCallouts(root);
    const stateLabels = {
      "vcg-live": "Live",
      "vcg-blocked": "Blocked",
      "vcg-closeout": "Closeout"
    };
    for (const [type, label] of Object.entries(stateLabels)) {
      for (const callout of root.querySelectorAll(`.callout[data-callout="${type}"]`)) {
        const title = callout.querySelector(":scope > .callout-title");
        if (!title || title.querySelector(".vc-control-sr-state")) continue;
        const state = title.createSpan({ cls: "vc-control-sr-state", text: `Status: ${label}.` });
        this.insertedStateLabels.add(state);
      }
    }
  }
  prepareTabbedCallouts(root) {
    const selects = root.querySelectorAll(
      ".tabbed select, select.tabbed, .mb-input.tabbed select, .mb-input-wrapper.tabbed select"
    );
    for (const select of selects) {
      if (select.dataset.vcgTabsBound === "true") continue;
      const owner = select.closest(".callout") ?? select.parentElement;
      const box = owner?.querySelector('.callout[data-callout="tabbed-box"]');
      if (!box) continue;
      const panels = [...box.querySelectorAll('.callout[data-callout="div-m"]')].filter(
        (panel) => panel.closest('.callout[data-callout="tabbed-box"]') === box
      );
      if (panels.length === 0) continue;
      this.tabSelectSnapshots.set(select, {
        bound: select.getAttribute("data-vcg-tabs-bound"),
        controls: select.getAttribute("aria-controls")
      });
      if (!this.tabBoxSnapshots.has(box)) {
        this.tabBoxSnapshots.set(box, {
          id: box.getAttribute("id"),
          ready: box.getAttribute("data-vcg-tabs-ready")
        });
      }
      for (const panel of panels) {
        if (this.tabPanelSnapshots.has(panel)) continue;
        this.tabPanelSnapshots.set(panel, {
          hidden: panel.getAttribute("hidden"),
          ariaHidden: panel.getAttribute("aria-hidden")
        });
      }
      const boxId = box.id || `vcg-tabs-${Math.random().toString(36).slice(2, 10)}`;
      box.id = boxId;
      box.dataset.vcgTabsReady = "true";
      select.dataset.vcgTabsBound = "true";
      select.setAttribute("aria-controls", boxId);
      const update = () => {
        const numeric = Number.parseInt(select.value, 10);
        const active = Number.isFinite(numeric) && numeric >= 1 ? numeric - 1 : Math.max(0, select.selectedIndex);
        panels.forEach((panel, index) => {
          panel.hidden = index !== active;
          panel.setAttribute("aria-hidden", String(index !== active));
        });
      };
      this.registerDomEvent(select, "change", update);
      update();
    }
  }
  clearManagedProfiles() {
    for (const [element, classes] of this.profileAssignments) {
      for (const className of classes) element.classList.remove(className);
    }
    this.profileAssignments.clear();
    for (const [element, snapshots] of this.attributeAssignments) {
      for (const [name, value] of snapshots) this.restoreAttribute(element, name, value);
    }
    this.attributeAssignments.clear();
  }
  restoreWorkflowDom() {
    for (const state of this.insertedStateLabels) state.remove();
    this.insertedStateLabels.clear();
    for (const [panel, snapshot] of this.tabPanelSnapshots) {
      this.restoreAttribute(panel, "hidden", snapshot.hidden);
      this.restoreAttribute(panel, "aria-hidden", snapshot.ariaHidden);
    }
    this.tabPanelSnapshots.clear();
    for (const [box, snapshot] of this.tabBoxSnapshots) {
      this.restoreAttribute(box, "id", snapshot.id);
      this.restoreAttribute(box, "data-vcg-tabs-ready", snapshot.ready);
    }
    this.tabBoxSnapshots.clear();
    for (const [select, snapshot] of this.tabSelectSnapshots) {
      this.restoreAttribute(select, "data-vcg-tabs-bound", snapshot.bound);
      this.restoreAttribute(select, "aria-controls", snapshot.controls);
    }
    this.tabSelectSnapshots.clear();
  }
  restoreAttribute(element, name, value) {
    if (value === null) element.removeAttribute(name);
    else element.setAttribute(name, value);
  }
  sourceBlockReason(action, source) {
    if (action.allowedSources.includes(source)) return null;
    return `Veiled Chicago Control Plane blocked ${action.title} from the ${source} action source.`;
  }
  redactLocalOutput(value) {
    const adapter = this.app.vault.adapter;
    if (!(adapter instanceof import_obsidian3.FileSystemAdapter)) return value;
    const root = adapter.getBasePath();
    const variants = /* @__PURE__ */ new Set([root, root.replaceAll("\\", "/"), root.replaceAll("/", "\\")]);
    let redacted = value;
    for (const variant of variants) {
      if (variant) redacted = redacted.split(variant).join("<vault>");
    }
    return redacted;
  }
  async updateStatusButton() {
    if (this.unloading || !this.statusButton) return;
    const live = await this.readLiveState();
    if (this.unloading) return;
    const sessionMatch = live.latestLabel.match(/(?:session|s)\s*0?(\d+)/i);
    const session = sessionMatch?.[1] ? `S${sessionMatch[1].padStart(2, "0")}` : "S?";
    this.statusButton.setText(`VC / ${session} / ${live.deploymentMode}`);
    this.statusButton.setAttr(
      "aria-label",
      `Open Veiled Chicago Control Plane. Latest ${session}; deployment ${live.deploymentMode}.`
    );
  }
  fileAt(path) {
    const candidate = this.app.vault.getAbstractFileByPath(path);
    return candidate instanceof import_obsidian3.TFile ? candidate : null;
  }
  commandManager() {
    const manager = this.app.commands;
    return manager && typeof manager === "object" ? manager : null;
  }
  commandAvailable(id) {
    const manager = this.commandManager();
    if (!manager) return false;
    if (typeof manager.findCommand === "function") return Boolean(manager.findCommand(id));
    return Boolean(manager.commands && Object.prototype.hasOwnProperty.call(manager.commands, id));
  }
  pluginEnabled(id) {
    const manager = this.app.plugins;
    if (!manager || typeof manager !== "object") return false;
    return Boolean(manager.enabledPlugins?.has(id) || manager.plugins?.[id]);
  }
  executeCommand(id) {
    const manager = this.commandManager();
    return typeof manager?.executeCommandById === "function" && manager.executeCommandById(id);
  }
};
