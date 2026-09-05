import {
  createEvidenceReviewPreview,
  createEvidenceReviewRecord,
  createMutationReceiptRecord,
  evidenceSourceIdentity,
  parseLedgerJsonl,
  planLedgerAppend,
  resolveFreshApprovedSelection,
  serializeLedgerRecord,
  sha256Hex,
  stableCanonicalJson,
  validateCanonProposalRecord,
  validateEvidenceRecord,
  validateEvidenceReviewRecord,
  validateLedgerRecord,
  type CanonProposalRecord,
  type EvidenceRecord,
  type EvidenceReviewPreview,
  type EvidenceReviewRecord,
  type FinalReviewStatus,
  type LedgerConflictRecord,
  type LedgerRecord,
  type MutationReceiptRecord,
  type ResolveFreshApprovedSelectionInput
} from "./evidence-ledger";
import {
  parseLifecycleJsonl,
  transitionSession,
  type CloseoutPacket,
  type ContextManifest,
  type LifecycleEvent,
  type LifecycleFailureCode,
  type LifecycleTransitionRequest,
  type SelectionAuthorization
} from "./session-lifecycle";
import { validateProposal, type MutationOperation, type MutationProposal } from "./operating";
import { VAULT_PATHS } from "./paths";

type CandidateLedgerRecord = EvidenceRecord | EvidenceReviewRecord | CanonProposalRecord;
type CandidateRecordKind = CandidateLedgerRecord["recordKind"];

export type LedgerMutationPlan =
  | {
      readonly status: "append" | "conflict";
      readonly proposal: MutationProposal;
      readonly candidate: CandidateLedgerRecord;
      readonly recordToAppend: CandidateLedgerRecord | LedgerConflictRecord;
      readonly receipt: MutationReceiptRecord;
    }
  | {
      readonly status: "duplicate";
      readonly proposal: null;
      readonly candidate: CandidateLedgerRecord;
      readonly existing: LedgerRecord;
      readonly recordToAppend: null;
      readonly receipt: null;
    };

export interface BuildLedgerMutationInput {
  readonly candidate: CandidateLedgerRecord;
  readonly targetPath: string;
  readonly expectedKind: CandidateRecordKind;
  readonly currentTargetJsonl: string | null;
  readonly currentReceiptJsonl: string | null;
  readonly operation: string;
  readonly actor: string;
  readonly timestamp: string;
  readonly title: string;
  readonly summary: string;
}

function currentJsonl(value: string | null): string {
  return value ?? "";
}

function parseCandidateLedger(
  jsonl: string | null,
  expectedKind: CandidateRecordKind
): LedgerRecord[] {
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

function parseReceiptLedger(jsonl: string | null): MutationReceiptRecord[] {
  return parseLedgerJsonl(currentJsonl(jsonl), { allowedRecordKinds: ["receipt"] }).map((record) => {
    if (record.recordKind !== "receipt") throw new Error("Receipt ledger contains a non-receipt record.");
    return record;
  });
}

function operationFor(path: string, current: string | null, contents: string): MutationOperation {
  return current === null
    ? { kind: "create", path, contents }
    : { kind: "append", path, contents };
}

function validateCandidateForTarget(
  candidateValue: CandidateLedgerRecord,
  expectedKind: CandidateRecordKind
): CandidateLedgerRecord {
  const candidate = validateLedgerRecord(candidateValue);
  if (candidate.recordKind === "conflict" || candidate.recordKind === "receipt") {
    throw new Error("Only evidence, review, or canon-proposal candidates can enter this workflow.");
  }
  if (candidate.recordKind !== expectedKind) {
    throw new Error(`Expected a ${expectedKind} candidate, received ${candidate.recordKind}.`);
  }
  return candidate;
}

function priorConflictForCandidate(
  records: readonly LedgerRecord[],
  candidate: CandidateLedgerRecord
): LedgerConflictRecord | null {
  return (
    records.find(
      (record): record is LedgerConflictRecord =>
        record.recordKind === "conflict" && record.candidateRecordId === candidate.id
    ) ?? null
  );
}

/**
 * Compiles one append-only ledger mutation plus one visible receipt. This helper
 * performs no I/O. A repeated record or already-recorded conflict is a true no-op.
 */
export function buildLedgerMutationProposal(input: BuildLedgerMutationInput): LedgerMutationPlan {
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
    (receipt) => receipt.operation === input.operation && receipt.mutationId === mutationId
  );
  if (priorReceipt !== undefined) {
    throw new Error(
      `Receipt ${priorReceipt.id} already claims ${input.operation}:${mutationId} while its target mutation is absent.`
    );
  }

  const subjectIds =
    recordToAppend.recordKind === "conflict"
      ? [recordToAppend.id, recordToAppend.candidateRecordId, recordToAppend.existingRecordId]
      : [recordToAppend.id];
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
  const proposal: MutationProposal = {
    id: `vc4-mutation-${sha256Hex(
      stableCanonicalJson({ targetPath: input.targetPath, recordId: recordToAppend.id, receiptId: receipt.id })
    ).slice(0, 24)}`,
    title: input.title,
    summary:
      appendPlan.status === "conflict"
        ? `${input.summary} The candidate remains blocked; this transaction records only the visible conflict and receipt.`
        : input.summary,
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

export function buildCaptureEvidenceMutation(input: {
  readonly record: EvidenceRecord;
  readonly currentEvidenceJsonl: string | null;
  readonly currentReceiptJsonl: string | null;
  readonly receiptActor?: string;
  readonly timestamp: string;
}): LedgerMutationPlan {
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
  if (plan.status !== "duplicate" || record.occurrenceId === undefined) return plan;
  if (plan.existing.recordKind !== "evidence" || plan.existing.fingerprint !== record.fingerprint) {
    throw new Error("Capture occurrence already exists with different content or a conflict. Its draft remains blocked.");
  }
  const receipts = parseReceiptLedger(input.currentReceiptJsonl);
  if (receipts.some((receipt) => receipt.operation === "evidence.capture" && receipt.mutationId === record.id)) return plan;
  const evidenceHash = sha256Hex(currentJsonl(input.currentEvidenceJsonl));
  const receipt = createMutationReceiptRecord({ operation: "evidence.capture", mutationId: record.id, subjectIds: [record.id], actor: input.receiptActor ?? record.actor, timestamp: input.timestamp, resultHash: evidenceHash });
  const proposal: MutationProposal = {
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

function evidenceFromCurrentLedger(currentEvidenceJsonl: string, evidenceId: string): EvidenceRecord {
  const matches = parseCandidateLedger(currentEvidenceJsonl, "evidence").filter(
    (record): record is EvidenceRecord => record.recordKind === "evidence" && record.id === evidenceId
  );
  if (matches.length !== 1 || matches[0] === undefined) {
    throw new Error(`Evidence ${evidenceId} must appear exactly once in the current evidence ledger.`);
  }
  return matches[0];
}

function reviewsFromCurrentLedger(currentReviewJsonl: string | null): EvidenceReviewRecord[] {
  return parseCandidateLedger(currentReviewJsonl, "review").filter(
    (record): record is EvidenceReviewRecord => record.recordKind === "review"
  );
}

export function buildEvidenceReviewPreviewFromJsonl(input: {
  readonly evidenceId: string;
  readonly currentEvidenceJsonl: string;
  readonly currentReviewJsonl: string | null;
  readonly currentSourceSnapshotHash: string;
}): EvidenceReviewPreview {
  const evidence = evidenceFromCurrentLedger(input.currentEvidenceJsonl, input.evidenceId);
  const reviews = reviewsFromCurrentLedger(input.currentReviewJsonl);
  return createEvidenceReviewPreview(evidence, input.currentSourceSnapshotHash, reviews);
}

export function buildReviewEvidenceMutation(input: {
  readonly evidenceId: string;
  readonly currentEvidenceJsonl: string;
  readonly currentReviewJsonl: string | null;
  readonly currentReceiptJsonl: string | null;
  readonly preview: EvidenceReviewPreview;
  readonly currentSourceSnapshotHash: string;
  readonly reviewStatus: FinalReviewStatus;
  readonly reviewer: string;
  readonly reviewedAt: string;
  readonly reason: string;
}): LedgerMutationPlan {
  parseReceiptLedger(input.currentReceiptJsonl);
  const evidence = evidenceFromCurrentLedger(input.currentEvidenceJsonl, input.evidenceId);
  const priorReviews = reviewsFromCurrentLedger(input.currentReviewJsonl);
  if (
    input.preview.evidenceId !== evidence.id ||
    input.preview.evidenceFingerprint !== evidence.fingerprint
  ) {
    throw new Error("Evidence changed after review preview; reopen the review.");
  }
  if (
    input.preview.sourceSnapshotHash !== evidence.sourceSnapshotHash ||
    input.currentSourceSnapshotHash !== evidence.sourceSnapshotHash
  ) {
    throw new Error("Source changed after review preview; capture fresh evidence and reopen the review.");
  }
  const exactExisting = priorReviews.find(
    (review) =>
      review.evidenceId === evidence.id &&
      review.evidenceFingerprint === evidence.fingerprint &&
      review.reviewStatus === input.reviewStatus &&
      review.reviewer === input.reviewer &&
      review.reason === input.reason &&
      review.sourceSnapshotHashAtReview === input.currentSourceSnapshotHash &&
      review.priorReviewSetHash === input.preview.priorReviewSetHash
  );
  if (exactExisting !== undefined) {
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
  const proposal: MutationProposal = {
    ...plan.proposal,
    evidenceSources: [
      { path: VAULT_PATHS.evidenceLedger, contentHash: sha256Hex(input.currentEvidenceJsonl) }
    ]
  };
  validateProposal(proposal);
  return { ...plan, proposal };
}

export function buildQueueCanonProposalMutation(input: {
  readonly record: CanonProposalRecord;
  readonly currentProposalJsonl: string | null;
  readonly currentReceiptJsonl: string | null;
  readonly actor: string;
  readonly timestamp: string;
}): LedgerMutationPlan {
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

export type SelectionAuthorizationResolution =
  | {
      readonly ok: true;
      readonly authorization: SelectionAuthorization;
      readonly evidence: EvidenceRecord;
      readonly review: EvidenceReviewRecord;
    }
  | {
      readonly ok: false;
      readonly code: string;
      readonly message: string;
    };

export function resolveSelectionAuthorizationFromJsonl(input: {
  readonly evidenceJsonl: string | null;
  readonly reviewsJsonl: string | null;
  readonly conflictsJsonl?: string | null;
  readonly expectedSessionOrConcern: string;
  readonly lifecycleSessionId: string;
  readonly currentSourceSnapshotHashes: Readonly<Record<string, string>>;
  readonly originPolicy: ResolveFreshApprovedSelectionInput["originPolicy"];
  readonly now: string;
  readonly maxEvidenceAgeMs: number;
  readonly maxReviewAgeMs: number;
}): SelectionAuthorizationResolution {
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
      (record): record is LedgerConflictRecord => record.recordKind === "conflict"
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
    const currentSourceHash = input.currentSourceSnapshotHashes[evidenceSourceIdentity(resolved.evidence.source)];
    if (currentSourceHash === undefined) {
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
        currentSourceHash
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

export type LifecycleMutationPlan =
  | {
      readonly status: "applied";
      readonly proposal: MutationProposal;
      readonly events: readonly LifecycleEvent[];
      readonly receipt: MutationReceiptRecord;
    }
  | {
      readonly status: "unchanged";
      readonly proposal: null;
      readonly events: readonly [];
      readonly receipt: null;
    }
  | {
      readonly status: "blocked";
      readonly proposal: null;
      readonly events: readonly [];
      readonly receipt: null;
      readonly code: LifecycleFailureCode;
      readonly message: string;
    };

function lifecycleProposal(input: {
  readonly currentLifecycleJsonl: string | null;
  readonly currentReceiptJsonl: string | null;
  readonly events: readonly LifecycleEvent[];
  readonly operation: string;
  readonly actor: string;
  readonly timestamp: string;
  readonly title: string;
  readonly summary: string;
  readonly mutationId: string;
}): Extract<LifecycleMutationPlan, { status: "applied" }> {
  if (input.events.length === 0) throw new Error("A lifecycle mutation requires at least one event.");
  const receipts = parseReceiptLedger(input.currentReceiptJsonl);
  const serializedEvents = input.events.map((event) => `${stableCanonicalJson(event)}\n`).join("");
  const resultHash = sha256Hex(`${currentJsonl(input.currentLifecycleJsonl)}${serializedEvents}`);
  const priorReceipt = receipts.find(
    (receipt) => receipt.operation === input.operation && receipt.mutationId === input.mutationId
  );
  if (priorReceipt !== undefined) {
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
  const proposal: MutationProposal = {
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

export function buildLifecycleTransitionProposal(input: {
  readonly currentLifecycleJsonl: string | null;
  readonly currentReceiptJsonl: string | null;
  readonly request: LifecycleTransitionRequest;
}): LifecycleMutationPlan {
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

/** Atomically compiles selected -> preflight -> ready, or preflight -> ready, with one receipt. */
export function buildReadySessionProposal(input: {
  readonly currentLifecycleJsonl: string | null;
  readonly currentReceiptJsonl: string | null;
  readonly sessionId: string;
  readonly actor: string;
  readonly timestamp: string;
  readonly sourceHashes?: Readonly<Record<string, string>>;
}): LifecycleMutationPlan {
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
  const appended: LifecycleEvent[] = [];
  const targets = current.phase === "selected" ? (["preflight", "ready"] as const) : (["ready"] as const);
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

export function buildClosedSessionProposal(input: {
  readonly currentLifecycleJsonl: string | null;
  readonly currentReceiptJsonl: string | null;
  readonly sessionId: string;
  readonly actor: string;
  readonly timestamp: string;
  readonly sourceHashes: Readonly<Record<string, string>>;
}): LifecycleMutationPlan {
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
  const appended: LifecycleEvent[] = [];
  for (const to of phase === "closeout" ? ["reviewed", "closed"] as const : ["closed"] as const) {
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

export interface ManagedMarkdownArtifact {
  readonly deterministicFilename: string;
  readonly contents: string;
  readonly contentHash: string;
  readonly audience: "dm";
  readonly canonStatus: "conditional" | "proposed";
}

function yamlScalar(value: string | number): string {
  return JSON.stringify(value);
}

function inlineCode(value: string): string {
  const runs = value.match(/`+/g) ?? [];
  const fence = "`".repeat(Math.max(1, ...runs.map((run) => run.length + 1)));
  const padding = value.startsWith("`") || value.endsWith("`") ? " " : "";
  return `${fence}${padding}${value}${padding}${fence}`;
}

function markdownFilename(jsonFilename: string): string {
  if (!/^[A-Za-z0-9._-]+\.json$/u.test(jsonFilename)) {
    throw new Error("Managed generation filename is not one safe deterministic JSON filename.");
  }
  return `${jsonFilename.slice(0, -5)}.md`;
}

function yamlSourceHashes(sourceHashes: Readonly<Record<string, string>>): string[] {
  return Object.entries(sourceHashes)
    .sort(([left], [right]) => left.localeCompare(right))
    .flatMap(([sourceId, hash]) => [
      `  - source_id: ${yamlScalar(sourceId)}`,
      `    hash: ${yamlScalar(hash)}`
    ]);
}

function artifact(
  deterministicFilename: string,
  contents: string,
  audience: "dm",
  canonStatus: "conditional" | "proposed"
): ManagedMarkdownArtifact {
  return {
    deterministicFilename,
    contents,
    contentHash: sha256Hex(contents),
    audience,
    canonStatus
  };
}

export function renderContextManifestMarkdown(manifest: ContextManifest): ManagedMarkdownArtifact {
  if (
    manifest.schemaVersion !== 1 ||
    manifest.recordKind !== "context-manifest" ||
    manifest.audience !== "dm" ||
    manifest.canonStatus !== "conditional"
  ) {
    throw new Error("Context manifest must be schema-1, DM-only, and conditional.");
  }
  if (manifest.sources.length === 0) throw new Error("Context manifest has no cited sources.");
  const sourceIds = manifest.sources.map(({ id }) => id);
  if (
    manifest.provenance.kind !== "cited-vault-sources" ||
    new Set(sourceIds).size !== sourceIds.length ||
    [...sourceIds].sort().join("\n") !== [...manifest.provenance.sourceIds].sort().join("\n") ||
    [...sourceIds].sort().join("\n") !== Object.keys(manifest.sourceHashes).sort().join("\n")
  ) {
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
      ...(source.heading ? [`- Heading: ${inlineCode(source.heading)}`] : []),
      ...(source.blockId ? [`- Block ID: ${inlineCode(source.blockId)}`] : []),
      ""
    );
  });
  const contents = `${lines.join("\n")}\n`;
  return artifact(deterministicFilename, contents, "dm", "conditional");
}

export function renderCloseoutProposalMarkdown(packet: CloseoutPacket): ManagedMarkdownArtifact {
  if (
    packet.schemaVersion !== 1 ||
    packet.recordKind !== "closeout-packet" ||
    packet.lifecycleState !== "closeout" ||
    packet.audience !== "dm" ||
    packet.canonStatus !== "proposed" ||
    packet.disposition !== "proposal-only" ||
    packet.reviewStatus !== "pending"
  ) {
    throw new Error("Closeout packet must be a pending, DM-only, proposal-only schema-1 packet.");
  }
  const expectedReferences = packet.recordReferences.map(({ kind, recordId }) => `${kind}:${recordId}`);
  const expectedSourceHashKeys = [
    `context-manifest:${packet.contextManifestId}`,
    ...expectedReferences
  ].sort();
  if (
    packet.provenance.kind !== "review-proposal-inputs" ||
    new Set(expectedReferences).size !== expectedReferences.length ||
    [...expectedReferences].sort().join("\n") !== [...packet.provenance.recordIds].sort().join("\n") ||
    expectedSourceHashKeys.join("\n") !== Object.keys(packet.sourceHashes).sort().join("\n")
  ) {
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
  const contents = `${lines.join("\n")}\n`;
  return artifact(deterministicFilename, contents, "dm", "proposed");
}
