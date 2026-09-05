import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerModalFocusTrap } from "../src/modal-focus";

const document = { activeElement: null as HTMLElement | null };
interface ControlState {
  name: string;
  tabIndex: number;
  disabled: boolean;
  excluded: boolean;
  rendered: boolean;
  visible: boolean;
}
function control(name: string): { element: HTMLElement; state: ControlState } {
  const state = { name, tabIndex: 0, disabled: false, excluded: false, rendered: true, visible: true };
  const element = {
    get tabIndex() { return state.tabIndex; },
    matches: () => state.disabled,
    closest: () => state.excluded ? {} : null,
    getClientRects: () => state.rendered ? [{}] : [],
    checkVisibility: () => state.visible,
    focus: () => { document.activeElement = element as unknown as HTMLElement; }
  } as unknown as HTMLElement;
  return { element, state };
}
const summary = control("summary");
const collapsedPreview = control("collapsed preview");
collapsedPreview.state.rendered = false;
const cancel = control("cancel");
const execute = control("execute");
const background = control("background");
let controls = [summary.element, collapsedPreview.element, cancel.element, execute.element];
const handlers = new Map<string, (event: KeyboardEvent) => boolean>();
const modalEl = {
  isConnected: true, tabIndex: 0, ownerDocument: document,
  querySelectorAll: () => controls,
  focus: () => { document.activeElement = modalEl as unknown as HTMLElement; }
};
registerModalFocusTrap({
  modalEl,
  scope: { register: (modifiers: string[], key: string, handler: (event: KeyboardEvent) => boolean) => handlers.set(`${modifiers.join("+")}:${key}`, handler) }
} as unknown as Parameters<typeof registerModalFocusTrap>[0]);

function tab(shiftKey = false): { prevented: boolean; consumed: boolean } {
  let prevented = false;
  const event = { shiftKey, preventDefault: () => { prevented = true; } } as KeyboardEvent;
  const handler = handlers.get(`${shiftKey ? "Shift" : ""}:Tab`);
  assert.ok(handler);
  return { consumed: handler(event) === false, prevented };
}

assert.deepEqual([...handlers.keys()], [":Tab", "Shift:Tab"], "Escape remains owned by the native modal scope");
cancel.element.focus();
const expected = [execute.element, summary.element, cancel.element, execute.element, summary.element, cancel.element, execute.element];
for (const next of expected) {
  assert.deepEqual(tab(), { consumed: true, prevented: true });
  assert.equal(document.activeElement, next);
}
summary.element.focus();
tab(true);
assert.equal(document.activeElement, execute.element, "Shift-Tab wraps at the first control");

for (const flag of ["disabled", "excluded"] as const) {
  execute.state[flag] = true;
  cancel.element.focus();
  tab();
  assert.equal(document.activeElement, summary.element, `Skip ${flag} control`);
  execute.state[flag] = false;
}
execute.state.visible = false;
cancel.element.focus();
tab();
assert.equal(document.activeElement, summary.element, "Skip CSS-hidden/transparent control");
execute.state.visible = true;
execute.state.tabIndex = -1;
cancel.element.focus();
tab();
assert.equal(document.activeElement, summary.element, "Skip negative tabindex control");
execute.state.tabIndex = 0;

collapsedPreview.state.rendered = true;
summary.element.focus();
tab();
assert.equal(document.activeElement, collapsedPreview.element, "Expanded previews become keyboard reachable without reopening");
collapsedPreview.state.rendered = false;
tab();
assert.equal(document.activeElement, summary.element, "Focus recovers when the active preview is collapsed");

background.element.focus();
tab(true);
assert.equal(document.activeElement, execute.element, "Escaped focus returns to the last control on Shift-Tab");
background.element.focus();
tab();
assert.equal(document.activeElement, summary.element, "Escaped focus returns to the first control on Tab");

execute.state.tabIndex = 1;
cancel.state.tabIndex = 2;
background.element.focus();
tab();
assert.equal(document.activeElement, execute.element, "Honor positive tabindex ordering");
tab();
assert.equal(document.activeElement, cancel.element);

controls = [];
tab();
assert.equal(document.activeElement, modalEl);
assert.equal(modalEl.tabIndex, -1);
modalEl.isConnected = false;
background.element.focus();
assert.deepEqual(tab(), { consumed: false, prevented: false });
assert.equal(document.activeElement, background.element, "Closed modal cannot retain focus");

const workflow = readFileSync("src/workflow-ui.ts", "utf8");
const main = readFileSync("src/main.ts", "utf8");
assert.equal(workflow.match(/registerModalFocusTrap\(this\)/g)?.length, 4, "Form, proposal, recipient-preview and evidence-preview modals register the tested scope policy");
assert.match(main, /class ConfirmActionModal[\s\S]*?super\(app\);\s*registerModalFocusTrap\(this\)/);
console.log("modal-focus-tests PASS native Tab scope, forward/backward wrapping, hidden and dynamic controls, empty/closed modal behavior");
