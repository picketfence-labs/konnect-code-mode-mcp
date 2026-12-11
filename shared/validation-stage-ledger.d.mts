import type { ValidationDescriptor } from './runtime-controls.mjs';
export interface StageCheckpoint { attempts: number; spent_usd: number; reserved_usd: number; stopped: boolean; stage: string | null }
export interface StageLedgerConfig { directory: string; runId: string }
export interface StageGrantAllocation {
  descriptor: ValidationDescriptor;
  stage: string;
  checkpoint: StageCheckpoint;
  grant_file: string;
  grant_sha256: string;
  state: 'reserved' | 'issued';
}
export interface StageLedgerSnapshot {
  schema: 'e2e.stage-ledger/v1';
  origin_sha256: string;
  run_id: string;
  stopped: boolean;
  grants: StageGrantAllocation[];
  allocated_requests: number;
  allocated_usd: number;
  role_requests: Record<string, number>;
}
export function validationStageSequence(role: string): string[];
export function validationStageLimits(stage: string, role: string): { max_requests: number; max_usd: number };
export function initializeStageLedger(config: StageLedgerConfig): StageLedgerSnapshot;
export function stageLedgerSnapshot(config: StageLedgerConfig): StageLedgerSnapshot;
/** Operator explicitly reserves the entire ceiling before issuing a private grant. No refund/reset. */
export function issueStageGrant(config: StageLedgerConfig & {
  descriptor: ValidationDescriptor; checkpoint: StageCheckpoint; stage: string; grantFile: string; expiresAt: number; now?: number;
}): { state: 'issued'; grant_sha256: string; descriptor: ValidationDescriptor; expires_at: number };
export function stopStageLedger(config: StageLedgerConfig): { stopped: true };
