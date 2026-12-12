// Demo aggregate boundary. Business fields and values remain the caller's check.
const forbidden = /^(?:customer_id|application_id|policy_id|beneficiary|insured_pet|birth_date|national_id|my_number|phone|address|full_name|raw_records)$/i

export function aggregateJSON(value) {
  let nodes = 0
  function scan(current, depth = 0) {
    if (++nodes > 1024 || depth > 12) throw new Error('invalid_aggregate')
    if (Array.isArray(current)) {
      if (current.length > 20) throw new Error('invalid_aggregate')
      for (const row of current) scan(row, depth + 1)
    } else if (current && typeof current === 'object') {
      for (const [key, item] of Object.entries(current)) {
        if (forbidden.test(key)) throw new Error('invalid_aggregate')
        scan(key, depth + 1)
        scan(item, depth + 1)
      }
    } else if (typeof current === 'number') {
      if (!Number.isFinite(current) || (Number.isInteger(current) && !Number.isSafeInteger(current))) throw new Error('invalid_aggregate')
    } else if (typeof current === 'string') {
      if (current.length > 200 || /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(current)
          || /\b\d{4}-\d{2}-\d{2}\b/.test(current)) throw new Error('invalid_aggregate')
    } else if (current !== null && typeof current !== 'boolean') throw new Error('invalid_aggregate')
  }
  if (!value || typeof value !== 'object' || Object.keys(value).length === 0) throw new Error('invalid_aggregate')
  scan(value)
  const text = JSON.stringify(value)
  if (Buffer.byteLength(text) > 65536) throw new Error('invalid_aggregate')
  return text
}

export function finalJSON(text) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > 65536) throw new Error('invalid_aggregate')
  return aggregateJSON(JSON.parse(text))
}

// Follow only Context Mesh's result/content envelopes; never search arbitrary rows.
function unwrap(value, depth = 0) {
  if (depth > 8) throw new Error('ambiguous_aggregate')
  if (typeof value === 'string') {
    let parsed
    try { parsed = JSON.parse(value) } catch { return value }
    return unwrap(parsed, depth + 1)
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value
  if (Object.hasOwn(value, 'guide_result')) return value
  const keys = Object.keys(value)
  if (keys.length === 1 && keys[0] === 'result') return unwrap(value.result, depth + 1)
  if (Object.hasOwn(value, 'content')) return extractEnvelope(value, depth + 1)
  return value
}

function extractEnvelope(output, depth) {
  if (output.isError) throw new Error('ambiguous_aggregate')
  const candidates = []
  if (output.structuredContent !== undefined) candidates.push(unwrap(output.structuredContent, depth + 1))
  if (output.content !== undefined) {
    if (!Array.isArray(output.content) || output.content.length !== 1 || output.content[0]?.type !== 'text') throw new Error('ambiguous_aggregate')
    candidates.push(unwrap(output.content[0].text, depth + 1))
  }
  const marked = candidates.filter(item => item && typeof item === 'object' && Object.hasOwn(item, 'guide_result'))
  if (!marked.length) return undefined
  const canonical = marked.map(item => {
    if (Object.keys(item).length !== 1) throw new Error('ambiguous_aggregate')
    return aggregateJSON(item.guide_result)
  })
  if (marked.length !== candidates.length || canonical.some(text => text !== canonical[0])) throw new Error('ambiguous_aggregate')
  return { guide_result: JSON.parse(canonical[0]) }
}

export function executeAggregate(output) {
  const envelope = extractEnvelope(output, 0)
  return envelope === undefined ? undefined : aggregateJSON(envelope.guide_result)
}
