import type { ValidationRuntimeHandoff } from './validation-runtime-state.mjs';
export interface ValidationDescriptor {
  schema: 'e2e.validation-grant/v1' | 'e2e.validation-grant/v2';
  role: string;
  run_id: string;
  pod_uid: string;
  instance_id: string;
  max_requests: number;
  max_usd: number;
}
export type ValidationStage = 'S0' | 'S1' | 'S2' | 'S3' | 'reserve' | 'P5_OPUS' | 'P5_GEMINI';
export interface ValidationSnapshot extends ValidationDescriptor {
  /** Present only in the opt-in staged v2 profile. */
  stage?: ValidationStage | null;
  attempts: number;
  spent_usd: number;
  reserved_usd: number;
  stopped: boolean;
}
export interface ValidationReceipt extends ValidationSnapshot {
  input_tokens: number;
  output_tokens: number;
}
/** A terminal event for one dispatched request, never for a pre-dispatch refusal. */
export interface ValidationAccountingEvent extends Omit<ValidationSnapshot, 'schema'> {
  schema: 'e2e.validation-accounting/v1';
  attempt: number;
  reservation_usd: number;
  outcome: 'success' | 'http_error' | 'transport_error' | 'response_invalid' | 'usage_unknown' | 'cost_unexpected';
  http_status: number | null;
  usage_known: boolean;
  input_tokens: number | null;
  output_tokens: number | null;
  cost_usd: number | null;
  /** Present only when the accepted grant explicitly selected a fixed accounting profile. */
  cost_profile?: 'gemini-flash' | 'opus-5-5-ceiling';
  input_usd_per_million?: number;
  output_usd_per_million?: number;
  /** Validated response X-Kong-Request-Id, for native entry-request correlation. */
  gateway_request_id?: string;
  /** Allowlisted response claim only; not verified serving identity or a cost-event key. */
  response_reported_model?: string;
}
export interface ValidationTransportConfig {
  /** Opt in to v2 grants and fixed stage limits; counters and instance stay unchanged between stages. */
  staged?: boolean;
  role: string;
  runId: string;
  podUid: string;
  grantFile: string;
  endpoint: string;
  model: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  onReceipt?: (receipt: ValidationReceipt) => void;
  /** Awaited once per dispatch; a throw/rejection stops future sends with a sanitized error.
   * Known spend remains settled on sink failure; unknown charges retain their reservation.
   * onReceipt runs only after successful accounting. Omit this hook for legacy behavior.
   */
  onAccounting?: (event: Readonly<ValidationAccountingEvent>) => void | Promise<void>;
}
export interface Budget {
  fetch: typeof fetch;
  descriptor(): ValidationDescriptor;
  snapshot(): ValidationSnapshot;
  /** Staged env only. Fresh in-process publish acknowledgement, never a state-file assertion.
   * Operator/Pod bridge must obtain this after quiescing inputs, for a fresh host nonce.
   */
  runtimeHandoff?(nonce: string): ValidationRuntimeHandoff;
  /** Private opt-in staged IPC. No public HTTP route; close permanently stops this instance. */
  control?: { ready: Promise<void>; close(): Promise<void> };
}
export function validationFromEnv(env: NodeJS.ProcessEnv, role: string, endpoint: string, model: string, traceFields?: () => Record<string, string>): Budget;
export function createValidationTransport(config: ValidationTransportConfig): Budget;
export function createDelegationGate(): { once<T>(role: string, source: () => AsyncGenerator<T>, signal?: AbortSignal): AsyncGenerator<T> };
