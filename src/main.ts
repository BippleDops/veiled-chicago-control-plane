import {
  App,
  FileView,
  FileSystemAdapter,
  FuzzySuggestModal,
  MarkdownRenderer,
  MarkdownView,
  Modal,
  Notice,
  Platform,
  Plugin,
  setIcon,
  TFile,
  TFolder,
  type FuzzyMatch,
  WorkspaceLeaf
} from "obsidian";
import { execFile, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";

import {
  ACTION_BY_ID,
  CONTROL_ACTIONS,
  MANAGED_PROFILE_CLASSES,
  parseControlBlock,
  profilesForPath,
  type ActionSource,
  type ControlAction
} from "./actions";
import { ControlActionSearchModal } from "./command-search";
import { buildEntityIndex, deriveEntityType, ENTITY_ROOT_REGISTRY, type EntityIndexEntry } from "./entity-navigator";
import { normalizeEnvironmentSettings } from "./environment";
import { buildHealthChecks, type HealthCheck } from "./health";
import { isPrimaryRoute, normalizeFavoriteActionIds, normalizeRecentActions, type PrimaryRoute } from "./navigation";
import {
  buildDeclarationProposal,
  buildEventProposal,
  buildManagedNoteProposal,
  buildQuickCaptureProposal,
  buildRunProposal,
  buildSessionRoomProposal,
  buildTranscriptionRequestProposal,
  collectRunSelectionEvidence,
  MANAGED_NOTE_SCHEMAS,
  normalizeSessionDisplayName,
  normalizeSessionRoomPath,
  parseExplicitNextSession,
  validateControlResult,
  type ControlResult,
  type ContextProfileId,
  type MutationProposal
} from "./operating";
import { sessionControlRoomPath, VAULT_PATHS } from "./paths";
import {
  asRecord,
  DEFAULT_SETTINGS,
  isContextProfileId,
  isRunRecord,
  isTransactionRecord,
  type ControlPlaneSettings,
  type RunRecord,
  type TransactionRecord
} from "./settings";
import { ControlPlaneSettingTab } from "./settings-tab";
import { TransactionBroker } from "./transactions";
import { attributeToken, normalizeStartupSurface, parseAdStatblock, sanitizeAdStatblockMarkdown } from "./ui-contract";
import { ControlPlaneView, successfulActionReceipt, VIEW_TYPE, type LiveState } from "./view";
import {
  CoreWebViewerController,
  isSafeMapUrl,
  resolveWebViewerActionUrl,
  WEB_VIEWER_CANCELLED_MESSAGE
} from "./web-viewer";
import { ProposalReviewModal, WorkflowFormModal, type WorkflowField, type WorkflowValues } from "./workflow-ui";

const CURRENT_STATE_PATH = VAULT_PATHS.currentState;
const CURRENT_LEADS_PATH = VAULT_PATHS.currentLeads;
const APPROVED_AUDIO_EXTENSIONS = new Set(["aac", "flac", "m4a", "mp3", "ogg", "wav", "webm"]);

interface Availability {
  available: boolean;
  reason?: string;
}

interface SessionRoomChoice {
  roomPath: string;
  displayName: string;
}

interface CommandManagerCompat {
  findCommand?: (id: string) => unknown;
  executeCommandById?: (id: string) => boolean;
  commands?: Record<string, unknown>;
}

interface PluginManagerCompat {
  enabledPlugins?: ReadonlySet<string>;
  plugins?: Record<string, unknown>;
}

function wikilinkTarget(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = value.match(/\[\[([^|\]#]+)(?:#[^|\]]*)?(?:\|[^\]]*)?\]\]/);
  return match?.[1]?.trim() || null;
}

function wikilinkLabel(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = value.match(/\[\[[^\]]+\|([^\]]+)\]\]/);
  if (match?.[1]) return match[1].trim();
  return wikilinkTarget(value)?.split("/").pop() ?? null;
}

function normalizeDeployment(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) return "UNDECLARED";
  return value.trim().replace(/[-_]+/g, " ").toUpperCase();
}

function stringValue(values: WorkflowValues, id: string): string {
  const value = values[id];
  return typeof value === "string" ? value : "";
}

function isEventStatus(value: string): value is "confirmed" | "contested" | "unknown" {
  return value === "confirmed" || value === "contested" || value === "unknown";
}

function isAudience(value: string): value is "dm" | "players" | "both" {
  return value === "dm" || value === "players" || value === "both";
}

class ConfirmActionModal extends Modal {
  private confirmed = false;

  constructor(
    app: App,
    private readonly message: string,
    private readonly onConfirm: () => void,
    private readonly onDismiss: (confirmed: boolean) => void
  ) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("vc-control-confirm-modal");
    const titleId = `vcg-confirm-title-${crypto.randomUUID()}`;
    const descriptionId = `vcg-confirm-description-${crypto.randomUUID()}`;
    this.titleEl.id = titleId;
    this.titleEl.setText("Confirm local action");
    this.contentEl.createEl("p", { text: this.message, attr: { id: descriptionId } });
    this.modalEl.setAttr("aria-labelledby", titleId);
    this.modalEl.setAttr("aria-describedby", descriptionId);
    this.contentEl.createEl("p", {
      cls: "vc-control-confirm-note",
      text: "Only the named allowlisted action will run. No note content can supply a shell command."
    });
    const footer = this.contentEl.createDiv({ cls: "vc-control-confirm-actions" });
    const cancel = footer.createEl("button", { text: "Cancel" });
    cancel.type = "button";
    cancel.addEventListener("click", () => this.close());
    const confirm = footer.createEl("button", { cls: "mod-cta", text: "Run action" });
    confirm.type = "button";
    confirm.addEventListener("click", () => {
      this.confirmed = true;
      this.close();
      this.onConfirm();
    });
    window.setTimeout(() => confirm.focus(), 0);
  }

  onClose(): void {
    this.onDismiss(this.confirmed);
    this.contentEl.empty();
  }
}

class SessionRoomSuggestModal extends FuzzySuggestModal<SessionRoomChoice> {
  constructor(
    app: App,
    private readonly choices: readonly SessionRoomChoice[],
    private readonly onChoose: (choice: SessionRoomChoice) => void,
    private readonly onDismiss: () => void
  ) {
    super(app);
    this.setPlaceholder("Select an existing session folder…");
    this.setInstructions([
      { command: "↑↓", purpose: "navigate" },
      { command: "↵", purpose: "select existing folder" },
      { command: "esc", purpose: "close" }
    ]);
  }

  onOpen(): void {
    super.onOpen();
    this.modalEl.addClass("vc-control-session-room-modal");
    this.inputEl.setAttr("aria-label", "Select an existing direct-child session folder");
  }

  getItems(): SessionRoomChoice[] {
    return [...this.choices];
  }

  getItemText(choice: SessionRoomChoice): string {
    return `${choice.displayName} ${choice.roomPath}`;
  }

  renderSuggestion({ item: choice }: FuzzyMatch<SessionRoomChoice>, element: HTMLElement): void {
    element.createEl("strong", { text: choice.displayName });
    element.createEl("small", { text: choice.roomPath });
  }

  onChooseItem(choice: SessionRoomChoice): void {
    this.onChoose(choice);
  }

  onClose(): void {
    super.onClose();
    this.onDismiss();
  }
}

export default class VeiledChicagoControlPlane extends Plugin {
  settings: ControlPlaneSettings = { ...DEFAULT_SETTINGS };
  private readonly runningActions = new Set<string>();
  private readonly profileAssignments = new Map<HTMLElement, Set<string>>();
  private readonly attributeAssignments = new Map<HTMLElement, Map<string, string | null>>();
  private readonly tabSelectSnapshots = new Map<HTMLSelectElement, { bound: string | null; controls: string | null }>();
  private readonly tabBoxSnapshots = new Map<HTMLElement, { id: string | null; ready: string | null }>();
  private readonly tabPanelSnapshots = new Map<HTMLElement, { hidden: string | null; ariaHidden: string | null }>();
  private readonly insertedStateLabels = new Set<HTMLElement>();
  private readonly activeChildren = new Set<ChildProcess>();
  private readonly pendingConfirmationModals = new Set<ConfirmActionModal>();
  private readonly pendingWorkflowModals = new Set<WorkflowFormModal>();
  private readonly pendingProposalModals = new Set<ProposalReviewModal>();
  private readonly pendingCommandSearchModals = new Set<ControlActionSearchModal>();
  private readonly pendingSessionRoomModals = new Set<SessionRoomSuggestModal>();
  private commandSearchRefreshPending = false;
  private activationPromise: Promise<WorkspaceLeaf> | null = null;
  private webViewerController: CoreWebViewerController<WorkspaceLeaf> | null = null;
  private entityIndex: readonly EntityIndexEntry[] | null = null;
  private readonly transactions = new TransactionBroker(this.app, {
    isUnloading: () => this.unloading,
    hasExecuted: (proposalId) => this.settings.proposalReplayIds.includes(proposalId),
    recordTransaction: (record) => this.recordTransaction(record),
    refreshViews: () => this.refreshViews()
  });
  private refreshTimer: number | null = null;
  private statusButton: HTMLButtonElement | null = null;
  private unloading = false;

  async onload(): Promise<void> {
    this.unloading = false;
    this.webViewerController = new CoreWebViewerController<WorkspaceLeaf>({
      forEachLeaf: (visit) => this.app.workspace.iterateAllLeaves(visit),
      getViewState: (leaf) => leaf.getViewState(),
      createTab: () => this.app.workspace.getLeaf("tab"),
      setViewState: (leaf, viewState) => leaf.setViewState(viewState),
      revealLeaf: (leaf) => this.app.workspace.revealLeaf(leaf),
      detachLeaf: (leaf) => leaf.detach(),
      isCancelled: () => this.unloading
    });
    await this.loadSettings();
    this.registerView(VIEW_TYPE, (leaf) => new ControlPlaneView(leaf, this));
    this.addRibbonIcon("radar", "Open Veiled Chicago Control Plane", () => void this.activateView());
    this.addSettingTab(new ControlPlaneSettingTab(this.app, this));

    for (const action of CONTROL_ACTIONS) {
      this.addCommand({
        id: action.id,
        name: action.title,
        checkCallback: (checking) => {
          const availability = this.getAvailability(action);
          if (!availability.available) return false;
          if (!checking) void this.executeAction(action.id, "command");
          return true;
        }
      });
    }

    this.registerMarkdownCodeBlockProcessor("vcg-control", (source, element) => {
      this.renderControlBlock(source, element);
    });
    this.registerMarkdownCodeBlockProcessor("ad-statblock", async (source, element, context) => {
      await this.renderAdStatblock(source, element, context.sourcePath);
    });

    this.registerMarkdownPostProcessor(() => this.scheduleRefresh(0));

    this.registerObsidianProtocolHandler("vc-control", (parameters) => {
      const actionId = typeof parameters.action === "string" ? parameters.action : "";
      void this.executeAction(actionId, "protocol");
    });

    const statusContainer = this.addStatusBarItem();
    this.statusButton = statusContainer.createEl("button", {
      cls: "vc-control-status-button",
      text: "VC / loading"
    });
    this.statusButton.type = "button";
    this.statusButton.setAttr("aria-label", "Open Veiled Chicago Control Plane");
    this.registerDomEvent(this.statusButton, "click", () => void this.activateView());

    this.registerEvent(this.app.workspace.on("file-open", () => this.scheduleRefresh()));
    this.registerEvent(this.app.workspace.on("layout-change", () => this.scheduleRefresh()));
    this.registerEvent(
      this.app.metadataCache.on("changed", (file) => {
        if (file.path === CURRENT_STATE_PATH || file.path === CURRENT_LEADS_PATH) this.scheduleRefresh();
        if (deriveEntityType(file.path)) this.invalidateEntityIndex();
      })
    );
    this.app.workspace.onLayoutReady(() => {
      if (this.unloading) return;
      this.registerEvent(
        this.app.vault.on("create", (file) => {
          if (this.isEntityScopePath(file.path)) this.invalidateEntityIndex();
          if (file.parent?.path === VAULT_PATHS.sessionsRoot) this.scheduleRefresh();
        })
      );
      this.registerEvent(
        this.app.vault.on("delete", (file) => {
          if (this.isEntityScopePath(file.path)) this.invalidateEntityIndex();
          if (file.path === this.settings.activeSessionRoom || file.parent?.path === VAULT_PATHS.sessionsRoot) {
            this.scheduleRefresh();
          }
        })
      );
      this.registerEvent(
        this.app.vault.on("rename", (file, oldPath) => {
          if (this.isEntityScopePath(file.path) || this.isEntityScopePath(oldPath)) this.invalidateEntityIndex();
          if (
            oldPath === this.settings.activeSessionRoom ||
            file.path === this.settings.activeSessionRoom ||
            file.parent?.path === VAULT_PATHS.sessionsRoot ||
            oldPath.startsWith(`${VAULT_PATHS.sessionsRoot}/`)
          ) {
            this.scheduleRefresh();
          }
        })
      );
      this.scheduleRefresh(0);
      if (this.settings.startupSurface === "control-plane") void this.activateView();
    });
  }

  onunload(): void {
    this.unloading = true;
    if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
    for (const modal of this.pendingConfirmationModals) modal.close();
    this.pendingConfirmationModals.clear();
    for (const modal of this.pendingWorkflowModals) modal.close();
    this.pendingWorkflowModals.clear();
    for (const modal of this.pendingProposalModals) modal.close();
    this.pendingProposalModals.clear();
    for (const modal of this.pendingCommandSearchModals) modal.close();
    this.pendingCommandSearchModals.clear();
    for (const modal of this.pendingSessionRoomModals) modal.close();
    this.pendingSessionRoomModals.clear();
    this.commandSearchRefreshPending = false;
    for (const child of this.activeChildren) {
      if (!child.killed) child.kill("SIGTERM");
    }
    this.activeChildren.clear();
    this.runningActions.clear();
    this.webViewerController?.clear();
    this.webViewerController = null;
    this.clearManagedProfiles();
    this.restoreWorkflowDom();
    this.app.workspace.detachLeavesOfType(VIEW_TYPE);
  }

  async loadSettings(): Promise<void> {
    const saved = asRecord(await this.loadData());
    const actionIds = ACTION_BY_ID.keys();
    const timeout = Math.min(300, Math.max(5, Number(saved.scriptTimeoutSeconds) || DEFAULT_SETTINGS.scriptTimeoutSeconds));
    const outputLimit = Math.min(
      50000,
      Math.max(2000, Number(saved.maxOutputCharacters) || DEFAULT_SETTINGS.maxOutputCharacters)
    );
    const recentRuns = Array.isArray(saved.recentRuns) ? saved.recentRuns.filter(isRunRecord) : [];
    const recentTransactions = Array.isArray(saved.recentTransactions)
      ? saved.recentTransactions.filter(isTransactionRecord)
      : [];
    let activeSessionRoom: string | null = null;
    let activeSessionName: string | null = null;
    if (typeof saved.activeSessionRoom === "string") {
      try {
        activeSessionRoom = normalizeSessionRoomPath(saved.activeSessionRoom);
        if (typeof saved.activeSessionName !== "string") throw new Error("Missing active session name.");
        activeSessionName = normalizeSessionDisplayName(activeSessionRoom, saved.activeSessionName);
      } catch {
        activeSessionRoom = null;
        activeSessionName = null;
      }
    }
    this.settings = {
      ...normalizeEnvironmentSettings(saved),
      automationEnabled:
        typeof saved.automationEnabled === "boolean" ? saved.automationEnabled : DEFAULT_SETTINGS.automationEnabled,
      autoProfiles: typeof saved.autoProfiles === "boolean" ? saved.autoProfiles : DEFAULT_SETTINGS.autoProfiles,
      openNotesInNewTab:
        typeof saved.openNotesInNewTab === "boolean" ? saved.openNotesInNewTab : DEFAULT_SETTINGS.openNotesInNewTab,
      confirmScriptActions:
        typeof saved.confirmScriptActions === "boolean"
          ? saved.confirmScriptActions
          : DEFAULT_SETTINGS.confirmScriptActions,
      mapUrl: typeof saved.mapUrl === "string" ? saved.mapUrl : DEFAULT_SETTINGS.mapUrl,
      scriptTimeoutSeconds: timeout,
      maxOutputCharacters: outputLimit,
      activeSessionRoom,
      activeSessionName,
      activeContextProfile: isContextProfileId(saved.activeContextProfile)
        ? saved.activeContextProfile
        : DEFAULT_SETTINGS.activeContextProfile,
      activeRoute: isPrimaryRoute(saved.activeRoute) ? saved.activeRoute : DEFAULT_SETTINGS.activeRoute,
      startupSurface: normalizeStartupSurface(saved.startupSurface),
      favoriteActionIds: normalizeFavoriteActionIds(saved.favoriteActionIds, actionIds),
      recentActions: normalizeRecentActions(saved.recentActions, ACTION_BY_ID.keys()),
      recentRuns: recentRuns.slice(0, 8).map((run) => ({
        ...run,
        output: this.redactLocalOutput(run.output).slice(-outputLimit)
      })),
      recentTransactions: recentTransactions.slice(0, 12),
      proposalReplayIds: Array.isArray(saved.proposalReplayIds)
        ? saved.proposalReplayIds
            .filter(
              (value): value is string =>
                typeof value === "string" && /^vcg-[a-z-]+-\d+-[a-f0-9]{8}$/.test(value)
            )
            .slice(0, 256)
        : []
    };
    if (!isSafeMapUrl(this.settings.mapUrl)) this.settings.mapUrl = DEFAULT_SETTINGS.mapUrl;
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  async activateView(section?: string): Promise<void> {
    let leaf: WorkspaceLeaf;
    if (this.activationPromise) {
      leaf = await this.activationPromise;
    } else {
      const activation = this.activateControlPlaneLeaf();
      this.activationPromise = activation;
      try {
        leaf = await activation;
      } finally {
        if (this.activationPromise === activation) this.activationPromise = null;
      }
    }
    if (section && leaf.view instanceof ControlPlaneView) await leaf.view.navigateTo(section);
  }

  private async activateControlPlaneLeaf(): Promise<WorkspaceLeaf> {
    let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = this.app.workspace.getLeaf("tab");
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    await this.app.workspace.revealLeaf(leaf);
    return leaf;
  }

  async setActiveRoute(route: PrimaryRoute): Promise<void> {
    if (!isPrimaryRoute(route)) return;
    this.settings.activeRoute = route;
    await this.saveSettings();
    await this.refreshViews();
  }

  async setActiveContextProfile(profile: ContextProfileId): Promise<void> {
    this.settings.activeContextProfile = profile;
    await this.saveSettings();
    await this.refreshViews(`Context profile changed to ${profile}.`);
  }

  async refreshViews(announcement?: string): Promise<void> {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      const view = leaf.view;
      if (view instanceof ControlPlaneView) await view.render(announcement);
    }
    await this.updateStatusButton();
  }

  private scheduleRefresh(delay = 80): void {
    if (this.unloading) return;
    if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
    this.refreshTimer = window.setTimeout(() => {
      this.refreshTimer = null;
      if (this.unloading) return;
      this.applyProfilesToAllLeaves();
      void this.refreshViews();
    }, delay);
  }

  openCommandSearch(opener: HTMLElement | null, announce: (message: string) => void): void {
    let modal: ControlActionSearchModal;
    modal = new ControlActionSearchModal(this.app, {
      actions: CONTROL_ACTIONS,
      favoriteActionIds: this.settings.favoriteActionIds,
      recentActions: this.settings.recentActions,
      opener,
      getAvailability: (action) => this.getAvailability(action),
      onChoose: (action) => void this.executeAction(action.id, "view"),
      onUnavailable: (action, reason) => {
        new Notice(reason, 7000);
        void this.tryRecordRecentAction(action.id, false);
        announce(`${action.title} is unavailable. ${reason}`);
      },
      onDismiss: () => {
        this.pendingCommandSearchModals.delete(modal);
        announce("Command search closed.");
        if (this.pendingCommandSearchModals.size === 0 && this.commandSearchRefreshPending) {
          this.commandSearchRefreshPending = false;
          window.setTimeout(() => {
            if (!this.unloading) void this.refreshViews();
          }, 50);
        }
      }
    });
    this.pendingCommandSearchModals.add(modal);
    modal.open();
  }

  async toggleFavoriteAction(actionId: string): Promise<void> {
    if (!ACTION_BY_ID.has(actionId)) return;
    const selected = this.settings.favoriteActionIds.includes(actionId);
    if (!selected && this.settings.favoriteActionIds.length >= 12) {
      new Notice("Favorites are limited to 12 compiled actions.", 6000);
      this.announceToViews("Favorites remain unchanged; the 12-action limit is reached.");
      return;
    }
    const next = selected
      ? this.settings.favoriteActionIds.filter((candidate) => candidate !== actionId)
      : [...this.settings.favoriteActionIds, actionId];
    this.settings.favoriteActionIds = normalizeFavoriteActionIds(next, ACTION_BY_ID.keys());
    await this.saveSettings();
    const title = ACTION_BY_ID.get(actionId)?.title ?? actionId;
    await this.refreshViews(`${title} ${selected ? "removed from" : "added to"} favorites.`);
  }

  getEntityIndex(): readonly EntityIndexEntry[] {
    if (this.entityIndex) return this.entityIndex;
    this.entityIndex = buildEntityIndex(
      this.app.vault
        .getMarkdownFiles()
        .filter((file) => deriveEntityType(file.path) !== null)
        .map((file) => ({
          path: file.path,
          basename: file.basename,
          frontmatter: asRecord(this.app.metadataCache.getFileCache(file)?.frontmatter)
        }))
    );
    return this.entityIndex;
  }

  async openEntityPath(path: string): Promise<void> {
    if (!deriveEntityType(path)) {
      new Notice("Entity navigation blocked a path outside the compiled roots.", 7000);
      return;
    }
    try {
      await this.openFile(this.fileAt(path));
    } catch (error) {
      new Notice(error instanceof Error ? error.message : String(error), 7000);
    }
  }

  private invalidateEntityIndex(): void {
    this.entityIndex = null;
    if (this.settings.activeRoute === "world") this.scheduleRefresh();
  }

  private isEntityScopePath(path: string): boolean {
    if (deriveEntityType(path)) return true;
    return ENTITY_ROOT_REGISTRY.some(
      ({ root }) => path === root || path.startsWith(`${root}/`) || root.startsWith(`${path}/`)
    );
  }

  private announceToViews(message: string): void {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      if (leaf.view instanceof ControlPlaneView) leaf.view.announce(message);
    }
  }

  async readLiveState(): Promise<LiveState> {
    const stateFile = this.fileAt(CURRENT_STATE_PATH);
    const frontmatter = stateFile ? asRecord(this.app.metadataCache.getFileCache(stateFile)?.frontmatter) : {};
    const latestValue = frontmatter.last_played_record;
    const latestTarget = wikilinkTarget(latestValue);
    const latestFile = latestTarget ? this.app.metadataCache.getFirstLinkpathDest(latestTarget, CURRENT_STATE_PATH) : null;
    const nextSession = parseExplicitNextSession(frontmatter.next_session);
    const active = this.activeSession();

    return {
      latestLabel: wikilinkLabel(latestValue) || latestFile?.basename || "UNRESOLVED",
      latestFile,
      nextSession,
      deploymentMode: normalizeDeployment(frontmatter.deployment_mode),
      openLeadTasks: await this.countOpenTasks(CURRENT_LEADS_PATH),
      stateModified: stateFile?.stat.mtime ?? null,
      activeSessionRoom: active?.roomPath ?? null,
      activeSessionName: active?.displayName ?? null
    };
  }

  private async countOpenTasks(path: string): Promise<number> {
    const file = this.fileAt(path);
    if (!file) return 0;
    const content = await this.app.vault.cachedRead(file);
    return (content.match(/^\s*[-*]\s+\[ \]\s+/gm) ?? []).length;
  }

  createActionButton(
    action: ControlAction,
    source: "view" | "block",
    focusKey?: string,
    compact = false
  ): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "vc-control-action";
    button.toggleClass("is-compact", compact);
    button.dataset.action = action.id;
    if (focusKey) button.dataset.vcFocus = focusKey;
    button.dataset.search = [
      action.id,
      action.title,
      action.description,
      action.group,
      action.route,
      action.verb,
      ...(action.keywords ?? [])
    ].join(" ").toLowerCase();
    const availability = this.getAvailability(action);
    const running = this.runningActions.has(action.id);
    const titleId = `vc-control-action-title-${crypto.randomUUID()}`;
    const descriptionId = `vc-control-action-description-${crypto.randomUUID()}`;
    const reasonId = availability.reason ? `vc-control-action-reason-${crypto.randomUUID()}` : null;
    button.setAttribute("aria-disabled", String(!availability.available));
    button.setAttribute("aria-busy", String(running));
    button.setAttribute("aria-labelledby", titleId);
    button.setAttribute("aria-describedby", [descriptionId, reasonId].filter(Boolean).join(" "));
    if (availability.reason) button.setAttribute("title", availability.reason);

    const icon = button.createSpan({ cls: "vc-control-action-icon" });
    icon.setAttr("aria-hidden", "true");
    setIcon(icon, running ? "loader-circle" : action.icon);
    const copy = button.createSpan({ cls: "vc-control-action-copy" });
    copy.createSpan({ cls: "vc-control-action-title", text: action.title, attr: { id: titleId } });
    copy.createSpan({
      cls: "vc-control-action-description",
      text: action.description,
      attr: { id: descriptionId }
    });
    if (availability.reason && reasonId) {
      copy.createSpan({
        cls: "vc-control-action-reason",
        text: `${availability.available ? "Fallback" : "Unavailable"}: ${availability.reason}`,
        attr: { id: reasonId }
      });
    }
    const state = button.createSpan({
      cls: "vc-control-action-state",
      text: running ? "RUNNING" : availability.available ? action.verb : "UNAVAILABLE"
    });
    if (running) button.addClass("is-running");
    button.addEventListener("click", () => void this.executeAction(action.id, source));
    return button;
  }

  private renderControlBlock(source: string, element: HTMLElement): void {
    element.empty();
    element.addClass("vc-control-block-host");
    try {
      const spec = parseControlBlock(source);
      const section = element.createEl("section", {
        cls: `vc-control-block${spec.compact ? " is-compact" : ""}`,
        attr: { "aria-label": spec.title }
      });
      const header = section.createEl("header");
      header.createEl("h3", { text: spec.title });
      header.createEl("p", { text: spec.subtitle });
      const grid = section.createDiv({ cls: "vc-control-block-grid" });
      for (const actionId of spec.actions) {
        const action = ACTION_BY_ID.get(actionId);
        if (action) grid.appendChild(this.createActionButton(action, "block"));
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const alert = element.createEl("div", {
        cls: "vc-control-block-error",
        attr: { role: "alert" }
      });
      alert.createEl("strong", { text: "Invalid vcg-control block" });
      alert.createEl("p", { text: message });
    }
  }

  private async renderAdStatblock(source: string, element: HTMLElement, sourcePath: string): Promise<void> {
    element.empty();
    element.addClass("vc-ad-statblock-host");
    const spec = parseAdStatblock(source);
    const section = element.createEl("section", { cls: "vc-ad-statblock" });
    const titleId = `vc-ad-statblock-title-${crypto.randomUUID()}`;
    section.setAttr("aria-labelledby", titleId);
    const header = section.createEl("header", { cls: "vc-ad-statblock-header" });
    header.createEl("h3", { text: spec.title, attr: { id: titleId } });
    header.createSpan({ text: "REFERENCE / NON-EXECUTABLE MARKDOWN" });
    const body = section.createDiv({ cls: "vc-ad-statblock-body" });
    const safeMarkdown = sanitizeAdStatblockMarkdown(spec.markdown);
    if (!safeMarkdown) {
      body.createEl("p", { cls: "vc-control-empty", text: "No statblock details were supplied." });
      return;
    }
    try {
      await MarkdownRenderer.render(this.app, safeMarkdown, body, sourcePath, this);
    } catch (error) {
      body.empty();
      const alert = body.createEl("div", { cls: "vc-control-block-error", attr: { role: "alert" } });
      alert.createEl("strong", { text: "Statblock rendering failed" });
      alert.createEl("p", { text: error instanceof Error ? error.message : String(error) });
    }
  }

  getAvailability(action: ControlAction): Availability {
    if (this.runningActions.has(action.id)) return { available: false, reason: "Action is already running." };
    if (action.desktopOnly && !Platform.isDesktopApp) return { available: false, reason: "Desktop Obsidian is required." };

    switch (action.kind) {
      case "note":
        return this.fileAt(action.target ?? "")
          ? { available: true }
          : { available: false, reason: `Missing note: ${action.target ?? "unknown"}` };
      case "dynamic-note": {
        const target = this.resolveDynamicFile(action.target ?? "");
        return target.available;
      }
      case "command":
        return action.target && this.commandAvailable(action.target)
          ? { available: true }
          : { available: false, reason: `Required plugin command is unavailable: ${action.target ?? "unknown"}` };
      case "integration":
        return resolveWebViewerActionUrl(action.id, action.target, this.settings.mapUrl)
          ? { available: true }
          : { available: false, reason: "The compiled Web Viewer URL is invalid or outside its allowlist." };
      case "workflow":
        if (["create-managed-note", "capture-quick-inbox", "set-active-session-room"].includes(action.id)) {
          return { available: true };
        }
        return this.activeSession()
          ? { available: true }
          : { available: false, reason: "Select an explicit active session room first." };
      case "script":
        if (!this.settings.automationEnabled) return { available: false, reason: "Local automation is disabled in plugin settings." };
        if (!Platform.isMacOS) {
          return { available: false, reason: "The reviewed automation wrapper currently requires macOS/POSIX process tools." };
        }
        if (!(this.app.vault.adapter instanceof FileSystemAdapter)) {
          return { available: false, reason: "The vault has no local filesystem adapter." };
        }
        return this.fileAt(VAULT_PATHS.controlWrapper)
          ? { available: true }
          : { available: false, reason: `Missing ${VAULT_PATHS.controlWrapper}.` };
      default:
        return { available: true };
    }
  }

  async executeAction(actionId: string, source: ActionSource): Promise<void> {
    const action = ACTION_BY_ID.get(actionId);
    if (!action) {
      new Notice(`Veiled Chicago Control Plane: unknown action '${actionId || "(empty)"}'.`);
      return;
    }
    const sourceBlock = this.sourceBlockReason(action, source);
    if (sourceBlock) {
      new Notice(sourceBlock);
      await this.tryRecordRecentAction(action.id, false);
      this.announceToViews(`${action.title} was blocked by action-source policy.`);
      return;
    }

    const availability = this.getAvailability(action);
    if (!availability.available) {
      new Notice(availability.reason ?? `${action.title} is unavailable.`);
      await this.tryRecordRecentAction(action.id, false);
      this.announceToViews(`${action.title} is unavailable. ${availability.reason ?? ""}`.trim());
      return;
    }
    if (action.confirm && (action.id === "start-audio-recorder" || this.settings.confirmScriptActions)) {
      let modal: ConfirmActionModal;
      modal = new ConfirmActionModal(
        this.app,
        action.confirm,
        () => {
          if (this.unloading) return;
          const currentSourceBlock = this.sourceBlockReason(action, source);
          if (currentSourceBlock) {
            new Notice(currentSourceBlock);
            void this.tryRecordRecentAction(action.id, false);
            return;
          }
          const currentAvailability = this.getAvailability(action);
          if (!currentAvailability.available) {
            new Notice(currentAvailability.reason ?? `${action.title} is unavailable.`);
            void this.tryRecordRecentAction(action.id, false);
            return;
          }
          void this.performAndRecordAction(action);
        },
        (confirmed) => {
          this.pendingConfirmationModals.delete(modal);
          if (confirmed || this.unloading) return;
          void this.tryRecordRecentAction(action.id, false);
          this.announceToViews(`${action.title} was canceled.`);
        }
      );
      this.pendingConfirmationModals.add(modal);
      modal.open();
      return;
    }
    await this.performAndRecordAction(action);
  }

  private async performAndRecordAction(action: ControlAction): Promise<void> {
    try {
      await this.performAction(action);
      const success =
        action.kind !== "script" ||
        this.settings.recentRuns.find((record) => record.actionId === action.id)?.ok === true;
      await this.tryRecordRecentAction(action.id, success);
      const outcome = success ? successfulActionReceipt(action).announcement : "attention required";
      this.announceToViews(`${action.title}: ${outcome}.`);
    } catch (error) {
      await this.tryRecordRecentAction(action.id, false);
      this.reportActionError(action.title, error);
    }
  }

  private async tryRecordRecentAction(actionId: string, success: boolean): Promise<void> {
    try {
      await this.recordRecentAction(actionId, success);
    } catch (error) {
      new Notice(
        `Activity receipt could not be saved: ${error instanceof Error ? error.message : String(error)}`,
        10000
      );
    }
  }

  private async recordRecentAction(actionId: string, success: boolean): Promise<void> {
    this.settings.recentActions = normalizeRecentActions(
      [{ actionId, success, timestamp: new Date().toISOString() }, ...this.settings.recentActions],
      ACTION_BY_ID.keys()
    );
    await this.saveSettings();
    if (this.pendingCommandSearchModals.size === 0) {
      await this.refreshViews();
    } else {
      this.commandSearchRefreshPending = true;
    }
  }

  private reportActionError(title: string, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    new Notice(`${title}: ${message}`, 12000);
    this.announceToViews(`${title} failed. ${message}`);
  }

  private async performAction(action: ControlAction): Promise<void> {
    switch (action.kind) {
      case "view":
        await this.activateView(action.target);
        break;
      case "note":
        await this.openFile(this.fileAt(action.target ?? ""));
        break;
      case "dynamic-note": {
        const resolution = this.resolveDynamicFile(action.target ?? "");
        await this.openFile(resolution.file);
        break;
      }
      case "command":
        if (!action.target || !this.executeCommand(action.target)) {
          throw new Error(`Could not execute the fixed command adapter for ${action.title}.`);
        }
        break;
      case "integration":
        await this.openWebViewer(action);
        break;
      case "workflow":
        await this.executeWorkflow(action.id);
        break;
      case "script":
        await this.runScriptAction(action);
        break;
    }
  }

  private async openFile(file: TFile | null): Promise<void> {
    if (!file) {
      throw new Error("The requested campaign note could not be resolved.");
    }
    let existing: WorkspaceLeaf | null = null;
    this.app.workspace.iterateAllLeaves((leaf) => {
      if (existing) return;
      const view = leaf.view;
      if (view instanceof FileView && view.file?.path === file.path) existing = leaf;
    });
    if (existing) {
      await this.app.workspace.revealLeaf(existing);
      return;
    }
    const leaf = this.app.workspace.getLeaf(this.settings.openNotesInNewTab ? "tab" : false);
    await leaf.openFile(file, { active: true });
    await this.app.workspace.revealLeaf(leaf);
  }

  private async openWebViewer(action: ControlAction): Promise<void> {
    const url = resolveWebViewerActionUrl(action.id, action.target, this.settings.mapUrl);
    if (!url) throw new Error(`The compiled Web Viewer URL for ${action.title} is invalid or outside its allowlist.`);
    await this.activateWebViewerLeaf(url);
  }

  private async activateWebViewerLeaf(url: string): Promise<WorkspaceLeaf> {
    if (this.unloading || !this.webViewerController) throw new Error(WEB_VIEWER_CANCELLED_MESSAGE);
    return await this.webViewerController.open(url);
  }

  private resolveDynamicFile(target: string): { file: TFile | null; available: Availability } {
    const stateFile = this.fileAt(CURRENT_STATE_PATH);
    const frontmatter = stateFile ? asRecord(this.app.metadataCache.getFileCache(stateFile)?.frontmatter) : {};
    if (target === "latest-played") {
      const link = wikilinkTarget(frontmatter.last_played_record);
      const file = link ? this.app.metadataCache.getFirstLinkpathDest(link, CURRENT_STATE_PATH) : null;
      return file
        ? { file, available: { available: true } }
        : { file: null, available: { available: false, reason: "No latest played journal resolves from current state." } };
    }
    if (target === "next-session") {
      const next = parseExplicitNextSession(frontmatter.next_session);
      if (next === null) {
        return {
          file: null,
          available: { available: false, reason: "Current State has no valid positive-integer next_session declaration." }
        };
      }
      const path = sessionControlRoomPath(next);
      const file = this.fileAt(path);
      return file
        ? { file, available: { available: true } }
        : { file: null, available: { available: false, reason: `Declared next session has no control room: ${path}` } };
    }
    const active = this.activeSession();
    const suffixes: Readonly<Record<string, string>> = {
      "active-session-control": "Control Room",
      "active-session-preflight": "Preflight",
      "active-session-readiness": "Readiness Board",
      "active-session-review": "Promotion Review"
    };
    const suffix = suffixes[target];
    if (suffix) {
      if (!active) {
        return {
          file: null,
          available: { available: false, reason: "No explicit active session room is selected." }
        };
      }
      const path = `${active.roomPath}/${active.displayName} ${suffix}.md`;
      const file = this.fileAt(path);
      return file
        ? { file, available: { available: true } }
        : { file: null, available: { available: false, reason: `Active room is missing ${suffix}: ${path}` } };
    }
    return { file: null, available: { available: false, reason: `Unknown dynamic target: ${target}` } };
  }

  getHealthChecks(): HealthCheck[] {
    return buildHealthChecks({
      activeSession: this.activeSession(),
      activeContextProfile: this.settings.activeContextProfile,
      wrapperPath: VAULT_PATHS.controlWrapper,
      wrapperPresent: this.fileAt(VAULT_PATHS.controlWrapper) !== null,
      environment: this.settings,
      homeDirectory: process.env.HOME,
      pathExists: existsSync
    });
  }

  activeSession(): { roomPath: string; displayName: string } | null {
    if (!this.settings.activeSessionRoom || !this.settings.activeSessionName) return null;
    try {
      const roomPath = normalizeSessionRoomPath(this.settings.activeSessionRoom);
      const displayName = normalizeSessionDisplayName(roomPath, this.settings.activeSessionName);
      const folder = this.app.vault.getAbstractFileByPath(roomPath);
      if (!(folder instanceof TFolder) || folder.name !== displayName) return null;
      return { roomPath, displayName };
    } catch {
      return null;
    }
  }

  private async executeWorkflow(id: string): Promise<void> {
    switch (id) {
      case "create-managed-note":
        this.openManagedNoteWizard();
        return;
      case "capture-quick-inbox":
        this.openQuickCapture();
        return;
      case "set-active-session-room":
        this.openSessionRoomSelector();
        return;
      case "scaffold-active-session-room":
        this.proposeSessionScaffold();
        return;
      case "capture-player-declaration":
        this.openDeclarationCapture();
        return;
      case "generate-session-run":
        await this.proposeSessionRun();
        return;
      case "capture-live-event":
        this.openEventCapture();
        return;
      case "propose-local-transcription":
        this.openTranscriptionRequest();
        return;
      default:
        new Notice(`Unknown workflow action: ${id}`);
    }
  }

  private openManagedNoteWizard(): void {
    const options = Object.fromEntries(MANAGED_NOTE_SCHEMAS.map((schema) => [schema.id, schema.title]));
    this.openWorkflowModal(
      "Create managed note",
      "Choose a schema and title. A second step collects required fields before an exact proposal is shown.",
      [
        { id: "schema", label: "Note type", type: "select", required: true, value: MANAGED_NOTE_SCHEMAS[0]?.id, options },
        { id: "title", label: "Title", type: "text", required: true, placeholder: "Canonical display title" }
      ],
      "Continue",
      (values) => {
        const schemaId = stringValue(values, "schema");
        const title = stringValue(values, "title");
        const schema = MANAGED_NOTE_SCHEMAS.find((candidate) => candidate.id === schemaId);
        if (!schema) throw new Error("The selected note schema is unavailable.");
        window.setTimeout(() => {
          if (this.unloading) return;
          this.openWorkflowModal(
            schema.title,
            `${schema.description} The result remains draft/future until separately reviewed.`,
            schema.fields.map((field) => ({
              id: field.id,
              label: field.label,
              type: "text" as const,
              required: field.required,
              placeholder: field.placeholder,
              value: field.defaultValue
            })),
            "Review proposal",
            (fieldValues) => {
              const proposal = buildManagedNoteProposal({
                schemaId,
                title,
                fields: Object.fromEntries(
                  Object.entries(fieldValues).map(([key, value]) => [key, typeof value === "string" ? value : String(value)])
                ),
                createdDate: this.today(),
                proposalId: this.proposalId("note")
              });
              this.reviewProposal(proposal);
            }
          );
        }, 0);
      }
    );
  }

  private openQuickCapture(): void {
    this.openWorkflowModal(
      "Quick capture",
      "Capture goes to the operations inbox as a timestamped candidate, never directly to canon.",
      [{ id: "text", label: "Capture", type: "textarea", required: true, placeholder: "Observation, question, correction, or idea" }],
      "Review proposal",
      (values) => {
        this.reviewProposal(
          buildQuickCaptureProposal({
            text: stringValue(values, "text"),
            timestamp: new Date().toISOString(),
            proposalId: this.proposalId("capture")
          })
        );
      }
    );
  }

  private openSessionRoomSelector(): void {
    const root = this.app.vault.getAbstractFileByPath(VAULT_PATHS.sessionsRoot);
    if (!(root instanceof TFolder)) {
      new Notice(`Sessions root is unavailable: ${VAULT_PATHS.sessionsRoot}`, 7000);
      return;
    }
    const choices = root.children
      .flatMap((child): SessionRoomChoice[] => {
        if (!(child instanceof TFolder)) return [];
        try {
          const roomPath = normalizeSessionRoomPath(child.path);
          return [{ roomPath, displayName: normalizeSessionDisplayName(roomPath, child.name) }];
        } catch {
          return [];
        }
      })
      .sort((left, right) => left.displayName.localeCompare(right.displayName, "en-US", { numeric: true }));
    if (choices.length === 0) {
      new Notice(`No selectable direct-child folders exist below ${VAULT_PATHS.sessionsRoot}.`, 7000);
      return;
    }

    let modal: SessionRoomSuggestModal;
    modal = new SessionRoomSuggestModal(
      this.app,
      choices,
      (choice) => {
        void this.selectExistingSessionRoom(choice).catch((error) => this.reportActionError("Select active session room", error));
      },
      () => this.pendingSessionRoomModals.delete(modal)
    );
    this.pendingSessionRoomModals.add(modal);
    modal.open();
  }

  private async selectExistingSessionRoom(choice: SessionRoomChoice): Promise<void> {
    const folder = this.app.vault.getAbstractFileByPath(choice.roomPath);
    if (!(folder instanceof TFolder)) throw new Error("The selected session folder no longer exists.");
    const roomPath = normalizeSessionRoomPath(folder.path);
    const displayName = normalizeSessionDisplayName(roomPath, folder.name);
    if (roomPath !== choice.roomPath || displayName !== choice.displayName) {
      throw new Error("The selected session folder changed before selection was committed.");
    }
    this.settings.activeSessionRoom = roomPath;
    this.settings.activeSessionName = displayName;
    await this.saveSettings();
    await this.refreshViews();
    new Notice(`Active session room selected: ${displayName}. No canon or next-session field changed.`, 7000);
  }

  private proposeSessionScaffold(): void {
    const active = this.requireActiveSession();
    const proposal = buildSessionRoomProposal({
      roomPath: active.roomPath,
      displayName: active.displayName,
      createdDate: this.today(),
      proposalId: this.proposalId("room")
    });
    const operations = proposal.operations.filter((operation) => {
      const existing = this.app.vault.getAbstractFileByPath(operation.path);
      if (existing instanceof TFolder) throw new Error(`A folder blocks scaffold file: ${operation.path}`);
      return !(existing instanceof TFile);
    });
    if (operations.length === 0) {
      new Notice(`${active.displayName} already contains every scaffold file; nothing was proposed.`, 7000);
      return;
    }
    this.reviewProposal({
      ...proposal,
      summary: `Create ${operations.length} missing draft workflow note(s) in ${active.roomPath}; existing files remain untouched.`,
      operations
    });
  }

  private openDeclarationCapture(): void {
    const active = this.requireActiveSession();
    this.openWorkflowModal(
      "Record player declaration",
      "Record exact player wording. Corrections append new evidence and do not replace the original.",
      [
        { id: "speaker", label: "Speaker / owner", type: "text", required: true, placeholder: "Player, PC, or table consensus" },
        { id: "wording", label: "Verbatim wording", type: "textarea", required: true },
        {
          id: "disposition",
          label: "Disposition",
          type: "select",
          required: true,
          value: "accepted",
          options: {
            accepted: "Accepted",
            combined: "Combined",
            delegated: "Delegated",
            deferred: "Deferred",
            "player-named": "Player named"
          }
        }
      ],
      "Review evidence append",
      (values) => {
        this.reviewProposal(
          buildDeclarationProposal({
            roomPath: active.roomPath,
            displayName: active.displayName,
            wording: stringValue(values, "wording"),
            speaker: stringValue(values, "speaker"),
            disposition: stringValue(values, "disposition"),
            timestamp: new Date().toISOString(),
            proposalId: this.proposalId("declaration")
          })
        );
      }
    );
  }

  private async proposeSessionRun(): Promise<void> {
    const active = this.requireActiveSession();
    const intakePath = `${active.roomPath}/${active.displayName} Decision Intake.md`;
    const intake = this.fileAt(intakePath);
    const currentState = this.fileAt(CURRENT_STATE_PATH);
    const [decisionIntakeContents, currentStateContents] = await Promise.all([
      intake ? this.app.vault.read(intake) : Promise.resolve(null),
      currentState ? this.app.vault.read(currentState) : Promise.resolve(null)
    ]);
    if (currentStateContents === null) throw new Error(`RUN generation requires ${CURRENT_STATE_PATH}.`);
    const selectionEvidence = collectRunSelectionEvidence({
      roomPath: active.roomPath,
      displayName: active.displayName,
      decisionIntakeContents,
      currentStateContents
    });
    this.reviewProposal(
      buildRunProposal({
        roomPath: active.roomPath,
        displayName: active.displayName,
        selectionEvidence,
        currentStateEvidence: { sourcePath: CURRENT_STATE_PATH, contents: currentStateContents },
        createdDate: this.today(),
        proposalId: this.proposalId("run")
      })
    );
  }

  private openEventCapture(): void {
    const active = this.requireActiveSession();
    this.openWorkflowModal(
      "Capture live event",
      "Events enter the append-only table log as sourced candidates. They do not update canonical owners.",
      [
        { id: "actor", label: "Actor", type: "text", required: true },
        { id: "event", label: "Action or statement", type: "textarea", required: true },
        { id: "evidence", label: "Witnesses / evidence", type: "text", required: false, placeholder: "Unknown is allowed" },
        {
          id: "status",
          label: "Evidence status",
          type: "select",
          required: true,
          value: "confirmed",
          options: { confirmed: "Confirmed", contested: "Contested", unknown: "Unknown" }
        },
        {
          id: "audience",
          label: "Audience",
          type: "select",
          required: true,
          value: "dm",
          options: { dm: "DM", players: "Players", both: "Both" }
        }
      ],
      "Review event append",
      (values) => {
        const status = stringValue(values, "status");
        const audience = stringValue(values, "audience");
        if (!isEventStatus(status)) throw new Error("Invalid event status.");
        if (!isAudience(audience)) throw new Error("Invalid event audience.");
        this.reviewProposal(
          buildEventProposal({
            roomPath: active.roomPath,
            displayName: active.displayName,
            actor: stringValue(values, "actor"),
            event: stringValue(values, "event"),
            evidence: stringValue(values, "evidence"),
            status,
            audience,
            timestamp: new Date().toISOString(),
            proposalId: this.proposalId("event")
          })
        );
      }
    );
  }

  private openTranscriptionRequest(): void {
    const active = this.requireActiveSession();
    const audioFiles = this.app.vault
      .getFiles()
      .filter((file) => APPROVED_AUDIO_EXTENSIONS.has(file.extension.toLowerCase()))
      .sort((left, right) => left.path.localeCompare(right.path));
    if (audioFiles.length === 0) {
      new Notice("No approved audio file exists in the vault. Nothing was selected or executed.", 8000);
      return;
    }
    const options = Object.fromEntries(audioFiles.map((file) => [file.path, file.path]));
    this.openWorkflowModal(
      "Propose local transcription",
      "Select a vault audio file and confirm consent. This release creates a receipt only; it does not launch whisper-cli.",
      [
        { id: "audio", label: "Audio file", type: "select", required: true, value: audioFiles[0]?.path, options },
        { id: "consent", label: "Recording and transcription consent confirmed", type: "toggle", required: true, value: false },
        { id: "retention", label: "Retention instruction", type: "text", required: true, placeholder: "Delete after reviewed transcript" }
      ],
      "Review request",
      (values) => {
        this.reviewProposal(
          buildTranscriptionRequestProposal({
            roomPath: active.roomPath,
            displayName: active.displayName,
            audioPath: stringValue(values, "audio"),
            consentConfirmed: values.consent === true,
            retention: stringValue(values, "retention"),
            timestamp: new Date().toISOString(),
            proposalId: this.proposalId("transcript")
          })
        );
      }
    );
  }

  private requireActiveSession(): { roomPath: string; displayName: string } {
    const active = this.activeSession();
    if (!active) throw new Error("Select an explicit active session room first.");
    return active;
  }

  private reviewProposal(proposal: MutationProposal): void {
    let modal: ProposalReviewModal;
    modal = new ProposalReviewModal(
      this.app,
      proposal,
      (reviewed) => this.transactions.executeReviewedProposal(reviewed),
      () => this.pendingProposalModals.delete(modal)
    );
    this.pendingProposalModals.add(modal);
    modal.open();
  }

  private openWorkflowModal(
    heading: string,
    description: string,
    fields: readonly WorkflowField[],
    submitLabel: string,
    onSubmit: (values: WorkflowValues) => Promise<void> | void
  ): void {
    let modal: WorkflowFormModal;
    modal = new WorkflowFormModal(
      this.app,
      heading,
      description,
      fields,
      submitLabel,
      onSubmit,
      () => this.pendingWorkflowModals.delete(modal)
    );
    this.pendingWorkflowModals.add(modal);
    modal.open();
  }

  private proposalId(kind: string): string {
    return `vcg-${kind}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
  }

  private today(): string {
    return new Date().toISOString().slice(0, 10);
  }

  private async recordTransaction(record: TransactionRecord): Promise<void> {
    this.settings.recentTransactions = [
      record,
      ...this.settings.recentTransactions.filter((candidate) => candidate.id !== record.id)
    ].slice(0, 12);
    this.settings.proposalReplayIds = [
      record.id,
      ...this.settings.proposalReplayIds.filter((candidate) => candidate !== record.id)
    ].slice(0, 256);
    await this.saveSettings();
  }

  private async runScriptAction(action: ControlAction): Promise<void> {
    if (this.unloading || !action.scriptId || this.runningActions.has(action.id)) return;
    this.runningActions.add(action.id);
    await this.refreshViews();
    try {
      const payload = await this.invokeControlWrapper(action.scriptId);
      if (this.unloading) return;
      const combined = this.redactLocalOutput(
        [payload.stdout.trim(), payload.stderr.trim()].filter(Boolean).join("\n\n")
      );
      const output = combined.slice(-this.settings.maxOutputCharacters);
      const record: RunRecord = {
        actionId: action.id,
        title: action.title,
        ok: payload.ok,
        timestamp: new Date().toISOString(),
        durationMs: payload.duration_ms,
        output
      };
      this.settings.recentRuns = [record, ...this.settings.recentRuns.filter((run) => run.actionId !== action.id)].slice(0, 8);
      await this.saveSettings();
      new Notice(`${action.title}: ${payload.ok ? "PASS" : "attention required"}.`, payload.ok ? 4000 : 10000);
    } catch (error) {
      if (this.unloading) return;
      const message = error instanceof Error ? error.message : String(error);
      this.settings.recentRuns = [
        {
          actionId: action.id,
          title: action.title,
          ok: false,
          timestamp: new Date().toISOString(),
          durationMs: 0,
          output: this.redactLocalOutput(message).slice(-this.settings.maxOutputCharacters)
        },
        ...this.settings.recentRuns.filter((run) => run.actionId !== action.id)
      ].slice(0, 8);
      await this.saveSettings();
      new Notice(`${action.title} failed: ${message}`, 12000);
    } finally {
      this.runningActions.delete(action.id);
      if (!this.unloading) await this.refreshViews();
    }
  }

  private invokeControlWrapper(scriptId: string): Promise<ControlResult> {
    const adapter = this.app.vault.adapter;
    if (!(adapter instanceof FileSystemAdapter)) return Promise.reject(new Error("Local filesystem access is unavailable."));
    const root = adapter.getBasePath();
    const scriptPath = `${root}/${VAULT_PATHS.controlWrapper}`;

    return new Promise((resolve, reject) => {
      let child: ChildProcess;
      child = execFile(
        this.settings.pythonPath,
        [
          scriptPath,
          "run",
          scriptId,
          "--json",
          "--timeout-seconds",
          String(Math.max(2, this.settings.scriptTimeoutSeconds - 3))
        ],
        {
          cwd: root,
          env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
          timeout: this.settings.scriptTimeoutSeconds * 1000,
          maxBuffer: 2 * 1024 * 1024,
          encoding: "utf8"
        },
        (error, stdout, stderr) => {
          this.activeChildren.delete(child);
          if (this.unloading) {
            reject(new Error("The control-plane plugin unloaded before the action completed."));
            return;
          }
          const text = stdout.trim();
          if (!text) {
            reject(new Error(stderr.trim() || error?.message || "Control wrapper returned no output."));
            return;
          }
          try {
            const payload = validateControlResult(JSON.parse(text), scriptId);
            if (error && payload.ok) throw new Error("Control wrapper process error conflicts with a successful payload.");
            resolve(payload);
          } catch (parseError) {
            const detail = parseError instanceof Error ? parseError.message : String(parseError);
            reject(new Error(`Could not parse or validate control wrapper output: ${detail}`));
          }
        }
      );
      this.activeChildren.add(child);
    });
  }

  applyProfilesToAllLeaves(): void {
    this.clearManagedProfiles();
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view;
      if (!(view instanceof MarkdownView) || !view.file) continue;
      const frontmatter = asRecord(this.app.metadataCache.getFileCache(view.file)?.frontmatter);
      const profiles = this.settings.autoProfiles ? profilesForPath(view.file.path, frontmatter) : [];
      for (const element of view.containerEl.querySelectorAll<HTMLElement>(".markdown-preview-view, .markdown-source-view")) {
        const added = new Set<string>();
        for (const profile of profiles) {
          if (!element.classList.contains(profile)) {
            element.classList.add(profile);
            added.add(profile);
          }
        }
        if (added.size > 0) this.profileAssignments.set(element, added);
        this.applySemanticAttributes(element, frontmatter);
      }
      this.prepareWorkflowDom(view.containerEl);
    }
  }

  private applySemanticAttributes(element: HTMLElement, frontmatter: Record<string, unknown>): void {
    const values: Record<string, unknown> = {
      "data-vcg-audience": frontmatter.audience,
      "data-vcg-canon": frontmatter.canon_status,
      "data-vcg-retrieval": frontmatter.retrieval_scope,
      "data-vcg-session-state": frontmatter.session_status ?? frontmatter.status,
      "data-vcg-note-state": frontmatter.NoteStatus
    };
    const snapshots = new Map<string, string | null>();
    for (const [name, raw] of Object.entries(values)) {
      const token = attributeToken(raw);
      if (!token) continue;
      snapshots.set(name, element.getAttribute(name));
      element.setAttribute(name, token);
    }
    if (snapshots.size > 0) this.attributeAssignments.set(element, snapshots);
  }

  private prepareWorkflowDom(root: HTMLElement): void {
    this.prepareTabbedCallouts(root);
    const stateLabels: Record<string, string> = {
      "vcg-live": "Live",
      "vcg-blocked": "Blocked",
      "vcg-closeout": "Closeout"
    };
    for (const [type, label] of Object.entries(stateLabels)) {
      for (const callout of root.querySelectorAll<HTMLElement>(`.callout[data-callout="${type}"]`)) {
        const title = callout.querySelector<HTMLElement>(":scope > .callout-title");
        if (!title || title.querySelector(".vc-control-sr-state")) continue;
        const state = title.createSpan({ cls: "vc-control-sr-state", text: `Status: ${label}.` });
        this.insertedStateLabels.add(state);
      }
    }
  }

  private prepareTabbedCallouts(root: HTMLElement): void {
    const selects = root.querySelectorAll<HTMLSelectElement>(
      ".tabbed select, select.tabbed, .mb-input.tabbed select, .mb-input-wrapper.tabbed select"
    );
    for (const select of selects) {
      if (select.dataset.vcgTabsBound === "true") continue;
      const owner = select.closest<HTMLElement>(".callout") ?? select.parentElement;
      const box = owner?.querySelector<HTMLElement>('.callout[data-callout="tabbed-box"]');
      if (!box) continue;
      const panels = [...box.querySelectorAll<HTMLElement>('.callout[data-callout="div-m"]')].filter(
        (panel) => panel.closest('.callout[data-callout="tabbed-box"]') === box
      );
      if (panels.length === 0) continue;

      this.tabSelectSnapshots.set(select, {
        bound: select.getAttribute("data-vcg-tabs-bound"),
        controls: select.getAttribute("aria-controls")
      });
      if (!this.tabBoxSnapshots.has(box)) {
        this.tabBoxSnapshots.set(box, {
          id: box.getAttribute("id"),
          ready: box.getAttribute("data-vcg-tabs-ready")
        });
      }
      for (const panel of panels) {
        if (this.tabPanelSnapshots.has(panel)) continue;
        this.tabPanelSnapshots.set(panel, {
          hidden: panel.getAttribute("hidden"),
          ariaHidden: panel.getAttribute("aria-hidden")
        });
      }

      const boxId = box.id || `vcg-tabs-${Math.random().toString(36).slice(2, 10)}`;
      box.id = boxId;
      box.dataset.vcgTabsReady = "true";
      select.dataset.vcgTabsBound = "true";
      select.setAttribute("aria-controls", boxId);
      const update = (): void => {
        const numeric = Number.parseInt(select.value, 10);
        const active = Number.isFinite(numeric) && numeric >= 1 ? numeric - 1 : Math.max(0, select.selectedIndex);
        panels.forEach((panel, index) => {
          panel.hidden = index !== active;
          panel.setAttribute("aria-hidden", String(index !== active));
        });
      };
      this.registerDomEvent(select, "change", update);
      update();
    }
  }

  private clearManagedProfiles(): void {
    for (const [element, classes] of this.profileAssignments) {
      for (const className of classes) element.classList.remove(className);
    }
    this.profileAssignments.clear();
    for (const [element, snapshots] of this.attributeAssignments) {
      for (const [name, value] of snapshots) this.restoreAttribute(element, name, value);
    }
    this.attributeAssignments.clear();
  }

  private restoreWorkflowDom(): void {
    for (const state of this.insertedStateLabels) state.remove();
    this.insertedStateLabels.clear();

    for (const [panel, snapshot] of this.tabPanelSnapshots) {
      this.restoreAttribute(panel, "hidden", snapshot.hidden);
      this.restoreAttribute(panel, "aria-hidden", snapshot.ariaHidden);
    }
    this.tabPanelSnapshots.clear();

    for (const [box, snapshot] of this.tabBoxSnapshots) {
      this.restoreAttribute(box, "id", snapshot.id);
      this.restoreAttribute(box, "data-vcg-tabs-ready", snapshot.ready);
    }
    this.tabBoxSnapshots.clear();

    for (const [select, snapshot] of this.tabSelectSnapshots) {
      this.restoreAttribute(select, "data-vcg-tabs-bound", snapshot.bound);
      this.restoreAttribute(select, "aria-controls", snapshot.controls);
    }
    this.tabSelectSnapshots.clear();
  }

  private restoreAttribute(element: HTMLElement, name: string, value: string | null): void {
    if (value === null) element.removeAttribute(name);
    else element.setAttribute(name, value);
  }

  private sourceBlockReason(action: ControlAction, source: ActionSource): string | null {
    if (action.allowedSources.includes(source)) return null;
    return `Veiled Chicago Control Plane blocked ${action.title} from the ${source} action source.`;
  }

  private redactLocalOutput(value: string): string {
    const adapter = this.app.vault.adapter;
    if (!(adapter instanceof FileSystemAdapter)) return value;
    const root = adapter.getBasePath();
    const variants = new Set([root, root.replaceAll("\\", "/"), root.replaceAll("/", "\\")]);
    let redacted = value;
    for (const variant of variants) {
      if (variant) redacted = redacted.split(variant).join("<vault>");
    }
    return redacted;
  }

  private async updateStatusButton(): Promise<void> {
    if (!this.statusButton) return;
    const live = await this.readLiveState();
    const sessionMatch = live.latestLabel.match(/(?:session|s)\s*0?(\d+)/i);
    const session = sessionMatch?.[1] ? `S${sessionMatch[1].padStart(2, "0")}` : "S?";
    this.statusButton.setText(`VC / ${session} / ${live.deploymentMode}`);
    this.statusButton.setAttr(
      "aria-label",
      `Open Veiled Chicago Control Plane. Latest ${session}; deployment ${live.deploymentMode}.`
    );
  }

  private fileAt(path: string): TFile | null {
    const candidate = this.app.vault.getAbstractFileByPath(path);
    return candidate instanceof TFile ? candidate : null;
  }

  private commandManager(): CommandManagerCompat | null {
    const manager = (this.app as App & { commands?: CommandManagerCompat }).commands;
    return manager && typeof manager === "object" ? manager : null;
  }

  commandAvailable(id: string): boolean {
    const manager = this.commandManager();
    if (!manager) return false;
    if (typeof manager.findCommand === "function") return Boolean(manager.findCommand(id));
    return Boolean(manager.commands && Object.prototype.hasOwnProperty.call(manager.commands, id));
  }

  pluginEnabled(id: string): boolean {
    const manager = (this.app as App & { plugins?: PluginManagerCompat }).plugins;
    if (!manager || typeof manager !== "object") return false;
    return Boolean(manager.enabledPlugins?.has(id) || manager.plugins?.[id]);
  }

  private executeCommand(id: string): boolean {
    const manager = this.commandManager();
    return typeof manager?.executeCommandById === "function" && manager.executeCommandById(id);
  }
}

export { ACTION_BY_ID, CONTROL_ACTIONS, MANAGED_PROFILE_CLASSES, parseControlBlock, profilesForPath };
