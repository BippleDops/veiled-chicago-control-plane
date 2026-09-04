import assert from "node:assert/strict";

import {
  buildWorldStateApplicationReceipt,
  buildWorldStateChangeSet,
  buildWorldStateRestorePlan,
  hashWorldStateValue,
  parseRollbackManifest,
  planWorldStateApplication,
  reviewWorldStateChangeSet,
  serializeRollbackManifest,
  validateWorldStateApplicationReceipt,
  verifyWorldStateRollbackReadback,
  verifyWorldStateRestore,
  type WorldStateChangeInput,
  type WorldStateTargetSnapshot
} from "../src/world-state";

function expectThrow(callback: () => unknown, pattern: RegExp): void {
  assert.throws(callback, pattern);
}

const CREATED_AT = "2026-08-31T18:00:00.000Z";
const REVIEWED_AT = "2026-08-31T18:05:00.000Z";
const APPLIED_AT = "2026-08-31T18:06:00.000Z";

const fixtureInputs: readonly WorldStateChangeInput[] = [
  {
    entityKind: "character",
    entityId: "npc-ada",
    targetPath: "2-World/Chicago/People/NPCs/Ada Ward.md",
    evidenceIds: ["vc4-evidence-character"],
    currentValue: "---\nstatus: missing\n---\nAda’s cafe\u0301 trail is cold.",
    proposedValue: "---\nstatus: located\n---\nAda’s trail reaches the Loop.",
    affectedBacklinks: ["1-Campaign/DM/Current Leads/Ada Lead.md"]
  },
  {
    entityKind: "location",
    entityId: "place-loop-archive",
    targetPath: "2-World/Chicago/Places/Loop Archive.md",
    evidenceIds: ["vc4-evidence-location"],
    currentValue: "Access: sealed\n",
    proposedValue: "Access: breached\n"
  },
  {
    entityKind: "faction",
    entityId: "faction-grey-court",
    targetPath: "2-World/Chicago/Factions/Grey Court.md",
    evidenceIds: ["vc4-evidence-faction"],
    currentValue: "Pressure: 2/6",
    proposedValue: "Pressure: 3/6"
  },
  {
    entityKind: "lead",
    entityId: "lead-ashen-key",
    targetPath: "1-Campaign/DM/Current Leads/Ashen Key.md",
    evidenceIds: ["vc4-evidence-lead"],
    currentValue: "State: open\nNext: inspect the key",
    proposedValue: "State: advanced\nNext: identify the locksmith"
  },
  {
    entityKind: "clock",
    entityId: "clock-archive-alarm",
    targetPath: "1-Campaign/DM/Clocks/Archive Alarm.md",
    evidenceIds: ["vc4-evidence-clock"],
    currentValue: "Ticks: 1/4",
    proposedValue: "Ticks: 2/4"
  },
  {
    entityKind: "relationship",
    entityId: "relationship-ada-grey",
    targetPath: "2-World/Chicago/Relationships/Ada Ward - Grey Court.md",
    evidenceIds: ["vc4-evidence-relationship"],
    currentValue: "Standing: wary",
    proposedValue: "Standing: hostile"
  }
];

const changeSet = buildWorldStateChangeSet({ createdAt: CREATED_AT, changes: fixtureInputs });
const identicalChangeSet = buildWorldStateChangeSet({
  createdAt: CREATED_AT,
  changes: fixtureInputs.slice().reverse()
});

assert.equal(changeSet.changes.length, 6);
assert.deepEqual(
  new Set(changeSet.changes.map((change) => change.entityKind)),
  new Set(["character", "location", "faction", "lead", "clock", "relationship"])
);
assert.deepEqual(identicalChangeSet, changeSet, "input order must not affect deterministic change-set bytes");
assert.ok(changeSet.changes.every((change) => change.currentHash === hashWorldStateValue(change.currentValue)));
assert.ok(changeSet.changes.every((change) => change.proposedHash === hashWorldStateValue(change.proposedValue)));
for (const change of changeSet.changes) {
  const exactDiff = JSON.parse(change.exactDiff) as {
    before: { value: string; sha256: string };
    after: { value: string; sha256: string };
  };
  assert.equal(exactDiff.before.value, change.currentValue);
  assert.equal(exactDiff.after.value, change.proposedValue);
  assert.equal(exactDiff.before.sha256, change.currentHash);
  assert.equal(exactDiff.after.sha256, change.proposedHash);
}

const approvedKinds = new Set(["character", "location", "lead"]);
const review = reviewWorldStateChangeSet(changeSet, {
  reviewer: "DM",
  reviewedAt: REVIEWED_AT,
  expectedChangeSetFingerprint: changeSet.fingerprint,
  decisions: changeSet.changes.map((change) => ({
    changeId: change.id,
    decision: approvedKinds.has(change.entityKind) ? "approved" : "rejected",
    reason: approvedKinds.has(change.entityKind) ? "Played evidence supports this exact replacement." : "Leave unchanged."
  }))
});

const baselines: WorldStateTargetSnapshot[] = changeSet.changes.map((change) => ({
  path: change.targetPath,
  value: change.currentValue
}));
const planned = planWorldStateApplication(changeSet, review, baselines);
assert.equal(planned.status, "ready");
if (planned.status !== "ready") throw new Error("Expected ready application plan.");
assert.equal(planned.plan.writes.length, 3);
assert.deepEqual(new Set(planned.plan.approvedChangeIds), new Set(changeSet.changes.filter((change) => approvedKinds.has(change.entityKind)).map((change) => change.id)));
assert.match(planned.plan.rollbackManifestPath, /^9-System\/Recovery\/Veiled Chicago 4\.0\/vc4-world-state-change-set-/);
assert.equal(planned.plan.executionOrder[0], "write-rollback-manifest");
assert.equal(planned.plan.executionOrder[1], "reread-rollback-manifest");

const repeatedPlan = planWorldStateApplication(changeSet, review, baselines);
assert.deepEqual(repeatedPlan, planned, "same reviewed inputs must produce the same application plan");

const canonicalBytes = new Map(baselines.map((snapshot) => [snapshot.path, snapshot.value]));
const originalBytes = new Map(canonicalBytes);
for (const write of planned.plan.writes) canonicalBytes.set(write.path, write.afterValue);
for (const change of changeSet.changes) {
  assert.equal(
    canonicalBytes.get(change.targetPath),
    approvedKinds.has(change.entityKind) ? change.proposedValue : change.currentValue,
    `only explicitly selected ${change.entityKind} bytes may change`
  );
}

const appliedSnapshots = Array.from(canonicalBytes, ([path, value]) => ({ path, value }));
const receipt = buildWorldStateApplicationReceipt(planned.plan, appliedSnapshots, APPLIED_AT);
assert.deepEqual(validateWorldStateApplicationReceipt(receipt), receipt);
const replay = planWorldStateApplication(changeSet, review, appliedSnapshots, [receipt]);
assert.equal(replay.status, "already-applied");
if (replay.status === "already-applied") assert.equal(replay.receipt.id, receipt.id);

const duplicateReceipt = planWorldStateApplication(changeSet, review, appliedSnapshots, [receipt, receipt]);
assert.equal(duplicateReceipt.status, "blocked");
if (duplicateReceipt.status === "blocked") assert.match(duplicateReceipt.issues[0]?.message ?? "", /duplicate durable receipts/);

const parsedManifest = parseRollbackManifest(planned.plan.rollbackManifestJson);
assert.deepEqual(parsedManifest, planned.plan.rollbackManifest);
assert.equal(serializeRollbackManifest(parsedManifest), planned.plan.rollbackManifestJson);
assert.deepEqual(verifyWorldStateRollbackReadback(planned.plan, planned.plan.rollbackManifestJson), parsedManifest);
expectThrow(
  () => verifyWorldStateRollbackReadback(planned.plan, `${planned.plan.rollbackManifestJson.trim()} `),
  /bytes are not the canonical reviewed manifest/
);
const restorePlan = buildWorldStateRestorePlan(parsedManifest, appliedSnapshots);
for (const write of restorePlan.writes) canonicalBytes.set(write.path, write.restoreValue);
const restoredSnapshots = Array.from(canonicalBytes, ([path, value]) => ({ path, value }));
assert.equal(verifyWorldStateRestore(restorePlan, restoredSnapshots), true);
assert.deepEqual(canonicalBytes, originalBytes, "restore drill must reproduce every original UTF-8 byte exactly");

const partialBytes = new Map(originalBytes);
const firstWrite = planned.plan.writes[0]!;
partialBytes.set(firstWrite.path, firstWrite.afterValue);
const partialRestorePlan = buildWorldStateRestorePlan(
  parsedManifest,
  Array.from(partialBytes, ([path, value]) => ({ path, value }))
);
for (const write of partialRestorePlan.writes) partialBytes.set(write.path, write.restoreValue);
assert.deepEqual(partialBytes, originalBytes, "a failed partial batch must restore the entire reviewed baseline");

const staleTargets = baselines.map((snapshot) => ({ ...snapshot }));
const firstApprovedPath = planned.plan.writes[0]?.path;
assert.ok(firstApprovedPath);
const staleTarget = staleTargets.find((target) => target.path === firstApprovedPath);
assert.ok(staleTarget);
staleTarget.value += "\nConcurrent writer";
const stalePlan = planWorldStateApplication(changeSet, review, staleTargets);
assert.equal(stalePlan.status, "blocked");
if (stalePlan.status === "blocked") assert.ok(stalePlan.issues.some((issue) => issue.code === "stale-target"));

expectThrow(
  () => buildWorldStateApplicationReceipt(planned.plan, baselines, APPLIED_AT),
  /does not match the reviewed after bytes/
);

const rejectedReview = reviewWorldStateChangeSet(changeSet, {
  reviewer: "DM",
  reviewedAt: "2026-08-31T18:07:00.000Z",
  expectedChangeSetFingerprint: changeSet.fingerprint,
  decisions: changeSet.changes.map((change) => ({ changeId: change.id, decision: "rejected" as const, reason: "Not accepted." }))
});
const beforeRejection = JSON.stringify(baselines);
const rejectedPlan = planWorldStateApplication(changeSet, rejectedReview, baselines);
assert.equal(rejectedPlan.status, "nothing-to-apply");
assert.equal(JSON.stringify(baselines), beforeRejection, "rejection must leave canonical bytes unchanged");

const staleSet = buildWorldStateChangeSet({
  createdAt: CREATED_AT,
  changes: [{ ...fixtureInputs[0]!, expectedCurrentHash: "0".repeat(64) }]
});
assert.equal(staleSet.changes[0]?.freshness, "stale");
assert.ok(staleSet.changes[0]?.conflicts.some((conflict) => conflict.code === "stale-baseline"));
expectThrow(
  () =>
    reviewWorldStateChangeSet(staleSet, {
      reviewer: "DM",
      reviewedAt: REVIEWED_AT,
      expectedChangeSetFingerprint: staleSet.fingerprint,
      decisions: [{ changeId: staleSet.changes[0]!.id, decision: "approved" }]
    }),
  /Stale change/
);

const conflictedSet = buildWorldStateChangeSet({
  createdAt: CREATED_AT,
  changes: [
    {
      ...fixtureInputs[1]!,
      conflicts: [
        {
          code: "contradictory-evidence",
          message: "Two played records disagree.",
          evidenceIds: ["vc4-evidence-location", "vc4-evidence-location-conflict"]
        }
      ]
    }
  ]
});
expectThrow(
  () =>
    reviewWorldStateChangeSet(conflictedSet, {
      reviewer: "DM",
      reviewedAt: REVIEWED_AT,
      expectedChangeSetFingerprint: conflictedSet.fingerprint,
      decisions: [{ changeId: conflictedSet.changes[0]!.id, decision: "approved" }]
    }),
  /Conflicted change/
);

const duplicateTargetSet = buildWorldStateChangeSet({
  createdAt: CREATED_AT,
  changes: [
    fixtureInputs[2]!,
    { ...fixtureInputs[2]!, entityId: "faction-grey-court-second", proposedValue: "Pressure: 4/6" }
  ]
});
assert.ok(duplicateTargetSet.changes.every((change) => change.conflicts.some((conflict) => conflict.code === "duplicate-target")));

expectThrow(
  () =>
    reviewWorldStateChangeSet(changeSet, {
      reviewer: "DM",
      reviewedAt: REVIEWED_AT,
      expectedChangeSetFingerprint: "f".repeat(64),
      decisions: [{ changeId: changeSet.changes[0]!.id, decision: "approved" }]
    }),
  /fingerprint changed after preview/
);

const tamperedManifest = JSON.parse(planned.plan.rollbackManifestJson) as { targets: { beforeBytesBase64: string }[] };
tamperedManifest.targets[0]!.beforeBytesBase64 = "dGFtcGVyZWQ=";
expectThrow(() => parseRollbackManifest(JSON.stringify(tamperedManifest)), /byte length does not match|before hash does not match|fingerprint/);

const changedAfterApply = appliedSnapshots.map((snapshot) => ({ ...snapshot }));
const restoreTarget = changedAfterApply.find((snapshot) => snapshot.path === planned.plan.writes[0]!.path)!;
restoreTarget.value += "\nChanged after apply";
expectThrow(() => buildWorldStateRestorePlan(parsedManifest, changedAfterApply), /neither reviewed before nor reviewed after bytes/);

console.log("world-state-tests PASS deterministic selected apply, replay guard, and byte restore");
