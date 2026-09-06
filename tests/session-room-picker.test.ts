import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { ACTION_BY_ID } from "../src/actions";

const require = createRequire(resolve("package.json"));
const esbuild = require("esbuild") as typeof import("esbuild");
const source = `${readFileSync("src/main.ts", "utf8")}\nexport { ControlPlaneView, SessionRoomSuggestModal };`;
const output = await esbuild.build({ stdin: { contents: source, resolveDir: resolve("src"), sourcefile: "session-room-main.ts", loader: "ts" }, bundle: true, write: false, platform: "node", format: "cjs", external: ["obsidian"] });

class ElementFixture {
  children: ElementFixture[] = [];
  attrs: Record<string, string> = {};
  dataset: Record<string, string> = {};
  events: Record<string, () => void> = {};
  text = "";
  type = "";
  cls = "";
  constructor(readonly tag = "div") {}
  createEl(tag: string, options: any = {}) {
    const child = new ElementFixture(tag);
    child.text = options.text ?? "";
    child.cls = options.cls ?? "";
    child.attrs = { ...(options.attr ?? {}) };
    this.children.push(child);
    return child;
  }
  createDiv(options: any = {}) { return this.createEl("div", options); }
  createSpan(options: any = {}) { return this.createEl("span", options); }
  setAttr(key: string, value: string) { this.attrs[key] = value; }
  addClass(value: string) { this.cls += ` ${value}`; }
  addEventListener(event: string, callback: () => void) { this.events[event] = callback; }
  prepend(child: ElementFixture) { this.children = [child, ...this.children.filter((item) => item !== child)]; }
  all(): ElementFixture[] { return [this, ...this.children.flatMap((child) => child.all())]; }
  content(): string { return this.all().map((node) => node.text).join("\n"); }
}
class FolderFixture {
  children: Array<FolderFixture | FileFixture> = [];
  name: string;
  constructor(public path: string) { this.name = path.split("/").at(-1)!; }
}
class FileFixture { constructor(readonly path: string) {} }
const modals: any[] = [];
class FuzzyModalFixture {
  modalEl = new ElementFixture();
  inputEl = new ElementFixture("input");
  placeholder = "";
  instructions: unknown;
  constructor(readonly app: unknown) { modals.push(this); }
  setPlaceholder(value: string) { this.placeholder = value; }
  setInstructions(value: unknown) { this.instructions = value; }
  onOpen() {}
  onClose() {}
  open() { this.onOpen(); }
  close() { this.onClose(); }
}
const notices: string[] = [];
const obsidian = new Proxy({
  TFolder: FolderFixture,
  TFile: FileFixture,
  FuzzySuggestModal: FuzzyModalFixture,
  Notice: class { constructor(message: string) { notices.push(message); } }
}, { get: (target, key) => Reflect.get(target, key) ?? class {} });
const module = { exports: {} as Record<string, any> };
new Function("require", "module", "exports", output.outputFiles[0]!.text)((name: string) => name === "obsidian" ? obsidian : require(name), module, module.exports);
const pluginMethods = module.exports.default.prototype;
const viewMethods = module.exports.ControlPlaneView.prototype;
const root = new FolderFixture("1-Campaign/Sessions");
const first = new FolderFixture(`${root.path}/Session 2`);
const second = new FolderFixture(`${root.path}/Session 10`);
const future = new FolderFixture(`${root.path}/Future Sessions`);
const nested = new FolderFixture(`${root.path}/Session 10/Nested`);
root.children = [second, future, first, nested, new FileFixture(`${root.path}/README.md`)];
const files = new Map<string, FolderFixture | FileFixture>([root, first, second, future, nested].map((file) => [file.path, file]));
let saves = 0;
let refreshes = 0;
const selectionReceipts: Array<[string, boolean]> = [];
const settings = { activeSessionRoom: null as string | null, activeSessionName: null as string | null, nextSession: 9, unrelatedPreference: "keep" };
const plugin: any = Object.assign(Object.create(pluginMethods), {
  unloading: false,
  settings,
  app: { vault: { getAbstractFileByPath: (path: string) => files.get(path) ?? null } },
  pendingSessionRoomModals: new Set(),
  runningActions: new Set(),
  announceToViews: () => {},
  tryRecordRecentAction: async (id: string, success: boolean) => { selectionReceipts.push([id, success]); },
  saveSettings: async () => { saves += 1; },
  refreshViews: async () => { refreshes += 1; },
  reportActionError: (_label: string, error: Error) => { notices.push(error.message); }
});

const clicked: string[][] = [];
plugin.executeAction = async (...args: string[]) => { clicked.push(args); };
const view: any = Object.assign(Object.create(viewMethods), {
  plugin, instanceId: "fixture",
  renderLiveSummary: (container: ElementFixture) => container.createEl("p", { text: "Campaign summary" }),
  renderLiveEdgeRouter: () => {}, renderFavorites: () => {}, renderRecentActions: () => {},
  renderRouteActions: (container: ElementFixture, _route: string, excluded: Set<string>) => {
    container.createEl("p", { text: "Other session tools" });
    if (_route === "session") assert.ok(excluded.has("set-active-session-room"));
  }
});
for (const route of ["home", "session"]) {
  const container = new ElementFixture();
  view.renderRoute(container, route, { nextSession: 9 });
  assert.equal(container.children[0]!.attrs["aria-label"], "Active session room", "Room selection must precede the route's other controls");
  assert.match(container.children[0]!.content(), /None selected/);
  assert.match(container.content(), /Declared next session: Session 9/);
  const button = container.all().find((node) => node.tag === "button")!;
  assert.equal(button.text, "Select active room");
  assert.equal(button.dataset.vcFocus, "active-room-select");
  assert.ok(container.all().some((node) => node.attrs.id === button.attrs["aria-describedby"]));
  button.events.click!();
}
assert.deepEqual(clicked, [["set-active-session-room", "view"], ["set-active-session-room", "view"]]);

const initial = JSON.stringify(settings);
plugin.executeAction = pluginMethods.executeAction;
await plugin.executeAction("set-active-session-room", "block");
const canceled = modals.at(-1)!;
assert.deepEqual(canceled.getItems().map((choice: any) => choice.displayName), ["Session 2", "Session 10"]);
assert.match(canceled.modalEl.content(), /No active room selected/);
canceled.close();
assert.equal(JSON.stringify(settings), initial, "Cancel must preserve the complete settings object");
assert.equal(saves, 0);
assert.equal(selectionReceipts.length, 0, "Opening/canceling a Markdown picker cannot persist an activity receipt");
assert.equal(plugin.pendingSessionRoomModals.size, 0);

plugin.openSessionRoomSelector();
const chooser = modals.at(-1)!;
chooser.onChooseItem(chooser.getItems()[1]);
await new Promise((done) => setImmediate(done));
assert.equal(settings.activeSessionRoom, second.path);
assert.equal(settings.activeSessionName, second.name);
assert.equal(settings.nextSession, 9);
assert.equal(settings.unrelatedPreference, "keep");
assert.deepEqual([saves, refreshes], [1, 1]);
assert.deepEqual(selectionReceipts, [["set-active-session-room", true]], "Only the actual selection records a successful action");
chooser.close();
const selectedContainer = new ElementFixture();
view.renderActiveSessionRoom(selectedContainer, { nextSession: 9 });
assert.match(selectedContainer.content(), /Session 10/);
assert.equal(selectedContainer.all().find((node) => node.tag === "button")?.text, "Change active room");
plugin.openSessionRoomSelector();
const current = modals.at(-1)!;
const currentRow = new ElementFixture();
current.renderSuggestion({ item: current.getItems()[1] }, currentRow);
assert.match(currentRow.content(), /Current room/);
assert.equal(currentRow.attrs["aria-current"], "true");
const otherRow = new ElementFixture();
current.renderSuggestion({ item: current.getItems()[0] }, otherRow);
assert.equal(otherRow.attrs["aria-current"], undefined);
const selectedSettings = JSON.stringify(settings);
current.close();
assert.equal(JSON.stringify(settings), selectedSettings);

const choice = { roomPath: first.path, displayName: first.name };
const baseline = { roomPath: settings.activeSessionRoom, displayName: settings.activeSessionName };
files.delete(first.path);
await assert.rejects(plugin.selectExistingSessionRoom(choice, baseline, first), /no longer exists/);
files.set(first.path, new FolderFixture(first.path));
await assert.rejects(plugin.selectExistingSessionRoom(choice, baseline, first), /was replaced/);
files.set(first.path, first);
first.name = "Renamed";
await assert.rejects(plugin.selectExistingSessionRoom(choice, baseline, first), /folder name|changed|match/i);
first.name = "Session 2";
await assert.rejects(plugin.selectExistingSessionRoom(choice, { roomPath: null, displayName: null }, first), /active room changed/);
await assert.rejects(plugin.selectExistingSessionRoom({ roomPath: future.path, displayName: future.name }), /aggregate|reserved|direct|future/i);
assert.equal(JSON.stringify(settings), selectedSettings);
assert.equal(saves, 1, "Refused stale choices cannot write settings");
plugin.unloading = true;
await plugin.selectExistingSessionRoom(choice, baseline, first);
assert.equal(JSON.stringify(settings), selectedSettings);
plugin.unloading = false;
files.delete(second.path);
const staleContainer = new ElementFixture();
view.renderActiveSessionRoom(staleContainer, { nextSession: null });
assert.match(staleContainer.content(), /None selected/);
assert.match(staleContainer.content(), /saved room is unavailable/);
assert.equal(staleContainer.all().find((node) => node.tag === "button")?.text, "Select active room");

let pickerOpened = 0;
plugin.openSessionRoomSelector = () => { pickerOpened += 1; };
const picker = ACTION_BY_ID.get("set-active-session-room")!;
await plugin.performAction(picker);
assert.equal(pickerOpened, 1);
await assert.rejects(plugin.performAction({ ...picker, target: second.path }), /fixed active-room chooser/);
assert.equal(pickerOpened, 1, "An embedded assignment cannot dispatch the chooser");
console.log("session-room-picker-tests PASS visible Home/Session selection, current marker, cancel preservation, explicit selection, stale folder/selection refusals, unload and fixed picker dispatch; fixture API, not native Obsidian");
