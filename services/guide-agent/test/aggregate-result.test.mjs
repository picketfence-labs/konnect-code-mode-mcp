import assert from 'node:assert/strict'
import { test } from 'node:test'
import { aggregateJSON, executeAggregate, finalJSON, finalJSONRejectionCode } from '../src/aggregate-result.mjs'

const envelope = value => ({ content: [{ type: 'text', text: JSON.stringify(value) }] })
test('only a closed, unambiguous root marker is selected', () => {
  const value = { count: 7, mean: 9.25 }, marked = { guide_result: value }
  assert.equal(executeAggregate(envelope(marked)), JSON.stringify(value))
  assert.equal(executeAggregate({ ...envelope(marked), structuredContent: { result: marked } }), JSON.stringify(value))
  assert.equal(executeAggregate(envelope({ rows: [marked] })), undefined)
  assert.equal(executeAggregate(envelope(value)), undefined)
  assert.throws(() => executeAggregate({ ...envelope(marked), structuredContent: { result: { guide_result: { count: 8 } } } }))
  assert.throws(() => executeAggregate({ ...envelope(marked), structuredContent: { result: value } }))
  assert.throws(() => executeAggregate({ content: [...envelope(marked).content, ...envelope(marked).content] }))
  assert.throws(() => executeAggregate(envelope({ ...marked, extra: true })))
})

test('aggregate validation rejects bounds, unsafe numbers and known individual fields/values', () => {
  const deep = { value: 1 }; for (let i = 0; i < 14; i++) deep.value = { ...deep }
  const cases = [null, [], {}, 1, 'text', { count: Infinity }, { count: NaN }, { count: 9007199254740992 },
    { city: 'x'.repeat(201) }, { city: 'a@example.invalid' }, { city: '2020-01-01' }, { address: 'fixture' }, { 'person@example.invalid': 1 }, { '2020-01-01': 1 }, { ['x'.repeat(201)]: 1 },
    Array(21).fill({ count: 1 }), deep, { fields: Array(20).fill(Array(20).fill(Array(20).fill(1))) }]
  for (const value of cases) assert.throws(() => aggregateJSON(value))
  assert.throws(() => finalJSON('{"count":9007199254740993}'))
  assert.throws(() => finalJSON('{"mean":1e400}'))
  assert.equal(finalJSON('{"mean":12.5}'), '{"mean":12.5}')
})

test('final JSON rejection classes are fixed and preserve accepted aggregates', () => {
  const object = { count: 7, mean: 9.25 }
  const top5 = [
    { city: 'A', total: 5 }, { city: 'B', total: 4 }, { city: 'C', total: 3 },
    { city: 'D', total: 2 }, { city: 'E', total: 1 },
  ]
  assert.equal(finalJSON(JSON.stringify(object)), JSON.stringify(object))
  assert.equal(finalJSON(JSON.stringify(top5)), JSON.stringify(top5))
  assert.equal(finalJSON(JSON.stringify({ city: 'x'.repeat(200) })), JSON.stringify({ city: 'x'.repeat(200) }))
  assert.equal(finalJSON(JSON.stringify(Array(20).fill({ count: 1 }))), JSON.stringify(Array(20).fill({ count: 1 })))

  const rejection = fn => {
    let thrown
    try { fn() } catch (error) { thrown = error }
    assert.ok(thrown, 'expected final JSON rejection')
    return finalJSONRejectionCode(thrown)
  }
  assert.equal(rejection(() => finalJSON('```json\n{"count":7}\n```')), 'SYNTAX')
  assert.equal(rejection(() => finalJSON('null')), 'ROOT_SHAPE')
  assert.equal(rejection(() => finalJSON('7')), 'ROOT_SHAPE')
  assert.equal(rejection(() => finalJSON('[]')), 'ROOT_SHAPE')
  assert.equal(rejection(() => finalJSON(undefined)), 'OTHER_VALUE_TYPE')
  assert.equal(rejection(() => finalJSON(JSON.stringify({ city: 'x'.repeat(201) }))), 'LIMIT')
  assert.equal(rejection(() => finalJSON(JSON.stringify(Array(21).fill({ count: 1 })))), 'LIMIT')
  assert.equal(rejection(() => finalJSON(' '.repeat(65537))), 'LIMIT')
  assert.equal(rejection(() => finalJSON('{"count":9007199254740993}')), 'UNSAFE_NUMBER')
  assert.equal(rejection(() => finalJSON('{"mean":1e400}')), 'UNSAFE_NUMBER')
  assert.equal(rejection(() => finalJSON('{"address":"fixture"}')), 'FORBIDDEN_FIELD_VALUE')
  assert.equal(rejection(() => finalJSON('{"city":"a@example.invalid"}')), 'FORBIDDEN_FIELD_VALUE')
  assert.equal(rejection(() => finalJSON('{"city":"2020-01-01"}')), 'FORBIDDEN_FIELD_VALUE')
  assert.equal(rejection(() => aggregateJSON({ value: undefined })), 'OTHER_VALUE_TYPE')
  const unknownError = new Error('private text')
  const unknownMetric = { json_final_rejection: finalJSONRejectionCode(unknownError) }
  assert.equal(unknownMetric.json_final_rejection, 'UNCONFIRMED')
  assert.doesNotMatch(JSON.stringify(unknownMetric), /private text/)
})

test('reserved guide_error envelopes cannot be selected or hidden inside an aggregate', () => {
  assert.throws(() => executeAggregate(envelope({ guide_error: 'INSUFFICIENT_OBSERVATIONS' })), error => error.code === 'INSUFFICIENT_OBSERVATIONS')
  assert.throws(() => executeAggregate(envelope({ guide_result: { guide_error: 'INSUFFICIENT_OBSERVATIONS' } })))
  assert.throws(() => executeAggregate(envelope({ guide_error: 'INSUFFICIENT_OBSERVATIONS', extra: true })))
  assert.throws(() => executeAggregate(envelope({ guide_error: 'UNKNOWN' })))
  assert.throws(() => aggregateJSON({ count: 1, nested: { guide_error: 'INSUFFICIENT_OBSERVATIONS' } }))
})

test('envelope recursion and response size are bounded', () => {
  let value = { guide_result: { count: 1 } }
  for (let i = 0; i < 10; i++) value = { result: value }
  assert.throws(() => executeAggregate(envelope(value)))
  assert.throws(() => finalJSON(' '.repeat(65537)))
})

test('insurance conversion projection validates the source first and emits only the requested fields', () => {
  const source = { total_applications: 7, total_policies: 3, overall_conversion_rate_percent: 42.86,
    products: [{ product_id: 'PRD-X', applications: 7, policies: 3, conversion_rate_percent: 42.86, rank: 1 }] }
  const expected = { total_applications: 7, total_policies: 3,
    products: [{ product_id: 'PRD-X', applications: 7, policies: 3, conversion_rate_percent: 42.86 }] }
  const projected = executeAggregate(envelope({ guide_result: source }), { projectInsuranceConversion: true })
  assert.equal(projected, JSON.stringify(expected))
  assert.equal(finalJSON(projected), projected)
  assert.equal(finalJSON(JSON.stringify(source), { projectInsuranceConversion: true }), projected)

  const invalid = [
    { ...source, total_policies: undefined },
    { ...source, total_applications: -1 },
    { ...source, total_applications: 1.5 },
    { ...source, products: [] },
    { ...source, products: [{ ...source.products[0], product_id: '' }] },
    { ...source, products: [{ ...source.products[0], applications: -1 }] },
    { ...source, products: [{ ...source.products[0], policies: 1.5 }] },
    { ...source, products: [{ ...source.products[0], conversion_rate_percent: '42.86' }] },
    { ...source, products: [source.products[0], { ...source.products[0] }] },
  ]
  for (const value of invalid) {
    assert.throws(() => finalJSON(JSON.stringify(value), { projectInsuranceConversion: true }),
      error => finalJSONRejectionCode(error) === 'ROOT_SHAPE')
  }
  assert.throws(() => executeAggregate(envelope({ guide_result: { ...source, unsafe_extra: { phone: 'fixture' } } }),
    { projectInsuranceConversion: true }), error => finalJSONRejectionCode(error) === 'FORBIDDEN_FIELD_VALUE')
})
