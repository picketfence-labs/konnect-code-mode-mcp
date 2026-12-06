export interface Budget {
  fetch: typeof fetch;
  descriptor(): Record<string, unknown>;
  snapshot(): { attempts: number; spent_usd: number; reserved_usd: number; stopped: boolean };
}
export function validationFromEnv(env: NodeJS.ProcessEnv, role: string, endpoint: string, model: string, traceFields?: () => Record<string, string>): Budget;
export function createValidationTransport(config: Record<string, unknown>): Budget;
export function createDelegationGate(): { once<T>(role: string, source: () => AsyncGenerator<T>, signal?: AbortSignal): AsyncGenerator<T> };
