import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const require = createRequire(resolve("package.json"));
const esbuild = require("esbuild") as typeof import("esbuild");
// Expose the actual private view class only inside this compiled test fixture.
const source = `${readFileSync("src/main.ts", "utf8")}\nexport { ControlPlaneView };`;
const output = await esbuild.build({ stdin: { contents: source, resolveDir: resolve("src"), sourcefile: "retrieval-main.ts", loader: "ts" }, bundle: true, write: false, platform: "node", format: "cjs", external: ["obsidian"] });
const notices: string[] = [];
const obsidian = new Proxy({}, { get: (_target, key) => key === "Notice" ? class { constructor(message: string) { notices.push(message); } } : class {} });
const module = { exports: {} as Record<string, any> };
new Function("require", "module", "exports", output.outputFiles[0]!.text)((name: string) => name === "obsidian" ? obsidian : require(name), module, module.exports);
const methods = module.exports.ControlPlaneView.prototype;
function button(path: string) {
  const attrs = new Map<string, string>();
  const marker = { text: "", hidden: true, setText(value: string) { this.text = value; } };
  return { dataset: { vcFocus: `entity-${path}` }, marker, attrs,
    setAttr: (key: string, value: string) => attrs.set(key, value),
    removeAttribute: (key: string) => attrs.delete(key), querySelector: () => marker };
}
const first = "2-World/Chicago/People/NPCs/first.md";
const second = "2-World/Chicago/People/NPCs/second.md";
const buttons = [button(first), button(second)];
let focus = "";
let navigations = 0;
let opened = 0;
const view: any = Object.assign(Object.create(methods), {
  closed: false, entityQuery: "context", entityType: "npc", entityStatus: "active", entitySelectedPath: null,
  contentEl: { scrollTop: 1269, querySelectorAll: () => buttons },
  plugin: { settings: { activeRoute: "world" }, openEntityPath: async () => { opened += 1; return true; } },
  render: async () => {}, restoreFocus: (key: string) => { focus = key; }, navigate: async () => { navigations += 1; }
});
await view.openEntityResult(first);
assert.equal(view.entitySelectedPath, first);
assert.equal(buttons[0]!.attrs.get("aria-current"), "true");
assert.equal(buttons[0]!.marker.text, "Last opened");
await view.openEntityResult(second);
assert.equal(view.entitySelectedPath, second);
assert.equal(buttons[0]!.attrs.has("aria-current"), false);
assert.equal(buttons[0]!.marker.hidden, true);
assert.equal(buttons[1]!.marker.text, "Last opened");
await view.navigateTo("entity-navigator");
assert.equal(navigations, 0, "Returning to an existing lookup must not invoke the route jump that resets its scroll");
assert.deepEqual([view.entityQuery, view.entityType, view.entityStatus, view.contentEl.scrollTop], ["context", "npc", "active", 1269]);
assert.equal(focus, `entity-${second}`);
view.entitySelectedPath = "2-World/Chicago/People/NPCs/filtered-out.md";
await view.navigateTo("entity-navigator");
assert.equal(focus, "entity-search", "A hidden or removed prior result must not become a dead focus target");
view.plugin.openEntityPath = async () => false;
await view.openEntityResult(first);
assert.notEqual(view.entitySelectedPath, first, "A failed navigation is not labeled Last opened");
let finish!: (value: boolean) => void;
view.plugin.openEntityPath = () => new Promise<boolean>((done) => { finish = done; });
const pending = view.openEntityResult(first);
view.closed = true;
finish(true);
await pending;
assert.notEqual(view.entitySelectedPath, first, "Unload cannot be followed by a late selection update");
await view.openEntityResult(second);
assert.equal(opened, 2);

const pluginMethods = module.exports.default.prototype;
const plugin: any = Object.assign(Object.create(pluginMethods), { unloading: false, fileAt: (path: string) => ({ path }), openFile: async () => {} });
assert.equal(await plugin.openEntityPath(first), true);
assert.equal(await plugin.openEntityPath("9-System/outside.md"), false);
plugin.openFile = async () => { throw new Error("missing source"); };
assert.equal(await plugin.openEntityPath(first), false);

let rejectOpen!: (reason: Error) => void;
plugin.openFile = () => new Promise<void>((_resolve, reject) => { rejectOpen = reject; });
const lateView: any = Object.assign(Object.create(methods), {
  closed: false, entitySelectedPath: second, plugin, contentEl: view.contentEl
});
const noticeCount = notices.length;
const lateOpen = lateView.openEntityResult(first);
plugin.unloading = true;
lateView.closed = true;
rejectOpen(new Error("Source open failed after unload"));
await lateOpen;
assert.equal(notices.length, noticeCount, "A source-open rejection after unload must not display a retired Notice");
assert.equal(lateView.entitySelectedPath, second, "A rejected late source open cannot change Last opened");
assert.equal(await plugin.openEntityPath("9-System/outside.md"), false);
assert.equal(await plugin.openEntityPath(first), false);
assert.equal(notices.length, noticeCount, "An unloaded entrypoint must not display even an invalid-root Notice");

console.log("retrieval-runtime-tests PASS result selection, return context, failed navigation, and unload boundary");

// The World front door must remain above even a long entity result section.
const renderedSections: string[] = [];
const routeView: any = Object.assign(Object.create(methods), {
  renderRouteActions: (_container: unknown, route: string) => renderedSections.push(`${route}-actions`),
  renderEntityNavigator: () => renderedSections.push("entity-navigator")
});
routeView.renderRoute({}, "world", {});
assert.deepEqual(renderedSections, ["world-actions", "entity-navigator"]);

const mapsAction = module.exports.ACTION_BY_ID.get("open-playable-maps");
const mapsTarget = "2-World/Chicago/Maps/Playable Chicago — Fantasy Maps.md";
const navigationCalls: string[] = [];
const activity: Array<[string, boolean]> = [];
let mapsExist = true;
const mapSettings = { activeSessionRoom: "1-Campaign/Sessions/Session 9", activeSessionName: "Session 9", mapIntegrationEnabled: false };
const mapPlugin: any = Object.assign(Object.create(pluginMethods), {
  unloading: false, runningActions: new Set(), settings: mapSettings,
  fileAt: (path: string) => mapsExist && path === mapsTarget ? { path } : null,
  openFile: async (file: { path: string }) => { navigationCalls.push(file.path); },
  tryRecordRecentAction: async (id: string, success: boolean) => { activity.push([id, success]); },
  announceToViews: () => {}
});
assert.deepEqual(mapPlugin.getAvailability(mapsAction), { available: true }, "Local map navigation does not require the network map integration");
await mapPlugin.executeAction("open-playable-maps", "block");
assert.deepEqual(navigationCalls, [mapsTarget]);
assert.deepEqual(activity, [["open-playable-maps", true]]);
assert.deepEqual(mapSettings, { activeSessionRoom: "1-Campaign/Sessions/Session 9", activeSessionName: "Session 9", mapIntegrationEnabled: false });
mapsExist = false;
assert.deepEqual(mapPlugin.getAvailability(mapsAction), { available: false, reason: `Missing note: ${mapsTarget}` });
await mapPlugin.executeAction("open-playable-maps", "command");
await mapPlugin.executeAction("open-playable-maps?path=other", "protocol");
assert.deepEqual(navigationCalls, [mapsTarget], "A missing owner or parameterized action cannot create or open another note");
assert.deepEqual(activity, [["open-playable-maps", true], ["open-playable-maps", false]]);
console.log("playable-map-navigation PASS fixed owner, source guards, missing target, preserved room, and World action order");
