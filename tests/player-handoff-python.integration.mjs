// Run with --vault /verified/vault --python /isolated/bin/python; no live exports.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtemp, mkdir, copyFile, readFile, writeFile, rm, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { parseArgs } from "node:util";
import esbuild from "esbuild";

const { values } = parseArgs({ options: { vault: { type: "string" }, python: { type: "string" } } });
assert.ok(values.vault && values.python, "--vault and --python are required");
const root = await mkdtemp(join(tmpdir(), "vc-native-player-"));
const require = createRequire(resolve("package.json"));
const sourcePath = "1-Campaign/Handouts/operator-source-name.md";
const childPath = "1-Campaign/Handouts/released-child.md";
const metadata = "---\ntitle: Reviewed card\naudience: players\ncanon_status: canonical\nretrieval_scope: live\nparty_released: true\nissued: true\n---\n";
try {
  await mkdir(join(root, ".obsidian"));
  await mkdir(join(root, "1-Campaign/Handouts"), { recursive: true });
  await mkdir(join(root, "9-System/Automation/scripts"), { recursive: true });
  await mkdir(join(root, "9-System/Apps/veiled-chicago-map"), { recursive: true });
  await writeFile(join(root, "9-System/Apps/veiled-chicago-map/package.json"), JSON.stringify({ name: "veiled-chicago-map" }));
  for (const name of ["session_operations.py", "check_live_edge.py", "session_authority.py", "vault_root.py", "player_package.py", "bounded_file_read.py"]) {
    await copyFile(join(values.vault, "9-System/Automation/scripts", name), join(root, "9-System/Automation/scripts", name));
  }
  await writeFile(join(root, sourcePath), `${metadata}\n# Reviewed card\n\nPublic text. [[released-child|Reviewed detail]]\n<!-- FIXTURE_PRIVATE_COMMENT -->\n%% FIXTURE_PRIVATE_OBSIDIAN_COMMENT %%\n`);
  await writeFile(join(root, childPath), `${metadata}\nPublic detail.\n`);
  class Adapter {
    getBasePath() { return root; }
    async exists(path) { try { await access(join(root, path)); return true; } catch { return false; } }
    read(path) { return readFile(join(root, path), "utf8"); }
  }
  const obsidian = new Proxy({ FileSystemAdapter: Adapter }, { get: (target, key) => Reflect.get(target, key) ?? class {} });
  const built = await esbuild.build({ entryPoints: ["src/main.ts"], bundle: true, write: false, platform: "node", format: "cjs", target: "node20", external: ["obsidian"] });
  const module = { exports: {} };
  new Function("require", "module", "exports", built.outputFiles[0].text)((name) => name === "obsidian" ? obsidian : require(name), module, module.exports);
  const methods = module.exports.default.prototype;
  const plugin = {
    app: { vault: { adapter: new Adapter(), read: (file) => readFile(join(root, file.path), "utf8") } },
    settings: { pythonExecutable: values.python, scriptTimeoutSeconds: 20 },
    activeChildren: new Set(), unloading: false, redactLocalOutput: (text) => text
  };
  const source = { path: sourcePath, basename: "operator-source-name" };
  const receipt = await methods.runPlayerExport.call(plugin, source);
  const body = await methods.readPlayerPreview.call(plugin, receipt);
  assert.match(body, /Public text\. Reviewed detail/);
  assert.doesNotMatch(body, /FIXTURE_PRIVATE|operator-source-name|source_sha256|review_owner|\[\[/);
  assert.equal(receipt.public_title, "Reviewed card");
  assert.equal(receipt.recipient_context, "Whole party · local preview");
  assert.match(receipt.deterministic_filename, /^handout-[a-f0-9]{12}-player-preview\.md$/);
  const output = `.tmp/player-safe-exports/${receipt.deterministic_filename}`;
  const rendered = await plugin.app.vault.adapter.read(output);
  assert.doesNotMatch(rendered, /source_path|source_sha256|review_owner|operator-source-name/);
  const originalSource = await readFile(join(root, sourcePath), "utf8");
  await writeFile(join(root, childPath), metadata.replace("party_released: true", "party_released: false\nrelease_status: held") + "\nPublic detail.\n");
  await assert.rejects(methods.runPlayerExport.call(plugin, source), /unsafe|held|release/);
  assert.equal(await plugin.app.vault.adapter.exists(output), false);
  assert.equal(await plugin.app.vault.adapter.exists(`${output}.receipt.json`), false);
  assert.equal(await readFile(join(root, sourcePath), "utf8"), originalSource);
  assert.equal(plugin.activeChildren.size, 0);
  console.log(JSON.stringify({ status: "passed", compiled_native_methods: true, real_python_exporter: true, private_fixture_only: true, public_body_and_metadata: true, fresh_descendant_release: true, stale_outputs_removed: true, original_source_preserved: true, native_ui_observed: false }, null, 2));
} finally {
  await rm(root, { recursive: true, force: true });
}
