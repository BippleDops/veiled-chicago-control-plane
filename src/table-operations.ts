export const TABLE_LIFECYCLE_PHASES = [
  "idle",
  "selected",
  "preflight",
  "ready",
  "live",
  "paused",
  "closeout",
  "reviewed",
  "closed"
] as const;

export type TableLifecyclePhase = (typeof TABLE_LIFECYCLE_PHASES)[number];

export const TABLE_ENTITY_TYPES = [
  "npc",
  "location",
  "map",
  "encounter",
  "handout",
  "lead",
  "faction",
  "ruling",
  "other"
] as const;

export type TableEntityType = (typeof TABLE_ENTITY_TYPES)[number];

export const OPTIONAL_TABLE_CAPABILITIES = [
  "map-viewer",
  "encounter-tracker",
  "dice-roller",
  "audio-queue",
  "player-handoff"
] as const;

export type OptionalTableCapability = (typeof OPTIONAL_TABLE_CAPABILITIES)[number];

export interface OptionalCapabilityState {
  enabled: boolean;
  availability: "available" | "unavailable";
  diagnostic?: string;
}

export interface CurrentTableEntity {
  type: TableEntityType;
  path: string;
  /** Only reviewed handouts may cross the player boundary. */
  reviewState?: "reviewed" | "unreviewed" | "stale";
}

export interface TableOperationContext {
  phase: TableLifecyclePhase;
  activeSessionId: string | null;
  activeRoomPath: string | null;
  currentEntity: CurrentTableEntity | null;
  capabilities: Partial<Readonly<Record<OptionalTableCapability, OptionalCapabilityState>>>;
}

export const TABLE_ACTION_IDS = [
  "capture-table-fact",
  "open-npc",
  "open-location",
  "open-map",
  "inspect-encounter",
  "start-encounter",
  "roll",
  "queue-audio",
  "reveal-reviewed-handout",
  "inspect-current-leads",
  "record-condition",
  "record-damage",
  "record-custody",
  "add-unresolved-question",
  "report-integration-failure"
] as const;

export type TableActionId = (typeof TABLE_ACTION_IDS)[number];
export type TableActionState = "available" | "degraded" | "blocked";
export type TableExecutionMode = "direct" | "explicit-fallback" | "none";
export type ReceiptExpectation = "exactly-one" | "none";

export interface TableActionDefinition {
  id: TableActionId;
  title: string;
  keyboardLabel: string;
  description: string;
  mutates: boolean;
  receiptExpectation: ReceiptExpectation;
  optionalCapability?: OptionalTableCapability;
}

export interface TableActionStep {
  id: string;
  label: string;
  targetPath?: string;
}

export interface TableActionPlan extends TableActionDefinition {
  state: TableActionState;
  executionMode: TableExecutionMode;
  reason: string;
  score: number;
  deliberateInteractions: 1 | 2;
  steps: readonly TableActionStep[];
}

export const TABLE_ACTION_DEFINITIONS: readonly TableActionDefinition[] = [
  {
    id: "capture-table-fact",
    title: "Capture Table Fact",
    keyboardLabel: "Table: Capture fact",
    description: "Capture an observed fact as evidence without changing canon.",
    mutates: true,
    receiptExpectation: "exactly-one"
  },
  {
    id: "open-npc",
    title: "Open NPC",
    keyboardLabel: "Table: Open NPC",
    description: "Open the explicit current NPC or choose one in the entity navigator.",
    mutates: false,
    receiptExpectation: "none"
  },
  {
    id: "open-location",
    title: "Open Location",
    keyboardLabel: "Table: Open location",
    description: "Open the explicit current location or choose one in the entity navigator.",
    mutates: false,
    receiptExpectation: "none"
  },
  {
    id: "open-map",
    title: "Open Map",
    keyboardLabel: "Table: Open map",
    description: "Open an explicit map, with a visible native-note fallback when the map viewer is unavailable.",
    mutates: false,
    receiptExpectation: "none",
    optionalCapability: "map-viewer"
  },
  {
    id: "inspect-encounter",
    title: "Inspect Encounter",
    keyboardLabel: "Table: Inspect encounter",
    description: "Inspect an explicit encounter without starting or changing it.",
    mutates: false,
    receiptExpectation: "none",
    optionalCapability: "encounter-tracker"
  },
  {
    id: "start-encounter",
    title: "Start Encounter",
    keyboardLabel: "Table: Start encounter",
    description: "Start an explicitly selected encounter in the active session.",
    mutates: true,
    receiptExpectation: "exactly-one",
    optionalCapability: "encounter-tracker"
  },
  {
    id: "roll",
    title: "Roll",
    keyboardLabel: "Table: Roll dice",
    description: "Open the dice route and execute a player-visible roll.",
    mutates: false,
    receiptExpectation: "none",
    optionalCapability: "dice-roller"
  },
  {
    id: "queue-audio",
    title: "Queue Audio",
    keyboardLabel: "Table: Queue audio",
    description: "Choose and queue an allowlisted audio cue for the active room.",
    mutates: true,
    receiptExpectation: "exactly-one",
    optionalCapability: "audio-queue"
  },
  {
    id: "reveal-reviewed-handout",
    title: "Reveal Reviewed Handout",
    keyboardLabel: "Table: Reveal reviewed handout",
    description: "Reveal only a handout whose review state is current and approved.",
    mutates: true,
    receiptExpectation: "exactly-one",
    optionalCapability: "player-handoff"
  },
  {
    id: "inspect-current-leads",
    title: "Inspect Current Leads",
    keyboardLabel: "Table: Inspect current leads",
    description: "Open the authoritative current-leads surface without choosing campaign direction.",
    mutates: false,
    receiptExpectation: "none"
  },
  {
    id: "record-condition",
    title: "Record Condition",
    keyboardLabel: "Table: Record condition",
    description: "Record a condition against an explicitly selected subject in the active session.",
    mutates: true,
    receiptExpectation: "exactly-one"
  },
  {
    id: "record-damage",
    title: "Record Damage",
    keyboardLabel: "Table: Record damage",
    description: "Record damage against an explicitly selected subject in the active session.",
    mutates: true,
    receiptExpectation: "exactly-one"
  },
  {
    id: "record-custody",
    title: "Record Custody",
    keyboardLabel: "Table: Record custody",
    description: "Record custody without inferring ownership, intent, or consequences.",
    mutates: true,
    receiptExpectation: "exactly-one"
  },
  {
    id: "add-unresolved-question",
    title: "Add Unresolved Question",
    keyboardLabel: "Table: Add unresolved question",
    description: "Capture an unresolved question for review without filling in an answer.",
    mutates: true,
    receiptExpectation: "exactly-one"
  },
  {
    id: "report-integration-failure",
    title: "Report Integration Failure",
    keyboardLabel: "Table: Report integration failure",
    description: "Record a visible diagnostic when an optional integration does not complete its action.",
    mutates: true,
    receiptExpectation: "exactly-one"
  }
] as const;

const MUTATION_PHASES: Readonly<Record<TableActionId, readonly TableLifecyclePhase[] | null>> = {
  "capture-table-fact": ["live", "paused"],
  "open-npc": null,
  "open-location": null,
  "open-map": null,
  "inspect-encounter": null,
  "start-encounter": ["ready", "live"],
  roll: ["ready", "live", "paused"],
  "queue-audio": ["live"],
  "reveal-reviewed-handout": ["live"],
  "inspect-current-leads": null,
  "record-condition": ["live", "paused"],
  "record-damage": ["live", "paused"],
  "record-custody": ["live", "paused", "closeout"],
  "add-unresolved-question": ["selected", "preflight", "ready", "live", "paused", "closeout"],
  "report-integration-failure": null
};

const SESSION_BOUND_ACTIONS = new Set<TableActionId>([
  "capture-table-fact",
  "start-encounter",
  "queue-audio",
  "reveal-reviewed-handout",
  "record-condition",
  "record-damage",
  "record-custody",
  "add-unresolved-question"
]);

const BASE_SCORE: Readonly<Record<TableActionId, number>> = {
  "capture-table-fact": 70,
  "open-npc": 50,
  "open-location": 50,
  "open-map": 48,
  "inspect-encounter": 55,
  "start-encounter": 60,
  roll: 46,
  "queue-audio": 42,
  "reveal-reviewed-handout": 40,
  "inspect-current-leads": 52,
  "record-condition": 45,
  "record-damage": 45,
  "record-custody": 45,
  "add-unresolved-question": 60,
  "report-integration-failure": 10
};

const PHASE_BOOSTS: Readonly<Partial<Record<TableLifecyclePhase, Partial<Record<TableActionId, number>>>>> = {
  selected: { "inspect-current-leads": 25, "add-unresolved-question": 15 },
  preflight: { "open-npc": 25, "open-location": 25, "open-map": 25, "inspect-current-leads": 20 },
  ready: { "open-map": 20, "inspect-encounter": 25, "start-encounter": 30, roll: 15 },
  live: {
    "capture-table-fact": 35,
    "inspect-encounter": 20,
    "start-encounter": 30,
    roll: 25,
    "queue-audio": 20,
    "reveal-reviewed-handout": 20,
    "record-condition": 30,
    "record-damage": 30,
    "record-custody": 20,
    "add-unresolved-question": 30
  },
  paused: {
    "capture-table-fact": 20,
    "inspect-current-leads": 25,
    "record-condition": 20,
    "record-damage": 20,
    "record-custody": 20,
    "add-unresolved-question": 30
  },
  closeout: { "inspect-current-leads": 20, "record-custody": 20, "add-unresolved-question": 35 }
};

const ENTITY_ACTIONS: Readonly<Partial<Record<TableEntityType, readonly TableActionId[]>>> = {
  npc: ["open-npc", "record-condition", "record-damage", "record-custody"],
  location: ["open-location", "open-map", "record-custody"],
  map: ["open-map", "open-location"],
  encounter: ["inspect-encounter", "start-encounter", "record-condition", "record-damage"],
  handout: ["reveal-reviewed-handout"],
  lead: ["inspect-current-leads"],
  faction: ["inspect-current-leads"],
  ruling: ["capture-table-fact"]
};

const CAPABILITY_LABELS: Readonly<Record<OptionalTableCapability, string>> = {
  "map-viewer": "Map viewer",
  "encounter-tracker": "Encounter tracker",
  "dice-roller": "Dice roller",
  "audio-queue": "Audio queue",
  "player-handoff": "Player handoff"
};

const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/;

function isSafeText(value: string | null, maximumLength = 512): value is string {
  return typeof value === "string" && value.trim() === value && value.length > 0 && value.length <= maximumLength && !CONTROL_CHARACTER_PATTERN.test(value);
}

function isSafeVaultPath(value: string | null): value is string {
  if (!isSafeText(value, 1024) || value.startsWith("/") || value.includes("\\")) return false;
  const segments = value.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) return false;
  return ["1-Campaign", "2-World", "3-Library", "9-System"].includes(segments[0] ?? "");
}

function isValidSessionRoom(value: string | null): value is string {
  if (!isSafeVaultPath(value) || !value.startsWith("1-Campaign/Sessions/")) return false;
  const lowered = value.toLowerCase();
  return !lowered.includes("/_future-planning/") && !lowered.endsWith("/future sessions");
}

function directEntity(context: TableOperationContext, type: TableEntityType): CurrentTableEntity | null {
  const entity = context.currentEntity;
  return entity?.type === type && isSafeVaultPath(entity.path) ? entity : null;
}

function twoStep(openId: string, openLabel: string, chooseId: string, chooseLabel: string): readonly TableActionStep[] {
  return [
    { id: openId, label: openLabel },
    { id: chooseId, label: chooseLabel }
  ];
}

function buildSteps(actionId: TableActionId, context: TableOperationContext, fallback: boolean): readonly TableActionStep[] {
  const npc = directEntity(context, "npc");
  const location = directEntity(context, "location");
  const map = directEntity(context, "map");
  const encounter = directEntity(context, "encounter");
  const handout = directEntity(context, "handout");

  switch (actionId) {
    case "capture-table-fact":
      return twoStep("open-fact-form", "Open fact capture", "submit-fact", "Submit evidence record");
    case "open-npc":
      return npc
        ? [{ id: "open-current-npc", label: "Open current NPC", targetPath: npc.path }]
        : twoStep("open-entity-navigator", "Open entity navigator", "choose-npc", "Choose an NPC");
    case "open-location":
      return location
        ? [{ id: "open-current-location", label: "Open current location", targetPath: location.path }]
        : twoStep("open-entity-navigator", "Open entity navigator", "choose-location", "Choose a location");
    case "open-map":
      if (fallback) {
        return map
          ? [{ id: "open-map-note", label: "Open map note without viewer", targetPath: map.path }]
          : twoStep("open-map-registry", "Open map registry without viewer", "choose-map-note", "Choose a map note");
      }
      return map
        ? [{ id: "open-current-map", label: "Open current map", targetPath: map.path }]
        : twoStep("open-map-registry", "Open map registry", "choose-map", "Choose a map");
    case "inspect-encounter":
      if (fallback) {
        return encounter
          ? [{ id: "open-encounter-note", label: "Open encounter note without tracker", targetPath: encounter.path }]
          : twoStep("open-combat-dashboard", "Open combat dashboard without tracker", "choose-encounter-note", "Choose an encounter note");
      }
      return encounter
        ? [{ id: "inspect-current-encounter", label: "Inspect current encounter", targetPath: encounter.path }]
        : twoStep("open-combat-dashboard", "Open combat dashboard", "choose-encounter", "Choose an encounter");
    case "start-encounter":
      return encounter
        ? [{ id: "start-current-encounter", label: "Start current encounter", targetPath: encounter.path }]
        : twoStep("choose-encounter", "Choose an encounter", "confirm-start-encounter", "Confirm encounter start");
    case "roll":
      return twoStep("open-dice-tray", "Open dice tray", "execute-roll", "Execute roll");
    case "queue-audio":
      return twoStep("choose-audio-cue", "Choose allowlisted audio cue", "confirm-audio-queue", "Queue cue");
    case "reveal-reviewed-handout":
      return handout?.reviewState === "reviewed"
        ? [{ id: "confirm-handout-reveal", label: "Confirm reviewed handout reveal", targetPath: handout.path }]
        : twoStep("open-reviewed-handout-picker", "Open reviewed handout picker", "choose-and-reveal-handout", "Choose and reveal reviewed handout");
    case "inspect-current-leads":
      return [{ id: "open-current-leads", label: "Open current leads" }];
    case "record-condition":
      return twoStep("open-condition-form", "Open condition form", "submit-condition", "Record condition");
    case "record-damage":
      return twoStep("open-damage-form", "Open damage form", "submit-damage", "Record damage");
    case "record-custody":
      return twoStep("open-custody-form", "Open custody form", "submit-custody", "Record custody");
    case "add-unresolved-question":
      return twoStep("open-question-form", "Open unresolved-question form", "submit-question", "Record unresolved question");
    case "report-integration-failure":
      return twoStep("open-integration-report", "Open integration failure report", "submit-integration-report", "Record diagnostic receipt");
  }
}

function phaseBlockReason(action: TableActionDefinition, phase: TableLifecyclePhase): string | null {
  const allowed = MUTATION_PHASES[action.id];
  if (allowed === null || allowed.includes(phase)) return null;
  if (phase === "paused" && action.id === "start-encounter") {
    return "Resume the active session before starting an encounter.";
  }
  return `${action.title} is unavailable during the ${phase} lifecycle phase; move the session to an allowed phase first.`;
}

function sessionBlockReason(context: TableOperationContext): string | null {
  if (!isSafeText(context.activeSessionId, 192)) {
    return "Set an explicit active session before using this session-bound action.";
  }
  if (!isValidSessionRoom(context.activeRoomPath)) {
    return "Set Active Session Room to a valid path below 1-Campaign/Sessions before using this action.";
  }
  return null;
}

interface GateResult {
  state: TableActionState;
  executionMode: TableExecutionMode;
  reason: string;
  fallback: boolean;
}

function capabilityGate(action: TableActionDefinition, context: TableOperationContext): GateResult | null {
  const capabilityId = action.optionalCapability;
  if (!capabilityId) return null;
  const label = CAPABILITY_LABELS[capabilityId];
  const capability = context.capabilities[capabilityId];
  if (!capability) {
    return {
      state: "blocked",
      executionMode: "none",
      reason: `${label} has no health record. Run Operations Health and explicitly enable or disable the capability.`,
      fallback: false
    };
  }
  if (!capability.enabled) {
    return {
      state: "blocked",
      executionMode: "none",
      reason: `${label} is disabled in Control Plane settings. Enable it explicitly before using this route.`,
      fallback: false
    };
  }
  if (capability.availability === "available") return null;

  const diagnostic = isSafeText(capability.diagnostic ?? null, 512)
    ? ` ${capability.diagnostic}`
    : " No integration diagnostic was provided.";
  if (action.id === "open-map" || action.id === "inspect-encounter") {
    return {
      state: "degraded",
      executionMode: "explicit-fallback",
      reason: `${label} is unavailable.${diagnostic} This route will visibly use the native note fallback.`,
      fallback: true
    };
  }
  return {
    state: "blocked",
    executionMode: "none",
    reason: `${label} is unavailable.${diagnostic} Run Operations Health or report the integration failure; no success will be recorded.`,
    fallback: false
  };
}

function reviewBlockReason(action: TableActionDefinition, context: TableOperationContext): string | null {
  if (action.id !== "reveal-reviewed-handout") return null;
  const handout = directEntity(context, "handout");
  if (!handout || handout.reviewState === "reviewed") return null;
  return handout.reviewState === "stale"
    ? "The current handout review is stale. Re-review it before revealing anything to players."
    : "The current handout is not reviewed. Approve a player-safe handout before revealing it.";
}

function availabilityFor(action: TableActionDefinition, context: TableOperationContext): GateResult {
  const phaseReason = phaseBlockReason(action, context.phase);
  if (phaseReason) {
    return { state: "blocked", executionMode: "none", reason: phaseReason, fallback: false };
  }
  if (SESSION_BOUND_ACTIONS.has(action.id)) {
    const sessionReason = sessionBlockReason(context);
    if (sessionReason) {
      return { state: "blocked", executionMode: "none", reason: sessionReason, fallback: false };
    }
  }
  const reviewReason = reviewBlockReason(action, context);
  if (reviewReason) {
    return { state: "blocked", executionMode: "none", reason: reviewReason, fallback: false };
  }
  const capability = capabilityGate(action, context);
  if (capability) return capability;
  return {
    state: "available",
    executionMode: "direct",
    reason: "The route is available for the explicit current context.",
    fallback: false
  };
}

function entityBoost(actionId: TableActionId, context: TableOperationContext): number {
  const entity = context.currentEntity;
  if (!entity || !isSafeVaultPath(entity.path)) return 0;
  return ENTITY_ACTIONS[entity.type]?.includes(actionId) ? 60 : 0;
}

function contextIssueBoost(actionId: TableActionId, context: TableOperationContext): number {
  if (actionId !== "report-integration-failure") return 0;
  const missingRoom = !isSafeText(context.activeSessionId, 192) || !isValidSessionRoom(context.activeRoomPath);
  const integrationIssue = OPTIONAL_TABLE_CAPABILITIES.some((id) => {
    const capability = context.capabilities[id];
    return capability?.enabled === true && capability.availability === "unavailable";
  });
  return missingRoom || integrationIssue ? 70 : 0;
}

function scoreFor(action: TableActionDefinition, context: TableOperationContext, state: TableActionState): number {
  const phaseBoost = PHASE_BOOSTS[context.phase]?.[action.id] ?? 0;
  const stateAdjustment = state === "blocked" ? -80 : state === "degraded" ? -15 : 0;
  return BASE_SCORE[action.id] + phaseBoost + entityBoost(action.id, context) + contextIssueBoost(action.id, context) + stateAdjustment;
}

function comparePlan(left: TableActionPlan, right: TableActionPlan): number {
  if (left.score !== right.score) return right.score - left.score;
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

/**
 * Produces a deterministic, context-sensitive route list. It never reads note
 * contents, chooses a lead, or turns a degraded/blocked integration into a
 * success. Every executable route contains at most two deliberate steps.
 */
export function rankTableOperations(context: TableOperationContext): readonly TableActionPlan[] {
  return TABLE_ACTION_DEFINITIONS.map((action) => {
    const gate = availabilityFor(action, context);
    const steps = buildSteps(action.id, context, gate.fallback);
    if (steps.length < 1 || steps.length > 2) {
      throw new Error(`${action.id} must have a one- or two-interaction route.`);
    }
    if (steps.some((step) => !isSafeText(step.id, 192) || !isSafeText(step.label, 256))) {
      throw new Error(`${action.id} contains an inaccessible or malformed route step.`);
    }
    return {
      ...action,
      state: gate.state,
      executionMode: gate.executionMode,
      reason: gate.reason,
      score: scoreFor(action, context, gate.state),
      deliberateInteractions: steps.length as 1 | 2,
      steps
    };
  }).sort(comparePlan);
}

export function validateTableActionDefinitions(
  definitions: readonly TableActionDefinition[] = TABLE_ACTION_DEFINITIONS
): void {
  if (definitions.length !== TABLE_ACTION_IDS.length) {
    throw new Error("Table action definitions must cover every table action ID exactly once.");
  }
  const ids = new Set<string>();
  const keyboardLabels = new Set<string>();
  for (const action of definitions) {
    if (!TABLE_ACTION_IDS.includes(action.id)) throw new Error(`Unknown table action ID: ${action.id}.`);
    if (ids.has(action.id)) throw new Error(`Duplicate table action ID: ${action.id}.`);
    if (!isSafeText(action.title, 128) || !isSafeText(action.keyboardLabel, 128) || !isSafeText(action.description, 512)) {
      throw new Error(`${action.id} must have non-empty, keyboard-readable labels and description.`);
    }
    if (keyboardLabels.has(action.keyboardLabel)) {
      throw new Error(`Duplicate keyboard label: ${action.keyboardLabel}.`);
    }
    if (action.mutates !== (action.receiptExpectation === "exactly-one")) {
      throw new Error(`${action.id} has an inconsistent mutation receipt policy.`);
    }
    ids.add(action.id);
    keyboardLabels.add(action.keyboardLabel);
  }
}

export type TableOperationOutcome = "mutation-applied" | "read-completed" | "no-op" | "blocked";

export interface ReceiptCardinalityInput {
  outcome: TableOperationOutcome;
  receiptIds: readonly string[];
}

/**
 * Mutations must emit one and only one receipt. Reads, no-ops, and blocked
 * actions must emit none; duplicate IDs fail before cardinality is evaluated.
 */
export function assertReceiptCardinality(input: ReceiptCardinalityInput): void {
  const seen = new Set<string>();
  for (const receiptId of input.receiptIds) {
    if (!isSafeText(receiptId, 192)) throw new Error("Receipt IDs must be non-empty stable identifiers.");
    if (seen.has(receiptId)) throw new Error(`Duplicate receipt ID: ${receiptId}.`);
    seen.add(receiptId);
  }
  const expected = input.outcome === "mutation-applied" ? 1 : 0;
  if (input.receiptIds.length !== expected) {
    throw new Error(
      input.outcome === "mutation-applied"
        ? `A successful mutation must emit exactly one receipt; received ${input.receiptIds.length}.`
        : `${input.outcome} must emit zero receipts; received ${input.receiptIds.length}.`
    );
  }
}

export interface TableLatencySummary {
  sampleCount: number;
  p50Ms: number;
  p95Ms: number;
}

function nearestRank(sortedSamples: readonly number[], percentile: number): number {
  const index = Math.max(0, Math.ceil(percentile * sortedSamples.length) - 1);
  const sample = sortedSamples[index];
  if (sample === undefined) throw new Error("Latency percentile requires at least one sample.");
  return sample;
}

export function summarizeTableLatency(samplesMs: readonly number[]): TableLatencySummary {
  if (samplesMs.length === 0) throw new Error("Latency summary requires at least one sample.");
  if (samplesMs.some((sample) => !Number.isFinite(sample) || sample < 0)) {
    throw new Error("Latency samples must be finite, non-negative milliseconds.");
  }
  const sorted = [...samplesMs].sort((left, right) => left - right);
  return {
    sampleCount: sorted.length,
    p50Ms: nearestRank(sorted, 0.5),
    p95Ms: nearestRank(sorted, 0.95)
  };
}

validateTableActionDefinitions();
