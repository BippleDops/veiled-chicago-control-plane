import assert from "node:assert/strict";

import {
  acceptedSelectionFromEvidence,
  canonicalContentHash,
  createCanonProposalRecord,
  createEvidenceRecord,
  createEvidenceReviewPreview,
  createEvidenceReviewRecord,
  createMutationReceiptRecord,
  evidenceContextSummary,
  evidenceSourceIdentity,
  EVIDENCE_LEDGER_LIMITS,
  LEGACY_DM_SELECTION_AUTHORITY_MODE,
  migrateLegacySelectionEvidence,
  normalizeSelectionAuthorityMode,
  parseLedgerJsonl,
  planLedgerAppend,
  resolveFreshApprovedSelection,
  reviewSetHash,
  rulingExpiryReview,
  serializeLedgerJsonl,
  serializeLedgerRecord,
  sha256Hex,
  stableCanonicalJson,
  validateEvidenceRecord,
  validateLedgerRecord,
  type AuthorityMode,
  type EvidenceAudience,
  type EvidenceRecord,
  type EvidenceReviewRecord,
  type EvidenceSource,
  type FreshSelectionResolution,
  type SelectionBlockCode,
  type SelectionAuthorityMode,
  type SelectionOriginPolicy
} from "../src/evidence-ledger";

const CAPTURED_AT = "2026-08-31T15:00:00.000Z";
const REVIEWED_AT = "2026-08-31T15:05:00.000Z";
const NOW = "2026-08-31T15:10:00.000Z";
const SOURCE_HASH = sha256Hex("source snapshot");
const OTHER_HASH = sha256Hex("changed source snapshot");

const originPolicy: SelectionOriginPolicy = {
  "player-declaration": {
    pathPrefixes: ["1-Campaign/Sessions"],
    runtimeOrigins: ["control-plane:player-declaration"],
    actors: ["Player table"]
  },
  "dm-selection-live-handoff": {
    pathPrefixes: ["1-Campaign/DM"],
    runtimeOrigins: ["control-plane:dm-live-handoff"],
    actors: ["DM"]
  }
};

function expectThrow(callback: () => unknown, message: RegExp): void {
  assert.throws(callback, message);
}

function makeEvidence(overrides: Partial<{
  evidenceType: "table-fact" | "selection" | "open-question" | "ruling" | "integration-failure";
  authorityMode: AuthorityMode;
  audience: EvidenceAudience;
  actor: string;
  sessionOrConcern: string;
  source: EvidenceSource;
  sourceSnapshotHash: string;
  payloadVerbatim: string;
  captureTimestamp: string;
}> = {}): EvidenceRecord {
  return createEvidenceRecord({
    evidenceType: overrides.evidenceType ?? "table-fact",
    authorityMode: overrides.authorityMode ?? "played-observation",
    audience: overrides.audience ?? "dm",
    actor: overrides.actor ?? "DM",
    sessionOrConcern: overrides.sessionOrConcern ?? "Session 9",
    source: overrides.source ?? { path: "1-Campaign/Sessions/Session 9/Table Log.md" },
    sourceSnapshotHash: overrides.sourceSnapshotHash ?? SOURCE_HASH,
    payloadVerbatim: overrides.payloadVerbatim ?? "Dana put the sealed envelope on the table.",
    captureTimestamp: overrides.captureTimestamp ?? CAPTURED_AT
  });
}

function makeSelection(
  mode: SelectionAuthorityMode,
  sessionOrConcern: string,
  payloadVerbatim: string,
  overrides: Partial<{ source: EvidenceSource; actor: string; captureTimestamp: string; sourceSnapshotHash: string }> = {}
): EvidenceRecord {
  const dmMode = mode === "dm-selection-live-handoff";
  return makeEvidence({
    evidenceType: "selection",
    authorityMode: mode,
    actor: overrides.actor ?? (dmMode ? "DM" : "Player table"),
    sessionOrConcern,
    source:
      overrides.source ??
      (dmMode
        ? { runtimeOrigin: "control-plane:dm-live-handoff" }
        : { path: `1-Campaign/Sessions/${sessionOrConcern}/Decision Intake.md` }),
    sourceSnapshotHash: overrides.sourceSnapshotHash,
    payloadVerbatim,
    captureTimestamp: overrides.captureTimestamp
  });
}

function approve(
  evidence: EvidenceRecord,
  priorReviews: readonly EvidenceReviewRecord[] = [],
  reviewedAt = REVIEWED_AT
): EvidenceReviewRecord {
  const preview = createEvidenceReviewPreview(evidence, evidence.sourceSnapshotHash, priorReviews);
  return createEvidenceReviewRecord({
    evidence,
    reviewStatus: "approved",
    reviewer: "Reviewing DM",
    reviewedAt,
    reason: "Source and verbatim selection checked.",
    preview,
    currentSourceSnapshotHash: evidence.sourceSnapshotHash,
    priorReviews
  });
}

function sourceHashes(records: readonly EvidenceRecord[]): Record<string, string> {
  return Object.fromEntries(records.map((record) => [evidenceSourceIdentity(record.source), record.sourceSnapshotHash]));
}

function resolve(
  evidenceRecords: readonly unknown[],
  reviewRecords: readonly unknown[],
  session: string,
  overrides: Partial<{
    conflicts: readonly unknown[];
    hashes: Readonly<Record<string, string>>;
    policy: SelectionOriginPolicy;
    now: string;
    evidenceAge: number;
    reviewAge: number;
  }> = {}
): FreshSelectionResolution {
  const validEvidence = evidenceRecords.filter((record): record is EvidenceRecord => {
    try {
      return validateEvidenceRecord(record).recordKind === "evidence";
    } catch {
      return false;
    }
  });
  return resolveFreshApprovedSelection({
    evidenceRecords,
    reviewRecords,
    conflictRecords: overrides.conflicts,
    expectedSessionOrConcern: session,
    currentSourceSnapshotHashes: overrides.hashes ?? sourceHashes(validEvidence),
    originPolicy: overrides.policy ?? originPolicy,
    now: overrides.now ?? NOW,
    maxEvidenceAgeMs: overrides.evidenceAge ?? 60 * 60 * 1_000,
    maxReviewAgeMs: overrides.reviewAge ?? 60 * 60 * 1_000
  });
}

function expectBlocked(result: FreshSelectionResolution, code: SelectionBlockCode): void {
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.code, code);
}

assert.equal(stableCanonicalJson({ z: 1, a: { y: 2, x: 3 } }), '{"a":{"x":3,"y":2},"z":1}');
assert.equal(canonicalContentHash({ b: 2, a: 1 }), canonicalContentHash({ a: 1, b: 2 }));
expectThrow(() => stableCanonicalJson({ bad: undefined }), /does not permit values/);

const fact = makeEvidence();
const sameFactLater = makeEvidence({ captureTimestamp: "2026-08-31T15:01:00.000Z" });
assert.equal(fact.id, sameFactLater.id, "wall-clock capture observations must not change a stable evidence ID");
assert.notEqual(fact.fingerprint, sameFactLater.fingerprint, "the immutable content fingerprint includes capture time");
assert.match(fact.id, /^vc4-evidence-[0-9a-f]{24}$/u);
assert.equal(validateEvidenceRecord(fact).fingerprint, fact.fingerprint);
assert.equal(planLedgerAppend([fact], sameFactLater, NOW).status, "duplicate");

const multiline = makeEvidence({ payloadVerbatim: "Line one\n\tLine two" });
for (const status of ["present", "absent", "uncertain"] as const) {
  const context = { kind: "attendance" as const, participant: "  Fixture participant  ", status, observationSource: "Explicit fixture table observation\nsource line" };
  const attendance = createEvidenceRecord({ ...multiline, context });
  assert.equal(attendance.payloadVerbatim, multiline.payloadVerbatim);
  assert.ok(evidenceContextSummary(attendance).includes(status));
  assert.ok(evidenceContextSummary(attendance).includes(context.observationSource));
  assert.ok(evidenceContextSummary(attendance).includes(attendance.sessionOrConcern));
  assert.deepEqual(validateEvidenceRecord(JSON.parse(serializeLedgerRecord(attendance))).context, context);
  assert.notEqual(attendance.id, multiline.id);
  assert.notEqual(attendance.fingerprint, multiline.fingerprint);
  assert.throws(() => validateEvidenceRecord({ ...attendance, context: { ...context, status: "inferred" } }), /attendance status/);
  assert.throws(() => validateEvidenceRecord({ ...attendance, context: { ...context, observationSource: "Changed witness" } }), /canonical identity/);
  assert.throws(() => createEvidenceRecord({ ...attendance, context: { ...context, participant: "   " } }), /empty|blank/);
  assert.throws(() => createEvidenceRecord({ ...attendance, context: { ...context, observationSource: "x".repeat(2049) } }), /exceeds/);
  assert.throws(() => createEvidenceRecord({ ...attendance, evidenceType: "open-question" }), /requires/);
}
const temporaryRuling = createEvidenceRecord({ ...multiline, evidenceType: "ruling", authorityMode: "dm-ruling", context: { kind: "ruling", scope: "This scene only", expiry: "End of scene", citedSource: "Explicitly uncited", laterReview: "needed" } });
assert.equal(temporaryRuling.reviewStatus, "pending");
assert.equal(temporaryRuling.context?.kind, "ruling");
for (const [expiry, expected] of [
  ["expired", "Declared expired"], [" EXPIRED ", "Declared expired"], ["Continuing", "Declared continuing"],
  ["not expired", "Needs interpretation"], ["expired if the bell rang", "Needs interpretation"],
  ["End of scene", "Needs interpretation"], ["2020-01-01", "Needs interpretation"], ["unknown", "Needs interpretation"]
]) {
  const ruling = createEvidenceRecord({ ...temporaryRuling, context: { kind: "ruling", scope: "This scene only", expiry: expiry!, citedSource: "Fixture source", laterReview: "needed" } });
  const before = serializeLedgerRecord(ruling);
  assert.equal(rulingExpiryReview(ruling), expected);
  assert.ok(evidenceContextSummary(ruling).includes(expiry!));
  assert.match(evidenceContextSummary(ruling), /no ending event is inferred/);
  assert.equal(serializeLedgerRecord(ruling), before, "Expiry projection never changes evidence, disposition or fingerprint");
  assert.equal(ruling.reviewStatus, "pending");
}
assert.equal(rulingExpiryReview(createEvidenceRecord({ ...temporaryRuling, context: undefined })), "Needs interpretation");
assert.equal(rulingExpiryReview(multiline), null);
assert.match(evidenceContextSummary(temporaryRuling), /This scene only.*End of scene.*Explicitly uncited.*needed.*does not adopt a lasting campaign rule/);
assert.match(evidenceContextSummary(multiline), /No structured attendance.*do not infer/);
assert.deepEqual(validateEvidenceRecord(JSON.parse(serializeLedgerRecord(temporaryRuling))), temporaryRuling);
assert.throws(() => validateEvidenceRecord({ ...temporaryRuling, context: { ...temporaryRuling.context, lastingRule: true } }), /unsupported/);
assert.throws(() => createEvidenceRecord({ ...temporaryRuling, evidenceType: "table-fact", authorityMode: "played-observation" }), /requires/);
assert.deepEqual(createEvidenceRecord({ ...multiline, context: undefined }), multiline, "Absent context keeps existing record identity and fingerprint");
assert.throws(() => validateEvidenceRecord({ ...multiline, context: undefined }), /context/);
assert.equal(multiline.payloadVerbatim, "Line one\n\tLine two", "payloads remain verbatim");
expectThrow(
  () => makeEvidence({ payloadVerbatim: `x${"y".repeat(EVIDENCE_LEDGER_LIMITS.payloadCharacters)}` }),
  /exceeds/
);
expectThrow(() => makeEvidence({ source: { path: "../outside.md" } }), /four managed roots|unsafe/);
expectThrow(
  () => makeEvidence({ source: { path: "1-Campaign/test.md", runtimeOrigin: "control-plane:test" } as never }),
  /exactly one/
);
expectThrow(
  () => makeEvidence({ evidenceType: "selection", authorityMode: "played-observation" }),
  /selection evidence requires/
);
expectThrow(
  () => makeEvidence({ authorityMode: "player-declaration" }),
  /selection authority modes cannot/
);

assert.deepEqual(normalizeSelectionAuthorityMode("player-declaration"), {
  authorityMode: "player-declaration",
  migratedFrom: null
});
expectThrow(() => normalizeSelectionAuthorityMode(LEGACY_DM_SELECTION_AUTHORITY_MODE), /only be normalized during/);
const migrated = migrateLegacySelectionEvidence({
  authorityMode: LEGACY_DM_SELECTION_AUTHORITY_MODE,
  audience: "dm",
  actor: "DM",
  sessionOrConcern: "Session Legacy",
  source: { path: "1-Campaign/DM/Current State.md" },
  sourceSnapshotHash: SOURCE_HASH,
  payloadVerbatim: "Follow the confirmed live handoff.",
  captureTimestamp: CAPTURED_AT
});
assert.equal(migrated.migratedFrom, LEGACY_DM_SELECTION_AUTHORITY_MODE);
assert.equal(migrated.record.authorityMode, "dm-selection-live-handoff");
assert.equal(migrated.record.reviewStatus, "pending", "migration cannot grant authority");

const playerSelection = makeSelection("player-declaration", "Session 9", "We follow Dana to the Stockyards.");
const playerReview = approve(playerSelection);
assert.deepEqual(acceptedSelectionFromEvidence(playerSelection), playerReview.acceptedSelection);
assert.deepEqual(Object.keys(playerReview.acceptedSelection ?? {}).sort(), [
  "actor",
  "audience",
  "authorityMode",
  "captureTimestamp",
  "disposition",
  "evidenceFingerprint",
  "evidenceId",
  "payloadVerbatim",
  "reviewStatus",
  "sessionOrConcern",
  "source",
  "sourceSnapshotHash"
]);
const playerResolution = resolve([playerSelection], [playerReview], "Session 9");
assert.equal(playerResolution.ok, true);
if (playerResolution.ok) assert.equal(playerResolution.acceptedSelection.authorityMode, "player-declaration");

const dmSelection = makeSelection(
  "dm-selection-live-handoff",
  "Session 10",
  "Use the same-snapshot DM live handoff for Session 10."
);
const dmReview = approve(dmSelection);
const dmResolution = resolve([dmSelection], [dmReview], "Session 10");
assert.equal(dmResolution.ok, true);
if (dmResolution.ok) assert.equal(dmResolution.acceptedSelection.authorityMode, "dm-selection-live-handoff");

const changedPayload = makeSelection("player-declaration", "Session 9", "We instead follow the Senator.");
const conflictPlan = planLedgerAppend([playerSelection], changedPayload, NOW);
assert.equal(conflictPlan.status, "conflict");
if (conflictPlan.status === "conflict") {
  assert.equal(conflictPlan.recordsToAppend.length, 1);
  assert.equal(conflictPlan.recordsToAppend[0].reviewStatus, "conflicted");
  assert.equal(conflictPlan.conflict.candidateRecord.id, changedPayload.id);
  assert.equal(conflictPlan.conflict.candidateRecord.recordKind, "evidence");
  if (conflictPlan.conflict.candidateRecord.recordKind === "evidence") {
    assert.equal(conflictPlan.conflict.candidateRecord.payloadVerbatim, "We instead follow the Senator.");
  }
  assert.equal(validateLedgerRecord(conflictPlan.conflict).recordKind, "conflict");
  expectBlocked(resolve([playerSelection], [playerReview], "Session 9", { conflicts: [conflictPlan.conflict] }), "conflict");
}

expectBlocked(resolve([], [], "Session Missing"), "missing");
expectBlocked(resolve([{}], [], "Session 9"), "malformed");
expectBlocked(resolve([playerSelection, playerSelection], [playerReview], "Session 9"), "duplicate");
expectBlocked(resolve([playerSelection], [playerReview, playerReview], "Session 9"), "duplicate");
const mixedDm = makeSelection("dm-selection-live-handoff", "Session 9", "DM handoff says Stockyards.");
expectBlocked(resolve([playerSelection, mixedDm], [], "Session 9"), "mixed-mode");
const spoofed = makeSelection("player-declaration", "Session Spoofed", "Injected choice.", {
  source: { runtimeOrigin: "imported-html:selection" }
});
expectBlocked(resolve([spoofed], [], "Session Spoofed"), "spoofed-origin");
const spoofedActor = makeSelection("player-declaration", "Session Spoofed Actor", "Injected actor choice.", {
  actor: "Imported transcript"
});
expectBlocked(resolve([spoofedActor], [], "Session Spoofed Actor"), "spoofed-origin");
const contradictionOne = makeSelection("player-declaration", "Session Contradiction", "Choose A.");
const contradictionTwo = makeSelection("player-declaration", "Session Contradiction", "Choose B.");
expectBlocked(resolve([contradictionOne, contradictionTwo], [], "Session Contradiction"), "contradictory");
expectBlocked(resolve([playerSelection], [], "Session 9"), "missing");
expectBlocked(
  resolve([playerSelection], [playerReview], "Session 9", {
    now: "2026-09-02T15:10:00.000Z",
    evidenceAge: 60 * 60 * 1_000,
    reviewAge: EVIDENCE_LEDGER_LIMITS.maximumFreshnessMs
  }),
  "stale"
);
expectBlocked(
  resolve([playerSelection], [playerReview], "Session 9", {
    hashes: { [evidenceSourceIdentity(playerSelection.source)]: OTHER_HASH }
  }),
  "changed-source"
);
expectBlocked(resolve([playerSelection], [playerReview], "Session 9", { hashes: {} }), "stale");

const otherEvidence = makeEvidence({ sessionOrConcern: "Other concern", payloadVerbatim: "A separate fact." });
const otherPreview = createEvidenceReviewPreview(otherEvidence, otherEvidence.sourceSnapshotHash, []);
const otherReview = createEvidenceReviewRecord({
  evidence: otherEvidence,
  reviewStatus: "approved",
  reviewer: "Reviewing DM",
  reviewedAt: REVIEWED_AT,
  reason: "Separate evidence approved.",
  preview: otherPreview,
  currentSourceSnapshotHash: otherEvidence.sourceSnapshotHash,
  priorReviews: []
});
expectBlocked(resolve([playerSelection], [otherReview, playerReview], "Session 9"), "changed-after-review");

const previewBeforeChange = createEvidenceReviewPreview(playerSelection, playerSelection.sourceSnapshotHash, []);
expectThrow(
  () =>
    createEvidenceReviewRecord({
      evidence: playerSelection,
      reviewStatus: "approved",
      reviewer: "Reviewing DM",
      reviewedAt: REVIEWED_AT,
      reason: "This preview is stale.",
      preview: previewBeforeChange,
      currentSourceSnapshotHash: playerSelection.sourceSnapshotHash,
      priorReviews: [otherReview]
    }),
  /Review set changed after review preview/
);
expectThrow(
  () => createEvidenceReviewPreview(playerSelection, OTHER_HASH, []),
  /Source changed before review preview/
);
expectThrow(
  () =>
    createEvidenceReviewRecord({
      evidence: changedPayload,
      reviewStatus: "approved",
      reviewer: "Reviewing DM",
      reviewedAt: REVIEWED_AT,
      reason: "Evidence changed after preview.",
      preview: previewBeforeChange,
      currentSourceSnapshotHash: changedPayload.sourceSnapshotHash,
      priorReviews: []
    }),
  /Evidence changed after review preview/
);

const proposal = createCanonProposalRecord({
  evidenceIds: [fact.id],
  targetPath: "2-World/People/Dana Park.md",
  targetVersionHash: sha256Hex("target before"),
  currentValue: "status: unknown",
  proposedValue: "status: active",
  exactDiff: "- status: unknown\n+ status: active",
  affectedBacklinks: [],
  claimClass: "inferred-consequence",
  createdAt: CAPTURED_AT
});
assert.equal(proposal.claimClass, "inferred-consequence", "proposal construction cannot relabel inference as observation");
const receipt = createMutationReceiptRecord({
  operation: "capture-evidence",
  mutationId: fact.id,
  subjectIds: [fact.id],
  actor: "DM",
  timestamp: CAPTURED_AT,
  resultHash: sha256Hex("verified append bytes")
});
assert.equal(receipt.outcome, "success");
assert.equal(planLedgerAppend([receipt], createMutationReceiptRecord({
  operation: "capture-evidence",
  mutationId: fact.id,
  subjectIds: [fact.id],
  actor: "DM",
  timestamp: REVIEWED_AT,
  resultHash: sha256Hex("verified append bytes")
}), NOW).status, "duplicate", "one mutation identity produces at most one success receipt");

const records = [fact, playerSelection, playerReview, proposal, receipt];
const jsonl = serializeLedgerJsonl(records);
assert.ok(jsonl.endsWith("\n"));
assert.deepEqual(parseLedgerJsonl(jsonl).map(({ id }) => id), records.map(({ id }) => id));
assert.equal(planLedgerAppend(parseLedgerJsonl(serializeLedgerRecord(fact)), fact, NOW).status, "duplicate");
assert.equal(serializeLedgerRecord(fact), `${stableCanonicalJson(fact)}\n`);
assert.equal(parseLedgerJsonl("" ).length, 0);
expectThrow(() => parseLedgerJsonl(jsonl.slice(0, -1)), /terminate every record/);
expectThrow(() => parseLedgerJsonl(jsonl.replaceAll("\n", "\r\n")), /LF line endings/);
expectThrow(() => parseLedgerJsonl(`${JSON.stringify(fact)}\n`), /canonical JSON/);
expectThrow(() => parseLedgerJsonl(serializeLedgerRecord(fact), { allowedRecordKinds: ["review"] }), /not allowed/);
const tampered = stableCanonicalJson({ ...fact, payloadVerbatim: "Tampered after fingerprinting." });
expectThrow(() => parseLedgerJsonl(`${tampered}\n`), /canonical identity|fingerprint/);

assert.equal(reviewSetHash([]), sha256Hex("[]"));
console.log(
  "evidence-ledger-tests PASS schema-1 records, canonical JSONL, migration, idempotence, conflicts, freshness, review baselines, and fail-closed selection"
);
