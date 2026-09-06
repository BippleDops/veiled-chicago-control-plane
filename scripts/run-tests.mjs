import { Buffer } from "node:buffer";

import esbuild from "esbuild";

const testEntries = [
  "tests/action-policy.test.ts",
  "tests/session-room-picker.test.ts",
  "tests/control-block-lifecycle.test.ts",
  "tests/accessibility-contract.test.ts",
  "tests/evidence-ledger.test.ts",
  "tests/capture-drafts.test.ts",
  "tests/session-lifecycle.test.ts",
  "tests/table-operations.test.ts",
  "tests/vc4-operations.test.ts",
  "tests/vc4-rehearsal.test.ts",
  "tests/world-state.test.ts",
  "tests/ai-workbench.test.ts",
  "tests/played-evidence-runtime.test.ts",
  "tests/operating.test.ts",
  "tests/navigation.test.ts",
  "tests/entity-navigator.test.ts",
  "tests/retrieval-runtime.test.ts",
  "tests/ui-contract.test.ts",
  "tests/web-viewer.test.ts",
  "tests/style-contract.test.ts",
  "tests/process-env.test.ts",
  "tests/player-handoff-runtime.test.ts",
  "tests/modal-focus.test.ts",
  "tests/plugin-unload.test.ts",
  "tests/review-boundaries.test.ts",
  "tests/ledger-review-runtime.test.ts",
  "tests/managed-evidence-runtime.test.ts",
  "tests/session-workflow-runtime.test.ts"
];

for (const entryPoint of testEntries) {
  const result = await esbuild.build({
    entryPoints: [entryPoint],
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node20",
    write: false,
    logLevel: "silent"
  });

  const output = result.outputFiles[0];
  if (!output) throw new Error(`The ${entryPoint} bundle was not produced.`);

  const source = Buffer.from(output.contents).toString("base64");
  await import(`data:text/javascript;base64,${source}`);
}
