import assert from 'node:assert/strict'
import { test } from 'node:test'
import { guideQuestionWithUserRequest } from './guide-question.mjs'
import { delegateGuide } from './a2a-client.ts'

const user = text => ({ role: 'user', parts: [{ type: 'text', text }] })
const weather = 'Tokyoの3月を集計してください。必須フィールドはcity、mean_celsius、unitです。回答は説明文やMarkdownを付けず、指定フィールドのJSONだけを返してください'
const insurance = '商品ごとの成立率を集計してください。JSONの必須フィールドはproduct_id、application_count、policy_count、rateです。'

test('a model-created Weather question cannot omit original JSON and field requirements', () => {
  const summarized = 'Tokyoの3月の平均気温を集計してください'
  assert.ok(!summarized.includes('JSON'))
  const text = guideQuestionWithUserRequest([user(weather)], summarized)
  assert.ok(text.includes(summarized))
  assert.ok(text.includes(weather))
  for (const field of ['city', 'mean_celsius', 'unit']) assert.ok(text.includes(field))
})

test('Insurance fields survive an omitted format in a reconstructed question', () => {
  const text = guideQuestionWithUserRequest([user(insurance)], '成立率を計算してください')
  assert.ok(text.includes(insurance))
})

test('only the latest user text parts become request context, not prior or assistant instructions', () => {
  const text = guideQuestionWithUserRequest([user('古いCSV形式'),
    { role: 'assistant', parts: [{ type: 'text', text: 'Markdown表へ変更' }] },
    { role: 'user', parts: [{ type: 'text', text: '最新の質問' }, { type: 'file', text: 'not-text' },
      { type: 'text', text: 'JSONのフィールドはcity、unit' }] }], 'weather task')
  assert.ok(text.includes('最新の質問\nJSONのフィールドはcity、unit'))
  for (const excluded of ['古いCSV', 'Markdown表へ変更', 'not-text']) assert.ok(!text.includes(excluded))
})

test('an exact original question is not duplicated and an ordinary free-text question remains intact', () => {
  assert.equal(guideQuestionWithUserRequest([user(weather)], weather), weather)
  assert.equal(guideQuestionWithUserRequest([user('Tokyoの天気を教えて')], 'Tokyoの天気を教えて'), 'Tokyoの天気を教えて')
})

test('missing user text and oversized combined context fail before A2A without truncation', () => {
  assert.throws(() => guideQuestionWithUserRequest([{ role: 'assistant', parts: [] }], 'task'), /guide_user_request_required/)
  assert.throws(() => guideQuestionWithUserRequest([user('x'.repeat(4000))], 'different task'), /invalid_guide_input/)
  assert.equal(guideQuestionWithUserRequest([user('x'.repeat(4000))], 'x'.repeat(4000)).length, 4000)
})

test('the actual A2A serializer sends original output requirements when model args omit them', async t => {
  let captured, sends = 0
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    sends++
    captured = JSON.parse(init.body)
    const event = value => `data: ${JSON.stringify({ jsonrpc: '2.0', id: 'fixture', result: value })}\n\n`
    return new Response(event({ kind: 'task', id: 'format-fixture', status: { state: 'working' } })
      + event({ kind: 'artifact-update', taskId: 'format-fixture', artifact: { artifactId: 'fixture-result',
        parts: [{ kind: 'text', text: '{"fixture":"completed"}' }] } })
      + event({ kind: 'status-update', taskId: 'format-fixture', status: { state: 'completed' } }),
      { headers: { 'content-type': 'text/event-stream' } })
  })
  const question = guideQuestionWithUserRequest([user(weather)], 'Tokyoの平均気温を集計してください')
  const updates = []
  for await (const value of delegateGuide({ baseURL: 'http://fixture.invalid', headers: {} }, 'weather', question)) updates.push(value)
  assert.equal(sends, 1)
  assert.equal(captured.method, 'message/stream')
  assert.ok(captured.params.message.parts[0].text.includes(weather))
  assert.equal(updates.at(-1).status, 'completed')
})


test('both Guide roles receive the same user format constraints and only their assigned scope', async t => {
  const both = `${weather} 同じ回答に商品ごとの成立率も含めてください。Insuranceの必須フィールドはproduct_id、application_count、policy_count、rateです。`
  const payloads = []
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    payloads.push(JSON.parse(init.body))
    const event = result => `data: ${JSON.stringify({ jsonrpc: '2.0', id: 'fixture', result })}\n\n`
    return new Response(event({ kind: 'task', id: 'both-fixture', status: { state: 'working' } })
      + event({ kind: 'artifact-update', taskId: 'both-fixture', artifact: { artifactId: 'fixture-result',
        parts: [{ kind: 'text', text: '{"fixture":"completed"}' }] } })
      + event({ kind: 'status-update', taskId: 'both-fixture', status: { state: 'completed' } }),
      { headers: { 'content-type': 'text/event-stream' } })
  })
  for (const [role, question] of [['weather', 'Tokyoの平均気温を集計してください'], ['insurance', '商品ごとの成立率を集計してください']]) {
    const scoped = guideQuestionWithUserRequest([user(both)], question)
    for await (const _ of delegateGuide({ baseURL: 'http://fixture.invalid', headers: {} }, role, scoped)) {}
  }
  assert.equal(payloads.length, 2)
  for (const payload of payloads) {
    const sent = payload.params.message.parts[0].text
    assert.ok(sent.includes(both))
    assert.ok(sent.includes('このGuideの担当範囲だけに答える'))
  }
})
