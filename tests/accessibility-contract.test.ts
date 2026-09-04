import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const main = readFileSync("src/main.ts", "utf8");
const workflow = readFileSync("src/workflow-ui.ts", "utf8");
const styles = readFileSync("styles.css", "utf8");

assert.match(workflow, /function restoreDurableFocus\(/);
assert.match(workflow, /activeModal\?\.isConnected/);
assert.match(workflow, /\[data-vc-focus\]/);
assert.match(main, /modalChainOpener/);
assert.match(main, /focusOpener/);
assert.match(main, /window\.setTimeout\(\(\) => cancel\.focus\(\), 0\)/);

assert.match(workflow, /cls: "vc-control-proposal-status"/);
assert.match(workflow, /role: "status", "aria-live": "polite"/);
assert.match(workflow, /Review ready\. Target and evidence baselines are captured\./);
assert.match(main, /transaction \$\{proposal\.id\} recorded/);
assert.match(main, /Rollback completed/);

assert.match(workflow, /tabindex: "0", "aria-label": `Proposed contents for \$\{operation\.path\}`/);
assert.match(main, /tabindex: "0", "aria-label": `\$\{run\.title\} automation output`/);
assert.match(styles, /pre\[tabindex\]:focus-visible/);

assert.match(styles, /@media \(pointer: coarse\)[\s\S]*?vc-control-workflow-modal[\s\S]*?min-height: 44px/);
assert.match(styles, /vc-control-settings :is\(button, input, select, textarea, \.checkbox-container, \.mod-toggle\)/);
assert.match(styles, /@container vc-control-plane \(max-width: 30rem\)[\s\S]*?-webkit-line-clamp: unset/);
assert.match(styles, /@media \(prefers-reduced-motion: reduce\)/);
assert.match(styles, /@media \(prefers-reduced-transparency: reduce\)/);
assert.match(styles, /@media \(forced-colors: active\)/);

console.log("accessibility-contract-tests PASS durable focus, announcements, scroll regions, coarse targets, and reflow");
