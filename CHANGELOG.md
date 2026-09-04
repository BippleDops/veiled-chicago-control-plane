# Changelog

## Unreleased local verification - 2026-09-04

- Revalidate every player handoff through the transitive exporter, including reveal and cached previews.
- Contain modal keyboard focus, restore visible error focus, and preserve all required session tabs regardless of the ordinary new-tab preference.
- Complete the native session lifecycle only through a reviewed proposal bound to a fresh, verified applied closeout receipt; reject stale, mismatched or forged evidence and leave canonical owners unchanged.
- Support the vault's explicit reviewed no-owner-change receipt contract while preserving normal transaction hashes and authority gates.
- Correct narrow native action sizing, status-bar clearance and More-menu placement; preserve the original desktop and mobile boundaries.

## 1.5.0 - 2026-08-31

- Add the local-first Veiled Chicago 4.0 evidence ledger with append-only fact, selection, question, ruling, proposal, and review commands; duplicate, stale, malformed, mixed, conflicting, and changed-source evidence fails closed.
- Add the resumable session lifecycle compiler, deterministic context manifests, required-surface reuse, restart recovery, closeout proposal packets, and reconciliation queue.
- Add contextual live-table operations with visible receipts and individually disableable integration fallbacks for maps, encounters, audio, and handoff.
- Add deterministic reviewed world-state change analysis with exact diffs, stale/conflict guards, transactional apply, and byte-for-byte rollback manifests.
- Add an offline-safe, provider-neutral AI workbench and evaluation corpus; localhost is preferred, external transmission requires opt-in and redaction, and player-safe packs redact excluded source identifiers.
- Preserve all prior action IDs and the four-root authority/privacy model; AI and generated preparation cannot unlock a RUN or mutate canon.

## 1.4.2 - 2026-08-31

- Reject the aggregate `1-Campaign/Sessions/Future Sessions` folder anywhere the active-room chooser or stored selection is validated.
- Bind player-declaration markers to their reviewed speaker, verbatim wording, and disposition; only `accepted`, `combined`, `delegated`, and `player-named` authorize a RUN, while `deferred`, missing, or unclassified dispositions fail closed.
- Add `select-player-declaration`, a native reviewed workflow that lists actual declaration IDs and appends an auditable standalone `vcg:selection <declaration-id>` receipt without replacing prior direction history.
- Resolve append-only selection history from its latest marker while rejecting malformed or unknown selectors, duplicate declaration IDs, missing selection for multiple declarations, and inactive dispositions.
- Preserve the navigation-only Markdown boundary: Markdown cannot execute declaration capture or selection workflows.

## 1.4.1 - 2026-08-31

- Preserve all 56 action IDs while moving the map, 5eTools, and Kobold+ adapters from Custom Frames commands to Obsidian's core Web Viewer.
- Reuse and reveal an existing `webviewer` leaf with the same canonical URL, or open one tab with first-party `{ url, navigate: true }` input when no match exists; validate type immediately and boundedly await the asynchronous persisted URL.
- Keep the local map credential-free and loopback-only; bind 5eTools and Kobold+ to two fixed HTTPS allowlist entries and fail closed before leaf creation on any URL drift.
- Single-flight same-URL activation prevents duplicate tabs; type rejection, URL timeout, and plugin unload detach only the newly created leaf.
- Remove Custom Frames from the current interface-capability contract without weakening the navigation-only Markdown source policy.

## 1.4.0 - 2026-08-30

- Wire native command-search suggestions to the complete query-aware ranking model while preserving favorite and recent boosts.
- Compile a typed action-source policy and enforce it again at dispatch; Markdown controls are limited to fixed first-party and vault-note navigation and cannot expose workflows, commands, integrations, external URLs, recording, processes, or scripts.
- Bound `vcg-control` parsing by source size, line count, text lengths, action count, and unique action IDs.
- Replace free-text active-room entry with a native fuzzy chooser over existing direct-child session folders, then revalidate the folder at selection, availability, and workflow use.
- Revalidate stored active-room settings before presenting them as selected; stale paths are labelled unavailable and remain clearable.
- Bind every RUN proposal to Current State, add Decision Intake to the player-authority read set, and require one explicit standalone `vcg:selection` marker when multiple declaration markers exist.
- Limit glass blur to short bounded chrome, cap it at 18px, compact route titles, and replace loud running treatment with a two-pixel signal datum.
- Preserve all 56 compiled action IDs and the proposal-only, human-reviewed execution boundary.

## 1.3.2 - 2026-08-30

- Preserve the parent process environment while enforcing `PYTHONDONTWRITEBYTECODE=1` at both Python launch boundaries.
- Add executable and source/distributable regressions for inherited environment variables and no-bytecode enforcement.

## 1.3.1 - 2026-08-30

- Hide the in-app skip link with the standard visually-hidden pattern until it receives keyboard focus.
- Repair the observed-context live-truth metric grid so metric wrappers cannot collapse the value column.
- Consolidate glass enhancement into one late cascade layer while preserving opaque fallbacks and reduced-transparency overrides.
- Add source-level style contracts for skip-link visibility, metric layout, glass ownership, and preference ordering.

## 1.3.0 - 2026-08-29

- Add a validated first-party startup surface that reuses an existing Control Plane leaf or opens one tab through a concurrency guard.
- Preserve all 55 version 1.2 action IDs and add only `open-omnisearch`, bound to the verified `omnisearch:show-modal` command.
- Group dense route actions by their compiled taxonomy and add an interface-capability registry with owners, local status, and replacement boundaries.
- Add a non-executable `ad-statblock` Markdown renderer with plain-text titles and neutralized HTML, embeds, fenced processors, Dataview expressions, and Meta Bind directives.
- Repair narrow-layout More disclosure Escape/focus behavior, status-region semantics, silent ambient refresh, and debounced, explicitly associated entity results.
- Move leaf-dependent reflow to container queries, remove parent opacity from unavailable controls, correct runtime heading selectors, and add statblock print/forced-color/reduced-transparency support.
- Add startup, grouping, disclosure, statblock-sanitization, capability, and source-level release-contract tests.
- Disambiguate the live `Runtime & Tool Health` view from the note-backed `Vault Content Health` dashboard without changing either command ID or target.
- Generalize the RUN gate to require exactly one source-citing selection authority: a standalone non-code player-declaration marker or exact same-snapshot Current State DM-selected live-handoff fields; incomplete, ambiguous, spoofed, or post-review-changed evidence fails closed without implying player intent.

## 1.2.0 - 2026-08-29

- Replace the single scrolling dashboard with a responsive six-route application shell and observed-context pane.
- Add native fuzzy command search, validated favorites and recent actions, explicit action verbs, and bounded route history.
- Add a lazy cached-frontmatter entity navigator scoped to compiled NPC, location, faction, item, and session roots.
- Add fixed adapters for Quick Switcher, Bookmarks, Workspaces, Audio Recorder, and four native Bases surfaces.
- Preserve every 1.1 action ID, setting, workflow guard, transaction boundary, protocol allowlist, and campaign-authority rule.
- Expand the registry to 55 compiled actions and add route, search, settings-normalization, and entity-index tests.
- Add narrow-leaf bottom navigation, context drawer behavior, coarse-pointer targets, forced-colors support, and reduced-transparency handling.

## 1.1.0 - 2026-08-29

- Add the dynamic Live Edge Router and explicit active-session registry.
- Add schema-driven note creation and preview-gated, rollback-aware mutation transactions.
- Add session-room scaffolding, preflight, declaration, RUN, readiness, event, promotion-review, and transcription-request workflows.
- Add six guarded AI context configurations, proposal-only capability policy, runtime health, and transaction receipts.
- Add singleton note routing and expand the fixed action surface without weakening protocol or process allowlists.
- Add focused operating-policy tests and the fifty-feature delivery map.
- Centralize and migrate every vault path to the live `1-Campaign` / `2-World` / `3-Library` / `9-System` hierarchy.
- Harden transaction preflight, atomic append baselines, content-verified rollback, modal lifecycle, wrapper result validation, accessibility, protocol safety, CI bundle drift, and secret/temp ignores.
- Bind reviewed execution to displayed target kind/hash/size/mtime baselines and add focus-managed, programmatically associated required-field errors.
- Align feature reporting to the canonical `NAV-01` through `GOV-10` taxonomy through `feature-contract.json`.

## 1.0.0 - 2026-08-29

- Add the semantic campaign control-plane view and `vcg-control` Markdown blocks.
- Add automatic workflow profiles and semantic note attributes.
- Add 30 fixed navigation, Obsidian-command, integration, and local-script actions.
- Add guarded URI and Local REST API command integration.
- Add the allowlisted POSIX automation companion with validated map-process ownership.
- Add responsive, reduced-motion, high-contrast, and forced-colors styling.
- Publish the first BRAT-compatible release bundle.
