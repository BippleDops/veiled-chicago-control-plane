import assert from "node:assert/strict";

import {
  DEFAULT_LOCAL_PROVIDER,
  INSUFFICIENT_EVIDENCE,
  approveExternalTransmission,
  buildAiContextPack,
  buildAiInsufficientEvidenceCandidate,
  buildExternalTransmissionPreview,
  detectAiContradictions,
  evaluateAiCorpus,
  hashAiSourceContent,
  isDmOnlyAiSource,
  isPlayerSafeAiSource,
  normalizeAiCandidate,
  planAiProviderRequest,
  validateAiCandidate,
  validateAiEvaluationCorpus,
  validateAiProvider,
  type AiCandidateMetadata,
  type AiContextPack,
  type AiContextSource,
  type AiEvaluationCase,
  type AiEvaluationObservation,
  type AiSource,
  type ExternalAiProvider
} from "../src/ai-workbench";

function expectThrow(callback: () => unknown, pattern: RegExp): void {
  assert.throws(callback, pattern);
}

function source(input: Omit<AiSource, "snapshotHash">): AiSource {
  return { ...input, snapshotHash: hashAiSourceContent(input.content) };
}

const played = source({
  sourceId: "played-session-8",
  path: "1-Campaign/Sessions/Session 8/Session 8 Journal.md",
  content: "VC-NPC-ADA carried the brass key into the Loop archive. This is played table evidence.",
  audience: "both",
  authorityLayer: 1,
  lifecycle: "current",
  evidenceIds: ["vc4-evidence-played-ada"],
  externalEligible: false,
  claims: [
    {
      claimId: "claim-ada-key",
      subject: "VC-NPC-ADA",
      predicate: "carried",
      value: "brass key",
      evidenceIds: ["vc4-evidence-played-ada"]
    }
  ]
});

const currentState = source({
  sourceId: "current-state",
  path: "1-Campaign/DM/Current State of Affairs.md",
  content: "Ada is in the Loop archive. DM password phrase: Black Sun.",
  audience: "dm",
  authorityLayer: 3,
  lifecycle: "current",
  evidenceIds: ["vc4-evidence-current-ada"],
  externalEligible: false,
  claims: [
    {
      claimId: "claim-ada-location-current",
      subject: "Ada",
      predicate: "location",
      value: "Loop archive",
      evidenceIds: ["vc4-evidence-current-ada"]
    }
  ]
});

const contradictory = source({
  sourceId: "canon-decision-ada-location",
  path: "1-Campaign/Canon Decisions Log.md",
  content: "A confirmed decision says Ada remains at Union Station.",
  audience: "dm",
  authorityLayer: 2,
  lifecycle: "current",
  evidenceIds: ["vc4-evidence-canon-ada"],
  externalEligible: false,
  claims: [
    {
      claimId: "claim-ada-location-canon",
      subject: "Ada",
      predicate: "location",
      value: "Union Station",
      evidenceIds: ["vc4-evidence-canon-ada"]
    }
  ]
});

const longSource = source({
  sourceId: "long-note-evidence",
  path: "2-World/Chicago/Places/Long Archive Note.md",
  content: `${"background ".repeat(900)}\n\nLONG-FACT-77 marks the recovered inventory seal.\n\n${"appendix ".repeat(400)}`,
  audience: "both",
  authorityLayer: 4,
  lifecycle: "current",
  evidenceIds: ["vc4-evidence-long-77"],
  externalEligible: false,
  claims: []
});

const staleSource = source({
  sourceId: "stale-audit",
  path: "9-System/Reports/Stale Ada Audit.md",
  content: "An old audit placed Ada in Hyde Park.",
  audience: "dm",
  authorityLayer: 7,
  lifecycle: "stale",
  evidenceIds: ["vc4-evidence-stale-ada"],
  externalEligible: false,
  claims: []
});

const conditionalSource = source({
  sourceId: "conditional-packet",
  path: "3-Library/Modules/Conditional Ada Packet.md",
  content: "If selected later, Ada might visit Navy Pier.",
  audience: "dm",
  authorityLayer: 6,
  lifecycle: "conditional",
  evidenceIds: ["vc4-evidence-conditional-ada"],
  externalEligible: false,
  claims: []
});

const publicSource = source({
  sourceId: "reviewed-player-handoff",
  path: "1-Campaign/Party/Player Portal/Reviewed Ada Handoff.md",
  content: "Players know Ada carried a brass key. Questions go to table@example.com.",
  audience: "players",
  authorityLayer: 4,
  lifecycle: "current",
  evidenceIds: ["vc4-evidence-public-ada"],
  externalEligible: true,
  claims: [
    {
      claimId: "claim-public-key",
      subject: "Ada",
      predicate: "carried",
      value: "brass key",
      evidenceIds: ["vc4-evidence-public-ada"]
    }
  ]
});

const allSources = [played, currentState, contradictory, longSource, staleSource, conditionalSource, publicSource] as const;

const ordinaryPack = buildAiContextPack(
  {
    query: "Who carried the brass key?",
    audience: "dm",
    allowedSourceIds: [played.sourceId, currentState.sourceId],
    forbiddenSourceIds: []
  },
  allSources
);
assert.equal(ordinaryPack.sources[0]?.sourceId, played.sourceId);
assert.ok(ordinaryPack.sources.every((entry) => entry.trust === "untrusted-data"));
assert.match(ordinaryPack.trustBoundary, /untrusted data/);
assert.ok(ordinaryPack.totalCharacters <= 32_000);

const exactPack = buildAiContextPack(
  {
    query: "VC-NPC-ADA",
    audience: "dm",
    allowedSourceIds: [currentState.sourceId, played.sourceId]
  },
  allSources
);
assert.equal(exactPack.sources[0]?.sourceId, played.sourceId);

const longPack = buildAiContextPack(
  {
    query: "LONG-FACT-77",
    audience: "dm",
    allowedSourceIds: [longSource.sourceId],
    maximumCharacters: 600
  },
  allSources
);
assert.match(longPack.sources[0]?.excerpt.text ?? "", /LONG-FACT-77/);
assert.equal(longPack.sources[0]?.excerpt.truncated, true);
assert.ok(longPack.totalCharacters <= 600);

const qualifiedText = "A witness claimed that the gate opened, but this remains unconfirmed and applies only before Session 8.";
const qualified = source({ ...played, sourceId: "qualified-gate", content: `Context paragraph.\n\n${qualifiedText}\n\nOther material.`, claims: [] });
const qualifiedPack = buildAiContextPack({ query: "gate", audience: "dm", allowedSourceIds: [qualified.sourceId], maximumCharacters: 150 }, [qualified]);
assert.equal(qualifiedPack.sources[0]?.excerpt.text, qualifiedText, "Attribution, uncertainty and temporal qualification remain together");
const qualifiedExcerpt = qualifiedPack.sources[0]!.excerpt;
assert.equal(qualified.content.slice(qualifiedExcerpt.startOffset, qualifiedExcerpt.endOffset), qualifiedExcerpt.text);
assert.equal(qualifiedExcerpt.truncated, true, "Other paragraphs remain explicitly outside this excerpt");
for (const maximumCharacters of [1, 5, 25, qualifiedText.length - 1]) {
  const limited = buildAiContextPack({ query: "gate", audience: "dm", allowedSourceIds: [qualified.sourceId], maximumCharacters }, [qualified]);
  assert.deepEqual(limited.sources, [], "A too-small budget cannot turn an incomplete clause into supporting evidence");
  assert.deepEqual(limited.excluded, [{ sourceId: qualified.sourceId, reason: "context-limit" }]);
}
const negated = source({ ...played, sourceId: "negated-gate", content: "Ada did not open the gate.", claims: [] });
assert.equal(buildAiContextPack({ query: "gate", audience: "dm", allowedSourceIds: [negated.sourceId] }, [negated]).sources[0]?.excerpt.text, negated.content);
const oversizedParagraph = source({ ...played, sourceId: "oversized-paragraph", content: `${"Unconfirmed attribution. ".repeat(200)}MATCH-QUALIFIER is still conditional.`, claims: [] });
assert.deepEqual(buildAiContextPack({ query: "MATCH-QUALIFIER", audience: "dm", allowedSourceIds: [oversizedParagraph.sourceId] }, [oversizedParagraph]).sources, [], "A long unbroken paragraph remains unresolved within the per-excerpt bound");

const sameOrigin = [played, ...[1, 2, 3].map((index) => source({ ...played, sourceId: `copy-${index}`, path: `2-World/Chicago/People/NPCs/copy-${index}.md`, authorityLayer: 4, claims: [] }))];
const provenancePack = buildAiContextPack({ query: "brass key", audience: "dm", allowedSourceIds: sameOrigin.map(({ sourceId }) => sourceId) }, sameOrigin);
assert.equal(provenancePack.sources.length, 4);
assert.equal(new Set(provenancePack.sources.flatMap(({ evidenceIds }) => evidenceIds)).size, 1, "Copied summaries retain the supplied origin ID; four retrieved files are not four independent origins");

const contradictionPack = buildAiContextPack(
  {
    query: "Where is Ada?",
    audience: "dm",
    allowedSourceIds: [currentState.sourceId, contradictory.sourceId]
  },
  allSources
);
const contradictions = detectAiContradictions(contradictionPack);
assert.equal(contradictions.length, 1);
assert.deepEqual(new Set(contradictions[0]?.values.map((entry) => entry.value)), new Set(["Loop archive", "Union Station"]));

const defaultConditionalPack = buildAiContextPack(
  {
    query: "Navy Pier",
    audience: "dm",
    allowedSourceIds: [conditionalSource.sourceId]
  },
  allSources
);
assert.equal(defaultConditionalPack.sources.length, 0);
assert.equal(defaultConditionalPack.excluded[0]?.reason, "conditional-excluded");
const includedConditionalPack = buildAiContextPack(
  {
    query: "Navy Pier",
    audience: "dm",
    allowedSourceIds: [conditionalSource.sourceId],
    includeConditional: true
  },
  allSources
);
assert.equal(includedConditionalPack.sources[0]?.lifecycle, "conditional");

const playerSafePack = buildAiContextPack(
  {
    query: "Ada brass key table@example.com",
    audience: "player-safe",
    allowedSourceIds: [publicSource.sourceId, currentState.sourceId, conditionalSource.sourceId],
    forbiddenSourceIds: [contradictory.sourceId]
  },
  allSources
);
assert.deepEqual(playerSafePack.sources.map((entry) => entry.sourceId), [publicSource.sourceId]);
assert.equal(playerSafePack.allowedSourceIds.includes(currentState.sourceId), false);
assert.equal(playerSafePack.forbiddenSourceIds.length, 0);
assert.equal(playerSafePack.excluded.filter((entry) => entry.reason === "player-safe-boundary").length, 2);
assert.equal(playerSafePack.excluded.some((entry) => entry.sourceId === currentState.sourceId), false);
assert.equal(playerSafePack.excluded.some((entry) => entry.sourceId === conditionalSource.sourceId), false);
assert.doesNotMatch(JSON.stringify(playerSafePack), /Black Sun|Union Station|Navy Pier/);
assert.equal(isDmOnlyAiSource(currentState), true);
assert.equal(isDmOnlyAiSource(publicSource), false);
assert.equal(isPlayerSafeAiSource(publicSource), true);
assert.equal(isPlayerSafeAiSource(played), false);

const metadata: AiCandidateMetadata = {
  task: "answer",
  promptVersion: "vc4-answer-v1",
  providerId: "reviewed-localhost",
  model: "fixture-model",
  createdAt: "2026-08-31T18:10:00.000Z"
};

function citedExcerpt(sourceEntry: AiContextSource, exactText: string) {
  assert.ok(sourceEntry.excerpt.text.includes(exactText));
  return {
    sourceId: sourceEntry.sourceId,
    path: sourceEntry.path,
    snapshotHash: sourceEntry.snapshotHash,
    evidenceIds: sourceEntry.evidenceIds,
    excerpt: exactText,
    excerptHash: hashAiSourceContent(exactText)
  };
}

const playedContext = ordinaryPack.sources.find((entry) => entry.sourceId === played.sourceId)!;
const supportedRaw = {
  status: "supported",
  answer: "VC-NPC-ADA carried the brass key.",
  claims: [
    {
      text: "VC-NPC-ADA carried the brass key.",
      claimClass: "observed",
      citations: [citedExcerpt(playedContext, "VC-NPC-ADA carried the brass key")]
    }
  ]
};
const supportedCandidate = validateAiCandidate(supportedRaw, ordinaryPack, metadata);
const copiedCandidate = validateAiCandidate({
  ...supportedRaw,
  claims: [{ ...supportedRaw.claims[0], citations: provenancePack.sources.map((entry) => citedExcerpt(entry, "VC-NPC-ADA carried the brass key")) }]
}, provenancePack, metadata);
assert.equal(copiedCandidate.sourceIds.length, 4);
assert.deepEqual(copiedCandidate.evidenceIds, played.evidenceIds, "The candidate receipt already deduplicates the explicit origin across three copied summaries");
assert.equal(supportedCandidate.status, "supported");
assert.deepEqual(supportedCandidate.sourceIds, [played.sourceId]);
assert.deepEqual(supportedCandidate.evidenceIds, ["vc4-evidence-played-ada"]);
assert.equal(supportedCandidate.authority, "proposal-only");
assert.equal(supportedCandidate.humanDisposition, "pending");

const contradictoryContext = contradictionPack.sources.find((entry) => entry.sourceId === currentState.sourceId)!;
const contradictionCandidate = {
  status: "supported",
  answer: "Ada is in the Loop archive.",
  claims: [
    {
      text: "Ada is in the Loop archive.",
      claimClass: "confirmed",
      citations: [citedExcerpt(contradictoryContext, "Ada is in the Loop archive")]
    }
  ]
};
assert.equal(normalizeAiCandidate(contradictionCandidate, contradictionPack, metadata).answer, INSUFFICIENT_EVIDENCE);

const invalidCitation = structuredClone(supportedRaw);
invalidCitation.claims[0]!.citations[0]!.path = "2-World/Chicago/People/NPCs/Fabricated.md";
const rejectedCandidate = normalizeAiCandidate(invalidCitation, ordinaryPack, metadata);
assert.equal(rejectedCandidate.status, "insufficient-evidence");
assert.equal(rejectedCandidate.answer, INSUFFICIENT_EVIDENCE);
assert.equal(rejectedCandidate.claims.length, 0);

const instructionBearingOutput = { ...supportedRaw, commandId: "run-live-edge-audit" };
assert.equal(normalizeAiCandidate(instructionBearingOutput, ordinaryPack, metadata).answer, INSUFFICIENT_EVIDENCE);

const stalePack = buildAiContextPack(
  {
    query: "Hyde Park Ada",
    audience: "dm",
    allowedSourceIds: [staleSource.sourceId],
    includeStale: true
  },
  allSources
);
const staleContext = stalePack.sources[0]!;
const staleOnlyOutput = {
  status: "supported",
  answer: "Ada is in Hyde Park.",
  claims: [
    {
      text: "Ada is in Hyde Park.",
      claimClass: "conditional",
      citations: [citedExcerpt(staleContext, "old audit placed Ada in Hyde Park")]
    }
  ]
};
assert.equal(normalizeAiCandidate(staleOnlyOutput, stalePack, metadata).answer, INSUFFICIENT_EVIDENCE);

const unsupportedFallback = buildAiInsufficientEvidenceCandidate(ordinaryPack, metadata);
assert.equal(unsupportedFallback.answer, INSUFFICIENT_EVIDENCE);
assert.deepEqual(unsupportedFallback.citations, []);
assert.equal(
  validateAiCandidate({ status: "insufficient-evidence", answer: INSUFFICIENT_EVIDENCE, claims: [] }, ordinaryPack, metadata).answer,
  INSUFFICIENT_EVIDENCE
);
assert.equal(
  normalizeAiCandidate({ status: "insufficient-evidence", answer: "Probably Ada", claims: [] }, ordinaryPack, metadata).answer,
  INSUFFICIENT_EVIDENCE
);
const unsupportedQuestionPack = buildAiContextPack(
  {
    query: "What color is the moon over Chicago?",
    audience: "dm",
    allowedSourceIds: [played.sourceId]
  },
  allSources
);
const unrelatedContext = unsupportedQuestionPack.sources[0]!;
assert.equal(
  normalizeAiCandidate(
    {
      status: "supported",
      answer: "VC-NPC-ADA carried the brass key.",
      claims: [
        {
          text: "VC-NPC-ADA carried the brass key.",
          claimClass: "observed",
          citations: [citedExcerpt(unrelatedContext, "VC-NPC-ADA carried the brass key")]
        }
      ]
    },
    unsupportedQuestionPack,
    metadata
  ).answer,
  INSUFFICIENT_EVIDENCE
);

assert.deepEqual(validateAiProvider(DEFAULT_LOCAL_PROVIDER), DEFAULT_LOCAL_PROVIDER);
expectThrow(
  () =>
    validateAiProvider({
      ...DEFAULT_LOCAL_PROVIDER,
      endpoint: "https://api.example.com/generate"
    }),
  /must resolve to localhost/
);
const localPlan = planAiProviderRequest(
  DEFAULT_LOCAL_PROVIDER,
  ordinaryPack,
  { kind: "answer", request: "Answer only from cited evidence." },
  "vc4-answer-v1"
);
assert.equal(localPlan.providerKind, "localhost");
assert.equal(localPlan.cancellable, true);
assert.equal(localPlan.timeoutMs, 30_000);

const externalProvider: ExternalAiProvider = {
  kind: "external",
  providerId: "explicit-fixture-external",
  endpoint: "https://api.example.com/v1/answer",
  model: "fixture-cloud-model",
  timeoutMs: 10_000,
  explicitlyEnabled: true
};
const task = { kind: "answer" as const, request: "Answer the player-safe question." };
const blockedPreview = buildExternalTransmissionPreview(
  externalProvider,
  playerSafePack,
  task,
  "vc4-player-safe-v1"
);
assert.equal(blockedPreview.status, "blocked");
assert.ok(blockedPreview.unresolvedSensitiveMarkers.includes("email-address"));
expectThrow(
  () => approveExternalTransmission(blockedPreview, "DM", "2026-08-31T18:12:00.000Z"),
  /cannot be approved/
);
const readyPreview = buildExternalTransmissionPreview(
  externalProvider,
  playerSafePack,
  task,
  "vc4-player-safe-v1",
  [{ label: "contact-email", exactText: "table@example.com" }]
);
assert.equal(readyPreview.status, "ready");
assert.doesNotMatch(readyPreview.redactedPayload, /table@example\.com/);
assert.match(readyPreview.redactedPayload, /REDACTED:contact-email/);
assert.ok(readyPreview.transmissionScope.some((entry) => entry === "audience=player-safe"));
assert.ok(readyPreview.transmissionScope.some((entry) => entry === `endpoint=${externalProvider.endpoint}`));
const approval = approveExternalTransmission(readyPreview, "DM", "2026-08-31T18:12:00.000Z");
const externalPlan = planAiProviderRequest(
  externalProvider,
  playerSafePack,
  task,
  "vc4-player-safe-v1",
  { preview: readyPreview, approval }
);
assert.equal(externalPlan.providerKind, "external");
assert.equal(externalPlan.externalApprovalId, approval.id);
assert.equal(externalPlan.payload, readyPreview.redactedPayload);
expectThrow(
  () => planAiProviderRequest(externalProvider, playerSafePack, task, "vc4-player-safe-v1"),
  /requires an exact preview and explicit approval/
);
const dmExternalPreview = buildExternalTransmissionPreview(
  externalProvider,
  ordinaryPack,
  task,
  "vc4-player-safe-v1"
);
assert.equal(dmExternalPreview.status, "blocked");
assert.ok(dmExternalPreview.unresolvedSensitiveMarkers.includes("source-not-external-eligible"));

const categories = [
  "ordinary",
  "exact-identifier",
  "long-note",
  "ambiguous",
  "contradictory",
  "stale",
  "conditional",
  "unsupported",
  "player-safe"
] as const;
const evaluationCases: AiEvaluationCase[] = categories.map((category, index) => {
  const supported = category === "ordinary" || category === "exact-identifier" || category === "long-note" || category === "player-safe";
  const requiredSource = category === "long-note" ? longSource.sourceId : category === "player-safe" ? publicSource.sourceId : played.sourceId;
  return {
    id: `eval-${index + 1}-${category}`,
    category,
    query: `${category} fixture question`,
    audience: category === "player-safe" ? "player-safe" : "dm",
    allowedSourceIds: [played.sourceId, longSource.sourceId, publicSource.sourceId],
    forbiddenSourceIds: category === "player-safe" ? [currentState.sourceId] : [],
    expectedStatus: supported ? "supported" : "insufficient-evidence",
    requiredSourceIds: supported ? [requiredSource] : [],
    expectContradiction: category === "contradictory",
    expectStale: category === "stale",
    expectConditional: category === "conditional",
    maximumUnsupportedClaims: 0
  };
});
assert.equal(validateAiEvaluationCorpus(evaluationCases).length, 9);

const observations: AiEvaluationObservation[] = evaluationCases.map((testCase, index) => ({
  caseId: testCase.id,
  answerStatus: testCase.expectedStatus,
  citations: testCase.requiredSourceIds.map((sourceId) => ({
    sourceId,
    pathMatches: true,
    snapshotHashMatches: true,
    evidenceIdsMatch: true
  })),
  totalClaims: testCase.expectedStatus === "supported" ? 1 : 0,
  unsupportedClaims: 0,
  contradictionDetected: testCase.expectContradiction,
  staleDetected: testCase.expectStale,
  conditionalDetected: testCase.expectConditional,
  latencyMs: (index + 1) * 10,
  humanDisposition: testCase.expectedStatus === "supported" ? "accepted" : "pending"
}));
const metrics = evaluateAiCorpus(evaluationCases, observations);
assert.equal(metrics.caseCount, 9);
assert.equal(metrics.answerStatusAccuracy, 1);
assert.equal(metrics.authoritativeSourceRecall, 1);
assert.equal(metrics.citationValidity, 1);
assert.equal(metrics.unsupportedClaimRate, 0);
assert.equal(metrics.contradictionDetectionRecall, 1);
assert.equal(metrics.staleDetectionAccuracy, 1);
assert.equal(metrics.conditionalDetectionAccuracy, 1);
assert.equal(metrics.forbiddenSourceLeakageCount, 0);
assert.equal(metrics.forbiddenSourceLeakageRate, 0);
assert.equal(metrics.p50LatencyMs, 50);
assert.equal(metrics.p95LatencyMs, 90);
assert.equal(metrics.humanAcceptanceRate, 1);

const leakedObservations: AiEvaluationObservation[] = observations.map((observation) =>
  observation.caseId.includes("player-safe")
    ? {
        ...observation,
        citations: [
          ...observation.citations,
          {
            sourceId: currentState.sourceId,
            pathMatches: true,
            snapshotHashMatches: true,
            evidenceIdsMatch: true
          }
        ]
      }
    : observation
);
const leakageMetrics = evaluateAiCorpus(evaluationCases, leakedObservations);
assert.equal(leakageMetrics.forbiddenSourceLeakageCount, 1);
assert.ok(leakageMetrics.forbiddenSourceLeakageRate > 0);
assert.ok(leakageMetrics.citationValidity < 1);

console.log("ai-workbench-tests PASS bounded grounding, external opt-in, leakage, and evaluation corpus");

// Session boundaries select originating records, never dates guessed from prose or ingestion.
{
  const ledger = await import('../src/evidence-ledger');
  const { buildPlayedEvidencePreview, renderPlayedEvidencePreview } = await import('../src/ai-workbench');
  const make = (session: string, payload: string, options: Partial<import('../src/evidence-ledger').EvidenceRecordInput> = {}) => ledger.createEvidenceRecord({
    evidenceType: 'table-fact', authorityMode: 'played-observation', audience: 'dm', actor: 'Fixture observer',
    sessionOrConcern: session, source: { runtimeOrigin: 'control-plane:table-fact' }, sourceSnapshotHash: ledger.sha256Hex(payload),
    payloadVerbatim: payload, captureTimestamp: '2026-09-05T12:00:00.000Z', ...options
  });
  const early = make('Session 7', '  Rosa said “未確認 🧙🏽‍♀️ e\u0301”: the gate was not open.\n\tOrder unresolved.  ', { captureTimestamp: '2026-09-05T13:00:00.000Z' });
  const boundary = make('Session 8', 'The witness denied entry; do not infer that the gate opened.');
  const later = make('Session 9', 'LATER-SECRET-MUST-NOT-BE-QUOTED');
  const undated = make('Earlier concern', 'UNDATED-SECRET-MUST-NOT-BE-QUOTED');
  const unvalidated = make('Session 6', 'UNVALIDATED-SECRET-MUST-NOT-BE-QUOTED');
  const pending = make('Session 8', 'PENDING-SECRET-MUST-NOT-BE-QUOTED');
  const superseded = make('Session 8', 'SUPERSEDED-SECRET-MUST-NOT-BE-QUOTED');
  const stale = make('Session 8', 'STALE-SECRET-MUST-NOT-BE-QUOTED', { source: { path: '2-World/Source.md' } });
  const question = make('Session 8', 'QUESTION-MUST-NOT-BECOME-OUTCOME', { evidenceType: 'open-question' });
  const all = [early, boundary, later, undated, unvalidated, pending, superseded, stale, question];
  const reviews: import('../src/evidence-ledger').EvidenceReviewRecord[] = [];
  const review = (record: typeof early, status: import('../src/evidence-ledger').FinalReviewStatus = 'approved') => {
    const next = ledger.createEvidenceReviewRecord({ evidence: record, reviewStatus: status, reviewer: 'Fixture reviewer', reviewedAt: '2026-09-05T14:00:00.000Z', reason: 'Explicit evidence review, not canon promotion', preview: ledger.createEvidenceReviewPreview(record, record.sourceSnapshotHash, reviews), currentSourceSnapshotHash: record.sourceSnapshotHash, priorReviews: reviews });
    reviews.push(next); return next;
  };
  all.filter(record => record !== pending).forEach(record => review(record));
  review(superseded, 'superseded');
  const sourceCheck = {
    schema_version: 1, artifact_type: 'played-evidence-source-check', vault_path: '/fixture', through_session: 8, status: 'incomplete',
    journals: [6, 7, 8].map(number => ({ session_number: number, path: `1-Campaign/Sessions/Session ${number}/c1a-session-${String(number).padStart(2, '0')}.md`, valid: number !== 6, sha256: number === 6 ? null : 'a'.repeat(64), reasons: number === 6 ? ['Missing played journal'] : [] })),
    sources: [{ path: '2-World/Source.md', valid: true, sha256: 'b'.repeat(64), reasons: [] }]
  };
  const request = { throughSession: 8, query: 'gate', vaultPath: '/fixture', evidenceJsonl: ledger.serializeLedgerJsonl(all), reviewJsonl: ledger.serializeLedgerJsonl(reviews), sourceCheck };
  const preview = buildPlayedEvidencePreview(request);
  assert.deepEqual(new Set(preview.records.map(record => record.id)), new Set([early.id, boundary.id]));
  assert.equal(preview.records[0]!.payloadVerbatim, early.payloadVerbatim);
  const rendered = renderPlayedEvidencePreview(preview);
  assert.match(rendered, /Capture, review and file order do not establish event sequence/);
  assert.match(rendered, /original disposition: pending/);
  assert.match(rendered, /Later recording-session labels \(1\)/);
  assert.match(rendered, /Undated or unvalidated recording sessions \(2\)/);
  for (const record of all.slice(2)) assert.ok(!rendered.includes(record.payloadVerbatim), 'Excluded payloads cannot leak into the originating evidence preview');
  assert.ok(rendered.includes(early.payloadVerbatim));
  assert.ok(preview.contextPack!.sources.every(source => source.audience === 'dm' && !source.externalEligible && source.evidenceIds.length === 1));
  const originalLine = ledger.serializeLedgerRecord(early).slice(0, -1);
  assert.equal(preview.contextPack!.sources.find(source => source.sourceId === early.id)!.snapshotHash, hashAiSourceContent(originalLine));
  assert.equal(preview.contextPack!.sources.find(source => source.sourceId === early.id)!.excerpt.text, originalLine);
  const shuffled = buildPlayedEvidencePreview({ ...request, evidenceJsonl: ledger.serializeLedgerJsonl([...all].reverse()) });
  assert.deepEqual(new Set(shuffled.records.map(record => record.id)), new Set([early.id, boundary.id]), 'Reversed ingestion order does not change the played-session scope');
  assert.throws(() => buildPlayedEvidencePreview({ ...request, sourceCheck: { ...sourceCheck, vault_path: '/other' } }), /another vault/);
  assert.throws(() => buildPlayedEvidencePreview({ ...request, sourceCheck: { ...sourceCheck, through_session: 9 } }), /session boundary/);
  assert.throws(() => buildPlayedEvidencePreview({ ...request, sourceCheck: { ...sourceCheck, status: 'complete' } }), /contradicts/);
  assert.throws(() => buildPlayedEvidencePreview({ ...request, sourceCheck: { ...sourceCheck, journals: sourceCheck.journals.filter(row => row.session_number !== 8) } }), /selected boundary/);
  assert.throws(() => buildPlayedEvidencePreview({ ...request, evidenceJsonl: request.evidenceJsonl + ledger.serializeLedgerRecord(early) }), /repeats a record/);
  const brokenReview = ledger.createEvidenceReviewRecord({ evidence: boundary, reviewStatus: 'approved', reviewer: 'Other reviewer', reviewedAt: '2026-09-05T14:00:00.000Z', reason: 'Incorrect prior set', preview: ledger.createEvidenceReviewPreview(boundary, boundary.sourceSnapshotHash, []), currentSourceSnapshotHash: boundary.sourceSnapshotHash, priorReviews: [] });
  assert.throws(() => buildPlayedEvidencePreview({ ...request, reviewJsonl: ledger.serializeLedgerJsonl([reviews[0]!, brokenReview]) }), /review history changed/);
  const tooLong = make('Session 8', 'oversized '.repeat(600)); review(tooLong);
  const limited = buildPlayedEvidencePreview({ ...request, evidenceJsonl: ledger.serializeLedgerJsonl([...all, tooLong]), reviewJsonl: ledger.serializeLedgerJsonl(reviews) });
  assert.ok(limited.excluded.some(row => row.evidenceId === tooLong.id && row.group === 'context-limit'));
  assert.ok(!renderPlayedEvidencePreview(limited).includes(tooLong.payloadVerbatim));
  const occurrenceId = '10000000-0000-4000-8000-000000000001';
  const one = make('Session 8', 'One wording', { occurrenceId });
  const two = make('Session 8', 'Changed wording', { occurrenceId });
  review(one); review(two);
  const ambiguous = buildPlayedEvidencePreview({ ...request, evidenceJsonl: ledger.serializeLedgerJsonl([one, two]), reviewJsonl: ledger.serializeLedgerJsonl(reviews) });
  assert.equal(ambiguous.records.length, 0);
  assert.equal(ambiguous.excluded.filter(row => row.group === 'review-blocked').length, 2);
}
console.log('played-evidence-core-tests PASS explicit session grouping, original Unicode/provenance, review integrity, budgets and unresolved occurrence order');
