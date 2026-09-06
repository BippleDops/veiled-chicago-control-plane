import { Buffer } from "node:buffer";
import { readdirSync } from "node:fs";
import { join } from "node:path";

import esbuild from "esbuild";

const TEST_DIRECTORY = "tests";
const TEST_PATTERN = /\.test\.ts$/;

const testEntries = readdirSync(TEST_DIRECTORY, { withFileTypes: true })
  .filter((entry) => entry.isFile() && TEST_PATTERN.test(entry.name))
  .map((entry) => join(TEST_DIRECTORY, entry.name))
  .sort();

if (testEntries.length === 0) {
  console.error(`No ${TEST_PATTERN} files were found in ${TEST_DIRECTORY}/.`);
  process.exit(1);
}

const failures = [];
for (const entryPoint of testEntries) {
  const started = performance.now();
  try {
    const result = await esbuild.build({
      entryPoints: [entryPoint],
      bundle: true,
      format: "esm",
      platform: "node",
      target: "node22",
      write: false,
      logLevel: "silent"
    });
    const output = result.outputFiles[0];
    if (!output) throw new Error(`The ${entryPoint} bundle was not produced.`);
    const source = Buffer.from(output.contents).toString("base64");
    await import(`data:text/javascript;base64,${source}`);
    console.log(`PASS ${entryPoint} (${Math.round(performance.now() - started)} ms)`);
  } catch (error) {
    failures.push(entryPoint);
    console.error(`FAIL ${entryPoint} (${Math.round(performance.now() - started)} ms)`);
    console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  }
}

console.log(`${testEntries.length - failures.length}/${testEntries.length} test files passed`);
if (failures.length > 0) {
  console.error(`failed: ${failures.join(", ")}`);
  process.exit(1);
}
