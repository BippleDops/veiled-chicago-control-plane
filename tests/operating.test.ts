import assert from "node:assert/strict";

import {
  buildDeclarationProposal,
  buildDeclarationSelectionProposal,
  buildEventProposal,
  buildManagedNoteProposal,
  buildSupportingTextProposal,
  buildCaptureCorrectionProposal,
  buildCandidateSupersessionProposal,
  validateSupportingTextSelection,
  buildRunProposal as buildRunProposalRaw,
  buildSessionRoomProposal,
  buildTargetBaseline,
  buildTranscriptionRequestProposal,
  collectRunSelectionEvidence,
  contentHash,
  contentMatchesExpected,
  CONTEXT_PROFILES,
  DM_LIVE_HANDOFF_DEPLOYMENT_MODE,
  isProtectedCanonPath,
  normalizeSessionDisplayName,
  normalizeSessionRoomPath,
  normalizeVaultPath,
  operationTargetPrecondition,
  parseExplicitNextSession,
  parsePlayerDeclarations,
  resolveOperationMode,
  targetMatchesBaseline,
  targetBaselineDifferences,
  validateControlResult,
  validateManagedWritePath,
  validateProposal,
  validateReviewedProposal
} from "../src/operating";
import { MANAGED_NOTE_ROOTS, VAULT_PATHS } from "../src/paths";
import { CONTROL_ACTIONS } from "../src/actions";

function expectThrow(callback: () => unknown, message: RegExp): void {
  assert.throws(callback, message);
}

function declarationBlock(
  id: string,
  disposition: "accepted" | "combined" | "delegated" | "deferred" | "player-named" = "accepted",
  wording = `The table chooses ${id}.`,
  speaker = "The table"
): string {
  return (
    `<!-- vcg:declaration ${id} -->\n` +
    `- **Speaker / owner:** ${speaker}\n` +
    `- **Verbatim wording:** ${wording}\n` +
    `- **Disposition:** ${disposition}\n` +
    `- **Status:** confirmed player input; not itself a played outcome`
  );
}

const defaultCurrentStateSource =
  '---\nlast_played_record: "[[1-Campaign/Sessions/Session 8/Session 8 Journal.md|Session 8]]"\ndeployment_mode: player-selected\n---\n';
const defaultCurrentStateEvidence = { sourcePath: VAULT_PATHS.currentState, contents: defaultCurrentStateSource };
type RunProposalInput = Parameters<typeof buildRunProposalRaw>[0];
type TestRunProposalInput = Omit<RunProposalInput, "currentStateEvidence"> & {
  currentStateEvidence?: RunProposalInput["currentStateEvidence"];
  latestPlayedLabel?: string;
};

function buildRunProposal(input: TestRunProposalInput): ReturnType<typeof buildRunProposalRaw> {
  const { latestPlayedLabel: _legacyTestLabel, currentStateEvidence = defaultCurrentStateEvidence, ...proposal } = input;
  return buildRunProposalRaw({ ...proposal, currentStateEvidence });
}

assert.equal(normalizeVaultPath("1-Campaign//DM/Operations Inbox/"), "1-Campaign/DM/Operations Inbox");
expectThrow(() => normalizeVaultPath("../outside"), /parent-directory/);
expectThrow(() => normalizeVaultPath(".obsidian/plugins/x"), /cannot write inside/);
expectThrow(() => normalizeVaultPath(".ObSiDiAn/plugins/x"), /cannot write inside/);
expectThrow(() => normalizeVaultPath("1-Campaign/.ObSiDiAn/x.md"), /cannot write inside/);
assert.equal(validateManagedWritePath("9-System/Docs/test.MD"), "9-System/Docs/test.MD");
expectThrow(() => validateManagedWritePath("0-Inbox/test.md"), /four managed roots|must remain below/);
expectThrow(() => validateManagedWritePath("1-Campaign/DM/test.json"), /allowlisted file extension/);
assert.equal(normalizeSessionRoomPath("1-Campaign/Sessions/Session 9"), "1-Campaign/Sessions/Session 9");
expectThrow(() => normalizeSessionRoomPath("1-Session Journals/Session 9"), /must live below/);
expectThrow(
  () => normalizeSessionRoomPath("1-Campaign/Sessions/_future-planning/Session 12"),
  /future-planning/
);
expectThrow(() => normalizeSessionRoomPath("1-Campaign/Sessions/Future Sessions"), /aggregate Future Sessions/);
assert.equal(normalizeSessionDisplayName("1-Campaign/Sessions/Session 9", "Session 9"), "Session 9");
expectThrow(
  () => normalizeSessionDisplayName("1-Campaign/Sessions/Session 9", "../Session 9"),
  /safe filename stem/
);
expectThrow(
  () => normalizeSessionDisplayName("1-Campaign/Sessions/Session 9", "Other room"),
  /match the selected folder name/
);
assert.equal(parseExplicitNextSession(null), null);
assert.equal(parseExplicitNextSession(9), 9);
assert.equal(parseExplicitNextSession("9"), null);

assert.equal(isProtectedCanonPath(VAULT_PATHS.currentState), true);
assert.equal(isProtectedCanonPath(VAULT_PATHS.currentState.toUpperCase()), true);
expectThrow(
  () =>
    validateProposal({
      id: "test",
      title: "Unsafe",
      summary: "",
      phase: "propose",
      canonImpact: "candidate-only",
      operations: [{ kind: "append", path: VAULT_PATHS.campaignLedger, contents: "bad" }]
    }),
  /Direct canon mutation is blocked/
);
assert.equal(resolveOperationMode({ kind: "create", path: "Inbox/new.md", contents: "x" }, "missing"), "create");
expectThrow(
  () => resolveOperationMode({ kind: "create", path: "Inbox/new.md", contents: "x" }, "file"),
  /already exists/
);
expectThrow(
  () => resolveOperationMode({ kind: "append", path: "Inbox/log.md", contents: "x" }, "missing"),
  /no reviewed initializer/
);
assert.equal(
  resolveOperationMode(
    { kind: "append", path: "Inbox/log.md", contents: "x", initialContents: "# Log" },
    "missing"
  ),
  "create"
);
assert.match(operationTargetPrecondition({ kind: "create", path: "1-Campaign/new.md", contents: "x" }), /must be missing/);
assert.match(
  operationTargetPrecondition({ kind: "append", path: "1-Campaign/log.md", contents: "x" }),
  /existing file/
);
expectThrow(
  () =>
    validateProposal({
      id: "bad-kind",
      title: "Bad",
      summary: "Bad operation",
      phase: "propose",
      canonImpact: "none",
      operations: [{ kind: "delete", path: "1-Campaign/test.md", contents: "x" } as never]
    }),
  /invalid operation discriminant/
);
expectThrow(
  () =>
    validateProposal({
      id: "duplicate",
      title: "Duplicate",
      summary: "Duplicate target",
      phase: "propose",
      canonImpact: "none",
      operations: [
        { kind: "create", path: "1-Campaign/test.md", contents: "x" },
        { kind: "append", path: "1-Campaign/test.md", contents: "y" }
      ]
    }),
  /Duplicate operation target/
);
assert.equal(contentMatchesExpected("reviewed", "reviewed"), true);
assert.equal(contentMatchesExpected("concurrently changed", "reviewed"), false);
assert.equal(contentHash("reviewed").length, 64);
const missingBaseline = buildTargetBaseline("1-Campaign/test.md", "missing", null, null, null);
const fileBaseline = buildTargetBaseline("1-Campaign/log.md", "file", "before", 100, 6);
assert.equal(targetMatchesBaseline(missingBaseline, "missing", null, null, null), true);
assert.equal(targetMatchesBaseline(missingBaseline, "file", "", 0, 0), false);
assert.equal(targetMatchesBaseline(fileBaseline, "file", "before", 100, 6), true);
assert.equal(targetMatchesBaseline(fileBaseline, "file", "changed", 100, 7), false);
assert.equal(targetMatchesBaseline(fileBaseline, "file", "before", 101, 6), false);
assert.deepEqual(targetBaselineDifferences(fileBaseline, "file", "before", 101, 6), ["modification time"]);
assert.deepEqual(targetBaselineDifferences(fileBaseline, "file", "changed", 101, 7), ["content", "modification time", "size"]);
assert.deepEqual(targetBaselineDifferences(fileBaseline, "file", null, 100, 6), ["content unavailable"]);
assert.deepEqual(targetBaselineDifferences(fileBaseline, "folder", null, null, null), ["target kind"]);
for (const baseline of [fileBaseline, missingBaseline]) {
  for (const kind of ["file", "folder", "missing"] as const) {
    for (const contents of [null, "before", "changed"]) {
      for (const mtime of [null, 100, 101, Number.NaN]) {
        for (const size of [null, 6, 7, Number.NaN]) {
          const originalMatch = baseline.kind === kind && (kind !== "file"
            ? contents === null && mtime === null && size === null
            : contents !== null && baseline.contentHash === contentHash(contents) && baseline.mtime === mtime && baseline.size === size);
          assert.equal(targetMatchesBaseline(baseline, kind, contents, mtime, size), originalMatch, "Diagnostic projection preserves every original kind/content/metadata refusal");
        }
      }
    }
  }
}
validateReviewedProposal({
  id: "reviewed",
  title: "Reviewed",
  summary: "Reviewed baselines",
  phase: "propose",
  canonImpact: "none",
  operations: [
    { kind: "create", path: "1-Campaign/test.md", contents: "new" },
    { kind: "append", path: "1-Campaign/log.md", contents: "append" }
  ],
  targetBaselines: [missingBaseline, fileBaseline]
});
expectThrow(
  () =>
    validateReviewedProposal({
      id: "stale",
      title: "Stale",
      summary: "Wrong baseline state",
      phase: "propose",
      canonImpact: "none",
      operations: [{ kind: "create", path: "1-Campaign/log.md", contents: "new" }],
      targetBaselines: [fileBaseline]
    }),
  /already exists/
);
assert.deepEqual(
  validateControlResult(
    { action: "live-edge", ok: true, exit_code: 0, stdout: "PASS", stderr: "", duration_ms: 12 },
    "live-edge"
  ).action,
  "live-edge"
);
expectThrow(
  () =>
    validateControlResult(
      { action: "navigation", ok: true, exit_code: 0, stdout: "PASS", stderr: "", duration_ms: 12 },
      "live-edge"
    ),
  /does not match/
);
expectThrow(
  () =>
    validateControlResult(
      { action: "live-edge", ok: true, exit_code: 1, stdout: "", stderr: "bad", duration_ms: 12 },
      "live-edge"
    ),
  /conflicts/
);

const note = buildManagedNoteProposal({
  schemaId: "npc",
  title: "Ada Example",
  fields: { char_race: "Human", char_status: "Unknown" },
  createdDate: "2026-08-29",
  proposalId: "vcg-test-note"
});
assert.equal(note.operations.length, 1);
assert.equal(note.operations[0]?.path, `${MANAGED_NOTE_ROOTS.npc}/ada-example.md`);
assert.match(note.operations[0]?.contents ?? "", /canon_status: "draft"/);
assert.match(note.operations[0]?.contents ?? "", /retrieval_scope: "future"/);

const room = buildSessionRoomProposal({
  roomPath: "1-Campaign/Sessions/Session 9",
  displayName: "Session 9",
  createdDate: "2026-08-29",
  proposalId: "vcg-test-room"
});
assert.equal(room.operations.length, 7);
assert.ok(room.operations.every((operation) => operation.kind === "create"));
assert.ok(room.operations.every((operation) => operation.path.startsWith("1-Campaign/Sessions/Session 9/")));
assert.ok(room.operations.every((operation) => !operation.contents.includes("next_session:")));
assert.match(room.operations[0]?.contents ?? "", /latest selection evidence validates/);
assert.match(room.operations[1]?.contents ?? "", /Markdown controls are navigation-only/);
assert.doesNotMatch(room.operations[1]?.contents ?? "", /actions:.*(?:capture-player-declaration|generate-session-run)/);
assert.match(room.operations[2]?.contents ?? "", /vcg:selection <declaration-id>/);
assert.match(room.operations[5]?.contents ?? "", /Player path.*or DM path/);

const declaration = buildDeclarationProposal({
  roomPath: "1-Campaign/Sessions/Session 9",
  displayName: "Session 9",
  wording: "We go to the laboratory.",
  speaker: "The table",
  disposition: "accepted",
  timestamp: "2026-08-29T20:00:00.000Z",
  proposalId: "vcg-test-declaration"
});
assert.match(declaration.operations[0]?.contents ?? "", /vcg:declaration/);
assert.match(declaration.operations[0]?.contents ?? "", /We go to the laboratory\./);
assert.deepEqual(parsePlayerDeclarations(declaration.operations[0]?.contents ?? "")[0], {
  id: "vcg-test-declaration",
  speaker: "The table",
  wording: "We go to the laboratory.",
  disposition: "accepted",
  structureValid: true,
  activating: true
});
expectThrow(
  () =>
    buildDeclarationProposal({
      roomPath: "1-Campaign/Sessions/Session 9",
      displayName: "Session 9",
      wording: "Unreviewed",
      speaker: "The table",
      disposition: "unclassified",
      timestamp: "2026-08-29T20:01:00.000Z",
      proposalId: "vcg-test-unclassified-declaration"
    }),
  /Declaration disposition must be one of/
);

expectThrow(
  () =>
    buildRunProposal({
      roomPath: "1-Campaign/Sessions/Session 9",
      displayName: "Session 9",
      declarationEvidence: "No declaration recorded.",
      latestPlayedLabel: "Session 8",
      createdDate: "2026-08-29",
      proposalId: "vcg-test-run"
    }),
  /blocked until declaration evidence exists/
);

const run = buildRunProposal({
  roomPath: "1-Campaign/Sessions/Session 9",
  displayName: "Session 9",
  declarationEvidence: declarationBlock("vcg-test", "accepted", "We follow the laboratory lead."),
  latestPlayedLabel: "Session 8",
  createdDate: "2026-08-29",
  proposalId: "vcg-test-run"
});
assert.match(run.operations[0]?.contents ?? "", /Conditional prep only/);
assert.match(run.operations[0]?.contents ?? "", /Latest played record:\*\* Session 8/);
assert.match(run.operations[0]?.contents ?? "", /Selection authority:\*\* verbatim player declaration/);
assert.match(run.operations[0]?.contents ?? "", /Evidence marker:\*\* `vcg:declaration vcg-test`/);
assert.match(run.operations[0]?.contents ?? "", /Reviewed disposition:\*\* accepted/);
assert.match(run.operations[0]?.contents ?? "", /Player wording:\*\* We follow the laboratory lead\./);
assert.match(run.operations[0]?.contents ?? "", /Current State snapshot:\*\* SHA-256/);
assert.deepEqual(
  run.evidenceSources?.map(({ path }) => path),
  [VAULT_PATHS.currentState, "1-Campaign/Sessions/Session 9/Session 9 Decision Intake.md"]
);

const currentStateSelectionSource =
  '---\nlast_played_record: "[[1-Campaign/Sessions/Session 8/Session 8 Journal.md|Session 8]]"\ndeployment_mode: dm-selected-from-live-handoff\nselected_lead: lead-from-live-handoff\n---\n';

const playerSelection = collectRunSelectionEvidence({
  roomPath: "1-Campaign/Sessions/Session 9",
  displayName: "Session 9",
  decisionIntakeContents: declarationBlock(
    "vcg-structured-player",
    "player-named",
    "We named the museum as our concern."
  ),
  currentStateContents: "---\ndeployment_mode: player-selected\nselected_lead: ignored-without-dm-mode\n---\n"
});
assert.equal(playerSelection.length, 1);
assert.equal(playerSelection[0]?.authority, "player-declaration");
assert.equal(
  collectRunSelectionEvidence({
    roomPath: "1-Campaign/Sessions/Session 9",
    displayName: "Session 9",
    decisionIntakeContents: null,
    currentStateContents:
      "---\ndeployment_mode: dm-selected-without-live-handoff\nselected_lead: lead-with-wrong-mode\n---\n"
  }).length,
  0
);

const structuredPlayerRun = buildRunProposal({
  roomPath: "1-Campaign/Sessions/Session 9",
  displayName: "Session 9",
  selectionEvidence: playerSelection,
  latestPlayedLabel: "Session 8",
  createdDate: "2026-08-29",
  proposalId: "vcg-test-structured-player-run"
});
assert.match(structuredPlayerRun.operations[0]?.contents ?? "", /vcg:declaration vcg-structured-player/);

const explicitlySelectedPlayerEvidence = collectRunSelectionEvidence({
  roomPath: "1-Campaign/Sessions/Session 9",
  displayName: "Session 9",
  decisionIntakeContents: `${declarationBlock("vcg-first")}\n${declarationBlock(
    "vcg-second",
    "combined"
  )}\n<!-- vcg:selection vcg-first -->`,
  currentStateContents: null
});
const explicitlySelectedPlayerRun = buildRunProposal({
  roomPath: "1-Campaign/Sessions/Session 9",
  displayName: "Session 9",
  selectionEvidence: explicitlySelectedPlayerEvidence,
  latestPlayedLabel: "Session 8",
  createdDate: "2026-08-29",
  proposalId: "vcg-test-explicit-player-selection"
});
assert.match(explicitlySelectedPlayerRun.operations[0]?.contents ?? "", /vcg:declaration vcg-first/);
assert.match(explicitlySelectedPlayerRun.operations[0]?.contents ?? "", /vcg:selection vcg-first/);

const selectionReceipt = buildDeclarationSelectionProposal({
  roomPath: "1-Campaign/Sessions/Session 9",
  displayName: "Session 9",
  declarationId: "vcg-second",
  decisionIntakeContents: explicitlySelectedPlayerEvidence[0]?.contents ?? "",
  timestamp: "2026-08-29T20:05:00.000Z",
  proposalId: "vcg-test-selection-receipt"
});
assert.match(selectionReceipt.operations[0]?.contents ?? "", /<!-- vcg:selection vcg-second -->/);
assert.match(selectionReceipt.operations[0]?.contents ?? "", /Previous effective selection:\*\* `vcg-first`/);
assert.match(selectionReceipt.operations[0]?.contents ?? "", /Decision Intake snapshot before append:\*\* SHA-256/);
const changedDirectionContents = `${explicitlySelectedPlayerEvidence[0]?.contents ?? ""}${selectionReceipt.operations[0]?.contents ?? ""}`;
const changedDirectionRun = buildRunProposal({
  roomPath: "1-Campaign/Sessions/Session 9",
  displayName: "Session 9",
  selectionEvidence: [
    {
      authority: "player-declaration",
      sourcePath: "1-Campaign/Sessions/Session 9/Session 9 Decision Intake.md",
      contents: changedDirectionContents
    }
  ],
  latestPlayedLabel: "Session 8",
  createdDate: "2026-08-29",
  proposalId: "vcg-test-changed-direction-run"
});
assert.match(changedDirectionRun.operations[0]?.contents ?? "", /Latest selection marker:\*\* `vcg:selection vcg-second`/);
assert.match(changedDirectionRun.operations[0]?.contents ?? "", /Reviewed disposition:\*\* combined/);

expectThrow(
  () =>
    buildDeclarationSelectionProposal({
      roomPath: "1-Campaign/Sessions/Session 9",
      displayName: "Session 9",
      declarationId: "vcg-deferred",
      decisionIntakeContents: declarationBlock("vcg-deferred", "deferred"),
      timestamp: "2026-08-29T20:06:00.000Z",
      proposalId: "vcg-test-deferred-selection"
    }),
  /inactive disposition 'deferred'/
);

for (const [label, contents, expected] of [
  [
    "missing selector",
    `${declarationBlock("vcg-first")}\n${declarationBlock("vcg-second")}`,
    /Multiple player declarations require an explicit standalone vcg:selection marker/
  ],
  [
    "unknown selector",
    `${declarationBlock("vcg-first")}\n${declarationBlock("vcg-second")}\n<!-- vcg:selection vcg-unknown -->`,
    /unknown declaration ID 'vcg-unknown'/
  ],
  [
    "duplicate declaration ids",
    `${declarationBlock("vcg-duplicate")}\n${declarationBlock("vcg-duplicate", "combined")}`,
    /duplicate declaration IDs/
  ],
  [
    "fenced selector",
    `${declarationBlock("vcg-first")}\n${declarationBlock("vcg-second")}\n\`\`\`markdown\n<!-- vcg:selection vcg-first -->\n\`\`\``,
    /Multiple player declarations require an explicit standalone vcg:selection marker/
  ],
  [
    "missing selection id",
    `${declarationBlock("vcg-only")}\n<!-- vcg:selection -->`,
    /selection marker is malformed or missing its declaration ID/
  ],
  [
    "unclassified declaration",
    "<!-- vcg:declaration vcg-unclassified -->",
    /unclassified or structurally incomplete/
  ],
  [
    "deferred declaration",
    declarationBlock("vcg-deferred", "deferred"),
    /inactive disposition 'deferred'/
  ]
] as const) {
  expectThrow(
    () =>
      buildRunProposal({
        roomPath: "1-Campaign/Sessions/Session 9",
        displayName: "Session 9",
        selectionEvidence: [
          {
            authority: "player-declaration",
            sourcePath: "1-Campaign/Sessions/Session 9/Session 9 Decision Intake.md",
            contents
          }
        ],
        latestPlayedLabel: "Session 8",
        createdDate: "2026-08-29",
        proposalId: `vcg-test-${label.replaceAll(" ", "-")}`
      }),
    expected
  );
}

const dmSelection = collectRunSelectionEvidence({
  roomPath: "1-Campaign/Sessions/Session 9",
  displayName: "Session 9",
  decisionIntakeContents: null,
  currentStateContents: currentStateSelectionSource
});
assert.equal(dmSelection.length, 1);
assert.equal(dmSelection[0]?.authority, "dm-selected-from-live-handoff");

const dmRun = buildRunProposal({
  roomPath: "1-Campaign/Sessions/Session 9",
  displayName: "Session 9",
  selectionEvidence: dmSelection,
  currentStateEvidence: { sourcePath: VAULT_PATHS.currentState, contents: currentStateSelectionSource },
  latestPlayedLabel: "Session 8",
  createdDate: "2026-08-29",
  proposalId: "vcg-test-dm-run"
});
assert.match(dmRun.operations[0]?.contents ?? "", /Selection authority:\*\* DM selection from live handoff/);
assert.match(dmRun.operations[0]?.contents ?? "", /Deployment mode:\*\* `dm-selected-from-live-handoff`/);
assert.match(dmRun.operations[0]?.contents ?? "", /Selected lead:\*\* `lead-from-live-handoff`/);
assert.match(dmRun.operations[0]?.contents ?? "", /does not claim or fabricate player intent/);
assert.equal(dmRun.evidenceSources?.[0]?.path, VAULT_PATHS.currentState);
assert.equal(dmRun.evidenceSources?.[0]?.contentHash, contentHash(currentStateSelectionSource));
assert.equal(dmRun.evidenceSources?.length, 1);
expectThrow(
  () =>
    buildRunProposal({
      roomPath: "1-Campaign/Sessions/Session 9",
      displayName: "Session 9",
      selectionEvidence: dmSelection,
      currentStateEvidence: defaultCurrentStateEvidence,
      latestPlayedLabel: "Session 8",
      createdDate: "2026-08-29",
      proposalId: "vcg-test-dm-current-state-snapshot-mismatch"
    }),
  /must match the bound Current State evidence snapshot/
);
expectThrow(
  () =>
    buildRunProposal({
      roomPath: "1-Campaign/Sessions/Session 9",
      displayName: "Session 9",
      declarationEvidence: "<!-- vcg:declaration vcg-test -->",
      currentStateEvidence: { sourcePath: "1-Campaign/DM/Other State.md", contents: defaultCurrentStateSource },
      latestPlayedLabel: "Session 8",
      createdDate: "2026-08-29",
      proposalId: "vcg-test-wrong-current-state-source"
    }),
  /Current State evidence must come from/
);
expectThrow(
  () =>
    buildRunProposal({
      roomPath: "1-Campaign/Sessions/Session 9",
      displayName: "Session 9",
      declarationEvidence: "<!-- vcg:declaration vcg-test -->",
      currentStateEvidence: { sourcePath: VAULT_PATHS.currentState, contents: "---\ndeployment_mode: player-selected\n---\n" },
      latestPlayedLabel: "Session 8",
      createdDate: "2026-08-29",
      proposalId: "vcg-test-missing-latest-played"
    }),
  /requires one exact last_played_record wikilink/
);
const dmRunTarget = dmRun.operations[0];
assert.ok(dmRunTarget);
const dmEvidenceBaseline = buildTargetBaseline(
  VAULT_PATHS.currentState,
  "file",
  currentStateSelectionSource,
  200,
  Buffer.byteLength(currentStateSelectionSource)
);
validateReviewedProposal({
  ...dmRun,
  targetBaselines: [buildTargetBaseline(dmRunTarget.path, "missing", null, null, null)],
  evidenceBaselines: [dmEvidenceBaseline]
});
expectThrow(
  () =>
    validateReviewedProposal({
      ...dmRun,
      targetBaselines: [buildTargetBaseline(dmRunTarget.path, "missing", null, null, null)],
      evidenceBaselines: [
        buildTargetBaseline(
          VAULT_PATHS.currentState,
          "file",
          `${currentStateSelectionSource}changed\n`,
          201,
          Buffer.byteLength(`${currentStateSelectionSource}changed\n`)
        )
      ]
    }),
  /Evidence source changed before review baseline capture/
);
assert.equal(
  targetMatchesBaseline(
    dmEvidenceBaseline,
    "file",
    `${currentStateSelectionSource}changed\n`,
    201,
    Buffer.byteLength(`${currentStateSelectionSource}changed\n`)
  ),
  false
);

const ambiguousSelection = collectRunSelectionEvidence({
  roomPath: "1-Campaign/Sessions/Session 9",
  displayName: "Session 9",
  decisionIntakeContents: "<!-- vcg:declaration vcg-ambiguous-player -->",
  currentStateContents:
    "---\ndeployment_mode: dm-selected-from-live-handoff\nselected_lead: dm-selected-lead\n---\n"
});
assert.equal(ambiguousSelection.length, 2);
expectThrow(
  () =>
    buildRunProposal({
      roomPath: "1-Campaign/Sessions/Session 9",
      displayName: "Session 9",
      selectionEvidence: ambiguousSelection,
      latestPlayedLabel: "Session 8",
      createdDate: "2026-08-29",
      proposalId: "vcg-test-ambiguous-run"
    }),
  /multiple selection-evidence authorities/
);

expectThrow(
  () =>
    buildRunProposal({
      roomPath: "1-Campaign/Sessions/Session 9",
      displayName: "Session 9",
      selectionEvidence: [],
      latestPlayedLabel: "Session 8",
      createdDate: "2026-08-29",
      proposalId: "vcg-test-absent-run"
    }),
  /exactly one explicit selection-evidence authority/
);

expectThrow(
  () =>
    buildRunProposal({
      roomPath: "1-Campaign/Sessions/Session 9",
      displayName: "Session 9",
      selectionEvidence: [
        {
          authority: "dm-selected-from-live-handoff",
          sourcePath: VAULT_PATHS.currentState,
          contents: currentStateSelectionSource,
          deploymentMode: DM_LIVE_HANDOFF_DEPLOYMENT_MODE,
          selectedLead: null
        }
      ],
      latestPlayedLabel: "Session 8",
      createdDate: "2026-08-29",
      proposalId: "vcg-test-invalid-dm-run"
    }),
  /selected_lead.*scalar identifier/
);

expectThrow(
  () =>
    buildRunProposal({
      roomPath: "1-Campaign/Sessions/Session 9",
      displayName: "Session 9",
      selectionEvidence: [
        {
          authority: "dm-selected-from-live-handoff",
          sourcePath: "1-Campaign/DM/Other State.md",
          contents:
            "---\ndeployment_mode: dm-selected-from-live-handoff\nselected_lead: dm-selected-lead\n---\n",
          deploymentMode: DM_LIVE_HANDOFF_DEPLOYMENT_MODE,
          selectedLead: "dm-selected-lead"
        }
      ],
      latestPlayedLabel: "Session 8",
      createdDate: "2026-08-29",
      proposalId: "vcg-test-wrong-dm-source-run"
    }),
  /must come from 1-Campaign\/DM\/Current State of Affairs\.md/
);

expectThrow(
  () =>
    buildRunProposal({
      roomPath: "1-Campaign/Sessions/Session 9",
      displayName: "Session 9",
      selectionEvidence: [
        {
          authority: "dm-selected-from-live-handoff",
          sourcePath: VAULT_PATHS.currentState,
          contents:
            "---\ndeployment_mode: dm-selected-from-live-handoff\nselected_lead: lead-with-wrong-mode\n---\n",
          deploymentMode: "player-selected",
          selectedLead: "lead-with-wrong-mode"
        }
      ],
      latestPlayedLabel: "Session 8",
      createdDate: "2026-08-29",
      proposalId: "vcg-test-wrong-dm-mode-run"
    }),
  /requires deployment_mode: dm-selected-from-live-handoff/
);

expectThrow(
  () =>
    buildRunProposal({
      roomPath: "1-Campaign/Sessions/Session 9",
      displayName: "Session 9",
      selectionEvidence: [
        {
          authority: "dm-selected-from-live-handoff",
          sourcePath: VAULT_PATHS.currentState,
          contents: currentStateSelectionSource,
          deploymentMode: DM_LIVE_HANDOFF_DEPLOYMENT_MODE,
          selectedLead: "different-lead"
        }
      ],
      latestPlayedLabel: "Session 8",
      createdDate: "2026-08-29",
      proposalId: "vcg-test-dm-snapshot-mismatch-run"
    }),
  /fields must match the same Current State source snapshot/
);

expectThrow(
  () =>
    buildRunProposal({
      roomPath: "1-Campaign/Sessions/Session 9",
      displayName: "Session 9",
      selectionEvidence: [
        {
          authority: "unsupported-authority",
          sourcePath: VAULT_PATHS.currentState,
          contents: currentStateSelectionSource,
          deploymentMode: DM_LIVE_HANDOFF_DEPLOYMENT_MODE,
          selectedLead: "lead-from-live-handoff"
        } as never
      ],
      latestPlayedLabel: "Session 8",
      createdDate: "2026-08-29",
      proposalId: "vcg-test-invalid-authority-run"
    }),
  /unknown authority/
);

expectThrow(
  () =>
    buildRunProposal({
      roomPath: "1-Campaign/Sessions/Session 9",
      displayName: "Session 9",
      selectionEvidence: [
        {
          authority: "player-declaration",
          sourcePath: "/1-Campaign/Sessions/Session 9/Session 9 Decision Intake.md",
          contents: "<!-- vcg:declaration vcg-nonnormalized-source -->"
        }
      ],
      latestPlayedLabel: "Session 8",
      createdDate: "2026-08-29",
      proposalId: "vcg-test-nonnormalized-source-run"
    }),
  /source paths must already be normalized/
);

expectThrow(
  () =>
    buildRunProposal({
      roomPath: "1-Campaign/Sessions/Session 9",
      displayName: "Session 9",
      selectionEvidence: [
        {
          authority: "player-declaration",
          sourcePath: "1-Campaign/Sessions/Session 9/Session 9 Decision Intake.md",
          contents: "This prose mentions vcg:declaration but is not an evidence marker."
        }
      ],
      latestPlayedLabel: "Session 8",
      createdDate: "2026-08-29",
      proposalId: "vcg-test-player-substring-run"
    }),
  /exact standalone vcg:declaration marker/
);

for (const [id, contents] of [
  ["mismatched-fence", "```markdown\n~~~\n<!-- vcg:declaration vcg-mismatched -->\n```"],
  ["shorter-fence", "````markdown\n```\n<!-- vcg:declaration vcg-shorter -->\n````"],
  ["indented-code", "    <!-- vcg:declaration vcg-indented -->"],
  ["unordered-list-fence", "- ```markdown\n  <!-- vcg:declaration vcg-list -->\n  ```"],
  ["ordered-list-fence", "1. ```markdown\n   <!-- vcg:declaration vcg-ordered -->\n   ```"],
  ["blockquote-fence", "> ```markdown\n> <!-- vcg:declaration vcg-quote -->\n> ```"],
  ["top-level-unordered-false-closer", "```markdown\n- ```\n<!-- vcg:declaration vcg-list-close -->\n```"],
  ["top-level-ordered-false-closer", "```markdown\n1. ```\n<!-- vcg:declaration vcg-ordered-close -->\n```"],
  ["top-level-quote-false-closer", "```markdown\n> ```\n<!-- vcg:declaration vcg-quote-close -->\n```"]
] as const) {
  expectThrow(
    () =>
      buildRunProposal({
        roomPath: "1-Campaign/Sessions/Session 9",
        displayName: "Session 9",
        selectionEvidence: [
          {
            authority: "player-declaration",
            sourcePath: "1-Campaign/Sessions/Session 9/Session 9 Decision Intake.md",
            contents
          }
        ],
        latestPlayedLabel: "Session 8",
        createdDate: "2026-08-29",
        proposalId: `vcg-test-player-${id}-run`
      }),
    /exact standalone vcg:declaration marker/
  );
}

expectThrow(
  () =>
    buildRunProposal({
      roomPath: "1-Campaign/Sessions/Session 9",
      displayName: "Session 9",
      selectionEvidence: [
        {
          authority: "player-declaration",
          sourcePath: "1-Campaign/Sessions/Session 9/Session 9 Decision Intake.md",
          contents: "```markdown\n<!-- vcg:declaration vcg-example-only -->\n```"
        }
      ],
      latestPlayedLabel: "Session 8",
      createdDate: "2026-08-29",
      proposalId: "vcg-test-player-fenced-run"
    }),
  /exact standalone vcg:declaration marker/
);

expectThrow(
  () =>
    buildRunProposal({
      roomPath: "1-Campaign/Sessions/Session 9",
      displayName: "Session 9",
      selectionEvidence: playerSelection,
      declarationEvidence: "<!-- vcg:declaration vcg-legacy-too -->",
      latestPlayedLabel: "Session 8",
      createdDate: "2026-08-29",
      proposalId: "vcg-test-conflicting-inputs-run"
    }),
  /multiple selection-evidence inputs/
);

const event = buildEventProposal({
  roomPath: "1-Campaign/Sessions/Session 9",
  displayName: "Session 9",
  actor: "Linda",
  event: "Opened the door",
  evidence: "Table log",
  status: "contested",
  audience: "dm",
  timestamp: "2026-08-29T20:15:00.000Z",
  proposalId: "vcg-test-event"
});
assert.match(event.operations[0]?.contents ?? "", /Status:\*\* contested/);

expectThrow(
  () =>
    buildTranscriptionRequestProposal({
      roomPath: "1-Campaign/Sessions/Session 9",
      displayName: "Session 9",
      audioPath: "1-Campaign/Sessions/Session 9/audio.m4a",
      consentConfirmed: false,
      retention: "delete after review",
      timestamp: "2026-08-29T20:30:00.000Z",
      proposalId: "vcg-test-transcript"
    }),
  /consent must be confirmed/
);

const transcript = buildTranscriptionRequestProposal({
  roomPath: "1-Campaign/Sessions/Session 9",
  displayName: "Session 9",
  audioPath: "1-Campaign/Sessions/Session 9/audio.m4a",
  consentConfirmed: true,
  retention: "delete after review",
  timestamp: "2026-08-29T20:30:00.000Z",
  proposalId: "vcg-test-transcript"
});
assert.match(transcript.operations[0]?.contents ?? "", /Execution:\*\* not run/);

assert.equal(CONTEXT_PROFILES.length, 6);
assert.ok(CONTEXT_PROFILES.every((profile) => profile.mayWriteCanon === false));
assert.equal(CONTEXT_PROFILES.find((profile) => profile.id === "player-safe")?.audiences.includes("dm"), false);

const removedRoots = ["1-DM Toolkit", "1-Party", "1-Session Journals", "2-World-Chicago", "3-Mechanics"];
const compiledPaths = [
  ...Object.values(VAULT_PATHS),
  ...Object.values(MANAGED_NOTE_ROOTS),
  ...CONTEXT_PROFILES.flatMap((profile) => profile.roots),
  ...CONTROL_ACTIONS.map((action) => action.target ?? "").filter((target) => target.includes("/"))
];
assert.ok(compiledPaths.every((path) => removedRoots.every((root) => !path.startsWith(root))));
assert.equal(VAULT_PATHS.currentState, "1-Campaign/DM/Current State of Affairs.md");
assert.equal(VAULT_PATHS.controlWrapper, "9-System/Automation/scripts/vcg_control.py");
assert.equal(MANAGED_NOTE_ROOTS.npc, "2-World/Chicago/People/NPCs");
assert.equal(CONTROL_ACTIONS.find((action) => action.id === "open-terminal")?.protocolSafe, false);
assert.ok(CONTROL_ACTIONS.filter((action) => action.kind === "script").every((action) => !action.protocolSafe));
assert.equal(CONTROL_ACTIONS.some((action) => action.id === ["run", "tactical", "audit"].join("-")), false);

console.log("operating-tests PASS hardened invariants");

{
  const ledger = await import("../src/evidence-ledger");
  const selectedText = "  未確認 🧙🏽‍♀️ é and ```literal\n\tcontinued exactly  ";
  const sourceText = `# Source\n${selectedText}\nTail`;
  const selection = { sourcePath: "2-World/Chicago/Source.md", sourceText, selectedText, from: { line: 1, ch: 0 }, to: { line: 2, ch: 20 } };
  const common = { title: "Synthetic source relation", reviewer: "Fixture reviewer", createdDate: "2026-09-05", proposalId: "vcg-fixture-note" };
  validateSupportingTextSelection(selection);
  const quote = buildSupportingTextProposal({ ...common, selection });
  assert.equal(quote.canonImpact, "candidate-only");
  assert.equal(quote.operations.length, 1);
  assert.ok(quote.operations[0]!.contents.includes(selectedText), "Quoted Unicode and whitespace remain exact");
  assert.ok(quote.operations[0]!.contents.includes(`\`\`\`\`text\n${selectedText}\n\`\`\`\``), "Literal fences cannot be closed by captured Markdown");
  assert.match(quote.operations[0]!.contents, /zero-based lines and UTF-16 columns/);
  assert.match(quote.operations[0]!.contents, /canon_status: "draft"/);
  assert.deepEqual(quote.evidenceSources, [{ path: selection.sourcePath, contentHash: contentHash(sourceText) }]);
  for (const invalid of [
    { ...selection, selectedText: selectedText.trim() },
    { ...selection, from: { line: 1, ch: 0.5 } },
    { ...selection, to: { line: 9, ch: 0 } },
    { ...selection, from: selection.to, to: selection.from },
    { ...selection, sourcePath: "2-World/../Outside.md" }
  ]) assert.throws(() => validateSupportingTextSelection(invalid));
  assert.throws(() => validateSupportingTextSelection({ sourcePath: selection.sourcePath, sourceText: "🧙", selectedText: "\uDDD9", from: { line: 0, ch: 1 }, to: { line: 0, ch: 2 } }), /surrogate pair/);

  const original = ledger.createEvidenceRecord({ evidenceType: "table-fact", authorityMode: "played-observation", audience: "dm", actor: "Rosa", sessionOrConcern: "Session 8", source: { runtimeOrigin: "control-plane:fixture" }, sourceSnapshotHash: contentHash(selectedText), payloadVerbatim: selectedText, captureTimestamp: "2026-09-05T12:00:00.000Z" });
  const evidenceJsonl = ledger.serializeLedgerJsonl([original]);
  const correction = buildCaptureCorrectionProposal({ ...common, originalId: original.id, correction: "The statement was a question, not a confirmed outcome.", evidenceJsonl });
  assert.equal(correction.canonImpact, "candidate-only");
  assert.equal(correction.operations.length, 1);
  assert.match(correction.operations[0]!.path, /Operations Inbox\/Corrections\//);
  assert.ok(correction.operations[0]!.contents.includes(original.id));
  assert.ok(correction.operations[0]!.contents.includes(original.fingerprint));
  assert.ok(correction.operations[0]!.contents.includes(selectedText));
  assert.ok(correction.operations[0]!.contents.includes('"originalDisposition": "pending"'));
  assert.equal(ledger.serializeLedgerJsonl([original]), evidenceJsonl);
  assert.deepEqual(correction.evidenceSources, [{ path: VAULT_PATHS.evidenceLedger, contentHash: contentHash(evidenceJsonl) }]);
  assert.throws(() => buildCaptureCorrectionProposal({ ...common, originalId: "vc4-evidence-missing", correction: "Correction", evidenceJsonl }), /missing/);
  assert.throws(() => buildCaptureCorrectionProposal({ ...common, originalId: original.id, correction: "Correction", evidenceJsonl: evidenceJsonl + evidenceJsonl }), /duplicate/);

  const earlier = ledger.createCanonProposalRecord({ evidenceIds: [original.id], targetPath: "2-World/Chicago/Person.md", targetVersionHash: contentHash("Before"), currentValue: "Before", proposedValue: "Earlier candidate", exactDiff: "- Before\n+ Earlier candidate", affectedBacklinks: [], claimClass: "observed", createdAt: "2026-09-05T12:00:00.000Z" });
  const replacement = ledger.createCanonProposalRecord({ ...earlier, proposedValue: "Replacement candidate", exactDiff: "- Before\n+ Replacement candidate" });
  const proposalJsonl = ledger.serializeLedgerJsonl([earlier, replacement]);
  const supersession = buildCandidateSupersessionProposal({ ...common, earlierId: earlier.id, replacementId: replacement.id, reason: "Reviewer explicitly prefers the clarified candidate", proposalJsonl });
  const body = supersession.operations[0]!.contents;
  for (const value of [earlier.id, replacement.id, earlier.fingerprint, replacement.fingerprint, earlier.exactDiff, replacement.exactDiff]) assert.ok(body.includes(value));
  assert.match(body, /both typed candidates remain pending/);
  assert.equal(supersession.operations.length, 1);
  assert.equal(supersession.canonImpact, "candidate-only");
  assert.equal(ledger.serializeLedgerJsonl([earlier, replacement]), proposalJsonl);
  assert.throws(() => buildCandidateSupersessionProposal({ ...common, earlierId: earlier.id, replacementId: earlier.id, reason: "Not valid", proposalJsonl }), /two different/);
  const otherOwner = ledger.createCanonProposalRecord({ ...replacement, targetPath: "2-World/Chicago/Other.md" });
  assert.throws(() => buildCandidateSupersessionProposal({ ...common, earlierId: earlier.id, replacementId: otherOwner.id, reason: "Not related", proposalJsonl: ledger.serializeLedgerJsonl([earlier, otherOwner]) }), /same owner/);
}
console.log("managed-evidence-core-tests PASS exact Unicode source ranges, pending correction and explicit candidate replacement notes with immutable originals");
