import {
  App,
  FileView,
  FileSystemAdapter,
  FuzzySuggestModal,
  ItemView,
  MarkdownRenderer,
  MarkdownRenderChild,
  MarkdownView,
  Modal,
  Notice,
  Platform,
  Plugin,
  PluginSettingTab,
  Setting,
  setIcon,
  TFile,
  TFolder,
  type FuzzyMatch,
  WorkspaceLeaf
} from "obsidian";
import { execFile, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { isAbsolute } from "node:path";
import { hostname } from "node:os";
import { buildPlayedEvidencePreview, renderPlayedEvidencePreview, validatePlayedEvidenceSourceCheck, type PlayedEvidenceSourceCheck } from "./ai-workbench";
import {
  captureDraftBlock,
  captureDraftFieldsBlock,
  captureProposalId,
  newCaptureDraft,
  readCaptureDrafts,
  storeCaptureDraft,
  updateCaptureDraft,
  type CaptureDraft,
  type CaptureKind,
  type CaptureScope
} from "./capture-drafts";

import {
  ACTION_BY_ID,
  CONTROL_ACTIONS,
  MANAGED_PROFILE_CLASSES,
  isSessionRoomPickerAction,
  parseControlBlock,
  profilesForPath,
  type ActionSource,
  type ControlAction
} from "./actions";
import { ControlActionSearchModal } from "./command-search";
import { registerModalFocusTrap } from "./modal-focus";
import { INTERFACE_CAPABILITIES, capabilityRuntimeStatus } from "./capabilities";
import {
  buildEntityIndex,
  deriveEntityType,
  ENTITY_ROOT_REGISTRY,
  ENTITY_TYPES,
  entityAliasConflicts,
  entityMatchReasons,
  filterEntityIndex,
  type EntityIndexEntry,
  type EntityType
} from "./entity-navigator";
import {
  isCanonicalIsoTimestamp,
  isPrimaryRoute,
  normalizeFavoriteActionIds,
  normalizeRecentActions,
  ROUTE_DEFINITIONS,
  routeForLegacySection,
  RouteHistory,
  type PrimaryRoute,
  type RecentActionRecord
} from "./navigation";
import {
  buildDeclarationProposal,
  buildDeclarationSelectionProposal,
  buildEventProposal,
  buildManagedNoteProposal,
  buildSupportingTextProposal,
  buildCaptureCorrectionProposal,
  buildCandidateSupersessionProposal,
  validateSupportingTextSelection,
  buildQuickCaptureProposal,
  buildRunProposal,
  buildSessionRoomProposal,
  buildTranscriptionRequestProposal,
  CAPABILITY_POLICY,
  collectRunSelectionEvidence,
  contentMatchesExpected,
  contentHash,
  buildTargetBaseline,
  CONTEXT_PROFILES,
  MANAGED_NOTE_SCHEMAS,
  normalizeSessionDisplayName,
  normalizeSessionRoomPath,
  normalizeVaultPath,
  parseExplicitNextSession,
  parsePlayerDeclarations,
  resolveOperationMode,
  targetBaselineDifferences,
  validateProposal,
  validateControlResult,
  validateReviewedProposal,
  type ControlResult,
  type ContextProfileId,
  type MutationProposal,
  type ReviewedMutationProposal,
  type SupportingTextSelection
} from "./operating";
import {
  createCanonProposalRecord,
  createEvidenceRecord,
  createMutationReceiptRecord,
  evidenceContextSummary,
  rulingExpiryReview,
  evidenceSourceIdentity,
  parseLedgerJsonl,
  serializeLedgerRecord,
  sha256Hex,
  validateEvidenceContext,
  type EvidenceAudience,
  type EvidenceContext,
  type EvidenceRecord,
  type EvidenceReviewRecord,
  type FinalReviewStatus,
  type MutationReceiptRecord,
  type ProposalClaimClass,
  type SelectionAuthorityMode,
  type SelectionOriginPolicy
} from "./evidence-ledger";
import {
  buildCaptureEvidenceMutation,
  buildClosedSessionProposal,
  buildEvidenceReviewPreviewFromJsonl,
  buildLifecycleTransitionProposal,
  buildQueueCanonProposalMutation,
  buildReadySessionProposal,
  buildReviewEvidenceMutation,
  renderCloseoutProposalMarkdown,
  renderContextManifestMarkdown,
  resolveSelectionAuthorizationFromJsonl,
  type LedgerMutationPlan,
  type LifecycleMutationPlan
} from "./vc4-operations";
import {
  buildCloseoutPacket,
  buildContextManifest,
  buildRequiredSurfacePlan,
  latestPauseCheckpoint,
  parseLifecycleJsonl,
  recoverLifecycleFromJsonl,
  type ContextSourceInput,
  type CloseoutRecordReference,
  type OperatorCheckpoint,
  type SessionPhase
} from "./session-lifecycle";
import {
  rankTableOperations,
  type CurrentTableEntity,
  type TableActionId,
  type TableActionPlan,
  type TableEntityType
} from "./table-operations";
import {
  EvidencePreviewModal,
  PlayerPreviewModal,
  ProposalReviewModal,
  WorkflowFormModal,
  type WorkflowField,
  type WorkflowValues,
  type WorkflowDraftHooks,
  type WorkflowSecondaryAction
} from "./workflow-ui";
import { sessionControlRoomPath, VAULT_PATHS } from "./paths";
import {
  ENTITY_SEARCH_DEBOUNCE_MS,
  escapeSurface,
  groupRouteActions,
  normalizeStartupSurface,
  parseAdStatblock,
  sanitizeAdStatblockMarkdown,
  shouldGroupRouteActions,
  stableDomIdToken,
  type StartupSurface
} from "./ui-contract";
import {
  CoreWebViewerController,
  isSafeMapUrl,
  resolveWebViewerActionUrl,
  WEB_VIEWER_CANCELLED_MESSAGE
} from "./web-viewer";

const VIEW_TYPE = "veiled-chicago-control-plane";
const CURRENT_STATE_PATH = VAULT_PATHS.currentState;
const CURRENT_LEADS_PATH = VAULT_PATHS.currentLeads;
const APPROVED_AUDIO_EXTENSIONS = new Set(["aac", "flac", "m4a", "mp3", "ogg", "wav", "webm"]);
const EVIDENCE_LEDGER_ACTIONS = new Set([
  "capture-table-fact",
  "capture-selection-evidence",
  "capture-open-question",
  "capture-ruling",
  "queue-canon-proposal",
  "review-evidence",
  "record-table-state",
  "report-integration-failure"
]);
const SESSION_LIFECYCLE_ACTIONS = new Set([
  "prepare-session",
  "run-session-preflight",
  "start-session",
  "pause-session",
  "resume-active-session",
  "end-session"
]);
const TABLE_OPERATION_ACTIONS = new Set([
  "open-table-operations",
  "record-table-state",
  "queue-audio",
  "reveal-reviewed-handout",
  "report-integration-failure"
]);
const VC4_GENERATOR = { id: "veiled-chicago-control-plane", version: "4.0.0" } as const;
const PLAYER_EXPORT_SCRIPT = "9-System/Automation/scripts/session_operations.py";
const PLAYER_EXPORT_ROOT = ".tmp/player-safe-exports";
const AI_POLICY_PATH = "9-System/Docs/Vault Operations/AI Context and Tool Policy.md";
const AI_EVALUATION_CORPUS_PATH = "9-System/Evaluation/Veiled Chicago 4.0/retrieval-ai-corpus.json";
const MAX_SELECTION_AGE_MS = 365 * 24 * 60 * 60 * 1_000;
const MAX_REVIEW_AGE_MS = 365 * 24 * 60 * 60 * 1_000;

interface EvidenceCaptureConfig {
  readonly title: string;
  readonly description: string;
  readonly evidenceType: "table-fact" | "open-question" | "ruling" | "integration-failure";
  readonly authorityMode: "played-observation" | "dm-ruling";
  readonly runtimeOrigin: string;
  readonly payloadLabel: string;
  readonly payloadPlaceholder?: string;
  readonly defaultAudience?: EvidenceAudience;
  readonly payloadPrefix?: string;
}

function captureEvidenceContext(type: EvidenceCaptureConfig["evidenceType"], values: WorkflowValues): EvidenceContext | undefined {
  if (type === "table-fact") {
    const status = stringValue(values, "attendance");
    if (status === "none") {
      if (stringValue(values, "participant").trim() || stringValue(values, "observationSource").trim()) throw new Error("Choose an attendance status to retain the participant and observation source, or clear those attendance fields.");
      return undefined;
    }
    return validateEvidenceContext({ kind: "attendance", status, participant: stringValue(values, "participant"), observationSource: stringValue(values, "observationSource") }, type);
  }
  if (type === "ruling") return validateEvidenceContext({ kind: "ruling", scope: stringValue(values, "scope"), expiry: stringValue(values, "expiry"), citedSource: stringValue(values, "citedSource"), laterReview: stringValue(values, "laterReview") }, type);
  return undefined;
}

interface SessionTransitionBinding {
  readonly scope: CaptureScope;
  readonly headHash: string;
  readonly source: { path: string; contentHash: string };
}

interface PlayerExportReceipt {
  readonly schema_version: 1;
  readonly artifact_type: "player-safe-preview";
  readonly preview_only: true;
  readonly source_path: string;
  readonly source_sha256: string;
  readonly rendered_sha256: string;
  readonly deterministic_filename: string;
  readonly audience: "players";
  readonly canon_status: "reviewed-source-preview";
  readonly public_title: string;
  readonly recipient_context: "Whole party · local preview";
}

interface ControlPlaneSettings {
  automationEnabled: boolean;
  pythonExecutable: string;
  evidenceLedgerEnabled: boolean;
  sessionLifecycleEnabled: boolean;
  tableOperationsEnabled: boolean;
  worldStatePropagationEnabled: boolean;
  aiWorkbenchEnabled: boolean;
  mapIntegrationEnabled: boolean;
  audioIntegrationEnabled: boolean;
  handoffExportEnabled: boolean;
  autoProfiles: boolean;
  openNotesInNewTab: boolean;
  confirmScriptActions: boolean;
  mapUrl: string;
  scriptTimeoutSeconds: number;
  maxOutputCharacters: number;
  activeSessionRoom: string | null;
  activeSessionName: string | null;
  activeContextProfile: ContextProfileId;
  activeRoute: PrimaryRoute;
  startupSurface: StartupSurface;
  favoriteActionIds: string[];
  recentActions: RecentActionRecord[];
  recentRuns: RunRecord[];
  recentTransactions: TransactionRecord[];
  proposalReplayIds: string[];
  captureDrafts: unknown;
}

interface RunRecord {
  actionId: string;
  title: string;
  ok: boolean;
  timestamp: string;
  durationMs: number;
  output: string;
}

interface TransactionRecord {
  id: string;
  title: string;
  ok: boolean;
  timestamp: string;
  operationCount: number;
  summary: string;
}

interface LiveState {
  latestLabel: string;
  latestFile: TFile | null;
  nextSession: number | null;
  deploymentMode: string;
  openLeadTasks: number;
  stateModified: number | null;
  activeSessionRoom: string | null;
  activeSessionName: string | null;
}

interface HealthCheck {
  label: string;
  state: "pass" | "attention" | "info";
  detail: string;
}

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

const DEFAULT_SETTINGS: ControlPlaneSettings = {
  automationEnabled: false,
  pythonExecutable: "",
  evidenceLedgerEnabled: true,
  sessionLifecycleEnabled: true,
  tableOperationsEnabled: true,
  worldStatePropagationEnabled: false,
  aiWorkbenchEnabled: false,
  mapIntegrationEnabled: true,
  audioIntegrationEnabled: true,
  handoffExportEnabled: true,
  autoProfiles: true,
  openNotesInNewTab: true,
  confirmScriptActions: true,
  mapUrl: "http://127.0.0.1:5173/",
  scriptTimeoutSeconds: 45,
  maxOutputCharacters: 12000,
  activeSessionRoom: null,
  activeSessionName: null,
  activeContextProfile: "session-live",
  activeRoute: "home",
  startupSurface: "control-plane",
  favoriteActionIds: [],
  recentActions: [],
  recentRuns: [],
  recentTransactions: [],
  captureDrafts: [],
  proposalReplayIds: []
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function isValidPythonExecutable(value: string): boolean {
  return value === "" || (value.length <= 4096 && isAbsolute(value) && !/[\r\n\0]/u.test(value));
}

function selectedPythonExecutable(configured?: string): string {
  const value = configured?.trim() ?? "";
  if (value) {
    if (!isValidPythonExecutable(value) || !existsSync(value)) {
      throw new Error("The configured Python executable is unavailable. Review the absolute path in Control Plane settings.");
    }
    return value;
  }
  return process.env.PYTHON_BIN || (existsSync("/opt/homebrew/bin/python3") ? "/opt/homebrew/bin/python3" : "python3");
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

function openExternalUrl(raw: string): void {
  window.open(raw, "_blank", "noopener,noreferrer");
}

function attributeToken(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const token = value
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return token || null;
}

function setFieldValidation(
  input: HTMLInputElement,
  error: HTMLElement,
  valid: boolean,
  message: string
): void {
  input.setAttr("aria-invalid", String(!valid));
  input.toggleClass("is-invalid", !valid);
  error.hidden = valid;
  error.setText(valid ? "" : message);
}

function isRunRecord(value: unknown): value is RunRecord {
  const record = asRecord(value);
  return (
    typeof record.actionId === "string" &&
    ACTION_BY_ID.has(record.actionId) &&
    typeof record.title === "string" &&
    typeof record.ok === "boolean" &&
    isCanonicalIsoTimestamp(record.timestamp) &&
    typeof record.durationMs === "number" &&
    Number.isFinite(record.durationMs) &&
    record.durationMs >= 0 &&
    typeof record.output === "string"
  );
}

function isTransactionRecord(value: unknown): value is TransactionRecord {
  const record = asRecord(value);
  return (
    typeof record.id === "string" &&
    typeof record.title === "string" &&
    typeof record.ok === "boolean" &&
    isCanonicalIsoTimestamp(record.timestamp) &&
    typeof record.operationCount === "number" &&
    Number.isInteger(record.operationCount) &&
    record.operationCount >= 0 &&
    typeof record.summary === "string"
  );
}

function isContextProfileId(value: unknown): value is ContextProfileId {
  return typeof value === "string" && CONTEXT_PROFILES.some((profile) => profile.id === value);
}

function stringValue(values: WorkflowValues, id: string): string {
  const value = values[id];
  return typeof value === "string" ? value : "";
}

function frontmatterField(contents: string, key: string): string | null {
  const block = contents.match(/^---\n([\s\S]*?)\n---(?:\n|$)/u)?.[1];
  if (!block || !/^[A-Za-z0-9_-]+$/u.test(key)) return null;
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = block.match(new RegExp(`^${escaped}:\\s*(?:"([^"]*)"|'([^']*)'|(.+?))\\s*$`, "mu"));
  return match ? (match[1] ?? match[2] ?? match[3] ?? "").trim() : null;
}

function lifecycleSessionId(displayName: string): string {
  const slug = displayName
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!slug || slug.length > 191) throw new Error(`Could not derive a stable lifecycle ID from ${displayName}.`);
  return slug;
}

function commaSeparatedValues(value: string): string[] {
  return [...new Set(value.split(",").map((item) => item.trim()).filter(Boolean))].sort((left, right) =>
    left.localeCompare(right)
  );
}

function exactFullReplacementDiff(currentValue: string, proposedValue: string): string {
  if (currentValue === proposedValue) throw new Error("The proposed value is byte-identical to the current value.");
  return JSON.stringify(
    {
      format: "vc4-exact-full-replacement-v1",
      currentSha256: sha256Hex(currentValue),
      proposedSha256: sha256Hex(proposedValue),
      currentValue,
      proposedValue
    },
    null,
    2
  );
}

function strictFrontmatterTrue(value: unknown): boolean {
  return value === true;
}

function isFinalReviewStatus(value: string): value is FinalReviewStatus {
  return value === "approved" || value === "rejected" || value === "conflicted" || value === "stale" || value === "superseded";
}

function isProposalClaimClass(value: string): value is ProposalClaimClass {
  return value === "observed" || value === "confirmed" || value === "inferred-consequence" || value === "operational";
}

function isEventStatus(value: string): value is "confirmed" | "contested" | "unknown" {
  return value === "confirmed" || value === "contested" || value === "unknown";
}

function isAudience(value: string): value is "dm" | "players" | "both" {
  return value === "dm" || value === "players" || value === "both";
}

function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest('input, textarea, select, [contenteditable="true"]'));
}

function successfulActionReceipt(action: ControlAction): { readonly label: string; readonly announcement: string } {
  switch (action.kind) {
    case "script":
      return { label: "SUCCESS", announcement: "completed" };
    case "command":
    case "integration":
    case "external":
      return { label: "DISPATCHED", announcement: "adapter dispatched" };
    default:
      return { label: "OPENED", announcement: "opened" };
  }
}

class ConfirmActionModal extends Modal {
  private confirmed = false;
  private readonly opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  private readonly openerFocusKey = this.opener?.dataset.vcFocus ?? null;

  constructor(
    app: App,
    private readonly message: string,
    private readonly onConfirm: () => void,
    private readonly onDismiss: (confirmed: boolean) => void
  ) {
    super(app);
    registerModalFocusTrap(this);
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
    window.setTimeout(() => cancel.focus(), 0);
  }

  onClose(): void {
    const opener = this.opener;
    const focusKey = this.openerFocusKey;
    this.onDismiss(this.confirmed);
    this.contentEl.empty();
    window.setTimeout(() => {
      const active = document.activeElement;
      const activeModal = active instanceof HTMLElement ? active.closest<HTMLElement>(".modal") : null;
      if (activeModal?.isConnected && activeModal !== this.modalEl) return;
      const keyedTarget = focusKey
        ? [...document.querySelectorAll<HTMLElement>("[data-vc-focus]")].find(
            (element) => element.dataset.vcFocus === focusKey
          ) ?? null
        : null;
      const target = opener?.isConnected ? opener : keyedTarget;
      target?.focus({ preventScroll: true });
    }, 0);
  }
}

class SessionRoomSuggestModal extends FuzzySuggestModal<SessionRoomChoice> {
  constructor(
    app: App,
    private readonly choices: readonly SessionRoomChoice[],
    private readonly currentRoomPath: string | null,
    private readonly onChoose: (choice: SessionRoomChoice) => void,
    private readonly onDismiss: () => void
  ) {
    super(app);
    this.setPlaceholder("Choose your active session room…");
    this.setInstructions([
      { command: "↑↓", purpose: "navigate" },
      { command: "↵", purpose: "use this room" },
      { command: "esc", purpose: "cancel without changing room" }
    ]);
  }

  onOpen(): void {
    super.onOpen();
    this.modalEl.addClass("vc-control-session-room-modal");
    this.inputEl.setAttr("aria-label", "Select an existing direct-child session folder");
    const current = this.choices.find((choice) => choice.roomPath === this.currentRoomPath);
    const descriptionId = `vc-control-room-description-${crypto.randomUUID()}`;
    const description = this.modalEl.createEl("p", {
      cls: "vc-control-session-room-context",
      text: `${current ? `Current room: ${current.displayName}.` : "No active room selected."} Selecting a working folder leaves the declared next session and canon unchanged.`,
      attr: { id: descriptionId }
    });
    this.modalEl.prepend(description);
    this.inputEl.setAttr("aria-describedby", descriptionId);
  }

  getItems(): SessionRoomChoice[] {
    return [...this.choices];
  }

  getItemText(choice: SessionRoomChoice): string {
    return `${choice.displayName} ${choice.roomPath}`;
  }

  renderSuggestion({ item: choice }: FuzzyMatch<SessionRoomChoice>, element: HTMLElement): void {
    element.createEl("strong", { text: choice.displayName });
    if (choice.roomPath === this.currentRoomPath) {
      element.createEl("span", { cls: "vc-control-session-room-current", text: "Current room" });
      element.setAttr("aria-current", "true");
    }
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

class ControlPlaneView extends ItemView {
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
  private entitySelectedPath: string | null = null;
  private renderGeneration = 0;
  private closed = false;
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
    this.closed = false;
    this.contentEl.addEventListener("keydown", this.handleKeydown);
    await this.render();
    if (this.closed) return;
    this.contextResizeObserver = new ResizeObserver(() => this.reconcileContextPresentation());
    this.contextResizeObserver.observe(this.contentEl);
  }

  async onClose(): Promise<void> {
    this.closed = true;
    ++this.renderGeneration;
    this.contentEl.removeEventListener("keydown", this.handleKeydown);
    if (this.entitySearchTimer !== null) window.clearTimeout(this.entitySearchTimer);
    this.entitySearchTimer = null;
    this.contextResizeObserver?.disconnect();
    this.contextResizeObserver = null;
  }

  async render(announcement?: string): Promise<void> {
    if (this.closed) return;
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
    if (this.closed) return;
    if (section === "entity-navigator" && this.plugin.settings.activeRoute === "world" &&
        (this.entityQuery || this.entityType || this.entityStatus || this.entitySelectedPath)) {
      await this.render();
      if (!this.closed) {
        const selected = `entity-${this.entitySelectedPath}`;
        const visible = [...this.contentEl.querySelectorAll<HTMLElement>("[data-vc-focus]")].some((element) => element.dataset.vcFocus === selected);
        this.restoreFocus(visible ? selected : "entity-search");
      }
      return;
    }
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
    if (route === "home" || route === "session") this.renderActiveSessionRoom(container, live);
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
      case "session":
        this.renderRouteActions(container, route, new Set(["set-active-session-room"]));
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
    if (target) window.setTimeout(() => {
      if (!this.closed && target.isConnected) target.focus({ preventScroll: true });
    }, 0);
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

  private renderActiveSessionRoom(container: HTMLElement, live: LiveState): void {
    const active = this.plugin.activeSession();
    const descriptionId = `vc-control-active-room-description-${this.instanceId}`;
    const section = container.createEl("section", {
      cls: "vc-control-section vc-control-active-room",
      attr: { "aria-label": "Active session room", "data-vc-section": "active-session-room" }
    });
    const summary = section.createDiv({ cls: "vc-control-active-room-summary" });
    summary.createEl("h2", { text: "Active session room" });
    summary.createEl("strong", { text: active?.displayName ?? "None selected" });
    if (active) summary.createEl("small", { cls: "vc-control-active-room-path", text: active.roomPath });
    else if (this.plugin.settings.activeSessionRoom) {
      summary.createEl("p", { text: "The saved room is unavailable. Choose an existing session folder." });
    }
    summary.createEl("p", {
      text: `Working folder for captures and session tools. Declared next session: ${live.nextSession === null ? "not declared" : `Session ${live.nextSession}`}. Selecting a room leaves that declaration and canon unchanged.`,
      attr: { id: descriptionId }
    });
    const select = section.createEl("button", {
      cls: "mod-cta",
      text: active ? "Change active room" : "Select active room",
      attr: { "aria-describedby": descriptionId }
    });
    select.type = "button";
    select.dataset.vcFocus = "active-room-select";
    select.addEventListener("click", () => void this.plugin.executeAction("set-active-session-room", "view"));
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
    for (const id of ["open-latest-played", "open-current-state", "open-current-leads"]) {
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
    const ambiguity = section.createEl("div", { attr: { "aria-label": "Shared aliases" } });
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
      ambiguity.empty();
      for (const conflict of entityAliasConflicts(index, this.entityQuery)) {
        ambiguity.createEl("p", {
          text: `Shared alias “${conflict.alias}” names ${conflict.paths.length} different owners. Filters may hide some; use the full title or path to choose an owner.`
        });
      }
      results.empty();
      results.toggleClass("is-empty", filtered.items.length === 0);
      if (filtered.items.length === 0) {
        const empty = results.createEl("li", { text: "No indexed entity matches the current fixed filters. This lookup does not establish an answer or a new campaign fact." });
        const routes = empty.createDiv({ cls: "vc-control-router-actions" });
        const gaps = routes.createEl("button", { text: "Open recorded campaign gaps", type: "button" });
        gaps.addEventListener("click", () => void this.plugin.openLookupGaps());
        const broader = routes.createEl("button", { text: "Open scoped Quick Search", type: "button" });
        broader.addEventListener("click", () => void this.plugin.executeAction("open-quick-search", "view"));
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
    const matchId = `vc-control-entity-match-${token}`;
    const selectedId = `vc-control-entity-selected-${token}`;
    const item = container.createEl("li");
    const button = item.createEl("button", { cls: "vc-control-entity-result" });
    button.type = "button";
    button.dataset.vcFocus = `entity-${entry.path}`;
    button.setAttr("aria-labelledby", titleId);
    button.setAttr("aria-describedby", `${pathId} ${badgesId} ${matchId} ${selectedId}`);
    const copy = button.createSpan({ cls: "vc-control-entity-result-copy" });
    copy.createSpan({ cls: "vc-control-entity-result-title", text: entry.title, attr: { id: titleId } });
    copy.createSpan({ cls: "vc-control-entity-result-path", text: entry.path, attr: { id: pathId } });
    const reasons = entityMatchReasons(entry, this.entityQuery);
    copy.createEl("small", { text: reasons.map(({ field, value }) => `Matched ${field}: ${value}`).join(" · "), attr: { id: matchId } }).hidden = reasons.length === 0;
    copy.createEl("small", { text: entry.path === this.entitySelectedPath ? "Last opened" : "", attr: { id: selectedId, "data-vc-entity-selection": "" } }).hidden = entry.path !== this.entitySelectedPath;
    if (entry.path === this.entitySelectedPath) button.setAttr("aria-current", "true");
    const badges = button.createSpan({ cls: "vc-control-entity-badges", attr: { id: badgesId } });
    badges.createSpan({ cls: "vc-control-entity-badge", text: entry.type.toUpperCase() });
    if (entry.status) badges.createSpan({ cls: "vc-control-entity-badge", text: entry.status });
    if (entry.audience) badges.createSpan({ cls: "vc-control-entity-badge", text: `AUDIENCE ${entry.audience}` });
    badges.createSpan({ cls: "vc-control-entity-badge", text: `CANON ${entry.canonStatus ?? "unclassified"}` });
    badges.createSpan({ cls: "vc-control-entity-badge", text: `RETRIEVAL ${entry.retrievalScope ?? "unclassified"}` });
    button.addEventListener("click", () => void this.openEntityResult(entry.path));
  }

  private async openEntityResult(path: string): Promise<void> {
    if (this.closed || !await this.plugin.openEntityPath(path) || this.closed) return;
    this.entitySelectedPath = path;
    for (const button of this.contentEl.querySelectorAll<HTMLElement>(".vc-control-entity-result")) {
      const selected = button.dataset.vcFocus === `entity-${path}`;
      if (selected) button.setAttr("aria-current", "true");
      else button.removeAttribute("aria-current");
      const marker = button.querySelector<HTMLElement>("[data-vc-entity-selection]");
      if (marker) {
        marker.setText(selected ? "Last opened" : "");
        marker.hidden = !selected;
      }
    }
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
    heading.createSpan({ text: "Local; output paths redacted" });
    section.createEl("p", { cls: "vc-control-execution-target", text: `Target: ${this.plugin.executionTarget()}` });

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
      summary.createEl("pre", {
        text: run.output || "No output.",
        attr: { tabindex: "0", "aria-label": `${run.title} automation output` }
      });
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

class ControlPlaneSettingTab extends PluginSettingTab {
  constructor(app: App, private readonly plugin: VeiledChicagoControlPlane) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.addClass("vc-control-settings");
    containerEl.createEl("h2", { text: "Veiled Chicago Control Plane" });
    containerEl.createEl("p", {
      text: "The plugin never executes commands supplied by notes. Markdown control blocks can reference only compiled action IDs."
    });

    containerEl.createEl("h3", { text: "Veiled Chicago 4.0 workflow boundaries" });

    new Setting(containerEl)
      .setName("Evidence ledger")
      .setDesc("Enable append-only evidence capture and human review. Capture never mutates canonical owners.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.evidenceLedgerEnabled).onChange(async (value) => {
          this.plugin.settings.evidenceLedgerEnabled = value;
          await this.plugin.saveSettings();
          await this.plugin.refreshViews();
        })
      );

    new Setting(containerEl)
      .setName("Session lifecycle")
      .setDesc("Enable the explicit selected, preflight, ready, live, paused, closeout, reviewed, and closed state machine.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.sessionLifecycleEnabled).onChange(async (value) => {
          this.plugin.settings.sessionLifecycleEnabled = value;
          await this.plugin.saveSettings();
          await this.plugin.refreshViews();
        })
      );

    new Setting(containerEl)
      .setName("Contextual table operations")
      .setDesc("Rank fixed live-table actions by explicit room, entity, lifecycle phase, and capability health.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.tableOperationsEnabled).onChange(async (value) => {
          this.plugin.settings.tableOperationsEnabled = value;
          await this.plugin.saveSettings();
          await this.plugin.refreshViews();
        })
      );

    new Setting(containerEl)
      .setName("Reviewed world-state application")
      .setDesc("Disabled by default. Enable only after a rollback drill; approval and a fresh version match remain mandatory.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.worldStatePropagationEnabled).onChange(async (value) => {
          this.plugin.settings.worldStatePropagationEnabled = value;
          await this.plugin.saveSettings();
          await this.plugin.refreshViews();
        })
      );

    new Setting(containerEl)
      .setName("AI workbench")
      .setDesc("Disabled by default. It remains proposal-only and cannot unlock selection, RUN, canon, or computer control.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.aiWorkbenchEnabled).onChange(async (value) => {
          this.plugin.settings.aiWorkbenchEnabled = value;
          await this.plugin.saveSettings();
          await this.plugin.refreshViews();
        })
      );

    containerEl.createEl("h3", { text: "Optional local integrations" });

    new Setting(containerEl)
      .setName("Map integration")
      .setDesc("Allow the fixed loopback map target. Disabling it leaves all non-map session workflows available.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.mapIntegrationEnabled).onChange(async (value) => {
          this.plugin.settings.mapIntegrationEnabled = value;
          await this.plugin.saveSettings();
          await this.plugin.refreshViews();
        })
      );

    new Setting(containerEl)
      .setName("Audio integration")
      .setDesc("Allow reviewed local audio queue and recorder routes. No autoplay, upload, or background recording.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.audioIntegrationEnabled).onChange(async (value) => {
          this.plugin.settings.audioIntegrationEnabled = value;
          await this.plugin.saveSettings();
          await this.plugin.refreshViews();
        })
      );

    new Setting(containerEl)
      .setName("Player-safe handoff export")
      .setDesc("Allow the fixed local exporter to preview only direct issued whole-party handouts.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.handoffExportEnabled).onChange(async (value) => {
          this.plugin.settings.handoffExportEnabled = value;
          await this.plugin.saveSettings();
          await this.plugin.refreshViews();
        })
      );

    new Setting(containerEl)
      .setName("Automatic workflow profiles")
      .setDesc("Apply existing vcg-dashboard/session/dossier/data/map/handout classes by path and frontmatter without rewriting notes.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.autoProfiles).onChange(async (value) => {
          this.plugin.settings.autoProfiles = value;
          await this.plugin.saveSettings();
          this.plugin.applyProfilesToAllLeaves();
        })
      );

    new Setting(containerEl)
      .setName("Startup surface")
      .setDesc("Open or reuse one Control Plane tab when Obsidian's layout is ready, or leave the saved layout unchanged.")
      .addDropdown((dropdown) =>
        dropdown
          .addOption("control-plane", "Control Plane")
          .addOption("none", "Saved layout only")
          .setValue(this.plugin.settings.startupSurface)
          .onChange(async (value) => {
            this.plugin.settings.startupSurface = normalizeStartupSurface(value);
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Active AI context profile")
      .setDesc("Retrieval policy contract only. Every profile remains read-only toward canonical owners.")
      .addDropdown((dropdown) => {
        for (const profile of CONTEXT_PROFILES) dropdown.addOption(profile.id, profile.title);
        dropdown.setValue(this.plugin.settings.activeContextProfile).onChange(async (value) => {
          if (!isContextProfileId(value)) return;
          await this.plugin.setActiveContextProfile(value);
        });
      });

    const activeSession = this.plugin.activeSession();
    const hasStoredSession = Boolean(
      this.plugin.settings.activeSessionRoom || this.plugin.settings.activeSessionName
    );
    new Setting(containerEl)
      .setName("Explicit active session room")
      .setDesc(
        activeSession
          ? `${activeSession.displayName}: ${activeSession.roomPath}`
          : hasStoredSession
            ? "Stored selection is unavailable or no longer an existing direct-child session folder. Select another room or clear it."
            : "Not selected. The plugin will not infer a room from filenames or next_session."
      )
      .addButton((button) =>
        button.setButtonText("Select").onClick(() => void this.plugin.executeAction("set-active-session-room", "command"))
      )
      .addButton((button) =>
        button
          .setButtonText("Clear")
          .setDisabled(!hasStoredSession)
          .onClick(async () => {
            this.plugin.settings.activeSessionRoom = null;
            this.plugin.settings.activeSessionName = null;
            await this.plugin.saveSettings();
            this.display();
            await this.plugin.refreshViews();
          })
      );

    new Setting(containerEl)
      .setName("Open notes in new tabs")
      .setDesc("Keep the control plane visible while opening campaign surfaces.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.openNotesInNewTab).onChange(async (value) => {
          this.plugin.settings.openNotesInNewTab = value;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName("Enable local automation")
      .setDesc("Allow the desktop app to call the audited Python wrapper with exact action IDs. Navigation remains available when disabled.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.automationEnabled).onChange(async (value) => {
          this.plugin.settings.automationEnabled = value;
          await this.plugin.saveSettings();
          await this.plugin.refreshViews();
        })
      );

    const pythonSetting = new Setting(containerEl)
      .setName("Python executable")
      .setDesc("Optional absolute path to this computer’s isolated Python environment. Used by maintenance, player previews and closeout verification. Blank uses PYTHON_BIN, then the available platform default.");
    const pythonErrorId = `vc-control-python-error-${crypto.randomUUID()}`;
    const pythonError = pythonSetting.descEl.createDiv({
      cls: "vc-control-setting-error",
      attr: { id: pythonErrorId, role: "status", "aria-live": "polite" }
    });
    pythonSetting.addText((text) => {
      text.inputEl.setAttr("aria-describedby", pythonErrorId);
      const validate = (value: string): boolean => {
        const valid = isValidPythonExecutable(value.trim()) && (!value.trim() || existsSync(value.trim()));
        setFieldValidation(text.inputEl, pythonError, valid, "Enter an existing absolute executable path, or leave blank for the default.");
        return valid;
      };
      text.setPlaceholder("/absolute/path/to/venv/bin/python3").setValue(this.plugin.settings.pythonExecutable).onChange(async (value) => {
        if (validate(value)) {
          this.plugin.settings.pythonExecutable = value.trim();
          await this.plugin.saveSettings();
        }
      });
      validate(this.plugin.settings.pythonExecutable);
    });

    new Setting(containerEl)
      .setName("Confirm process actions")
      .setDesc("Require an in-app confirmation before starting or stopping the local map server.")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.confirmScriptActions).onChange(async (value) => {
          this.plugin.settings.confirmScriptActions = value;
          await this.plugin.saveSettings();
        })
      );

    const mapSetting = new Setting(containerEl)
      .setName("Local map URL")
      .setDesc("Loopback HTTP URL opened only in Obsidian's core Web Viewer.");
    const mapErrorId = `vc-control-map-url-error-${crypto.randomUUID()}`;
    const mapError = mapSetting.descEl.createDiv({
      cls: "vc-control-setting-error",
      attr: { id: mapErrorId, role: "status", "aria-live": "polite" }
    });
    mapSetting.addText((text) => {
      text.inputEl.setAttr("aria-describedby", mapErrorId);
      const validate = (value: string): boolean => {
        const trimmed = value.trim();
        const valid = Boolean(trimmed && isSafeMapUrl(trimmed));
        setFieldValidation(
          text.inputEl,
          mapError,
          valid,
          "Enter an http://127.0.0.1, http://localhost, or http://[::1] URL without credentials."
        );
        return valid;
      };
      text.setPlaceholder(DEFAULT_SETTINGS.mapUrl).setValue(this.plugin.settings.mapUrl).onChange(async (value) => {
        const trimmed = value.trim();
        if (validate(value)) {
          this.plugin.settings.mapUrl = trimmed;
          await this.plugin.saveSettings();
        }
      });
      validate(this.plugin.settings.mapUrl);
    });

    const timeoutSetting = new Setting(containerEl)
      .setName("Automation timeout")
      .setDesc("Seconds before a foreground audit is terminated. Range: 5–300.");
    const timeoutErrorId = `vc-control-timeout-error-${crypto.randomUUID()}`;
    const timeoutError = timeoutSetting.descEl.createDiv({
      cls: "vc-control-setting-error",
      attr: { id: timeoutErrorId, role: "status", "aria-live": "polite" }
    });
    timeoutSetting.addText((text) => {
      text.inputEl.setAttr("aria-describedby", timeoutErrorId);
      const validate = (value: string): number | null => {
        const parsed = Number.parseInt(value, 10);
        const valid = /^\d+$/.test(value.trim()) && Number.isFinite(parsed) && parsed >= 5 && parsed <= 300;
        setFieldValidation(text.inputEl, timeoutError, valid, "Enter a whole number from 5 through 300.");
        return valid ? parsed : null;
      };
      text.setValue(String(this.plugin.settings.scriptTimeoutSeconds)).onChange(async (value) => {
        const parsed = validate(value);
        if (parsed !== null) {
          this.plugin.settings.scriptTimeoutSeconds = parsed;
          await this.plugin.saveSettings();
        }
      });
      validate(String(this.plugin.settings.scriptTimeoutSeconds));
    });
  }
}

/** A Markdown context owns listeners; the plugin only tracks mounted refresh targets. */
class ControlBlockRenderChild extends MarkdownRenderChild {
  private readonly buttons = new Map<ControlAction, HTMLButtonElement>();
  private roomStatus: HTMLElement | null = null;
  private active = false;
  private connectedOnce = false;

  constructor(element: HTMLElement, private readonly plugin: VeiledChicagoControlPlane, private readonly source: string) {
    super(element);
  }

  onload(): void {
    this.active = true;
    this.connectedOnce = false;
    const element = this.containerEl;
    element.empty();
    element.addClass("vc-control-block-host");
    try {
      const spec = parseControlBlock(this.source);
      const section = element.createEl("section", {
        cls: `vc-control-block${spec.compact ? " is-compact" : ""}`,
        attr: { "aria-label": spec.title }
      });
      const header = section.createEl("header");
      header.createEl("h3", { text: spec.title });
      header.createEl("p", { text: spec.subtitle });
      if (spec.actions.includes("set-active-session-room")) {
        this.roomStatus = section.createEl("p", {
          cls: "vc-control-block-room",
          attr: { role: "status", "aria-live": "polite", "aria-atomic": "true" }
        });
      }
      const grid = section.createDiv({ cls: "vc-control-block-grid" });
      for (const actionId of spec.actions) {
        const action = ACTION_BY_ID.get(actionId);
        if (action) {
          const button = this.plugin.createActionButton(action, "block", undefined, spec.compact, this);
          this.buttons.set(action, button);
          grid.appendChild(button);
        }
      }
      this.plugin.registerControlBlock(this);
      this.refresh();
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

  refresh(): void {
    if (!this.active) return;
    if (!this.containerEl.isConnected && this.connectedOnce) {
      this.unload();
      return;
    }
    this.connectedOnce ||= this.containerEl.isConnected;
    if (this.roomStatus) {
      const active = this.plugin.activeSession();
      const selected = active
        ? `Active session room: ${active.displayName} (${active.roomPath}).`
        : `Active session room: None selected.${this.plugin.settings.activeSessionRoom ? " The saved room is unavailable; choose an existing room." : ""}`;
      const status = `${selected} Selection changes Control Plane settings only; it does not change declared next session or campaign canon.`;
      if (this.roomStatus.textContent !== status) this.roomStatus.setText(status);
    }
    for (const [action, button] of this.buttons) this.plugin.refreshActionButton(button, action);
  }

  onunload(): void {
    this.active = false;
    this.plugin.unregisterControlBlock(this);
    this.buttons.clear();
    this.roomStatus = null;
  }
}

export default class VeiledChicagoControlPlane extends Plugin {
  settings: ControlPlaneSettings = { ...DEFAULT_SETTINGS };
  private readonly runningActions = new Set<string>();
  private readonly mountedControlBlocks = new Set<ControlBlockRenderChild>();
  private readonly profileAssignments = new Map<HTMLElement, Set<string>>();
  private readonly attributeAssignments = new Map<HTMLElement, Map<string, string | null>>();
  private readonly tabSelectSnapshots = new Map<HTMLSelectElement, { bound: string | null; controls: string | null }>();
  private readonly tabBoxSnapshots = new Map<HTMLElement, { id: string | null; ready: string | null }>();
  private readonly tabPanelSnapshots = new Map<HTMLElement, { hidden: string | null; ariaHidden: string | null }>();
  private readonly insertedStateLabels = new Set<HTMLElement>();
  private readonly activeChildren = new Set<ChildProcess>();
  private readonly pendingConfirmationModals = new Set<ConfirmActionModal>();
  private readonly pendingWorkflowModals = new Set<WorkflowFormModal | EvidencePreviewModal>();
  private readonly pendingProposalModals = new Set<ProposalReviewModal>();
  private readonly pendingPlayerPreviewModals = new Set<PlayerPreviewModal>();
  private playerPreviewRevision = 0;
  private evidencePreviewRevision = 0;
  private readonly pendingCommandSearchModals = new Set<ControlActionSearchModal>();
  private readonly pendingSessionRoomModals = new Set<SessionRoomSuggestModal>();
  private modalChainOpener: HTMLElement | null = null;
  private commandSearchRefreshPending = false;
  private activationPromise: Promise<WorkspaceLeaf> | null = null;
  private webViewerController: CoreWebViewerController<WorkspaceLeaf> | null = null;
  private entityIndex: readonly EntityIndexEntry[] | null = null;
  private transactionInProgress = false;
  private refreshTimer: number | null = null;
  private statusButton: HTMLButtonElement | null = null;
  private unloading = false;
  private settingsSaveQueue: Promise<void> = Promise.resolve();
  private readonly openCaptureKinds = new Set<CaptureKind>();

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
    if (this.unloading) return;
    await this.recoverActiveSessionRegistry();
    if (this.unloading) return;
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

    this.registerMarkdownCodeBlockProcessor("vcg-control", (source, element, context) => {
      context.addChild(new ControlBlockRenderChild(element, this, source));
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
        this.invalidatePlayerPreviews(file.path);
        if (file.path === CURRENT_STATE_PATH || file.path === CURRENT_LEADS_PATH) this.scheduleRefresh();
        if (deriveEntityType(file.path)) this.invalidateEntityIndex();
      })
    );
    this.registerEvent(this.app.vault.on("modify", (file) => this.invalidatePlayerPreviews(file.path, file instanceof TFolder)));
    this.app.workspace.onLayoutReady(() => {
      if (this.unloading) return;
      this.registerEvent(
        this.app.vault.on("create", (file) => {
          this.invalidatePlayerPreviews(file.path, file instanceof TFolder);
          if (this.isEntityScopePath(file.path)) this.invalidateEntityIndex();
          if (file.parent?.path === VAULT_PATHS.sessionsRoot) this.scheduleRefresh();
        })
      );
      this.registerEvent(
        this.app.vault.on("delete", (file) => {
          this.invalidatePlayerPreviews(file.path, file instanceof TFolder);
          if (this.isEntityScopePath(file.path)) this.invalidateEntityIndex();
          if (file.path === this.settings.activeSessionRoom || file.parent?.path === VAULT_PATHS.sessionsRoot) {
            this.scheduleRefresh();
          }
        })
      );
      this.registerEvent(
        this.app.vault.on("rename", (file, oldPath) => {
          this.invalidatePlayerPreviews(oldPath, file instanceof TFolder);
          this.invalidatePlayerPreviews(file.path, file instanceof TFolder);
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
    for (const modal of this.pendingPlayerPreviewModals) modal.close();
    this.pendingPlayerPreviewModals.clear();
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
    for (const child of [...this.mountedControlBlocks]) child.unload();
    this.mountedControlBlocks.clear();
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
      automationEnabled:
        typeof saved.automationEnabled === "boolean" ? saved.automationEnabled : DEFAULT_SETTINGS.automationEnabled,
      pythonExecutable: typeof saved.pythonExecutable === "string" ? saved.pythonExecutable : DEFAULT_SETTINGS.pythonExecutable,
      evidenceLedgerEnabled:
        typeof saved.evidenceLedgerEnabled === "boolean"
          ? saved.evidenceLedgerEnabled
          : DEFAULT_SETTINGS.evidenceLedgerEnabled,
      sessionLifecycleEnabled:
        typeof saved.sessionLifecycleEnabled === "boolean"
          ? saved.sessionLifecycleEnabled
          : DEFAULT_SETTINGS.sessionLifecycleEnabled,
      tableOperationsEnabled:
        typeof saved.tableOperationsEnabled === "boolean"
          ? saved.tableOperationsEnabled
          : DEFAULT_SETTINGS.tableOperationsEnabled,
      worldStatePropagationEnabled:
        typeof saved.worldStatePropagationEnabled === "boolean"
          ? saved.worldStatePropagationEnabled
          : DEFAULT_SETTINGS.worldStatePropagationEnabled,
      aiWorkbenchEnabled:
        typeof saved.aiWorkbenchEnabled === "boolean"
          ? saved.aiWorkbenchEnabled
          : DEFAULT_SETTINGS.aiWorkbenchEnabled,
      mapIntegrationEnabled:
        typeof saved.mapIntegrationEnabled === "boolean"
          ? saved.mapIntegrationEnabled
          : DEFAULT_SETTINGS.mapIntegrationEnabled,
      audioIntegrationEnabled:
        typeof saved.audioIntegrationEnabled === "boolean"
          ? saved.audioIntegrationEnabled
          : DEFAULT_SETTINGS.audioIntegrationEnabled,
      handoffExportEnabled:
        typeof saved.handoffExportEnabled === "boolean"
          ? saved.handoffExportEnabled
          : DEFAULT_SETTINGS.handoffExportEnabled,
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
      captureDrafts: saved.captureDrafts ?? [],
      proposalReplayIds: Array.isArray(saved.proposalReplayIds)
        ? saved.proposalReplayIds
            .filter(
              (value): value is string =>
                typeof value === "string" &&
                (/^vcg-[a-z-]+-\d+-[a-f0-9]{8}$/.test(value) || /^vc4-[a-z-]+-[a-f0-9]{24}$/.test(value))
            )
            .slice(0, 256)
        : []
    };
    if (!isSafeMapUrl(this.settings.mapUrl)) this.settings.mapUrl = DEFAULT_SETTINGS.mapUrl;
  }

  async saveSettings(): Promise<void> {
    if (this.unloading) return;
    const snapshot = structuredClone(this.settings);
    // Recheck inside the queue: an older instance must not overwrite replacement settings.
    const saved = this.settingsSaveQueue.then(() => {
      if (!this.unloading) return this.saveData(snapshot);
    });
    this.settingsSaveQueue = saved.catch(() => undefined);
    await saved;
  }

  executionTarget(): string {
    const adapter = this.app.vault.adapter;
    return adapter instanceof FileSystemAdapter
      ? `${hostname()} · ${adapter.getBasePath()}`
      : "No verified local filesystem target";
  }

  async activateView(section?: string): Promise<void> {
    if (this.unloading) return;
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
    if (!this.unloading && section && leaf.view instanceof ControlPlaneView) await leaf.view.navigateTo(section);
  }

  private async activateControlPlaneLeaf(): Promise<WorkspaceLeaf> {
    let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = this.app.workspace.getLeaf("tab");
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
      if (this.unloading) {
        // Only remove the tab we created while it still belongs to this view.
        if (leaf.getViewState().type === VIEW_TYPE) leaf.detach();
        return leaf;
      }
    }
    if (this.unloading) return leaf;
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
    if (this.unloading) return;
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      if (this.unloading) return;
      const view = leaf.view;
      if (view instanceof ControlPlaneView) await view.render(announcement);
    }
    for (const child of [...this.mountedControlBlocks]) {
      if (this.unloading) return;
      child.refresh();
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
    if (this.unloading) return;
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

  async openEntityPath(path: string): Promise<boolean> {
    if (this.unloading) return false;
    if (!deriveEntityType(path)) {
      new Notice("Entity navigation blocked a path outside the compiled roots.", 7000);
      return false;
    }
    try {
      await this.openFile(this.fileAt(path));
      return !this.unloading;
    } catch (error) {
      if (!this.unloading) new Notice(error instanceof Error ? error.message : String(error), 7000);
      return false;
    }
  }

  async openLookupGaps(): Promise<void> {
    try {
      const file = this.fileAt(VAULT_PATHS.campaignGaps);
      if (!file) throw new Error("The recorded campaign gap register is unavailable. Use scoped Quick Search to inspect the existing sources.");
      await this.app.workspace.openLinkText(`${file.path}#Exact gap register`, "", false);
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
    if (this.unloading) return;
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
    compact = false,
    owner?: MarkdownRenderChild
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
    const onClick = () => void this.executeAction(action.id, source);
    if (owner) owner.registerDomEvent(button, "click", onClick);
    else button.addEventListener("click", onClick);
    return button;
  }

  registerControlBlock(child: ControlBlockRenderChild): void {
    this.mountedControlBlocks.add(child);
  }

  unregisterControlBlock(child: ControlBlockRenderChild): void {
    this.mountedControlBlocks.delete(child);
  }

  refreshActionButton(button: HTMLButtonElement, action: ControlAction): void {
    const availability = this.getAvailability(action);
    const running = this.runningActions.has(action.id);
    button.setAttribute("aria-disabled", String(!availability.available));
    button.setAttribute("aria-busy", String(running));
    button.toggleClass("is-running", running);
    if (availability.reason) button.setAttribute("title", availability.reason);
    else button.removeAttribute("title");
    const description = button.querySelector<HTMLElement>(".vc-control-action-description");
    const copy = button.querySelector<HTMLElement>(".vc-control-action-copy");
    let reason = button.querySelector<HTMLElement>(".vc-control-action-reason");
    if (availability.reason && copy) {
      reason ??= copy.createSpan({
        cls: "vc-control-action-reason",
        attr: { id: `vc-control-action-reason-${crypto.randomUUID()}` }
      });
      reason.setText(`${availability.available ? "Fallback" : "Unavailable"}: ${availability.reason}`);
    } else {
      reason?.remove();
      reason = null;
    }
    button.setAttribute("aria-describedby", [description?.id, reason?.id].filter(Boolean).join(" "));
    button.querySelector<HTMLElement>(".vc-control-action-state")?.setText(
      running ? "RUNNING" : availability.available ? action.verb : "UNAVAILABLE"
    );
    const icon = button.querySelector<HTMLElement>(".vc-control-action-icon");
    if (icon) setIcon(icon, running ? "loader-circle" : action.icon);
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
    if (EVIDENCE_LEDGER_ACTIONS.has(action.id) && !this.settings.evidenceLedgerEnabled) {
      return { available: false, reason: "The append-only Evidence Ledger feature is disabled in Control Plane settings." };
    }
    if (SESSION_LIFECYCLE_ACTIONS.has(action.id) && !this.settings.sessionLifecycleEnabled) {
      return { available: false, reason: "The explicit Session Lifecycle feature is disabled in Control Plane settings." };
    }
    if (TABLE_OPERATION_ACTIONS.has(action.id) && !this.settings.tableOperationsEnabled) {
      return { available: false, reason: "Contextual Table Operations are disabled in Control Plane settings." };
    }
    if (action.id === "apply-reviewed-world-state" && !this.settings.worldStatePropagationEnabled) {
      return {
        available: false,
        reason: "Reviewed world-state application is disabled; complete a rollback drill before enabling it."
      };
    }
    if (action.id === "open-ai-workbench" && !this.settings.aiWorkbenchEnabled) {
      return { available: false, reason: "The proposal-only AI Workbench is disabled in Control Plane settings." };
    }
    if ((action.id === "queue-audio" || action.id === "start-audio-recorder") && !this.settings.audioIntegrationEnabled) {
      return { available: false, reason: "The optional local audio capability is disabled in Control Plane settings." };
    }
    if ((action.id === "generate-handoff" || action.id === "reveal-reviewed-handout") && !this.settings.handoffExportEnabled) {
      return { available: false, reason: "The player-safe handoff capability is disabled in Control Plane settings." };
    }
    if (action.id === "open-veiled-map" && !this.settings.mapIntegrationEnabled) {
      return { available: false, reason: "The optional loopback map capability is disabled in Control Plane settings." };
    }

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
      case "session-picker":
        return isSessionRoomPickerAction(action)
          ? { available: true }
          : { available: false, reason: "Only the fixed active-room chooser is available." };
      case "workflow":
        if (
          [
            "create-managed-note",
            "capture-quick-inbox",
            "queue-canon-proposal",
            "review-evidence",
            "generate-handoff",
            "reveal-reviewed-handout",
            "review-world-state-proposals",
            "apply-reviewed-world-state",
            "open-ai-workbench"
          ].includes(action.id)
        ) {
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
      case "external":
        return action.target && /^https?:\/\//i.test(action.target)
          ? { available: true }
          : { available: false, reason: "External URL is invalid." };
      default:
        return { available: true };
    }
  }

  async executeAction(actionId: string, source: ActionSource): Promise<void> {
    if (this.unloading) return;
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
        `${action.confirm} Target: ${this.executionTarget()}`,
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
    if (this.unloading) return;
    try {
      await this.performAction(action);
      if (this.unloading) return;
      if (action.kind === "session-picker") {
        this.announceToViews("Active room chooser opened. Select a room or cancel.");
        return; // Opening/canceling the chooser must not persist even activity settings.
      }
      const success =
        action.kind !== "script" ||
        this.settings.recentRuns.find((record) => record.actionId === action.id)?.ok === true;
      await this.tryRecordRecentAction(action.id, success);
      if (this.unloading) return;
      const outcome = success ? successfulActionReceipt(action).announcement : "attention required";
      this.announceToViews(`${action.title}: ${outcome}.`);
    } catch (error) {
      if (this.unloading) return;
      await this.tryRecordRecentAction(action.id, false);
      this.reportActionError(action.title, error);
    }
  }

  private async tryRecordRecentAction(actionId: string, success: boolean): Promise<void> {
    if (this.unloading) return;
    try {
      await this.recordRecentAction(actionId, success);
    } catch (error) {
      if (this.unloading) return;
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
    if (this.unloading) return;
    const message = error instanceof Error ? error.message : String(error);
    new Notice(`${title}: ${message}`, 12000);
    this.announceToViews(`${title} failed. ${message}`);
  }

  private async performAction(action: ControlAction): Promise<void> {
    switch (action.kind) {
      case "view":
        await this.activateView(action.target);
        break;
      case "session-picker":
        if (!isSessionRoomPickerAction(action)) throw new Error("Only the fixed active-room chooser is available.");
        this.openSessionRoomSelector();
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
      case "external":
        if (action.target) openExternalUrl(action.target);
        break;
      case "workflow":
        await this.executeWorkflow(action.id);
        break;
      case "script":
        await this.runScriptAction(action);
        break;
    }
  }

  private async openFile(file: TFile | null, preserveWorkspace = false): Promise<void> {
    if (this.unloading) return;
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
    const leaf = this.app.workspace.getLeaf(preserveWorkspace || this.settings.openNotesInNewTab ? "tab" : false);
    await leaf.openFile(file, { active: true });
    if (this.unloading) return;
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
    const active = this.activeSession();
    const fixedTools = [
      ["Obsidian CLI", "/opt/homebrew/bin/obsidian"],
      ["n8n", "/opt/homebrew/bin/n8n"],
      ["ffmpeg", "/opt/homebrew/bin/ffmpeg"],
      ["whisper-cli", "/opt/homebrew/bin/whisper-cli"]
    ] as const;
    const checks: HealthCheck[] = [
      {
        label: "Active session registry",
        state: active ? "pass" : "attention",
        detail: active ? `${active.displayName} · ${active.roomPath}` : "Not selected; filename inference remains disabled."
      },
      {
        label: "AI mutation policy",
        state: "info",
        detail: "Plugin mutations are proposal-only; external AI/provider enforcement is not verified."
      },
      {
        label: "Context profile",
        state: "info",
        detail: `${this.settings.activeContextProfile}; guarded configuration, not provider-enforced.`
      },
      {
        label: "Ollama contract",
        state: "info",
        detail: "Expected at 127.0.0.1:11434; this plugin performs no background network probe."
      },
      {
        label: "Automation wrapper",
        state: this.fileAt(VAULT_PATHS.controlWrapper) ? "pass" : "attention",
        detail: this.fileAt(VAULT_PATHS.controlWrapper)
          ? "Fixed-action wrapper present."
          : `${VAULT_PATHS.controlWrapper} is missing.`
      }
    ];
    for (const [label, path] of fixedTools) {
      checks.push({
        label,
        state: existsSync(path) ? "pass" : "attention",
        detail: existsSync(path) ? `Available at ${path}.` : `Not found at reviewed path ${path}.`
      });
    }
    checks.push({
      label: "Whisper model",
      state: existsSync(`${process.env.HOME ?? ""}/.cache/openwhispr/whisper-models/ggml-base.bin`) ? "pass" : "attention",
      detail: "Transcription remains receipt-only until a separate reviewed runner is enabled."
    });
    return checks;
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
      case "capture-table-fact":
        this.openEvidenceCapture({
          title: "Capture table fact",
          description: "Record one observed table fact. The append-only record and its receipt do not change canon.",
          evidenceType: "table-fact",
          authorityMode: "played-observation",
          runtimeOrigin: "control-plane:table-fact",
          payloadLabel: "Verbatim observed fact",
          defaultAudience: "dm"
        });
        return;
      case "capture-selection-evidence":
        await this.openSelectionEvidenceCapture();
        return;
      case "capture-open-question":
        this.openEvidenceCapture({
          title: "Capture open question",
          description: "Record the unresolved question exactly. No answer or consequence is inferred.",
          evidenceType: "open-question",
          authorityMode: "played-observation",
          runtimeOrigin: "control-plane:open-question",
          payloadLabel: "Unresolved question",
          defaultAudience: "dm"
        });
        return;
      case "capture-ruling":
        this.openEvidenceCapture({
          title: "Capture ruling",
          description: "Record the explicit table ruling and who made it. Canonical rules notes remain unchanged.",
          evidenceType: "ruling",
          authorityMode: "dm-ruling",
          runtimeOrigin: "control-plane:ruling",
          payloadLabel: "Verbatim ruling",
          defaultAudience: "both"
        });
        return;
      case "queue-canon-proposal":
        await this.openCanonProposalQueue();
        return;
      case "review-evidence":
        await this.openEvidenceReview();
        return;
      case "scaffold-active-session-room":
        this.proposeSessionScaffold();
        return;
      case "capture-player-declaration":
        this.openDeclarationCapture();
        return;
      case "select-player-declaration":
        await this.openDeclarationSelection();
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
      case "prepare-session":
        await this.prepareSelectedSession();
        return;
      case "run-session-preflight":
        await this.runSessionPreflight();
        return;
      case "start-session":
        await this.transitionActiveSession("live", "Start session");
        await this.openRequiredSessionSurfaces();
        return;
      case "pause-session":
        await this.openPauseSession();
        return;
      case "resume-active-session":
        await this.resumeActiveSession();
        return;
      case "end-session":
        await this.endActiveSession();
        return;
      case "generate-handoff":
        await this.openPlayerHandoff("generate");
        return;
      case "open-table-operations":
        await this.openTableOperations();
        return;
      case "record-table-state":
        this.openTableStateCapture();
        return;
      case "queue-audio":
        this.openAudioQueue();
        return;
      case "reveal-reviewed-handout":
        await this.openPlayerHandoff("reveal");
        return;
      case "report-integration-failure":
        this.openEvidenceCapture({
          title: "Report integration failure",
          description: "Record the unavailable capability and exact observed failure. This never records fabricated success.",
          evidenceType: "integration-failure",
          authorityMode: "played-observation",
          runtimeOrigin: "control-plane:integration-failure",
          payloadLabel: "Observed integration failure",
          defaultAudience: "dm"
        });
        return;
      case "review-world-state-proposals":
        await this.openFile(this.fileAt(VAULT_PATHS.reviewQueueBase));
        return;
      case "apply-reviewed-world-state":
        throw new Error(
          "No reviewed world-state application packet is selected. Open Reconciliation Queue and supply an exact fresh approval plus rollback manifest first."
        );
      case "open-ai-workbench":
        await this.openAiWorkbench();
        return;
      default:
        new Notice(`Unknown workflow action: ${id}`);
    }
  }

  private openManagedNoteWizard(): void {
    const editorView = this.app.workspace.getActiveViewOfType(MarkdownView);
    let selection: SupportingTextSelection | null = null;
    let selectionError: string | null = null;
    if (editorView?.file && editorView.editor.getSelection()) {
      if (editorView.file.stat.size > 2 * 1024 * 1024) selectionError = "Selected source exceeds two MiB.";
      else selection = { sourcePath: editorView.file.path, sourceText: editorView.editor.getValue(), selectedText: editorView.editor.getSelection(), from: { ...editorView.editor.getCursor("from") }, to: { ...editorView.editor.getCursor("to") } };
    }
    const options = Object.fromEntries(MANAGED_NOTE_SCHEMAS.map((schema) => [schema.id, schema.title]));
    this.openWorkflowModal(
      "Create managed note",
      `Choose a schema and title. Research preserves text selected before opening this wizard${selection ? "; a source selection is ready" : "; no source selection is active"}. Continuity correction can bind an original capture or an explicit candidate replacement. Every result remains pending review material.`,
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
        if (schemaId === "research" && selectionError) throw new Error(selectionError);
        if (schemaId === "research" && selection && editorView) {
          validateSupportingTextSelection(selection);
          this.openSupportingTextReview(title, selection, editorView);
          return;
        }
        const openSchemaForm = () => window.setTimeout(() => {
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
        if (schemaId === "correction") {
          let dismissed = false;
          this.openWorkflowModal("Continuity correction", "Choose a general source note or an explicit record relation. The new note does not rewrite evidence, change typed candidate status, or promote canon.",
            [{ id: "relation", label: "Correction type", type: "select", required: true, value: "capture", options: { general: "General correction note", capture: "Amend an original capture", supersession: "Record an explicit candidate replacement" } }],
            "Continue", (values) => {
              if (this.unloading || dismissed) return;
              const relation = stringValue(values, "relation");
              if (relation === "general") { openSchemaForm(); return; }
              return this.openManagedRecordRelation(title, relation, () => dismissed);
            }, undefined, () => { dismissed = true; });
          return;
        }
        openSchemaForm();
      }
    );
  }

  private openSupportingTextReview(title: string, selection: SupportingTextSelection, editorView: MarkdownView): void {
    let dismissed = false;
    const checkEditor = (): void => {
      if (this.unloading) throw new Error("The Control Plane unloaded before source review.");
      if (editorView.file?.path !== selection.sourcePath || editorView.editor.getValue() !== selection.sourceText) throw new Error("The selected editor source changed. Save it and capture a fresh selection.");
    };
    const check = async (): Promise<void> => {
      checkEditor();
      const source = this.fileAt(selection.sourcePath);
      if (!source || await this.app.vault.read(source) !== selection.sourceText) throw new Error("The selected source is unsaved, missing or changed. Save it and capture a fresh selection.");
      checkEditor();
      validateSupportingTextSelection(selection);
    };
    this.openWorkflowModal("Review selected supporting text", "The exact selection, source identity and original UTF-16 range will be preserved in a pending Research note. Source and editor bytes are checked again before execution.",
      [{ id: "selection", label: "Exact selected wording", type: "textarea", value: selection.selectedText, readOnly: true },
        { id: "reviewer", label: "Capture reviewer", type: "text", required: true }], "Review research note", async (values) => {
        await check();
        if (dismissed || this.unloading) return;
        const proposal = buildSupportingTextProposal({ title, reviewer: stringValue(values, "reviewer"), selection, createdDate: this.today(), proposalId: this.proposalId("source-selection") });
        this.reviewProposal(proposal, check, undefined, checkEditor);
      }, undefined, () => { dismissed = true; });
  }

  private async openManagedRecordRelation(title: string, relation: string, cancelled: () => boolean = () => false): Promise<void> {
    if (this.unloading || cancelled()) return;
    if (relation !== "capture" && relation !== "supersession") throw new Error("Choose an explicit correction relation.");
    const ledgerPath = relation === "capture" ? VAULT_PATHS.evidenceLedger : VAULT_PATHS.proposalLedger;
    const file = this.fileAt(ledgerPath);
    if (!file || file.stat.size > 2 * 1024 * 1024) throw new Error("The required record ledger is missing or exceeds two MiB.");
    const snapshot = await this.readOptionalLedger(ledgerPath);
    if (this.unloading || cancelled()) return;
    if (!snapshot || new TextEncoder().encode(snapshot).byteLength > 2 * 1024 * 1024) throw new Error("The required record ledger is empty or exceeds two MiB.");
    const kind = relation === "capture" ? "evidence" : "proposal";
    const all = parseLedgerJsonl(snapshot, { allowedRecordKinds: [kind, "conflict"] });
    if (all.length > 512) throw new Error("Record selection exceeds 512 records.");
    const records = all.filter((record) => record.recordKind === kind);
    const options = Object.fromEntries([["", "Choose an exact record ID"], ...records.map((record) => [record.id, `${record.id} · ${record.recordKind === "evidence" ? record.sessionOrConcern : record.recordKind === "proposal" ? record.targetPath : ""}`])]);
    if (!records.length) throw new Error("No records are available for this relation.");
    const check = async (): Promise<void> => {
      if (this.unloading || await this.readOptionalLedger(ledgerPath) !== snapshot) throw new Error("The record ledger changed after selection. Reopen the relation review.");
      if (this.unloading) throw new Error("The Control Plane unloaded during relation review.");
    };
    const recordFields: WorkflowField[] = relation === "capture"
      ? [{ id: "originalId", label: "Original evidence ID", type: "select", required: true, value: "", options }, { id: "wording", label: "Correction wording", type: "textarea", required: true }]
      : [{ id: "earlierId", label: "Earlier candidate ID", type: "select", required: true, value: "", options }, { id: "replacementId", label: "Replacement candidate ID", type: "select", required: true, value: "", options }, { id: "wording", label: "Reason for replacement", type: "textarea", required: true }];
    let dismissed = false;
    this.openWorkflowModal(relation === "capture" ? "Amend an original capture" : "Record explicit candidate supersession",
      "Choose actual immutable record identities. The exact proposal shows original wording or both candidate diffs, fingerprints and reviewer provenance. This creates one pending correction note; existing ledgers and receipts remain intact.",
      [...recordFields, { id: "reviewer", label: "Relation reviewer", type: "text", required: true }], "Review correction note", async (values) => {
        await check();
        if (dismissed || this.unloading) return;
        const common = { title, reviewer: stringValue(values, "reviewer"), createdDate: this.today(), proposalId: this.proposalId("record-relation") };
        const proposal = relation === "capture"
          ? buildCaptureCorrectionProposal({ ...common, correction: stringValue(values, "wording"), originalId: stringValue(values, "originalId"), evidenceJsonl: snapshot })
          : buildCandidateSupersessionProposal({ ...common, reason: stringValue(values, "wording"), earlierId: stringValue(values, "earlierId"), replacementId: stringValue(values, "replacementId"), proposalJsonl: snapshot });
        this.reviewProposal(proposal, check);
      }, undefined, () => { dismissed = true; });
  }

  private openQuickCapture(): void {
    this.openCaptureWorkflow(
      "quick", null,
      "Quick capture",
      "Capture goes to the operations inbox as a timestamped candidate, never directly to canon.",
      [{ id: "text", label: "Capture", type: "textarea", required: true, placeholder: "Observation, question, correction, or idea" }],
      "Review proposal",
      async (values, draft) => {
        return this.reviewCaptureProposal(
          buildQuickCaptureProposal({
            text: stringValue(values, "text"),
            timestamp: draft.submittedAt!,
            proposalId: captureProposalId(draft)
          }), draft
        );
      }
    );
  }

  private async readOptionalLedger(path: string): Promise<string | null> {
    const candidate = this.app.vault.getAbstractFileByPath(path);
    if (candidate === null) return null;
    if (!(candidate instanceof TFile)) throw new Error(`Ledger path is not a file: ${path}`);
    return this.app.vault.read(candidate);
  }

  private openEvidenceCapture(config: EvidenceCaptureConfig): void {
    const active = this.requireActiveSession();
    this.openCaptureWorkflow(
      config.evidenceType, active,
      config.title,
      config.description,
      [
        { id: "actor", label: "Actor", type: "text", required: true, placeholder: "DM, player, or table" },
        {
          id: "audience",
          label: "Audience",
          type: "select",
          required: true,
          value: config.defaultAudience ?? "dm",
          options: { dm: "DM", players: "Players", both: "Both" }
        },
        {
          id: "payload",
          label: config.payloadLabel,
          type: "textarea",
          required: true,
          placeholder: config.payloadPlaceholder
        },
        ...(config.evidenceType === "table-fact" ? [
          { id: "attendance", label: "Attendance observation", type: "select" as const, value: "none", options: { none: "Not an attendance record", present: "Present", absent: "Absent", uncertain: "Uncertain" } },
          { id: "participant", label: "Attendance participant", type: "text" as const, description: "Required for attendance. Name only the explicitly observed participant; never infer from a portrait, sheet or encounter." },
          { id: "observationSource", label: "Attendance observation source", type: "text" as const, description: "Required for attendance: who observed or reported this, or an exact source reference. State unknown explicitly when uncertain." }
        ] : []),
        ...(config.evidenceType === "ruling" ? [
          { id: "scope", label: "Ruling scope", type: "textarea" as const, required: true, placeholder: "Exact scene, actor, action or session covered" },
          { id: "expiry", label: "Expiry or ending condition", type: "text" as const, required: true, placeholder: "For example: end of this scene; or explicitly unresolved" },
          { id: "citedSource", label: "Cited source", type: "text" as const, required: true, placeholder: "Rule/source reference, or explicitly uncited / unknown" },
          { id: "laterReview", label: "Later review needed", type: "select" as const, value: "uncertain", options: { uncertain: "Uncertain", needed: "Needed", "not-needed": "Not needed for this limited ruling" } }
        ] : [])
      ],
      "Capture evidence",
      async (values, draft) => {
        const payload = `${config.payloadPrefix ?? ""}${stringValue(values, "payload")}`;
        const audience = stringValue(values, "audience");
        if (!isAudience(audience)) throw new Error("Evidence audience must be dm, players, or both.");
        const timestamp = draft.submittedAt!;
        const context = captureEvidenceContext(config.evidenceType, values);
        const record = createEvidenceRecord({
          evidenceType: config.evidenceType,
          authorityMode: config.authorityMode,
          audience,
          actor: stringValue(values, "actor"),
          sessionOrConcern: active.displayName,
          source: { runtimeOrigin: config.runtimeOrigin },
          sourceSnapshotHash: sha256Hex(payload),
          payloadVerbatim: payload,
          captureTimestamp: timestamp,
          occurrenceId: draft.occurrenceId,
          ...(context ? { context } : {})
        });
        await this.pinCaptureEvidence(draft, record);
        const [evidenceJsonl, receiptJsonl] = await Promise.all([
          this.readOptionalLedger(VAULT_PATHS.evidenceLedger),
          this.readOptionalLedger(VAULT_PATHS.receiptLedger)
        ]);
        const plan = buildCaptureEvidenceMutation({
          record,
          currentEvidenceJsonl: evidenceJsonl,
          currentReceiptJsonl: receiptJsonl,
          receiptActor: stringValue(values, "actor"),
          timestamp
        });
        await this.executeLedgerMutationPlan(plan, `${config.title} ${record.id}`, () => this.assertCaptureScope(draft));
      },
      (values) => { captureEvidenceContext(config.evidenceType, values); }
    );
  }

  private openSelectionEvidenceCapture(): void {
    const active = this.requireActiveSession();
    this.openCaptureWorkflow(
      "selection", active,
      "Capture selection evidence",
      "Choose exactly one authority mode. Player declarations are recorded verbatim; DM live-handoff mode reads the exact Current State selection and never fabricates player intent.",
      [
        {
          id: "mode",
          label: "Authority mode",
          type: "select",
          required: true,
          value: "player-declaration",
          options: {
            "player-declaration": "player-declaration",
            "dm-selection-live-handoff": "dm-selection-live-handoff"
          }
        },
        { id: "actor", label: "Actor", type: "text", required: true, placeholder: "Player, table, or DM" },
        {
          id: "audience",
          label: "Audience (player mode)",
          type: "select",
          required: true,
          value: "both",
          options: { dm: "DM", players: "Players", both: "Both" }
        },
        {
          id: "payload",
          label: "Verbatim declaration (player mode)",
          type: "textarea",
          required: false,
          placeholder: "Required for player-declaration; ignored for DM live-handoff"
        }
      ],
      "Capture selection evidence",
      async (values, draft) => {
        const mode = stringValue(values, "mode");
        if (mode !== "player-declaration" && mode !== "dm-selection-live-handoff") {
          throw new Error("Selection authority must be player-declaration or dm-selection-live-handoff.");
        }
        const actor = stringValue(values, "actor");
        const timestamp = draft.submittedAt!;
        let record: EvidenceRecord;
        let sourceEvidencePath: string | null = null;
        if (mode === "player-declaration") {
          const payload = stringValue(values, "payload");
          const audience = stringValue(values, "audience");
          if (!payload.trim()) throw new Error("Player-declaration requires verbatim wording.");
          if (!isAudience(audience)) throw new Error("Selection audience must be dm, players, or both.");
          record = createEvidenceRecord({
            evidenceType: "selection",
            authorityMode: "player-declaration",
            audience,
            actor,
            sessionOrConcern: active.displayName,
            source: { runtimeOrigin: "control-plane:player-declaration-capture" },
            sourceSnapshotHash: sha256Hex(payload),
            payloadVerbatim: payload,
            captureTimestamp: timestamp
          });
        } else {
          const currentState = this.fileAt(CURRENT_STATE_PATH);
          if (!currentState) throw new Error(`DM live-handoff selection requires ${CURRENT_STATE_PATH}.`);
          const contents = await this.app.vault.read(currentState);
          const metadata = asRecord(this.app.metadataCache.getFileCache(currentState)?.frontmatter);
          const deployment = frontmatterField(contents, "deployment_mode") ?? (typeof metadata.deployment_mode === "string" ? metadata.deployment_mode.trim() : "");
          const selectedLead = frontmatterField(contents, "selected_lead") ?? (typeof metadata.selected_lead === "string" ? metadata.selected_lead.trim() : "");
          const rawNextSession = frontmatterField(contents, "next_session");
          const nextSession = parseExplicitNextSession(rawNextSession === null ? metadata.next_session : /^[1-9]\d*$/.test(rawNextSession) ? Number(rawNextSession) : null);
          if (deployment !== "dm-selected-from-live-handoff") {
            throw new Error("Current State deployment_mode is not the exact dm-selected-from-live-handoff authority.");
          }
          if (!selectedLead) throw new Error("Current State has no selected_lead for the DM live handoff.");
          if (nextSession === null || `${VAULT_PATHS.sessionsRoot}/Session ${nextSession}` !== active.roomPath) {
            throw new Error(`Current State next_session does not match the active room ${active.displayName}.`);
          }
          sourceEvidencePath = CURRENT_STATE_PATH;
          record = createEvidenceRecord({
            evidenceType: "selection",
            authorityMode: "dm-selection-live-handoff",
            audience: "dm",
            actor,
            sessionOrConcern: active.displayName,
            source: { path: CURRENT_STATE_PATH },
            sourceSnapshotHash: contentHash(contents),
            payloadVerbatim: selectedLead,
            captureTimestamp: timestamp
          });
        }
        await this.pinCaptureEvidence(draft, record);
        const [evidenceJsonl, receiptJsonl] = await Promise.all([
          this.readOptionalLedger(VAULT_PATHS.evidenceLedger),
          this.readOptionalLedger(VAULT_PATHS.receiptLedger)
        ]);
        const plan = buildCaptureEvidenceMutation({
          record,
          currentEvidenceJsonl: evidenceJsonl,
          currentReceiptJsonl: receiptJsonl,
          receiptActor: actor,
          timestamp
        });
        if (plan.status === "duplicate") {
          new Notice(`Selection evidence ${record.id} is already present; no duplicate was written.`, 7000);
          return;
        }
        if (!plan.proposal) throw new Error("Selection evidence mutation did not produce a proposal.");
        const proposal = sourceEvidencePath
          ? {
              ...plan.proposal,
              evidenceSources: [{ path: sourceEvidencePath, contentHash: record.sourceSnapshotHash }]
            }
          : plan.proposal;
        validateProposal(proposal);
        await this.executeCandidateProposal(proposal, () => this.assertCaptureScope(draft));
      }
    );
  }

  private async openEvidenceReview(scope: "active" | "all" = "active"): Promise<void> {
    const active = this.activeSession();
    const scopeLabel = scope === "all" ? "All sessions and concerns" : active?.displayName;
    if (!scopeLabel) {
      this.openWorkflowModal("Review evidence · No active session", "Select an active session room to review its evidence, or deliberately browse all sessions and concerns.", [], "Browse all sessions", () => this.openEvidenceReview("all"));
      return;
    }
    const evidenceJsonl = await this.readOptionalLedger(VAULT_PATHS.evidenceLedger);
    if (!evidenceJsonl) throw new Error(`No evidence exists yet at ${VAULT_PATHS.evidenceLedger}.`);
    const evidenceRecords = parseLedgerJsonl(evidenceJsonl, { allowedRecordKinds: ["evidence", "conflict"] }).filter(
      (record): record is EvidenceRecord => record.recordKind === "evidence" && (scope === "all" || record.sessionOrConcern === scopeLabel)
    );
    if (evidenceRecords.length === 0) {
      if (scope === "all") throw new Error("No valid evidence records are available for review.");
      this.openWorkflowModal(`Review evidence · ${scopeLabel}`, "No evidence is recorded for this exact session. Older, future and unrelated evidence remains available in the all-sessions view.", [], "Browse all sessions", () => this.openEvidenceReview("all"));
      return;
    }
    const reviewsJsonl = await this.readOptionalLedger(VAULT_PATHS.reviewLedger);
    const reviews = reviewsJsonl
      ? parseLedgerJsonl(reviewsJsonl, { allowedRecordKinds: ["review", "conflict"] }).filter(
          (record): record is EvidenceReviewRecord => record.recordKind === "review"
        )
      : [];
    const options = Object.fromEntries(
      evidenceRecords.map((record) => {
        const latest = [...reviews].reverse().find((review) => review.evidenceId === record.id);
        const status = latest?.reviewStatus ?? "pending";
        const expiry = rulingExpiryReview(record);
        return [record.id, `${record.sessionOrConcern} · ${record.id} · ${record.authorityMode} · ${status}${expiry ? ` · Expiry: ${expiry}` : ""} · ${record.payloadVerbatim.slice(0, 72)}`];
      })
    );
    this.openWorkflowModal(
      `Review evidence · ${scopeLabel}`,
      "The selected evidence, source bytes, and prior review set are re-read before the review proposal is executed. Approvals never mutate canon.",
      [
        { id: "evidenceId", label: "Evidence record", type: "select", required: true, value: evidenceRecords[0]?.id, options },
        { id: "status", label: "Review status", type: "select", required: true, value: "approved", options: {
          approved: "Approved", rejected: "Rejected", conflicted: "Conflicted", stale: "Stale", superseded: "Superseded"
        } },
        { id: "reviewer", label: "Reviewer", type: "text", required: true, value: "DM" },
        { id: "reason", label: "Reason", type: "textarea", required: true, placeholder: "Why this disposition is appropriate" }
      ],
      "Review evidence",
      async (values) => {
        if (scope === "active" && this.activeSession()?.roomPath !== active?.roomPath) throw new Error("Active session changed. Reopen evidence review for the intended session.");
        const evidenceId = stringValue(values, "evidenceId");
        const status = stringValue(values, "status");
        if (!isFinalReviewStatus(status)) throw new Error("Review status is invalid.");
        const currentEvidence = await this.readOptionalLedger(VAULT_PATHS.evidenceLedger);
        if (!currentEvidence) throw new Error("Evidence ledger disappeared before review.");
        const currentReviews = await this.readOptionalLedger(VAULT_PATHS.reviewLedger);
        const target = parseLedgerJsonl(currentEvidence, { allowedRecordKinds: ["evidence"] }).find(
          (record): record is EvidenceRecord => record.recordKind === "evidence" && record.id === evidenceId
        );
        if (!target) throw new Error(`Evidence ${evidenceId} is missing or conflicted; review is blocked.`);
        if (scope === "active" && target.sessionOrConcern !== scopeLabel) throw new Error("Evidence is outside this session's review scope.");
        const currentSourceHash = await this.currentEvidenceSourceHash(target);
        const preview = buildEvidenceReviewPreviewFromJsonl({
          evidenceId,
          currentEvidenceJsonl: currentEvidence,
          currentReviewJsonl: currentReviews,
          currentSourceSnapshotHash: currentSourceHash
        });
        const plan = buildReviewEvidenceMutation({
          evidenceId,
          currentEvidenceJsonl: currentEvidence,
          currentReviewJsonl: currentReviews,
          currentReceiptJsonl: await this.readOptionalLedger(VAULT_PATHS.receiptLedger),
          preview,
          currentSourceSnapshotHash: currentSourceHash,
          reviewStatus: status,
          reviewer: stringValue(values, "reviewer"),
          reviewedAt: new Date().toISOString(),
          reason: stringValue(values, "reason")
        });
        if (plan.status === "duplicate") {
          new Notice(`Evidence ${evidenceId} already has this exact review; no duplicate was written.`, 7000);
          return;
        }
        if (!plan.proposal) throw new Error("Evidence review mutation did not produce a proposal.");
        const evidenceSources: Array<{ path: string; contentHash: string }> = [
          { path: VAULT_PATHS.evidenceLedger, contentHash: contentHash(currentEvidence) }
        ];
        if (target.source.path) evidenceSources.push({ path: target.source.path, contentHash: currentSourceHash });
        const proposal = { ...plan.proposal, evidenceSources, summary: `${plan.proposal.summary} ${evidenceContextSummary(target)}` };
        validateProposal(proposal);
        this.reviewProposal(proposal, async () => {
          if (scope === "active" && this.activeSession()?.roomPath !== active?.roomPath) throw new Error("Active session changed. Reopen evidence review for the intended session.");
        });
      },
      undefined, undefined, undefined,
      scope === "active"
        ? { label: "Browse all sessions", onSubmit: () => this.openEvidenceReview("all") }
        : active ? { label: `Review ${active.displayName}`, onSubmit: () => this.openEvidenceReview("active") } : undefined
    );
  }

  private async currentEvidenceSourceHash(record: EvidenceRecord): Promise<string> {
    if (record.source.path) {
      const source = this.fileAt(record.source.path);
      if (!source) throw new Error(`Evidence source is missing: ${record.source.path}`);
      return contentHash(await this.app.vault.read(source));
    }
    return record.sourceSnapshotHash;
  }

  private async openCanonProposalQueue(): Promise<void> {
    const evidenceJsonl = await this.readOptionalLedger(VAULT_PATHS.evidenceLedger);
    if (!evidenceJsonl) throw new Error("Queueing a canon proposal requires at least one evidence record.");
    const evidence = parseLedgerJsonl(evidenceJsonl, { allowedRecordKinds: ["evidence", "conflict"] }).filter(
      (record): record is EvidenceRecord => record.recordKind === "evidence"
    );
    if (evidence.length === 0) throw new Error("No non-conflicted evidence is available for a canon proposal.");
    const options = Object.fromEntries(evidence.map((record) => [record.id, `${record.id} · ${record.evidenceType} · ${record.payloadVerbatim.slice(0, 72)}`]));
    this.openWorkflowModal(
      "Queue canon proposal",
      "Select approved evidence and provide the complete proposed file bytes. The target file is rechecked as evidence; it is never mutated by this command.",
      [
        { id: "evidenceIds", label: "Evidence IDs (comma-separated)", type: "text", required: true, placeholder: evidence.slice(0, 3).map((record) => record.id).join(", ") },
        { id: "targetPath", label: "Canonical owner path", type: "text", required: true, placeholder: "2-World/Chicago/..." },
        { id: "proposedValue", label: "Complete proposed file contents", type: "textarea", required: true },
        { id: "backlinks", label: "Affected backlinks (comma-separated)", type: "text", required: false },
        { id: "claimClass", label: "Claim class", type: "select", required: true, value: "confirmed", options: {
          observed: "Observed", confirmed: "Confirmed", "inferred-consequence": "Inferred consequence", operational: "Operational"
        } },
        { id: "actor", label: "Proposer", type: "text", required: true, value: "DM" }
      ],
      "Review canon proposal",
      async (values) => {
        const evidenceIds = commaSeparatedValues(stringValue(values, "evidenceIds"));
        const targetPath = normalizeVaultPath(stringValue(values, "targetPath"));
        const target = this.fileAt(targetPath);
        if (!target) throw new Error(`Canonical owner must be an existing file: ${targetPath}`);
        const proposedValue = stringValue(values, "proposedValue");
        const claimClass = stringValue(values, "claimClass");
        if (!isProposalClaimClass(claimClass)) throw new Error("Proposal claim class is invalid.");
        const currentValue = await this.app.vault.read(target);
        const currentHash = contentHash(currentValue);
        const reviewJsonl = await this.readOptionalLedger(VAULT_PATHS.reviewLedger);
        const reviewRecords = reviewJsonl
          ? parseLedgerJsonl(reviewJsonl, { allowedRecordKinds: ["review"] }).filter(
              (record): record is EvidenceReviewRecord => record.recordKind === "review"
            )
          : [];
        const evidenceSources: Array<{ path: string; contentHash: string }> = [
          { path: targetPath, contentHash: currentHash },
          { path: VAULT_PATHS.evidenceLedger, contentHash: contentHash(evidenceJsonl) }
        ];
        const records = parseLedgerJsonl(evidenceJsonl, { allowedRecordKinds: ["evidence"] }).filter(
          (record): record is EvidenceRecord => record.recordKind === "evidence"
        );
        for (const evidenceId of evidenceIds) {
          const record = records.find((candidate) => candidate.id === evidenceId);
          if (!record) throw new Error(`Evidence ${evidenceId} is missing or conflicted.`);
          const latest = [...reviewRecords].reverse().find((review) => review.evidenceId === evidenceId);
          if (!latest || latest.reviewStatus !== "approved") throw new Error(`Evidence ${evidenceId} is not currently approved.`);
          const sourceHash = await this.currentEvidenceSourceHash(record);
          if (sourceHash !== record.sourceSnapshotHash || latest.sourceSnapshotHashAtReview !== sourceHash) {
            throw new Error(`Evidence ${evidenceId} changed after review and requires re-review.`);
          }
          if (record.source.path && !evidenceSources.some((source) => source.path === record.source.path)) {
            evidenceSources.push({ path: record.source.path, contentHash: sourceHash });
          }
        }
        if (evidenceIds.length === 0) throw new Error("At least one evidence ID is required.");
        const record = createCanonProposalRecord({
          evidenceIds,
          targetPath,
          targetVersionHash: currentHash,
          currentValue,
          proposedValue,
          exactDiff: exactFullReplacementDiff(currentValue, proposedValue),
          affectedBacklinks: commaSeparatedValues(stringValue(values, "backlinks")),
          claimClass,
          createdAt: new Date().toISOString()
        });
        const plan = buildQueueCanonProposalMutation({
          record,
          currentProposalJsonl: await this.readOptionalLedger(VAULT_PATHS.proposalLedger),
          currentReceiptJsonl: await this.readOptionalLedger(VAULT_PATHS.receiptLedger),
          actor: stringValue(values, "actor"),
          timestamp: new Date().toISOString()
        });
        if (plan.status === "duplicate") {
          new Notice(`Canon proposal ${record.id} is already queued; no duplicate was written.`, 7000);
          return;
        }
        if (!plan.proposal) throw new Error("Canon proposal mutation did not produce a proposal.");
        const proposal = { ...plan.proposal, evidenceSources };
        validateProposal(proposal);
        this.reviewProposal(proposal);
      }
    );
  }

  private openSessionRoomSelector(): void {
    if (this.unloading) return;
    const root = this.app.vault.getAbstractFileByPath(VAULT_PATHS.sessionsRoot);
    if (!(root instanceof TFolder)) {
      new Notice(`Sessions root is unavailable: ${VAULT_PATHS.sessionsRoot}`, 7000);
      return;
    }
    const folders = new Map<string, TFolder>();
    const choices = root.children
      .flatMap((child): SessionRoomChoice[] => {
        if (!(child instanceof TFolder)) return [];
        try {
          const roomPath = normalizeSessionRoomPath(child.path);
          folders.set(roomPath, child);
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

    const selectionBaseline = {
      roomPath: this.settings.activeSessionRoom,
      displayName: this.settings.activeSessionName
    };
    let modal: SessionRoomSuggestModal;
    modal = new SessionRoomSuggestModal(
      this.app,
      choices,
      this.activeSession()?.roomPath ?? null,
      (choice) => {
        void this.selectExistingSessionRoom(choice, selectionBaseline, folders.get(choice.roomPath))
          .catch((error) => this.reportActionError("Select active session room", error));
      },
      () => this.pendingSessionRoomModals.delete(modal)
    );
    this.pendingSessionRoomModals.add(modal);
    modal.open();
  }

  private async selectExistingSessionRoom(
    choice: SessionRoomChoice,
    expectedSelection?: { roomPath: string | null; displayName: string | null },
    expectedFolder?: TFolder
  ): Promise<void> {
    if (this.unloading) return;
    if (expectedSelection && (this.settings.activeSessionRoom !== expectedSelection.roomPath ||
        this.settings.activeSessionName !== expectedSelection.displayName)) {
      throw new Error("The active room changed while this chooser was open. Open the chooser again.");
    }
    const folder = this.app.vault.getAbstractFileByPath(choice.roomPath);
    if (!(folder instanceof TFolder)) throw new Error("The selected session folder no longer exists.");
    if (expectedFolder && folder !== expectedFolder) throw new Error("The selected session folder was replaced. Open the chooser again.");
    const roomPath = normalizeSessionRoomPath(folder.path);
    const displayName = normalizeSessionDisplayName(roomPath, folder.name);
    if (roomPath !== choice.roomPath || displayName !== choice.displayName) {
      throw new Error("The selected session folder changed before selection was committed.");
    }
    if (this.settings.activeSessionRoom === roomPath && this.settings.activeSessionName === displayName) return;
    this.settings.activeSessionRoom = roomPath;
    this.settings.activeSessionName = displayName;
    await this.saveSettings();
    if (this.unloading) return;
    await this.tryRecordRecentAction("set-active-session-room", true);
    if (this.unloading) return;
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
    this.openCaptureWorkflow(
      "declaration", active,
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
      async (values, draft) => {
        return this.reviewCaptureProposal(
          buildDeclarationProposal({
            roomPath: active.roomPath,
            displayName: active.displayName,
            wording: stringValue(values, "wording"),
            speaker: stringValue(values, "speaker"),
            disposition: stringValue(values, "disposition"),
            timestamp: draft.submittedAt!,
            proposalId: captureProposalId(draft)
          }), draft
        );
      }
    );
  }

  private async openDeclarationSelection(): Promise<void> {
    const active = this.requireActiveSession();
    const intakePath = `${active.roomPath}/${active.displayName} Decision Intake.md`;
    const intake = this.fileAt(intakePath);
    if (!intake) throw new Error(`Declaration selection requires ${intakePath}.`);
    const contents = await this.app.vault.read(intake);
    const declarations = parsePlayerDeclarations(contents);
    if (declarations.length === 0) {
      throw new Error("Decision Intake contains no structured declaration IDs to select.");
    }
    const options = Object.fromEntries([
      ["", "Choose one reviewed declaration ID"],
      ...declarations.map((declaration): [string, string] => [
        declaration.id,
        `${declaration.id} · ${declaration.disposition} · ${declaration.speaker ?? "unknown speaker"} · ${(declaration.wording ?? "unclassified").slice(0, 96)}`
      ])
    ]);
    this.openWorkflowModal(
      "Select player declaration",
      "Choose one actual declaration ID from the active room. This appends a reviewed selection receipt; it does not alter wording or choose a direction for the players.",
      [
        {
          id: "declarationId",
          label: "Declaration ID",
          description: "Only accepted, combined, delegated, or player-named dispositions can authorize RUN.",
          type: "select",
          required: true,
          value: "",
          options
        }
      ],
      "Review selection receipt",
      async (values) => {
        const currentIntake = this.fileAt(intakePath);
        if (!currentIntake) throw new Error(`Decision Intake changed or disappeared: ${intakePath}.`);
        const currentContents = await this.app.vault.read(currentIntake);
        this.reviewProposal(
          buildDeclarationSelectionProposal({
            roomPath: active.roomPath,
            displayName: active.displayName,
            declarationId: stringValue(values, "declarationId"),
            decisionIntakeContents: currentContents,
            timestamp: new Date().toISOString(),
            proposalId: this.proposalId("selection")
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
    this.openCaptureWorkflow(
      "event", active,
      "Capture live event",
      "Events enter the append-only table log as sourced candidates. They do not update canonical owners.",
      [
        { id: "actor", label: "Actor / speaker", type: "text", required: true },
        { id: "event", label: "Observed action or attributed statement", type: "textarea", required: true, description: "For a statement, preserve who said it and their wording. Hearing a claim does not establish the claimed outcome." },
        { id: "evidence", label: "Witnesses / evidence", type: "text", required: false, placeholder: "Unknown is allowed" },
        {
          id: "status",
          label: "Evidence status",
          type: "select",
          required: true,
          description: "Keep an unverified assertion Unknown even when the speaker was heard. Confirm an outcome only when its supporting evidence establishes it.",
          value: "unknown",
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
      async (values, draft) => {
        const status = stringValue(values, "status");
        const audience = stringValue(values, "audience");
        if (!isEventStatus(status)) throw new Error("Invalid event status.");
        if (!isAudience(audience)) throw new Error("Invalid event audience.");
        return this.reviewCaptureProposal(
          buildEventProposal({
            roomPath: active.roomPath,
            displayName: active.displayName,
            actor: stringValue(values, "actor"),
            event: stringValue(values, "event"),
            evidence: stringValue(values, "evidence"),
            status,
            audience,
            timestamp: draft.submittedAt!,
            proposalId: captureProposalId(draft)
          }), draft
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

  private async recoverActiveSessionRegistry(): Promise<void> {
    const lifecycleJsonl = await this.readOptionalLedger(VAULT_PATHS.lifecycleLedger);
    if (this.unloading) return;
    if (!lifecycleJsonl) return;
    const parsed = recoverLifecycleFromJsonl(lifecycleJsonl);
    if (!parsed.ok) {
      new Notice(`Lifecycle recovery blocked: ${parsed.message}`, 12000);
      return;
    }
    const active = parsed.restart;
    if (!active) return;
    const sessionsRoot = this.app.vault.getAbstractFileByPath(VAULT_PATHS.sessionsRoot);
    if (!(sessionsRoot instanceof TFolder)) {
      new Notice(`Lifecycle ${active.sessionId} is active, but ${VAULT_PATHS.sessionsRoot} is unavailable.`, 12000);
      return;
    }
    const matching = sessionsRoot.children.filter(
      (child): child is TFolder => child instanceof TFolder && lifecycleSessionId(child.name) === active.sessionId
    );
    if (matching.length !== 1 || !matching[0]) {
      new Notice(`Lifecycle ${active.sessionId} is active, but exactly one matching session room is required.`, 12000);
      return;
    }
    const folder = matching[0];
    const configured = this.activeSession();
    if (configured && lifecycleSessionId(configured.displayName) !== active.sessionId) {
      new Notice(
        `Lifecycle recovery blocked: configured room ${configured.displayName} does not match active ${active.sessionId}.`,
        12000
      );
      return;
    }
    if (!configured) {
      this.settings.activeSessionRoom = normalizeSessionRoomPath(folder.path);
      this.settings.activeSessionName = normalizeSessionDisplayName(folder.path, folder.name);
      await this.saveSettings();
    }
  }

  private async currentLifecycleState(): Promise<ReturnType<typeof parseLifecycleJsonl>> {
    return parseLifecycleJsonl((await this.readOptionalLedger(VAULT_PATHS.lifecycleLedger)) ?? "");
  }

  private async selectionAuthorization(active: { roomPath: string; displayName: string }): Promise<{
    authorization: import("./session-lifecycle").SelectionAuthorization;
    evidence: EvidenceRecord;
    review: EvidenceReviewRecord;
    sourceHashes: Readonly<Record<string, string>>;
  }> {
    const [evidenceJsonl, reviewsJsonl] = await Promise.all([
      this.readOptionalLedger(VAULT_PATHS.evidenceLedger),
      this.readOptionalLedger(VAULT_PATHS.reviewLedger)
    ]);
    const evidenceRecords = evidenceJsonl
      ? parseLedgerJsonl(evidenceJsonl, { allowedRecordKinds: ["evidence", "conflict"] }).filter(
          (record): record is EvidenceRecord => record.recordKind === "evidence"
        )
      : [];
    const sourceHashes: Record<string, string> = {};
    for (const record of evidenceRecords) {
      if (record.source.path) {
        const source = this.fileAt(record.source.path);
        if (source) sourceHashes[evidenceSourceIdentity(record.source)] = contentHash(await this.app.vault.read(source));
      } else {
        sourceHashes[evidenceSourceIdentity(record.source)] = record.sourceSnapshotHash;
      }
    }
    const actorSet = (mode: SelectionAuthorityMode): string[] =>
      [...new Set(evidenceRecords.filter((record) => record.authorityMode === mode).map((record) => record.actor))].sort();
    const originPolicy: SelectionOriginPolicy = {
      "player-declaration": {
        pathPrefixes: [],
        runtimeOrigins: ["control-plane:player-declaration-capture"],
        actors: actorSet("player-declaration")
      },
      "dm-selection-live-handoff": {
        pathPrefixes: [CURRENT_STATE_PATH],
        runtimeOrigins: [],
        actors: actorSet("dm-selection-live-handoff")
      }
    };
    const resolution = resolveSelectionAuthorizationFromJsonl({
      evidenceJsonl,
      reviewsJsonl,
      expectedSessionOrConcern: active.displayName,
      lifecycleSessionId: lifecycleSessionId(active.displayName),
      currentSourceSnapshotHashes: sourceHashes,
      originPolicy,
      now: new Date().toISOString(),
      maxEvidenceAgeMs: MAX_SELECTION_AGE_MS,
      maxReviewAgeMs: MAX_REVIEW_AGE_MS
    });
    if (!resolution.ok) throw new Error(`Selection blocked [${resolution.code}]: ${resolution.message}`);
    return { ...resolution, sourceHashes };
  }

  private async contextSources(
    active: { roomPath: string; displayName: string },
    selection: { evidence: EvidenceRecord; review: EvidenceReviewRecord }
  ): Promise<ContextSourceInput[]> {
    const sources: ContextSourceInput[] = [];
    const add = async (
      path: string,
      authorityLayer: ContextSourceInput["authorityLayer"],
      audience: ContextSourceInput["audience"],
      canonStatus: ContextSourceInput["canonStatus"],
      lifecycleClassification: ContextSourceInput["lifecycleClassification"],
      whyIncluded: string
    ): Promise<void> => {
      const file = this.fileAt(path);
      if (!file) return;
      sources.push({
        path,
        authorityLayer,
        sourceHash: contentHash(await this.app.vault.read(file)),
        modifiedTimeMs: file.stat.mtime,
        audience,
        canonStatus,
        lifecycleClassification,
        whyIncluded
      });
    };
    await add(CURRENT_STATE_PATH, 3, "dm", "canonical", "current", "Live state and explicit DM live-handoff authority.");
    await add(VAULT_PATHS.canonDecisions, 2, "dm", "canonical", "current", "Human-confirmed decisions remain above current state.");
    const currentState = this.fileAt(CURRENT_STATE_PATH);
    if (currentState) {
      const frontmatter = asRecord(this.app.metadataCache.getFileCache(currentState)?.frontmatter);
      const latest = wikilinkTarget(frontmatter.last_played_record);
      if (latest) {
        const latestFile = this.app.metadataCache.getFirstLinkpathDest(latest, CURRENT_STATE_PATH);
        if (latestFile) await add(latestFile.path, 1, "dm", "canonical", "played", "Latest played journal is the highest-authority preparation input.");
      }
    }
    await add(VAULT_PATHS.evidenceLedger, 1, "dm", "proposed", "operational", `Selection evidence ${selection.evidence.id} and review ${selection.review.id}.`);
    await add(VAULT_PATHS.reviewLedger, 1, "dm", "proposed", "operational", "Human evidence dispositions supporting the selected authority.");
    if (sources.length === 0) throw new Error("No readable authoritative sources exist for the context manifest.");
    return sources;
  }

  private async prepareSelectedSession(): Promise<void> {
    const active = this.requireActiveSession();
    const selection = await this.selectionAuthorization(active);
    const currentLifecycleJsonl = await this.readOptionalLedger(VAULT_PATHS.lifecycleLedger);
    const currentReceiptJsonl = await this.readOptionalLedger(VAULT_PATHS.receiptLedger);
    const timestamp = selection.review.reviewedAt;
    const transition = buildLifecycleTransitionProposal({
      currentLifecycleJsonl,
      currentReceiptJsonl,
      request: {
        sessionId: lifecycleSessionId(active.displayName),
        to: "selected",
        actor: "DM",
        timestamp,
        sourceHashes: selection.sourceHashes,
        selection: selection.authorization
      }
    });
    if (transition.status === "blocked") throw new Error(`Prepare Session blocked [${transition.code}]: ${transition.message}`);
    if (transition.status === "unchanged") {
      const manifest = await this.findContextManifest(active, selection.authorization.reviewId);
      await this.openFile(manifest);
      new Notice(`${active.displayName} is already prepared; existing context manifest reused.`, 7000);
      return;
    }
    if (!transition.proposal || transition.events.length === 0) throw new Error("Prepare Session produced no lifecycle proposal.");
    const sources = await this.contextSources(active, selection);
    const manifest = buildContextManifest({
      sessionId: lifecycleSessionId(active.displayName),
      selectionReviewId: selection.authorization.reviewId,
      lifecycleState: "selected",
      sources,
      generation: {
        generator: VC4_GENERATOR,
        generatedAt: timestamp,
        reviewOwner: "DM",
        retentionClassification: "session-conditional",
        cleanupPolicy: "Remove when the session is closed and the packet is retained."
      }
    });
    const rendered = renderContextManifestMarkdown(manifest);
    const path = `${active.roomPath}/${rendered.deterministicFilename}`;
    const existing = this.fileAt(path);
    if (existing && (await this.app.vault.read(existing)) !== rendered.contents) {
      throw new Error(`Context manifest collision at ${path}; existing bytes differ.`);
    }
    const evidenceSources = sources.map((source) => ({ path: source.path, contentHash: source.sourceHash }));
    const proposal = {
      ...transition.proposal,
      ...(existing ? {} : { operations: [...transition.proposal.operations, { kind: "create" as const, path, contents: rendered.contents }] }),
      evidenceSources
    };
    validateProposal(proposal);
    await this.executeCandidateProposal(proposal);
    await this.openFile(this.fileAt(path));
    new Notice(`${active.displayName} prepared: cited conditional context manifest compiled.`, 7000);
  }

  private async runSessionPreflight(): Promise<void> {
    const active = this.requireActiveSession();
    const sessionId = lifecycleSessionId(active.displayName);
    const surfacePaths = this.sessionSurfacePaths(active);
    const plan = buildRequiredSurfacePlan({
      sessionId,
      requirements: Object.entries(surfacePaths).map(([role, targetPath]) => ({ role: role as never, targetPath }))
    });
    const missing = plan.surfaces.filter((surface) => !this.fileAt(surface.targetPath)).map((surface) => surface.targetPath);
    if (missing.length > 0) throw new Error(`Preflight blocked; missing required surfaces: ${missing.join(", ")}`);
    const preflight = this.fileAt(`${active.roomPath}/${active.displayName} Preflight.md`);
    const readiness = this.fileAt(`${active.roomPath}/${active.displayName} Readiness Board.md`);
    if (!preflight || !readiness) throw new Error("Preflight blocked; checklist surfaces are missing.");
    const [preflightText, readinessText] = await Promise.all([this.app.vault.read(preflight), this.app.vault.read(readiness)]);
    const unchecked = [
      ...preflightText.split("\n").filter((line) => /^\s*-\s*\[\s\]/u.test(line)).map((line) => `Preflight: ${line.trim()}`),
      ...readinessText.split("\n").filter((line) => /^\s*-\s*\[\s\]/u.test(line)).map((line) => `Readiness: ${line.trim()}`)
    ];
    if (unchecked.length > 0) throw new Error(`Preflight blocked; complete these explicit checklist items: ${unchecked.slice(0, 8).join(" | ")}`);
    const blockedStatuses = [
      `${active.roomPath}/${active.displayName} RUN.md`,
      `${active.roomPath}/${active.displayName} Quick Sheet.md`,
      `${active.roomPath}/${active.displayName} Readiness Board.md`
    ].flatMap((path) => {
      const file = this.fileAt(path);
      const status = file ? asRecord(this.app.metadataCache.getFileCache(file)?.frontmatter).status : null;
      return typeof status === "string" && /blocked/i.test(status) ? [`${path}: ${status}`] : [];
    });
    if (blockedStatuses.length > 0) throw new Error(`Preflight blocked by note status: ${blockedStatuses.join(" | ")}`);
    const selection = await this.selectionAuthorization(active);
    const current = await this.currentLifecycleState();
    if (!current.ok) throw new Error(`Preflight lifecycle ledger is invalid: ${current.message}`);
    const phase = current.state.sessions.find((session) => session.sessionId === sessionId)?.phase ?? "idle";
    if (phase === "ready") {
      await this.openRequiredSessionSurfaces();
      new Notice(`${active.displayName} is already ready; surfaces reused.`, 7000);
      return;
    }
    if (phase !== "selected" && phase !== "preflight") throw new Error(`Preflight requires selected or preflight state; current state is ${phase}.`);
    const proposal = buildReadySessionProposal({
      currentLifecycleJsonl: (await this.readOptionalLedger(VAULT_PATHS.lifecycleLedger)) ?? "",
      currentReceiptJsonl: await this.readOptionalLedger(VAULT_PATHS.receiptLedger),
      sessionId,
      actor: "DM",
      timestamp: new Date().toISOString(),
      sourceHashes: selection.sourceHashes
    });
    if (proposal.status === "blocked") throw new Error(`Preflight blocked [${proposal.code}]: ${proposal.message}`);
    if (proposal.status === "unchanged" || !proposal.proposal) {
      await this.openRequiredSessionSurfaces();
      return;
    }
    const preflightEvidenceSources: Array<{ path: string; contentHash: string }> = [
      { path: VAULT_PATHS.evidenceLedger, contentHash: contentHash((await this.readOptionalLedger(VAULT_PATHS.evidenceLedger)) ?? "") }
    ];
    if (selection.evidence.source.path) preflightEvidenceSources.push({ path: selection.evidence.source.path, contentHash: selection.evidence.sourceSnapshotHash });
    const reviewed = { ...proposal.proposal, evidenceSources: preflightEvidenceSources };
    validateProposal(reviewed);
    await this.executeCandidateProposal(reviewed);
    await this.openRequiredSessionSurfaces();
    new Notice(`${active.displayName} preflight passed; session is ready.`, 7000);
  }

  private sessionSurfacePaths(active: { roomPath: string; displayName: string }): Record<string, string> {
    return {
      run: `${active.roomPath}/${active.displayName} RUN.md`,
      "quick-sheet": `${active.roomPath}/${active.displayName} Quick Sheet.md`,
      "table-log": `${active.roomPath}/${active.displayName} Table Log.md`,
      people: VAULT_PATHS.npcReference,
      places: VAULT_PATHS.locationBase,
      maps: `${active.roomPath}/Assets/Maps/README.md`,
      operations: `${active.roomPath}/${active.displayName} Control Room.md`
    };
  }

  private async openRequiredSessionSurfaces(): Promise<void> {
    const active = this.requireActiveSession();
    const plan = buildRequiredSurfacePlan({
      sessionId: lifecycleSessionId(active.displayName),
      requirements: Object.entries(this.sessionSurfacePaths(active)).map(([role, targetPath]) => ({ role: role as never, targetPath }))
    });
    const missing = plan.surfaces.filter((surface) => !this.fileAt(surface.targetPath)).map((surface) => surface.targetPath);
    if (missing.length > 0) throw new Error(`Session workspace blocked; missing required surface(s): ${missing.join(", ")}`);
    for (const surface of plan.surfaces) await this.openFile(this.fileAt(surface.targetPath), true);
  }

  private async openPauseSession(): Promise<void> {
    const active = this.requireActiveSession();
    const current = await this.currentLifecycleState();
    if (!current.ok) throw new Error(`Pause blocked: ${current.message}`);
    const phase = current.state.sessions.find((session) => session.sessionId === lifecycleSessionId(active.displayName))?.phase;
    if (phase === "paused") {
      new Notice("Already paused; the existing checkpoint is retained and no event was written.");
      return;
    }
    if (phase !== "live") throw new Error(`Pause requires live state; current state is ${phase ?? "idle"}.`);
    const sourcePath = `${active.roomPath}/${active.displayName} Table Log.md`;
    const source = this.fileAt(sourcePath);
    if (!source) throw new Error(`Pause checkpoint source is missing: ${sourcePath}`);
    const sourceHash = contentHash(await this.app.vault.read(source));
    const binding = { scope: this.captureScope(active), headHash: current.state.headHash, source: { path: sourcePath, contentHash: sourceHash } };
    this.openWorkflowModal(
      `Pause ${active.displayName}`,
      `Optional operator checkpoint, stored only when you press Pause. It records no fictional time or resolved action. Bound source: ${sourcePath} · ${sourceHash}. Closing cancels this pause.`,
      [
        { id: "situation", label: "Current situation (optional)", type: "textarea", description: "Keep the exact current situation compact; at most 4096 characters." },
        { id: "openQuestions", label: "Open questions / pending actions (optional)", type: "textarea", description: "Leave decisions unresolved; at most 4096 characters." }
      ],
      "Pause session",
      async (values) => {
        const situation = stringValue(values, "situation");
        const openQuestions = stringValue(values, "openQuestions");
        const checkpoint = situation.trim() || openQuestions.trim() ? { roomPath: active.roomPath, sourcePath, sourceHash, situation, openQuestions } : undefined;
        await this.transitionActiveSession("paused", "Pause session", binding, checkpoint);
      }
    );
  }

  private assertSessionTransitionBinding(binding: SessionTransitionBinding): void {
    const scope = this.captureScope(this.requireActiveSession());
    if (JSON.stringify(scope) !== JSON.stringify(binding.scope)) throw new Error("Active session or vault changed after the checkpoint review opened. Reopen the workflow in its original session.");
  }

  private async transitionActiveSession(to: SessionPhase, title: string, binding?: SessionTransitionBinding, checkpoint?: OperatorCheckpoint): Promise<void> {
    if (binding) this.assertSessionTransitionBinding(binding);
    const active = this.requireActiveSession();
    const sessionId = lifecycleSessionId(active.displayName);
    const currentLifecycleJsonl = await this.readOptionalLedger(VAULT_PATHS.lifecycleLedger);
    const current = parseLifecycleJsonl(currentLifecycleJsonl ?? "");
    if (!current.ok) throw new Error(`Lifecycle transition blocked: ${current.message}`);
    if (binding && current.state.headHash !== binding.headHash) throw new Error("Lifecycle changed after checkpoint review. Reopen the workflow for its current state.");
    const phase = current.state.sessions.find((session) => session.sessionId === sessionId)?.phase ?? "idle";
    const selection = to === "live" ? await this.selectionAuthorization(active) : null;
    const currentReceiptJsonl = await this.readOptionalLedger(VAULT_PATHS.receiptLedger);
    const plan = buildLifecycleTransitionProposal({
      currentLifecycleJsonl,
      currentReceiptJsonl,
      request: {
        sessionId,
        to,
        actor: "DM",
        timestamp: new Date().toISOString(),
        sourceHashes: { ...selection?.sourceHashes, ...(binding ? { [binding.source.path]: binding.source.contentHash } : {}) },
        ...(checkpoint ? { checkpoint } : {})
      }
    });
    if (plan.status === "blocked") throw new Error(`${title} blocked [${plan.code}]: ${plan.message}`);
    if (plan.status === "unchanged") {
      new Notice(`${title}: already ${phase}; no duplicate event was written.`, 7000);
      return;
    }
    if (!plan.proposal) throw new Error(`${title} produced no lifecycle proposal.`);
    const transitionEvidenceSources: Array<{ path: string; contentHash: string }> = [
      ...(selection ? [{ path: VAULT_PATHS.evidenceLedger, contentHash: contentHash((await this.readOptionalLedger(VAULT_PATHS.evidenceLedger)) ?? "") }] : []),
      ...(binding ? [binding.source] : [])
    ];
    if (selection?.evidence.source.path) transitionEvidenceSources.push({ path: selection.evidence.source.path, contentHash: selection.evidence.sourceSnapshotHash });
    const proposal = { ...plan.proposal, evidenceSources: transitionEvidenceSources };
    validateProposal(proposal);
    await this.executeCandidateProposal(proposal, binding ? () => this.assertSessionTransitionBinding(binding) : undefined, {
      [VAULT_PATHS.lifecycleLedger]: currentLifecycleJsonl === null ? null : contentHash(currentLifecycleJsonl),
      [VAULT_PATHS.receiptLedger]: currentReceiptJsonl === null ? null : contentHash(currentReceiptJsonl)
    });
    new Notice(`${title}: ${to}.`, 7000);
  }

  private async resumeActiveSession(): Promise<void> {
    const active = this.requireActiveSession();
    const state = await this.currentLifecycleState();
    if (!state.ok) throw new Error(`Session recovery blocked: ${state.message}`);
    const current = state.state.sessions.find((session) => session.sessionId === lifecycleSessionId(active.displayName));
    if (!current) throw new Error(`No lifecycle record exists for ${active.displayName}; prepare it first.`);
    if (current.phase !== "paused" && current.phase !== "live") throw new Error(`Resume requires paused or live state; current state is ${current.phase}.`);
    const pausedEvent = latestPauseCheckpoint(state.state.events, current.sessionId);
    const checkpoint = pausedEvent?.checkpoint;
    if (current.phase === "live" && !checkpoint) {
      await this.openRequiredSessionSurfaces();
      new Notice(`${active.displayName} resumed after restart; existing live state reused.`, 7000);
      return;
    }
    if (checkpoint && checkpoint.roomPath !== active.roomPath) throw new Error("Checkpoint belongs to a different session room. Recovery is blocked.");
    const sourcePath = checkpoint?.sourcePath ?? `${active.roomPath}/${active.displayName} Table Log.md`;
    const source = this.fileAt(sourcePath);
    if (!source) throw new Error(`Resume review source is missing: ${sourcePath}`);
    const sourceText = await this.app.vault.read(source);
    const sourceHash = contentHash(sourceText);
    const stale = checkpoint !== undefined && sourceHash !== checkpoint.sourceHash;
    const binding = { scope: this.captureScope(active), headHash: state.state.headHash, source: { path: sourcePath, contentHash: sourceHash } };
    this.openWorkflowModal(
      `Resume ${active.displayName}`,
      `${stale ? "Saved checkpoint is stale: its source changed since Pause. Review the current source below before resuming." : checkpoint ? "Saved operator checkpoint; source still matches Pause." : "No operator checkpoint was saved at Pause."} Session room: ${active.roomPath}. Pause event: ${pausedEvent?.id ?? "none"}. Resume never advances fictional time or resolves a pending action.`,
      [
        ...(checkpoint ? [
          { id: "situation", label: "Saved situation (read only)", type: "textarea" as const, readOnly: true, value: checkpoint.situation },
          { id: "openQuestions", label: "Saved open questions (read only)", type: "textarea" as const, readOnly: true, value: checkpoint.openQuestions }
        ] : []),
        { id: "source", label: "Current Table Log for review (read only)", description: `${sourcePath} · ${sourceHash}`, type: "textarea", readOnly: true, value: sourceText }
      ],
      current.phase === "live" ? "Reopen existing live session" : "Resume reviewed session",
      async () => {
        this.assertSessionTransitionBinding(binding);
        if (current.phase === "paused") await this.transitionActiveSession("live", "Resume active session", binding);
        else {
          const latest = await this.currentLifecycleState();
          const currentSource = this.fileAt(sourcePath);
          if (!latest.ok || latest.state.headHash !== binding.headHash || !currentSource || contentHash(await this.app.vault.read(currentSource)) !== sourceHash) throw new Error("Session or source changed after review. Reopen Resume for a fresh review.");
        }
        this.assertSessionTransitionBinding(binding);
        await this.openRequiredSessionSurfaces();
      }
    );
  }

  private async findContextManifest(active: { roomPath: string; displayName: string }, selectionReviewId: string): Promise<TFile> {
    const folder = this.app.vault.getAbstractFileByPath(active.roomPath);
    if (!(folder instanceof TFolder)) throw new Error(`Session room is missing: ${active.roomPath}`);
    const matches: TFile[] = [];
    for (const child of folder.children) {
      if (!(child instanceof TFile) || child.extension !== "md" || !child.basename.startsWith("context-manifest-")) continue;
      const text = await this.app.vault.read(child);
      const frontmatter = asRecord(this.app.metadataCache.getFileCache(child)?.frontmatter);
      const recordKind = frontmatterField(text, "record_kind") ?? frontmatter.record_kind;
      const session = frontmatterField(text, "session_id") ?? frontmatter.session_id;
      const reviewId = frontmatterField(text, "selection_review_id") ?? frontmatter.selection_review_id;
      if (recordKind === "context-manifest" && session === lifecycleSessionId(active.displayName) && reviewId === selectionReviewId) matches.push(child);
    }
    if (matches.length !== 1 || !matches[0]) throw new Error(`Exactly one current context manifest is required for ${active.displayName}; found ${matches.length}.`);
    return matches[0];
  }

  private async endActiveSession(): Promise<void> {
    const active = this.requireActiveSession();
    const state = await this.currentLifecycleState();
    if (!state.ok) throw new Error(`Closeout blocked: ${state.message}`);
    const sessionId = lifecycleSessionId(active.displayName);
    const current = state.state.sessions.find((session) => session.sessionId === sessionId);
    if (current?.phase === "closed") {
      new Notice(`${active.displayName} is already closed; no lifecycle event was written.`);
      return;
    }
    if (current?.phase === "closeout" || current?.phase === "reviewed") {
      this.openSessionCloseoutReview(active);
      return;
    }
    if (!current || (current.phase !== "live" && current.phase !== "paused")) {
      throw new Error(`End Session requires live or paused state; current state is ${current?.phase ?? "idle"}.`);
    }
    const selection = await this.selectionAuthorization(active);
    const contextManifest = await this.findContextManifest(active, selection.authorization.reviewId);
    const contextContents = await this.app.vault.read(contextManifest);
    const contextFrontmatter = asRecord(this.app.metadataCache.getFileCache(contextManifest)?.frontmatter);
    const contextId = frontmatterField(contextContents, "id") ?? contextFrontmatter.id;
    if (typeof contextId !== "string") throw new Error(`Context manifest ${contextManifest.path} has no stable id.`);
    const evidenceJsonl = await this.readOptionalLedger(VAULT_PATHS.evidenceLedger);
    const proposalJsonl = await this.readOptionalLedger(VAULT_PATHS.proposalLedger);
    const evidence = evidenceJsonl
      ? parseLedgerJsonl(evidenceJsonl, { allowedRecordKinds: ["evidence"] }).filter((record): record is EvidenceRecord => record.recordKind === "evidence" && record.sessionOrConcern === active.displayName)
      : [];
    const references: CloseoutRecordReference[] = evidence.map((record) => ({
      kind: record.evidenceType === "open-question" ? "open-question" as const : record.evidenceType === "ruling" ? "ruling" as const : record.evidenceType === "integration-failure" ? "integration-failure" as const : "evidence" as const,
      recordId: record.id,
      sourceHash: record.fingerprint
    }));
    if (proposalJsonl) {
      const proposals = parseLedgerJsonl(proposalJsonl, { allowedRecordKinds: ["proposal"] }).filter((record) => record.recordKind === "proposal");
      const evidenceIds = new Set(evidence.map((record) => record.id));
      for (const proposal of proposals) {
        if (proposal.evidenceIds.some((id) => evidenceIds.has(id))) references.push({ kind: "canon-proposal", recordId: proposal.id, sourceHash: proposal.fingerprint });
      }
    }
    const lifecyclePlan = buildLifecycleTransitionProposal({
      currentLifecycleJsonl: await this.readOptionalLedger(VAULT_PATHS.lifecycleLedger),
      currentReceiptJsonl: await this.readOptionalLedger(VAULT_PATHS.receiptLedger),
      request: { sessionId, to: "closeout", actor: "DM", timestamp: new Date().toISOString() }
    });
    if (lifecyclePlan.status === "blocked") throw new Error(`Closeout blocked [${lifecyclePlan.code}]: ${lifecyclePlan.message}`);
    if (lifecyclePlan.status !== "applied" || !lifecyclePlan.proposal || !lifecyclePlan.events[0]) throw new Error("Closeout transition did not produce an event.");
    const event = lifecyclePlan.events[lifecyclePlan.events.length - 1]!;
    const packet = buildCloseoutPacket({
      sessionId,
      lifecycleHeadHash: event.eventHash,
      contextManifestId: contextId,
      contextManifestHash: contentHash(contextContents),
      recordReferences: references,
      generation: {
        generator: VC4_GENERATOR,
        generatedAt: event.timestamp,
        reviewOwner: "DM",
        retentionClassification: "session-closeout",
        cleanupPolicy: "Retain until reviewed and canonical promotion decisions are recorded."
      }
    });
    const rendered = renderCloseoutProposalMarkdown(packet);
    const path = `${active.roomPath}/${rendered.deterministicFilename}`;
    const existing = this.fileAt(path);
    if (existing && (await this.app.vault.read(existing)) !== rendered.contents) throw new Error(`Closeout packet collision at ${path}; existing bytes differ.`);
    const proposal = {
      ...lifecyclePlan.proposal,
      ...(existing ? {} : { operations: [...lifecyclePlan.proposal.operations, { kind: "create" as const, path, contents: rendered.contents }] }),
      evidenceSources: [
        { path: contextManifest.path, contentHash: contentHash(contextContents) },
        ...(evidenceJsonl ? [{ path: VAULT_PATHS.evidenceLedger, contentHash: contentHash(evidenceJsonl) }] : []),
        ...(proposalJsonl ? [{ path: VAULT_PATHS.proposalLedger, contentHash: contentHash(proposalJsonl) }] : [])
      ]
    };
    validateProposal(proposal);
    await this.executeCandidateProposal(proposal);
    await this.openFile(this.fileAt(path));
    new Notice(`${active.displayName} entered closeout; proposal packet created without canonical rewrites.`, 8000);
  }

  private async openAiWorkbench(): Promise<void> {
    if (this.unloading) return;
    if (!(this.app.vault.adapter instanceof FileSystemAdapter)) throw new Error("Played evidence preview requires the local filesystem adapter.");
    let dismissed = false;
    this.openWorkflowModal(
      "AI Workbench · Played-session evidence",
      "Choose an explicit played-session boundary. Only approved originating observations can be quoted. Later, undated, unresolved and oversized records stay separate. Recording session does not establish event order. This preview calls no model and changes no campaign files.",
      [
        { id: "throughSession", label: "Through played session number", type: "text", required: true, placeholder: "Explicit session number" },
        { id: "query", label: "Prioritize captured wording", type: "text", placeholder: "Optional words to prioritize within the bounded preview" }
      ],
      "Build DM evidence preview",
      async (values) => {
        const raw = stringValue(values, "throughSession");
        if (!/^[1-9]\d{0,4}$/u.test(raw)) throw new Error("Enter a session number from 1 through 99999.");
        const revision = this.evidencePreviewRevision;
        const text = await this.readPlayedEvidencePreview(Number(raw), stringValue(values, "query"));
        if (this.unloading || dismissed) return;
        if (revision !== this.evidencePreviewRevision) throw new Error("Evidence sources changed while opening. Build a fresh preview.");
        const modal = new EvidencePreviewModal(this.app, text, () => this.pendingWorkflowModals.delete(modal));
        this.pendingWorkflowModals.add(modal);
        modal.open();
      },
      undefined,
      () => { dismissed = true; },
      undefined,
      { label: "Open AI policy", onSubmit: () => this.openFile(this.fileAt(AI_POLICY_PATH)) }
    );
  }

  private async readPlayedEvidencePreview(throughSession: number, query: string): Promise<string> {
    if (this.unloading || !(this.app.vault.adapter instanceof FileSystemAdapter)) throw new Error("Played evidence preview requires an active local Control Plane.");
    const root = this.app.vault.adapter.getBasePath();
    const revision = this.evidencePreviewRevision;
    const readLedger = async (path: string): Promise<string> => {
      const file = this.fileAt(path);
      if (file && file.stat.size > 2 * 1024 * 1024) throw new Error(`Evidence preview ledger exceeds two MiB: ${path}`);
      const text = await this.readOptionalLedger(path) ?? "";
      if (new TextEncoder().encode(text).byteLength > 2 * 1024 * 1024) throw new Error(`Evidence preview ledger exceeds two MiB: ${path}`);
      return text;
    };
    const [evidenceJsonl, reviewJsonl] = await Promise.all([readLedger(VAULT_PATHS.evidenceLedger), readLedger(VAULT_PATHS.reviewLedger)]);
    const evidence = parseLedgerJsonl(evidenceJsonl, { allowedRecordKinds: ["evidence", "conflict"] });
    if (evidence.length > 512) throw new Error("Evidence preview exceeds its 512-record limit; no partial preview was built.");
    const sessions = new Set<number>();
    const sources = new Set<string>();
    for (const record of evidence) {
      if (record.recordKind !== "evidence") continue;
      const match = /^Session ([1-9]\d*)$/u.exec(record.sessionOrConcern);
      if (!match || Number(match[1]) > throughSession) continue;
      sessions.add(Number(match[1]));
      if (record.source.path) sources.add(record.source.path);
    }
    const check = await this.checkPlayedEvidenceSources(root, throughSession, [...sessions], [...sources]);
    if (this.unloading) throw new Error("The Control Plane unloaded before evidence validation completed.");
    const [currentEvidence, currentReviews] = await Promise.all([readLedger(VAULT_PATHS.evidenceLedger), readLedger(VAULT_PATHS.reviewLedger)]);
    if (currentEvidence !== evidenceJsonl || currentReviews !== reviewJsonl || revision !== this.evidencePreviewRevision) throw new Error("Evidence sources changed during validation; build a fresh preview.");
    const preview = buildPlayedEvidencePreview({ throughSession, query, vaultPath: root, evidenceJsonl, reviewJsonl, sourceCheck: check });
    return renderPlayedEvidencePreview(preview);
  }

  private async checkPlayedEvidenceSources(root: string, throughSession: number, sessions: readonly number[], sources: readonly string[]): Promise<PlayedEvidenceSourceCheck> {
    if (this.unloading) throw new Error("The Control Plane unloaded before evidence validation started.");
    if (sessions.length + sources.length + 1 > 128) throw new Error("Evidence source validation is limited to 128 explicit paths; no partial preview was built.");
    const script = `${root}/${PLAYER_EXPORT_SCRIPT}`;
    if (!existsSync(script)) throw new Error(`Evidence source validator is missing: ${PLAYER_EXPORT_SCRIPT}`);
    const args = [script, "--vault", root, "played-evidence-sources", "--through-session", String(throughSession), ...sessions.flatMap((number) => ["--session", String(number)]), ...sources.flatMap((path) => ["--source", path])];
    return new Promise((resolve, reject) => {
      const child = execFile(selectedPythonExecutable(this.settings.pythonExecutable), args,
        { cwd: root, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" }, timeout: Math.min(this.settings.scriptTimeoutSeconds * 1000, 30000), maxBuffer: 2 * 1024 * 1024, encoding: "utf8" },
        (error, stdout, stderr) => {
          this.activeChildren.delete(child);
          if (this.unloading) { reject(new Error("The Control Plane unloaded during evidence validation.")); return; }
          if (error) { reject(new Error(this.redactLocalOutput(stderr.trim() || stdout.trim() || error.message))); return; }
          try { resolve(validatePlayedEvidenceSourceCheck(JSON.parse(stdout), root, throughSession)); }
          catch (failure) { reject(failure); }
        });
      this.activeChildren.add(child);
    });
  }

  private openSessionCloseoutReview(active: { roomPath: string; displayName: string }): void {
    const match = /^1-Campaign\/Sessions\/Session ([1-9]\d*)$/u.exec(active.roomPath);
    if (!match) throw new Error("Reviewed closeout requires an exact numbered session room.");
    const session = Number(match[1]);
    const receiptRoot = `9-System/Recovery/campaign-closeout/session-${session}/`;
    const receipts = this.app.vault.getFiles().filter((file) => file.path.startsWith(receiptRoot) && file.extension === "json");
    if (receipts.length === 0) {
      throw new Error(`Closeout needs a reviewed, sealed and applied transaction with a verified receipt under ${receiptRoot}. Complete ${active.roomPath}/${active.displayName} Promotion Review.md and the Post-Game Shutdown Ritual first. No lifecycle or canonical owner was changed.`);
    }
    this.openWorkflowModal(
      "Close reviewed session",
      "Select an existing applied closeout receipt. The played journal, table log, named approval, sealed transaction, current owners and recovery backups must verify. Review the exact lifecycle append before executing; this does not apply or promote campaign changes.",
      [{ id: "receipt", label: "Applied closeout receipt", type: "select", required: true, value: receipts[0]?.path, options: Object.fromEntries(receipts.map((file) => [file.path, file.path])) }],
      "Verify and review closure",
      async (values) => {
        const receiptPath = stringValue(values, "receipt");
        if (!receipts.some((file) => file.path === receiptPath)) throw new Error("Select one of the displayed closeout receipts.");
        const verification = await this.verifySessionCloseout(active, session, receiptPath);
        const plan = buildClosedSessionProposal({
          currentLifecycleJsonl: await this.readOptionalLedger(VAULT_PATHS.lifecycleLedger),
          currentReceiptJsonl: await this.readOptionalLedger(VAULT_PATHS.receiptLedger),
          sessionId: lifecycleSessionId(active.displayName),
          actor: verification.approvedBy,
          timestamp: new Date().toISOString(),
          sourceHashes: Object.fromEntries(verification.sources.map((source) => [source.path, source.contentHash]))
        });
        if (plan.status === "blocked") throw new Error(plan.message);
        if (plan.status === "unchanged") return;
        this.reviewProposal({ ...plan.proposal, evidenceSources: verification.sources.filter((source) => !source.path.startsWith(".tmp/")) }, async () => {
          const current = this.requireActiveSession();
          if (current.roomPath !== active.roomPath || current.displayName !== active.displayName) throw new Error("Active session changed after closeout review.");
          const refreshed = await this.verifySessionCloseout(active, session, receiptPath);
          if (JSON.stringify(refreshed) !== JSON.stringify(verification)) throw new Error("Closeout sources changed after review; preview the closure again.");
        });
      }
    );
  }

  private async verifySessionCloseout(active: { roomPath: string; displayName: string }, session: number, receiptPath: string): Promise<{ approvedBy: string; sources: Array<{ path: string; contentHash: string }> }> {
    const adapter = this.app.vault.adapter;
    if (!(adapter instanceof FileSystemAdapter)) throw new Error("Closeout verification requires the local vault filesystem.");
    const root = adapter.getBasePath();
    const script = `${root}/9-System/Apps/veiled-chicago-control-plane/scripts/verify-session-closeout.py`;
    if (!existsSync(script)) throw new Error("The maintained closeout verification bridge is missing from the vault mirror.");
    const python = selectedPythonExecutable(this.settings.pythonExecutable);
    const output = await new Promise<string>((resolve, reject) => {
      const child = execFile(python, [script, "--vault", root, "--receipt", receiptPath, "--session", String(session), "--room", active.roomPath],
        { cwd: root, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" }, timeout: this.settings.scriptTimeoutSeconds * 1000, maxBuffer: 2 * 1024 * 1024, encoding: "utf8" },
        (error, stdout, stderr) => {
          this.activeChildren.delete(child);
          if (this.unloading) { reject(new Error("The Control Plane unloaded during closeout verification.")); return; }
          if (error) { reject(new Error(this.redactLocalOutput(stdout.trim() || stderr.trim() || error.message))); return; }
          resolve(stdout);
        });
      this.activeChildren.add(child);
    });
    const result = asRecord(JSON.parse(output));
    if (result.schema !== "vcg-session-closeout-verification/v1" || result.ok !== true || result.session_number !== session || result.room_path !== active.roomPath || result.receipt_path !== receiptPath || typeof result.approved_by !== "string" || !result.approved_by.trim() || !Array.isArray(result.evidence_sources) || result.evidence_sources.length < 4) {
      throw new Error("Closeout verifier returned an invalid or mismatched result.");
    }
    const sources = result.evidence_sources.map((value) => {
      const source = asRecord(value);
      if (typeof source.path !== "string" || normalizeVaultPath(source.path) !== source.path || typeof source.contentHash !== "string" || !/^[a-f0-9]{64}$/u.test(source.contentHash)) throw new Error("Closeout verifier returned invalid evidence.");
      return { path: source.path, contentHash: source.contentHash };
    });
    if (new Set(sources.map((source) => source.path)).size !== sources.length || !sources.some((source) => source.path === receiptPath)) throw new Error("Closeout verifier omitted or duplicated receipt evidence.");
    return { approvedBy: result.approved_by, sources };
  }

  private currentTableEntity(): CurrentTableEntity | null {
    const activeFile = this.app.workspace.getActiveFile();
    if (!activeFile) return null;
    const derived = deriveEntityType(activeFile.path);
    if (derived === "npc" || derived === "location" || derived === "faction") {
      return { type: derived, path: activeFile.path };
    }
    if (activeFile.path === CURRENT_LEADS_PATH) return { type: "lead", path: activeFile.path };
    if (activeFile.path.startsWith(`${VAULT_PATHS.handoutsRoot}/`)) {
      const metadata = asRecord(this.app.metadataCache.getFileCache(activeFile)?.frontmatter);
      const reviewed =
        metadata.audience === "players" &&
        metadata.canon_status === "canonical" &&
        metadata.retrieval_scope === "live" &&
        strictFrontmatterTrue(metadata.party_released) &&
        strictFrontmatterTrue(metadata.issued);
      return { type: "handout", path: activeFile.path, reviewState: reviewed ? "reviewed" : "unreviewed" };
    }
    if (activeFile.path.includes("/Assets/Maps/") || ["png", "jpg", "jpeg", "webp", "svg"].includes(activeFile.extension.toLowerCase())) {
      return { type: "map", path: activeFile.path };
    }
    if (/encounter/i.test(activeFile.basename)) return { type: "encounter", path: activeFile.path };
    if (/ruling/i.test(activeFile.basename)) return { type: "ruling", path: activeFile.path };
    return { type: "other", path: activeFile.path };
  }

  private async tableOperationContext(): Promise<Parameters<typeof rankTableOperations>[0]> {
    const active = this.activeSession();
    const state = await this.currentLifecycleState();
    let phase: SessionPhase = "idle";
    if (state.ok && active) {
      phase = state.state.sessions.find((session) => session.sessionId === lifecycleSessionId(active.displayName))?.phase ?? "idle";
    }
    const audioFiles = this.app.vault.getFiles().filter((file) => APPROVED_AUDIO_EXTENSIONS.has(file.extension.toLowerCase()));
    const handouts = this.eligiblePlayerHandouts();
    return {
      phase,
      activeSessionId: active ? lifecycleSessionId(active.displayName) : null,
      activeRoomPath: active?.roomPath ?? null,
      currentEntity: this.currentTableEntity(),
      capabilities: {
        "map-viewer": {
          enabled: this.settings.mapIntegrationEnabled,
          availability: "unavailable",
          diagnostic: "Loopback map server was not probed; the native map-note fallback remains available."
        },
        "encounter-tracker": {
          enabled: true,
          availability: "unavailable",
          diagnostic: "No reviewed adapter binds an encounter note to the installed tracker; inspect the native note instead."
        },
        "dice-roller": {
          enabled: true,
          availability: this.commandAvailable("obsidian-dice-roller:open-view") ? "available" : "unavailable",
          diagnostic: "The installed Dice Roller command is the bounded route."
        },
        "audio-queue": {
          enabled: this.settings.audioIntegrationEnabled,
          availability: audioFiles.length > 0 ? "available" : "unavailable",
          diagnostic: audioFiles.length > 0 ? undefined : "No allowlisted local audio files were found."
        },
        "player-handoff": {
          enabled: this.settings.handoffExportEnabled,
          availability: handouts.length > 0 ? "available" : "unavailable",
          diagnostic: handouts.length > 0 ? undefined : "No issued whole-party player handout passed the publication contract."
        }
      }
    };
  }

  private async openTableOperations(): Promise<void> {
    const context = await this.tableOperationContext();
    const plans = rankTableOperations(context);
    const planById = new Map<string, TableActionPlan>(plans.map((plan) => [plan.id, plan]));
    const actions: ControlAction[] = plans.map((plan) => ({
      id: `table-${plan.id}`,
      title: plan.title,
      description: `${plan.description} ${plan.reason}`,
      group: "Live operations",
      icon: plan.mutates ? "notebook-pen" : "arrow-up-right",
      kind: "workflow",
      route: "session",
      verb: plan.mutates ? "CAPTURE" : "OPEN",
      keywords: [plan.keyboardLabel, plan.executionMode, plan.state],
      allowedSources: ["view", "command"]
    }));
    let modal: ControlActionSearchModal;
    modal = new ControlActionSearchModal(this.app, {
      actions,
      favoriteActionIds: [],
      recentActions: [],
      opener: document.activeElement instanceof HTMLElement ? document.activeElement : null,
      getAvailability: (action) => {
        const plan = planById.get(action.id.slice("table-".length));
        return plan && plan.state !== "blocked"
          ? { available: true, reason: plan.reason }
          : { available: false, reason: plan?.reason ?? "Table route is no longer available." };
      },
      onChoose: (action) => {
        const plan = planById.get(action.id.slice("table-".length));
        if (plan) void this.executeTableOperation(plan);
      },
      onUnavailable: (action, reason) => {
        new Notice(`${action.title}: ${reason}`, 8000);
        this.announceToViews(`${action.title} blocked. ${reason}`);
      },
      onDismiss: () => this.pendingCommandSearchModals.delete(modal)
    });
    this.pendingCommandSearchModals.add(modal);
    modal.open();
  }

  private async executeTableOperation(plan: TableActionPlan): Promise<void> {
    if (plan.state === "blocked") throw new Error(plan.reason);
    const target = plan.steps[0]?.targetPath ? this.fileAt(plan.steps[0].targetPath) : null;
    if (target && ["open-npc", "open-location", "open-map", "inspect-encounter"].includes(plan.id)) {
      await this.openFile(target);
      return;
    }
    switch (plan.id as TableActionId) {
      case "capture-table-fact":
        await this.openEvidenceCapture({ title: "Capture table fact", description: "Record one observed table fact. The append-only record and its receipt do not change canon.", evidenceType: "table-fact", authorityMode: "played-observation", runtimeOrigin: "control-plane:table-fact", payloadLabel: "Verbatim observed fact", defaultAudience: "dm" });
        return;
      case "open-npc":
      case "open-location":
        await this.executeAction("open-entity-navigator", "view");
        return;
      case "open-map":
        await this.openFile(this.fileAt(VAULT_PATHS.mapRegistry));
        return;
      case "inspect-encounter":
        await this.openFile(this.fileAt(VAULT_PATHS.combatDashboard));
        return;
      case "start-encounter":
        throw new Error("Encounter start is blocked until a reviewed adapter can bind one explicit encounter note; no tracker state was changed.");
      case "roll":
        await this.executeAction("open-dice-tray", "view");
        return;
      case "queue-audio":
        this.openAudioQueue();
        return;
      case "reveal-reviewed-handout":
        await this.openPlayerHandoff("reveal");
        return;
      case "inspect-current-leads":
        await this.openFile(this.fileAt(CURRENT_LEADS_PATH));
        return;
      case "record-condition":
      case "record-damage":
      case "record-custody":
        this.openTableStateCapture(plan.id.replace("record-", ""));
        return;
      case "add-unresolved-question":
        await this.openEvidenceCapture({ title: "Capture open question", description: "Record the unresolved question exactly. No answer or consequence is inferred.", evidenceType: "open-question", authorityMode: "played-observation", runtimeOrigin: "control-plane:open-question", payloadLabel: "Unresolved question", defaultAudience: "dm" });
        return;
      case "report-integration-failure":
        await this.openEvidenceCapture({ title: "Report integration failure", description: "Record the unavailable capability and exact observed failure. This never records fabricated success.", evidenceType: "integration-failure", authorityMode: "played-observation", runtimeOrigin: "control-plane:integration-failure", payloadLabel: "Observed integration failure", defaultAudience: "dm" });
        return;
    }
  }

  private openTableStateCapture(defaultKind?: string): void {
    const active = this.requireActiveSession();
    this.openCaptureWorkflow(
      "table-state", active,
      "Record condition, damage, or custody",
      "Capture one explicit subject-state observation. The record remains evidence and emits one receipt; it does not rewrite an entity owner.",
      [
        { id: "kind", label: "State kind", type: "select", required: true, value: defaultKind ?? "condition", options: { condition: "Condition", damage: "Damage", custody: "Custody" } },
        { id: "actor", label: "Actor", type: "text", required: true, value: "DM" },
        { id: "subject", label: "Subject path or stable name", type: "text", required: true, placeholder: "Explicit subject" },
        { id: "value", label: "Verbatim state", type: "textarea", required: true }
      ],
      "Capture state evidence",
      async (values, draft) => {
        const kind = stringValue(values, "kind");
        if (kind !== "condition" && kind !== "damage" && kind !== "custody") throw new Error("State kind is invalid.");
        const subject = stringValue(values, "subject");
        const payload = `${kind}; subject=${subject}; ${stringValue(values, "value")}`;
        const timestamp = draft.submittedAt!;
        const record = createEvidenceRecord({ evidenceType: "table-fact", authorityMode: "played-observation", audience: "dm", actor: stringValue(values, "actor"), sessionOrConcern: active.displayName, source: { runtimeOrigin: "control-plane:table-state" }, sourceSnapshotHash: sha256Hex(payload), payloadVerbatim: payload, captureTimestamp: timestamp, occurrenceId: draft.occurrenceId });
        await this.pinCaptureEvidence(draft, record);
        const plan = buildCaptureEvidenceMutation({ record, currentEvidenceJsonl: await this.readOptionalLedger(VAULT_PATHS.evidenceLedger), currentReceiptJsonl: await this.readOptionalLedger(VAULT_PATHS.receiptLedger), receiptActor: stringValue(values, "actor"), timestamp });
        await this.executeLedgerMutationPlan(plan, `Record ${kind} ${record.id}`, () => this.assertCaptureScope(draft));
      }
    );
  }

  private eligiblePlayerHandouts(): TFile[] {
    const root = this.app.vault.getAbstractFileByPath(VAULT_PATHS.handoutsRoot);
    if (!(root instanceof TFolder)) return [];
    return root.children
      .filter((child): child is TFile => child instanceof TFile && child.extension.toLowerCase() === "md")
      .filter((file) => {
        const metadata = asRecord(this.app.metadataCache.getFileCache(file)?.frontmatter);
        const audience = metadata.audience === "players" || metadata.audience === "both";
        const scope = metadata.retrieval_scope === "live" || metadata.retrieval_scope === "reference";
        return audience && metadata.canon_status === "canonical" && scope && strictFrontmatterTrue(metadata.party_released) && strictFrontmatterTrue(metadata.issued);
      })
      .sort((left, right) => left.path.localeCompare(right.path));
  }

  private openAudioQueue(): void {
    const files = this.app.vault.getFiles().filter((file) => APPROVED_AUDIO_EXTENSIONS.has(file.extension.toLowerCase())).sort((left, right) => left.path.localeCompare(right.path));
    if (files.length === 0) {
      new Notice("Audio queue blocked: no allowlisted local audio files exist. No playback was attempted.", 9000);
      this.announceToViews("Audio queue blocked; no local audio files were found.");
      return;
    }
    this.openWorkflowModal(
      "Queue audio",
      "Queueing appends one receipt and opens the selected local file for manual playback. There is no autoplay or network call.",
      [{ id: "audio", label: "Audio cue", type: "select", required: true, value: files[0]?.path, options: Object.fromEntries(files.map((file) => [file.path, file.path])) }],
      "Queue cue",
      async (values) => {
        const path = stringValue(values, "audio");
        const file = this.fileAt(path);
        if (!file || !APPROVED_AUDIO_EXTENSIONS.has(file.extension.toLowerCase())) throw new Error("Selected audio file is no longer allowlisted.");
        const resultHash = contentHash(`${file.path}\n${file.stat.size}\n${file.stat.mtime}`);
        await this.executeOperationalReceipt({ operation: "audio.queue", mutationId: `audio:${sha256Hex(file.path).slice(0, 24)}`, subjectIds: [sha256Hex(file.path)], resultHash, actor: "DM" });
        await this.openFile(file);
        new Notice(`Audio queued and opened for manual playback: ${file.path}.`, 7000);
      }
    );
  }

  private async openPlayerHandoff(mode: "generate" | "reveal"): Promise<void> {
    const handouts = this.eligiblePlayerHandouts();
    if (handouts.length === 0) throw new Error("No issued whole-party player handout passed the audience, canon, scope, release, and issued gates.");
    this.openWorkflowModal(
      mode === "reveal" ? "Reveal reviewed handout" : "Generate player-safe handoff",
      "Only a direct child of the central Handouts root with canonical, live, whole-party release metadata is eligible. The exporter verifies links and source hashes before any reveal.",
      [{ id: "source", label: "Issued handout", type: "select", required: true, value: handouts[0]?.path, options: Object.fromEntries(handouts.map((file) => [file.path, file.path])) }],
      mode === "reveal" ? "Verify and reveal" : "Generate preview",
      async (values) => {
        const sourcePath = stringValue(values, "source");
        const source = this.eligiblePlayerHandouts().find((file) => file.path === sourcePath);
        if (!source) throw new Error("The selected handout no longer passes the player-safe publication contract.");
        const revision = this.playerPreviewRevision;
        const receipt = await this.runPlayerExport(source);
        await this.executeOperationalReceipt({
          operation: mode === "reveal" ? "handoff.reveal" : "handoff.generate",
          mutationId: `handoff:${mode}:${receipt.source_sha256}:${receipt.rendered_sha256}`,
          subjectIds: [receipt.source_sha256, receipt.rendered_sha256],
          resultHash: receipt.rendered_sha256,
          actor: "DM"
        });
        await this.openPlayerPreview(source, receipt, revision);
      },
      undefined,
      undefined,
      // Notices outlive the operator form and can overlap a later player preview.
      "Player handoff blocked. Check the operator workflow for details before opening a fresh preview."
    );
  }

  private async readPlayerPreview(receipt: PlayerExportReceipt): Promise<string> {
    const path = `${PLAYER_EXPORT_ROOT}/${receipt.deterministic_filename}`;
    const rendered = await this.app.vault.adapter.read(path);
    if (contentHash(rendered) !== receipt.rendered_sha256) throw new Error("The verified player preview changed. Generate a fresh preview.");
    const header = /^---\r?\n[\s\S]*?\r?\n---\r?\n/u.exec(rendered);
    if (!header) throw new Error("The player preview has no public metadata header.");
    return rendered.slice(header[0].length).trim();
  }

  private async openPlayerPreview(source: TFile, receipt: PlayerExportReceipt, revision = this.playerPreviewRevision): Promise<void> {
    const text = await this.readPlayerPreview(receipt);
    if (this.unloading) return;
    if (revision !== this.playerPreviewRevision) throw new Error("Player preview changed while opening. Generate a fresh preview.");
    const modal = new PlayerPreviewModal(this.app, receipt.public_title, receipt.recipient_context, text, async () => {
      try {
        const fresh = await this.runPlayerExport(source);
        if (fresh.rendered_sha256 !== receipt.rendered_sha256) throw new Error("Preview changed");
        return await this.readPlayerPreview(fresh);
      } catch {
        // Exporter errors can contain private source paths; keep them off the recipient surface.
        throw new Error("Release recheck failed or this preview changed. Close it and generate a fresh preview from the operator workflow.");
      }
    }, () => this.pendingPlayerPreviewModals.delete(modal));
    this.pendingPlayerPreviewModals.add(modal);
    modal.open();
  }

  private invalidatePlayerPreviews(path: string, isFolder = false): void {
    if (!this.unloading && !path.split("/").some((part) => part.startsWith("."))) {
      this.evidencePreviewRevision += 1;
      for (const modal of this.pendingWorkflowModals) if (modal instanceof EvidencePreviewModal) modal.invalidate();
    }
    // The exporter indexes visible Markdown. Its own hidden outputs and JSONL
    // operational receipts cannot change that graph or invalidate their recheck.
    if (this.unloading || (!isFolder && !path.toLowerCase().endsWith(".md")) || path.split("/").some((part) => part.startsWith("."))) return;
    this.playerPreviewRevision += 1;
    for (const modal of this.pendingPlayerPreviewModals) modal.invalidate();
  }

  private async runPlayerExport(source: TFile): Promise<PlayerExportReceipt> {
    if (this.unloading) throw new Error("The plugin unloaded before player export started.");
    if (!(this.app.vault.adapter instanceof FileSystemAdapter)) throw new Error("Player export requires a local filesystem adapter.");
    const adapter = this.app.vault.adapter;
    const root = adapter.getBasePath();
    const sourceHash = contentHash(await this.app.vault.read(source));
    if (this.unloading) throw new Error("The plugin unloaded before player export started.");
    const filename = `handout-${sourceHash.slice(0, 12)}-player-preview.md`;
    const outputPath = `${PLAYER_EXPORT_ROOT}/${filename}`;
    const receiptPath = `${outputPath}.receipt.json`;
    const validateReceipt = async (): Promise<PlayerExportReceipt | null> => {
      if (!(await adapter.exists(receiptPath))) return null;
      let parsed: unknown;
      try {
        parsed = JSON.parse(await adapter.read(receiptPath));
      } catch {
        throw new Error(`Player export receipt is malformed: ${receiptPath}`);
      }
      const value = asRecord(parsed);
      if (value.schema_version !== 1 || value.artifact_type !== "player-safe-preview" || value.preview_only !== true || value.source_path !== source.path || value.source_sha256 !== sourceHash || typeof value.rendered_sha256 !== "string" || !/^[a-f0-9]{64}$/u.test(value.rendered_sha256 as string) || value.deterministic_filename !== filename || value.audience !== "players" || value.canon_status !== "reviewed-source-preview" || typeof value.public_title !== "string" || !value.public_title.trim() || value.public_title.length > 200 || /[\u0000-\u001f\u007f]/u.test(value.public_title) || value.recipient_context !== "Whole party · local preview") {
        throw new Error(`Player export receipt failed its structural or source-hash contract: ${receiptPath}`);
      }
      if (!(await adapter.exists(outputPath)) || contentHash(await adapter.read(outputPath)) !== value.rendered_sha256) {
        throw new Error(`Player export output is missing or changed: ${outputPath}`);
      }
      if (contentHash(await this.app.vault.read(source)) !== sourceHash) {
        throw new Error(`Player export source changed before verification: ${source.path}`);
      }
      return value as unknown as PlayerExportReceipt;
    };
    // Rebuild each preview so linked-source release and audience changes are revalidated.
    const scriptPath = `${root}/${PLAYER_EXPORT_SCRIPT}`;
    if (!existsSync(scriptPath)) throw new Error(`Player export script is missing: ${PLAYER_EXPORT_SCRIPT}`);
    const python = selectedPythonExecutable(this.settings.pythonExecutable);
    await new Promise<void>((resolve, reject) => {
      let child: ChildProcess;
      child = execFile(
        python,
        [scriptPath, "--vault", root, "player-export", source.path, "--output", outputPath],
        { cwd: root, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" }, timeout: this.settings.scriptTimeoutSeconds * 1000, maxBuffer: 2 * 1024 * 1024, encoding: "utf8" },
        (error, stdout, stderr) => {
          this.activeChildren.delete(child);
          if (this.unloading) {
            reject(new Error("The Control Plane unloaded before player-safe export completed."));
            return;
          }
          if (error) {
            reject(new Error(this.redactLocalOutput(stderr.trim() || stdout.trim() || error.message)));
            return;
          }
          resolve();
        }
      );
      this.activeChildren.add(child);
    });
    const receipt = await validateReceipt();
    if (!receipt) throw new Error(`Player export completed without a durable receipt: ${receiptPath}`);
    return receipt;
  }

  private async executeOperationalReceipt(input: {
    operation: string;
    mutationId: string;
    subjectIds: readonly string[];
    resultHash: string;
    actor: string;
  }): Promise<MutationReceiptRecord> {
    const current = await this.readOptionalLedger(VAULT_PATHS.receiptLedger);
    const records = parseLedgerJsonl(current ?? "", { allowedRecordKinds: ["receipt"] }).filter((record): record is MutationReceiptRecord => record.recordKind === "receipt");
    const existing = records.find((record) => record.operation === input.operation && record.mutationId === input.mutationId);
    if (existing) return existing;
    const receipt = createMutationReceiptRecord({ ...input, timestamp: new Date().toISOString() });
    const serialized = serializeLedgerRecord(receipt);
    const proposal: MutationProposal = {
      id: `vc4-receipt-${sha256Hex(`${input.operation}:${input.mutationId}`).slice(0, 24)}`,
      title: `Record ${input.operation} receipt`,
      summary: `Append one visible receipt for ${input.operation}; no canonical file is a mutation target.`,
      phase: "propose",
      canonImpact: "none",
      operations: [{ kind: current === null ? "create" : "append", path: VAULT_PATHS.receiptLedger, contents: serialized }]
    };
    validateProposal(proposal);
    await this.executeCandidateProposal(proposal);
    return receipt;
  }

  private async executeLedgerMutationPlan(plan: LedgerMutationPlan, label: string, beforeWrite?: () => void): Promise<void> {
    if (this.unloading) return;
    beforeWrite?.();
    if (plan.status === "duplicate") {
      new Notice(`${label}: duplicate or already-recorded conflict; no write was made.`, 7000);
      this.announceToViews(`${label}: no-op; duplicate evidence was not written.`);
      return;
    }
    if (!plan.proposal) throw new Error(`${label} did not compile a reviewed append proposal.`);
    await this.executeCandidateProposal(plan.proposal, beforeWrite);
    if (this.unloading) return;
    if (plan.status === "conflict") {
      new Notice(`${label}: conflict recorded and downstream authority remains blocked.`, 10000);
      this.announceToViews(`${label}: conflict recorded; no canon unlock occurred.`);
    }
  }

  private async executeCandidateProposal(proposal: MutationProposal, beforeWrite?: () => void, expectedTargets?: Readonly<Record<string, string | null>>): Promise<void> {
    const capture = async (path: string): Promise<ReturnType<typeof buildTargetBaseline>> => {
      const target = this.app.vault.getAbstractFileByPath(path);
      if (target instanceof TFolder) return buildTargetBaseline(path, "folder", null, null, null);
      if (!(target instanceof TFile)) return buildTargetBaseline(path, "missing", null, null, null);
      const contents = await this.app.vault.read(target);
      return buildTargetBaseline(path, "file", contents, target.stat.mtime, target.stat.size);
    };
    const [targetBaselines, evidenceBaselines] = await Promise.all([
      Promise.all(proposal.operations.map((operation) => capture(operation.path))),
      Promise.all((proposal.evidenceSources ?? []).map((source) => capture(source.path)))
    ]);
    for (const [path, hash] of Object.entries(expectedTargets ?? {})) {
      const baseline = targetBaselines.find((entry) => entry.path === path);
      if (!baseline || baseline.contentHash !== hash || baseline.kind !== (hash === null ? "missing" : "file")) throw new Error(`Target changed after workflow review: ${path}`);
    }
    const reviewed: ReviewedMutationProposal = { ...proposal, targetBaselines, evidenceBaselines };
    validateReviewedProposal(reviewed);
    await this.executeReviewedProposal(reviewed, beforeWrite);
    if (this.unloading) throw new Error("The plugin unloaded before workflow completion.");
  }

  private requireActiveSession(): { roomPath: string; displayName: string } {
    const active = this.activeSession();
    if (!active) throw new Error("Select an explicit active session room first.");
    return active;
  }

  private reviewProposal(proposal: MutationProposal, beforeExecute?: () => Promise<void>, afterExecute?: () => Promise<void>, beforeWrite?: () => void): void {
    if (this.unloading) return;
    const focusOpener = this.modalChainOpener ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    let modal: ProposalReviewModal;
    modal = new ProposalReviewModal(
      this.app,
      proposal,
      async (reviewed) => {
        await beforeExecute?.();
        await this.executeReviewedProposal(reviewed, beforeWrite);
        if (this.unloading) return;
        await afterExecute?.();
      },
      () => this.pendingProposalModals.delete(modal),
      focusOpener
    );
    this.pendingProposalModals.add(modal);
    modal.open();
  }

  private captureScope(active: SessionRoomChoice | null): CaptureScope {
    const adapter = this.app.vault.adapter;
    if (!(adapter instanceof FileSystemAdapter)) throw new Error("Local capture recovery requires this vault's filesystem identity.");
    return { vault: sha256Hex(adapter.getBasePath()), roomPath: active?.roomPath ?? null, displayName: active?.displayName ?? null };
  }

  private assertCaptureScope(draft: CaptureDraft): void {
    if (this.unloading) throw new Error("The plugin unloaded; reopen the capture after enabling it.");
    const scope = this.captureScope(draft.kind === "quick" ? null : this.activeSession());
    const blocked = captureDraftBlock(draft, scope);
    if (blocked) throw new Error(blocked);
  }

  private async completeCapture(draft: CaptureDraft): Promise<void> {
    this.settings.captureDrafts = readCaptureDrafts(this.settings.captureDrafts).filter((entry) => entry.occurrenceId !== draft.occurrenceId);
    await this.saveSettings();
  }

  private async pinCaptureEvidence(draft: CaptureDraft, record: EvidenceRecord): Promise<void> {
    const drafts = readCaptureDrafts(this.settings.captureDrafts);
    const saved = drafts.find((entry) => entry.occurrenceId === draft.occurrenceId);
    if (!saved) throw new Error("The unfinished capture is no longer available. Reopen the capture form.");
    if (saved.evidenceFingerprint !== undefined && saved.evidenceFingerprint !== record.fingerprint) {
      throw new Error("The capture source or definition changed after the first attempt. Retry cannot change that occurrence; explicitly discard it before starting a new capture.");
    }
    this.settings.captureDrafts = storeCaptureDraft(drafts, { ...saved, evidenceFingerprint: record.fingerprint });
    await this.saveSettings();
  }

  private async reviewCaptureProposal(proposal: MutationProposal, draft: CaptureDraft): Promise<false> {
    this.assertCaptureScope(draft);
    const operation = proposal.operations[0];
    if (proposal.operations.length !== 1 || operation?.kind !== "append") throw new Error("Capture recovery expects one append-only candidate.");
    const target = this.fileAt(operation.path);
    const contents = target ? await this.app.vault.read(target) : "";
    if (contents.includes(proposal.id)) {
      if (contents.split(operation.contents).length !== 2 || contents.split(proposal.id).length !== operation.contents.split(proposal.id).length) throw new Error("Capture identity exists with different or repeated content. Inspect the existing append before retrying.");
      await this.recordTransaction(proposal, true);
      await this.completeCapture(draft);
      new Notice("This capture already exists with the exact submitted content; no duplicate append was made.");
      return false;
    }
    this.reviewProposal(proposal, async () => this.assertCaptureScope(draft), () => this.completeCapture(draft));
    return false;
  }

  private openCaptureWorkflow(
    kind: CaptureKind,
    active: SessionRoomChoice | null,
    heading: string,
    description: string,
    fields: readonly WorkflowField[],
    submitLabel: string,
    onSubmit: (values: WorkflowValues, draft: CaptureDraft) => Promise<void | false> | void,
    validateValues?: (values: WorkflowValues) => void
  ): void {
    if (this.openCaptureKinds.has(kind)) {
      new Notice("This capture form is already open. Finish or close it before opening another.");
      return;
    }
    const scope = this.captureScope(active);
    const existing = readCaptureDrafts(this.settings.captureDrafts).find((entry) => entry.kind === kind);
    const defaults = Object.fromEntries(fields.map((field) => [field.id, field.value ?? (field.type === "toggle" ? false : "")]));
    let draft = existing ?? newCaptureDraft(kind, scope, defaults);
    const hooks: WorkflowDraftHooks = {
      description: () => `${heading} · ${draft.scope.displayName ?? "Operations inbox"} · ${draft.scope.roomPath ?? "No session"}. Local unfinished input only; recovery never submits it.`,
      ...(existing ? { recovery: { values: existing.values, blockedReason: captureDraftBlock(existing, scope) ?? captureDraftFieldsBlock(existing, fields) } } : {}),
      frozen: () => draft.submittedAt !== null,
      onChange: async (values) => {
        draft = updateCaptureDraft(draft, values);
        this.settings.captureDrafts = storeCaptureDraft(readCaptureDrafts(this.settings.captureDrafts), draft);
        await this.saveSettings();
      },
      onDiscard: async () => {
        await this.completeCapture(draft);
        draft = newCaptureDraft(kind, scope, defaults);
      }
    };
    this.openCaptureKinds.add(kind);
    this.openWorkflowModal(
      heading, description, fields, submitLabel,
      async (values) => {
        draft = readCaptureDrafts(this.settings.captureDrafts).find((entry) => entry.occurrenceId === draft.occurrenceId) ?? draft;
        this.assertCaptureScope(draft);
        const fieldsBlocked = captureDraftFieldsBlock(draft, fields);
        if (fieldsBlocked) throw new Error(fieldsBlocked);
        validateValues?.(values);
        draft = updateCaptureDraft(draft, values, true);
        this.settings.captureDrafts = storeCaptureDraft(readCaptureDrafts(this.settings.captureDrafts), draft);
        await this.saveSettings();
        this.assertCaptureScope(draft);
        if (await onSubmit(values, draft) !== false) await this.completeCapture(draft);
      },
      hooks,
      () => this.openCaptureKinds.delete(kind)
    );
  }

  private openWorkflowModal(
    heading: string,
    description: string,
    fields: readonly WorkflowField[],
    submitLabel: string,
    onSubmit: (values: WorkflowValues) => Promise<void> | void,
    draft?: WorkflowDraftHooks,
    onDismiss?: () => void,
    errorNoticeMessage?: string,
    secondaryAction?: WorkflowSecondaryAction
  ): void {
    if (this.unloading) return;
    const focusOpener = this.modalChainOpener ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    const runInModalChain = async (action: () => Promise<void> | void): Promise<void> => {
      if (this.unloading) return;
      const priorOpener = this.modalChainOpener;
      this.modalChainOpener = focusOpener;
      try { await action(); } finally { this.modalChainOpener = priorOpener; }
    };
    let modal: WorkflowFormModal;
    modal = new WorkflowFormModal(
      this.app,
      heading,
      `${description} Target: ${this.executionTarget()}`,
      fields,
      submitLabel,
      (values) => runInModalChain(() => onSubmit(values)),
      () => { this.pendingWorkflowModals.delete(modal); onDismiss?.(); },
      focusOpener,
      draft,
      errorNoticeMessage,
      secondaryAction ? { label: secondaryAction.label, onSubmit: () => runInModalChain(secondaryAction.onSubmit) } : undefined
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

  private async executeReviewedProposal(proposal: ReviewedMutationProposal, beforeWrite?: () => void): Promise<void> {
    if (this.unloading) throw new Error("The plugin is unloading; transaction execution is blocked.");
    validateReviewedProposal(proposal);
    if (this.transactionInProgress) throw new Error("Another reviewed transaction is already in progress.");
    this.transactionInProgress = true;
    const createdFiles: Array<{ path: string; expected: string }> = [];
    const appends: Array<{ path: string; before: string; expected: string }> = [];
    try {
      if (this.settings.proposalReplayIds.includes(proposal.id)) {
        throw new Error(`Proposal ${proposal.id} has already executed or has an unsafe rollback state; create a new proposal to retry.`);
      }
      const plan = await Promise.all(proposal.operations.map(async (operation, index) => {
        this.preflightParentFolders(operation.path);
        const baseline = proposal.targetBaselines[index];
        if (!baseline) throw new Error(`Reviewed target baseline is missing: ${operation.path}`);
        const target = this.app.vault.getAbstractFileByPath(operation.path);
        const targetKind = target instanceof TFile ? "file" : target instanceof TFolder ? "folder" : "missing";
        const contents = target instanceof TFile ? await this.app.vault.read(target) : null;
        const mtime = target instanceof TFile ? target.stat.mtime : null;
        const size = target instanceof TFile ? target.stat.size : null;
        const differences = targetBaselineDifferences(baseline, targetKind, contents, mtime, size);
        if (differences.length > 0) {
          throw new Error(`Target changed after preview: ${operation.path} (${differences.join(", ")})`);
        }
        return { operation, baseline, mode: resolveOperationMode(operation, baseline.kind) };
      }));
      await this.assertEvidenceSourcesUnchanged(proposal);
      if (this.unloading) throw new Error("The plugin unloaded after transaction preflight.");
      for (const item of plan) {
        beforeWrite?.();
        if (this.unloading) throw new Error("The plugin unloaded before all reviewed operations completed.");
        await this.ensureParentFolders(item.operation.path);
        // Folder preparation can yield to a source edit after transaction preflight.
        await this.assertEvidenceSourcesUnchanged(proposal);
        if (this.unloading) throw new Error("The plugin unloaded before the next reviewed operation.");
        beforeWrite?.();
        if (item.mode === "create") {
          if (this.app.vault.getAbstractFileByPath(item.operation.path)) {
            throw new Error(`Reviewed create target changed after preflight: ${item.operation.path}`);
          }
          const contents =
            item.operation.kind === "append"
              ? `${item.operation.initialContents ?? ""}${item.operation.contents}`
              : item.operation.contents;
          await this.app.vault.create(item.operation.path, contents);
          createdFiles.push({ path: item.operation.path, expected: contents });
          continue;
        }
        const appendTarget = this.app.vault.getAbstractFileByPath(item.operation.path);
        if (!(appendTarget instanceof TFile) || item.operation.kind !== "append") {
          throw new Error(`Reviewed append target changed before execution: ${item.operation.path}`);
        }
        if (appendTarget.stat.mtime !== item.baseline.mtime || appendTarget.stat.size !== item.baseline.size) {
          throw new Error(`Reviewed append metadata changed before execution: ${item.operation.path}`);
        }
        let before: string | null = null;
        let expected: string | null = null;
        let baselineMatched = false;
        await this.app.vault.process(appendTarget, (current) => {
          if (this.unloading) return current;
          if (contentHash(current) !== item.baseline.contentHash) return current;
          baselineMatched = true;
          before = current;
          expected = `${current}${item.operation.contents}`;
          return expected;
        });
        if (!baselineMatched) {
          throw new Error(`Reviewed append content changed before atomic write: ${item.operation.path}`);
        }
        if (before === null || expected === null) {
          throw new Error(`Append baseline was not captured atomically: ${item.operation.path}`);
        }
        appends.push({ path: item.operation.path, before, expected });
      }
      if (this.unloading) throw new Error("The plugin unloaded before the transaction receipt was recorded.");
      await this.recordTransaction(proposal, true);
      if (this.unloading) return;
      new Notice(`${proposal.title}: applied ${plan.length} reviewed operation(s).`, 7000);
      this.announceToViews(
        `${proposal.title}: applied ${plan.length} reviewed operation(s); transaction ${proposal.id} recorded.`
      );
    } catch (error) {
      const rollbackErrors = await this.rollbackProposal(createdFiles, appends);
      try {
        await this.recordTransaction(proposal, false, rollbackErrors.length > 0);
      } catch (receiptError) {
        rollbackErrors.push(
          `transaction receipt could not be saved: ${receiptError instanceof Error ? receiptError.message : String(receiptError)}`
        );
      }
      const message = error instanceof Error ? error.message : String(error);
      const detail = rollbackErrors.length > 0 ? ` Rollback attention: ${rollbackErrors.join("; ")}` : " Rollback completed.";
      this.announceToViews(`${proposal.title} failed.${detail}`);
      throw new Error(`${message}.${detail}`);
    } finally {
      this.transactionInProgress = false;
      if (!this.unloading) await this.refreshViews();
    }
  }

  private async assertEvidenceSourcesUnchanged(proposal: ReviewedMutationProposal): Promise<void> {
    for (const baseline of proposal.evidenceBaselines ?? []) {
      const source = this.app.vault.getAbstractFileByPath(baseline.path);
      if (!(source instanceof TFile)) throw new Error(`Reviewed evidence source is no longer a file: ${baseline.path}`);
      const contents = await this.app.vault.read(source);
      const differences = targetBaselineDifferences(baseline, "file", contents, source.stat.mtime, source.stat.size);
      if (differences.length > 0) {
        throw new Error(`Evidence source changed after preview: ${baseline.path} (${differences.join(", ")})`);
      }
    }
  }

  private preflightParentFolders(filePath: string): void {
    const segments = normalizeVaultPath(filePath).split("/").slice(0, -1);
    let current = "";
    for (const segment of segments) {
      current = current ? `${current}/${segment}` : segment;
      if (this.app.vault.getAbstractFileByPath(current) instanceof TFile) {
        throw new Error(`A file blocks required folder: ${current}`);
      }
    }
  }

  private async ensureParentFolders(filePath: string): Promise<void> {
    const segments = normalizeVaultPath(filePath).split("/").slice(0, -1);
    let current = "";
    for (const segment of segments) {
      if (this.unloading) throw new Error("The plugin unloaded during folder preparation.");
      current = current ? `${current}/${segment}` : segment;
      const existing = this.app.vault.getAbstractFileByPath(current);
      if (existing instanceof TFile) throw new Error(`A file blocks required folder: ${current}`);
      if (existing instanceof TFolder) continue;
      await this.app.vault.createFolder(current);
    }
  }

  private async rollbackProposal(
    createdFiles: readonly { path: string; expected: string }[],
    appends: readonly { path: string; before: string; expected: string }[]
  ): Promise<string[]> {
    const errors: string[] = [];
    for (const append of [...appends].reverse()) {
      const file = this.fileAt(append.path);
      if (!file) {
        errors.push(`append target disappeared: ${append.path}`);
        continue;
      }
      try {
        let restored = false;
        await this.app.vault.process(file, (current) => {
          if (!contentMatchesExpected(current, append.expected)) return current;
          restored = true;
          return append.before;
        });
        if (!restored) {
          errors.push(`append target changed after write; left intact: ${append.path}`);
        }
      } catch (error) {
        errors.push(`${append.path}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    for (const created of [...createdFiles].reverse()) {
      const file = this.fileAt(created.path);
      if (!file) continue;
      try {
        let unchanged = false;
        await this.app.vault.process(file, (current) => {
          unchanged = contentMatchesExpected(current, created.expected);
          return current;
        });
        if (!unchanged) {
          errors.push(`created target changed after write; left intact: ${created.path}`);
          continue;
        }
        const verifiedMtime = file.stat.mtime;
        const verifiedSize = file.stat.size;
        const currentTarget = this.app.vault.getAbstractFileByPath(created.path);
        if (currentTarget !== file || file.stat.mtime !== verifiedMtime || file.stat.size !== verifiedSize) {
          errors.push(`created target identity changed before trash; left intact: ${created.path}`);
          continue;
        }
        await this.app.fileManager.trashFile(file);
      } catch (error) {
        errors.push(`${created.path}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return errors;
  }

  private async recordTransaction(proposal: MutationProposal, ok: boolean, lockReplay = false): Promise<void> {
    const record: TransactionRecord = {
      id: proposal.id,
      title: proposal.title,
      ok,
      timestamp: new Date().toISOString(),
      operationCount: proposal.operations.length,
      summary: proposal.summary
    };
    this.settings.recentTransactions = [
      record,
      ...this.settings.recentTransactions.filter((candidate) => candidate.id !== proposal.id)
    ].slice(0, 12);
    if (ok || lockReplay) {
      this.settings.proposalReplayIds = [
        proposal.id,
        ...this.settings.proposalReplayIds.filter((candidate) => candidate !== proposal.id)
      ].slice(0, 256);
    }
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
      if (this.unloading) return;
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
      if (this.unloading) return;
      new Notice(`${action.title} failed: ${message}`, 12000);
    } finally {
      this.runningActions.delete(action.id);
      if (!this.unloading) await this.refreshViews();
    }
  }

  private invokeControlWrapper(scriptId: string): Promise<ControlResult> {
    if (this.unloading) return Promise.reject(new Error("The plugin unloaded before the action started."));
    const adapter = this.app.vault.adapter;
    if (!(adapter instanceof FileSystemAdapter)) return Promise.reject(new Error("Local filesystem access is unavailable."));
    const root = adapter.getBasePath();
    const scriptPath = `${root}/${VAULT_PATHS.controlWrapper}`;

    return new Promise((resolve, reject) => {
      let child: ChildProcess;
      child = execFile(
        selectedPythonExecutable(this.settings.pythonExecutable),
        [
          scriptPath,
          "run",
          scriptId,
          "--expect-vault",
          root,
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
    if (this.unloading || !this.statusButton) return;
    const live = await this.readLiveState();
    if (this.unloading) return;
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
