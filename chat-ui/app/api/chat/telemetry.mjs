import * as api from '@opentelemetry/api'
import { TracerProvider, BatchSpanProcessor } from '@opentelemetry/sdk-trace'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import { W3CTraceContextPropagator } from '@opentelemetry/core'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'
import { resourceFromAttributes } from '@opentelemetry/resources'
import { bootstrapTelemetry } from '../../../../shared/telemetry.mjs'
import { createProtectedBodyLogger } from '../../../../shared/protected-body-log.mjs'
import { traceFields } from './trace-context.mjs'
const KEY = Symbol.for('agent-mcp-e2e.telemetry.' + 'chat-ui')
export const telemetry = globalThis[KEY] ??= bootstrapTelemetry(process.env, 'chat-ui', { api, TracerProvider, BatchSpanProcessor, AsyncLocalStorageContextManager, W3CTraceContextPropagator, OTLPTraceExporter, resourceFromAttributes })
export const bodyLog = createProtectedBodyLogger(process.env, 'chat-ui', traceFields)
