import assert from 'node:assert/strict'
import { test } from 'node:test'
import { aggregateJSON, executeAggregate, finalJSON } from '../src/aggregate-result.mjs'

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

test('envelope recursion and response size are bounded', () => {
  let value = { guide_result: { count: 1 } }
  for (let i = 0; i < 10; i++) value = { result: value }
  assert.throws(() => executeAggregate(envelope(value)))
  assert.throws(() => finalJSON(' '.repeat(65537)))
})
