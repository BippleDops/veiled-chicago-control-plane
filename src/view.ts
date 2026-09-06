import { ItemView, Platform, setIcon, type TFile, WorkspaceLeaf } from "obsidian";

import { ACTION_BY_ID, CONTROL_ACTIONS, type ControlAction } from "./actions";
import { INTERFACE_CAPABILITIES, capabilityRuntimeStatus } from "./capabilities";
import { ENTITY_TYPES, filterEntityIndex, type EntityIndexEntry, type EntityType } from "./entity-navigator";
import type VeiledChicagoControlPlane from "./main";
import { ROUTE_DEFINITIONS, routeForLegacySection, RouteHistory, type PrimaryRoute } from "./navigation";
import { CAPABILITY_POLICY, CONTEXT_PROFILES } from "./operating";
import {
  attributeToken,
  ENTITY_SEARCH_DEBOUNCE_MS,
  escapeSurface,
  groupRouteActions,
  shouldGroupRouteActions,
  stableDomIdToken
} from "./ui-contract";

export const VIEW_TYPE = "veiled-chicago-control-plane";

export interface LiveState {
  latestLabel: string;
  latestFile: TFile | null;
  nextSession: number | null;
  deploymentMode: string;
  openLeadTasks: number;
  stateModified: number | null;
  activeSessionRoom: string | null;
  activeSessionName: string | null;
}

function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest('input, textarea, select, [contenteditable="true"]'));
}

export function successfulActionReceipt(action: ControlAction): { readonly label: string; readonly announcement: string } {
  switch (action.kind) {
    case "script":
      return { label: "SUCCESS", announcement: "completed" };
    case "command":
    case "integration":
      return { label: "DISPATCHED", announcement: "adapter dispatched" };
    default:
      return { label: "OPENED", announcement: "opened" };
  }
}

export class ControlPlaneView extends ItemView {
  private readonly instanceId = crypto.randomUUID().slice(0, 8);
  private readonly routeHistory: RouteHistory;
  private liveRegion: HTMLElement | null = null;
  private contextTrigger: HTMLButtonElement | null = null;
  private moreTrigger: HTMLButtonElement | null = null;
  private contextOpen = false;
  private moreOpen = false;
  private entityQuery = "";
  private entityType: EntityType | "" = "";
  private entityStatus = "";
  private renderGeneration = 0;
  private entitySearchTimer: number | null = null;
  private contextResizeObserver: ResizeObserver | null = null;
  private readonly handleKeydown = (event: KeyboardEvent): void => {
    if (event.key === "Tab" && this.contextOpen && this.trapContextFocus(event)) return;
    if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "k") {
      event.preventDefault();
      this.openCommandSearch(event.target instanceof HTMLElement ? event.target : null);
      return;
    }
    if (event.altKey && !event.metaKey && !event.ctrlKey && event.key === "ArrowLeft") {
      if (isEditableEventTarget(event.target)) return;
      event.preventDefault();
      const route = this.routeHistory.back();
      if (!route) return;
      void this.navigate(route, false);
      return;
    }
    if (event.altKey && !event.metaKey && !event.ctrlKey && event.key === "ArrowRight") {
      if (isEditableEventTarget(event.target)) return;
      event.preventDefault();
      const route = this.routeHistory.forward();
      if (!route) return;
      void this.navigate(route, false);
      return;
    }
    if (event.key === "Escape") {
      const surface = escapeSurface(this.contextOpen, this.moreOpen);
      if (surface === "context") {
        event.preventDefault();
        this.closeContext(true);
      } else if (surface === "more") {
        event.preventDefault();
        this.setMoreOpen(false, true);
      }
    }
  };

  constructor(leaf: WorkspaceLeaf, private readonly plugin: VeiledChicagoControlPlane) {
    super(leaf);
    this.routeHistory = new RouteHistory(plugin.settings.activeRoute);
  }

  getViewType(): string {
    return VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Veiled Chicago Control Plane";
  }

  getIcon(): string {
    return "radar";
  }

  async onOpen(): Promise<void> {
    this.contentEl.addEventListener("keydown", this.handleKeydown);
    await this.render();
    this.contextResizeObserver = new ResizeObserver(() => this.reconcileContextPresentation());
    this.contextResizeObserver.observe(this.contentEl);
  }

  async onClose(): Promise<void> {
    this.contentEl.removeEventListener("keydown", this.handleKeydown);
    if (this.entitySearchTimer !== null) window.clearTimeout(this.entitySearchTimer);
    this.entitySearchTimer = null;
    this.contextResizeObserver?.disconnect();
    this.contextResizeObserver = null;
  }

  async render(announcement?: string): Promise<void> {
    if (this.entitySearchTimer !== null) window.clearTimeout(this.entitySearchTimer);
    this.entitySearchTimer = null;
    const generation = ++this.renderGeneration;
    const { contentEl } = this;
    const activeElement = document.activeElement;
    const focusKey =
      activeElement instanceof HTMLElement && contentEl.contains(activeElement)
        ? activeElement.dataset.vcFocus ?? null
        : null;
    const scrollTop = contentEl.scrollTop;
    const persistentLiveRegion = this.liveRegion ?? document.createElement("div");
    persistentLiveRegion.className = "vc-control-live-region";
    persistentLiveRegion.setAttribute("role", "status");
    persistentLiveRegion.setAttribute("aria-live", "polite");
    persistentLiveRegion.setAttribute("aria-atomic", "true");
    persistentLiveRegion.remove();
    this.liveRegion = persistentLiveRegion;
    if (this.routeHistory.current !== this.plugin.settings.activeRoute) {
      this.routeHistory.push(this.plugin.settings.activeRoute);
    }
    const live = await this.plugin.readLiveState();
    if (generation !== this.renderGeneration) return;
    contentEl.empty();
    contentEl.addClass("vc-control-plane");
    contentEl.setAttr("aria-label", "Veiled Chicago campaign control plane");
    const route = ROUTE_DEFINITIONS.find((candidate) => candidate.id === this.plugin.settings.activeRoute) ?? ROUTE_DEFINITIONS[0];
    if (!route) return;

    const shell = contentEl.createDiv({ cls: "vc-control-shell" });
    const mainId = `vc-control-route-main-${this.instanceId}`;
    const skip = shell.createEl("a", { cls: "vc-control-skip-link", text: "Skip to route content", href: `#${mainId}` });
    skip.dataset.vcFocus = "skip-link";
    skip.addEventListener("click", () => {
      window.setTimeout(() => this.focusRouteHeading(), 0);
    });

    const appHeader = shell.createEl("header", { cls: "vc-control-app-header" });
    const brand = appHeader.createDiv({ cls: "vc-control-brand" });
    brand.createEl("h1", { text: "Veiled Chicago" });
    brand.createEl("p", { text: "Local campaign control plane / observed state only" });
    const commandTrigger = appHeader.createEl("button", { cls: "vc-control-command-trigger" });
    commandTrigger.type = "button";
    commandTrigger.dataset.vcFocus = "command-search";
    const commandIcon = commandTrigger.createSpan();
    commandIcon.setAttr("aria-hidden", "true");
    setIcon(commandIcon, "search");
    commandTrigger.createSpan({ text: "Search actions" });
    commandTrigger.createEl("kbd", { text: Platform.isMacOS ? "⌘ K" : "Ctrl K" });
    commandTrigger.addEventListener("click", () => this.openCommandSearch(commandTrigger));

    const grid = shell.createDiv({ cls: "vc-control-shell-grid" });
    this.renderRouteNavigation(grid, route.id);
    const main = grid.createEl("main", { cls: "vc-control-route-main", attr: { id: mainId } });
    const routeHeader = main.createEl("header", { cls: "vc-control-route-header" });
    const routeCopy = routeHeader.createDiv();
    routeCopy.createEl("h2", {
      text: route.label,
      attr: { id: `vc-control-route-heading-${this.instanceId}`, tabindex: "-1" }
    }).dataset.vcFocus = `route-heading-${route.id}`;
    routeCopy.createEl("p", { text: route.description });
    this.contextTrigger = routeHeader.createEl("button", { cls: "vc-control-context-toggle" });
    this.contextTrigger.type = "button";
    this.contextTrigger.dataset.vcFocus = "context-toggle";
    this.contextTrigger.setAttr("aria-label", "Open observed context");
    this.contextTrigger.setAttr("aria-expanded", String(this.contextOpen));
    this.contextTrigger.setAttr("aria-controls", `vc-control-context-${this.instanceId}`);
    const contextIcon = this.contextTrigger.createSpan();
    contextIcon.setAttr("aria-hidden", "true");
    setIcon(contextIcon, "panel-right-open");
    this.contextTrigger.addEventListener("click", () => this.openContext());

    this.renderRoute(main, route.id, live);
    this.renderContext(grid, live);
    this.renderBottomNavigation(shell, route.id);
    shell.appendChild(persistentLiveRegion);

    contentEl.scrollTop = scrollTop;
    if (focusKey) this.restoreFocus(focusKey);
    if (announcement) this.announce(announcement);
  }

  async navigateTo(section?: string): Promise<void> {
    if (section === "command-search") {
      const active = document.activeElement;
      const opener =
        active instanceof HTMLElement && this.contentEl.contains(active)
          ? active
          : this.contentEl.querySelector<HTMLElement>('[data-vc-focus="command-search"]') ??
            this.contentEl.querySelector<HTMLElement>(`#vc-control-route-heading-${this.instanceId}`);
      this.openCommandSearch(opener);
      return;
    }
    const target = section === "entity-navigator" ? { route: "world" as const, focusTarget: "entity-navigator" as const } : routeForLegacySection(section ?? this.plugin.settings.activeRoute);
    if (!target) return;
    await this.navigate(target.route, true, target.focusTarget);
  }

  announce(message: string): void {
    const region = this.liveRegion;
    if (!region) return;
    region.setText("");
    window.setTimeout(() => {
      if (region.isConnected) region.setText(message);
    }, 0);
  }

  private renderRouteNavigation(container: HTMLElement, activeRoute: PrimaryRoute): void {
    const nav = container.createEl("nav", {
      cls: "vc-control-route-nav",
      attr: { "aria-label": "Control plane routes" }
    });
    const list = nav.createEl("ul", { cls: "vc-control-route-nav-list" });
    for (const route of ROUTE_DEFINITIONS) {
      const item = list.createEl("li");
      const button = item.createEl("button", { cls: "vc-control-route-nav-button" });
      button.type = "button";
      button.dataset.vcFocus = `route-${route.id}`;
      if (route.id === activeRoute) button.setAttr("aria-current", "page");
      const icon = button.createSpan({ cls: "vc-control-route-nav-icon" });
      icon.setAttr("aria-hidden", "true");
      setIcon(icon, route.icon);
      button.createSpan({ cls: "vc-control-route-nav-label", text: route.label });
      button.createSpan({
        cls: "vc-control-route-count",
        text: String(CONTROL_ACTIONS.filter((action) => action.route === route.id).length)
      });
      button.addEventListener("click", () => void this.navigate(route.id));
    }
  }

  private renderBottomNavigation(container: HTMLElement, activeRoute: PrimaryRoute): void {
    const nav = container.createEl("nav", {
      cls: "vc-control-bottom-nav",
      attr: { "aria-label": "Mobile control plane routes" }
    });
    const list = nav.createEl("ul", { cls: "vc-control-bottom-nav-list" });
    for (const route of ROUTE_DEFINITIONS.filter((candidate) => candidate.mobilePrimary)) {
      const item = list.createEl("li");
      const button = item.createEl("button");
      button.type = "button";
      button.dataset.vcFocus = `mobile-route-${route.id}`;
      if (route.id === activeRoute) button.setAttr("aria-current", "page");
      const icon = button.createSpan();
      icon.setAttr("aria-hidden", "true");
      setIcon(icon, route.icon);
      button.createSpan({ text: route.mobileLabel });
      button.addEventListener("click", () => void this.navigate(route.id));
    }

    const moreItem = list.createEl("li");
    const more = moreItem.createEl("button");
    this.moreTrigger = more;
    more.type = "button";
    more.dataset.vcFocus = "mobile-more";
    more.setAttr("aria-expanded", String(this.moreOpen));
    more.setAttr("aria-controls", `vc-control-more-${this.instanceId}`);
    if (activeRoute === "tools" || activeRoute === "system") more.setAttr("aria-current", "page");
    const moreIcon = more.createSpan();
    moreIcon.setAttr("aria-hidden", "true");
    setIcon(moreIcon, "ellipsis");
    more.createSpan({ text: "More" });
    more.addEventListener("click", () => this.setMoreOpen(!this.moreOpen, false));

    const panel = nav.createDiv({
      cls: `vc-control-more-panel${this.moreOpen ? " is-open" : ""}`,
      attr: {
        id: `vc-control-more-${this.instanceId}`,
        "data-open": String(this.moreOpen),
        "aria-hidden": String(!this.moreOpen),
        "aria-label": "Additional control plane routes",
        role: "region"
      }
    });
    for (const route of ROUTE_DEFINITIONS.filter((candidate) => !candidate.mobilePrimary)) {
      const button = panel.createEl("button", { text: route.label });
      button.type = "button";
      button.dataset.vcFocus = `more-route-${route.id}`;
      if (route.id === activeRoute) button.setAttr("aria-current", "page");
      button.addEventListener("click", () => void this.navigate(route.id));
    }
  }

  private setMoreOpen(open: boolean, restoreFocus: boolean): void {
    this.moreOpen = open;
    const panel = this.contentEl.querySelector<HTMLElement>(`#vc-control-more-${this.instanceId}`);
    panel?.toggleClass("is-open", open);
    panel?.setAttr("data-open", String(open));
    panel?.setAttr("aria-hidden", String(!open));
    this.moreTrigger?.setAttr("aria-expanded", String(open));
    if (restoreFocus) window.setTimeout(() => this.moreTrigger?.focus({ preventScroll: true }), 0);
  }

  private renderRoute(container: HTMLElement, route: PrimaryRoute, live: LiveState): void {
    switch (route) {
      case "home":
        this.renderLiveSummary(container, live);
        this.renderLiveEdgeRouter(container, live);
        this.renderFavorites(container);
        this.renderRecentActions(container, 5);
        this.renderRouteActions(container, route, new Set([
          "open-latest-played",
          "open-current-state",
          "open-current-leads"
        ]));
        return;
      case "world":
        this.renderEntityNavigator(container);
        this.renderRouteActions(container, route);
        return;
      case "system":
        this.renderRouteActions(container, route);
        this.renderCapabilityInventory(container);
        this.renderContextPolicy(container);
        this.renderHealth(container);
        this.renderRecentActions(container, 20);
        this.renderTransactions(container);
        this.renderRecentRuns(container);
        return;
      default:
        this.renderRouteActions(container, route);
    }
  }

  private renderContext(container: HTMLElement, live: LiveState): void {
    const scrim = container.createDiv({
      cls: `vc-control-context-scrim${this.contextOpen ? " is-open" : ""}`,
      attr: { "data-open": String(this.contextOpen), "aria-hidden": "true" }
    });
    scrim.addEventListener("click", () => this.closeContext(true));

    const aside = container.createEl("aside", {
      cls: `vc-control-context${this.contextOpen ? " is-open" : ""}`,
      attr: {
        id: `vc-control-context-${this.instanceId}`,
        "data-open": String(this.contextOpen),
        "aria-label": "Observed campaign context",
        role: this.contextOpen ? "dialog" : "complementary",
        ...(this.contextOpen ? { "aria-modal": "true" } : {})
      }
    });
    const header = aside.createEl("header");
    header.createEl("h2", { text: "Observed context" });
    const close = header.createEl("button", { cls: "vc-control-context-close" });
    close.type = "button";
    close.dataset.vcFocus = "context-close";
    close.setAttr("aria-label", "Close observed context");
    const closeIcon = close.createSpan();
    closeIcon.setAttr("aria-hidden", "true");
    setIcon(closeIcon, "x");
    close.addEventListener("click", () => this.closeContext(true));

    const truth = aside.createEl("section", { cls: "vc-control-context-section" });
    truth.createEl("h3", { text: "Live truth" });
    const truthList = truth.createEl("dl");
    this.addMetric(truthList, "Latest", live.latestLabel);
    this.addMetric(truthList, "Deployment", live.deploymentMode);
    this.addMetric(truthList, "Next", live.nextSession === null ? "Not declared" : `Session ${live.nextSession}`);
    this.addMetric(truthList, "Lead tasks", String(live.openLeadTasks));

    const room = aside.createEl("section", { cls: "vc-control-context-section" });
    room.createEl("h3", { text: "Explicit active room" });
    room.createEl("strong", { text: live.activeSessionName ?? "Not selected" });
    room.createEl("code", { text: live.activeSessionRoom ?? "No plugin-local room is active." });

    const policy = aside.createEl("section", { cls: "vc-control-context-section" });
    policy.createEl("h3", { text: "Guardrails" });
    policy.createEl("p", {
      text: `${this.plugin.settings.activeContextProfile}; ${CAPABILITY_POLICY.aiWriteMode}; ${CAPABILITY_POLICY.canonPromotion}.`
    });
  }

  private async navigate(route: PrimaryRoute, pushHistory = true, focusTarget?: string): Promise<void> {
    if (pushHistory) this.routeHistory.push(route);
    this.contextOpen = false;
    this.moreOpen = false;
    await this.plugin.setActiveRoute(route);
    const target = focusTarget
      ? this.contentEl.querySelector<HTMLElement>(`[data-vc-section="${focusTarget}"]`)
      : null;
    if (target) {
      target.scrollIntoView({ block: "start" });
      target.focus({ preventScroll: true });
    } else {
      this.contentEl.scrollTop = 0;
      this.focusRouteHeading();
    }
    const definition = ROUTE_DEFINITIONS.find((candidate) => candidate.id === route);
    this.announce(`${definition?.label ?? route} route opened.`);
  }

  private openCommandSearch(opener: HTMLElement | null): void {
    this.announce("Command search opened.");
    this.plugin.openCommandSearch(opener, (message) => this.announce(message));
  }

  private openContext(): void {
    this.contextOpen = true;
    const aside = this.contentEl.querySelector<HTMLElement>(`#vc-control-context-${this.instanceId}`);
    const scrim = this.contentEl.querySelector<HTMLElement>(".vc-control-context-scrim");
    aside?.addClass("is-open");
    aside?.setAttr("data-open", "true");
    aside?.setAttr("role", "dialog");
    aside?.setAttr("aria-modal", "true");
    scrim?.addClass("is-open");
    scrim?.setAttr("data-open", "true");
    this.contextTrigger?.setAttr("aria-expanded", "true");
    window.setTimeout(() => aside?.querySelector<HTMLButtonElement>(".vc-control-context-close")?.focus(), 0);
  }

  private closeContext(restoreFocus: boolean): void {
    this.contextOpen = false;
    const aside = this.contentEl.querySelector<HTMLElement>(`#vc-control-context-${this.instanceId}`);
    const scrim = this.contentEl.querySelector<HTMLElement>(".vc-control-context-scrim");
    aside?.removeClass("is-open");
    aside?.setAttr("data-open", "false");
    aside?.setAttr("role", "complementary");
    aside?.removeAttribute("aria-modal");
    scrim?.removeClass("is-open");
    scrim?.setAttr("data-open", "false");
    this.contextTrigger?.setAttr("aria-expanded", "false");
    if (restoreFocus) window.setTimeout(() => this.contextTrigger?.focus({ preventScroll: true }), 0);
  }

  private trapContextFocus(event: KeyboardEvent): boolean {
    const aside = this.contentEl.querySelector<HTMLElement>(`#vc-control-context-${this.instanceId}`);
    if (!aside) return false;
    const focusable = [...aside.querySelectorAll<HTMLElement>(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
    )].filter(
      (element) =>
        !element.hasAttribute("disabled") &&
        element.getAttribute("aria-hidden") !== "true" &&
        element.getClientRects().length > 0
    );
    const first = focusable[0];
    const last = focusable.at(-1);
    if (!first || !last) return false;
    const active = document.activeElement;
    if (event.shiftKey && (active === first || !aside.contains(active))) {
      event.preventDefault();
      last.focus();
      return true;
    }
    if (!event.shiftKey && (active === last || !aside.contains(active))) {
      event.preventDefault();
      first.focus();
      return true;
    }
    return false;
  }

  private reconcileContextPresentation(): void {
    const morePanel = this.contentEl.querySelector<HTMLElement>(`#vc-control-more-${this.instanceId}`);
    if (this.moreOpen && morePanel && window.getComputedStyle(morePanel).display === "none") {
      this.setMoreOpen(false, false);
    }
    if (!this.contextOpen) return;
    const aside = this.contentEl.querySelector<HTMLElement>(`#vc-control-context-${this.instanceId}`);
    const close = aside?.querySelector<HTMLElement>(".vc-control-context-close");
    if (!aside || !close || window.getComputedStyle(close).display !== "none") return;
    const restoreHeading = aside.contains(document.activeElement);
    this.closeContext(false);
    if (restoreHeading) window.setTimeout(() => this.focusRouteHeading(), 0);
    this.announce("Observed context changed from a modal drawer to the persistent context pane.");
  }

  private focusRouteHeading(): void {
    this.contentEl.querySelector<HTMLElement>(`#vc-control-route-heading-${this.instanceId}`)?.focus({ preventScroll: true });
  }

  private restoreFocus(key: string): void {
    const target = [...this.contentEl.querySelectorAll<HTMLElement>("[data-vc-focus]")].find(
      (element) => element.dataset.vcFocus === key
    );
    if (target) window.setTimeout(() => target.focus({ preventScroll: true }), 0);
  }

  private addMetric(container: HTMLElement, label: string, value: string): void {
    const item = container.createDiv({ cls: "vc-control-metric" });
    item.createEl("dt", { text: label });
    item.createEl("dd", { text: value });
  }

  private renderLiveSummary(container: HTMLElement, live: LiveState): void {
    const header = container.createEl("section", { cls: "vc-control-hero", attr: { "aria-label": "Campaign summary" } });
    const identity = header.createDiv({ cls: "vc-control-identity" });
    identity.createDiv({ cls: "vc-control-eyebrow", text: "LOCAL / OBSERVED / NO INFERENCE" });
    identity.createEl("h2", { text: "Campaign systems online" });
    identity.createEl("p", { text: "Canonical notes, installed capabilities, and reviewed local automation in one shell." });
    const telemetry = header.createEl("dl", { cls: "vc-control-telemetry" });
    this.addMetric(telemetry, "Latest played", live.latestLabel);
    this.addMetric(telemetry, "Deployment", live.deploymentMode);
    this.addMetric(telemetry, "Next session", live.nextSession === null ? "NOT DECLARED" : `SESSION ${live.nextSession}`);
    this.addMetric(telemetry, "Open lead tasks", String(live.openLeadTasks));
    this.addMetric(telemetry, "Active room", live.activeSessionName ?? "NOT SELECTED");
  }

  private renderLiveEdgeRouter(container: HTMLElement, live: LiveState): void {
    const section = container.createEl("section", {
      cls: "vc-control-router",
      attr: { "data-vc-section": "live-edge", tabindex: "-1", "aria-label": "Live Edge Router" }
    });
    const heading = section.createDiv({ cls: "vc-control-section-heading" });
    heading.createEl("h2", { text: "Live Edge Router" });
    heading.createSpan({ text: "OBSERVE / NO INFERENCE" });
    const grid = section.createDiv({ cls: "vc-control-router-grid" });
    const facts = [
      ["Latest played", live.latestLabel],
      ["Deployment mode", live.deploymentMode],
      ["Current State next_session", live.nextSession === null ? "not declared as a positive integer" : String(live.nextSession)],
      ["Explicit active room", live.activeSessionRoom ?? "not selected"]
    ] as const;
    for (const [label, value] of facts) {
      const card = grid.createDiv({ cls: "vc-control-router-card" });
      card.createEl("strong", { text: label });
      card.createEl("span", { text: value });
    }
    const actions = section.createDiv({ cls: "vc-control-router-actions" });
    for (const id of ["open-latest-played", "open-current-state", "open-current-leads", "set-active-session-room"]) {
      const action = ACTION_BY_ID.get(id);
      if (action) this.renderActionShell(actions, action, true, "router");
    }
  }

  private renderRouteActions(container: HTMLElement, route: PrimaryRoute, excluded = new Set<string>()): void {
    const actions = CONTROL_ACTIONS.filter((action) => action.route === route && !excluded.has(action.id));
    const section = container.createEl("section", { cls: "vc-control-section" });
    const heading = section.createDiv({ cls: "vc-control-section-heading" });
    heading.createEl("h2", { text: "Route actions" });
    heading.createSpan({ text: `${actions.length} compiled controls` });
    if (!shouldGroupRouteActions(actions.length)) {
      const grid = section.createDiv({ cls: "vc-control-grid" });
      for (const action of actions) this.renderActionShell(grid, action, false, `route-${route}`);
      return;
    }

    const groups = groupRouteActions(actions);
    const groupNav = section.createEl("nav", {
      cls: "vc-control-group-nav",
      attr: { "aria-label": `${route} action groups` }
    });
    const groupLinks = groupNav.createEl("ul");
    for (const bucket of groups) {
      const groupId = `vc-control-action-group-${this.instanceId}-${route}-${attributeToken(bucket.group) ?? "group"}`;
      const item = groupLinks.createEl("li");
      const link = item.createEl("a", { href: `#${groupId}`, text: `${bucket.group} (${bucket.actions.length})` });
      link.addEventListener("click", (event) => {
        event.preventDefault();
        const target = this.contentEl.querySelector<HTMLElement>(`#${groupId}`);
        target?.scrollIntoView({ block: "start" });
        target?.focus({ preventScroll: true });
      });
    }

    for (const bucket of groups) {
      const groupId = `vc-control-action-group-${this.instanceId}-${route}-${attributeToken(bucket.group) ?? "group"}`;
      const group = section.createEl("section", { cls: "vc-control-action-group" });
      group.createEl("h3", { text: bucket.group, attr: { id: groupId, tabindex: "-1" } });
      const grid = group.createDiv({ cls: "vc-control-grid" });
      for (const action of bucket.actions) this.renderActionShell(grid, action, false, `route-${route}`);
    }
  }

  private renderActionShell(container: HTMLElement, action: ControlAction, compact: boolean, scope: string): void {
    const shell = container.createDiv({ cls: "vc-control-action-shell" });
    shell.appendChild(this.plugin.createActionButton(action, "view", `${scope}-${action.id}`, compact));
    const favorite = shell.createEl("button", { cls: "vc-control-favorite-toggle" });
    const selected = this.plugin.settings.favoriteActionIds.includes(action.id);
    favorite.type = "button";
    favorite.dataset.vcFocus = `favorite-${scope}-${action.id}`;
    favorite.setAttr("aria-label", `${selected ? "Remove" : "Add"} ${action.title} ${selected ? "from" : "to"} favorites`);
    favorite.setAttr("aria-pressed", String(selected));
    const icon = favorite.createSpan();
    icon.setAttr("aria-hidden", "true");
    setIcon(icon, "star");
    favorite.addEventListener("click", () => void this.plugin.toggleFavoriteAction(action.id));
  }

  private renderFavorites(container: HTMLElement): void {
    const section = container.createEl("section", { cls: "vc-control-favorites" });
    const header = section.createEl("header");
    header.createEl("h2", { text: "Favorites" });
    header.createSpan({ text: `${this.plugin.settings.favoriteActionIds.length} / 12` });
    const actions = this.plugin.settings.favoriteActionIds.flatMap((id) => {
      const action = ACTION_BY_ID.get(id);
      return action ? [action] : [];
    });
    section.toggleClass("is-empty", actions.length === 0);
    if (actions.length === 0) {
      section.createEl("p", { cls: "vc-control-empty", text: "Use the star beside any route action to pin it here." });
      return;
    }
    const list = section.createEl("ul", { cls: "vc-control-compact-list" });
    for (const action of actions) {
      const item = list.createEl("li");
      this.renderActionShell(item, action, true, "favorite");
    }
  }

  private renderRecentActions(container: HTMLElement, limit: number): void {
    const section = container.createEl("section", { cls: "vc-control-recents" });
    const header = section.createEl("header");
    header.createEl("h2", { text: limit === 5 ? "Recent actions" : "Activity stream" });
    header.createSpan({ text: "Plugin-local metadata only" });
    const records = this.plugin.settings.recentActions.slice(0, limit);
    section.toggleClass("is-empty", records.length === 0);
    if (records.length === 0) {
      section.createEl("p", { cls: "vc-control-empty", text: "No control-plane action has been attempted yet." });
      return;
    }
    const list = section.createEl("ol", { cls: "vc-control-compact-list" });
    for (const record of records) {
      const action = ACTION_BY_ID.get(record.actionId);
      if (!action) continue;
      const item = list.createEl("li", { cls: `vc-control-recent-item${record.success ? "" : " is-fail"}` });
      item.createEl("strong", { text: action.title });
      item.createEl("time", { text: new Date(record.timestamp).toLocaleString(), attr: { datetime: record.timestamp } });
      const resultLabel = record.success ? successfulActionReceipt(action).label : "ATTENTION";
      item.createSpan({ text: `${action.verb} / ${action.route.toUpperCase()} / ${resultLabel}` });
      item.createEl("code", { text: action.id });
    }
  }

  private renderEntityNavigator(container: HTMLElement): void {
    const headingId = `vc-control-entity-heading-${this.instanceId}`;
    const countId = `vc-control-entity-count-${this.instanceId}`;
    const resultsId = `vc-control-entity-results-${this.instanceId}`;
    const section = container.createEl("section", {
      cls: "vc-control-section",
      attr: { "data-vc-section": "entity-navigator", tabindex: "-1", "aria-labelledby": headingId }
    });
    const heading = section.createDiv({ cls: "vc-control-section-heading" });
    heading.createEl("h2", { text: "Entity Navigator", attr: { id: headingId } });
    heading.createSpan({ text: "CACHED FRONTMATTER / FIXED ROOTS" });

    const index = this.plugin.getEntityIndex();
    const toolbar = section.createDiv({ cls: "vc-control-entity-toolbar" });
    const searchLabel = toolbar.createEl("label", { cls: "vc-control-entity-search" });
    searchLabel.createSpan({ text: "Search entities" });
    const search = searchLabel.createEl("input", {
      type: "search",
      value: this.entityQuery,
      placeholder: "Title, alias, tag, status, or path"
    });
    search.dataset.vcFocus = "entity-search";
    search.setAttr("aria-controls", `${countId} ${resultsId}`);
    search.setAttr("aria-describedby", countId);

    const filters = toolbar.createDiv({ cls: "vc-control-entity-filters" });
    const typeLabel = filters.createEl("label", { cls: "vc-control-entity-filter" });
    typeLabel.createSpan({ text: "Type" });
    const typeSelect = typeLabel.createEl("select");
    typeSelect.dataset.vcFocus = "entity-type";
    typeSelect.setAttr("aria-controls", `${countId} ${resultsId}`);
    typeSelect.setAttr("aria-describedby", countId);

    const statusLabel = filters.createEl("label", { cls: "vc-control-entity-filter" });
    statusLabel.createSpan({ text: "Status" });
    const statusSelect = statusLabel.createEl("select");
    statusSelect.dataset.vcFocus = "entity-status";
    statusSelect.setAttr("aria-controls", `${countId} ${resultsId}`);
    statusSelect.setAttr("aria-describedby", countId);

    const count = section.createEl("p", { cls: "vc-control-entity-count", attr: { id: countId } });
    const results = section.createEl("ul", {
      cls: "vc-control-entity-results",
      attr: { id: resultsId, "aria-labelledby": headingId, "aria-describedby": countId }
    });
    const cancelPendingSearch = (): void => {
      if (this.entitySearchTimer !== null) window.clearTimeout(this.entitySearchTimer);
      this.entitySearchTimer = null;
      results.removeClass("is-loading");
    };
    const update = (announce = true): void => {
      const filtered = filterEntityIndex(index, {
        query: this.entityQuery,
        types: this.entityType ? [this.entityType] : [],
        statuses: this.entityStatus ? [this.entityStatus] : []
      });
      typeSelect.empty();
      typeSelect.createEl("option", { text: "All types", value: "" });
      for (const facet of filtered.facets.types) {
        typeSelect.createEl("option", { text: `${facet.label} (${facet.count})`, value: facet.value });
      }
      typeSelect.value = this.entityType;

      statusSelect.empty();
      statusSelect.createEl("option", { text: "All statuses", value: "" });
      for (const facet of filtered.facets.statuses) {
        statusSelect.createEl("option", { text: `${facet.label} (${facet.count})`, value: facet.value });
      }
      if (this.entityStatus && !filtered.facets.statuses.some((facet) => facet.value === this.entityStatus)) {
        statusSelect.createEl("option", { text: `${this.entityStatus} (0)`, value: this.entityStatus });
      }
      statusSelect.value = this.entityStatus;

      count.setText(
        filtered.truncated
          ? `Showing ${filtered.shown} of ${filtered.total} matching entities (render cap ${filtered.limit}).`
          : `Showing ${filtered.shown} of ${filtered.total} matching entities.`
      );
      results.empty();
      results.toggleClass("is-empty", filtered.items.length === 0);
      if (filtered.items.length === 0) {
        results.createEl("li", { text: "No indexed entity matches the current fixed filters." });
      } else {
        for (const entry of filtered.items) this.renderEntityResult(results, entry);
      }
      if (announce) this.announce(`${filtered.total} entities match; ${filtered.shown} shown.`);
    };
    search.addEventListener("input", () => {
      this.entityQuery = search.value;
      cancelPendingSearch();
      results.addClass("is-loading");
      this.entitySearchTimer = window.setTimeout(() => {
        this.entitySearchTimer = null;
        results.removeClass("is-loading");
        update();
      }, ENTITY_SEARCH_DEBOUNCE_MS);
    });
    typeSelect.addEventListener("change", () => {
      cancelPendingSearch();
      this.entityType = ENTITY_TYPES.includes(typeSelect.value as EntityType) ? (typeSelect.value as EntityType) : "";
      update();
    });
    statusSelect.addEventListener("change", () => {
      cancelPendingSearch();
      this.entityStatus = statusSelect.value;
      update();
    });
    update(false);
  }

  private renderEntityResult(container: HTMLElement, entry: EntityIndexEntry): void {
    const token = `${this.instanceId}-${stableDomIdToken(entry.path)}`;
    const titleId = `vc-control-entity-title-${token}`;
    const pathId = `vc-control-entity-path-${token}`;
    const badgesId = `vc-control-entity-badges-${token}`;
    const item = container.createEl("li");
    const button = item.createEl("button", { cls: "vc-control-entity-result" });
    button.type = "button";
    button.dataset.vcFocus = `entity-${entry.path}`;
    button.setAttr("aria-labelledby", titleId);
    button.setAttr("aria-describedby", `${pathId} ${badgesId}`);
    const copy = button.createSpan({ cls: "vc-control-entity-result-copy" });
    copy.createSpan({ cls: "vc-control-entity-result-title", text: entry.title, attr: { id: titleId } });
    copy.createSpan({ cls: "vc-control-entity-result-path", text: entry.path, attr: { id: pathId } });
    const badges = button.createSpan({ cls: "vc-control-entity-badges", attr: { id: badgesId } });
    badges.createSpan({ cls: "vc-control-entity-badge", text: entry.type.toUpperCase() });
    if (entry.status) badges.createSpan({ cls: "vc-control-entity-badge", text: entry.status });
    if (entry.audience) badges.createSpan({ cls: "vc-control-entity-badge", text: `AUDIENCE ${entry.audience}` });
    if (entry.canonStatus) badges.createSpan({ cls: "vc-control-entity-badge", text: `CANON ${entry.canonStatus}` });
    button.addEventListener("click", () => void this.plugin.openEntityPath(entry.path));
  }

  private renderCapabilityInventory(container: HTMLElement): void {
    const section = container.createEl("section", {
      cls: "vc-control-health vc-control-capabilities",
      attr: { "aria-label": "Interface capability registry" }
    });
    const heading = section.createDiv({ cls: "vc-control-section-heading" });
    heading.createEl("h2", { text: "Interface stack" });
    heading.createSpan({ text: "FIXED OWNERS / LOCAL STATUS / REPLACEMENT BOUNDARIES" });
    const list = section.createEl("ul", { cls: "vc-control-capability-list" });
    for (const capability of INTERFACE_CAPABILITIES) {
      const status = capabilityRuntimeStatus(capability, {
        pluginEnabled: (id) => this.plugin.pluginEnabled(id),
        commandAvailable: (id) => this.plugin.commandAvailable(id)
      });
      const item = list.createEl("li", { cls: `is-${status.state}` });
      item.createEl("span", {
        cls: "vc-control-health-state",
        text: status.state.toUpperCase()
      });
      const copy = item.createDiv({ cls: "vc-control-capability-copy" });
      copy.createEl("strong", { text: capability.capability });
      copy.createSpan({ text: `Owner: ${capability.owner}` });
      copy.createEl("small", { text: capability.boundary });
      copy.createEl("code", {
        text:
          status.required === 0
            ? "No runtime requirements"
            : `${status.available}/${status.required} fixed requirements${status.missing.length ? `; missing ${status.missing.join(", ")}` : ""}`
      });
    }
  }

  private renderRecentRuns(container: HTMLElement): void {
    const section = container.createEl("section", {
      cls: "vc-control-runs",
      attr: { "aria-label": "Recent local automation results" }
    });
    const heading = section.createDiv({ cls: "vc-control-section-heading" });
    heading.createEl("h2", { text: "Recent automation" });
    heading.createSpan({ text: "Local; vault path redacted" });

    if (this.plugin.settings.recentRuns.length === 0) {
      section.createEl("p", {
        cls: "vc-control-empty",
        text: "No automation has run from this plugin yet."
      });
      return;
    }

    const list = section.createEl("ol", { cls: "vc-control-run-list" });
    for (const run of this.plugin.settings.recentRuns) {
      const item = list.createEl("li", { cls: run.ok ? "is-pass" : "is-fail" });
      const summary = item.createEl("details");
      const label = summary.createEl("summary");
      label.createSpan({ cls: "vc-control-run-state", text: run.ok ? "PASS" : "ATTENTION" });
      label.createSpan({ cls: "vc-control-run-title", text: run.title });
      label.createEl("time", { text: new Date(run.timestamp).toLocaleString() });
      summary.createEl("pre", { text: run.output || "No output." });
    }
  }

  private renderContextPolicy(container: HTMLElement): void {
    const section = container.createEl("section", {
      cls: "vc-control-policy",
      attr: { "data-vc-section": "ai-policy", tabindex: "-1", "aria-label": "AI context policy" }
    });
    const heading = section.createDiv({ cls: "vc-control-section-heading" });
    heading.createEl("h2", { text: "AI context and capability guardrails" });
    heading.createSpan({ text: `${CAPABILITY_POLICY.aiWriteMode} / ${CAPABILITY_POLICY.canonPromotion}` });
    const phases = section.createEl("ol", { cls: "vc-control-phase-list" });
    for (const phase of ["observe", "propose", "execute"] as const) {
      const item = phases.createEl("li");
      item.createEl("strong", { text: phase.toUpperCase() });
      item.createSpan({ text: CAPABILITY_POLICY[phase] });
    }
    const profiles = section.createDiv({ cls: "vc-control-profile-grid" });
    for (const profile of CONTEXT_PROFILES) {
      const card = profiles.createEl("button", { cls: "vc-control-profile" });
      card.type = "button";
      card.dataset.vcFocus = `context-profile-${profile.id}`;
      card.toggleClass("is-active", profile.id === this.plugin.settings.activeContextProfile);
      card.setAttr("aria-pressed", String(profile.id === this.plugin.settings.activeContextProfile));
      card.createEl("strong", { text: profile.title });
      card.createEl("small", { text: "Guarded configuration; provider enforcement is not verified." });
      card.createEl("span", { text: profile.description });
      card.createEl("code", { text: `${profile.audiences.join("+")} / ${profile.retrievalScopes.join("+")}` });
      card.addEventListener("click", () => void this.plugin.setActiveContextProfile(profile.id));
    }
  }

  private renderHealth(container: HTMLElement): void {
    const section = container.createEl("section", {
      cls: "vc-control-health",
      attr: { "data-vc-section": "operations-health", tabindex: "-1", "aria-label": "Operations health" }
    });
    const heading = section.createDiv({ cls: "vc-control-section-heading" });
    heading.createEl("h2", { text: "Operations health" });
    heading.createSpan({ text: "LOCAL CAPABILITY CONTRACT" });
    const list = section.createEl("ul", { cls: "vc-control-health-list" });
    for (const check of this.plugin.getHealthChecks()) {
      const item = list.createEl("li", { cls: `is-${check.state}` });
      item.createEl("span", { cls: "vc-control-health-state", text: check.state.toUpperCase() });
      item.createEl("strong", { text: check.label });
      item.createSpan({ text: check.detail });
    }
  }

  private renderTransactions(container: HTMLElement): void {
    const section = container.createEl("section", { cls: "vc-control-transactions" });
    const heading = section.createDiv({ cls: "vc-control-section-heading" });
    heading.createEl("h2", { text: "Reviewed transactions" });
    heading.createSpan({ text: "PLUGIN-LOCAL AUDIT RECEIPTS" });
    if (this.plugin.settings.recentTransactions.length === 0) {
      section.createEl("p", { cls: "vc-control-empty", text: "No reviewed mutation has executed yet." });
      return;
    }
    const list = section.createEl("ol", { cls: "vc-control-transaction-list" });
    for (const transaction of this.plugin.settings.recentTransactions) {
      const item = list.createEl("li", { cls: transaction.ok ? "is-pass" : "is-fail" });
      item.createEl("strong", { text: transaction.ok ? "APPLIED" : "ROLLED BACK" });
      item.createSpan({ text: `${transaction.title} · ${transaction.operationCount} operation(s)` });
      item.createEl("time", { text: new Date(transaction.timestamp).toLocaleString() });
      item.createEl("code", { text: transaction.id });
    }
  }
}
