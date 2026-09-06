import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { createCanonProposalRecord, createEvidenceRecord, serializeLedgerJsonl, sha256Hex } from "../src/evidence-ledger";
import { VAULT_PATHS } from "../src/paths";
import { buildManagedNoteProposal, buildTargetBaseline } from "../src/operating";

const require = createRequire(resolve("package.json"));
const esbuild = require("esbuild") as typeof import("esbuild");
const result = await esbuild.build({ entryPoints: ["src/main.ts"], bundle: true, write: false, format: "cjs", platform: "node", external: ["obsidian"] });
class TFile { stat = { size: 100, mtime: 1 }; constructor(readonly path: string) {} }
const obsidian = new Proxy({ TFile }, { get: (target, key) => Reflect.get(target, key) ?? class {} });
const module = { exports: {} as Record<string, any> };
new Function("require", "module", "exports", result.outputFiles[0]!.text)((name: string) => name === "obsidian" ? obsidian : require(name), module, module.exports);
const methods = module.exports.default.prototype;
const source = new TFile("2-World/Chicago/Source.md");
const selected = "  未確認 🧙🏽‍♀️ é\n\tExact quote  ";
const sourceText = `# Source\n${selected}\nTail`;
let editorText = sourceText;
let diskText = sourceText;
let filePath = source.path;
const editorView = {
  get file() { return { ...source, path: filePath }; },
  editor: { getSelection: () => selected, getValue: () => editorText, getCursor: (side: string) => side === "from" ? { line: 1, ch: 0 } : { line: 2, ch: 14 } }
};
let form: any;
let formCount = 0;
const proposals: { proposal: any; check: () => Promise<void>; beforeWrite?: () => void }[] = [];
const host: any = Object.assign(Object.create(methods), {
  unloading: false,
  app: { workspace: { getActiveViewOfType: () => editorView }, vault: { read: async () => diskText } },
  fileAt: () => source,
  today: () => "2026-09-05", proposalId: () => "vcg-source-fixture",
  openWorkflowModal: (title: string, _description: string, fields: any[], _label: string, submit: any, _draft: unknown, dismiss: any) => { form = { title, fields, submit, dismiss }; formCount += 1; },
  reviewProposal: (proposal: any, check: () => Promise<void>, _afterExecute?: () => Promise<void>, beforeWrite?: () => void) => { proposals.push({ proposal, check, beforeWrite }); }
});
host.openManagedNoteWizard();
form.submit({ schema: "research", title: "Selected evidence fixture" });
assert.match(form.title, /selected supporting text/);
assert.equal(form.fields[0].value, selected);
assert.equal(form.fields[0].readOnly, true);
await form.submit({ reviewer: "Fixture reviewer" });
assert.equal(proposals.length, 1);
assert.ok(proposals[0]!.proposal.operations[0].contents.includes(selected));
form.dismiss();
await proposals[0]!.check();
editorText += " unsaved";
await assert.rejects(proposals[0]!.check(), /editor source changed/);
editorText = sourceText;
diskText += " changed";
await assert.rejects(proposals[0]!.check(), /unsaved, missing or changed/);
diskText = sourceText;
filePath = "2-World/Chicago/Renamed.md";
await assert.rejects(proposals[0]!.check(), /editor source changed/);
filePath = source.path;

let finishRacingRead!: (text: string) => void;
host.app.vault.read = () => new Promise<string>((done) => { finishRacingRead = done; });
const racingCheck = proposals[0]!.check();
editorText = sourceText + " unsaved during saved-source read";
finishRacingRead(sourceText);
await assert.rejects(racingCheck, /editor source changed/);
editorText = sourceText;
host.app.vault.read = async () => diskText;

assert.equal(typeof proposals[0]!.beforeWrite, "function");
for (const stage of ["source-read", "folder-preparation", "unchanged"]) {
  let writes = 0;
  const proposal = proposals[0]!.proposal;
  const targetPath = proposal.operations[0].path;
  const transaction: any = Object.assign(Object.create(methods), {
    unloading: false, transactionInProgress: false, settings: { proposalReplayIds: [] },
    app: { vault: {
      getAbstractFileByPath: (path: string) => path === source.path ? source : null,
      read: async () => { await Promise.resolve(); if (stage === "source-read") editorText += " changed during transaction source read"; return sourceText; },
      create: async () => { writes += 1; }
    } },
    preflightParentFolders() {},
    ensureParentFolders: async () => { await Promise.resolve(); if (stage === "folder-preparation") editorText += " changed during folder preparation"; },
    rollbackProposal: async () => [], recordTransaction: async () => {}, announceToViews() {}, refreshViews: async () => {}
  });
  const reviewed = { ...proposal,
    targetBaselines: [buildTargetBaseline(targetPath, "missing", null, null, null)],
    evidenceBaselines: [buildTargetBaseline(source.path, "file", sourceText, source.stat.mtime, source.stat.size)]
  };
  const execution = transaction.executeReviewedProposal(reviewed, proposals[0]!.beforeWrite);
  if (stage === "unchanged") { await execution; assert.equal(writes, 1); }
  else { await assert.rejects(execution, /editor source changed/); assert.equal(writes, 0); }
  editorText = sourceText;
}

for (const cancelled of ["dismiss", "unload"]) {
  host.unloading = false;
  host.openManagedNoteWizard();
  form.submit({ schema: "research", title: "Delayed fixture" });
  let finish!: (text: string) => void;
  host.app.vault.read = () => new Promise<string>((done) => { finish = done; });
  const pending = form.submit({ reviewer: "Fixture reviewer" });
  if (cancelled === "dismiss") form.dismiss();
  else host.unloading = true;
  finish(sourceText);
  if (cancelled === "unload") await assert.rejects(pending, /unloaded/);
  else await pending;
  assert.equal(proposals.length, 1, "Canceled source reads cannot open a proposal after dismissal or unload");
}
host.unloading = false;
host.app.vault.read = async () => diskText;

const evidence = createEvidenceRecord({ evidenceType: "table-fact", authorityMode: "played-observation", audience: "dm", actor: "Fixture DM", sessionOrConcern: "Session 8", source: { runtimeOrigin: "control-plane:fixture" }, sourceSnapshotHash: sha256Hex(selected), payloadVerbatim: selected, captureTimestamp: "2026-09-05T12:00:00.000Z" });
const earlier = createCanonProposalRecord({ evidenceIds: [evidence.id], targetPath: source.path, targetVersionHash: sha256Hex(sourceText), currentValue: "Before", proposedValue: "Earlier", exactDiff: "- Before\n+ Earlier", affectedBacklinks: [], claimClass: "observed", createdAt: "2026-09-05T12:00:00.000Z" });
const replacement = createCanonProposalRecord({ ...earlier, proposedValue: "Replacement", exactDiff: "- Before\n+ Replacement" });
const ledgers = new Map([[VAULT_PATHS.evidenceLedger, serializeLedgerJsonl([evidence])], [VAULT_PATHS.proposalLedger, serializeLedgerJsonl([earlier, replacement])]]);
host.readOptionalLedger = async (path: string) => ledgers.get(path) ?? null;
for (const relation of ["capture", "supersession"]) {
  await host.openManagedRecordRelation("Explicit relation", relation);
  assert.equal(form.fields[0].value, "", "No earlier capture or replacement is silently selected");
  await form.submit({ originalId: evidence.id, earlierId: earlier.id, replacementId: replacement.id, wording: "Explicit reviewed correction", reviewer: "Fixture reviewer" });
  const reviewed = proposals.at(-1)!;
  assert.equal(reviewed.proposal.operations.length, 1);
  assert.match(reviewed.proposal.operations[0].path, /Operations Inbox\/Corrections\//);
  await reviewed.check();
  const path = relation === "capture" ? VAULT_PATHS.evidenceLedger : VAULT_PATHS.proposalLedger;
  const before = ledgers.get(path)!;
  ledgers.set(path, before + "\n");
  await assert.rejects(reviewed.check(), /ledger changed/);
  ledgers.set(path, before);
}
const beforeForms = formCount;
let finishLedger!: (text: string) => void;
host.readOptionalLedger = () => new Promise<string>((done) => { finishLedger = done; });
let cancelled = false;
const opening = host.openManagedRecordRelation("Canceled relation", "capture", () => cancelled);
cancelled = true;
finishLedger(ledgers.get(VAULT_PATHS.evidenceLedger)!);
await opening;
assert.equal(formCount, beforeForms, "Canceled record lookup cannot open a late selection form");

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
Object.defineProperty(globalThis, "window", { configurable: true, value: { setTimeout } });
try {
  let ledgerReads = 0;
  let generalProposal: any;
  const generalHost: any = Object.assign(Object.create(methods), {
    unloading: false,
    app: { workspace: { getActiveViewOfType: () => null } },
    fileAt: (path: string) => Object.assign(new TFile(path), { stat: { size: 0, mtime: 1 } }),
    readOptionalLedger: async () => { ledgerReads += 1; return ""; },
    today: () => "2026-09-06", proposalId: () => "vcg-general-fixture",
    openWorkflowModal: host.openWorkflowModal,
    reviewProposal: (proposal: any) => { generalProposal = proposal; }
  });
  generalHost.openManagedNoteWizard();
  form.submit({ schema: "correction", title: "Journal correction" });
  assert.equal(form.fields[0].options.general, "General correction note");
  await form.submit({ relation: "general" });
  await new Promise((done) => setTimeout(done, 0));
  assert.deepEqual(form.fields.map((field: any) => [field.id, field.required]), [["evidence_source", true], ["affected_owner", false]]);
  assert.throws(() => form.submit({ evidence_source: "", affected_owner: "" }), /Evidence source/);
  const fields = { evidence_source: "[[1-Campaign/Sessions/Session 8/Session 8 Journal]]", affected_owner: "[[2-World/Chicago/Source]]" };
  form.submit(fields);
  assert.deepEqual(generalProposal, buildManagedNoteProposal({ schemaId: "correction", title: "Journal correction", fields, createdDate: "2026-09-06", proposalId: "vcg-general-fixture" }));
  assert.equal(ledgerReads, 0, "General correction retains its manual-source contract without reading typed ledgers");
  for (const relation of ["capture", "supersession"]) {
    await assert.rejects(generalHost.openManagedRecordRelation("Empty ledger", relation), /ledger is empty/);
  }
} finally {
  if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
  else Reflect.deleteProperty(globalThis, "window");
}
console.log("managed-evidence-runtime-tests PASS existing wizard routing, exact selected quote, saved-source and editor freshness, record-ledger binding, cancellation and unload");
