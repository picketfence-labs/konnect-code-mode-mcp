import type { ValidationDescriptor, ValidationSnapshot } from './runtime-controls.mjs';
export type RuntimeCheckpoint = Pick<ValidationSnapshot, 'attempts' | 'spent_usd' | 'reserved_usd' | 'stopped'> & { stage: string | null };
export interface ValidationRuntimeState {
  schema: 'e2e.validation-runtime-state/v1';
  sequence: number;
  idle: boolean;
  descriptor: ValidationDescriptor;
  checkpoint: RuntimeCheckpoint;
}
export interface ValidationRuntimeHandoff {
  schema: 'e2e.validation-runtime-handoff/v1';
  nonce: string;
  state: ValidationRuntimeState;
  state_sha256: string;
}
export function createRuntimeHandoff(state: ValidationRuntimeState, nonce: string): ValidationRuntimeHandoff;
export function runtimeGrantRequest(handoff: unknown, expectedNonce: string): {descriptor: ValidationDescriptor; checkpoint: RuntimeCheckpoint};
export function createRuntimeStatePublisher(directory: string): (descriptor: ValidationDescriptor, snapshot: ValidationSnapshot, idle: boolean) => ValidationRuntimeState;
