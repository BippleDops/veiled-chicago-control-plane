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
const obsidian = new Proxy({ FileSystemAdapter: MockFileSystemAdapter }, {
  get(target, key) { return Reflect.get(target, key) ?? class {}; }
});
type ExportMode = "success" | "held-descendant" | "private-descendant" | "missing-output" | "tampered-output" | "changed-source";
const source = { path: "1-Campaign/Handouts/fixture.md", basename: "fixture" };
const outputPath = ".tmp/player-safe-exports/fixture-player-preview.md";
const receiptPath = `${outputPath}.receipt.json`;
const files = new Map<string, string>();
const hash = (value: string): string => createHash("sha256").update(value).digest("hex");
let sourceText = "Issued handout linking to a reviewed descendant";
let mode: ExportMode = "success";
let exportCalls = 0;
let homebrewPythonExists = true;
let lastInterpreter = "";
const fakeExecFile = (command: string, args: string[], options: { shell?: boolean | string }, done: (error: Error | null, stdout: string, stderr: string) => void) => {
  exportCalls += 1;
  lastInterpreter = command;
  assert.ok(options.shell === undefined || options.shell === false, "Exports must launch the interpreter without a shell");
  assert.equal(args[3], "player-export");
  assert.equal(args[4], source.path);
  const child = { pid: exportCalls };
  queueMicrotask(() => {
    if (mode === "held-descendant" || mode === "private-descendant") {
      files.delete(outputPath);
      files.delete(receiptPath);
      done(new Error("export blocked"), "", `player route is unsafe: ${mode}`);
      return;
    }
    const rendered = "Reviewed player preview";
    files.set(outputPath, rendered);
    files.set(receiptPath, JSON.stringify({
      schema_version: 1, artifact_type: "player-safe-preview", preview_only: true,
      source_path: source.path, source_sha256: hash(sourceText),
      rendered_sha256: hash(rendered), deterministic_filename: "fixture-player-preview.md",
      audience: "players", canon_status: "reviewed-source-preview"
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
}
const module = { exports: {} as { default: { prototype: RuntimeMethods } } };
const mockRequire = (name: string): unknown => {
  if (name === "obsidian") return obsidian;
  if (name === "node:child_process") return { ...require(name), execFile: fakeExecFile };
  if (name === "node:fs") return { ...require(name), existsSync: (path: string) => path !== "/opt/homebrew/bin/python3" || homebrewPythonExists };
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
  settings: { scriptTimeoutSeconds: 10 },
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
mode = "changed-source";
await assert.rejects(run, /source changed before verification/);

mode = "success";
await run();
files.set(outputPath, "Tampered old preview");
const callsBefore = exportCalls;
await run();
assert.equal(exportCalls, callsBefore + 1);
assert.equal(files.get(outputPath), "Reviewed player preview", "Old output is rebuilt before it can be accepted");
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
  }
} finally {
  if (previousPython === undefined) delete process.env.PYTHON_BIN;
  else process.env.PYTHON_BIN = previousPython;
  homebrewPythonExists = true;
}
assert.equal(plugin.activeChildren.size, 0);
console.log("player-handoff-runtime-tests PASS checked reveal routing, fresh descendant validation, output hashes, source freshness, and Python selection");
