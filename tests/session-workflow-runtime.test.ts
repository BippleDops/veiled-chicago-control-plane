import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { transitionSession, serializeLifecycleEvents, parseLifecycleJsonl, type LifecycleEvent } from "../src/session-lifecycle";
import { validateProposal, buildTargetBaseline } from "../src/operating";
import { VAULT_PATHS } from "../src/paths";

const require = createRequire(resolve("package.json"));
const esbuild = require("esbuild") as typeof import("esbuild");
const output = await esbuild.build({ stdin: { contents: 'export {default as Plugin} from "./src/main"; export {ProposalReviewModal, WorkflowFormModal, PlayerPreviewModal} from "./src/workflow-ui";', resolveDir: process.cwd(), sourcefile: "workflow-test.ts" }, bundle: true, write: false, platform: "node", format: "cjs", external: ["obsidian"] });
class FileView { file?: { path: string }; }
class TFile { stat = { mtime: 1, size: 0 }; constructor(readonly path: string) {} }
class TFolder { constructor(readonly path: string) {} }
class FileSystemAdapter { getBasePath() { return "/synthetic-checkpoint-vault"; } }
const notices: string[] = [];
class Notice { constructor(message: string) { notices.push(message); } }
class Modal { modalEl = {}; scope = { register: () => {} }; open() {} }
const obsidian = new Proxy({ FileView, TFile, TFolder, FileSystemAdapter, Notice, Modal }, { get: (target, key) => Reflect.get(target, key) ?? class {} });
const module = { exports: {} as Record<string, { prototype: Record<string, (...args: any[]) => any> }> };
new Function("require", "module", "exports", output.outputFiles[0]!.text)((name: string) => name === "obsidian" ? obsidian : require(name), module, module.exports);
const methods = module.exports.Plugin!.prototype;
const active = { roomPath: "1-Campaign/Sessions/Session 10", displayName: "Session 10" };
const paths = Object.values(methods.sessionSurfacePaths!.call({}, active)) as string[];
for (const newTab of [true, false]) {
  const leaves: { view: FileView; openFile: (file: { path: string }) => Promise<void> }[] = [{ view: Object.assign(new FileView(), { file: { path: "unrelated.md" } }), openFile: async function (file) { this.view.file = file; } }];
  const workspace = {
    iterateAllLeaves(callback: (leaf: typeof leaves[number]) => void) { leaves.forEach(callback); },
    async revealLeaf() {},
    getLeaf(mode: string | false) {
      if (mode === "tab") leaves.push({ view: new FileView(), async openFile(file) { this.view.file = file; } });
      return leaves[leaves.length - 1];
    }
  };
  const plugin: any = { requireActiveSession: () => active, sessionSurfacePaths: methods.sessionSurfacePaths, fileAt: (path: string) => ({ path }), settings: { openNotesInNewTab: newTab }, app: { workspace } };
  plugin.openFile = (file: { path: string }, preserve: boolean) => methods.openFile!.call(plugin, file, preserve);
  await methods.openRequiredSessionSurfaces!.call(plugin);
  assert.deepEqual(leaves.map((leaf) => leaf.view.file?.path), ["unrelated.md", ...paths]);
  await methods.openRequiredSessionSurfaces!.call(plugin);
  assert.equal(leaves.length, 8, "Repeating workspace opening reuses every existing note without replacing unrelated tabs");
}

let events: readonly LifecycleEvent[] = [];
for (const [index, to] of (["selected", "preflight", "ready", "live", "closeout"] as const).entries()) {
  const result = transitionSession(events, { sessionId: "session-10", to, actor: "Fixture DM", timestamp: new Date(Date.UTC(2026, 8, 4, 10, 0, index)).toISOString(), ...(to === "selected" ? { selection: { reviewId: "selection-10", sessionId: "session-10", authorityMode: "player-declaration" as const, reviewStatus: "approved" as const, isFresh: true, approvedSelectionCount: 1, conflictCount: 0, sourceOriginVerified: true, sourceSnapshotHash: "a".repeat(64), currentSourceHash: "a".repeat(64) } } : {}) });
  assert.equal(result.status, "applied");
  if (result.status === "applied") events = result.state.events;
}
const receiptPath = "9-System/Recovery/campaign-closeout/session-10/apply-receipt.json";
const sources = [receiptPath, ".tmp/campaign-closeout/session-10/sealed.json", `${active.roomPath}/c1a-session-10.md`, `${active.roomPath}/Session 10 Table Log.md`, "1-Campaign/Party/Campaign State Ledger.md"].map((path) => ({ path, contentHash: "a".repeat(64) }));
let refreshed = { approvedBy: "Fixture DM", sources };
let submit: (values: unknown) => Promise<void> = async () => {};
let beforeExecute: () => Promise<void> = async () => {};
let proposal: any;
const plugin: any = {
  app: { vault: { getFiles: () => [{ path: receiptPath, extension: "json" }] } },
  requireActiveSession: () => active,
  verifySessionCloseout: async () => refreshed,
  openWorkflowModal: (...args: any[]) => { submit = args[4]; },
  readOptionalLedger: async (path: string) => path === VAULT_PATHS.lifecycleLedger ? serializeLifecycleEvents(events) : null,
  reviewProposal: (value: unknown, guard: () => Promise<void>) => { proposal = value; beforeExecute = guard; }
};
methods.openSessionCloseoutReview!.call(plugin, active);
await submit({ receipt: receiptPath });
validateProposal(proposal);
assert.ok(proposal.evidenceSources.every((source: { path: string }) => !source.path.startsWith(".tmp/")), "Unindexed sealed transaction is verified by the execution guard, not a nonexistent Obsidian TFile");
const lifecycleAppend = proposal.operations.find((operation: { path: string }) => operation.path === VAULT_PATHS.lifecycleLedger);
const closed = parseLifecycleJsonl(serializeLifecycleEvents(events) + lifecycleAppend.contents);
assert.equal(closed.ok, true);
if (closed.ok) { assert.equal(closed.state.sessions[0]?.phase, "closed"); assert.equal(closed.state.activeSession, null); }
assert.equal(proposal.operations.length, 2, "Only lifecycle and one receipt append are proposed");
assert.doesNotThrow(() => buildTargetBaseline(receiptPath, "file", "{}", 1, 2), "Recovery receipt can be a read-only review baseline");
assert.throws(() => validateProposal({ ...proposal, operations: [{ kind: "create", path: receiptPath, contents: "{}" }] }), /Managed writes/, "Read permission cannot grant receipt write permission");
await beforeExecute();
refreshed = { ...refreshed, sources: sources.map((source) => source.path.includes("sealed.json") ? { ...source, contentHash: "b".repeat(64) } : source) };
await assert.rejects(beforeExecute(), /changed after review/);
refreshed = { approvedBy: "Fixture DM", sources };
plugin.requireActiveSession = () => ({ roomPath: "1-Campaign/Sessions/Session 11", displayName: "Session 11" });
await assert.rejects(beforeExecute(), /Active session changed/);
plugin.app.vault.getFiles = () => [];
assert.throws(() => methods.openSessionCloseoutReview!.call(plugin, active), /reviewed, sealed and applied/);

const review = module.exports.ProposalReviewModal!.prototype;
const errorEl = { isConnected: true, tabIndex: 0, hidden: true, text: "", focused: false, removeAttribute() { this.hidden = false; }, setText(value: string) { this.text = value; }, focus() { this.focused = true; } };
const reviewed = { ...proposal, targetBaselines: proposal.operations.map((operation: { path: string }) => buildTargetBaseline(operation.path, "missing", null, null, null)), evidenceSources: [], evidenceBaselines: [] };
// Use a valid create proposal so execution reaches the rejected callback.
reviewed.operations = [{ kind: "create", path: "1-Campaign/DM/Operations Inbox/fixture.md", contents: "candidate" }];
reviewed.targetBaselines = [buildTargetBaseline(reviewed.operations[0].path, "missing", null, null, null)];
const button = { disabled: false };
await review.execute!.call({ submitted: false, previewSnapshot: JSON.stringify(reviewed), errorEl, onExecute: async () => { throw new Error("Source changed after preview"); }, close: () => assert.fail("Rejected review must remain open") }, button);
assert.equal(errorEl.focused, true);
assert.equal(errorEl.hidden, false);
assert.equal(errorEl.tabIndex, -1);
assert.match(errorEl.text, /Source changed/);
assert.equal(button.disabled, false);

const manySources = Array.from({ length: 64 }, (_, i) => ({ path: `1-Campaign/DM/source-${i}.md`, contentHash: "a".repeat(64) }));
validateProposal({ ...proposal, evidenceSources: manySources });
assert.throws(() => validateProposal({ ...proposal, evidenceSources: [...manySources, { path: "1-Campaign/DM/source-extra.md", contentHash: "a".repeat(64) }] }), /at most 64/);
assert.throws(() => validateProposal({ ...proposal, evidenceSources: [{ path: "../outside.md", contentHash: "a".repeat(64) }] }), /parent-directory/);

const fixtureFiles = new Map<string, { file: TFile; text: string }>();
const writeFixture = (path: string, text: string): TFile => {
  const file = fixtureFiles.get(path)?.file ?? new TFile(path);
  file.stat = { mtime: file.stat.mtime + 1, size: Buffer.byteLength(text) };
  fixtureFiles.set(path, { file, text });
  return file;
};
const tableLog = `${active.roomPath}/${active.displayName} Table Log.md`;
const liveBytes = serializeLifecycleEvents(events.slice(0, 4));
writeFixture(VAULT_PATHS.lifecycleLedger, liveBytes);
writeFixture(VAULT_PATHS.evidenceLedger, "");
writeFixture(tableLog, "Explicit synthetic table log; no outcome selected.\n");
const writes: string[] = [];
let activeRoom = active;
let checkpointForm: { heading: string; description: string; fields: any[]; submit: (values: any) => Promise<void> };
let openedSurfaces = 0;
function checkpointRuntime(): any {
  return Object.assign(Object.create(methods), {
    settings: { proposalReplayIds: [] }, unloading: false, transactionInProgress: false,
    requireActiveSession: () => activeRoom,
    app: {
      vault: {
        adapter: new FileSystemAdapter(),
        getAbstractFileByPath: (path: string) => fixtureFiles.get(path)?.file ?? (path.includes(".") ? null : new TFolder(path)),
        read: async (file: TFile) => fixtureFiles.get(file.path)!.text,
        process: async (file: TFile, transform: (text: string) => string) => { writes.push(file.path); writeFixture(file.path, transform(fixtureFiles.get(file.path)!.text)); },
        create: async (path: string, text: string) => { writes.push(path); return writeFixture(path, text); },
        createFolder: async () => {}
      },
      fileManager: { trashFile: async (file: TFile) => { fixtureFiles.delete(file.path); } }
    },
    fileAt: (path: string) => fixtureFiles.get(path)?.file ?? null,
    readOptionalLedger: async (path: string) => fixtureFiles.get(path)?.text ?? null,
    selectionAuthorization: async () => ({ sourceHashes: {}, evidence: { source: {} } }),
    openWorkflowModal: (heading: string, description: string, fields: any[], _label: string, onSubmit: (values: any) => Promise<void>) => { checkpointForm = { heading, description, fields, submit: onSubmit }; },
    recordTransaction: async () => {}, refreshViews: async () => {}, announceToViews: () => {},
    openRequiredSessionSurfaces: async () => { openedSurfaces += 1; }
  });
}
let checkpointPlugin = checkpointRuntime();
await checkpointPlugin.openPauseSession();
assert.equal(writes.length, 0, "Opening Pause does not save or transition anything");
const checkpointInput = { situation: "  Waiting by the door\nchoice unresolved  ", openQuestions: "Who opens it?\nNo answer yet." };
activeRoom = { roomPath: "1-Campaign/Sessions/Session 11", displayName: "Session 11" };
await assert.rejects(checkpointForm!.submit(checkpointInput), /Active session or vault changed/);
assert.equal(writes.length, 0);
activeRoom = active;
writeFixture(tableLog, "Source edited after Pause form opened.\n");
await assert.rejects(checkpointForm!.submit(checkpointInput), /Evidence source changed/);
assert.equal(writes.length, 0);
await checkpointPlugin.openPauseSession();
await checkpointForm!.submit(checkpointInput);
assert.deepEqual(writes, [VAULT_PATHS.lifecycleLedger, VAULT_PATHS.receiptLedger]);
const pausedBytes = fixtureFiles.get(VAULT_PATHS.lifecycleLedger)!.text;
const paused = parseLifecycleJsonl(pausedBytes);
assert.ok(paused.ok);
if (!paused.ok) throw new Error("Missing paused fixture");
assert.equal(paused.state.activeSession?.phase, "paused");
assert.equal(paused.state.events.at(-1)?.checkpoint?.situation, checkpointInput.situation);
assert.equal(paused.state.events.at(-1)?.checkpoint?.openQuestions, checkpointInput.openQuestions);
await checkpointPlugin.openPauseSession();
assert.equal(fixtureFiles.get(VAULT_PATHS.lifecycleLedger)!.text, pausedBytes, "Repeated Pause preserves the original checkpoint exactly");
checkpointPlugin = checkpointRuntime();
await checkpointPlugin.resumeActiveSession();
assert.equal(writes.length, 2, "Restart and Resume preview do not execute a transition");
assert.equal(checkpointForm!.fields.find((field) => field.id === "situation").value, checkpointInput.situation);
assert.ok(checkpointForm!.fields.every((field) => field.readOnly), "Saved context and current source are read-only review text");
writeFixture(tableLog, "Fresh source with a later local edit; pending choice remains unresolved.\n");
await assert.rejects(checkpointForm!.submit({}), /Evidence source changed/);
assert.equal(writes.length, 2);
await checkpointPlugin.resumeActiveSession();
assert.match(checkpointForm!.description, /checkpoint is stale/);
assert.equal(checkpointForm!.fields.find((field) => field.id === "source").value, fixtureFiles.get(tableLog)!.text, "Stale context provides the current source for explicit fresh review");
await checkpointForm!.submit({ situation: "Pretend it resolved" });
assert.equal(writes.length, 4);
assert.equal(openedSurfaces, 1);
const resumedBytes = fixtureFiles.get(VAULT_PATHS.lifecycleLedger)!.text;
assert.ok(resumedBytes.includes("Who opens it?"));
assert.ok(!resumedBytes.includes("Pretend it resolved"), "Read-only UI values cannot replace the saved checkpoint");
checkpointPlugin = checkpointRuntime();
await checkpointPlugin.resumeActiveSession();
await checkpointForm!.submit({});
assert.equal(writes.length, 4, "Repeated Resume reopens the same live session without another event");
assert.equal(openedSurfaces, 2);
await checkpointPlugin.openPauseSession();
const stalePauseSubmit = checkpointForm!.submit;
await checkpointPlugin.openPauseSession();
await checkpointForm!.submit({ situation: "", openQuestions: "" });
await assert.rejects(stalePauseSubmit(checkpointInput), /Lifecycle changed/);
const lastPause = parseLifecycleJsonl(fixtureFiles.get(VAULT_PATHS.lifecycleLedger)!.text);
assert.ok(lastPause.ok && lastPause.state.events.at(-1)?.checkpoint === undefined, "Optional blank checkpoint does not copy the preceding scene");
assert.ok(writes.every((path) => path === VAULT_PATHS.lifecycleLedger || path === VAULT_PATHS.receiptLedger), "No fictional-time or canonical file is a write target");
const beforeRaces = fixtureFiles.get(VAULT_PATHS.lifecycleLedger)!.text;
checkpointPlugin = checkpointRuntime();
await checkpointPlugin.resumeActiveSession();
checkpointPlugin.executeCandidateProposal = async (...args: any[]) => {
  const parsed = parseLifecycleJsonl(fixtureFiles.get(VAULT_PATHS.lifecycleLedger)!.text);
  if (!parsed.ok) throw new Error("Invalid race fixture");
  const external = transitionSession(parsed.state.events, { sessionId: "session-10", to: "live", actor: "Other fixture operator", timestamp: new Date().toISOString() });
  if (external.status !== "applied") throw new Error("Could not build external race");
  writeFixture(VAULT_PATHS.lifecycleLedger, serializeLifecycleEvents(external.state.events));
  return methods.executeCandidateProposal!.call(checkpointPlugin, ...args);
};
const writesBeforeRace = writes.length;
await assert.rejects(checkpointForm!.submit({}), /Target changed after workflow review/);
assert.equal(writes.length, writesBeforeRace, "A ledger change between planning and baseline capture cannot accept an obsolete append");
assert.notEqual(fixtureFiles.get(VAULT_PATHS.lifecycleLedger)!.text, beforeRaces, "The concurrent operator's change survives");
writeFixture(VAULT_PATHS.lifecycleLedger, beforeRaces);
checkpointPlugin = checkpointRuntime();
await checkpointPlugin.resumeActiveSession();
checkpointPlugin.ensureParentFolders = async () => { activeRoom = { roomPath: "1-Campaign/Sessions/Session 11", displayName: "Session 11" }; };
await assert.rejects(checkpointForm!.submit({}), /Active session or vault changed/);
assert.equal(writes.length, writesBeforeRace, "An active-room change during asynchronous folder preparation blocks before the first write");
activeRoom = active;
checkpointPlugin = checkpointRuntime();
await checkpointPlugin.resumeActiveSession();
const receiptsBeforeFailure = fixtureFiles.get(VAULT_PATHS.receiptLedger)!.text;
const processFixture = checkpointPlugin.app.vault.process;
let failReceipt = true;
checkpointPlugin.app.vault.process = async (file: TFile, transform: (text: string) => string) => {
  if (file.path === VAULT_PATHS.receiptLedger && failReceipt) { failReceipt = false; throw new Error("Synthetic receipt interruption"); }
  return processFixture(file, transform);
};
await assert.rejects(checkpointForm!.submit({}), /Synthetic receipt interruption.*Rollback completed/);
assert.equal(fixtureFiles.get(VAULT_PATHS.lifecycleLedger)!.text, beforeRaces);
assert.equal(fixtureFiles.get(VAULT_PATHS.receiptLedger)!.text, receiptsBeforeFailure);
await checkpointForm!.submit({});
const retryState = parseLifecycleJsonl(fixtureFiles.get(VAULT_PATHS.lifecycleLedger)!.text);
assert.ok(retryState.ok && retryState.state.events.length === (lastPause.ok ? lastPause.state.events.length : 0) + 1, "Retry after compensated partial failure appends exactly one transition");
activeRoom = { roomPath: "1-Campaign/Sessions/Session 11", displayName: "Session 11" };
await assert.rejects(checkpointRuntime().resumeActiveSession(), /No lifecycle record/);
// A source can change while asynchronous folder preparation yields, including
// after the first append. Abort and compensate only our writes in either case.
for (const action of ["pause", "resume"] as const) {
  for (const changeBeforeOperation of [1, 2]) {
    fixtureFiles.clear();
    writes.length = 0;
    activeRoom = active;
    writeFixture(VAULT_PATHS.lifecycleLedger, liveBytes);
    writeFixture(VAULT_PATHS.evidenceLedger, "");
    writeFixture(tableLog, "Exact source reviewed before asynchronous folder preparation.\n");
    checkpointPlugin = checkpointRuntime();
    if (action === "resume") {
      await checkpointPlugin.openPauseSession();
      await checkpointForm!.submit(checkpointInput);
      writes.length = 0;
      checkpointPlugin = checkpointRuntime();
    }
    const lifecycleBeforeSourceRace = fixtureFiles.get(VAULT_PATHS.lifecycleLedger)!.text;
    const receiptsBeforeSourceRace = fixtureFiles.get(VAULT_PATHS.receiptLedger)?.text ?? null;
    if (action === "pause") await checkpointPlugin.openPauseSession();
    else await checkpointPlugin.resumeActiveSession();
    let preparedOperations = 0;
    const concurrentSource = `Concurrent source edit before ${action} operation ${changeBeforeOperation}.\n`;
    checkpointPlugin.ensureParentFolders = async () => {
      if (++preparedOperations === changeBeforeOperation) writeFixture(tableLog, concurrentSource);
    };
    await assert.rejects(checkpointForm!.submit(action === "pause" ? checkpointInput : {}), /Evidence source changed.*Rollback completed/);
    assert.equal(fixtureFiles.get(tableLog)!.text, concurrentSource, "Concurrent source edits must survive compensation");
    assert.equal(fixtureFiles.get(VAULT_PATHS.lifecycleLedger)!.text, lifecycleBeforeSourceRace);
    assert.equal(fixtureFiles.get(VAULT_PATHS.receiptLedger)?.text ?? null, receiptsBeforeSourceRace);
    if (changeBeforeOperation === 1) assert.equal(writes.length, 0, "First-operation source drift blocks every write");
  }
}
// Exercise the compiled modal click handler with native-style focus loss when
// disabling a focused button. User navigation is delivered during the await.
class FocusDocument {
  body: FocusElement;
  activeElement: FocusElement;
  listeners = new Map<string, Set<() => void>>();
  defaultView = {
    addEventListener: (type: string, callback: () => void) => this.addEventListener(`window:${type}`, callback),
    removeEventListener: (type: string, callback: () => void) => this.removeEventListener(`window:${type}`, callback)
  };
  constructor() { this.body = new FocusElement(this, "body"); this.activeElement = this.body; }
  addEventListener(type: string, callback: () => void) {
    const listeners = this.listeners.get(type) ?? new Set();
    listeners.add(callback); this.listeners.set(type, listeners);
  }
  removeEventListener(type: string, callback: () => void) { this.listeners.get(type)?.delete(callback); }
  emit(type: string) { this.listeners.get(type)?.forEach((callback) => callback()); }
}
class FocusElement {
  children: FocusElement[] = [];
  dataset: Record<string, string> = {};
  listeners = new Map<string, () => Promise<void>>();
  attributes = new Map<string, string>();
  isConnected = true;
  textContent = "";
  private isDisabled = false;
  constructor(readonly ownerDocument: FocusDocument, readonly tagName: string) {}
  get disabled() { return this.isDisabled; }
  set disabled(value: boolean) {
    this.isDisabled = value;
    if (value && this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = this.ownerDocument.body;
  }
  addClass() {}
  setAttr(name: string, value: string) { this.attributes.set(name, value); }
  setText(text: string) { this.textContent = text; }
  createEl(tag: string, options: { text?: string; attr?: Record<string, string> } = {}) {
    const child = new FocusElement(this.ownerDocument, tag);
    child.textContent = options.text ?? "";
    Object.entries(options.attr ?? {}).forEach(([name, value]) => child.setAttr(name, value));
    this.children.push(child); return child;
  }
  createDiv() { return this.createEl("div"); }
  addEventListener(type: string, callback: () => Promise<void>) { this.listeners.set(type, callback); }
  focus() { this.ownerDocument.activeElement = this; this.ownerDocument.emit("focusin"); }
  async click() { await this.listeners.get("click")?.(); }
  all(): FocusElement[] { return [this, ...this.children.flatMap((child) => child.all())]; }
}
const savedGlobals = new Map(["document", "window", "navigator", "HTMLElement"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
try {
  Object.defineProperty(globalThis, "HTMLElement", { configurable: true, value: FocusElement });
  for (const scenario of ["success", "recheck-failure", "clipboard-failure", "unfocused-copy", "move-to-close", "move-then-blur", "pointer-background", "keyboard-navigation", "window-blur", "close-pending", "stale-pending", "stale-after-copy"] as const) {
    const document = new FocusDocument();
    const timers: Array<() => void> = [];
    let clipboardWrites = 0;
    Object.defineProperty(globalThis, "document", { configurable: true, value: document });
    Object.defineProperty(globalThis, "window", { configurable: true, value: { setTimeout: (callback: () => void) => timers.push(callback) } });
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { clipboard: { writeText: async (text: string) => {
      if (scenario === "clipboard-failure") throw new Error("Clipboard unavailable");
      assert.equal(text, "Reviewed public text"); clipboardWrites += 1;
    } } } });
    let resolveRecheck!: (text: string) => void;
    let rejectRecheck!: (error: Error) => void;
    const recheck = new Promise<string>((resolve, reject) => { resolveRecheck = resolve; rejectRecheck = reject; });
    const contentEl = new FocusElement(document, "div");
    const host = {
      modalEl: new FocusElement(document, "div"), titleEl: new FocusElement(document, "h1"), contentEl,
      publicTitle: "Reviewed card", recipientContext: "Whole party · local preview", text: "Reviewed public text",
      recheckText: () => recheck, closed: false, stale: false,
      invalidate() { module.exports.PlayerPreviewModal!.prototype.invalidate!.call(this); },
      close() { this.closed = true; this.modalEl.isConnected = false; }
    };
    module.exports.PlayerPreviewModal!.prototype.onOpen!.call(host);
    timers.forEach((callback) => callback());
    const copy = contentEl.all().find((element) => element.textContent === "Recheck and copy player text")!;
    const close = contentEl.all().find((element) => element.textContent === "Close preview")!;
    const status = contentEl.all().find((element) => element.attributes.get("role") === "status")!;
    if (scenario !== "unfocused-copy") copy.focus();
    const pending = copy.click();
    assert.equal(copy.disabled, true);
    if (scenario !== "unfocused-copy") assert.equal(document.activeElement, document.body, "The fixture reproduces native focus loss on disabling Copy");
    if (scenario === "move-to-close") close.focus();
    if (scenario === "move-then-blur") { close.focus(); document.activeElement = document.body; }
    if (scenario === "pointer-background") document.emit("pointerdown");
    if (scenario === "keyboard-navigation") document.emit("keydown");
    if (scenario === "window-blur") document.emit("window:blur");
    if (scenario === "close-pending") { host.close(); close.focus(); }
    if (scenario === "stale-pending") host.invalidate();
    if (scenario === "recheck-failure") rejectRecheck(new Error("PRIVATE source path changed"));
    else resolveRecheck("Reviewed public text");
    await pending;
    assert.equal([...document.listeners.values()].reduce((count, values) => count + values.size, 0), 0, "Each completed or closed operation removes its document listeners");
    if (scenario === "stale-after-copy") { host.invalidate(); close.focus(); await copy.click(); }
    if (scenario === "success") {
      assert.equal(document.activeElement, copy, `${scenario}: restore focus lost solely by disabling Copy`);
    } else {
      assert.notEqual(document.activeElement, copy, `${scenario}: do not steal later user focus or focus a closed modal`);
    }
    if (!host.closed) assert.equal(copy.disabled, host.stale);
    assert.equal(clipboardWrites, ["recheck-failure", "clipboard-failure", "close-pending", "stale-pending"].includes(scenario) ? 0 : 1);
    assert.doesNotMatch(status.textContent, /PRIVATE/);
    if (host.stale) {
      assert.match(status.textContent, /Preview is stale.*Copy blocked/);
      assert.equal(contentEl.all().find((element) => element.tagName === "pre")?.textContent, "This preview is no longer current.");
    }
    else if (!host.closed) assert.match(status.textContent, /Reviewed player text copied/);
  }

  // The main workflow adapter forwards a handoff-only Notice override while
  // preserving the full focused inline diagnostic and unrelated notices.
  const privateError = "Unsafe dependency: 1-Campaign/DM/PRIVATE owner.md";
  const genericNotice = "Player handoff blocked. Check the operator workflow for details before opening a fresh preview.";
  const workflowHost: any = {
    app: {}, pendingWorkflowModals: new Set(), executionTarget: () => "Synthetic fixture", modalChainOpener: null
  };
  new Notice("Unrelated plugin notice");
  for (const noticeOverride of [genericNotice, undefined]) {
    methods.openWorkflowModal!.call(workflowHost, "Fixture workflow", "Operator details", [], "Generate", async () => { throw new Error(privateError); }, undefined, undefined, noticeOverride);
    const form = [...workflowHost.pendingWorkflowModals].at(-1) as any;
    form.errorEl = errorEl;
    errorEl.focused = false;
    await form.submit();
    assert.equal(errorEl.text, privateError, "Exact diagnostics stay inside the operator form");
    assert.equal(errorEl.focused, true);
    assert.equal(notices.at(-1), noticeOverride ?? `Control Plane: ${privateError}`, "Only explicitly scoped forms change Notice content");
  }
  assert.ok(notices.includes("Unrelated plugin notice"), "No unrelated Notice is cleared");
} finally {
  for (const [key, descriptor] of savedGlobals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
}
console.log("session-workflow-runtime-tests PASS seven preserved/reused surfaces, verified terminal preview, checkpoint restart/stale-source review/retry, room/head/source races including async folder preparation, compensated receipt failure, repeated phase no-ops, stale-error focus, bounded readsets, recipient Copy focus ownership and scoped generic Notices");
