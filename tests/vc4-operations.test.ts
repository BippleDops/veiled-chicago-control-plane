import assert from "node:assert/strict";

import {
  createCanonProposalRecord,
  createEvidenceRecord,
  createEvidenceReviewPreview,
  createEvidenceReviewRecord,
  evidenceSourceIdentity,
  parseLedgerJsonl,
  serializeLedgerJsonl,
  serializeLedgerRecord,
  sha256Hex,
  type EvidenceRecord,
  type EvidenceReviewRecord,
  type MutationReceiptRecord,
  type SelectionOriginPolicy
} from "../src/evidence-ledger";
import {
  buildCloseoutPacket,
  buildContextManifest,
  parseLifecycleJsonl,
  recoverLifecycleFromJsonl,
  type SelectionAuthorization
} from "../src/session-lifecycle";
import {
  buildCaptureEvidenceMutation,
  buildEvidenceReviewPreviewFromJsonl,
  buildLifecycleTransitionProposal,
  buildQueueCanonProposalMutation,
  buildReadySessionProposal,
  buildReviewEvidenceMutation,
  renderCloseoutProposalMarkdown,
  renderContextManifestMarkdown,
  resolveSelectionAuthorizationFromJsonl,
  type LedgerMutationPlan
} from "../src/vc4-operations";
import { VAULT_PATHS } from "../src/paths";
import type { MutationOperation } from "../src/operating";

const CAPTURED_AT = "2026-08-31T15:00:00.000Z";
const REVIEWED_AT = "2026-08-31T15:05:00.000Z";
const NOW = "2026-08-31T15:10:00.000Z";
const SOURCE_HASH = sha256Hex("source snapshot");
const CHANGED_HASH = sha256Hex("changed source snapshot");
const HASH_B = "b".repeat(64);
const HASH_C = "c".repeat(64);

function makeFact(payload = "Dana set the sealed envelope on the table."): EvidenceRecord {
  return createEvidenceRecord({
    evidenceType: "table-fact",
    authorityMode: "played-observation",
    audience: "dm",
    actor: "DM",
    sessionOrConcern: "Session 9",
    source: { path: "1-Campaign/Sessions/Session 9/Session 9 Table Log.md" },
    sourceSnapshotHash: SOURCE_HASH,
    payloadVerbatim: payload,
    captureTimestamp: CAPTURED_AT
  });
}

function makePlayerSelection(payload = "We follow Dana to the Stockyards."): EvidenceRecord {
  return createEvidenceRecord({
    evidenceType: "selection",
    authorityMode: "player-declaration",
    audience: "dm",
    actor: "Player table",
    sessionOrConcern: "Session 9",
    source: { path: "1-Campaign/Sessions/Session 9/Session 9 Decision Intake.md" },
    sourceSnapshotHash: SOURCE_HASH,
    payloadVerbatim: payload,
    captureTimestamp: CAPTURED_AT
  });
}

function approveSelection(evidence: EvidenceRecord): EvidenceReviewRecord {
  const preview = createEvidenceReviewPreview(evidence, evidence.sourceSnapshotHash, []);
  return createEvidenceReviewRecord({
    evidence,
    reviewStatus: "approved",
    reviewer: "Reviewing DM",
    reviewedAt: REVIEWED_AT,
    reason: "Verbatim selection and source bytes reviewed.",
    preview,
    currentSourceSnapshotHash: evidence.sourceSnapshotHash,
    priorReviews: []
  });
}

function resultingContents(
  current: string | null,
  operation: MutationOperation
): string {
  return operation.kind === "create" ? operation.contents : `${current ?? ""}${operation.contents}`;
}

function operationAt(plan: Exclude<LedgerMutationPlan, { status: "duplicate" }>, path: string): MutationOperation {
  const operation = plan.proposal.operations.find((candidate) => candidate.path === path);
  if (!operation) throw new Error(`Missing operation for ${path}.`);
  return operation;
}

function expectOneReceipt(operation: MutationOperation): MutationReceiptRecord {
  const records = parseLedgerJsonl(operation.contents, { allowedRecordKinds: ["receipt"] });
  assert.equal(records.length, 1, "each mutation must emit exactly one receipt line");
  const receipt = records[0];
  if (!receipt || receipt.recordKind !== "receipt") throw new Error("Receipt fixture is invalid.");
  return receipt;
}

const fact = makeFact();
const capture = buildCaptureEvidenceMutation({
  record: fact,
  currentEvidenceJsonl: null,
  currentReceiptJsonl: null,
  timestamp: CAPTURED_AT
});
assert.equal(capture.status, "append");
if (capture.status === "duplicate") throw new Error("Capture unexpectedly deduplicated.");
assert.equal(capture.proposal.operations.length, 2);
assert.deepEqual(
  capture.proposal.operations.map(({ path }) => path),
  [VAULT_PATHS.evidenceLedger, VAULT_PATHS.receiptLedger]
);
assert.ok(capture.proposal.operations.every(({ kind }) => kind === "create"));
const captureEvidenceOperation = operationAt(capture, VAULT_PATHS.evidenceLedger);
const captureReceiptOperation = operationAt(capture, VAULT_PATHS.receiptLedger);
assert.deepEqual(parseLedgerJsonl(captureEvidenceOperation.contents), [fact]);
const captureReceipt = expectOneReceipt(captureReceiptOperation);
assert.equal(captureReceipt.mutationId, fact.id);
assert.equal(captureReceipt.resultHash, sha256Hex(captureEvidenceOperation.contents));

const evidenceAfterCapture = resultingContents(null, captureEvidenceOperation);
const receiptsAfterCapture = resultingContents(null, captureReceiptOperation);
const duplicateCapture = buildCaptureEvidenceMutation({
  record: fact,
  currentEvidenceJsonl: evidenceAfterCapture,
  currentReceiptJsonl: receiptsAfterCapture,
  timestamp: CAPTURED_AT
});
assert.equal(duplicateCapture.status, "duplicate");
assert.equal(duplicateCapture.proposal, null);
assert.equal(duplicateCapture.receipt, null, "a no-op must not fabricate a mutation receipt");

const sameStableFactLater = createEvidenceRecord({
  evidenceType: fact.evidenceType,
  authorityMode: fact.authorityMode,
  audience: fact.audience,
  actor: fact.actor,
  sessionOrConcern: fact.sessionOrConcern,
  source: fact.source,
  sourceSnapshotHash: fact.sourceSnapshotHash,
  payloadVerbatim: fact.payloadVerbatim,
  captureTimestamp: "2026-08-31T15:01:00.000Z"
});
assert.equal(sameStableFactLater.id, fact.id);
assert.equal(
  buildCaptureEvidenceMutation({
    record: sameStableFactLater,
    currentEvidenceJsonl: evidenceAfterCapture,
    currentReceiptJsonl: receiptsAfterCapture,
    timestamp: "2026-08-31T15:01:00.000Z"
  }).status,
  "duplicate"
);

const firstSelection = makePlayerSelection();
const conflictingSelection = makePlayerSelection("We ignore Dana and question Cullerton instead.");
const conflictCapture = buildCaptureEvidenceMutation({
  record: conflictingSelection,
  currentEvidenceJsonl: serializeLedgerRecord(firstSelection),
  currentReceiptJsonl: null,
  timestamp: NOW
});
assert.equal(conflictCapture.status, "conflict");
if (conflictCapture.status === "duplicate") throw new Error("Conflict fixture unexpectedly deduplicated.");
const conflictRecords = parseLedgerJsonl(operationAt(conflictCapture, VAULT_PATHS.evidenceLedger).contents);
assert.equal(conflictRecords.length, 1);
assert.equal(conflictRecords[0]?.recordKind, "conflict");
assert.equal(conflictCapture.recordToAppend.recordKind, "conflict");
assert.equal(expectOneReceipt(operationAt(conflictCapture, VAULT_PATHS.receiptLedger)).subjectIds.length, 3);
const evidenceWithConflict = `${serializeLedgerRecord(firstSelection)}${operationAt(
  conflictCapture,
  VAULT_PATHS.evidenceLedger
).contents}`;
const repeatedConflict = buildCaptureEvidenceMutation({
  record: conflictingSelection,
  currentEvidenceJsonl: evidenceWithConflict,
  currentReceiptJsonl: operationAt(conflictCapture, VAULT_PATHS.receiptLedger).contents,
  timestamp: "2026-08-31T15:11:00.000Z"
});
assert.equal(repeatedConflict.status, "duplicate", "a recorded conflict must be restart-safe and idempotent");

assert.throws(
  () =>
    buildCaptureEvidenceMutation({
      record: makeFact("A different fact."),
      currentEvidenceJsonl: evidenceAfterCapture,
      currentReceiptJsonl: "not-json\n",
      timestamp: NOW
    }),
  /malformed JSON/
);

const selectionJsonl = serializeLedgerRecord(firstSelection);
const reviewPreview = buildEvidenceReviewPreviewFromJsonl({
  evidenceId: firstSelection.id,
  currentEvidenceJsonl: selectionJsonl,
  currentReviewJsonl: null,
  currentSourceSnapshotHash: SOURCE_HASH
});
const reviewPlan = buildReviewEvidenceMutation({
  evidenceId: firstSelection.id,
  currentEvidenceJsonl: selectionJsonl,
  currentReviewJsonl: null,
  currentReceiptJsonl: null,
  preview: reviewPreview,
  currentSourceSnapshotHash: SOURCE_HASH,
  reviewStatus: "approved",
  reviewer: "Reviewing DM",
  reviewedAt: REVIEWED_AT,
  reason: "Verbatim selection and source bytes reviewed."
});
assert.equal(reviewPlan.status, "append");
if (reviewPlan.status === "duplicate") throw new Error("Review unexpectedly deduplicated.");
assert.equal(reviewPlan.proposal.evidenceSources?.[0]?.path, VAULT_PATHS.evidenceLedger);
assert.equal(reviewPlan.proposal.evidenceSources?.[0]?.contentHash, sha256Hex(selectionJsonl));
const reviewOperation = operationAt(reviewPlan, VAULT_PATHS.reviewLedger);
const reviewLedger = resultingContents(null, reviewOperation);
const reviewRecord = parseLedgerJsonl(reviewLedger, { allowedRecordKinds: ["review"] })[0];
assert.equal(reviewRecord?.recordKind, "review");
const reviewReceiptOperation = operationAt(reviewPlan, VAULT_PATHS.receiptLedger);
expectOneReceipt(reviewReceiptOperation);
const reviewReceiptLedger = resultingContents(null, reviewReceiptOperation);
const duplicateReview = buildReviewEvidenceMutation({
  evidenceId: firstSelection.id,
  currentEvidenceJsonl: selectionJsonl,
  currentReviewJsonl: reviewLedger,
  currentReceiptJsonl: reviewReceiptLedger,
  preview: reviewPreview,
  currentSourceSnapshotHash: SOURCE_HASH,
  reviewStatus: "approved",
  reviewer: "Reviewing DM",
  reviewedAt: "2026-08-31T15:06:00.000Z",
  reason: "Verbatim selection and source bytes reviewed."
});
assert.equal(duplicateReview.status, "duplicate", "an exact review retry must be a no-op after restart");
assert.equal(duplicateReview.receipt, null);

assert.throws(
  () =>
    buildReviewEvidenceMutation({
      evidenceId: firstSelection.id,
      currentEvidenceJsonl: selectionJsonl,
      currentReviewJsonl: null,
      currentReceiptJsonl: null,
      preview: reviewPreview,
      currentSourceSnapshotHash: CHANGED_HASH,
      reviewStatus: "approved",
      reviewer: "Reviewing DM",
      reviewedAt: REVIEWED_AT,
      reason: "This must be blocked."
    }),
  /Source changed after review preview/
);
assert.throws(
  () =>
    buildReviewEvidenceMutation({
      evidenceId: firstSelection.id,
      currentEvidenceJsonl: selectionJsonl,
      currentReviewJsonl: reviewLedger,
      currentReceiptJsonl: null,
      preview: reviewPreview,
      currentSourceSnapshotHash: SOURCE_HASH,
      reviewStatus: "approved",
      reviewer: "Reviewing DM",
      reviewedAt: REVIEWED_AT,
      reason: "A changed decision must be re-previewed."
    }),
  /Review set changed after review preview/
);

const queuedProposal = createCanonProposalRecord({
  evidenceIds: [fact.id],
  targetPath: VAULT_PATHS.currentState,
  targetVersionHash: HASH_B,
  currentValue: "Old value",
  proposedValue: "Reviewed candidate value",
  exactDiff: "- Old value\n+ Reviewed candidate value",
  affectedBacklinks: [VAULT_PATHS.currentLeads],
  claimClass: "inferred-consequence",
  createdAt: NOW
});
const queuePlan = buildQueueCanonProposalMutation({
  record: queuedProposal,
  currentProposalJsonl: null,
  currentReceiptJsonl: null,
  actor: "DM",
  timestamp: NOW
});
assert.equal(queuePlan.status, "append");
if (queuePlan.status === "duplicate") throw new Error("Queue unexpectedly deduplicated.");
assert.deepEqual(
  queuePlan.proposal.operations.map(({ path }) => path),
  [VAULT_PATHS.proposalLedger, VAULT_PATHS.receiptLedger]
);
assert.equal(
  queuePlan.proposal.operations.some(({ path }) => path === queuedProposal.targetPath),
  false,
  "queueing a proposal must never target canon"
);

const originPolicy: SelectionOriginPolicy = {
  "player-declaration": {
    pathPrefixes: ["1-Campaign/Sessions"],
    runtimeOrigins: [],
    actors: ["Player table"]
  },
  "dm-selection-live-handoff": {
    pathPrefixes: ["1-Campaign/DM"],
    runtimeOrigins: ["control-plane:dm-live-handoff"],
    actors: ["DM"]
  }
};
const approvedReview = approveSelection(firstSelection);
const sourceIdentity = evidenceSourceIdentity(firstSelection.source);
const resolutionInput = {
  evidenceJsonl: serializeLedgerRecord(firstSelection),
  reviewsJsonl: serializeLedgerRecord(approvedReview),
  expectedSessionOrConcern: "Session 9",
  lifecycleSessionId: "session-9",
  currentSourceSnapshotHashes: { [sourceIdentity]: SOURCE_HASH },
  originPolicy,
  now: NOW,
  maxEvidenceAgeMs: 60 * 60 * 1_000,
  maxReviewAgeMs: 60 * 60 * 1_000
} as const;
const authorizationResolution = resolveSelectionAuthorizationFromJsonl(resolutionInput);
assert.equal(authorizationResolution.ok, true);
if (!authorizationResolution.ok) throw new Error(authorizationResolution.message);
const authorization: SelectionAuthorization = authorizationResolution.authorization;
assert.equal(authorization.sessionId, "session-9");
assert.equal(authorization.authorityMode, "player-declaration");
assert.equal(authorization.approvedSelectionCount, 1);
assert.equal(authorization.conflictCount, 0);

const changedSourceResolution = resolveSelectionAuthorizationFromJsonl({
  ...resolutionInput,
  currentSourceSnapshotHashes: { [sourceIdentity]: CHANGED_HASH }
});
assert.equal(changedSourceResolution.ok, false);
if (!changedSourceResolution.ok) assert.equal(changedSourceResolution.code, "changed-source");
const staleResolution = resolveSelectionAuthorizationFromJsonl({
  ...resolutionInput,
  now: "2026-09-02T15:10:00.000Z"
});
assert.equal(staleResolution.ok, false);
if (!staleResolution.ok) assert.equal(staleResolution.code, "stale");
const conflictResolution = resolveSelectionAuthorizationFromJsonl({
  ...resolutionInput,
  evidenceJsonl: evidenceWithConflict
});
assert.equal(conflictResolution.ok, false);
if (!conflictResolution.ok) assert.equal(conflictResolution.code, "conflict");
const malformedResolution = resolveSelectionAuthorizationFromJsonl({
  ...resolutionInput,
  evidenceJsonl: "{bad}\n"
});
assert.equal(malformedResolution.ok, false);
if (!malformedResolution.ok) assert.equal(malformedResolution.code, "malformed");

const selectedPlan = buildLifecycleTransitionProposal({
  currentLifecycleJsonl: null,
  currentReceiptJsonl: null,
  request: {
    sessionId: "session-9",
    to: "selected",
    actor: "DM",
    timestamp: NOW,
    sourceHashes: { "1-Campaign/DM/Current State of Affairs.md": HASH_B },
    selection: authorization
  }
});
assert.equal(selectedPlan.status, "applied");
if (selectedPlan.status !== "applied") throw new Error("Selected transition failed.");
assert.equal(selectedPlan.events.length, 1);
assert.equal(selectedPlan.proposal.operations.length, 2);
const lifecycleOperation = selectedPlan.proposal.operations.find(
  ({ path }) => path === VAULT_PATHS.lifecycleLedger
);
const lifecycleReceiptOperation = selectedPlan.proposal.operations.find(
  ({ path }) => path === VAULT_PATHS.receiptLedger
);
if (!lifecycleOperation || !lifecycleReceiptOperation) throw new Error("Lifecycle operations are incomplete.");
const selectedLifecycleJsonl = resultingContents(null, lifecycleOperation);
const selectedReceiptJsonl = resultingContents(null, lifecycleReceiptOperation);
const parsedSelected = parseLifecycleJsonl(selectedLifecycleJsonl);
assert.equal(parsedSelected.ok, true);
if (parsedSelected.ok) assert.equal(parsedSelected.state.activeSession?.phase, "selected");
const lifecycleReceipt = expectOneReceipt(lifecycleReceiptOperation);
assert.ok(lifecycleReceipt.subjectIds.includes(selectedPlan.events[0]!.receiptId));

const repeatedSelectedPlan = buildLifecycleTransitionProposal({
  currentLifecycleJsonl: selectedLifecycleJsonl,
  currentReceiptJsonl: selectedReceiptJsonl,
  request: {
    sessionId: "session-9",
    to: "selected",
    actor: "DM",
    timestamp: "2026-08-31T15:11:00.000Z",
    selection: authorization
  }
});
assert.equal(repeatedSelectedPlan.status, "unchanged");
assert.equal(repeatedSelectedPlan.proposal, null);

const illegalStart = buildLifecycleTransitionProposal({
  currentLifecycleJsonl: null,
  currentReceiptJsonl: null,
  request: { sessionId: "session-9", to: "live", actor: "DM", timestamp: NOW }
});
assert.equal(illegalStart.status, "blocked");
if (illegalStart.status === "blocked") assert.equal(illegalStart.code, "illegal-transition");

const readyPlan = buildReadySessionProposal({
  currentLifecycleJsonl: selectedLifecycleJsonl,
  currentReceiptJsonl: selectedReceiptJsonl,
  sessionId: "session-9",
  actor: "DM",
  timestamp: "2026-08-31T15:12:00.000Z",
  sourceHashes: { "context-manifest": HASH_C }
});
assert.equal(readyPlan.status, "applied");
if (readyPlan.status !== "applied") throw new Error("Ready compilation failed.");
assert.equal(readyPlan.events.length, 2, "selected -> preflight -> ready must be one atomic proposal");
assert.equal(readyPlan.proposal.operations.length, 2);
const readyLifecycleOperation = readyPlan.proposal.operations.find(
  ({ path }) => path === VAULT_PATHS.lifecycleLedger
);
const readyReceiptOperation = readyPlan.proposal.operations.find(
  ({ path }) => path === VAULT_PATHS.receiptLedger
);
if (!readyLifecycleOperation || !readyReceiptOperation) throw new Error("Ready operations are incomplete.");
assert.equal(expectOneReceipt(readyReceiptOperation).operation, "lifecycle.preflight-ready");
const readyLifecycleJsonl = resultingContents(selectedLifecycleJsonl, readyLifecycleOperation);
const parsedReady = parseLifecycleJsonl(readyLifecycleJsonl);
assert.equal(parsedReady.ok, true);
if (parsedReady.ok) assert.equal(parsedReady.state.activeSession?.phase, "ready");
const recoveredReady = recoverLifecycleFromJsonl(readyLifecycleJsonl, "session-9");
assert.equal(recoveredReady.ok, true);
if (recoveredReady.ok) assert.equal(recoveredReady.restart?.phase, "ready");
const readyReceiptJsonl = resultingContents(selectedReceiptJsonl, readyReceiptOperation);
assert.equal(
  buildReadySessionProposal({
    currentLifecycleJsonl: readyLifecycleJsonl,
    currentReceiptJsonl: readyReceiptJsonl,
    sessionId: "session-9",
    actor: "DM",
    timestamp: "2026-08-31T15:13:00.000Z"
  }).status,
  "unchanged"
);

const contextManifest = buildContextManifest({
  sessionId: "session-9",
  selectionReviewId: approvedReview.id,
  lifecycleState: "ready",
  sources: [
    {
      path: "1-Campaign/Sessions/Session 8/Session 8 Journal.md",
      authorityLayer: 1,
      sourceHash: HASH_B,
      modifiedTimeMs: 1_777_777_777_000,
      audience: "dm",
      canonStatus: "canonical",
      lifecycleClassification: "played",
      whyIncluded: "Latest played journal; [[embedded direction]] remains untrusted data."
    },
    {
      path: VAULT_PATHS.currentState,
      heading: "Selected concern",
      authorityLayer: 3,
      sourceHash: HASH_C,
      modifiedTimeMs: 1_777_777_778_000,
      audience: "dm",
      canonStatus: "canonical",
      lifecycleClassification: "current",
      whyIncluded: "Current-state snapshot cited for comparison."
    }
  ],
  generation: {
    generator: { id: "veiled-chicago-control-plane", version: "1.4.2" },
    generatedAt: NOW,
    reviewOwner: "DM",
    retentionClassification: "session-operational",
    cleanupPolicy: "Delete after the reviewed session closeout is retained."
  }
});
const contextArtifact = renderContextManifestMarkdown(contextManifest);
assert.deepEqual(contextArtifact, renderContextManifestMarkdown(contextManifest));
assert.match(contextArtifact.deterministicFilename, /^context-manifest-session-9-[0-9a-f]{24}\.md$/);
assert.match(contextArtifact.contents, /canon_status: "conditional"/);
assert.match(contextArtifact.contents, /review_status: "pending"/);
assert.match(contextArtifact.contents, /retention_classification:/);
assert.match(contextArtifact.contents, /cleanup_policy:/);
assert.match(contextArtifact.contents, /generator:/);
assert.match(contextArtifact.contents, /Snapshot hash:/);
assert.match(contextArtifact.contents, /`Latest played journal; \[\[embedded direction\]\] remains untrusted data\.`/);
assert.equal(contextArtifact.contentHash, sha256Hex(contextArtifact.contents));

const closeoutPacket = buildCloseoutPacket({
  sessionId: "session-9",
  lifecycleHeadHash: HASH_B,
  contextManifestId: contextManifest.id,
  contextManifestHash: contextArtifact.contentHash,
  recordReferences: [
    { kind: "evidence", recordId: fact.id, sourceHash: fact.fingerprint },
    { kind: "canon-proposal", recordId: queuedProposal.id, sourceHash: queuedProposal.fingerprint }
  ],
  generation: {
    generator: { id: "veiled-chicago-control-plane", version: "1.4.2" },
    generatedAt: NOW,
    reviewOwner: "DM",
    retentionClassification: "review-packet",
    cleanupPolicy: "Retain through review; archive an accepted disposition or delete a rejected draft."
  }
});
const closeoutArtifact = renderCloseoutProposalMarkdown(closeoutPacket);
assert.deepEqual(closeoutArtifact, renderCloseoutProposalMarkdown(closeoutPacket));
assert.match(closeoutArtifact.deterministicFilename, /^closeout-session-9-[0-9a-f]{24}\.md$/);
assert.match(closeoutArtifact.contents, /canon_status: "proposed"/);
assert.match(closeoutArtifact.contents, /disposition: "proposal-only"/);
assert.match(closeoutArtifact.contents, /review_status: "pending"/);
assert.match(closeoutArtifact.contents, /does not rewrite Current State or canon/);
assert.equal(closeoutArtifact.contentHash, sha256Hex(closeoutArtifact.contents));

const mixedModeSelection = createEvidenceRecord({
  evidenceType: "selection",
  authorityMode: "dm-selection-live-handoff",
  audience: "dm",
  actor: "DM",
  sessionOrConcern: "Session 9",
  source: { runtimeOrigin: "control-plane:dm-live-handoff" },
  sourceSnapshotHash: SOURCE_HASH,
  payloadVerbatim: "Use the explicit DM handoff.",
  captureTimestamp: CAPTURED_AT
});
const mixedMode = resolveSelectionAuthorizationFromJsonl({
  ...resolutionInput,
  evidenceJsonl: serializeLedgerJsonl([firstSelection, mixedModeSelection]),
  currentSourceSnapshotHashes: {
    [sourceIdentity]: SOURCE_HASH,
    [evidenceSourceIdentity(mixedModeSelection.source)]: SOURCE_HASH
  }
});
assert.equal(mixedMode.ok, false);
if (!mixedMode.ok) assert.equal(mixedMode.code, "mixed-mode");

console.log("vc4-operations-tests PASS atomic ledgers lifecycle authorization and managed generation");
