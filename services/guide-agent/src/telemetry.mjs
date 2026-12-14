import * as api from '@opentelemetry/api'
import { TracerProvider, BatchSpanProcessor } from '@opentelemetry/sdk-trace'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import { W3CTraceContextPropagator } from '@opentelemetry/core'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'
import { resourceFromAttributes } from '@opentelemetry/resources'
import { bootstrapTelemetry } from '../../../shared/telemetry.mjs'
import { createProtectedBodyLogger } from '../../../shared/protected-body-log.mjs'
import { traceMetadata } from './tracing.mjs'
const KEY = Symbol.for('agent-mcp-e2e.telemetry.' + process.env.GUIDE_ROLE + '-guide')
export const telemetry = globalThis[KEY] ??= bootstrapTelemetry(process.env, process.env.GUIDE_ROLE + '-guide', { api, TracerProvider, BatchSpanProcessor, AsyncLocalStorageContextManager, W3CTraceContextPropagator, OTLPTraceExporter, resourceFromAttributes })
export const bodyLog = createProtectedBodyLogger(process.env, process.env.GUIDE_ROLE + '-guide', traceMetadata)
