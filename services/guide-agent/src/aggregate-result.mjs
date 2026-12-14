// Demo aggregate boundary. Business fields and values remain the caller's check.
const forbidden = /^(?:customer_id|application_id|policy_id|beneficiary|insured_pet|birth_date|national_id|my_number|phone|address|full_name|raw_records)$/i

const finalJSONRejection = Symbol('finalJSONRejection')
const finalJSONRejections = new Set(['SYNTAX', 'ROOT_SHAPE', 'LIMIT', 'FORBIDDEN_FIELD_VALUE', 'UNSAFE_NUMBER', 'OTHER_VALUE_TYPE'])

export function finalJSONRejectionCode(error) {
  const code = error?.[finalJSONRejection]
  return finalJSONRejections.has(code) ? code : 'UNCONFIRMED'
}

function aggregateError(code) {
  const error = new Error('invalid_aggregate')
  error.code = code
  error[finalJSONRejection] = code
  return error
}

function finalShape(value) {
  if (value === null) return 'NULL'
  if (Array.isArray(value)) return value.length ? 'ARRAY' : 'EMPTY_ARRAY'
  if (typeof value === 'object') return Object.keys(value).length ? 'OBJECT' : 'EMPTY_OBJECT'
  if (typeof value === 'string') return 'STRING'
  if (typeof value === 'number') return 'NUMBER'
  if (typeof value === 'boolean') return 'BOOLEAN'
  return 'UNPARSED'
}

export function aggregateJSON(value) {
  let nodes = 0
  function scan(current, depth = 0) {
    if (++nodes > 1024 || depth > 12) throw aggregateError('LIMIT')
    if (Array.isArray(current)) {
      if (current.length > 20) throw aggregateError('LIMIT')
      for (const row of current) scan(row, depth + 1)
    } else if (current && typeof current === 'object') {
      for (const [key, item] of Object.entries(current)) {
        if (forbidden.test(key) || key === 'guide_error') throw aggregateError('FORBIDDEN_FIELD_VALUE')
        scan(key, depth + 1)
        scan(item, depth + 1)
      }
    } else if (typeof current === 'number') {
      if (!Number.isFinite(current) || (Number.isInteger(current) && !Number.isSafeInteger(current))) throw aggregateError('UNSAFE_NUMBER')
    } else if (typeof current === 'string') {
      if (current.length > 200) throw aggregateError('LIMIT')
      if (/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(current) || /\b\d{4}-\d{2}-\d{2}\b/.test(current)) throw aggregateError('FORBIDDEN_FIELD_VALUE')
    } else if (current !== null && typeof current !== 'boolean') throw aggregateError('OTHER_VALUE_TYPE')
  }
  if (!value || typeof value !== 'object' || Object.keys(value).length === 0) throw aggregateError('ROOT_SHAPE')
  scan(value)
  let text
  try { text = JSON.stringify(value) } catch { throw aggregateError('OTHER_VALUE_TYPE') }
  if (typeof text !== 'string') throw aggregateError('OTHER_VALUE_TYPE')
  if (Buffer.byteLength(text) > 65536) throw aggregateError('LIMIT')
  return text
}

function projectInsuranceConversionAggregate(serialized) {
  const value = JSON.parse(serialized)
  const validCount = count => Number.isSafeInteger(count) && count >= 0
  if (!value || typeof value !== 'object' || Array.isArray(value)
      || !validCount(value.total_applications) || !validCount(value.total_policies)
      || !Array.isArray(value.products) || value.products.length === 0) throw aggregateError('ROOT_SHAPE')

  const productIds = new Set()
  const products = value.products.map(product => {
    if (!product || typeof product !== 'object' || Array.isArray(product)
        || typeof product.product_id !== 'string' || product.product_id.length === 0
        || !validCount(product.applications) || !validCount(product.policies)
        || typeof product.conversion_rate_percent !== 'number' || !Number.isFinite(product.conversion_rate_percent)
        || productIds.has(product.product_id)) throw aggregateError('ROOT_SHAPE')
    productIds.add(product.product_id)
    return { product_id: product.product_id, applications: product.applications,
      policies: product.policies, conversion_rate_percent: product.conversion_rate_percent }
  })

  return aggregateJSON({ total_applications: value.total_applications, total_policies: value.total_policies, products })
}

export function finalJSON(text, { projectInsuranceConversion = false } = {}) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > 65536) {
    const error = aggregateError(typeof text !== 'string' ? 'OTHER_VALUE_TYPE' : 'LIMIT')
    error.jsonFinalShape = 'UNPARSED'
    throw error
  }
  let value
  try { value = JSON.parse(text) } catch {
    const error = aggregateError('SYNTAX')
    error.jsonFinalShape = 'UNPARSED'
    throw error
  }
  const shape = finalShape(value)
  if (!['OBJECT', 'ARRAY'].includes(shape)) {
    const error = aggregateError('ROOT_SHAPE')
    error.jsonFinalShape = shape
    throw error
  }
  if (Object.hasOwn(value, 'guide_error')) {
    if (Object.keys(value).length === 1 && value.guide_error === 'INSUFFICIENT_OBSERVATIONS') {
      const error = aggregateError('INSUFFICIENT_OBSERVATIONS')
      error.jsonFinalShape = shape
      throw error
    }
  }
  try {
    const serialized = aggregateJSON(value)
    return projectInsuranceConversion ? projectInsuranceConversionAggregate(serialized) : serialized
  } catch (error) {
    error.jsonFinalShape = shape
    throw error
  }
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
  for (const candidate of candidates) assertNoGuideError(candidate)
  const marked = candidates.filter(item => item && typeof item === 'object' && Object.hasOwn(item, 'guide_result'))
  if (!marked.length) return undefined
  const canonical = marked.map(item => {
    if (Object.keys(item).length !== 1) throw new Error('ambiguous_aggregate')
    return aggregateJSON(item.guide_result)
  })
  if (marked.length !== candidates.length || canonical.some(text => text !== canonical[0])) throw new Error('ambiguous_aggregate')
  return { guide_result: JSON.parse(canonical[0]) }
}

function assertNoGuideError(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  if (Object.hasOwn(value, 'guide_error')) {
    if (Object.keys(value).length === 1 && value.guide_error === 'INSUFFICIENT_OBSERVATIONS') {
      throw aggregateError('INSUFFICIENT_OBSERVATIONS')
    }
    throw aggregateError('FORBIDDEN_FIELD_VALUE')
  }
}

export function executeAggregate(output, { projectInsuranceConversion = false } = {}) {
  const envelope = extractEnvelope(output, 0)
  if (envelope === undefined) return undefined
  const serialized = aggregateJSON(envelope.guide_result)
  return projectInsuranceConversion ? projectInsuranceConversionAggregate(serialized) : serialized
}
