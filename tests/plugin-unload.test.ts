import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { buildTargetBaseline } from "../src/operating";

const require = createRequire(resolve("package.json"));
const esbuild = require("esbuild") as typeof import("esbuild");
const output = await esbuild.build({ stdin: { contents: 'export {default as Plugin} from "./src/main"; export {WorkflowFormModal} from "./src/workflow-ui";', resolveDir: process.cwd(), sourcefile: "unload-fixture.ts" }, bundle: true, write: false, platform: "node", format: "cjs", external: ["obsidian"] });
class TFile { stat = { mtime: 1, size: 4 }; constructor(readonly path: string) {} }
class TFolder { constructor(readonly path: string) {} }
const notices: string[] = [];
class Notice { constructor(message: string) { notices.push(message); } }
const obsidian = new Proxy({ TFile, TFolder, Notice }, { get: (target, key) => Reflect.get(target, key) ?? class {} });
const module = { exports: {} as Record<string, any> };
new Function("require", "module", "exports", output.outputFiles[0]!.text)((name: string) => name === "obsidian" ? obsidian : require(name), module, module.exports);
function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
function runtime(overrides: Record<string, unknown> = {}): any {
  return Object.assign(new module.exports.Plugin(), {
    app: { workspace: { detachLeavesOfType() {}, getLeavesOfType: () => [] } },
    clearManagedProfiles() {}, restoreWorkflowDom() {}, refreshViews: async () => {},
    saveData: async () => {}, ...overrides
  });
}
const failures: string[] = [];
let checks = 0;
async function check(label: string, run: () => Promise<void>) {
  try { await run(); checks += 1; console.log(`PASS ${label}`); }
  catch (error) { failures.push(label); console.error(`FAIL ${label}: ${error instanceof Error ? error.message : error}`); }
}

await check("Queued settings snapshots stop before saveData after unload", async () => {
  const firstSave = deferred();
  const started = deferred();
  const writes: string[] = [];
  const plugin = runtime({ saveData: async (settings: { activeRoute: string }) => { writes.push(settings.activeRoute); started.resolve(); await firstSave.promise; } });
  plugin.settings.activeRoute = "home";
  const first = plugin.saveSettings();
  await started.promise;
  plugin.settings.activeRoute = "world";
  const queued = plugin.saveSettings();
  plugin.onunload();
  firstSave.resolve();
  await Promise.all([first, queued]);
  await plugin.saveSettings();
  assert.deepEqual(writes, ["home"], "The started write can settle, but queued and new obsolete snapshots must never reach storage");
});

await check("An active settings queue preserves order and recovers after a failed save", async () => {
  const writes: string[] = [];
  const plugin = runtime({ saveData: async (settings: { activeRoute: string }) => {
    writes.push(settings.activeRoute);
    if (writes.length === 1) throw new Error("Synthetic storage failure");
  } });
  plugin.settings.activeRoute = "home";
  const first = assert.rejects(plugin.saveSettings(), /Synthetic storage failure/);
  plugin.settings.activeRoute = "world";
  const second = plugin.saveSettings();
  await Promise.all([first, second]);
  assert.deepEqual(writes, ["home", "world"]);
});

await check("Unload during initialization prevents later recovery and registration", async () => {
  for (const phase of ["settings", "recovery"]) {
    const gate = deferred();
    const entered = deferred();
    let recoveries = 0;
    let registrations = 0;
    const plugin = runtime({
      loadSettings: async () => { if (phase === "settings") { entered.resolve(); await gate.promise; } },
      recoverActiveSessionRegistry: async () => { recoveries += 1; entered.resolve(); await gate.promise; },
      registerView: () => { registrations += 1; throw new Error("Obsolete registration"); }
    });
    const loading = plugin.onload();
    await entered.promise;
    plugin.onunload();
    gate.resolve();
    await loading;
    assert.equal(registrations, 0);
    assert.equal(recoveries, phase === "settings" ? 0 : 1);
  }
});

await check("Delayed Control Plane activation cannot reveal or retain a retired leaf", async () => {
  const state = deferred();
  let reveals = 0;
  let detached = 0;
  const leaf = { setViewState: () => state.promise, getViewState: () => ({ type: "veiled-chicago-control-plane" }), detach() { detached += 1; } };
  const plugin = runtime({ app: { workspace: { getLeavesOfType: () => [], getLeaf: () => leaf, revealLeaf: async () => { reveals += 1; }, detachLeavesOfType() {} } } });
  const opening = plugin.activateView().catch(() => undefined);
  plugin.onunload();
  state.resolve();
  await opening;
  assert.equal(reveals, 0);
  assert.equal(detached, 1);
});

await check("Canceled activation preserves an intervening user tab change", async () => {
  const state = deferred();
  let creates = 0;
  const leaf = { setViewState: () => state.promise, getViewState: () => ({ type: "markdown", state: { file: "user.md" } }), detach: () => assert.fail("Do not detach a repurposed tab") };
  const plugin = runtime({ app: { workspace: { getLeavesOfType: () => [], getLeaf: () => { creates += 1; return leaf; }, revealLeaf: () => assert.fail("Do not reveal obsolete activation"), detachLeavesOfType() {} } } });
  const opening = plugin.activateView();
  plugin.onunload();
  state.resolve();
  await opening;
  await plugin.activateView();
  assert.equal(creates, 1, "An old ribbon or timer cannot start a second activation");
});

await check("Delayed action completion cannot record or announce success after unload", async () => {
  const action = deferred();
  const receipts: string[] = [];
  const announcements: string[] = [];
  const plugin = runtime({ performAction: () => action.promise, tryRecordRecentAction: async () => { receipts.push("saved"); }, announceToViews: (text: string) => announcements.push(text) });
  const running = plugin.performAndRecordAction({ id: "open-current-state", title: "Current State", kind: "note" });
  plugin.onunload();
  action.resolve();
  await running;
  assert.deepEqual(receipts, []);
  assert.deepEqual(announcements, []);
});

await check("Unload closes every tracked workflow and player preview", async () => {
  const closed: string[] = [];
  const plugin = runtime();
  for (const key of ["pendingConfirmationModals", "pendingWorkflowModals", "pendingProposalModals", "pendingPlayerPreviewModals", "pendingCommandSearchModals", "pendingSessionRoomModals"]) {
    plugin[key].add({ close() { closed.push(key); } });
  }
  plugin.onunload();
  assert.equal(closed.length, 6);
  assert.equal(plugin.pendingPlayerPreviewModals.size, 0);
});

await check("Atomic append callback refuses an unload while waiting for the vault lock", async () => {
  const beforeTransform = deferred();
  const entered = deferred();
  const path = "1-Campaign/DM/Operations Inbox/unload-fixture.md";
  const file = new TFile(path);
  let contents = "base";
  let writes = 0;
  const plugin = runtime({ app: { workspace: { detachLeavesOfType() {} }, vault: {
    getAbstractFileByPath: (candidate: string) => candidate === path ? file : new TFolder(candidate),
    read: async () => contents,
    process: async (_file: TFile, transform: (text: string) => string) => { entered.resolve(); await beforeTransform.promise; const next = transform(contents); if (next !== contents) writes += 1; contents = next; }
  } } });
  const proposal = { id: "vcg-unload-1-aaaaaaaa", title: "Synthetic unload append", summary: "Append fixture only", phase: "propose", canonImpact: "none", operations: [{ kind: "append", path, contents: "+obsolete" }], targetBaselines: [buildTargetBaseline(path, "file", "base", 1, 4)], evidenceSources: [], evidenceBaselines: [] };
  const applying = plugin.executeReviewedProposal(proposal).catch((error: Error) => error);
  await entered.promise;
  plugin.onunload();
  beforeTransform.resolve();
  const result = await applying;
  assert.ok(result instanceof Error);
  assert.equal(contents, "base");
  assert.equal(writes, 0, "Refusal must happen inside the atomic callback, before an obsolete append and compensation");
});

await check("A closed workflow cannot resubmit or report a late error", async () => {
  const submission = deferred();
  let submits = 0;
  let closes = 0;
  const form = Object.assign(Object.create(module.exports.WorkflowFormModal.prototype), {
    submitting: false, recoveryPending: false, closed: false, fields: [], values: {}, controls: new Map(),
    refreshDraftState() {}, showError() {}, close() { closes += 1; },
    onSubmit: async () => { submits += 1; await submission.promise; throw new Error("Obsolete failure"); }
  });
  const previousNotices = notices.length;
  const pending = form.submit();
  form.closed = true;
  submission.resolve();
  await pending;
  await form.submit();
  assert.equal(submits, 1);
  assert.equal(closes, 0);
  assert.equal(notices.length, previousNotices);
});

assert.deepEqual(failures, [], `${failures.length} unload boundary regression(s)`);
console.log(`plugin-unload-tests PASS ${checks} compiled-method lifecycle scenarios; fixture API, not native Obsidian`);
