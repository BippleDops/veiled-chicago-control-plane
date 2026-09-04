import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { transitionSession, serializeLifecycleEvents, parseLifecycleJsonl, type LifecycleEvent } from "../src/session-lifecycle";
import { validateProposal, buildTargetBaseline } from "../src/operating";
import { VAULT_PATHS } from "../src/paths";

const require = createRequire(resolve("package.json"));
const esbuild = require("esbuild") as typeof import("esbuild");
const output = await esbuild.build({ stdin: { contents: 'export {default as Plugin} from "./src/main"; export {ProposalReviewModal, WorkflowFormModal} from "./src/workflow-ui";', resolveDir: process.cwd(), sourcefile: "workflow-test.ts" }, bundle: true, write: false, platform: "node", format: "cjs", external: ["obsidian"] });
class FileView { file?: { path: string }; }
const obsidian = new Proxy({ FileView }, { get: (target, key) => Reflect.get(target, key) ?? class {} });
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
console.log("session-workflow-runtime-tests PASS seven preserved/reused surfaces, verified terminal preview, active/source drift rejection, stale-error focus, bounded readsets");
