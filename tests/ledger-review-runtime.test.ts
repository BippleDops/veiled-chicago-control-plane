import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { createEvidenceRecord, serializeLedgerJsonl, sha256Hex } from "../src/evidence-ledger";
import { buildTargetBaseline } from "../src/operating";
import { VAULT_PATHS } from "../src/paths";

const require = createRequire(resolve("package.json"));
const esbuild = require("esbuild") as typeof import("esbuild");
const bundle = await esbuild.build({ entryPoints: ["src/main.ts"], bundle: true, write: false, platform: "node", format: "cjs", external: ["obsidian"] });
class TFile { stat = { mtime: 100, size: 10 }; constructor(readonly path: string) {} }
class TFolder {}
const obsidian = new Proxy({ TFile, TFolder }, { get: (target, key) => Reflect.get(target, key) ?? class {} });
const module = { exports: {} as Record<string, any> };
new Function("require", "module", "exports", bundle.outputFiles[0]!.text)((name: string) => name === "obsidian" ? obsidian : require(name), module, module.exports);
const methods = module.exports.default.prototype;
const active = { roomPath: "1-Campaign/Sessions/Session 8", displayName: "Session 8" };
let eventForm: any;
let eventProposal: any;
methods.openEventCapture.call({
  requireActiveSession: () => active,
  openCaptureWorkflow: (_kind: string, _active: unknown, title: string, description: string, fields: any[], _label: string, submit: any) => { eventForm = { title, description, fields, submit }; },
  reviewCaptureProposal: (proposal: unknown) => { eventProposal = proposal; }
});
assert.equal(eventForm.fields.find((field: any) => field.id === "status").value, "unknown");
assert.match(eventForm.fields.find((field: any) => field.id === "actor").label, /speaker/);
assert.match(eventForm.fields.find((field: any) => field.id === "event").description, /does not establish/);
for (const status of ["unknown", "contested"]) {
  const wording = "Rosa says ‘the gate is open’; the assertion is unverified.";
  await eventForm.submit({ actor: "NPC Rosa", event: wording, evidence: "Heard by a witness; no independent outcome evidence", status, audience: "dm" }, { submittedAt: "2026-09-05T12:00:00.000Z", occurrenceId: "vcg-capture-fixture" });
  assert.equal(eventProposal.canonImpact, "candidate-only");
  assert.equal(eventProposal.operations.length, 1);
  assert.equal(eventProposal.operations[0].kind, "append");
  assert.ok(eventProposal.operations[0].contents.includes(wording));
  assert.ok(eventProposal.operations[0].contents.includes(`**Status:** ${status}`));
  assert.ok(eventProposal.operations[0].contents.includes("**Actor:** NPC Rosa"));
}

const rulings = ["expired", "continuing", "until the third bell rings"].map((expiry) => createEvidenceRecord({
  evidenceType: "ruling", authorityMode: "dm-ruling", audience: "dm", actor: "Fixture DM", sessionOrConcern: "Session 8",
  source: { runtimeOrigin: "control-plane:ruling" }, sourceSnapshotHash: sha256Hex(expiry), payloadVerbatim: expiry,
  captureTimestamp: "2026-09-05T12:00:00.000Z", context: { kind: "ruling", scope: "This scene", expiry, citedSource: "Uncited", laterReview: "needed" }
}));
let reviewForm: any;
let reviewProposal: any;
const evidenceJsonl = serializeLedgerJsonl(rulings);
const reviewHost: any = Object.assign(Object.create(methods), {
  activeSession: () => active,
  readOptionalLedger: async (path: string) => path === VAULT_PATHS.evidenceLedger ? evidenceJsonl : null,
  openWorkflowModal: (_title: string, _description: string, fields: any[], _label: string, submit: any) => { reviewForm = { fields, submit }; },
  currentEvidenceSourceHash: async (record: typeof rulings[0]) => record.sourceSnapshotHash,
  reviewProposal: (proposal: unknown) => { reviewProposal = proposal; }
});
await reviewHost.openEvidenceReview();
const options = reviewForm.fields[0].options;
for (const [index, label] of ["Declared expired", "Declared continuing", "Needs interpretation"].entries()) {
  assert.ok(options[rulings[index]!.id].includes(`Expiry: ${label}`));
}
await reviewForm.submit({ evidenceId: rulings[2]!.id, status: "approved", reviewer: "Fixture DM", reason: "Only the recorded limited ruling is reviewed" });
assert.match(reviewProposal.summary, /until the third bell rings.*Needs interpretation.*no ending event is inferred/);
assert.equal(reviewProposal.canonImpact, "candidate-only");
assert.equal(serializeLedgerJsonl(rulings), evidenceJsonl);

const targetPath = "1-Campaign/Sessions/Session 8/Session 8 Table Log.md";
const baseline = buildTargetBaseline(targetPath, "file", "same bytes", 100, 10);
for (const scenario of [
  { name: "content", text: "new bytes!", mtime: 100, size: 10, diagnostic: "content" },
  { name: "mtime-only", text: "same bytes", mtime: 101, size: 10, diagnostic: "modification time" },
  { name: "size-only", text: "same bytes", mtime: 100, size: 11, diagnostic: "size" },
  { name: "multiple", text: "new bytes!", mtime: 101, size: 11, diagnostic: "content, modification time, size" },
  { name: "kind", text: null, mtime: 100, size: 10, diagnostic: "target kind" }
]) {
  const file = scenario.name === "kind" ? new TFolder() : Object.assign(new TFile(targetPath), { stat: { mtime: scenario.mtime, size: scenario.size } });
  let writes = 0;
  const host: any = {
    unloading: false, transactionInProgress: false, settings: { proposalReplayIds: [] },
    app: { vault: { getAbstractFileByPath: () => file, read: async () => scenario.text, create: () => { writes += 1; }, process: () => { writes += 1; } } },
    preflightParentFolders() {}, rollbackProposal: async () => [], recordTransaction: async () => {}, announceToViews() {}, refreshViews: async () => {}, assertEvidenceSourcesUnchanged: async () => {}
  };
  const proposal = { id: "vcg-drift-fixture", title: "Fixture append", summary: "Fixture", phase: "propose", canonImpact: "candidate-only", operations: [{ kind: "append", path: targetPath, contents: "\nappend" }], targetBaselines: [baseline] };
  await assert.rejects(methods.executeReviewedProposal.call(host, proposal), (error: Error) => error.message.includes(`(${scenario.diagnostic})`), scenario.name);
  assert.equal(writes, 0, "No target write is attempted despite matching bytes in metadata-only drift");
  if (scenario.name !== "kind") await assert.rejects(methods.assertEvidenceSourcesUnchanged.call(host, { evidenceBaselines: [baseline] }), (error: Error) => error.message.includes(`(${scenario.diagnostic})`));
}
console.log("ledger-review-runtime-tests PASS attributed unknown statements, explicit ruling expiry review and diagnostic drift refusals without target writes");
