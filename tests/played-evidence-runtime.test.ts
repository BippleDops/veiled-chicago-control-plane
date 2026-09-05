import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { createEvidenceRecord, createEvidenceReviewRecord, createEvidenceReviewPreview, serializeLedgerJsonl } from "../src/evidence-ledger";
import { contentHash } from "../src/operating";
import { VAULT_PATHS } from "../src/paths";

const require = createRequire(resolve("package.json"));
const esbuild = require("esbuild") as typeof import("esbuild");
const result = await esbuild.build({
  stdin: { contents: 'export { default as Plugin } from "./src/main"; export { EvidencePreviewModal } from "./src/workflow-ui";', resolveDir: process.cwd() },
  bundle: true, write: false, format: "cjs", platform: "node", external: ["obsidian"]
});
class FileSystemAdapter { getBasePath() { return "/disposable-played-vault"; } }
const opened: any[] = [];
class Modal { modalEl = {}; scope = { register() {} }; open() { opened.push(this); } }
const obsidian = new Proxy({ FileSystemAdapter, Modal }, { get: (target, key) => Reflect.get(target, key) ?? class {} });
let childCalls = 0;
let mode = "valid";
let pendingCallback: (() => void) | undefined;
const check = {
  schema_version: 1, artifact_type: "played-evidence-source-check", vault_path: "/disposable-played-vault",
  through_session: 8, status: "complete", sources: [],
  journals: [{ session_number: 8, path: "1-Campaign/Sessions/Session 8/c1a-session-08.md", sha256: "a".repeat(64), valid: true, reasons: [] }]
};
const fakeExecFile = (command: string, args: string[], options: any, done: (error: Error | null, stdout: string, stderr: string) => void) => {
  childCalls += 1;
  assert.equal(command, "/fixture python/bin/python3");
  assert.equal(args[0], "/disposable-played-vault/9-System/Automation/scripts/session_operations.py");
  assert.deepEqual(args.slice(1, 6), ["--vault", "/disposable-played-vault", "played-evidence-sources", "--through-session", "8"]);
  assert.equal(options.cwd, "/disposable-played-vault");
  assert.equal(options.timeout, 30000);
  assert.equal(options.env.PYTHONDONTWRITEBYTECODE, "1");
  assert.ok(!options.shell);
  const callback = () => done(mode === "failed" ? new Error("validation denied") : null,
    mode === "wrong-vault" ? JSON.stringify({ ...check, vault_path: "/other-vault" }) : JSON.stringify(check), "");
  if (mode === "held") pendingCallback = callback;
  else queueMicrotask(callback);
  return { pid: childCalls, kill() {} };
};
const module = { exports: {} as Record<string, any> };
new Function("require", "module", "exports", result.outputFiles[0]!.text)((name: string) => {
  if (name === "obsidian") return obsidian;
  if (name === "node:child_process") return { ...require(name), execFile: fakeExecFile };
  if (name === "node:fs") return { ...require(name), existsSync: () => true };
  return require(name);
}, module, module.exports);
const methods = module.exports.Plugin.prototype;
const payload = "  Original observation: café / 芝加哥 🧭\n\tUncertain order.  ";
const evidence = createEvidenceRecord({
  evidenceType: "table-fact", authorityMode: "played-observation", audience: "dm", actor: "Fixture DM", sessionOrConcern: "Session 8",
  source: { runtimeOrigin: "control-plane:fixture" }, sourceSnapshotHash: contentHash(payload), payloadVerbatim: payload,
  captureTimestamp: "2026-09-05T12:00:00.000Z"
});
const review = createEvidenceReviewRecord({
  evidence, reviewStatus: "approved", reviewer: "Fixture DM", reason: "Checked actual observation", reviewedAt: "2026-09-05T13:00:00.000Z",
  preview: createEvidenceReviewPreview(evidence, evidence.sourceSnapshotHash, []), currentSourceSnapshotHash: evidence.sourceSnapshotHash, priorReviews: []
});
let evidenceText = serializeLedgerJsonl([evidence]);
const reviewText = serializeLedgerJsonl([review]);
const host: any = Object.assign(new module.exports.Plugin(), {
  app: { vault: { adapter: new FileSystemAdapter() } },
  settings: { pythonExecutable: "/fixture python/bin/python3", scriptTimeoutSeconds: 90 },
  fileAt: () => ({ stat: { size: 100 } }),
  readOptionalLedger: async (path: string) => path === VAULT_PATHS.evidenceLedger ? evidenceText : reviewText,
  redactLocalOutput: (text: string) => text
});
const preview = await host.readPlayedEvidencePreview(8, "observation");
assert.ok(preview.includes(payload), "Compiled runtime returns the exact approved originating payload");
assert.match(preview, /Occurrence order remains unresolved/);
assert.equal(host.activeChildren.size, 0);
for (const invalid of ["failed", "wrong-vault"]) {
  mode = invalid;
  await assert.rejects(host.readPlayedEvidencePreview(8, ""));
  assert.equal(host.activeChildren.size, 0);
}
mode = "valid";
const previousCheck = host.checkPlayedEvidenceSources;
host.checkPlayedEvidenceSources = async (...args: any[]) => {
  const validated = await previousCheck.apply(host, args);
  evidenceText += "\n";
  return validated;
};
await assert.rejects(host.readPlayedEvidencePreview(8, ""), /changed during validation/);
evidenceText = serializeLedgerJsonl([evidence]);
host.checkPlayedEvidenceSources = previousCheck;
mode = "held";
const reading = host.readPlayedEvidencePreview(8, "");
for (let count = 0; !pendingCallback && count < 10; count += 1) await Promise.resolve();
assert.ok(pendingCallback);
host.unloading = true;
pendingCallback();
await assert.rejects(reading, /unloaded/);
assert.equal(host.activeChildren.size, 0);
const callsBefore = childCalls;
await assert.rejects(host.readPlayedEvidencePreview(8, ""), /active local/);
assert.equal(childCalls, callsBefore);
host.unloading = false;
mode = "valid";

const savedGlobals = new Map(["document", "HTMLElement"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
try {
  Object.defineProperty(globalThis, "document", { configurable: true, value: { activeElement: null } });
  Object.defineProperty(globalThis, "HTMLElement", { configurable: true, value: class {} });
  let form: any;
  host.openWorkflowModal = (_heading: string, description: string, fields: any[], label: string, submit: any, _draft: unknown, dismiss: any, _error: unknown, secondary: any) => {
    form = { description, fields, label, submit, dismiss, secondary };
  };
  await host.openAiWorkbench();
  assert.equal(form.fields[0].value, undefined, "No implicit current or next session boundary");
  await assert.rejects(form.submit({ throughSession: "8.5" }), /session number/);
  await form.submit({ throughSession: "8", query: "observation" });
  assert.equal(opened.length, 1);
  assert.ok(opened[0].text.includes(payload));
  assert.equal(host.pendingWorkflowModals.has(opened[0]), true);
  let currentBody = payload;
  opened[0].bodyEl = { setText: (text: string) => { currentBody = text; } };
  opened[0].statusEl = { setText() {} };
  host.invalidatePlayerPreviews(VAULT_PATHS.reviewLedger);
  assert.doesNotMatch(currentBody, /Original observation/);
  assert.match(currentBody, /no longer current/);
  const revision = host.evidencePreviewRevision;
  host.invalidatePlayerPreviews(".tmp/ignored.jsonl");
  assert.equal(host.evidencePreviewRevision, revision);
  let finish!: (text: string) => void;
  host.readPlayedEvidencePreview = () => new Promise<string>((done) => { finish = done; });
  for (const change of ["dismiss", "unload", "stale"]) {
    host.unloading = false;
    await host.openAiWorkbench();
    const submitting = form.submit({ throughSession: "8" });
    if (change === "dismiss") form.dismiss();
    if (change === "unload") host.unloading = true;
    if (change === "stale") host.invalidatePlayerPreviews(VAULT_PATHS.evidenceLedger);
    finish(payload);
    if (change === "stale") await assert.rejects(submitting, /changed while opening/);
    else await submitting;
    assert.equal(opened.length, 1, `${change} cannot resurrect a late evidence preview`);
  }
} finally {
  for (const [key, descriptor] of savedGlobals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
}
console.log("played-evidence-runtime-tests PASS explicit command boundary, authoritative bridge identity, original text, stale reads, dismissal and unload");
