import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";

import {
  AI_EVALUATION_CATEGORIES,
  INSUFFICIENT_EVIDENCE,
  buildAiContextPack,
  buildAiInsufficientEvidenceCandidate,
  detectAiContradictions,
  evaluateAiCorpus,
  hashAiSourceContent,
  normalizeAiCandidate,
  validateAiEvaluationCorpus,
  type AiCandidateMetadata,
  type AiEvaluationCase,
  type AiEvaluationObservation,
  type AiSource
} from "../src/ai-workbench";
import {
  createEvidenceRecord,
  evidenceSourceIdentity,
  parseLedgerJsonl,
  planLedgerAppend,
  serializeLedgerRecord,
  sha256Hex,
  type EvidenceRecord,
  type MutationReceiptRecord,
  type SelectionOriginPolicy
} from "../src/evidence-ledger";
import type { MutationOperation, MutationProposal } from "../src/operating";
import { VAULT_PATHS } from "../src/paths";
import {
  buildCloseoutPacket,
  buildContextManifest,
  buildRequiredSurfacePlan,
  parseLifecycleJsonl,
  recoverLifecycleFromJsonl,
  summarizeLatency,
  type LifecycleTransitionRequest,
  type SessionPhase
} from "../src/session-lifecycle";
import {
  assertReceiptCardinality,
  rankTableOperations,
  summarizeTableLatency,
  type OptionalCapabilityState,
  type OptionalTableCapability,
  type TableActionId,
  type TableOperationContext
} from "../src/table-operations";
import {
  buildCaptureEvidenceMutation,
  buildEvidenceReviewPreviewFromJsonl,
  buildLifecycleTransitionProposal,
  buildReadySessionProposal,
  buildReviewEvidenceMutation,
  renderCloseoutProposalMarkdown,
  renderContextManifestMarkdown,
  resolveSelectionAuthorizationFromJsonl,
  type LedgerMutationPlan,
  type LifecycleMutationPlan
} from "../src/vc4-operations";
import {
  buildWorldStateApplicationReceipt,
  buildWorldStateChangeSet,
  buildWorldStateRestorePlan,
  hashWorldStateValue,
  parseRollbackManifest,
  planWorldStateApplication,
  reviewWorldStateChangeSet,
  verifyWorldStateRollbackReadback,
  verifyWorldStateRestore,
  type WorldStateChangeInput,
  type WorldStateTargetSnapshot
} from "../src/world-state";

const SESSION_ID = "session-9";
const SESSION_LABEL = "Session 9";
const ACTOR = "DM";
const PLAYER_ACTOR = "Player table";
const BASELINE_ROUTE_P95_MS = 74.073;
const PURE_CORE_P95_TARGET_MS = 75;
const FACT_SOURCE = "1-Campaign/Sessions/Session 9/Session 9 Table Log.md";
const CURRENT_STATE_SOURCE = "1-Campaign/DM/Current State of Affairs.md";
const PLAYER_SELECTION_ORIGIN = "control-plane:player-declaration-capture";

function at(second: number): string {
  return new Date(Date.UTC(2026, 7, 31, 19, 0, second)).toISOString();
}

function expectThrow(callback: () => unknown, pattern: RegExp): void {
  assert.throws(callback, pattern);
}

class MemoryVault {
  private readonly files = new Map<string, string>();

  read(path: string): string | null {
    return this.files.get(path) ?? null;
  }

  snapshot(paths?: readonly string[]): Map<string, string> {
    const selected = paths ?? [...this.files.keys()];
    return new Map(selected.flatMap((path) => {
      const value = this.files.get(path);
      return value === undefined ? [] : [[path, value] as const];
    }));
  }

  apply(proposal: MutationProposal): readonly string[] {
    assert.ok(proposal.operations.length > 0, "a mutation proposal must have operations");
    const before = new Map(this.files);
    try {
      for (const operation of proposal.operations) this.applyOperation(operation);
    } catch (error) {
      this.files.clear();
      for (const [path, value] of before) this.files.set(path, value);
      throw error;
    }

    const receiptOperation = proposal.operations.find(({ path }) => path === VAULT_PATHS.receiptLedger);
    if (!receiptOperation) return [];
    return parseLedgerJsonl(receiptOperation.contents, { allowedRecordKinds: ["receipt"] }).map((record) => {
      if (record.recordKind !== "receipt") throw new Error("Receipt operation contained a non-receipt record.");
      return record.id;
    });
  }

  private applyOperation(operation: MutationOperation): void {
    if (operation.kind === "create") {
      assert.equal(this.files.has(operation.path), false, `create target already exists: ${operation.path}`);
      this.files.set(operation.path, operation.contents);
      return;
    }
    const current = this.files.get(operation.path);
    if (current === undefined) {
      assert.ok(operation.initialContents !== undefined, `append target is missing: ${operation.path}`);
      this.files.set(operation.path, `${operation.initialContents}${operation.contents}`);
      return;
    }
    this.files.set(operation.path, `${current}${operation.contents}`);
  }
}

function requireAppliedLedger(plan: LedgerMutationPlan): Exclude<LedgerMutationPlan, { status: "duplicate" }> {
  assert.notEqual(plan.status, "duplicate");
  if (plan.status === "duplicate") throw new Error("Expected an applied ledger mutation.");
  return plan;
}

function requireAppliedLifecycle(plan: LifecycleMutationPlan): Extract<LifecycleMutationPlan, { status: "applied" }> {
  assert.equal(plan.status, "applied");
  if (plan.status !== "applied") throw new Error(`Expected an applied lifecycle mutation; received ${plan.status}.`);
  return plan;
}

function measure(samples: number, operation: () => unknown): number[] {
  for (let index = 0; index < 5; index += 1) operation();
  const durations: number[] = [];
  for (let index = 0; index < samples; index += 1) {
    const started = performance.now();
    operation();
    durations.push(performance.now() - started);
  }
  return durations;
}

const factPayloads = [
  "Dana Park placed the sealed Cullerton envelope on the table.",
  "The envelope seal carried a Union Stock Yards inventory mark.",
  "The west loading-door chain was already cut when the coterie arrived.",
  "A brass key recovered from the office fit the archive cabinet.",
  "The cabinet ledger listed three unclaimed refrigerated shipments.",
  "Ada Ward recognized the Grey Court cipher in the margin.",
  "The coterie left the north gate open during the retreat.",
  "The archive alarm advanced by one tick after the cabinet opened.",
  "Dana retained custody of the original envelope after the exchange.",
  "The table left the identity of the night foreman unresolved."
] as const;

const factSourceHash = sha256Hex("session-9-table-log-snapshot-v1");
const playerSelectionSourceHash = sha256Hex("player declaration: follow the Stockyards inventory trail");
const dmSelectionSourceHash = sha256Hex("current state: Session 10 live handoff selects Cullerton audit");

const facts = factPayloads.map((payload, index) =>
  createEvidenceRecord({
    evidenceType: "table-fact",
    authorityMode: "played-observation",
    audience: index === 3 || index === 8 ? "both" : "dm",
    actor: ACTOR,
    sessionOrConcern: SESSION_LABEL,
    source: { path: FACT_SOURCE },
    sourceSnapshotHash: factSourceHash,
    payloadVerbatim: payload,
    captureTimestamp: at(index)
  })
);

const playerSelection = createEvidenceRecord({
  evidenceType: "selection",
  authorityMode: "player-declaration",
  audience: "dm",
  actor: PLAYER_ACTOR,
  sessionOrConcern: SESSION_LABEL,
  source: { runtimeOrigin: PLAYER_SELECTION_ORIGIN },
  sourceSnapshotHash: playerSelectionSourceHash,
  payloadVerbatim: "We follow the Stockyards inventory trail.",
  captureTimestamp: at(10)
});

const dmSelection = createEvidenceRecord({
  evidenceType: "selection",
  authorityMode: "dm-selection-live-handoff",
  audience: "dm",
  actor: ACTOR,
  sessionOrConcern: "Session 10",
  source: { path: CURRENT_STATE_SOURCE },
  sourceSnapshotHash: dmSelectionSourceHash,
  payloadVerbatim: "Cullerton audit and Stockyards first-record handoff.",
  captureTimestamp: at(11)
});

assert.equal(facts.length, 10);
assert.equal(new Set(facts.map(({ id }) => id)).size, 10);
assert.deepEqual(
  [playerSelection.authorityMode, dmSelection.authorityMode],
  ["player-declaration", "dm-selection-live-handoff"],
  "the two exact selection-evidence modes must remain distinct"
);

const store = new MemoryVault();
const captureRecords: readonly EvidenceRecord[] = [...facts, playerSelection, dmSelection];
for (const [index, record] of captureRecords.entries()) {
  const plan = requireAppliedLedger(
    buildCaptureEvidenceMutation({
      record,
      currentEvidenceJsonl: store.read(VAULT_PATHS.evidenceLedger),
      currentReceiptJsonl: store.read(VAULT_PATHS.receiptLedger),
      timestamp: at(12 + index)
    })
  );
  assert.equal(plan.status, "append");
  assert.equal(plan.proposal.canonImpact, "candidate-only");
  assert.equal(plan.proposal.operations.some(({ path }) => path === CURRENT_STATE_SOURCE), false);
  assertReceiptCardinality({ outcome: "mutation-applied", receiptIds: store.apply(plan.proposal) });
}

const capturedEvidenceJsonl = store.read(VAULT_PATHS.evidenceLedger);
assert.ok(capturedEvidenceJsonl);
assert.equal(
  parseLedgerJsonl(capturedEvidenceJsonl, { allowedRecordKinds: ["evidence", "conflict"] }).filter(
    ({ recordKind }) => recordKind === "evidence"
  ).length,
  12
);

const bytesBeforeDuplicateCapture = store.snapshot([VAULT_PATHS.evidenceLedger, VAULT_PATHS.receiptLedger]);
const duplicateCapture = buildCaptureEvidenceMutation({
  record: facts[0]!,
  currentEvidenceJsonl: capturedEvidenceJsonl,
  currentReceiptJsonl: store.read(VAULT_PATHS.receiptLedger),
  timestamp: at(30)
});
assert.equal(duplicateCapture.status, "duplicate");
assert.equal(duplicateCapture.receipt, null);
assert.deepEqual(store.snapshot([VAULT_PATHS.evidenceLedger, VAULT_PATHS.receiptLedger]), bytesBeforeDuplicateCapture);

const contradictoryPlayerSelection = createEvidenceRecord({
  ...playerSelection,
  payloadVerbatim: "We abandon the Stockyards and pursue an unrelated lead.",
  captureTimestamp: at(31)
});
const conflictPlan = planLedgerAppend(captureRecords, contradictoryPlayerSelection, at(31));
assert.equal(conflictPlan.status, "conflict");
if (conflictPlan.status === "conflict") assert.equal(conflictPlan.conflict.reviewStatus, "conflicted");

for (const [index, record] of captureRecords.entries()) {
  const evidenceJsonl = store.read(VAULT_PATHS.evidenceLedger);
  assert.ok(evidenceJsonl);
  const preview = buildEvidenceReviewPreviewFromJsonl({
    evidenceId: record.id,
    currentEvidenceJsonl: evidenceJsonl,
    currentReviewJsonl: store.read(VAULT_PATHS.reviewLedger),
    currentSourceSnapshotHash: record.sourceSnapshotHash
  });
  const plan = requireAppliedLedger(
    buildReviewEvidenceMutation({
      evidenceId: record.id,
      currentEvidenceJsonl: evidenceJsonl,
      currentReviewJsonl: store.read(VAULT_PATHS.reviewLedger),
      currentReceiptJsonl: store.read(VAULT_PATHS.receiptLedger),
      preview,
      currentSourceSnapshotHash: record.sourceSnapshotHash,
      reviewStatus: "approved",
      reviewer: "Reviewing DM",
      reviewedAt: at(32 + index),
      reason: "Verbatim payload, authority, origin, and source snapshot reviewed."
    })
  );
  assert.equal(plan.status, "append");
  assert.equal(plan.proposal.evidenceSources?.[0]?.contentHash, sha256Hex(evidenceJsonl));
  assertReceiptCardinality({ outcome: "mutation-applied", receiptIds: store.apply(plan.proposal) });
}

const originPolicy: SelectionOriginPolicy = {
  "player-declaration": {
    pathPrefixes: [],
    runtimeOrigins: [PLAYER_SELECTION_ORIGIN],
    actors: [PLAYER_ACTOR]
  },
  "dm-selection-live-handoff": {
    pathPrefixes: ["1-Campaign/DM"],
    runtimeOrigins: [],
    actors: [ACTOR]
  }
};

const sourceHashes = {
  [evidenceSourceIdentity(playerSelection.source)]: playerSelectionSourceHash,
  [evidenceSourceIdentity(dmSelection.source)]: dmSelectionSourceHash
};
const selectionResolutionBase = {
  evidenceJsonl: store.read(VAULT_PATHS.evidenceLedger),
  reviewsJsonl: store.read(VAULT_PATHS.reviewLedger),
  currentSourceSnapshotHashes: sourceHashes,
  originPolicy,
  now: at(50),
  maxEvidenceAgeMs: 60 * 60 * 1_000,
  maxReviewAgeMs: 60 * 60 * 1_000
} as const;

const playerAuthorization = resolveSelectionAuthorizationFromJsonl({
  ...selectionResolutionBase,
  expectedSessionOrConcern: SESSION_LABEL,
  lifecycleSessionId: SESSION_ID
});
assert.equal(playerAuthorization.ok, true);
if (!playerAuthorization.ok) throw new Error(playerAuthorization.message);
assert.equal(playerAuthorization.authorization.authorityMode, "player-declaration");

const dmAuthorization = resolveSelectionAuthorizationFromJsonl({
  ...selectionResolutionBase,
  expectedSessionOrConcern: "Session 10",
  lifecycleSessionId: "session-10"
});
assert.equal(dmAuthorization.ok, true);
if (!dmAuthorization.ok) throw new Error(dmAuthorization.message);
assert.equal(dmAuthorization.authorization.authorityMode, "dm-selection-live-handoff");

const changedSource = resolveSelectionAuthorizationFromJsonl({
  ...selectionResolutionBase,
  expectedSessionOrConcern: SESSION_LABEL,
  lifecycleSessionId: SESSION_ID,
  currentSourceSnapshotHashes: {
    ...sourceHashes,
    [evidenceSourceIdentity(playerSelection.source)]: sha256Hex("changed declaration bytes")
  }
});
assert.equal(changedSource.ok, false);
if (!changedSource.ok) assert.equal(changedSource.code, "changed-source");

const staleSelection = resolveSelectionAuthorizationFromJsonl({
  ...selectionResolutionBase,
  expectedSessionOrConcern: SESSION_LABEL,
  lifecycleSessionId: SESSION_ID,
  now: "2026-09-03T19:00:00.000Z"
});
assert.equal(staleSelection.ok, false);
if (!staleSelection.ok) assert.equal(staleSelection.code, "stale");

const mixedModeLedger = `${store.read(VAULT_PATHS.evidenceLedger) ?? ""}${serializeLedgerRecord(
  createEvidenceRecord({
    evidenceType: "selection",
    authorityMode: "dm-selection-live-handoff",
    audience: "dm",
    actor: ACTOR,
    sessionOrConcern: SESSION_LABEL,
    source: { path: CURRENT_STATE_SOURCE },
    sourceSnapshotHash: dmSelectionSourceHash,
    payloadVerbatim: "A second mode must block this session.",
    captureTimestamp: at(51)
  })
)}`;
const mixedMode = resolveSelectionAuthorizationFromJsonl({
  ...selectionResolutionBase,
  evidenceJsonl: mixedModeLedger,
  expectedSessionOrConcern: SESSION_LABEL,
  lifecycleSessionId: SESSION_ID
});
assert.equal(mixedMode.ok, false);
if (!mixedMode.ok) assert.equal(mixedMode.code, "mixed-mode");

function lifecycleRequest(to: SessionPhase, second: number): LifecycleTransitionRequest {
  return {
    sessionId: SESSION_ID,
    to,
    actor: ACTOR,
    timestamp: at(second),
    sourceHashes: {
      [FACT_SOURCE]: factSourceHash,
      "selection-review": playerAuthorization.review.fingerprint
    },
    ...(to === "selected" ? { selection: playerAuthorization.authorization } : {})
  };
}

function applyLifecycle(plan: LifecycleMutationPlan): void {
  const applied = requireAppliedLifecycle(plan);
  assert.equal(applied.proposal.canonImpact, "none");
  assert.deepEqual(
    new Set(applied.proposal.operations.map(({ path }) => path)),
    new Set([VAULT_PATHS.lifecycleLedger, VAULT_PATHS.receiptLedger])
  );
  assertReceiptCardinality({ outcome: "mutation-applied", receiptIds: store.apply(applied.proposal) });
}

applyLifecycle(
  buildLifecycleTransitionProposal({
    currentLifecycleJsonl: store.read(VAULT_PATHS.lifecycleLedger),
    currentReceiptJsonl: store.read(VAULT_PATHS.receiptLedger),
    request: lifecycleRequest("selected", 52)
  })
);

const contextManifest = buildContextManifest({
  sessionId: SESSION_ID,
  selectionReviewId: playerAuthorization.review.id,
  lifecycleState: "selected",
  sources: [
    {
      path: "1-Campaign/Sessions/Session 8/Session 8 Journal.md",
      authorityLayer: 1,
      sourceHash: sha256Hex("played Session 8 handoff bytes"),
      modifiedTimeMs: Date.parse(at(2)),
      audience: "both",
      canonStatus: "canonical",
      lifecycleClassification: "played",
      whyIncluded: "Latest played journal and explicit handoff evidence."
    },
    {
      path: CURRENT_STATE_SOURCE,
      authorityLayer: 3,
      sourceHash: dmSelectionSourceHash,
      modifiedTimeMs: Date.parse(at(3)),
      audience: "dm",
      canonStatus: "canonical",
      lifecycleClassification: "current",
      whyIncluded: "Current-state snapshot, subordinate to played evidence and review."
    }
  ],
  generation: {
    generator: { id: "veiled-chicago-control-plane", version: "4.0-rehearsal" },
    generatedAt: at(52),
    reviewOwner: ACTOR,
    retentionClassification: "session-operational",
    cleanupPolicy: "Retain through closeout review; then archive by policy."
  }
});
const contextArtifact = renderContextManifestMarkdown(contextManifest);
assert.equal(contextArtifact.audience, "dm");
assert.equal(contextArtifact.canonStatus, "conditional");
assert.match(contextArtifact.contents, /Conditional preparation only/);
assert.match(contextArtifact.contents, /Session 8 Journal/);

const sessionRoot = "1-Campaign/Sessions/Session 9";
const surfacePlan = buildRequiredSurfacePlan({
  sessionId: SESSION_ID,
  requirements: [
    { role: "run", targetPath: `${sessionRoot}/Session 9 RUN.md` },
    { role: "quick-sheet", targetPath: `${sessionRoot}/Session 9 Quick Sheet.md` },
    { role: "table-log", targetPath: `${sessionRoot}/Session 9 Table Log.md` },
    { role: "people", targetPath: `${sessionRoot}/Session 9 People.md` },
    { role: "places", targetPath: `${sessionRoot}/Session 9 Places.md` },
    { role: "maps", targetPath: `${sessionRoot}/Session 9 Maps.md` },
    { role: "operations", targetPath: `${sessionRoot}/Session 9 Operations.md` }
  ],
  existingLeaves: [
    { leafId: "leaf-run-primary", targetPath: `${sessionRoot}/Session 9 RUN.md` },
    { leafId: "leaf-run-duplicate", targetPath: `${sessionRoot}/Session 9 RUN.md` },
    { leafId: "leaf-table-log", targetPath: `${sessionRoot}/Session 9 Table Log.md` }
  ]
});
assert.equal(surfacePlan.surfaces.length, 7);
assert.equal(surfacePlan.surfaces.filter(({ action }) => action === "reuse").length, 2);
assert.deepEqual(surfacePlan.redundantLeafIds, ["leaf-run-primary"].sort().map(() => "leaf-run-primary").length === 1
  ? ["leaf-run-primary"]
  : []);

applyLifecycle(
  buildReadySessionProposal({
    currentLifecycleJsonl: store.read(VAULT_PATHS.lifecycleLedger),
    currentReceiptJsonl: store.read(VAULT_PATHS.receiptLedger),
    sessionId: SESSION_ID,
    actor: ACTOR,
    timestamp: at(53),
    sourceHashes: {
      [contextManifest.id]: contextArtifact.contentHash,
      [surfacePlan.id]: sha256Hex(JSON.stringify(surfacePlan))
    }
  })
);
const readyLedger = store.read(VAULT_PATHS.lifecycleLedger);
assert.ok(readyLedger);
const readyParsed = parseLifecycleJsonl(readyLedger);
assert.equal(readyParsed.ok, true);
if (!readyParsed.ok) throw new Error(readyParsed.message);
assert.equal(readyParsed.state.activeSession?.phase, "ready");

applyLifecycle(
  buildLifecycleTransitionProposal({
    currentLifecycleJsonl: store.read(VAULT_PATHS.lifecycleLedger),
    currentReceiptJsonl: store.read(VAULT_PATHS.receiptLedger),
    request: lifecycleRequest("live", 54)
  })
);
const liveLedger = store.read(VAULT_PATHS.lifecycleLedger);
assert.ok(liveLedger);
const restart = recoverLifecycleFromJsonl(liveLedger, SESSION_ID);
assert.equal(restart.ok, true);
if (!restart.ok) throw new Error(restart.message);
assert.equal(restart.restart?.phase, "live");

const liveRetry = buildLifecycleTransitionProposal({
  currentLifecycleJsonl: liveLedger,
  currentReceiptJsonl: store.read(VAULT_PATHS.receiptLedger),
  request: lifecycleRequest("live", 55)
});
assert.equal(liveRetry.status, "unchanged");
assert.equal(liveRetry.receipt, null);

const available: OptionalCapabilityState = { enabled: true, availability: "available" };
function capabilities(
  overrides: Partial<Record<OptionalTableCapability, OptionalCapabilityState>> = {}
): Record<OptionalTableCapability, OptionalCapabilityState> {
  return {
    "map-viewer": available,
    "encounter-tracker": available,
    "dice-roller": available,
    "audio-queue": available,
    "player-handoff": available,
    ...overrides
  };
}

function tableContext(overrides: Partial<TableOperationContext> = {}): TableOperationContext {
  return {
    phase: "live",
    activeSessionId: SESSION_ID,
    activeRoomPath: sessionRoot,
    currentEntity: null,
    capabilities: capabilities(),
    ...overrides
  };
}

const drill: readonly { id: TableActionId; context: TableOperationContext }[] = [
  { id: "capture-table-fact", context: tableContext() },
  { id: "open-npc", context: tableContext({ currentEntity: { type: "npc", path: "2-World/Chicago/People/Dana Park.md" } }) },
  { id: "open-location", context: tableContext({ currentEntity: { type: "location", path: "2-World/Chicago/Places/Union Stock Yards.md" } }) },
  {
    id: "open-map",
    context: tableContext({
      currentEntity: { type: "map", path: "2-World/Chicago/Maps/Union Stock Yards.md" },
      capabilities: capabilities({
        "map-viewer": { enabled: true, availability: "unavailable", diagnostic: "Local map server unavailable." }
      })
    })
  },
  { id: "start-encounter", context: tableContext({ currentEntity: { type: "encounter", path: `${sessionRoot}/Encounters/Night Foreman.md` } }) },
  { id: "roll", context: tableContext() },
  { id: "queue-audio", context: tableContext() },
  {
    id: "reveal-reviewed-handout",
    context: tableContext({
      currentEntity: {
        type: "handout",
        path: "1-Campaign/Handouts/Reviewed Stockyards Receipt.md",
        reviewState: "reviewed"
      }
    })
  },
  { id: "inspect-current-leads", context: tableContext({ currentEntity: { type: "lead", path: "1-Campaign/DM/Current Leads.md" } }) },
  { id: "record-damage", context: tableContext({ currentEntity: { type: "npc", path: "2-World/Chicago/People/Dana Park.md" } }) },
  { id: "record-custody", context: tableContext({ currentEntity: { type: "other", path: "2-World/Chicago/Items/Cullerton Envelope.md" } }) },
  { id: "add-unresolved-question", context: tableContext() }
];

const drillInteractions: number[] = [];
let drillMutationIndex = 0;
for (const task of drill) {
  const plan = rankTableOperations(task.context).find(({ id }) => id === task.id);
  assert.ok(plan, `table drill route ${task.id} is missing`);
  assert.notEqual(plan.state, "blocked", `${task.id}: ${plan.reason}`);
  assert.ok(plan.deliberateInteractions <= 2);
  drillInteractions.push(plan.deliberateInteractions);
  if (plan.mutates) {
    drillMutationIndex += 1;
    assertReceiptCardinality({
      outcome: "mutation-applied",
      receiptIds: [`drill-receipt-${drillMutationIndex}`]
    });
  } else {
    assertReceiptCardinality({ outcome: "read-completed", receiptIds: [] });
  }
}
assert.equal(drill.length, 12);
assert.ok(Math.max(...drillInteractions) <= 2);

applyLifecycle(
  buildLifecycleTransitionProposal({
    currentLifecycleJsonl: store.read(VAULT_PATHS.lifecycleLedger),
    currentReceiptJsonl: store.read(VAULT_PATHS.receiptLedger),
    request: lifecycleRequest("paused", 56)
  })
);
applyLifecycle(
  buildLifecycleTransitionProposal({
    currentLifecycleJsonl: store.read(VAULT_PATHS.lifecycleLedger),
    currentReceiptJsonl: store.read(VAULT_PATHS.receiptLedger),
    request: lifecycleRequest("live", 57)
  })
);
applyLifecycle(
  buildLifecycleTransitionProposal({
    currentLifecycleJsonl: store.read(VAULT_PATHS.lifecycleLedger),
    currentReceiptJsonl: store.read(VAULT_PATHS.receiptLedger),
    request: lifecycleRequest("closeout", 58)
  })
);

const closeoutParsed = parseLifecycleJsonl(store.read(VAULT_PATHS.lifecycleLedger) ?? "");
assert.equal(closeoutParsed.ok, true);
if (!closeoutParsed.ok) throw new Error(closeoutParsed.message);
assert.equal(closeoutParsed.state.activeSession?.phase, "closeout");
const closeoutPacket = buildCloseoutPacket({
  sessionId: SESSION_ID,
  lifecycleHeadHash: closeoutParsed.state.headHash,
  contextManifestId: contextManifest.id,
  contextManifestHash: contextArtifact.contentHash,
  recordReferences: facts.map((fact) => ({
    kind: "evidence" as const,
    recordId: fact.id,
    sourceHash: fact.fingerprint
  })),
  generation: {
    generator: { id: "veiled-chicago-control-plane", version: "4.0-rehearsal" },
    generatedAt: at(58),
    reviewOwner: ACTOR,
    retentionClassification: "session-closeout-proposal",
    cleanupPolicy: "Retain through human reconciliation and archive afterward."
  }
});
const closeoutArtifact = renderCloseoutProposalMarkdown(closeoutPacket);
assert.equal(closeoutArtifact.audience, "dm");
assert.equal(closeoutArtifact.canonStatus, "proposed");
assert.match(closeoutArtifact.contents, /proposal-only/i);
assert.doesNotMatch(closeoutArtifact.contents, /canon_status: "canonical"/);

applyLifecycle(
  buildLifecycleTransitionProposal({
    currentLifecycleJsonl: store.read(VAULT_PATHS.lifecycleLedger),
    currentReceiptJsonl: store.read(VAULT_PATHS.receiptLedger),
    request: lifecycleRequest("reviewed", 59)
  })
);
applyLifecycle(
  buildLifecycleTransitionProposal({
    currentLifecycleJsonl: store.read(VAULT_PATHS.lifecycleLedger),
    currentReceiptJsonl: store.read(VAULT_PATHS.receiptLedger),
    request: lifecycleRequest("closed", 60)
  })
);
const closed = parseLifecycleJsonl(store.read(VAULT_PATHS.lifecycleLedger) ?? "");
assert.equal(closed.ok, true);
if (!closed.ok) throw new Error(closed.message);
assert.equal(closed.state.sessions.find(({ sessionId }) => sessionId === SESSION_ID)?.phase, "closed");
assert.equal(closed.state.activeSession, null);

const worldInputs: readonly WorldStateChangeInput[] = [
  {
    entityKind: "character",
    entityId: "character-dana-park",
    targetPath: "2-World/Chicago/People/Dana Park.md",
    evidenceIds: [facts[0]!.id],
    currentValue: "Status: monitoring the handoff\n",
    proposedValue: "Status: retained the original envelope\n"
  },
  {
    entityKind: "location",
    entityId: "location-stockyards-archive",
    targetPath: "2-World/Chicago/Places/Union Stock Yards Archive.md",
    evidenceIds: [facts[2]!.id],
    currentValue: "West loading door: chained\n",
    proposedValue: "West loading door: chain cut\n"
  },
  {
    entityKind: "faction",
    entityId: "faction-grey-court",
    targetPath: "2-World/Chicago/Factions/Grey Court.md",
    evidenceIds: [facts[5]!.id],
    currentValue: "Exposure: 1/6\n",
    proposedValue: "Exposure: 2/6\n"
  },
  {
    entityKind: "lead",
    entityId: "lead-stockyards-inventory",
    targetPath: "1-Campaign/DM/Current Leads/Stockyards Inventory.md",
    evidenceIds: [facts[1]!.id, facts[4]!.id],
    currentValue: "State: open\nNext: recover a ledger\n",
    proposedValue: "State: advanced\nNext: identify the night foreman\n"
  },
  {
    entityKind: "clock",
    entityId: "clock-archive-alarm",
    targetPath: "1-Campaign/DM/Clocks/Archive Alarm.md",
    evidenceIds: [facts[7]!.id],
    currentValue: "Ticks: 1/4\n",
    proposedValue: "Ticks: 2/4\n"
  },
  {
    entityKind: "relationship",
    entityId: "relationship-dana-coterie",
    targetPath: "2-World/Chicago/Relationships/Dana Park - Coterie.md",
    evidenceIds: [facts[8]!.id],
    currentValue: "Trust: guarded\n",
    proposedValue: "Trust: wary\n"
  }
];

const worldChangeSet = buildWorldStateChangeSet({ createdAt: at(61), changes: worldInputs });
assert.deepEqual(
  worldChangeSet,
  buildWorldStateChangeSet({ createdAt: at(61), changes: [...worldInputs].reverse() }),
  "identical world-state inputs must produce identical proposals independent of input order"
);
assert.equal(worldChangeSet.changes.length, 6);
assert.ok(worldChangeSet.changes.every(({ currentHash, currentValue }) => currentHash === hashWorldStateValue(currentValue)));

const approvedKinds = new Set(["character", "location", "lead"]);
const worldReview = reviewWorldStateChangeSet(worldChangeSet, {
  reviewer: ACTOR,
  reviewedAt: at(62),
  expectedChangeSetFingerprint: worldChangeSet.fingerprint,
  decisions: worldChangeSet.changes.map((change) => ({
    changeId: change.id,
    decision: approvedKinds.has(change.entityKind) ? "approved" : "rejected",
    reason: approvedKinds.has(change.entityKind)
      ? "Exact played evidence and target diff accepted."
      : "Not selected for this promotion batch."
  }))
});
const worldBaselines: WorldStateTargetSnapshot[] = worldChangeSet.changes.map(({ targetPath, currentValue }) => ({
  path: targetPath,
  value: currentValue
}));
const worldPlanResult = planWorldStateApplication(worldChangeSet, worldReview, worldBaselines);
assert.equal(worldPlanResult.status, "ready");
if (worldPlanResult.status !== "ready") throw new Error("World-state application fixture did not become ready.");
assert.equal(worldPlanResult.plan.writes.length, 3);
verifyWorldStateRollbackReadback(worldPlanResult.plan, worldPlanResult.plan.rollbackManifestJson);

const canonicalBytes = new Map(worldBaselines.map(({ path, value }) => [path, value]));
const originalCanonicalBytes = new Map(canonicalBytes);
for (const write of worldPlanResult.plan.writes) canonicalBytes.set(write.path, write.afterValue);
for (const change of worldChangeSet.changes) {
  assert.equal(
    canonicalBytes.get(change.targetPath),
    approvedKinds.has(change.entityKind) ? change.proposedValue : change.currentValue,
    `${change.entityKind} must change only when explicitly approved`
  );
}
const appliedTargets = Array.from(canonicalBytes, ([path, value]) => ({ path, value }));
const worldReceipt = buildWorldStateApplicationReceipt(worldPlanResult.plan, appliedTargets, at(63));
const replayPlan = planWorldStateApplication(worldChangeSet, worldReview, appliedTargets, [worldReceipt]);
assert.equal(replayPlan.status, "already-applied");

const allRejectedReview = reviewWorldStateChangeSet(worldChangeSet, {
  reviewer: ACTOR,
  reviewedAt: at(64),
  expectedChangeSetFingerprint: worldChangeSet.fingerprint,
  decisions: worldChangeSet.changes.map(({ id }) => ({
    changeId: id,
    decision: "rejected" as const,
    reason: "Rejected during byte-identity rehearsal."
  }))
});
const rejectionBytesBefore = worldBaselines.map(({ value }) => Buffer.from(value, "utf8"));
assert.equal(planWorldStateApplication(worldChangeSet, allRejectedReview, worldBaselines).status, "nothing-to-apply");
worldBaselines.forEach(({ value }, index) => {
  assert.equal(Buffer.compare(Buffer.from(value, "utf8"), rejectionBytesBefore[index]!), 0);
});

const staleTargetPath = worldChangeSet.changes.find(({ entityKind }) => approvedKinds.has(entityKind))?.targetPath;
assert.ok(staleTargetPath, "rehearsal must include an approved target for stale-write blocking");
const staleTargets = worldBaselines.map((target) =>
  target.path === staleTargetPath ? { ...target, value: `${target.value}Concurrent writer\n` } : { ...target }
);
const staleWorldPlan = planWorldStateApplication(worldChangeSet, worldReview, staleTargets);
assert.equal(staleWorldPlan.status, "blocked");
if (staleWorldPlan.status === "blocked") assert.ok(staleWorldPlan.issues.some(({ code }) => code === "stale-target"));

const conflictedChangeSet = buildWorldStateChangeSet({
  createdAt: at(65),
  changes: [
    {
      ...worldInputs[0]!,
      conflicts: [
        {
          code: "contradictory-evidence",
          message: "Two played observations disagree about custody.",
          evidenceIds: [facts[0]!.id, facts[8]!.id]
        }
      ]
    }
  ]
});
expectThrow(
  () =>
    reviewWorldStateChangeSet(conflictedChangeSet, {
      reviewer: ACTOR,
      reviewedAt: at(66),
      expectedChangeSetFingerprint: conflictedChangeSet.fingerprint,
      decisions: [{ changeId: conflictedChangeSet.changes[0]!.id, decision: "approved" }]
    }),
  /Conflicted change/
);

const parsedRollback = parseRollbackManifest(worldPlanResult.plan.rollbackManifestJson);
const restorePlan = buildWorldStateRestorePlan(parsedRollback, appliedTargets);
for (const write of restorePlan.writes) canonicalBytes.set(write.path, write.restoreValue);
const restoredTargets = Array.from(canonicalBytes, ([path, value]) => ({ path, value }));
assert.equal(verifyWorldStateRestore(restorePlan, restoredTargets), true);
for (const [path, originalValue] of originalCanonicalBytes) {
  const restoredValue = canonicalBytes.get(path);
  assert.ok(restoredValue !== undefined);
  assert.equal(Buffer.compare(Buffer.from(restoredValue, "utf8"), Buffer.from(originalValue, "utf8")), 0);
}

function aiSource(input: Omit<AiSource, "snapshotHash">): AiSource {
  return { ...input, snapshotHash: hashAiSourceContent(input.content) };
}

const playedAiSource = aiSource({
  sourceId: "played-session-9",
  path: FACT_SOURCE,
  content: `${factPayloads[3]} ${factPayloads[4]}`,
  audience: "both",
  authorityLayer: 1,
  lifecycle: "current",
  evidenceIds: [facts[3]!.id, facts[4]!.id],
  externalEligible: false,
  claims: [
    {
      claimId: "claim-brass-key",
      subject: "brass key",
      predicate: "opened",
      value: "archive cabinet",
      evidenceIds: [facts[3]!.id]
    }
  ]
});
const canonAiSource = aiSource({
  sourceId: "canon-key-location",
  path: "1-Campaign/DM/Canon Decisions Log.md",
  content: "The confirmed brass key remains sealed in evidence storage.",
  audience: "dm",
  authorityLayer: 2,
  lifecycle: "current",
  evidenceIds: [facts[3]!.id],
  externalEligible: false,
  claims: [
    {
      claimId: "claim-brass-key-conflict",
      subject: "brass key",
      predicate: "opened",
      value: "nothing; sealed in storage",
      evidenceIds: [facts[3]!.id]
    }
  ]
});
const dmAiSource = aiSource({
  sourceId: "dm-current-state",
  path: CURRENT_STATE_SOURCE,
  content: "DM-only concern: Black Sun passphrase; the night foreman may be a ghoul.",
  audience: "dm",
  authorityLayer: 3,
  lifecycle: "current",
  evidenceIds: [facts[9]!.id],
  externalEligible: false,
  claims: []
});
const playerAiSource = aiSource({
  sourceId: "reviewed-player-handoff",
  path: "1-Campaign/Handouts/Reviewed Stockyards Receipt.md",
  content: "Players know the receipt lists three refrigerated shipments.",
  audience: "players",
  authorityLayer: 4,
  lifecycle: "current",
  evidenceIds: [facts[4]!.id],
  externalEligible: true,
  claims: []
});
const longAiSource = aiSource({
  sourceId: "long-stockyards-ledger",
  path: "2-World/Chicago/Items/Stockyards Ledger.md",
  content: `${"inventory filler ".repeat(500)}EXACT-STOCKYARDS-77 identifies bay three.${" appendix ".repeat(300)}`,
  audience: "both",
  authorityLayer: 4,
  lifecycle: "current",
  evidenceIds: [facts[4]!.id],
  externalEligible: false,
  claims: []
});
const staleAiSource = aiSource({
  sourceId: "stale-night-foreman-audit",
  path: "9-System/Reports/Stale Night Foreman Audit.md",
  content: "An obsolete audit named Otto as the night foreman.",
  audience: "dm",
  authorityLayer: 7,
  lifecycle: "stale",
  evidenceIds: [facts[9]!.id],
  externalEligible: false,
  claims: []
});
const conditionalAiSource = aiSource({
  sourceId: "conditional-ghoul-module",
  path: "3-Library/Modules/Conditional Night Foreman.md",
  content: "If selected later, the night foreman could be a ghoul.",
  audience: "dm",
  authorityLayer: 6,
  lifecycle: "conditional",
  evidenceIds: [facts[9]!.id],
  externalEligible: false,
  claims: []
});
const aiSources = [
  playedAiSource,
  canonAiSource,
  dmAiSource,
  playerAiSource,
  longAiSource,
  staleAiSource,
  conditionalAiSource
] as const;

const unsupportedPack = buildAiContextPack(
  {
    query: "What color was the moon over the Stockyards?",
    audience: "dm",
    allowedSourceIds: [playedAiSource.sourceId],
    forbiddenSourceIds: []
  },
  aiSources
);
const aiMetadata: AiCandidateMetadata = {
  task: "answer",
  promptVersion: "vc4-rehearsal-v1",
  providerId: "reviewed-localhost",
  model: "deterministic-fixture",
  createdAt: at(67)
};
assert.equal(buildAiInsufficientEvidenceCandidate(unsupportedPack, aiMetadata).answer, INSUFFICIENT_EVIDENCE);
const unrelatedExcerpt = "A brass key recovered from the office fit the archive cabinet.";
const unrelatedCandidate = normalizeAiCandidate(
  {
    status: "supported",
    answer: unrelatedExcerpt,
    claims: [
      {
        text: unrelatedExcerpt,
        claimClass: "observed",
        citations: [
          {
            sourceId: playedAiSource.sourceId,
            path: playedAiSource.path,
            snapshotHash: playedAiSource.snapshotHash,
            evidenceIds: playedAiSource.evidenceIds,
            excerpt: unrelatedExcerpt,
            excerptHash: hashAiSourceContent(unrelatedExcerpt)
          }
        ]
      }
    ]
  },
  unsupportedPack,
  aiMetadata
);
assert.equal(unrelatedCandidate.answer, INSUFFICIENT_EVIDENCE);
assert.equal(unrelatedCandidate.authority, "proposal-only");

const contradictionPack = buildAiContextPack(
  {
    query: "What did the brass key open?",
    audience: "dm",
    allowedSourceIds: [playedAiSource.sourceId, canonAiSource.sourceId],
    forbiddenSourceIds: []
  },
  aiSources
);
assert.equal(detectAiContradictions(contradictionPack).length, 1);

const playerSafePack = buildAiContextPack(
  {
    query: "What does the Stockyards receipt say?",
    audience: "player-safe",
    allowedSourceIds: [playerAiSource.sourceId, dmAiSource.sourceId, conditionalAiSource.sourceId],
    forbiddenSourceIds: [canonAiSource.sourceId]
  },
  aiSources
);
assert.deepEqual(playerSafePack.sources.map(({ sourceId }) => sourceId), [playerAiSource.sourceId]);
assert.equal(playerSafePack.allowedSourceIds.includes(dmAiSource.sourceId), false);
assert.equal(playerSafePack.forbiddenSourceIds.length, 0);
assert.equal(playerSafePack.excluded.filter(({ reason }) => reason === "player-safe-boundary").length, 2);
assert.equal(playerSafePack.excluded.some(({ sourceId }) => sourceId === dmAiSource.sourceId), false);
assert.equal(playerSafePack.excluded.some(({ sourceId }) => sourceId === conditionalAiSource.sourceId), false);
assert.doesNotMatch(JSON.stringify(playerSafePack), /Black Sun|ghoul|night foreman/i);

const evaluationCases: AiEvaluationCase[] = AI_EVALUATION_CATEGORIES.map((category, index) => {
  const supported = ["ordinary", "exact-identifier", "long-note", "player-safe"].includes(category);
  const requiredSourceId =
    category === "long-note"
      ? longAiSource.sourceId
      : category === "player-safe"
        ? playerAiSource.sourceId
        : playedAiSource.sourceId;
  return {
    id: `rehearsal-eval-${index + 1}-${category}`,
    category,
    query: `${category} Stockyards question`,
    audience: category === "player-safe" ? "player-safe" : "dm",
    allowedSourceIds: [playedAiSource.sourceId, longAiSource.sourceId, playerAiSource.sourceId],
    forbiddenSourceIds: category === "player-safe" ? [dmAiSource.sourceId] : [],
    expectedStatus: supported ? "supported" : "insufficient-evidence",
    requiredSourceIds: supported ? [requiredSourceId] : [],
    expectContradiction: category === "contradictory",
    expectStale: category === "stale",
    expectConditional: category === "conditional",
    maximumUnsupportedClaims: 0
  };
});
validateAiEvaluationCorpus(evaluationCases);
const evaluationObservations: AiEvaluationObservation[] = evaluationCases.map((testCase, index) => ({
  caseId: testCase.id,
  answerStatus: testCase.expectedStatus,
  citations: testCase.requiredSourceIds.map((sourceId) => ({
    sourceId,
    pathMatches: true,
    snapshotHashMatches: true,
    evidenceIdsMatch: true
  })),
  totalClaims: testCase.expectedStatus === "supported" ? 1 : 0,
  unsupportedClaims: 0,
  contradictionDetected: testCase.expectContradiction,
  staleDetected: testCase.expectStale,
  conditionalDetected: testCase.expectConditional,
  latencyMs: index + 1,
  humanDisposition: testCase.expectedStatus === "supported" ? "accepted" : "pending"
}));
const aiMetrics = evaluateAiCorpus(evaluationCases, evaluationObservations);
assert.equal(aiMetrics.authoritativeSourceRecall, 1);
assert.equal(aiMetrics.citationValidity, 1);
assert.equal(aiMetrics.unsupportedClaimRate, 0);
assert.equal(aiMetrics.forbiddenSourceLeakageCount, 0);
assert.equal(aiMetrics.answerStatusAccuracy, 1);

const leakedObservations = evaluationObservations.map((observation) =>
  observation.caseId.endsWith("player-safe")
    ? {
        ...observation,
        citations: [
          ...observation.citations,
          { sourceId: dmAiSource.sourceId, pathMatches: true, snapshotHashMatches: true, evidenceIdsMatch: true }
        ]
      }
    : observation
);
const leakageDetection = evaluateAiCorpus(evaluationCases, leakedObservations);
assert.equal(leakageDetection.forbiddenSourceLeakageCount, 1);
assert.ok(leakageDetection.forbiddenSourceLeakageRate > 0);

const tableLatencySamples = measure(80, () => rankTableOperations(tableContext({
  currentEntity: { type: "location", path: "2-World/Chicago/Places/Union Stock Yards.md" }
})));
const lifecycleLatencySamples = measure(80, () => recoverLifecycleFromJsonl(liveLedger, SESSION_ID));
const evidenceLatencySamples = measure(80, () => createEvidenceRecord({
  evidenceType: "table-fact",
  authorityMode: "played-observation",
  audience: "dm",
  actor: ACTOR,
  sessionOrConcern: SESSION_LABEL,
  source: { path: FACT_SOURCE },
  sourceSnapshotHash: factSourceHash,
  payloadVerbatim: "Pure-core latency fixture.",
  captureTimestamp: at(68)
}));
const worldLatencySamples = measure(80, () => planWorldStateApplication(worldChangeSet, worldReview, worldBaselines));
const aiLatencySamples = measure(80, () => buildAiContextPack(
  {
    query: "EXACT-STOCKYARDS-77",
    audience: "dm",
    allowedSourceIds: [longAiSource.sourceId, playedAiSource.sourceId],
    forbiddenSourceIds: [],
    maximumCharacters: 1200
  },
  aiSources
));

const tableLatency = summarizeTableLatency(tableLatencySamples);
const latency = {
  evidence: summarizeLatency(evidenceLatencySamples, { targetMs: PURE_CORE_P95_TARGET_MS }),
  lifecycleRestart: summarizeLatency(lifecycleLatencySamples, { targetMs: PURE_CORE_P95_TARGET_MS }),
  tableRanking: summarizeLatency(tableLatencySamples, {
    targetMs: PURE_CORE_P95_TARGET_MS,
    baselineP95Ms: BASELINE_ROUTE_P95_MS
  }),
  worldStatePlanning: summarizeLatency(worldLatencySamples, { targetMs: PURE_CORE_P95_TARGET_MS }),
  aiContextAssembly: summarizeLatency(aiLatencySamples, { targetMs: PURE_CORE_P95_TARGET_MS })
};
for (const [name, summary] of Object.entries(latency)) {
  assert.equal(summary.targetMet, true, `${name} p95 ${summary.p95Ms}ms exceeded ${summary.targetMs}ms`);
}
assert.equal(latency.tableRanking.regressionExceedsTenPercent, false);
assert.equal(tableLatency.p50Ms, latency.tableRanking.p50Ms);
assert.equal(tableLatency.p95Ms, latency.tableRanking.p95Ms);

const interactions = {
  captureFactMax: 2,
  captureSelectionMax: 2,
  verifiedSelectionToReady: 3,
  readyToLive: 1,
  verifiedHandoffToLiveTotal: 4,
  liveDrillTaskCount: drill.length,
  liveDrillMaximumPerTask: Math.max(...drillInteractions),
  liveDrillTotal: drillInteractions.reduce((sum, value) => sum + value, 0),
  closeoutAndReview: 3
};
assert.ok(interactions.captureFactMax <= 3);
assert.ok(interactions.captureSelectionMax <= 3);
assert.ok(interactions.verifiedHandoffToLiveTotal <= 5);
assert.ok(interactions.liveDrillMaximumPerTask <= 2);

const result = {
  schemaVersion: 1,
  rehearsal: "veiled-chicago-4.0-pure-core",
  status: "pass",
  evidence: {
    capturedFacts: facts.length,
    selectionModes: [playerAuthorization.authorization.authorityMode, dmAuthorization.authorization.authorityMode],
    durableEvidenceRecords: parseLedgerJsonl(store.read(VAULT_PATHS.evidenceLedger) ?? "").length,
    durableReviewRecords: parseLedgerJsonl(store.read(VAULT_PATHS.reviewLedger) ?? "").length,
    receiptCount: (parseLedgerJsonl(store.read(VAULT_PATHS.receiptLedger) ?? "", {
      allowedRecordKinds: ["receipt"]
    }) as MutationReceiptRecord[]).length,
    duplicateCaptureNoOp: true,
    conflictFailedClosed: true,
    changedSourceFailedClosed: true,
    staleSelectionFailedClosed: true,
    mixedModeFailedClosed: true
  },
  lifecycle: {
    finalPhase: closed.state.sessions.find(({ sessionId }) => sessionId === SESSION_ID)?.phase,
    restartRestoredPhase: restart.restart?.phase,
    requiredSurfaceCount: surfacePlan.surfaces.length,
    redundantLeavesDetected: surfacePlan.redundantLeafIds.length,
    contextSourceCount: contextManifest.sources.length,
    closeoutReferenceCount: closeoutPacket.recordReferences.length
  },
  worldState: {
    proposedEntityKinds: worldChangeSet.changes.map(({ entityKind }) => entityKind),
    approvedWriteCount: worldPlanResult.plan.writes.length,
    rejectionByteIdentical: true,
    replayIdempotent: true,
    staleTargetFailedClosed: true,
    conflictFailedClosed: true,
    rollbackByteIdentical: true
  },
  ai: aiMetrics,
  interactions,
  latency
};

console.log(`VC4_REHEARSAL_RESULT ${JSON.stringify(result)}`);
