import assert from "node:assert/strict";

import {
  buildCloseoutPacket,
  buildContextManifest,
  buildRequiredSurfacePlan,
  createLifecycleEvent,
  isLegalSessionTransition,
  LEGAL_SESSION_TRANSITIONS,
  LIFECYCLE_GENESIS_HASH,
  latencyPercentile,
  latestPauseCheckpoint,
  parseLifecycleJsonl,
  p50,
  p95,
  recoverLifecycleFromJsonl,
  REQUIRED_SURFACE_ROLES,
  serializeLifecycleEvents,
  SESSION_PHASES,
  summarizeLatency,
  transitionSession,
  validateLifecycleEvents,
  type LifecycleEvent,
  type LifecycleTransitionRequest,
  type RequiredSurfaceInput,
  type SelectionAuthorization,
  type SelectionAuthorityMode,
  type SessionPhase
} from "../src/session-lifecycle";

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);
const HASH_C = "c".repeat(64);

function timestamp(index: number): string {
  return new Date(Date.UTC(2026, 7, 31, 12, 0, index)).toISOString();
}

function selection(
  sessionId: string,
  authorityMode: SelectionAuthorityMode = "player-declaration",
  overrides: Partial<SelectionAuthorization> = {}
): SelectionAuthorization {
  return {
    reviewId: `review-${sessionId}`,
    sessionId,
    authorityMode,
    reviewStatus: "approved",
    isFresh: true,
    approvedSelectionCount: 1,
    conflictCount: 0,
    sourceOriginVerified: true,
    sourceSnapshotHash: HASH_A,
    currentSourceHash: HASH_A,
    ...overrides
  };
}

function transitionRequest(sessionId: string, to: SessionPhase, index: number): LifecycleTransitionRequest {
  return {
    sessionId,
    to,
    actor: "DM",
    timestamp: timestamp(index),
    sourceHashes: { "1-Campaign/Current State.md": HASH_B },
    ...(to === "selected" ? { selection: selection(sessionId) } : {})
  };
}

const PATH_TO_PHASE: Readonly<Record<SessionPhase, readonly SessionPhase[]>> = {
  idle: [],
  selected: ["selected"],
  preflight: ["selected", "preflight"],
  ready: ["selected", "preflight", "ready"],
  live: ["selected", "preflight", "ready", "live"],
  paused: ["selected", "preflight", "ready", "live", "paused"],
  closeout: ["selected", "preflight", "ready", "live", "closeout"],
  reviewed: ["selected", "preflight", "ready", "live", "closeout", "reviewed"],
  closed: ["selected", "preflight", "ready", "live", "closeout", "reviewed", "closed"]
};

function eventsAt(phase: SessionPhase, sessionId = "session-9"): readonly LifecycleEvent[] {
  let events: readonly LifecycleEvent[] = [];
  PATH_TO_PHASE[phase].forEach((to, index) => {
    const result = transitionSession(events, transitionRequest(sessionId, to, index));
    assert.equal(result.ok, true);
    assert.equal(result.status, "applied");
    if (result.status !== "applied") throw new Error(`Could not build ${phase} fixture.`);
    events = result.state.events;
  });
  return events;
}

assert.deepEqual(SESSION_PHASES, [
  "idle",
  "selected",
  "preflight",
  "ready",
  "live",
  "paused",
  "closeout",
  "reviewed",
  "closed"
]);
assert.deepEqual(LEGAL_SESSION_TRANSITIONS, {
  idle: ["selected"],
  selected: ["preflight"],
  preflight: ["ready"],
  ready: ["live"],
  live: ["paused", "closeout"],
  paused: ["live", "closeout"],
  closeout: ["reviewed"],
  reviewed: ["closed"],
  closed: []
});

let exercisedLegalTransitions = 0;
let exercisedIllegalTransitions = 0;
for (const from of SESSION_PHASES) {
  for (const to of SESSION_PHASES) {
    const result = transitionSession(eventsAt(from), transitionRequest("session-9", to, 30));
    if (to === from) {
      assert.equal(result.status, "unchanged", `${from} -> ${to} must be idempotent`);
      assert.equal(result.appended, false);
      assert.equal(result.event, null);
    } else if (LEGAL_SESSION_TRANSITIONS[from].includes(to)) {
      exercisedLegalTransitions += 1;
      assert.equal(isLegalSessionTransition(from, to), true);
      assert.equal(result.status, "applied", `${from} -> ${to} must be legal`);
      assert.equal(result.appended, true);
    } else {
      exercisedIllegalTransitions += 1;
      assert.equal(isLegalSessionTransition(from, to), false);
      assert.equal(result.status, "blocked", `${from} -> ${to} must fail closed`);
      assert.equal(result.appended, false);
      assert.equal(result.event, null);
      if (result.status === "blocked") assert.equal(result.code, "illegal-transition");
    }
  }
}
assert.equal(exercisedLegalTransitions, 10);
assert.equal(exercisedIllegalTransitions, 62);

const selected = transitionSession([], transitionRequest("session-9", "selected", 0));
assert.equal(selected.status, "applied");
if (selected.status !== "applied") throw new Error("Selection fixture failed.");
assert.equal(selected.event.selectionReviewId, "review-session-9");
assert.equal(selected.event.sourceHashes["selection:review-session-9"], HASH_A);
assert.match(selected.event.id, /^vc4-lifecycle-[0-9a-f]{24}$/);
assert.match(selected.event.receiptId, /^vc4-receipt-[0-9a-f]{24}$/);
assert.match(selected.event.eventHash, /^[0-9a-f]{64}$/);
assert.equal(selected.event.previousEventHash, LIFECYCLE_GENESIS_HASH);

const repeatedSelected = transitionSession(selected.state.events, transitionRequest("session-9", "selected", 1));
assert.equal(repeatedSelected.status, "unchanged");
assert.equal(repeatedSelected.state.events.length, 1);
assert.equal(repeatedSelected.state.headHash, selected.state.headHash);

const checkpointPath = "1-Campaign/Sessions/Session 9/Session 9 Table Log.md";
const checkpoint = { roomPath: "1-Campaign/Sessions/Session 9", sourcePath: checkpointPath, sourceHash: HASH_C, situation: "  Exact situation\n\tstill unresolved  ", openQuestions: "Which door? No choice yet." };
const pauseRequest = { ...transitionRequest("session-9", "paused", 10), sourceHashes: { [checkpointPath]: HASH_C }, checkpoint };
const checkpointPause = transitionSession(eventsAt("live"), pauseRequest);
assert.equal(checkpointPause.status, "applied");
if (checkpointPause.status !== "applied") throw new Error("Checkpoint fixture failed");
const restartCheckpoint = recoverLifecycleFromJsonl(serializeLifecycleEvents(checkpointPause.state.events), "session-9");
assert.equal(restartCheckpoint.ok, true);
if (!restartCheckpoint.ok) throw new Error("Checkpoint restart failed");
assert.equal(restartCheckpoint.restart?.phase, "paused");
assert.deepEqual(latestPauseCheckpoint(restartCheckpoint.state.events, "session-9")?.checkpoint, checkpoint);
assert.equal(latestPauseCheckpoint(restartCheckpoint.state.events, "session-10"), null);
assert.equal(recoverLifecycleFromJsonl(serializeLifecycleEvents(checkpointPause.state.events), "session-10").ok, false);
assert.equal(transitionSession(checkpointPause.state.events, pauseRequest).status, "unchanged");
const resumeCheckpoint = transitionSession(restartCheckpoint.state.events, transitionRequest("session-9", "live", 11));
assert.equal(resumeCheckpoint.status, "applied");
if (resumeCheckpoint.status !== "applied") throw new Error("Checkpoint resume failed");
assert.equal(transitionSession(resumeCheckpoint.state.events, transitionRequest("session-9", "live", 12)).status, "unchanged");
assert.equal(resumeCheckpoint.event.checkpoint, undefined, "Resume does not create a second checkpoint or resolve its questions");
assert.deepEqual(latestPauseCheckpoint(resumeCheckpoint.state.events, "session-9")?.checkpoint, checkpoint);
assert.equal(parseLifecycleJsonl(serializeLifecycleEvents(checkpointPause.state.events).replace("Which door?", "Already resolved.")).ok, false, "Tampered checkpoint invalidates the content hash");
for (const bad of [
  { ...checkpoint, sourceHash: HASH_A },
  { ...checkpoint, sourcePath: "1-Campaign/Sessions/Session 10/Session 10 Table Log.md" },
  { ...checkpoint, sourcePath: `${checkpoint.roomPath}/../other.md` },
  { ...checkpoint, situation: "x".repeat(4097) },
  { ...checkpoint, situation: "", openQuestions: "" },
  { ...checkpoint, fictionalTime: "tomorrow" }
]) assert.equal(transitionSession(eventsAt("live"), { ...pauseRequest, checkpoint: bad }).status, "blocked");
assert.equal(transitionSession(eventsAt("ready"), { ...pauseRequest, to: "live" }).status, "blocked");
const laterPause = transitionSession(resumeCheckpoint.state.events, { ...pauseRequest, checkpoint: undefined });
assert.equal(laterPause.status, "applied");
if (laterPause.status !== "applied") throw new Error("Later pause failed");
assert.equal(latestPauseCheckpoint(laterPause.state.events, "session-9")?.checkpoint, undefined, "A later pause without context cannot resurrect an older scene");

const dmHandoff = transitionSession(
  [],
  {
    ...transitionRequest("session-10", "selected", 0),
    selection: selection("session-10", "dm-selection-live-handoff")
  }
);
assert.equal(dmHandoff.status, "applied");

const missingSelection = transitionSession([], {
  ...transitionRequest("session-9", "selected", 0),
  selection: undefined
});
assert.equal(missingSelection.status, "blocked");
if (missingSelection.status === "blocked") assert.equal(missingSelection.code, "selection-missing");

const staleSelection = transitionSession([], {
  ...transitionRequest("session-9", "selected", 0),
  selection: selection("session-9", "player-declaration", { isFresh: false })
});
assert.equal(staleSelection.status, "blocked");
if (staleSelection.status === "blocked") assert.equal(staleSelection.code, "selection-stale");

const duplicatedSelection = transitionSession([], {
  ...transitionRequest("session-9", "selected", 0),
  selection: selection("session-9", "player-declaration", { approvedSelectionCount: 2 })
});
assert.equal(duplicatedSelection.status, "blocked");
if (duplicatedSelection.status === "blocked") assert.equal(duplicatedSelection.code, "selection-conflict");

const conflictedSelection = transitionSession([], {
  ...transitionRequest("session-9", "selected", 0),
  selection: selection("session-9", "player-declaration", { conflictCount: 1 })
});
assert.equal(conflictedSelection.status, "blocked");
if (conflictedSelection.status === "blocked") assert.equal(conflictedSelection.code, "selection-conflict");

const changedSelection = transitionSession([], {
  ...transitionRequest("session-9", "selected", 0),
  selection: selection("session-9", "player-declaration", { currentSourceHash: HASH_B })
});
assert.equal(changedSelection.status, "blocked");
if (changedSelection.status === "blocked") assert.equal(changedSelection.code, "selection-source-changed");

const conflictingTransitionSnapshot = transitionSession([], {
  ...transitionRequest("session-9", "selected", 0),
  sourceHashes: { "selection:review-session-9": HASH_B },
  selection: selection("session-9")
});
assert.equal(conflictingTransitionSnapshot.status, "blocked");
if (conflictingTransitionSnapshot.status === "blocked") {
  assert.equal(conflictingTransitionSnapshot.code, "selection-source-changed");
}

const spoofedSelection = transitionSession([], {
  ...transitionRequest("session-9", "selected", 0),
  selection: selection("session-9", "player-declaration", { sourceOriginVerified: false })
});
assert.equal(spoofedSelection.status, "blocked");
if (spoofedSelection.status === "blocked") assert.equal(spoofedSelection.code, "selection-origin-unverified");

const splitTransition = transitionSession(
  selected.state.events,
  {
    ...transitionRequest("session-10", "selected", 2),
    selection: selection("session-10")
  }
);
assert.equal(splitTransition.status, "blocked");
if (splitTransition.status === "blocked") assert.equal(splitTransition.code, "split-active-sessions");

const deterministicEventInput = {
  sessionId: "session-9",
  from: "idle" as const,
  to: "selected" as const,
  selectionReviewId: "review-session-9",
  sourceHashes: { z: HASH_C, a: HASH_A },
  actor: "DM",
  timestamp: timestamp(0),
  previousEventHash: LIFECYCLE_GENESIS_HASH
};
const deterministicEventA = createLifecycleEvent(deterministicEventInput);
const deterministicEventB = createLifecycleEvent({
  ...deterministicEventInput,
  sourceHashes: { a: HASH_A, z: HASH_C }
});
assert.deepEqual(deterministicEventA, deterministicEventB);
const laterObservation = createLifecycleEvent({ ...deterministicEventInput, timestamp: timestamp(1) });
assert.equal(laterObservation.id, deterministicEventA.id);
assert.notEqual(laterObservation.eventHash, deterministicEventA.eventHash);

const liveEvents = eventsAt("live");
const liveJsonl = serializeLifecycleEvents(liveEvents);
assert.equal(liveJsonl.endsWith("\n"), true);
const parsedLive = parseLifecycleJsonl(liveJsonl);
assert.equal(parsedLive.ok, true);
if (!parsedLive.ok) throw new Error("Expected the live lifecycle ledger to parse.");
assert.equal(parsedLive.state.events.length, 4);
assert.equal(parsedLive.state.activeSession?.sessionId, "session-9");
assert.equal(parsedLive.state.activeSession?.phase, "live");
assert.equal(serializeLifecycleEvents(parsedLive.state.events), liveJsonl);

const restartedLive = recoverLifecycleFromJsonl(liveJsonl, "session-9");
assert.equal(restartedLive.ok, true);
if (!restartedLive.ok) throw new Error("Expected the live lifecycle ledger to recover.");
assert.equal(restartedLive.restart?.phase, "live");
assert.equal(restartedLive.restart?.lastEventHash, liveEvents.at(-1)?.eventHash);

const mismatchedRoom = recoverLifecycleFromJsonl(liveJsonl, "session-10");
assert.equal(mismatchedRoom.ok, false);
if (!mismatchedRoom.ok) {
  assert.equal(mismatchedRoom.code, "active-room-mismatch");
  assert.equal(mismatchedRoom.canMutate, false);
}
const absentRoom = recoverLifecycleFromJsonl(liveJsonl, null);
assert.equal(absentRoom.ok, false);
if (!absentRoom.ok) assert.equal(absentRoom.code, "active-room-mismatch");

const closedJsonl = serializeLifecycleEvents(eventsAt("closed"));
const restartedClosed = recoverLifecycleFromJsonl(closedJsonl, null);
assert.equal(restartedClosed.ok, true);
if (restartedClosed.ok) assert.equal(restartedClosed.restart, null);

const unterminated = parseLifecycleJsonl(liveJsonl.trimEnd());
assert.equal(unterminated.ok, false);
if (!unterminated.ok) assert.equal(unterminated.code, "unterminated-jsonl");
const malformed = parseLifecycleJsonl("{not-json}\n");
assert.equal(malformed.ok, false);
if (!malformed.ok) assert.equal(malformed.code, "malformed-jsonl");
const blankRecord = parseLifecycleJsonl(`${liveJsonl}\n`);
assert.equal(blankRecord.ok, false);
if (!blankRecord.ok) assert.equal(blankRecord.code, "malformed-jsonl");

const validFirst = selected.event;
const wrongHeadSecond = createLifecycleEvent({
  sessionId: "session-9",
  from: "selected",
  to: "preflight",
  selectionReviewId: "review-session-9",
  actor: "DM",
  timestamp: timestamp(2),
  previousEventHash: HASH_C
});
const brokenChain = validateLifecycleEvents([validFirst, wrongHeadSecond]);
assert.equal(brokenChain.ok, false);
if (!brokenChain.ok) {
  assert.equal(brokenChain.code, "broken-chain");
  assert.equal(brokenChain.canMutate, false);
  assert.equal(brokenChain.line, 2);
}

const session10First = createLifecycleEvent({
  sessionId: "session-10",
  from: "idle",
  to: "selected",
  selectionReviewId: "review-session-10",
  actor: "DM",
  timestamp: timestamp(2),
  previousEventHash: validFirst.eventHash
});
const splitLedger = validateLifecycleEvents([validFirst, session10First]);
assert.equal(splitLedger.ok, false);
if (!splitLedger.ok) {
  assert.equal(splitLedger.code, "split-active-sessions");
  assert.equal(splitLedger.canMutate, false);
}

const baseRequirements: RequiredSurfaceInput[] = REQUIRED_SURFACE_ROLES.map((role) => ({
  role,
  targetPath: `1-Campaign/Sessions/Session 9/${role}.md`
}));
baseRequirements[0] = {
  role: "run",
  targetPath: "1-Campaign/Sessions/Session 9/shared-live.md",
  preferredLeafId: "leaf-b"
};
baseRequirements[1] = {
  role: "quick-sheet",
  targetPath: "1-Campaign/Sessions/Session 9/shared-live.md",
  preferredLeafId: "leaf-b"
};
const surfacePlan = buildRequiredSurfacePlan({
  sessionId: "session-9",
  requirements: [...baseRequirements, baseRequirements[0]!],
  existingLeaves: [
    { leafId: "leaf-b", targetPath: "1-Campaign/Sessions/Session 9/shared-live.md" },
    { leafId: "leaf-a", targetPath: "1-Campaign/Sessions/Session 9/shared-live.md" },
    { leafId: "leaf-map", targetPath: "1-Campaign/Sessions/Session 9/maps.md" }
  ]
});
assert.equal(surfacePlan.surfaces.length, 6);
assert.deepEqual(surfacePlan.surfaces[0], {
  roles: ["run", "quick-sheet"],
  targetPath: "1-Campaign/Sessions/Session 9/shared-live.md",
  action: "reuse",
  leafId: "leaf-b"
});
assert.deepEqual(surfacePlan.redundantLeafIds, ["leaf-a"]);
assert.equal(surfacePlan.surfaces.find((surface) => surface.roles.includes("maps"))?.leafId, "leaf-map");
assert.equal(new Set(surfacePlan.surfaces.map((surface) => surface.targetPath)).size, surfacePlan.surfaces.length);
assert.equal(
  new Set(surfacePlan.surfaces.flatMap((surface) => surface.leafId ? [surface.leafId] : [])).size,
  surfacePlan.surfaces.filter((surface) => surface.leafId).length
);

const reorderedSurfacePlan = buildRequiredSurfacePlan({
  sessionId: "session-9",
  requirements: [...baseRequirements].reverse(),
  existingLeaves: [
    { leafId: "leaf-map", targetPath: "1-Campaign/Sessions/Session 9/maps.md" },
    { leafId: "leaf-a", targetPath: "1-Campaign/Sessions/Session 9/shared-live.md" },
    { leafId: "leaf-b", targetPath: "1-Campaign/Sessions/Session 9/shared-live.md" }
  ]
});
assert.deepEqual(reorderedSurfacePlan, surfacePlan);
assert.throws(
  () => buildRequiredSurfacePlan({ sessionId: "session-9", requirements: baseRequirements.slice(0, -1) }),
  /missing: operations/
);
assert.throws(
  () =>
    buildRequiredSurfacePlan({
      sessionId: "session-9",
      requirements: [...baseRequirements, { role: "maps", targetPath: "2-World/Other Map.md" }]
    }),
  /conflicting targets/
);
assert.throws(
  () =>
    buildRequiredSurfacePlan({
      sessionId: "session-9",
      requirements: baseRequirements,
      existingLeaves: [
        { leafId: "leaf-a", targetPath: "1-Campaign/A.md" },
        { leafId: "leaf-a", targetPath: "1-Campaign/B.md" }
      ]
    }),
  /conflicting targets/
);

const generation = {
  generator: { id: "vc-control-plane", version: "4.0.0" },
  generatedAt: "2026-08-31T18:00:00.000Z",
  reviewOwner: "DM",
  retentionClassification: "session-operational",
  cleanupPolicy: "Retain through reviewed closeout; remove only through a reviewed cleanup manifest."
};
const contextSources = [
  {
    path: "1-Campaign/Current State.md",
    heading: "Next Session",
    authorityLayer: 3 as const,
    sourceHash: HASH_B,
    modifiedTimeMs: 1_725_000_000_000,
    audience: "dm" as const,
    canonStatus: "canonical" as const,
    lifecycleClassification: "current" as const,
    whyIncluded: "Provides the reviewed current-state baseline."
  },
  {
    path: "1-Campaign/Sessions/Session 8/Session 8 Journal.md",
    blockId: "played-handoff",
    authorityLayer: 1 as const,
    sourceHash: HASH_A,
    modifiedTimeMs: 1_724_000_000_000,
    audience: "both" as const,
    canonStatus: "canonical" as const,
    lifecycleClassification: "played" as const,
    whyIncluded: "Provides the latest played handoff."
  }
];
const contextManifest = buildContextManifest({
  sessionId: "session-9",
  selectionReviewId: "review-session-9",
  lifecycleState: "preflight",
  sources: contextSources,
  generation
});
const reorderedContextManifest = buildContextManifest({
  sessionId: "session-9",
  selectionReviewId: "review-session-9",
  lifecycleState: "preflight",
  sources: [contextSources[1]!, contextSources[0]!, contextSources[1]!],
  generation
});
assert.deepEqual(reorderedContextManifest, contextManifest);
assert.equal(contextManifest.sources[0]?.authorityLayer, 1);
assert.equal(contextManifest.audience, "dm");
assert.equal(contextManifest.canonStatus, "conditional");
assert.equal(contextManifest.provenance.sourceIds.length, 2);
assert.match(contextManifest.deterministicFilename, /^context-manifest-session-9-[0-9a-f]{24}\.json$/);
assert.throws(
  () =>
    buildContextManifest({
      sessionId: "session-9",
      selectionReviewId: "review-session-9",
      lifecycleState: "preflight",
      sources: [contextSources[0]!, { ...contextSources[0]!, sourceHash: HASH_C }],
      generation
    }),
  /conflicting snapshots or metadata/
);

const closeoutReferences = [
  { kind: "open-question" as const, recordId: "question-2", sourceHash: HASH_B },
  { kind: "evidence" as const, recordId: "evidence-1", sourceHash: HASH_A }
];
const closeoutPacket = buildCloseoutPacket({
  sessionId: "session-9",
  lifecycleHeadHash: liveEvents.at(-1)!.eventHash,
  contextManifestId: contextManifest.id,
  contextManifestHash: HASH_C,
  recordReferences: closeoutReferences,
  generation
});
const reorderedCloseoutPacket = buildCloseoutPacket({
  sessionId: "session-9",
  lifecycleHeadHash: liveEvents.at(-1)!.eventHash,
  contextManifestId: contextManifest.id,
  contextManifestHash: HASH_C,
  recordReferences: [closeoutReferences[1]!, closeoutReferences[0]!, closeoutReferences[1]!],
  generation
});
assert.deepEqual(reorderedCloseoutPacket, closeoutPacket);
assert.equal(closeoutPacket.lifecycleState, "closeout");
assert.equal(closeoutPacket.canonStatus, "proposed");
assert.equal(closeoutPacket.disposition, "proposal-only");
assert.equal(closeoutPacket.reviewStatus, "pending");
assert.match(closeoutPacket.deterministicFilename, /^closeout-session-9-[0-9a-f]{24}\.json$/);
assert.throws(
  () =>
    buildCloseoutPacket({
      sessionId: "session-9",
      lifecycleHeadHash: liveEvents.at(-1)!.eventHash,
      contextManifestId: contextManifest.id,
      contextManifestHash: HASH_C,
      recordReferences: [closeoutReferences[1]!, { ...closeoutReferences[1]!, sourceHash: HASH_B }],
      generation
    }),
  /conflicting source hashes/
);

const latencySamples = Array.from({ length: 20 }, (_value, index) => index + 1);
assert.equal(latencyPercentile(latencySamples, 0), 1);
assert.equal(p50(latencySamples), 10);
assert.equal(p95(latencySamples), 19);
assert.equal(p50([]), null);
assert.deepEqual(summarizeLatency([], { targetMs: 150 }), {
  count: 0,
  minimumMs: null,
  maximumMs: null,
  meanMs: null,
  p50Ms: null,
  p95Ms: null,
  targetMs: 150,
  targetMet: null,
  baselineP95Ms: null,
  regressionPercent: null,
  regressionExceedsTenPercent: null
});
assert.deepEqual(summarizeLatency(latencySamples, { targetMs: 18, baselineP95Ms: 17 }), {
  count: 20,
  minimumMs: 1,
  maximumMs: 20,
  meanMs: 10.5,
  p50Ms: 10,
  p95Ms: 19,
  targetMs: 18,
  targetMet: false,
  baselineP95Ms: 17,
  regressionPercent: 11.765,
  regressionExceedsTenPercent: true
});
assert.throws(() => latencyPercentile([1], 101), /between 0 and 100/);
assert.throws(() => p95([1, -1]), /non-negative/);
assert.throws(() => summarizeLatency([1], { baselineP95Ms: 0 }), /greater than zero/);
