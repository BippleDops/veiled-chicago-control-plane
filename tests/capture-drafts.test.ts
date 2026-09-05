import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";
import { CAPTURE_DRAFT_LIMITS, captureDraftBlock, captureDraftFieldsBlock, newCaptureDraft, readCaptureDrafts, storeCaptureDraft, updateCaptureDraft } from "../src/capture-drafts";
import { createEvidenceRecord, parseLedgerJsonl, planLedgerAppend, serializeLedgerRecord, sha256Hex, validateEvidenceRecord } from "../src/evidence-ledger";
import { buildCaptureEvidenceMutation } from "../src/vc4-operations";
import { VAULT_PATHS } from "../src/paths";
import type { WorkflowDraftHooks, WorkflowValues } from "../src/workflow-ui";

const require = createRequire(resolve("package.json"));
const esbuild = require("esbuild") as typeof import("esbuild");
const output = await esbuild.build({ stdin: { contents: 'export {default as Plugin} from "./src/main"; export {WorkflowFormModal} from "./src/workflow-ui";', resolveDir: process.cwd(), sourcefile: "capture-test.ts" }, bundle: true, write: false, platform: "node", format: "cjs", external: ["obsidian"] });
class FileSystemAdapter { getBasePath() { return "/capture-fixture-vault"; } }
class Element {
  children: Element[] = []; attrs = new Map<string, string>(); handlers = new Map<string, (...args: any[]) => any>();
  text = ""; value = ""; disabled = false; dataset = {}; isConnected = true;
  createEl(_tag: string, options: any = {}) { const child = new Element(); child.text = options.text ?? ""; this.children.push(child); return child; }
  createDiv(options = {}) { return this.createEl("div", options); }
  empty() { this.children = []; }
  addClass() {}
  setText(value: string) { this.text = value; }
  setAttr(key: string, value: string) { this.attrs.set(key, value); if (key === "disabled") this.disabled = true; }
  getAttr(key: string) { return this.attrs.get(key); }
  removeAttribute(key: string) { this.attrs.delete(key); if (key === "disabled") this.disabled = false; }
  addEventListener(key: string, callback: (...args: any[]) => any) { this.handlers.set(key, callback); }
  querySelector() { return null; }
  focus() {}
  find(text: string): Element | undefined { return this.text === text ? this : this.children.map((child) => child.find(text)).find(Boolean); }
}
class Modal {
  modalEl = new Element(); contentEl = new Element(); titleEl = new Element(); scope = { register() {} };
  close() {}
}
class Setting {
  nameEl = new Element(); descEl = new Element();
  constructor(private readonly parent: Element) {}
  setName() { return this; }
  setDesc() { return this; }
  addText(callback: (component: any) => void) { this.addControl(callback); return this; }
  addTextArea(callback: (component: any) => void) { this.addControl(callback); return this; }
  addDropdown(callback: (component: any) => void) { this.addControl(callback); return this; }
  addControl(callback: (component: any) => void) {
    const element = this.parent.createEl("input");
    const component = { inputEl: element, selectEl: element, setValue(value: string) { element.value = value; return this; }, setPlaceholder() { return this; }, addOptions() { return this; }, onChange(callback: (...args: any[]) => any) { element.handlers.set("change", callback); return this; } };
    callback(component);
  }
}
const obsidian = new Proxy({ FileSystemAdapter, Modal, Setting }, { get: (target, key) => Reflect.get(target, key) ?? class {} });
const module = { exports: {} as Record<string, { prototype: Record<string, (...args: any[]) => any> }> };
new Function("require", "module", "exports", output.outputFiles[0]!.text)((name: string) => name === "obsidian" ? obsidian : require(name), module, module.exports);
const methods = module.exports.Plugin!.prototype;
const temporary = mkdtempSync(join(tmpdir(), "vc-capture-"));
const settingsPath = join(temporary, "plugin-local-state.json");
const files = new Map<string, string>();
const session = { roomPath: "1-Campaign/Sessions/Session 10", displayName: "Session 10" };
let active = session;
let failAfterEvidence = false;
let mutationWrites = 0;
let form: { submit: (values: WorkflowValues) => Promise<void>; hooks: WorkflowDraftHooks; dismiss: () => void; fields: any[] };
let review: { proposal: any; before: () => Promise<void>; after: () => Promise<void> } | undefined;
function runtime(restart = false): any {
  const plugin = Object.assign(Object.create(methods), {
    app: { vault: { adapter: new FileSystemAdapter(), read: async (file: { path: string }) => files.get(file.path) } },
    settings: restart ? JSON.parse(readFileSync(settingsPath, "utf8")) : { captureDrafts: [], proposalReplayIds: [] },
    settingsSaveQueue: Promise.resolve(), openCaptureKinds: new Set(),
    activeSession: () => active, requireActiveSession: () => active,
    saveData: async (value: unknown) => writeFileSync(settingsPath, JSON.stringify(value)),
    openWorkflowModal: (_heading: string, _description: string, fields: any[], _submitLabel: string, submit: typeof form.submit, hooks: WorkflowDraftHooks, dismiss: () => void) => { form = { submit, hooks, dismiss, fields }; },
    readOptionalLedger: async (path: string) => files.get(path) ?? null,
    fileAt: (path: string) => files.has(path) ? { path } : null,
    recordTransaction: async () => undefined,
    announceToViews: () => undefined,
    reviewProposal: (proposal: any, before: () => Promise<void>, after: () => Promise<void>) => { review = { proposal, before, after }; },
    executeCandidateProposal: async (proposal: any, beforeWrite?: () => void) => {
      beforeWrite?.();
      for (const operation of proposal.operations) {
        mutationWrites += 1;
        files.set(operation.path, operation.kind === "create" ? operation.contents : `${files.get(operation.path) ?? ""}${operation.contents}`);
        if (failAfterEvidence && operation.path === VAULT_PATHS.evidenceLedger) throw new Error("Simulated interruption after evidence append");
      }
    }
  });
  return plugin;
}
const config = { title: "Capture table fact", description: "Fixture", evidenceType: "table-fact", authorityMode: "played-observation", runtimeOrigin: "control-plane:table-fact", payloadLabel: "Verbatim fact" };
const values = { actor: "Fixture DM", audience: "dm", payload: "  Same event wording\n\twith exact whitespace.  ", attendance: "none", participant: "", observationSource: "" };
try {
  let plugin = runtime();
  plugin.openEvidenceCapture(config);
  await form!.hooks.onChange(values);
  form!.dismiss();
  assert.equal(files.size, 0, "Saving or closing unfinished input cannot write evidence");
  plugin = runtime(true);
  plugin.openEvidenceCapture(config);
  assert.deepEqual(form!.hooks.recovery?.values, values, "Restart recovers exact input, including whitespace");
  assert.match(form!.hooks.description(), /Capture table fact.*Session 10.*Sessions\/Session 10/);
  assert.equal(mutationWrites, 0, "Restart only offers recovery; it never submits");
  assert.equal(form!.hooks.recovery?.blockedReason, null);
  failAfterEvidence = true;
  await assert.rejects(form!.submit(values), /interruption after evidence/);
  assert.equal(form!.hooks.frozen(), true);
  await assert.rejects(form!.hooks.onChange({ ...values, payload: "Different event" }), /already been attempted/);
  const first = parseLedgerJsonl(files.get(VAULT_PATHS.evidenceLedger)!)[0]!;
  assert.equal(first.recordKind, "evidence");
  if (first.recordKind !== "evidence") throw new Error("Missing evidence fixture");
  assert.equal(first.payloadVerbatim, values.payload);
  assert.equal(first.source.runtimeOrigin, config.runtimeOrigin, "Occurrence identity cannot alter the fixed origin");
  assert.ok(first.occurrenceId);
  assert.equal(files.has(VAULT_PATHS.receiptLedger), false);
  plugin = runtime(true);
  plugin.openEvidenceCapture(config);
  const frozenDraft = readCaptureDrafts(plugin.settings.captureDrafts)[0]!;
  assert.equal(frozenDraft.occurrenceId, first.occurrenceId);
  const repair = buildCaptureEvidenceMutation({ record: first, currentEvidenceJsonl: files.get(VAULT_PATHS.evidenceLedger)!, currentReceiptJsonl: null, timestamp: first.captureTimestamp });
  assert.equal(repair.status, "append");
  assert.deepEqual(repair.proposal?.operations.map((op) => op.path), [VAULT_PATHS.receiptLedger]);
  assert.equal(repair.proposal?.evidenceSources?.[0]?.contentHash, sha256Hex(files.get(VAULT_PATHS.evidenceLedger)!));
  failAfterEvidence = false;
  await form!.submit(values);
  assert.equal(parseLedgerJsonl(files.get(VAULT_PATHS.evidenceLedger)!).length, 1);
  assert.equal(parseLedgerJsonl(files.get(VAULT_PATHS.receiptLedger)!).length, 1);
  assert.deepEqual(JSON.parse(readFileSync(settingsPath, "utf8")).captureDrafts, []);
  const writesBeforeRetry = mutationWrites;
  await form!.submit(values);
  assert.equal(mutationWrites, writesBeforeRetry, "An already completed occurrence is an exact no-op");
  form!.dismiss();
  plugin.openEvidenceCapture(config);
  await form!.submit(values);
  const records = parseLedgerJsonl(files.get(VAULT_PATHS.evidenceLedger)!);
  assert.equal(records.length, 2, "Two deliberately new identical observations both survive");
  assert.notEqual(records[0]!.id, records[1]!.id);
  assert.equal(parseLedgerJsonl(files.get(VAULT_PATHS.receiptLedger)!).length, 2);

  const currentState = "---\ndeployment_mode: dm-selected-from-live-handoff\nselected_lead: First lead\nnext_session: 10\n---\n";
  files.set(VAULT_PATHS.currentState, currentState);
  plugin = runtime();
  plugin.app.metadataCache = { getFileCache: () => ({}) };
  plugin.executeCandidateProposal = async () => { throw new Error("Interrupted selection write"); };
  plugin.openSelectionEvidenceCapture();
  const selectionValues = { mode: "dm-selection-live-handoff", actor: "DM", audience: "both", payload: "" };
  await assert.rejects(form!.submit(selectionValues), /Interrupted selection write/);
  const pinned = readCaptureDrafts(plugin.settings.captureDrafts)[0]!;
  assert.ok(pinned.evidenceFingerprint);
  plugin = runtime(true);
  plugin.app.metadataCache = { getFileCache: () => ({}) };
  plugin.openSelectionEvidenceCapture();
  files.set(VAULT_PATHS.currentState, currentState.replace("First lead", "Changed lead"));
  const beforeChangedSource = mutationWrites;
  await assert.rejects(form!.submit(selectionValues), /source or definition changed/);
  assert.equal(mutationWrites, beforeChangedSource);
  assert.equal(readCaptureDrafts(plugin.settings.captureDrafts)[0]!.evidenceFingerprint, pinned.evidenceFingerprint);
  await form!.hooks.onDiscard();

  plugin = runtime();
  plugin.openEvidenceCapture(config);
  const beforeSaveFailure = mutationWrites;
  plugin.saveData = async () => { throw new Error("Local state write failed"); };
  await assert.rejects(form!.submit(values), /Local state write failed/);
  assert.equal(mutationWrites, beforeSaveFailure, "An unpersisted occurrence cannot begin ledger writes");
  plugin = runtime();

  plugin.openEvidenceCapture(config);
  await form!.hooks.onChange(values);
  active = { roomPath: "1-Campaign/Sessions/Session 11", displayName: "Session 11" };
  await assert.rejects(form!.submit(values), /belongs to Session 10/);
  plugin = runtime(true);
  plugin.openEvidenceCapture(config);
  assert.match(form!.hooks.recovery!.blockedReason!, /belongs to Session 10/);
  assert.deepEqual(form!.hooks.recovery!.values, values);
  await form!.hooks.onDiscard();
  assert.deepEqual(JSON.parse(readFileSync(settingsPath, "utf8")).captureDrafts, []);
  assert.match(form!.hooks.description(), /Session 11/, "Explicit discard starts in the newly selected session");
  active = session;

  for (const [method, text] of [["openEventCapture", { actor: "DM", event: "Exact event", evidence: "unknown", status: "unknown", audience: "dm" }], ["openDeclarationCapture", { speaker: "Player", wording: "Exact declaration", disposition: "deferred" }], ["openQuickCapture", { text: "Exact inbox text" }]] as const) {
    plugin = runtime();
    plugin[method]();
    const submittedValues = text as WorkflowValues;
    await form!.hooks.onChange(submittedValues);
    await form!.submit(submittedValues);
    assert.equal(readCaptureDrafts(plugin.settings.captureDrafts).length, 1, "Closing form for review must preserve unfinished capture");
    assert.ok(review);
    const proposed = review.proposal;
    const operation = proposed.operations[0];
    files.set(operation.path, `${files.get(operation.path) ?? ""}${operation.contents}`);
    plugin = runtime(true);
    plugin[method]();
    await form!.submit(submittedValues);
    assert.equal(files.get(operation.path)!.split(operation.contents).length, 2, "Retry after an actual append cannot append twice");
    assert.equal(readCaptureDrafts(plugin.settings.captureDrafts).length, 0);
  }

  const scope = { vault: sha256Hex("fixture"), ...session };
  const draft = newCaptureDraft("event", scope, { event: "Text" });
  assert.match(captureDraftFieldsBlock(draft, [{ id: "renamed", label: "Event", type: "text" }])!, /fields have changed/);
  assert.equal(captureDraftFieldsBlock(draft, [{ id: "event", label: "Event", type: "textarea" }]), null);
  assert.match(captureDraftBlock(draft, { ...scope, vault: sha256Hex("another") })!, /different vault/);
  assert.match(captureDraftBlock(draft, scope, Date.parse(draft.updatedAt) + CAPTURE_DRAFT_LIMITS.ageMs + 1)!, /stale/);
  assert.throws(() => updateCaptureDraft(draft, { event: "x".repeat(CAPTURE_DRAFT_LIMITS.characters) }), /invalid/);
  assert.throws(() => storeCaptureDraft(Array.from({ length: CAPTURE_DRAFT_LIMITS.count }, () => newCaptureDraft("event", scope, {})), draft), /limit/);
  assert.throws(() => readCaptureDrafts([{ ...draft, values: { approved: { status: "accepted" } } }]), /invalid/);
  assert.throws(() => readCaptureDrafts([draft, draft]), /invalid/);
  const repeated = createEvidenceRecord({ ...first, occurrenceId: first.occurrenceId });
  assert.deepEqual(repeated, first);
  assert.deepEqual(validateEvidenceRecord(JSON.parse(serializeLedgerRecord(first))), first);
  assert.throws(() => validateEvidenceRecord({ ...first, occurrenceId: undefined }), /occurrenceId/);
  const altered = createEvidenceRecord({ ...first, payloadVerbatim: "Changed claim" });
  assert.equal(planLedgerAppend([first], altered, first.captureTimestamp).status, "conflict", "One occurrence cannot claim two different payloads");
  assert.throws(() => buildCaptureEvidenceMutation({ record: createEvidenceRecord({ ...first, captureTimestamp: new Date(Date.parse(first.captureTimestamp) + 1).toISOString() }), currentEvidenceJsonl: serializeLedgerRecord(first), currentReceiptJsonl: null, timestamp: first.captureTimestamp }), /different content/);

  plugin = runtime();
  plugin.openEvidenceCapture(config);
  assert.ok(!form!.fields.some(({ id }) => id === "scope"), "Ruling-only fields do not clutter ordinary evidence");
  const incompleteAttendance = { ...values, attendance: "present", participant: "", observationSource: "Fixture table log line" };
  await form!.hooks.onChange(incompleteAttendance);
  await assert.rejects(form!.submit(incompleteAttendance), /participant/);
  assert.equal(form!.hooks.frozen(), false, "Invalid attendance stays editable before any attempted write");
  const beforeAttendance = mutationWrites;
  await form!.hooks.onDiscard();
  form!.dismiss();
  for (const attendance of ["present", "absent", "uncertain"]) {
    plugin = runtime();
    plugin.openEvidenceCapture(config);
    const observation = { ...values, attendance, participant: "Synthetic participant", observationSource: "  Explicit fixture observer\nnot a character sheet.  " };
    await form!.hooks.onChange(observation);
    form!.dismiss();
    plugin = runtime(true);
    plugin.openEvidenceCapture(config);
    assert.deepEqual(form!.hooks.recovery?.values, observation);
    await form!.submit(observation);
    const latest = parseLedgerJsonl(files.get(VAULT_PATHS.evidenceLedger)!).at(-1)!;
    assert.equal(latest.recordKind, "evidence");
    if (latest.recordKind !== "evidence") throw new Error("Missing attendance record");
    assert.equal(latest.payloadVerbatim, values.payload);
    assert.deepEqual(latest.context, { kind: "attendance", participant: observation.participant, status: attendance, observationSource: observation.observationSource });
    assert.equal(latest.sessionOrConcern, session.displayName);
    assert.equal(latest.reviewStatus, "pending");
    const writes = mutationWrites;
    await form!.submit(observation);
    assert.equal(mutationWrites, writes);
  }
  assert.equal(mutationWrites - beforeAttendance, 6, "Three explicit attendance observations write only evidence and receipts");
  plugin = runtime();
  plugin.openEvidenceCapture({ ...config, evidenceType: "ruling", authorityMode: "dm-ruling", runtimeOrigin: "control-plane:ruling" });
  assert.ok(form!.fields.some(({ id }) => id === "scope"));
  assert.ok(!form!.fields.some(({ id }) => id === "attendance"));
  const ruling = { actor: "Fixture DM", audience: "dm", payload: values.payload, scope: "This scene only", expiry: "When this scene ends", citedSource: "Uncited table ruling", laterReview: "needed" };
  await form!.hooks.onChange(ruling);
  failAfterEvidence = true;
  await assert.rejects(form!.submit(ruling), /interruption/);
  assert.equal(form!.hooks.frozen(), true);
  await assert.rejects(form!.hooks.onChange({ ...ruling, scope: "All future sessions" }), /already been attempted/);
  failAfterEvidence = false;
  plugin = runtime(true);
  plugin.openEvidenceCapture({ ...config, evidenceType: "ruling", authorityMode: "dm-ruling", runtimeOrigin: "control-plane:ruling" });
  const rulingCount = parseLedgerJsonl(files.get(VAULT_PATHS.evidenceLedger)!).length;
  await form!.submit(ruling);
  assert.equal(parseLedgerJsonl(files.get(VAULT_PATHS.evidenceLedger)!).length, rulingCount, "Ruling retry repairs its receipt without broadening or duplicating the ruling");

  const globals = ["document", "window", "HTMLElement"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  try {
    Object.defineProperty(globalThis, "document", { configurable: true, value: { activeElement: null } });
    Object.defineProperty(globalThis, "window", { configurable: true, value: { setTimeout: () => 0 } });
    Object.defineProperty(globalThis, "HTMLElement", { configurable: true, value: Element });
    let submits = 0;
    let discarded = 0;
    let frozen = false;
    const constructor = module.exports.WorkflowFormModal as unknown as new (...args: any[]) => any;
    const hooks: WorkflowDraftHooks = { description: () => "Table fact · Session 10", recovery: { values: { payload: values.payload }, blockedReason: null }, frozen: () => frozen, onChange: async () => undefined, onDiscard: async () => { discarded += 1; frozen = false; } };
    const modal = new constructor({}, "Capture fact", "Fixture", [{ id: "payload", label: "Verbatim", type: "textarea", required: true }], "Capture", async () => { submits += 1; frozen = true; throw new Error("Simulated write failure"); }, undefined, null, hooks);
    modal.onOpen();
    await modal.submit();
    assert.equal(submits, 0, "Unchosen recovered values cannot submit");
    assert.equal(modal.controls.get("payload").disabled, true);
    modal.contentEl.find("Recover unfinished capture").handlers.get("click")();
    assert.equal(submits, 0, "Clicking Recover only restores editable input");
    assert.equal(modal.controls.get("payload").value, values.payload);
    await modal.submit();
    assert.equal(submits, 1);
    assert.equal(modal.controls.get("payload").disabled, true);
    assert.ok(modal.contentEl.find("Retry unchanged capture"));
    await modal.contentEl.find("Discard draft and start a new capture").handlers.get("click")();
    assert.equal(discarded, 1);
    assert.equal(modal.controls.get("payload").value, "");
    assert.equal(modal.controls.get("payload").disabled, false);
    const blocked = new constructor({}, "Capture fact", "Fixture", [], "Capture", async () => { submits += 1; }, undefined, null, { ...hooks, recovery: { values: {}, blockedReason: "Wrong session" } });
    blocked.onOpen();
    assert.equal(blocked.contentEl.find("Recover unfinished capture").disabled, true);
    await blocked.submit();
    assert.equal(submits, 1);
    const readOnlyField = { id: "source", label: "Current source", type: "textarea", readOnly: true, value: "<script>inert source</script>\nStill pending." };
    const readOnly = new constructor({}, "Resume", "Fixture", [readOnlyField], "Resume", async () => {}, undefined, null);
    readOnly.onOpen();
    assert.equal(readOnly.controls.get("source").getAttr("readonly"), "");
    assert.equal(readOnly.controls.get("source").value, readOnlyField.value);
    readOnly.updateValue(readOnlyField, "Invented resolution");
    assert.equal(readOnly.values.source, readOnlyField.value, "Read-only review context cannot accept edited form values");
  } finally {
    for (const [key, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
  console.log("capture-drafts-tests PASS restart/discard, exact input/session binding, locked retries, interrupted receipt repair, repeated distinct events, reviewed-append recovery, bounds and legacy-compatible identity");
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
