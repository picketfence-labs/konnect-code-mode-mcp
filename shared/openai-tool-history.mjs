/** Preserve the declared function name on tool results for compatible relays.
 * Only a preceding, uniquely identified assistant call can supply the name.
 * Run before validation accounting so its exact request bytes are reserved.
 */
export function withToolResponseNames(init = {}, onBinding = () => {}) {
  if (typeof init.body !== 'string') return init
  let body
  try { body = JSON.parse(init.body) } catch { throw new Error('invalid_tool_history') }
  if (!Array.isArray(body?.messages) || !body.messages.some(m => m?.role === 'tool' || (m?.role === 'assistant' && m.tool_calls?.length))) {
    onBinding(Object.freeze({ tool_results: 0, matched_results: 0, added_names: 0, wrapped_results: 0 }))
    return init
  }
  if (body.tools !== undefined && !Array.isArray(body.tools)) throw new Error('invalid_tool_history')
  const declared = new Set((body.tools ?? []).filter(t => t?.type === 'function').map(t => t.function?.name))
  const calls = new Map()
  const completed = new Set()
  const pending = new Set()
  const stats = { tool_results: 0, matched_results: 0, added_names: 0, wrapped_results: 0 }
  let changed = false
  const messages = body.messages.map(message => {
    if (message?.role !== 'tool' && pending.size) throw new Error('invalid_tool_history')
    if (message?.role === 'assistant') {
      for (const call of message.tool_calls ?? []) {
        const name = call?.function?.name, id = call?.id
        if (call?.type !== 'function' || typeof id !== 'string' || !id || id.length > 256
            || typeof name !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(name)
            || !declared.has(name) || calls.has(id)) throw new Error('invalid_tool_history')
        calls.set(id, name)
        pending.add(id)
      }
    }
    if (message?.role !== 'tool') return message
    stats.tool_results++
    const id = message.tool_call_id, name = calls.get(id)
    if (!name || completed.has(id) || (message.name !== undefined && message.name !== name)) {
      throw new Error('invalid_tool_history')
    }
    completed.add(id)
    pending.delete(id)
    stats.matched_results++
    if (typeof message.content !== 'string') throw new Error('invalid_tool_history')
    let value, jsonValue = true
    try { value = JSON.parse(message.content) } catch { value = message.content; jsonValue = false }
    const object = value !== null && typeof value === 'object' && !Array.isArray(value)
    const content = object ? message.content : '{"result":' + (jsonValue ? message.content : JSON.stringify(message.content)) + '}'
    if (!object) stats.wrapped_results++
    if (message.name !== name) stats.added_names++
    if (message.name === name && object) return message
    changed = true
    return { ...message, name, content }
  })
  if (pending.size) throw new Error('invalid_tool_history')
  onBinding(Object.freeze(stats))
  return changed ? { ...init, body: JSON.stringify({ ...body, messages }) } : init
}
