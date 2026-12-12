'use client'

import { useChat } from '@ai-sdk/react'
import { DefaultChatTransport } from 'ai'
import { useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { MCP_SERVERS } from './mcp-servers'

// LLMの実トークナイザーではなく、文字数からの概算（英語圏で一般的な4文字≒1トークン目安）。
// tool呼び出し1件ごとの入出力サイズ感（トークン削減効果）を示す目的で十分な精度とする
function estimateTokens(value: unknown): number {
  if (value === undefined) return 0
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  if (!text) return 0
  return Math.ceil(text.length / 4)
}

export default function ChatPage() {
  // basePath（next.config.jsの'/chat-ui'）はnext/linkと違いfetch呼び出し先には
  // 自動で付与されないため、APIパスを明示的に揃える
  const { messages, sendMessage, status, error, stop } = useChat({
    transport: new DefaultChatTransport({ api: '/chat-ui/api/chat' }),
  })
  const [input, setInput] = useState('')

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!input.trim()) return
    sendMessage({ text: input })
    setInput('')
  }

  return (
    <main className="mx-auto flex h-screen max-w-3xl flex-col p-4">
      <header className="mb-4">
        <h1 className="text-xl font-semibold">Context Mesh Chat Demo</h1>
        <p className="text-sm text-slate-500">
          世界の都市の月別気温と、保険の申込・契約・請求を質問できます。気温の例では12,000件の生データを読まずに集計できます。
        </p>
      </header>

      <div className="flex-1 space-y-4 overflow-y-auto rounded-lg border border-slate-200 bg-white p-4">
        {messages.map((message) => (
          <div key={message.id} className="space-y-2">
            <div className="text-xs font-medium uppercase text-slate-400">
              {message.role === 'user' ? 'あなた' : 'エージェント'}
            </div>
            {message.parts.map((part, i) => {
              if (part.type === 'text') {
                return (
                  <div key={i} className="prose prose-sm prose-slate max-w-none">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{part.text}</ReactMarkdown>
                  </div>
                )
              }
              // MCP経由のツール（search/get_schema/execute等）は動的ツールとして
              // type: 'dynamic-tool' で届く。静的ツールの 'tool-<name>' とは別扱い
              if (part.type === 'dynamic-tool' || part.type.startsWith('tool-')) {
                const toolPart = part as {
                  type: string
                  toolName?: string
                  toolCallId: string
                  state: string
                  input?: unknown
                  output?: unknown
                }
                const toolName = toolPart.toolName ?? toolPart.type.replace(/^tool-/, '')
                const server = MCP_SERVERS.find(({ id }) => toolName.startsWith(`${id}_`))
                const originalToolName = server ? toolName.slice(server.id.length + 1) : toolName
                const delegation = originalToolName === 'guide' && server
                const update = toolPart.output as { status?: string } | undefined
                const stateLabel = delegation && update?.status === 'working' ? '委譲先が処理中'
                  : delegation && update?.status === 'completed' ? '委譲完了' : toolPart.state
                return (
                  <div
                    key={toolPart.toolCallId ?? i}
                    className="rounded border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900"
                  >
                    {server && (
                      <span className="mr-2 rounded bg-amber-200 px-1.5 py-0.5 font-semibold">
                        {delegation ? `${server.id === 'insurance' ? 'Insurance' : 'Weather'} Guide` : server.label}
                      </span>
                    )}
                    <span className="font-mono font-semibold">{delegation ? 'A2A' : originalToolName}</span>
                    {' — '}
                    {stateLabel}
                    {!delegation && toolPart.state === 'output-available' && (
                      <span>
                        {' '}
                        （input: {estimateTokens(toolPart.input)} tokens | output:{' '}
                        {estimateTokens(toolPart.output)} tokens）
                      </span>
                    )}
                  </div>
                )
              }
              return null
            })}
          </div>
        ))}
      </div>

      {error && (
        <p role="alert" className="mt-3 text-sm text-red-700">
          チャットの応答を取得できませんでした。
        </p>
      )}

      <form onSubmit={onSubmit} className="mt-4 flex gap-2">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="例: 3月の平均気温Top5、または商品ごとの保険申込の成立率"
          className="flex-1 rounded border border-slate-300 px-3 py-2 text-sm"
          disabled={status === 'streaming' || status === 'submitted'}
        />
        {(status === 'streaming' || status === 'submitted') && (
          <button type="button" onClick={() => stop()} className="rounded border border-slate-300 px-4 py-2 text-sm">
            停止
          </button>
        )}
        <button
          type="submit"
          className="rounded bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          disabled={status === 'streaming' || status === 'submitted'}
        >
          送信
        </button>
      </form>
    </main>
  )
}
