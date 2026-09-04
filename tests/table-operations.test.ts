import assert from "node:assert/strict";

import {
  assertReceiptCardinality,
  OPTIONAL_TABLE_CAPABILITIES,
  rankTableOperations,
  summarizeTableLatency,
  TABLE_ACTION_DEFINITIONS,
  TABLE_ACTION_IDS,
  validateTableActionDefinitions,
  type OptionalCapabilityState,
  type OptionalTableCapability,
  type TableActionId,
  type TableOperationContext
} from "../src/table-operations";

const availableCapability: OptionalCapabilityState = { enabled: true, availability: "available" };

function allCapabilities(
  overrides: Partial<Record<OptionalTableCapability, OptionalCapabilityState>> = {}
): Record<OptionalTableCapability, OptionalCapabilityState> {
  return {
    "map-viewer": availableCapability,
    "encounter-tracker": availableCapability,
    "dice-roller": availableCapability,
    "audio-queue": availableCapability,
    "player-handoff": availableCapability,
    ...overrides
  };
}

function context(overrides: Partial<TableOperationContext> = {}): TableOperationContext {
  return {
    phase: "live",
    activeSessionId: "session-9",
    activeRoomPath: "1-Campaign/Sessions/Session 9",
    currentEntity: null,
    capabilities: allCapabilities(),
    ...overrides
  };
}

function action(contextValue: TableOperationContext, id: TableActionId) {
  const result = rankTableOperations(contextValue).find((candidate) => candidate.id === id);
  assert.ok(result, `Expected ${id} in the ranked table actions.`);
  return result;
}

validateTableActionDefinitions();
assert.deepEqual(
  [...TABLE_ACTION_DEFINITIONS.map((definition) => definition.id)].sort(),
  [...TABLE_ACTION_IDS].sort()
);
assert.equal(new Set(TABLE_ACTION_DEFINITIONS.map((definition) => definition.keyboardLabel)).size, TABLE_ACTION_IDS.length);
for (const definition of TABLE_ACTION_DEFINITIONS) {
  assert.ok(definition.title.trim().length > 0);
  assert.ok(definition.keyboardLabel.startsWith("Table: "));
  assert.ok(definition.description.trim().length > 0);
  assert.equal(definition.receiptExpectation, definition.mutates ? "exactly-one" : "none");
}
assert.throws(
  () =>
    validateTableActionDefinitions([
      ...TABLE_ACTION_DEFINITIONS.slice(0, -1),
      { ...TABLE_ACTION_DEFINITIONS[0]!, id: "capture-table-fact" }
    ]),
  /Duplicate table action ID/
);

const npcPreflight = context({
  phase: "preflight",
  currentEntity: { type: "npc", path: "2-World/People/Dana Park.md" }
});
const npcRoute = action(npcPreflight, "open-npc");
assert.equal(npcRoute.state, "available");
assert.equal(npcRoute.deliberateInteractions, 1);
assert.equal(npcRoute.steps[0]?.targetPath, "2-World/People/Dana Park.md");
assert.ok(npcRoute.score > action(npcPreflight, "open-location").score);
assert.ok(npcRoute.score > action(context({ phase: "idle", currentEntity: npcPreflight.currentEntity }), "open-npc").score - 1);

const encounterReady = context({
  phase: "ready",
  currentEntity: { type: "encounter", path: "1-Campaign/Sessions/Session 9/Encounters/Stockyards.md" }
});
const startEncounter = action(encounterReady, "start-encounter");
assert.equal(startEncounter.state, "available");
assert.equal(startEncounter.deliberateInteractions, 1);
assert.ok(startEncounter.score > action(encounterReady, "capture-table-fact").score);
assert.match(action(context({ ...encounterReady, phase: "paused" }), "start-encounter").reason, /Resume the active session/);

const noRoom = context({ activeRoomPath: null });
const blockedFact = action(noRoom, "capture-table-fact");
assert.equal(blockedFact.state, "blocked");
assert.equal(blockedFact.executionMode, "none");
assert.match(blockedFact.reason, /Set Active Session Room/);
const failureRoute = action(noRoom, "report-integration-failure");
assert.equal(failureRoute.state, "available");
assert.ok(failureRoute.score > blockedFact.score);

const disabledAudio = action(
  context({ capabilities: allCapabilities({ "audio-queue": { enabled: false, availability: "unavailable" } }) }),
  "queue-audio"
);
assert.equal(disabledAudio.state, "blocked");
assert.match(disabledAudio.reason, /disabled in Control Plane settings/);

const mapFallback = action(
  context({
    currentEntity: { type: "map", path: "2-World/Maps/Stockyards.md" },
    capabilities: allCapabilities({
      "map-viewer": { enabled: true, availability: "unavailable", diagnostic: "Local map server did not answer." }
    })
  }),
  "open-map"
);
assert.equal(mapFallback.state, "degraded");
assert.equal(mapFallback.executionMode, "explicit-fallback");
assert.match(mapFallback.reason, /native note fallback/);
assert.equal(mapFallback.steps[0]?.id, "open-map-note");
assert.equal(mapFallback.steps[0]?.targetPath, "2-World/Maps/Stockyards.md");

const unavailableRoll = action(
  context({ capabilities: allCapabilities({ "dice-roller": { enabled: true, availability: "unavailable" } }) }),
  "roll"
);
assert.equal(unavailableRoll.state, "blocked");
assert.match(unavailableRoll.reason, /no success will be recorded/i);

const missingCapabilityContext = context({ capabilities: {} });
for (const capabilityId of OPTIONAL_TABLE_CAPABILITIES) {
  const definition = TABLE_ACTION_DEFINITIONS.find((candidate) => candidate.optionalCapability === capabilityId);
  assert.ok(definition);
  assert.equal(action(missingCapabilityContext, definition.id).state, "blocked");
  assert.match(action(missingCapabilityContext, definition.id).reason, /no health record/i);
}

const unreviewedHandout = action(
  context({ currentEntity: { type: "handout", path: "1-Campaign/DM/Handouts/Unreviewed.md", reviewState: "unreviewed" } }),
  "reveal-reviewed-handout"
);
assert.equal(unreviewedHandout.state, "blocked");
assert.match(unreviewedHandout.reason, /not reviewed/);

const reviewedHandout = action(
  context({ currentEntity: { type: "handout", path: "1-Campaign/Player/Handouts/Reviewed.md", reviewState: "reviewed" } }),
  "reveal-reviewed-handout"
);
assert.equal(reviewedHandout.state, "available");
assert.equal(reviewedHandout.deliberateInteractions, 1);

const leadPlan = action(
  context({ currentEntity: { type: "lead", path: "1-Campaign/DM/Current Leads.md" } }),
  "inspect-current-leads"
);
assert.equal(leadPlan.steps.length, 1);
assert.equal(leadPlan.steps[0]?.id, "open-current-leads");
assert.doesNotMatch(leadPlan.description, /choose campaign direction/i);

const deterministicContext = context({
  phase: "live",
  currentEntity: { type: "location", path: "2-World/Places/Union Stock Yards.md" }
});
assert.deepEqual(rankTableOperations(deterministicContext), rankTableOperations(deterministicContext));
for (const plan of rankTableOperations(deterministicContext)) {
  assert.ok(plan.deliberateInteractions === 1 || plan.deliberateInteractions === 2);
  assert.equal(plan.steps.length, plan.deliberateInteractions);
  assert.ok(plan.reason.trim().length > 0);
  assert.ok(plan.steps.every((step) => step.label.trim().length > 0));
}

assert.doesNotThrow(() => assertReceiptCardinality({ outcome: "mutation-applied", receiptIds: ["rcpt:fact:1"] }));
assert.doesNotThrow(() => assertReceiptCardinality({ outcome: "read-completed", receiptIds: [] }));
assert.doesNotThrow(() => assertReceiptCardinality({ outcome: "no-op", receiptIds: [] }));
assert.doesNotThrow(() => assertReceiptCardinality({ outcome: "blocked", receiptIds: [] }));
assert.throws(
  () => assertReceiptCardinality({ outcome: "mutation-applied", receiptIds: [] }),
  /exactly one receipt/
);
assert.throws(
  () => assertReceiptCardinality({ outcome: "mutation-applied", receiptIds: ["rcpt:1", "rcpt:1"] }),
  /Duplicate receipt ID/
);
assert.throws(
  () => assertReceiptCardinality({ outcome: "blocked", receiptIds: ["rcpt:blocked"] }),
  /zero receipts/
);

assert.deepEqual(summarizeTableLatency([12, 4, 20, 8, 16]), { sampleCount: 5, p50Ms: 12, p95Ms: 20 });
assert.throws(() => summarizeTableLatency([]), /at least one sample/);
assert.throws(() => summarizeTableLatency([1, Number.NaN]), /finite, non-negative/);
