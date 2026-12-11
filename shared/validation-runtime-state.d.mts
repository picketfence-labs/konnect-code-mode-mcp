import type { ValidationDescriptor, ValidationSnapshot } from './runtime-controls.mjs';
export type RuntimeCheckpoint = Pick<ValidationSnapshot, 'attempts' | 'spent_usd' | 'reserved_usd' | 'stopped'> & { stage: string | null };
export interface ValidationRuntimeState {
  schema: 'e2e.validation-runtime-state/v1';
  sequence: number;
  idle: boolean;
  descriptor: ValidationDescriptor;
  checkpoint: RuntimeCheckpoint;
}
export function runtimeGrantRequest(state: unknown): {descriptor: ValidationDescriptor; checkpoint: RuntimeCheckpoint};
export function createRuntimeStatePublisher(directory: string): (descriptor: ValidationDescriptor, snapshot: ValidationSnapshot, idle: boolean) => ValidationRuntimeState;
