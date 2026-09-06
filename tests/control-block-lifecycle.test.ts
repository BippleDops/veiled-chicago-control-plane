import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const require = createRequire(resolve("package.json"));
const esbuild = require("esbuild") as typeof import("esbuild");
const source = `${readFileSync("src/main.ts", "utf8")}\nexport { ControlBlockRenderChild };`;
const output = await esbuild.build({ stdin: { contents: source, resolveDir: resolve("src"), sourcefile: "block-main.ts", loader: "ts" }, bundle: true, write: false, platform: "node", format: "cjs", external: ["obsidian"] });

class ElementFixture {
  children: ElementFixture[] = [];
  attrs: Record<string, string> = {};
  dataset: Record<string, string> = {};
  events = new Map<string, Set<() => void>>();
  parent: ElementFixture | null = null;
  connected = false;
  textContent = "";
  className = "";
  type = "";
  constructor(readonly tag = "div") {}
  get id() { return this.attrs.id ?? ""; }
  get isConnected(): boolean { return this.parent ? this.parent.isConnected : this.connected; }
  createEl(tag: string, options: any = {}) {
    const child = new ElementFixture(tag);
    child.textContent = options.text ?? "";
    child.className = options.cls ?? "";
    child.attrs = { ...(options.attr ?? {}) };
    return this.appendChild(child);
  }
  createDiv(options: any = {}) { return this.createEl("div", options); }
  createSpan(options: any = {}) { return this.createEl("span", options); }
  appendChild(child: ElementFixture) { child.parent = this; this.children.push(child); return child; }
  setAttr(key: string, value: string) { this.attrs[key] = value; }
  setAttribute(key: string, value: string) { this.setAttr(key, value); }
  removeAttribute(key: string) { delete this.attrs[key]; }
  setText(value: string) { this.textContent = value; }
  addClass(value: string) { this.className += ` ${value}`; }
  toggleClass(value: string, enabled: boolean) {
    this.className = this.className.split(/\s+/).filter((name) => name && name !== value).concat(enabled ? [value] : []).join(" ");
  }
  addEventListener(event: string, callback: () => void) {
    if (!this.events.has(event)) this.events.set(event, new Set());
    this.events.get(event)!.add(callback);
  }
  removeEventListener(event: string, callback: () => void) { this.events.get(event)?.delete(callback); }
  click() { for (const callback of this.events.get("click") ?? []) callback(); }
  focus() { documentFixture.activeElement = this; }
  empty() { for (const child of this.children) child.parent = null; this.children = []; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this); this.parent = null; }
  all(): ElementFixture[] { return [this, ...this.children.flatMap((child) => child.all())]; }
  querySelector(selector: string): ElementFixture | null {
    return this.all().slice(1).find((child) => selector.startsWith(".")
      ? child.className.split(/\s+/).includes(selector.slice(1))
      : selector.startsWith("#") ? child.id === selector.slice(1) : child.tag === selector) ?? null;
  }
  content() { return this.all().map((node) => node.textContent).join("\n"); }
}
class ChildFixture {
  loaded = false;
  cleanups: Array<() => void> = [];
  constructor(readonly containerEl: ElementFixture) {}
  load() { if (!this.loaded) { this.loaded = true; (this as any).onload(); } }
  unload() { if (this.loaded) { this.loaded = false; (this as any).onunload(); for (const cleanup of this.cleanups.splice(0)) cleanup(); } }
  registerDomEvent(element: ElementFixture, event: string, callback: () => void) {
    element.addEventListener(event, callback);
    this.cleanups.push(() => element.removeEventListener(event, callback));
  }
}
class FolderFixture {
  name: string;
  constructor(public path: string) { this.name = path.split("/").at(-1)!; }
}
class FileFixture { constructor(readonly path: string) {} }
const documentFixture = { createElement: (tag: string) => new ElementFixture(tag), activeElement: null as ElementFixture | null };
(globalThis as any).document = documentFixture;
const obsidian = new Proxy({ MarkdownRenderChild: ChildFixture, TFolder: FolderFixture, TFile: FileFixture, setIcon: () => {} }, { get: (target, key) => Reflect.get(target, key) ?? class {} });
const module = { exports: {} as Record<string, any> };
new Function("require", "module", "exports", output.outputFiles[0]!.text)((name: string) => name === "obsidian" ? obsidian : require(name), module, module.exports);
const methods = module.exports.default.prototype;
const room = new FolderFixture("1-Campaign/Sessions/Session 7");
const files = new Map<string, any>([[room.path, room]]);
const calls: string[][] = [];
const plugin: any = Object.assign(Object.create(methods), {
  unloading: false, refreshTimer: null,
  settings: { activeSessionRoom: null, activeSessionName: null },
  app: { vault: { getAbstractFileByPath: (path: string) => files.get(path) ?? null }, workspace: { getLeavesOfType: () => [], detachLeavesOfType: () => {} } },
  mountedControlBlocks: new Set(), runningActions: new Set(),
  updateStatusButton: async () => {}, executeAction: async (...args: string[]) => { calls.push(args); },
  clearManagedProfiles: () => {}, restoreWorkflowDom: () => {},
  activeChildren: new Set(), pendingConfirmationModals: new Set(), pendingWorkflowModals: new Set(), pendingProposalModals: new Set(), pendingPlayerPreviewModals: new Set(), pendingCommandSearchModals: new Set(), pendingSessionRoomModals: new Set()
});
const mount = (connected = true, text = "actions: set-active-session-room, open-active-session-control") => {
  const host = new ElementFixture(); host.connected = connected;
  const child = new module.exports.ControlBlockRenderChild(host, plugin, text);
  child.load();
  return { host, child };
};
const { host, child } = mount();
assert.equal(plugin.mountedControlBlocks.size, 1);
const status = host.querySelector(".vc-control-block-room")!;
assert.equal(status.attrs.role, "status");
assert.match(status.textContent, /None selected/);
const buttons = host.all().filter((node) => node.tag === "button");
const picker = buttons.find((button) => button.dataset.action === "set-active-session-room")!;
const open = buttons.find((button) => button.dataset.action === "open-active-session-control")!;
assert.equal(open.attrs["aria-disabled"], "true");
assert.match(open.content(), /No explicit active session room/);
picker.focus(); picker.click();
assert.deepEqual(calls, [["set-active-session-room", "block"]]);
const initialDescription = open.attrs["aria-describedby"]!.split(" ")[0];
files.set(`${room.path}/Session 7 Control Room.md`, new FileFixture(`${room.path}/Session 7 Control Room.md`));
plugin.settings.activeSessionRoom = room.path; plugin.settings.activeSessionName = room.name;
await plugin.refreshViews();
assert.match(status.textContent, /Active session room: Session 7/);
assert.equal(open.attrs["aria-disabled"], "false");
assert.equal(open.attrs["aria-describedby"], initialDescription);
assert.equal(open.attrs.title, undefined);
assert.doesNotMatch(open.content(), /Unavailable|UNAVAILABLE/);
assert.equal(host.all().filter((node) => node.tag === "button")[0], buttons[0], "Refresh must keep existing buttons");
assert.equal(documentFixture.activeElement, picker, "Refresh must preserve keyboard focus");
plugin.settings.activeSessionRoom = null; plugin.settings.activeSessionName = null;
await plugin.refreshViews();
assert.match(status.textContent, /None selected/);
assert.equal(open.attrs["aria-disabled"], "true");
assert.match(open.content(), /No explicit active session room/);
for (const id of open.attrs["aria-describedby"]!.split(" ")) assert.ok(open.querySelector(`#${id}`), "Every description reference must resolve after refresh");
for (let i = 0; i < 20; i += 1) await plugin.refreshViews();
assert.equal(picker.events.get("click")?.size, 1, "Repeated refresh must not accumulate listeners");
assert.equal(host.all().filter((node) => node.tag === "button").length, 2);
plugin.settings.activeSessionRoom = room.path; plugin.settings.activeSessionName = room.name;
files.delete(room.path);
await plugin.refreshViews();
assert.match(status.textContent, /None selected.*saved room is unavailable/);
assert.equal(open.attrs["aria-disabled"], "true");
files.set(room.path, room);
plugin.settings.activeSessionRoom = null; plugin.settings.activeSessionName = null;
child.unload();
assert.equal(plugin.mountedControlBlocks.size, 0);
assert.equal(child.buttons.size, 0);
assert.equal(child.roomStatus, null);
picker.click(); assert.equal(calls.length, 1, "Disposed block listeners must be removed");
await plugin.refreshViews();
host.connected = false; child.load();
assert.equal(child.loaded, true, "A reused Markdown child may load before its host reconnects");
assert.equal(plugin.mountedControlBlocks.size, 1);
child.unload();

const detached = mount();
detached.host.connected = false;
await plugin.refreshViews();
assert.equal(plugin.mountedControlBlocks.size, 0, "Previously mounted detached hosts must leave the refresh registry");
assert.equal(detached.child.loaded, false);
const pending = mount(false);
await plugin.refreshViews();
assert.equal(pending.child.loaded, true, "Markdown may load its child before inserting the host");
pending.host.connected = true; await plugin.refreshViews();
pending.child.unload(); assert.equal(plugin.mountedControlBlocks.size, 0);
const ordinary = mount(true, "actions: open-control-plane");
assert.equal(ordinary.host.querySelector(".vc-control-block-room"), null);
ordinary.child.unload();
const malformed = mount(true, "actions: set-active-session-room\nroom: Session 7");
assert.match(malformed.host.content(), /Invalid vcg-control block/);
assert.equal(plugin.mountedControlBlocks.size, 0);
malformed.child.unload();
const final = mount(); const finalButton = final.host.querySelector("button")!;
plugin.onunload();
assert.equal(plugin.mountedControlBlocks.size, 0);
assert.equal(final.child.loaded, false);
finalButton.click(); assert.equal(calls.length, 1, "Plugin unload must remove remaining block listeners");
await plugin.refreshViews();
console.log("Control block lifecycle passed: live room state, stable focus, disposal, detached hosts, and unload.");
