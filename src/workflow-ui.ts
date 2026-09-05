import { App, Modal, Notice, Setting, TFile, TFolder } from "obsidian";
import { registerModalFocusTrap } from "./modal-focus";

import {
  buildTargetBaseline,
  operationTargetPrecondition,
  validateProposal,
  validateReviewedProposal,
  type MutationProposal,
  type ReviewedMutationProposal,
  type ReviewedTargetBaseline
} from "./operating";

export type WorkflowField =
  | {
      id: string;
      label: string;
      description?: string;
      type: "text" | "textarea";
      required?: boolean;
      placeholder?: string;
      value?: string;
      readOnly?: boolean;
    }
  | {
      id: string;
      label: string;
      description?: string;
      type: "select";
      required?: boolean;
      value?: string;
      options: Readonly<Record<string, string>>;
    }
  | {
      id: string;
      label: string;
      description?: string;
      type: "toggle";
      required?: boolean;
      value?: boolean;
    };

export type WorkflowValues = Record<string, string | boolean>;

export interface WorkflowSecondaryAction {
  readonly label: string;
  readonly onSubmit: () => Promise<void> | void;
}

export interface WorkflowDraftHooks {
  readonly description: () => string;
  readonly recovery?: { readonly values: WorkflowValues; readonly blockedReason: string | null };
  readonly frozen: () => boolean;
  readonly onChange: (values: WorkflowValues) => Promise<void>;
  readonly onDiscard: () => Promise<void>;
}

export class EvidencePreviewModal extends Modal {
  private bodyEl: HTMLElement | null = null;
  private statusEl: HTMLElement | null = null;
  private readonly opener: HTMLElement | null;

  constructor(app: App, private readonly text: string, private readonly onDismiss: () => void) {
    super(app);
    registerModalFocusTrap(this);
    this.opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }

  onOpen(): void {
    this.modalEl.addClass("vc-control-workflow-modal");
    this.titleEl.setText("Played-session evidence · DM preview");
    this.titleEl.id = `vcg-evidence-preview-${crypto.randomUUID()}`;
    this.modalEl.setAttr("aria-labelledby", this.titleEl.id);
    this.contentEl.createEl("p", { text: "Read-only originating evidence. Nothing was sent, written to canon, or submitted to a model." });
    this.bodyEl = this.contentEl.createEl("pre", { cls: "vc-control-player-text", text: this.text, attr: { tabindex: "0", "aria-label": "Played-session evidence snapshot" } });
    this.statusEl = this.contentEl.createEl("p", { attr: { role: "status", "aria-live": "polite" } });
    const close = this.contentEl.createEl("button", { text: "Close preview" });
    close.type = "button";
    close.addEventListener("click", () => this.close());
  }

  invalidate(): void {
    this.bodyEl?.setText("This evidence snapshot is no longer current.");
    this.statusEl?.setText("A vault source changed. Close this preview and generate a fresh one.");
  }

  onClose(): void {
    this.onDismiss();
    this.contentEl.empty();
    restoreDurableFocus(this.opener, this.opener?.dataset.vcFocus ?? null, this.modalEl);
  }
}

export class PlayerPreviewModal extends Modal {
  private readonly opener: HTMLElement | null;
  private closed = false;
  private stale = false;
  private bodyEl: HTMLElement | null = null;
  private statusEl: HTMLElement | null = null;
  private copyButton: HTMLButtonElement | null = null;

  constructor(
    app: App,
    private readonly publicTitle: string,
    private readonly recipientContext: string,
    private readonly text: string,
    private readonly recheckText: () => Promise<string>,
    private readonly onDismiss: () => void = () => undefined
  ) {
    super(app);
    registerModalFocusTrap(this);
    this.opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }

  onOpen(): void {
    this.modalEl.addClass("vc-control-workflow-modal", "vc-control-player-preview");
    this.titleEl.id = `vcg-player-preview-${crypto.randomUUID()}`;
    this.titleEl.setText(this.publicTitle);
    this.modalEl.setAttr("aria-labelledby", this.titleEl.id);
    this.contentEl.createEl("p", { cls: "vc-control-workflow-intro", text: this.recipientContext });
    this.contentEl.createEl("p", { text: "Only this preview is prepared for the whole party. Other Obsidian panes may contain DM material." });
    // Text rendering keeps vault links, HTML and plugin instructions inert.
    const body = this.contentEl.createEl("pre", {
      cls: "vc-control-player-text",
      text: this.text,
      attr: { tabindex: "0", "aria-label": "Reviewed player text" }
    });
    const status = this.contentEl.createEl("p", { attr: { role: "status", "aria-live": "polite" } });
    this.bodyEl = body;
    this.statusEl = status;
    const actions = this.contentEl.createDiv({ cls: "vc-control-confirm-actions" });
    const close = actions.createEl("button", { text: "Close preview" });
    close.type = "button";
    close.addEventListener("click", () => this.close());
    const copy = actions.createEl("button", { text: "Recheck and copy player text" });
    this.copyButton = copy;
    copy.type = "button";
    copy.addEventListener("click", async () => {
      if (copy.disabled || this.closed || this.stale) return;
      const ownerDocument = copy.ownerDocument;
      const hadCopyFocus = ownerDocument.activeElement === copy;
      let focusMoved = false;
      copy.disabled = true;
      // Disabling a focused native button can move focus to BODY. Any later
      // navigation belongs to the user and must not be undone on completion.
      const preserveNewFocus = () => { focusMoved = true; };
      ownerDocument.addEventListener("focusin", preserveNewFocus, true);
      ownerDocument.addEventListener("pointerdown", preserveNewFocus, true);
      ownerDocument.addEventListener("keydown", preserveNewFocus, true);
      ownerDocument.defaultView?.addEventListener("blur", preserveNewFocus);
      status.setText("Checking current release status…");
      try {
        const text = await this.recheckText();
        if (this.closed || this.stale) return;
        await navigator.clipboard.writeText(text);
        if (this.closed || this.stale) return;
        status.setText("Reviewed player text copied. Nothing was sent.");
      } catch {
        if (!this.closed) this.invalidate();
      } finally {
        ownerDocument.removeEventListener("focusin", preserveNewFocus, true);
        ownerDocument.removeEventListener("pointerdown", preserveNewFocus, true);
        ownerDocument.removeEventListener("keydown", preserveNewFocus, true);
        ownerDocument.defaultView?.removeEventListener("blur", preserveNewFocus);
        if (!this.closed) {
          copy.disabled = this.stale;
          if (!this.stale && hadCopyFocus && !focusMoved && ownerDocument.activeElement === ownerDocument.body && this.modalEl.isConnected) {
            copy.focus({ preventScroll: true });
          }
        }
      }
    });
    window.setTimeout(() => { if (!this.closed) body.focus(); }, 0);
  }

  invalidate(): void {
    if (this.closed) return;
    this.stale = true;
    this.bodyEl?.setText("This preview is no longer current.");
    this.bodyEl?.setAttr("aria-label", "Stale player preview");
    this.statusEl?.setText("Preview is stale. Copy blocked. Close it and generate a fresh preview from the operator workflow.");
    if (this.copyButton) this.copyButton.disabled = true;
  }

  onClose(): void {
    this.closed = true;
    this.onDismiss?.();
    this.contentEl.empty();
    restoreDurableFocus(this.opener, this.opener?.dataset.vcFocus ?? null, this.modalEl);
  }
}

function restoreDurableFocus(
  opener: HTMLElement | null,
  focusKey: string | null,
  closingModal: HTMLElement
): void {
  window.setTimeout(() => {
    const active = document.activeElement;
    const activeModal = active instanceof HTMLElement ? active.closest<HTMLElement>(".modal") : null;
    if (activeModal?.isConnected && activeModal !== closingModal) return;
    const keyedTarget = focusKey
      ? [...document.querySelectorAll<HTMLElement>("[data-vc-focus]")].find(
          (element) => element.dataset.vcFocus === focusKey
        ) ?? null
      : null;
    const target = opener?.isConnected ? opener : keyedTarget;
    target?.focus({ preventScroll: true });
  }, 0);
}

export class WorkflowFormModal extends Modal {
  private closed = false;
  private readonly opener: HTMLElement | null;
  private readonly openerFocusKey: string | null;
  private values: WorkflowValues = {};
  private readonly controls = new Map<string, HTMLElement>();
  private submitting = false;
  private errorEl: HTMLElement | null = null;
  private errorId = "";
  private submitButton: HTMLButtonElement | null = null;
  private recoveryPending: boolean;
  private draftStatus: HTMLElement | null = null;
  private discardButton: HTMLButtonElement | null = null;

  constructor(
    app: App,
    private readonly heading: string,
    private readonly description: string,
    private readonly fields: readonly WorkflowField[],
    private readonly submitLabel: string,
    private readonly onSubmit: (values: WorkflowValues) => Promise<void> | void,
    private readonly onDismiss: () => void = () => undefined,
    focusOpener?: HTMLElement | null,
    private readonly draft?: WorkflowDraftHooks,
    private readonly errorNoticeMessage?: string,
    private readonly secondaryAction?: WorkflowSecondaryAction
  ) {
    super(app);
    registerModalFocusTrap(this);
    this.opener = focusOpener === undefined
      ? document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
      : focusOpener;
    this.openerFocusKey = this.opener?.dataset.vcFocus ?? null;
    this.recoveryPending = draft?.recovery !== undefined;
    for (const field of fields) this.values[field.id] = field.value ?? (field.type === "toggle" ? false : "");
  }

  onOpen(): void {
    if (this.closed) return;
    this.contentEl.empty();
    this.controls.clear();
    this.modalEl.addClass("vc-control-workflow-modal");
    const titleId = `vcg-workflow-title-${crypto.randomUUID()}`;
    const descriptionId = `vcg-workflow-description-${crypto.randomUUID()}`;
    const errorId = `vcg-workflow-error-${crypto.randomUUID()}`;
    this.errorId = errorId;
    this.titleEl.id = titleId;
    this.titleEl.setText(this.heading);
    this.contentEl.createEl("p", { cls: "vc-control-workflow-intro", text: this.description, attr: { id: descriptionId } });
    this.modalEl.setAttr("aria-labelledby", titleId);
    this.modalEl.setAttr("aria-describedby", `${descriptionId} ${errorId}`);
    this.errorEl = this.contentEl.createEl("p", {
      cls: "vc-control-workflow-error",
      attr: { id: errorId, role: "alert", "aria-live": "assertive", hidden: "" }
    });

    if (this.draft) {
      this.contentEl.createEl("p", { text: this.draft.description() });
      this.draftStatus = this.contentEl.createEl("p", { attr: { role: "status", "aria-live": "polite" } });
      if (this.recoveryPending && this.draft.recovery) {
        this.contentEl.createEl("pre", { text: JSON.stringify(this.draft.recovery.values, null, 2) });
        if (this.draft.recovery.blockedReason) this.showError(this.draft.recovery.blockedReason);
        const recover = this.contentEl.createEl("button", { text: "Recover unfinished capture" });
        recover.type = "button";
        recover.disabled = this.draft.recovery.blockedReason !== null;
        recover.addEventListener("click", () => {
          this.values = { ...this.draft!.recovery!.values };
          this.recoveryPending = false;
          this.onOpen();
        });
      }
      const discard = this.contentEl.createEl("button", { text: "Discard draft and start a new capture" });
      this.discardButton = discard;
      discard.type = "button";
      discard.addEventListener("click", async () => {
        discard.disabled = true;
        try {
          await this.draft!.onDiscard();
          if (this.closed) return;
          this.recoveryPending = false;
          this.values = Object.fromEntries(this.fields.map((field) => [field.id, field.value ?? (field.type === "toggle" ? false : "")]));
          this.onOpen();
        } catch (error) {
          if (this.closed) return;
          this.showError(error instanceof Error ? error.message : String(error));
          discard.disabled = false;
        }
      });
    }

    for (const field of this.fields) {
      const setting = new Setting(this.contentEl).setName(`${field.label}${field.required ? " *" : ""}`);
      if (field.description) setting.setDesc(field.description);
      const fieldId = `vcg-field-${field.id}-${crypto.randomUUID()}`;
      const labelId = `${fieldId}-label`;
      setting.nameEl.id = labelId;
      const describeControl = (control: HTMLElement): void => {
        control.id = fieldId;
        this.controls.set(field.id, control);
        control.setAttr("aria-labelledby", labelId);
        if ((field.type === "text" || field.type === "textarea") && field.readOnly) control.setAttr("readonly", "");
        if (field.required) control.setAttr("aria-required", "true");
        if (field.description) {
          const descriptionElement = setting.descEl;
          descriptionElement.id = `${fieldId}-description`;
          control.setAttr("aria-describedby", descriptionElement.id);
        }
      };
      if (field.type === "text") {
        setting.addText((component) => {
          describeControl(component.inputEl);
          component.setValue(String(this.values[field.id] ?? ""));
          if (field.placeholder) component.setPlaceholder(field.placeholder);
          component.onChange((value) => {
            this.updateValue(field, value);
          });
        });
      } else if (field.type === "textarea") {
        setting.addTextArea((component) => {
          describeControl(component.inputEl);
          component.setValue(String(this.values[field.id] ?? ""));
          if (field.placeholder) component.setPlaceholder(field.placeholder);
          component.onChange((value) => {
            this.updateValue(field, value);
          });
        });
      } else if (field.type === "select") {
        setting.addDropdown((component) => {
          describeControl(component.selectEl);
          component.addOptions({ ...field.options });
          component.setValue(String(this.values[field.id] ?? ""));
          component.onChange((value) => {
            this.updateValue(field, value);
          });
        });
      } else {
        setting.addToggle((component) => {
          describeControl(component.toggleEl);
          component.setValue(Boolean(this.values[field.id])).onChange((value) => {
            this.updateValue(field, value);
          });
        });
      }
    }

    const actions = this.contentEl.createDiv({ cls: "vc-control-confirm-actions" });
    const cancel = actions.createEl("button", { text: this.draft ? "Close and keep draft" : "Cancel" });
    cancel.type = "button";
    cancel.addEventListener("click", () => this.close());
    if (this.secondaryAction) {
      const secondary = actions.createEl("button", { text: this.secondaryAction.label });
      secondary.type = "button";
      secondary.addEventListener("click", () => void this.submit(true));
    }
    this.submitButton = actions.createEl("button", { cls: "mod-cta", text: this.submitLabel });
    this.submitButton.type = "button";
    this.submitButton.addEventListener("click", () => void this.submit());
    this.refreshDraftState();
    window.setTimeout(() => {
      if (!this.closed) this.modalEl.querySelector<HTMLElement>(this.recoveryPending ? "button:not([disabled])" : "input:not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled])")?.focus();
    }, 0);
  }

  onClose(): void {
    this.closed = true;
    const opener = this.opener;
    const focusKey = this.openerFocusKey;
    this.onDismiss();
    this.controls.clear();
    this.errorEl = null;
    this.errorId = "";
    this.submitButton = null;
    this.draftStatus = null;
    this.discardButton = null;
    this.contentEl.empty();
    restoreDurableFocus(opener, focusKey, this.modalEl);
  }

  private async submit(secondary = false): Promise<void> {
    if (this.closed || this.submitting || this.recoveryPending) return;
    if (secondary && !this.secondaryAction) return;
    const missing = secondary ? [] : this.fields.filter((field) => this.isMissing(field));
    if (missing.length > 0) {
      const message = `Required: ${missing.map((field) => field.label).join(", ")}.`;
      for (const field of missing) this.markInvalid(field.id);
      this.showError(message);
      this.controls.get(missing[0]?.id ?? "")?.focus();
      new Notice(message);
      return;
    }
    this.submitting = true;
    if (this.submitButton) this.submitButton.disabled = true;
    this.refreshDraftState();
    try {
      if (secondary) await this.secondaryAction!.onSubmit();
      else await this.onSubmit({ ...this.values });
      if (this.closed) return;
      this.close();
    } catch (error) {
      if (this.closed) return;
      const message = error instanceof Error ? error.message : String(error);
      this.showError(message);
      if (this.errorEl?.isConnected) {
        this.errorEl.tabIndex = -1;
        this.errorEl.focus({ preventScroll: true });
      }
      new Notice(this.errorNoticeMessage ?? `Control Plane: ${message}`, 10000);
    } finally {
      this.submitting = false;
      if (this.submitButton) this.submitButton.disabled = false;
      this.refreshDraftState();
    }
  }

  private showError(message: string): void {
    if (!this.errorEl) return;
    this.errorEl.removeAttribute("hidden");
    this.errorEl.setText(message);
  }

  private updateValue(field: WorkflowField, value: string | boolean): void {
    if (this.closed) return;
    if ((field.type === "text" || field.type === "textarea") && field.readOnly) return;
    if (this.recoveryPending || this.draft?.frozen()) return;
    this.values[field.id] = value;
    if (!this.isMissing(field)) this.clearInvalid(field.id);
    if (this.draft) {
      this.draftStatus?.setText("Saving local unfinished capture…");
      void this.draft.onChange({ ...this.values }).then(() => {
        if (this.closed) return;
        this.draftStatus?.setText("Unfinished capture saved locally. Close keeps it; reopening requires explicit recovery.");
      }).catch((error: unknown) => {
        if (this.closed) return;
        const message = `Draft was not saved: ${error instanceof Error ? error.message : String(error)}`;
        this.showError(message);
        new Notice(message, 10000);
      });
    }
  }

  private refreshDraftState(): void {
    if (!this.draft) return;
    const frozen = this.draft.frozen();
    if (this.discardButton) this.discardButton.disabled = this.submitting;
    for (const control of this.controls.values()) {
      if (this.recoveryPending || frozen || this.submitting) control.setAttr("disabled", "");
      else control.removeAttribute("disabled");
    }
    if (this.submitButton) {
      this.submitButton.disabled = this.recoveryPending || this.submitting;
      this.submitButton.setText(frozen ? "Retry unchanged capture" : this.submitLabel);
    }
    if (frozen && !this.recoveryPending) this.draftStatus?.setText("This capture was attempted. Values are locked so Retry reuses the same event. Discard explicitly starts a different event.");
  }

  private isMissing(field: WorkflowField): boolean {
    if (!field.required) return false;
    const value = this.values[field.id];
    return typeof value === "boolean" ? !value : typeof value !== "string" || !value.trim();
  }

  private markInvalid(fieldId: string): void {
    const control = this.controls.get(fieldId);
    if (!control) return;
    control.setAttr("aria-invalid", "true");
    const descriptions = new Set((control.getAttr("aria-describedby") ?? "").split(/\s+/).filter(Boolean));
    descriptions.add(this.errorId);
    control.setAttr("aria-describedby", [...descriptions].join(" "));
  }

  private clearInvalid(fieldId: string): void {
    const control = this.controls.get(fieldId);
    if (!control || control.getAttr("aria-invalid") !== "true") return;
    control.removeAttribute("aria-invalid");
    const descriptions = (control.getAttr("aria-describedby") ?? "")
      .split(/\s+/)
      .filter((id) => id && id !== this.errorId);
    if (descriptions.length > 0) control.setAttr("aria-describedby", descriptions.join(" "));
    else control.removeAttribute("aria-describedby");
    const remaining = this.fields.filter((field) => this.controls.get(field.id)?.getAttr("aria-invalid") === "true");
    if (remaining.length > 0) {
      this.showError(`Required: ${remaining.map((field) => field.label).join(", ")}.`);
      return;
    }
    this.errorEl?.setAttr("hidden", "");
    this.errorEl?.setText("");
  }
}

export class ProposalReviewModal extends Modal {
  private readonly opener: HTMLElement | null;
  private readonly openerFocusKey: string | null;
  private submitted = false;
  private closed = false;
  private previewSnapshot = "";
  private errorEl: HTMLElement | null = null;
  private statusEl: HTMLElement | null = null;
  private readonly baselineElements = new Map<string, HTMLElement>();
  private readonly evidenceBaselineElements = new Map<string, HTMLElement>();

  constructor(
    app: App,
    private readonly proposal: MutationProposal,
    private readonly onExecute: (proposal: ReviewedMutationProposal) => Promise<void>,
    private readonly onDismiss: () => void = () => undefined,
    focusOpener?: HTMLElement | null
  ) {
    super(app);
    registerModalFocusTrap(this);
    this.opener = focusOpener === undefined
      ? document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
      : focusOpener;
    this.openerFocusKey = this.opener?.dataset.vcFocus ?? null;
  }

  onOpen(): void {
    this.closed = false;
    validateProposal(this.proposal);
    this.modalEl.addClass("vc-control-proposal-modal");
    const titleId = `vcg-proposal-title-${crypto.randomUUID()}`;
    const descriptionId = `vcg-proposal-description-${crypto.randomUUID()}`;
    const errorId = `vcg-proposal-error-${crypto.randomUUID()}`;
    this.titleEl.id = titleId;
    this.titleEl.setText(`Review: ${this.proposal.title}`);
    const policy = this.contentEl.createDiv({ cls: "vc-control-proposal-policy" });
    policy.id = descriptionId;
    this.modalEl.setAttr("aria-labelledby", titleId);
    this.modalEl.setAttr("aria-describedby", `${descriptionId} ${errorId}`);
    policy.createEl("strong", { text: "PROPOSE → HUMAN REVIEW → EXECUTE" });
    policy.createEl("p", { text: this.proposal.summary });
    policy.createEl("p", {
      text:
        this.proposal.canonImpact === "candidate-only"
          ? "This creates or appends candidates only. It does not promote canon."
          : "This operation does not change canonical owners."
    });
    this.errorEl = this.contentEl.createEl("p", {
      cls: "vc-control-workflow-error",
      attr: { id: errorId, role: "alert", "aria-live": "assertive", hidden: "" }
    });
    this.statusEl = this.contentEl.createEl("p", {
      cls: "vc-control-proposal-status",
      text: "Capturing reviewed target and evidence baselines…",
      attr: { role: "status", "aria-live": "polite", "aria-atomic": "true" }
    });

    const evidenceSources = this.proposal.evidenceSources ?? [];
    if (evidenceSources.length > 0) {
      const evidence = this.contentEl.createEl("section", { cls: "vc-control-proposal-evidence" });
      evidence.createEl("h3", { text: "Evidence read set" });
      evidence.createEl("p", {
        text: "Each source must remain the same existing file from review through execution."
      });
      const evidenceList = evidence.createEl("ul");
      for (const source of evidenceSources) {
        const item = evidenceList.createEl("li");
        item.createEl("code", { text: source.path });
        const baseline = item.createEl("p", {
          text: `Expected SHA-256 ${source.contentHash.slice(0, 16)}…; capturing file baseline…`
        });
        this.evidenceBaselineElements.set(source.path, baseline);
      }
    }

    const list = this.contentEl.createEl("ol", { cls: "vc-control-proposal-list" });
    for (const operation of this.proposal.operations) {
      const item = list.createEl("li");
      const details = item.createEl("details");
      const summary = details.createEl("summary");
      summary.createEl("code", { text: operation.kind.toUpperCase() });
      summary.createSpan({ text: operation.path });
      const target = this.app.vault.getAbstractFileByPath(operation.path);
      const observed = target instanceof TFile ? "existing file" : target instanceof TFolder ? "folder (blocked)" : "missing";
      details.createEl("p", { text: `Precondition: ${operationTargetPrecondition(operation)}` });
      const baseline = details.createEl("p", { text: `Reviewed baseline: capturing ${observed}…` });
      this.baselineElements.set(operation.path, baseline);
      if (operation.kind === "append" && operation.initialContents !== undefined) {
        details.createEl("h4", { text: "Initializer used only if the target is missing" });
        details.createEl("pre", {
          text: operation.initialContents,
          attr: { tabindex: "0", "aria-label": `Initializer for ${operation.path}` }
        });
      }
      details.createEl("h4", { text: operation.kind === "create" ? "New file" : "Append" });
      details.createEl("pre", {
        text: operation.contents,
        attr: { tabindex: "0", "aria-label": `Proposed contents for ${operation.path}` }
      });
    }

    const actions = this.contentEl.createDiv({ cls: "vc-control-confirm-actions" });
    const cancel = actions.createEl("button", { text: "Cancel" });
    cancel.type = "button";
    cancel.addEventListener("click", () => this.close());
    const execute = actions.createEl("button", { cls: "mod-cta", text: "Execute reviewed proposal" });
    execute.type = "button";
    execute.disabled = true;
    execute.setAttr("aria-busy", "true");
    execute.setAttr("aria-describedby", errorId);
    execute.addEventListener("click", () => void this.execute(execute));
    window.setTimeout(() => { if (!this.closed) cancel.focus(); }, 0);
    void this.captureBaselines(execute);
  }

  onClose(): void {
    const opener = this.opener;
    const focusKey = this.openerFocusKey;
    this.closed = true;
    this.onDismiss();
    this.errorEl = null;
    this.statusEl = null;
    this.baselineElements.clear();
    this.evidenceBaselineElements.clear();
    this.contentEl.empty();
    restoreDurableFocus(opener, focusKey, this.modalEl);
  }

  private async execute(button: HTMLButtonElement): Promise<void> {
    if (this.closed || this.submitted) return;
    this.submitted = true;
    button.disabled = true;
    try {
      if (!this.previewSnapshot) throw new Error("Reviewed target baselines are not ready.");
      const reviewed = JSON.parse(this.previewSnapshot) as ReviewedMutationProposal;
      validateReviewedProposal(reviewed);
      await this.onExecute(reviewed);
      if (this.closed) return;
      this.close();
    } catch (error) {
      if (this.closed) return;
      this.submitted = false;
      button.disabled = false;
      const message = error instanceof Error ? error.message : String(error);
      this.errorEl?.removeAttribute("hidden");
      this.errorEl?.setText(message);
      if (this.errorEl?.isConnected) {
        this.errorEl.tabIndex = -1;
        this.errorEl.focus({ preventScroll: true });
      }
      new Notice(`Control Plane transaction failed: ${message}`, 12000);
    }
  }

  private async captureBaselines(button: HTMLButtonElement): Promise<void> {
    try {
      const capture = async (path: string): Promise<ReviewedTargetBaseline> => {
        const target = this.app.vault.getAbstractFileByPath(path);
        if (target instanceof TFolder) return buildTargetBaseline(path, "folder", null, null, null);
        if (!(target instanceof TFile)) return buildTargetBaseline(path, "missing", null, null, null);
        const contents = await this.app.vault.read(target);
        return buildTargetBaseline(path, "file", contents, target.stat.mtime, target.stat.size);
      };
      const [targetBaselines, evidenceBaselines] = await Promise.all([
        Promise.all(this.proposal.operations.map((operation) => capture(operation.path))),
        Promise.all((this.proposal.evidenceSources ?? []).map((source) => capture(source.path)))
      ]);
      const reviewed: ReviewedMutationProposal = { ...this.proposal, targetBaselines, evidenceBaselines };
      validateReviewedProposal(reviewed);
      if (this.closed) return;
      for (const baseline of targetBaselines) {
        const element = this.baselineElements.get(baseline.path);
        if (!element) continue;
        const summary =
          baseline.kind === "file"
            ? `file · SHA-256 ${baseline.contentHash?.slice(0, 16)}… · ${baseline.size} bytes · mtime ${new Date(
                baseline.mtime ?? 0
              ).toISOString()}`
            : baseline.kind;
        element.setText(`Reviewed baseline: ${summary}.`);
      }
      for (const baseline of evidenceBaselines) {
        const element = this.evidenceBaselineElements.get(baseline.path);
        if (!element) continue;
        element.setText(
          `Reviewed evidence: file · SHA-256 ${baseline.contentHash?.slice(0, 16)}… · ${baseline.size} bytes · mtime ${new Date(
            baseline.mtime ?? 0
          ).toISOString()}.`
        );
      }
      this.previewSnapshot = JSON.stringify(reviewed);
      button.disabled = false;
      button.setAttr("aria-busy", "false");
      this.statusEl?.setText("Review ready. Target and evidence baselines are captured.");
    } catch (error) {
      if (this.closed) return;
      const message = error instanceof Error ? error.message : String(error);
      this.errorEl?.removeAttribute("hidden");
      this.errorEl?.setText(`Target or evidence baseline capture failed: ${message}`);
      if (this.errorEl?.isConnected) {
        this.errorEl.tabIndex = -1;
        this.errorEl.focus({ preventScroll: true });
      }
      this.statusEl?.setText("Review blocked because baseline capture failed.");
      button.disabled = true;
      button.setAttr("aria-busy", "false");
    }
  }
}
