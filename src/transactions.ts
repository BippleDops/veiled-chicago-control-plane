import { App, Notice, TFile, TFolder } from "obsidian";

import {
  contentHash,
  contentMatchesExpected,
  normalizeVaultPath,
  resolveOperationMode,
  targetMatchesBaseline,
  validateReviewedProposal,
  type MutationProposal,
  type ReviewedMutationProposal
} from "./operating";
import type { TransactionRecord } from "./settings";

/** Plugin-owned state the broker must consult or update; everything else goes through the Obsidian vault API. */
export interface TransactionHost {
  isUnloading(): boolean;
  hasExecuted(proposalId: string): boolean;
  recordTransaction(record: TransactionRecord): Promise<void>;
  refreshViews(): Promise<void>;
}

/**
 * Executes reviewed mutation proposals from their serialized preview snapshot:
 * one transaction at a time, every target preflighted against its displayed
 * baseline, appends re-verified inside Vault.process, and content-verified
 * rollback on any failure.
 */
export class TransactionBroker {
  private transactionInProgress = false;

  constructor(
    private readonly app: App,
    private readonly host: TransactionHost
  ) {}

  async executeReviewedProposal(proposal: ReviewedMutationProposal): Promise<void> {
    if (this.host.isUnloading()) throw new Error("The plugin is unloading; transaction execution is blocked.");
    validateReviewedProposal(proposal);
    if (this.transactionInProgress) throw new Error("Another reviewed transaction is already in progress.");
    this.transactionInProgress = true;
    const createdFiles: Array<{ path: string; expected: string }> = [];
    const appends: Array<{ path: string; before: string; expected: string }> = [];
    try {
      if (this.host.hasExecuted(proposal.id)) {
        throw new Error(`Proposal ${proposal.id} has already executed or attempted execution; create a new proposal to retry.`);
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
        if (!targetMatchesBaseline(baseline, targetKind, contents, mtime, size)) {
          throw new Error(`Target changed after preview: ${operation.path}`);
        }
        return { operation, baseline, mode: resolveOperationMode(operation, baseline.kind) };
      }));
      await this.assertEvidenceSourcesUnchanged(proposal);
      if (this.host.isUnloading()) throw new Error("The plugin unloaded after transaction preflight.");
      for (const item of plan) {
        if (this.host.isUnloading()) throw new Error("The plugin unloaded before all reviewed operations completed.");
        await this.ensureParentFolders(item.operation.path);
        if (this.host.isUnloading()) throw new Error("The plugin unloaded before the next reviewed operation.");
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
      if (this.host.isUnloading()) throw new Error("The plugin unloaded before the transaction receipt was recorded.");
      await this.recordTransaction(proposal, true);
      new Notice(`${proposal.title}: applied ${plan.length} reviewed operation(s).`, 7000);
    } catch (error) {
      const rollbackErrors = await this.rollbackProposal(createdFiles, appends);
      try {
        await this.recordTransaction(proposal, false);
      } catch (receiptError) {
        rollbackErrors.push(
          `transaction receipt could not be saved: ${receiptError instanceof Error ? receiptError.message : String(receiptError)}`
        );
      }
      const message = error instanceof Error ? error.message : String(error);
      const detail = rollbackErrors.length > 0 ? ` Rollback attention: ${rollbackErrors.join("; ")}` : " Rollback completed.";
      throw new Error(`${message}.${detail}`);
    } finally {
      this.transactionInProgress = false;
      if (!this.host.isUnloading()) await this.host.refreshViews();
    }
  }

  private async assertEvidenceSourcesUnchanged(proposal: ReviewedMutationProposal): Promise<void> {
    for (const baseline of proposal.evidenceBaselines ?? []) {
      const source = this.app.vault.getAbstractFileByPath(baseline.path);
      if (!(source instanceof TFile)) throw new Error(`Reviewed evidence source is no longer a file: ${baseline.path}`);
      const contents = await this.app.vault.read(source);
      if (!targetMatchesBaseline(baseline, "file", contents, source.stat.mtime, source.stat.size)) {
        throw new Error(`Evidence source changed after preview: ${baseline.path}`);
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

  private async recordTransaction(proposal: MutationProposal, ok: boolean): Promise<void> {
    await this.host.recordTransaction({
      id: proposal.id,
      title: proposal.title,
      ok,
      timestamp: new Date().toISOString(),
      operationCount: proposal.operations.length,
      summary: proposal.summary
    });
  }

  private fileAt(path: string): TFile | null {
    const candidate = this.app.vault.getAbstractFileByPath(path);
    return candidate instanceof TFile ? candidate : null;
  }
}
