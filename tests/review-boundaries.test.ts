import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { createEvidenceRecord, serializeLedgerJsonl } from "../src/evidence-ledger";
import { VAULT_PATHS } from "../src/paths";

const require = createRequire(resolve("package.json"));
const esbuild = require("esbuild") as typeof import("esbuild");
const result = await esbuild.build({
  stdin: { contents: 'export { default as Plugin } from "./src/main"; export { WorkflowFormModal } from "./src/workflow-ui";', resolveDir: process.cwd() },
  bundle: true, write: false, format: "cjs", platform: "node", external: ["obsidian"]
});
class Modal { modalEl = {}; scope = { register() {} }; open() {} }
class TFolder { constructor(readonly path: string) {} }
const obsidian = new Proxy({ Modal, TFolder }, { get: (target, key) => Reflect.get(target, key) ?? class {} });
const module = { exports: {} as Record<string, any> };
new Function("require", "module", "exports", result.outputFiles[0]!.text)((name: string) => name === "obsidian" ? obsidian : require(name), module, module.exports);
const methods = module.exports.Plugin.prototype;
const records = ["Session 8", "Session 10", "Session 11", "Unrelated concern"].map((session, index) => createEvidenceRecord({
  evidenceType: "table-fact", authorityMode: "played-observation", audience: "dm", actor: "Fixture DM",
  sessionOrConcern: session, source: { runtimeOrigin: "control-plane:review-fixture" }, sourceSnapshotHash: "a".repeat(64),
  payloadVerbatim: `Observation ${index}`, captureTimestamp: "2026-09-05T12:00:00.000Z"
}));
let active: { roomPath: string; displayName: string } | null = { roomPath: "1-Campaign/Sessions/Session 10", displayName: "Session 10" };
let form: any;
let beforeExecute: (() => Promise<void>) | undefined;
const host = Object.assign(Object.create(methods), {
  activeSession: () => active,
  readOptionalLedger: async (path: string) => path === VAULT_PATHS.evidenceLedger ? serializeLedgerJsonl(records) : null,
  openWorkflowModal: (title: string, description: string, fields: any[], label: string, submit: any, _draft: unknown, _dismiss: unknown, _error: unknown, secondary: any) => { form = { title, description, fields, label, submit, secondary }; },
  currentEvidenceSourceHash: async () => "a".repeat(64),
  reviewProposal: (_proposal: unknown, check: () => Promise<void>) => { beforeExecute = check; }
});
await host.openEvidenceReview();
assert.match(form.title, /Session 10$/);
const activeForm = form;
const selection = form.fields.find((field: any) => field.id === "evidenceId");
assert.deepEqual(Object.keys(selection.options), [records[1]!.id], "Old, future and unrelated records never enter the active selector");
assert.match(selection.options[records[1]!.id], /^Session 10 ·/);
assert.equal(selection.value, records[1]!.id, "Default selection is scoped, not the earliest ingested record");
assert.equal(form.secondary.label, "Browse all sessions");
await form.secondary.onSubmit();
assert.match(form.title, /All sessions and concerns$/);
assert.equal(Object.keys(form.fields[0].options).length, 4);
for (const record of records) assert.ok(form.fields[0].options[record.id].startsWith(`${record.sessionOrConcern} ·`));
await form.secondary.onSubmit();
assert.match(form.title, /Session 10$/);
const values = { evidenceId: records[1]!.id, status: "approved", reviewer: "Fixture DM", reason: "Explicit fixture review" };
await assert.rejects(activeForm.submit({ ...values, evidenceId: records[0]!.id }), /outside this session/);
await activeForm.submit(values);
assert.ok(beforeExecute);
await beforeExecute();
active = { roomPath: "1-Campaign/Sessions/Session 11", displayName: "Session 11" };
await assert.rejects(beforeExecute(), /Active session changed/);
await assert.rejects(activeForm.submit(values), /Active session changed/);
active = { roomPath: "1-Campaign/Sessions/Session 12", displayName: "Session 12" };
await host.openEvidenceReview();
assert.equal(form.fields.length, 0);
assert.match(form.description, /No evidence.*exact session/);
await form.submit({});
assert.match(form.title, /All sessions and concerns$/);
active = null;
await host.openEvidenceReview();
assert.match(form.title, /No active session/);
assert.equal(form.fields.length, 0, "No active selection never silently falls back to the global workload");

let submitted = 0;
let browsed = 0;
let closed = 0;
const workflow: any = {
  closed: false, submitting: false, recoveryPending: false,
  fields: [{ id: "required", required: true }], isMissing: () => true,
  onSubmit: () => { submitted += 1; }, secondaryAction: { onSubmit: () => { browsed += 1; } },
  close: () => { closed += 1; }, refreshDraftState() {}
};
await module.exports.WorkflowFormModal.prototype.submit.call(workflow, true);
assert.equal(browsed, 1);
assert.equal(submitted, 0, "Scope navigation cannot approve evidence or require disposition fields");
assert.equal(closed, 1);
workflow.closed = true;
await module.exports.WorkflowFormModal.prototype.submit.call(workflow, true);
assert.equal(browsed, 1, "Closed forms cannot navigate after unload");

class Bus {
  handlers = new Map<string, ((...args: any[]) => void)[]>();
  on(name: string, callback: (...args: any[]) => void) { this.handlers.set(name, [...this.handlers.get(name) ?? [], callback]); return { name, callback }; }
  emit(name: string, ...args: any[]) { for (const callback of this.handlers.get(name) ?? []) callback(...args); }
}
const savedGlobals = new Map(["document", "HTMLElement"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
try {
  Object.defineProperty(globalThis, "document", { configurable: true, value: { activeElement: null } });
  Object.defineProperty(globalThis, "HTMLElement", { configurable: true, value: class {} });
  const vault = new Bus();
  const metadataCache = new Bus();
  const workspace = Object.assign(new Bus(), { onLayoutReady: (callback: () => void) => callback() });
  const plugin: any = Object.assign(new module.exports.Plugin(), {
    app: { vault, metadataCache, workspace },
    loadSettings: async () => {}, recoverActiveSessionRegistry: async () => {},
    registerView() {}, addRibbonIcon() {}, addSettingTab() {}, addCommand() {},
    registerMarkdownCodeBlockProcessor() {}, registerMarkdownPostProcessor() {}, registerObsidianProtocolHandler() {},
    addStatusBarItem: () => ({ createEl: () => ({ setAttr() {} }) }), registerDomEvent() {}, registerEvent() {},
    scheduleRefresh() {}, invalidateEntityIndex() {}, readPlayerPreview: async () => "Reviewed public body"
  });
  plugin.settings.startupSurface = "manual";
  await plugin.onload();
  const source = { path: "1-Campaign/Handouts/fixture.md" };
  const receipt = { public_title: "Public fixture", recipient_context: "Whole party", rendered_sha256: "a".repeat(64) };
  const open = async () => {
    plugin.pendingPlayerPreviewModals.clear();
    await plugin.openPlayerPreview(source, receipt);
    return [...plugin.pendingPlayerPreviewModals][0] as any;
  };
  for (const event of ["modify", "create", "delete", "rename"]) {
    const preview = await open();
    vault.emit(event, { path: "1-Campaign/Handouts/descendant.md" }, "1-Campaign/Handouts/old-name.md");
    assert.equal(preview.stale, true, `${event} is wired from the actual onload registration to the open modal`);
  }
  const preview = await open();
  metadataCache.emit("changed", source);
  assert.equal(preview.stale, true, "Metadata release changes invalidate even without a root byte change");
  const fresh = await open();
  vault.emit("modify", { path: ".tmp/player-safe-exports/fixture.md" });
  metadataCache.emit("changed", { path: ".tmp/player-safe-exports/fixture.md" });
  assert.equal(fresh.stale, false, "Exporter output cannot invalidate its own copy recheck");
  vault.emit("modify", { path: VAULT_PATHS.receiptLedger });
  assert.equal(fresh.stale, false, "Operational JSONL receipts are outside the exporter's Markdown graph");
  vault.emit("rename", { path: ".tmp/retired.md" }, source.path);
  assert.equal(fresh.stale, true, "Moving a source out of visible scope still invalidates it");
  const folderPreview = await open();
  vault.emit("delete", new TFolder("1-Campaign/Handouts"));
  assert.equal(folderPreview.stale, true, "Removing a parent invalidates its descendant sources");
  const reviewedRevision = plugin.playerPreviewRevision;
  vault.emit("modify", source);
  await assert.rejects(plugin.openPlayerPreview(source, receipt, reviewedRevision), /changed while opening/);
  let finishRead!: (text: string) => void;
  plugin.readPlayerPreview = () => new Promise<string>((done) => { finishRead = done; });
  plugin.pendingPlayerPreviewModals.clear();
  const opening = plugin.openPlayerPreview(source, receipt);
  vault.emit("delete", source);
  finishRead("Old public body");
  await assert.rejects(opening, /changed while opening/);
  assert.equal(plugin.pendingPlayerPreviewModals.size, 0);
} finally {
  for (const [key, descriptor] of savedGlobals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
}
console.log("review-boundaries-tests PASS exact session scope, explicit discovery, scope drift, lifecycle invalidation, hidden export exclusion and opening race");
