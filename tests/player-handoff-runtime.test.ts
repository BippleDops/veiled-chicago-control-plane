import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const require = createRequire(resolve("package.json"));
const esbuild = require("esbuild") as typeof import("esbuild");
const bundled = await esbuild.build({
  entryPoints: ["src/main.ts"], bundle: true, write: false,
  platform: "node", format: "cjs", target: "node20", external: ["obsidian"]
});
const bundle = bundled.outputFiles[0];
assert.ok(bundle);

class MockFileSystemAdapter {}
let openedPreview: { recheckText: () => Promise<string>; text: string; publicTitle: string } | null = null;
class MockModal {
  modalEl = {};
  scope = { register: () => undefined };
  open(): void { openedPreview = this as unknown as NonNullable<typeof openedPreview>; }
}
const obsidian = new Proxy({ FileSystemAdapter: MockFileSystemAdapter, Modal: MockModal }, {
  get(target, key) { return Reflect.get(target, key) ?? class {}; }
});
type ExportMode = "success" | "held-descendant" | "private-descendant" | "missing-output" | "tampered-output" | "changed-source" | "unsafe-filename" | "invalid-title";
const source = { path: "1-Campaign/Handouts/fixture.md", basename: "fixture" };
let outputPath = "";
let receiptPath = "";
const files = new Map<string, string>();
const hash = (value: string): string => createHash("sha256").update(value).digest("hex");
let sourceText = "Issued handout linking to a reviewed descendant";
const playerBody = "Reviewed player preview\n\n<script>private()</script>\n[[Private owner]]";
const rendered = `---\ntitle: Reviewed card\naudience: players\n---\n\n${playerBody}\n`;
let mode: ExportMode = "success";
let exportCalls = 0;
let homebrewPythonExists = true;
let lastInterpreter = "";
const fakeExecFile = (command: string, args: string[], options: { shell?: boolean | string }, done: (error: Error | null, stdout: string, stderr: string) => void) => {
  exportCalls += 1;
  lastInterpreter = command;
  assert.ok(options.shell === undefined || options.shell === false, "Exports must launch the interpreter without a shell");
  if (args[1] === "run") {
    assert.equal(args[3], "--expect-vault");
    assert.equal(args[4], "/disposable-vault", "The native bridge binds its intended adapter root before wrapper dispatch");
    const child = { pid: exportCalls };
    queueMicrotask(() => done(null, JSON.stringify({ action: args[2], ok: true, exit_code: 0, stdout: "PASS", stderr: "", duration_ms: 1 }), ""));
    return child;
  }
  assert.equal(args[3], "player-export");
  assert.equal(args[4], source.path);
  const filename = `handout-${hash(sourceText).slice(0, 12)}-player-preview.md`;
  outputPath = `.tmp/player-safe-exports/${filename}`;
  receiptPath = `${outputPath}.receipt.json`;
  assert.equal(args[6], outputPath, "Recipient filename must not derive from a potentially private source basename");
  const child = { pid: exportCalls };
  queueMicrotask(() => {
    if (mode === "held-descendant" || mode === "private-descendant") {
      files.delete(outputPath);
      files.delete(receiptPath);
      done(new Error("export blocked"), "", `player route is unsafe: ${mode}`);
      return;
    }
    files.set(outputPath, rendered);
    files.set(receiptPath, JSON.stringify({
      schema_version: 1, artifact_type: "player-safe-preview", preview_only: true,
      source_path: source.path, source_sha256: hash(sourceText),
      rendered_sha256: hash(rendered), deterministic_filename: mode === "unsafe-filename" ? "../../private.md" : filename,
      audience: "players", canon_status: "reviewed-source-preview",
      public_title: mode === "invalid-title" ? "Private\ncontrol" : "Reviewed card",
      recipient_context: "Whole party · local preview"
    }));
    if (mode === "missing-output") files.delete(outputPath);
    if (mode === "tampered-output") files.set(outputPath, "Unreviewed replacement");
    if (mode === "changed-source") sourceText += " Changed after export";
    done(null, "PASS", "");
  });
  return child;
};
interface RuntimeMethods {
  executeTableOperation(this: unknown, plan: { id: string; state: string; steps: { targetPath: string }[] }): Promise<void>;
  runPlayerExport(this: unknown, selectedSource: typeof source): Promise<unknown>;
  openPlayerHandoff(this: unknown, mode: "generate" | "reveal"): Promise<void>;
  readPlayerPreview(this: unknown, receipt: unknown): Promise<string>;
  openPlayerPreview(this: unknown, selectedSource: typeof source, receipt: unknown): Promise<void>;
  invokeControlWrapper(this: unknown, action: string): Promise<unknown>;
}
const module = { exports: {} as { default: { prototype: RuntimeMethods } } };
const mockRequire = (name: string): unknown => {
  if (name === "obsidian") return obsidian;
  if (name === "node:child_process") return { ...require(name), execFile: fakeExecFile };
  if (name === "node:fs") return { ...require(name), existsSync: (path: string) => !path.startsWith("/missing/") && (path !== "/opt/homebrew/bin/python3" || homebrewPythonExists) };
  return require(name);
};
new Function("require", "module", "exports", Buffer.from(bundle.contents).toString())(mockRequire, module, module.exports);
const methods = module.exports.default.prototype;

let handoffCalls = 0;
let rawOpens = 0;
await methods.executeTableOperation.call({
  fileAt: () => source,
  openFile: async () => { rawOpens += 1; },
  openPlayerHandoff: async (value: string) => { assert.equal(value, "reveal"); handoffCalls += 1; }
}, { id: "reveal-reviewed-handout", state: "available", steps: [{ targetPath: source.path }] });
assert.equal(handoffCalls, 1, "Table reveal must use the checked handoff workflow even when a target is already selected");
assert.equal(rawOpens, 0, "Table reveal cannot directly open an unchecked source");

const adapter = Object.assign(new MockFileSystemAdapter(), {
  getBasePath: () => "/disposable-vault",
  exists: async (path: string) => files.has(path),
  read: async (path: string) => {
    assert.ok(files.has(path), `Missing fixture file: ${path}`);
    return files.get(path)!;
  }
});
const plugin = {
  app: { vault: { adapter, read: async () => sourceText } },
  settings: { scriptTimeoutSeconds: 10, pythonExecutable: "" },
  activeChildren: new Set(), unloading: false,
  redactLocalOutput: (text: string) => text
};
const run = () => methods.runPlayerExport.call(plugin, source);

for (const descendantMode of ["held-descendant", "private-descendant"] as const) {
  mode = "success";
  await run();
  const callsBefore = exportCalls;
  mode = descendantMode;
  await assert.rejects(run, new RegExp(descendantMode));
  assert.equal(exportCalls, callsBefore + 1, "Unchanged root bytes cannot reuse a receipt after descendant state changes");
  assert.equal(files.has(receiptPath), false, "Rejected exports leave no cached receipt");
}

for (const invalidOutput of ["missing-output", "tampered-output"] as const) {
  mode = invalidOutput;
  await assert.rejects(run, /output is missing or changed/);
}
for (const invalidReceipt of ["unsafe-filename", "invalid-title"] as const) {
  mode = invalidReceipt;
  await assert.rejects(run, /structural or source-hash contract/);
}
mode = "changed-source";
await assert.rejects(run, /source changed before verification/);

mode = "success";
await run();
files.set(outputPath, "Tampered old preview");
const callsBefore = exportCalls;
await run();
assert.equal(exportCalls, callsBefore + 1);
assert.equal(files.get(outputPath), rendered, "Old output is rebuilt before it can be accepted");

const verifiedReceipt = await run();
assert.equal(await methods.readPlayerPreview.call(plugin, verifiedReceipt), playerBody, "Only recipient body is displayed or copied; metadata is not included");
files.set(outputPath, `${rendered}Unreviewed change`);
await assert.rejects(methods.readPlayerPreview.call(plugin, verifiedReceipt), /preview changed/);
await run();
for (const handoffMode of ["reveal", "generate"] as const) {
  let submit: ((values: Record<string, string>) => Promise<void>) | undefined;
  let previews = 0;
  await methods.openPlayerHandoff.call({
    eligiblePlayerHandouts: () => [source],
    openWorkflowModal: (_heading: string, _description: string, _fields: unknown, _label: string, callback: typeof submit, _draft: unknown, _dismiss: unknown, errorNoticeMessage: string) => {
      submit = callback;
      assert.match(errorNoticeMessage, /^Player handoff blocked\./, "Both handoff forms prevent private operator diagnostics from persisting in a Notice over a later preview");
      assert.doesNotMatch(errorNoticeMessage, /1-Campaign|fixture\.md|descendant/);
    },
    runPlayerExport: run,
    executeOperationalReceipt: async () => undefined,
    openPlayerPreview: async (selected: typeof source, receipt: unknown) => {
      assert.equal(selected, source);
      assert.equal(await methods.readPlayerPreview.call(plugin, receipt), playerBody);
      previews += 1;
    },
    openFile: async () => { rawOpens += 1; }
  }, handoffMode);
  assert.ok(submit);
  await submit({ source: source.path });
  assert.equal(previews, 1, "Both recipient actions must display the verified export");
  assert.equal(rawOpens, 0, "Successful validation cannot lead to opening the unsanitized source");
}

const oldDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
const oldElement = Object.getOwnPropertyDescriptor(globalThis, "HTMLElement");
try {
  Object.defineProperty(globalThis, "document", { configurable: true, value: { activeElement: null } });
  Object.defineProperty(globalThis, "HTMLElement", { configurable: true, value: class {} });
  const previewHost = {
    ...plugin,
    pendingPlayerPreviewModals: new Set(),
    readPlayerPreview: (receipt: unknown) => methods.readPlayerPreview.call(plugin, receipt),
    runPlayerExport: run
  };
  const open = async () => {
    mode = "success";
    const receipt = await run();
    await methods.openPlayerPreview.call(previewHost, source, receipt);
    assert.ok(openedPreview);
    return openedPreview;
  };
  let modal = await open();
  assert.equal(modal.publicTitle, "Reviewed card");
  assert.equal(modal.text, playerBody);
  const calls = exportCalls;
  assert.equal(await modal.recheckText(), playerBody);
  assert.equal(exportCalls, calls + 1, "Copy revalidates descendants even when root bytes are unchanged");
  for (const denied of ["held-descendant", "private-descendant", "tampered-output", "changed-source"] as const) {
    modal = await open();
    mode = denied;
    await assert.rejects(modal.recheckText, (error: Error) => {
      assert.match(error.message, /Release recheck failed/);
      assert.doesNotMatch(error.message, /1-Campaign|fixture\.md|descendant/, "Private operator diagnostics stay off the recipient surface");
      return true;
    });
  }
} finally {
  if (oldDocument) Object.defineProperty(globalThis, "document", oldDocument);
  else Reflect.deleteProperty(globalThis, "document");
  if (oldElement) Object.defineProperty(globalThis, "HTMLElement", oldElement);
  else Reflect.deleteProperty(globalThis, "HTMLElement");
  mode = "success";
}
const previousPython = process.env.PYTHON_BIN;
try {
  for (const scenario of [
    { override: "/custom python/bin/python3", homebrew: true, expected: "/custom python/bin/python3" },
    { override: "/custom python/bin/python3", homebrew: false, expected: "/custom python/bin/python3" },
    { override: undefined, homebrew: true, expected: "/opt/homebrew/bin/python3" },
    { override: undefined, homebrew: false, expected: "python3" },
    { override: "", homebrew: false, expected: "python3" }
  ]) {
    if (scenario.override === undefined) delete process.env.PYTHON_BIN;
    else process.env.PYTHON_BIN = scenario.override;
    homebrewPythonExists = scenario.homebrew;
    await run();
    assert.equal(lastInterpreter, scenario.expected, "Player exports must honor PYTHON_BIN and fall back to an available Python interpreter");
    await methods.invokeControlWrapper.call(plugin, "navigation");
    assert.equal(lastInterpreter, scenario.expected, "Native maintenance must use the same interpreter selection as previews");
  }
  process.env.PYTHON_BIN = "/environment/python3";
  plugin.settings.pythonExecutable = "/local isolated environment/bin/python3";
  await run();
  assert.equal(lastInterpreter, plugin.settings.pythonExecutable, "The explicit per-device setting takes precedence");
  await methods.invokeControlWrapper.call(plugin, "navigation");
  assert.equal(lastInterpreter, plugin.settings.pythonExecutable);
  for (const invalid of ["relative/python3", "/missing/python3", "/tmp/python3\n--unsafe"]) {
    plugin.settings.pythonExecutable = invalid;
    const calls = exportCalls;
    await assert.rejects(run, /configured Python executable is unavailable/);
    await assert.rejects(methods.invokeControlWrapper.call(plugin, "navigation"), /configured Python executable is unavailable/);
    assert.equal(exportCalls, calls, "A broken explicit setting must not silently run a fallback");
  }
} finally {
  plugin.settings.pythonExecutable = "";
  if (previousPython === undefined) delete process.env.PYTHON_BIN;
  else process.env.PYTHON_BIN = previousPython;
  homebrewPythonExists = true;
}
assert.equal(plugin.activeChildren.size, 0);
console.log("player-handoff-runtime-tests PASS checked reveal routing, fresh descendant validation, output hashes, source freshness, and Python selection");
