import { extractGuideTrace, guideSpan } from './tracing.mjs'
import { bodyLog } from './telemetry.mjs'
import { randomUUID } from 'node:crypto'
import express from 'express'
import { AgentEvent, DefaultRequestHandler, InMemoryTaskStore } from '@a2a-js/sdk/server'
import { agentCardHandler, jsonRpcHandler, UserBuilder } from '@a2a-js/sdk/server/express'
import { duplicateInterfacesForLegacy } from '@a2a-js/sdk/compat/v0_3'
import { Role, TaskState } from '@a2a-js/sdk'

export const GUIDES = Object.freeze({
  insurance: { name: 'Insurance Guide', description: 'Insurance API aggregation through Context Mesh' },
  weather: { name: 'Weather Guide', description: 'Weather MCP aggregation through Context Mesh' },
})

function textPart(text) {
  return { content: { $case: 'text', value: text }, mediaType: 'text/plain', filename: '', metadata: {} }
}

function message(text, taskId, contextId) {
  return { role: Role.ROLE_AGENT, messageId: randomUUID(), parts: [textPart(text)],
    taskId, contextId, extensions: [], metadata: {}, referenceTaskIds: [] }
}

/** Protocol host only. The injected business function must handle its AbortSignal. */
export function createGuideApp({ role, baseUrl, runGuide, mode = 'protocol-host' }) {
  if (!Object.hasOwn(GUIDES, role)) throw new Error('unknown Guide role')
  const url = new URL(baseUrl)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('use an HTTP(S) base URL without credentials or a query')
  }
  const advertised = baseUrl.replace(/\/+$/, '')
  const card = {
    ...GUIDES[role], version: '0.1.0',
    description: GUIDES[role].description + (mode === 'canary' ? ' (protocol canary; no LLM or business calls)' : ''),
    supportedInterfaces: duplicateInterfacesForLegacy([
      { url: advertised + '/a2a/jsonrpc', protocolBinding: 'JSONRPC', tenant: '', protocolVersion: '1.0' },
    ], ['JSONRPC']),
    provider: { organization: 'Picketfence Labs Demo', url: 'https://github.com/picketfence-labs/konnect-code-mode-mcp' },
    capabilities: { streaming: true, pushNotifications: false, extensions: [], extendedAgentCard: false },
    securitySchemes: {}, securityRequirements: [], defaultInputModes: ['text/plain'],
    defaultOutputModes: ['text/plain'],
    skills: [{ id: role, name: GUIDES[role].name, description: GUIDES[role].description,
      tags: [role, 'context-mesh'], examples: [], inputModes: ['text/plain'], outputModes: ['text/plain'], securityRequirements: [] }],
    documentationUrl: '', signatures: [],
  }
  const active = new Map()
  const executor = {
    async cancelTask(taskId) { active.get(taskId)?.abort() },
    async execute(context, bus) {
      const { taskId, contextId } = context
      const controller = new AbortController()
      active.set(taskId, controller)
      const status = (state, text) => bus.publish(AgentEvent.statusUpdate({ taskId, contextId,
        status: { state, timestamp: new Date().toISOString(), message: text ? message(text, taskId, contextId) : undefined }, metadata: {} }))
      bus.publish(AgentEvent.task(context.task ?? { id: taskId, contextId,
        status: { state: TaskState.TASK_STATE_SUBMITTED, timestamp: new Date().toISOString() },
        artifacts: [], history: [context.userMessage], metadata: {} }))
      status(TaskState.TASK_STATE_WORKING, GUIDES[role].name + ' is working')
      try {
        const text = context.userMessage.parts.filter(part => part.content?.$case === 'text')
          .map(part => part.content.value).join('\n')
        const reply = await guideSpan('guide.task', async () => {
          void bodyLog?.record({ protocol: 'a2a', direction: 'request', stage: 'guide', value: { content: text } })
          try {
            const reply = await runGuide({ role, text, signal: controller.signal, taskId, contextId })
            void bodyLog?.recordAggregate({ protocol: 'a2a', direction: 'response', stage: 'guide', value: reply })
            return reply
          } catch (error) {
            void bodyLog?.record({ protocol: 'a2a', direction: 'refused', stage: 'guide', value: null, error: 'TRANSPORT_ERROR' })
            throw error
          }
        })
        if (controller.signal.aborted) {
          status(TaskState.TASK_STATE_CANCELED)
        } else {
          bus.publish(AgentEvent.artifactUpdate({ taskId, contextId,
            artifact: { artifactId: randomUUID(), name: 'Result', description: '', parts: [textPart(reply)], extensions: [], metadata: {} },
            lastChunk: true, append: false, metadata: {} }))
          status(TaskState.TASK_STATE_COMPLETED)
        }
      } catch {
        status(controller.signal.aborted ? TaskState.TASK_STATE_CANCELED : TaskState.TASK_STATE_FAILED,
          controller.signal.aborted ? undefined : 'Guide execution failed')
      } finally {
        active.delete(taskId)
      }
    },
  }
  const handler = new DefaultRequestHandler(card, new InMemoryTaskStore(), executor)
  const app = express()
  app.disable('x-powered-by')
  app.use(extractGuideTrace)
  app.use(express.json({ limit: '256kb' }))
  app.get('/health', (_req, res) => res.json({ status: 'ok', role, mode }))
  app.use(['/.well-known/agent-card.json', '/.well-known/agent.json'],
    agentCardHandler({ agentCardProvider: handler, legacyCompat: { enabled: true } }))
  // This host is internal. Native Gateway caller authentication is a separate managed resource.
  app.use('/a2a/jsonrpc', jsonRpcHandler({ requestHandler: handler,
    userBuilder: UserBuilder.noAuthentication, legacyCompat: { enabled: true } }))
  app.use((error, _req, res, _next) => {
    res.status(error.type === 'entity.too.large' ? 413 : 400).json({ error: 'invalid_request' })
  })
  return { app, card, abortActive: () => { for (const controller of active.values()) controller.abort() } }
}
