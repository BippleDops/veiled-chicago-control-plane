# Veiled Chicago Control Plane 1.4

## Intent

Version 1.4 hardens existing operating contracts without choosing campaign direction or expanding mutation authority. Versions 1.4.0 and 1.4.1 preserve all 56 version 1.3 action IDs; patch 1.4.2 adds one reviewed native declaration-selector workflow for 57 total actions.

## Command search

- `ControlActionSearchModal.getSuggestions(query)` must call the shared `rankActionsForSearch` model with the current query.
- Favorite and recent boosts remain inputs to both empty and non-empty searches.
- The modal must not discover commands or execute an ID outside the compiled action registry.

## Action-source policy

Every compiled action has typed `allowedSources` drawn from `view`, `block`, `command`, and `protocol`.

- The first-party view and registered Obsidian command remain valid sources for all compiled actions.
- Protocol access remains opt-in through the existing `protocolSafe` registry field.
- Markdown `vcg-control` blocks may expose only `view`, `note`, and `dynamic-note` actions.
- Markdown must not directly expose workflows, Obsidian commands, integrations, external URLs, recording, terminal or process actions, or scripts.
- The parser and the final dispatcher both enforce source policy. A parser bypass therefore cannot weaken the dispatch boundary.

`vcg-control` inputs are limited to 4,096 characters, 64 lines, a 120-character title, a 240-character subtitle, and 12 unique compiled actions.

## Active session selection

`set-active-session-room` opens a native fuzzy chooser populated only from existing `TFolder` direct children of `1-Campaign/Sessions`.

- Future-planning, archive, the aggregate `1-Campaign/Sessions/Future Sessions` folder, nested, missing, and non-folder paths are excluded.
- The chosen folder is looked up again and normalized immediately before settings are saved.
- Stored settings are looked up and normalized again before display and whenever availability, live state, or a workflow consumes them. A stale stored path is labelled unavailable rather than presented as the active room, and remains explicitly clearable.
- Renaming or deleting a selected folder makes the active-room contract unavailable; filenames and chronology are never inferred.

## RUN evidence contract

Every RUN proposal binds a byte-stable Current State snapshot from `1-Campaign/DM/Current State of Affairs.md` and derives the displayed latest-played label from its exact `last_played_record` wikilink.

Player authority:

- Decision Intake is a second bound evidence source.
- A standalone `vcg:declaration <id>` marker must be followed by its native append record, including speaker, verbatim wording, reviewed disposition, and the exact `Status: Player-authored evidence, not canon.` line.
- Reviewed dispositions are `accepted`, `combined`, `delegated`, `deferred`, and `player-named`; only `accepted`, `combined`, `delegated`, and `player-named` authorize a RUN.
- One structurally complete activating declaration is unambiguous. More than one declaration requires a reviewed standalone `vcg:selection <declaration-id>` receipt.
- Selection receipts are append-only. The latest marker is current direction and prior markers remain audit history; every marker must name a declaration in the same source.
- Duplicate declaration IDs, missing selection for multiple declarations, malformed or unknown selectors, inactive dispositions, and markers in fenced or indented code fail closed.

DM live-handoff authority:

- `deployment_mode` must equal `dm-selected-from-live-handoff`.
- `selected_lead` must be one safe scalar identifier.
- Both fields must come from the same Current State contents bound by the proposal.
- This authority never asserts or fabricates player wording.

Exactly one authority is permitted. The proposal remains draft/future and human-reviewed; it does not promote canon.

## Bounded material contract

- Backdrop blur is capped at 18px and belongs only to the short application header, mobile bottom navigation, and floating More panel.
- Persistent route/context rails, ordinary cards, routers, favorites, recents, and entity controls remain opaque tonal surfaces.
- Route display titles are compact, and running actions use a quiet two-pixel signal datum plus authored state text instead of a decorative hazard field.
- Reduced-transparency, forced-colors, and print fallbacks continue to remove backdrop work.

## 1.4.1 core Web Viewer migration

Patch 1.4.1 preserves all 56 action IDs and removes the Custom Frames dependency from `open-veiled-map`, `open-5etools`, and `open-kobold-club`.

- The map route resolves only the existing credential-free loopback `mapUrl` contract.
- 5eTools resolves only `https://5e.tools/`; Kobold+ resolves only `https://koboldplus.club/`.
- A matching existing `webviewer` leaf is revealed by canonical URL. Otherwise one new tab receives the first-party input `{ type: "webviewer", state: { url, navigate: true } }`; `mode` is treated only as Web Viewer output state.
- The view type is checked immediately after `setViewState`, then the canonical persisted URL is polled for at most two seconds before reveal. This accommodates Web Viewer's asynchronous state commit without accepting a changed URL.
- Invalid, changed, credential-bearing, non-HTTP(S), or non-loopback map URLs fail before leaf creation. Type rejection, URL drift, timeout, or plugin unload detaches a newly created leaf and reports a failed action. The controller checks unload state before creation and after every awaited set, poll, and reveal boundary.
- Same-URL concurrent requests share one activation promise, while a previously committed matching leaf is revealed instead of duplicated.
- All three routes remain integrations, remain available only through their compiled first-party/command/protocol sources, and remain forbidden in Markdown control blocks.
- The interface-capability registry now names Obsidian Web Viewer as the built-in owner; Custom Frames is no longer required.

## 1.4.2 declaration-selection contract

Patch 1.4.2 adds one reviewed workflow, `select-player-declaration`, without granting note content or automation any new execution authority.

- The native selector reads the active room's actual declaration records and offers their IDs, speakers, dispositions, and bounded verbatim wording; it begins with an empty choice and never chooses on behalf of players.
- Review appends one standalone `vcg:selection <declaration-id>` receipt with the previous selection, intake snapshot hash, and audit detail. It never replaces earlier declarations or selections.
- RUN resolution uses the latest selector, binds the selected declaration's exact wording and disposition, and rejects unknown, malformed, duplicate, unclassified, or inactive evidence.
- `select-player-declaration` is a workflow action and remains unavailable to Markdown `vcg-control` blocks.
- The active-room chooser and stored-room validation reject the aggregate `Future Sessions` direct child as well as future-planning and archive folders.

## Acceptance

`npm run verify` must prove strict type checking, source-policy/parser limits, query wiring, session-folder guards, declaration disposition and append-only selection-history failures, fixed Web Viewer URL and singleton-leaf contracts, distributable rebuild, version alignment, and the 57-action registry.
