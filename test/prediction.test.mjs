import assert from 'node:assert/strict'
import test from 'node:test'
import { createPredictor } from '../src/prediction.mjs'

const message = (role, text, kind = role) => ({ role, source: { kind }, content: [{ type: 'text', text }] })
const session = {
  id: 'current',
  requestContext: () => ({ provider: 'chat-provider', model: 'chat-model', reasoningEffort: 'high' }),
  deriveMessages: () => [
    message('system', 'internal instructions'),
    message('user', '请运行验收。'),
    message('user', 'runtime context', 'runtime-context'),
    message('assistant', '验收通过。'),
    message('toolResult', 'private tool output'),
  ],
}

function setup({ response = '请汇总验收结果。', finish = 'stop', route } = {}) {
  let recorded
  class Assembler {
    finish = { kind: finish }
    push(chunk) { this.block = chunk }
    blocks() { return [this.block] }
  }
  const predict = createPredictor({
    timeoutMs: 1000,
    route,
    createUserMessage: input => ({ role: 'user', ...input }),
    BlockAssembler: Assembler,
    llm: {
      async prepareCall(selection, signal, configure) {
        signal.throwIfAborted()
        const controls = configure({}, { reasoning: { efforts: [{ id: 'low' }, { id: 'high' }] } })
        return {
          config: { ...selection, ...controls },
          async *stream(options) {
            recorded = options
            yield { type: 'text', text: response }
          },
        }
      },
    },
  })
  return { predict, recorded: () => recorded }
}

test('asks for a user follow-up with the route used by the session', async () => {
  const { predict, recorded } = setup()
  assert.equal(await predict(session, new AbortController().signal), '请汇总验收结果。')
  const call = recorded()
  assert.equal(call.provider, 'chat-provider')
  assert.equal(call.model, 'chat-model')
  assert.equal(call.reasoningEffort, 'low')
  assert.equal(call.sessionId, 'current')
  assert.equal(call.messages[0].content[0].text, 'user: 请运行验收。\nassistant: 验收通过。')
})

test('accepts a separate prediction model when configured', async () => {
  const { predict, recorded } = setup({ route: { provider: 'fast-provider', model: 'fast-model' } })
  await predict(session, new AbortController().signal)
  assert.equal(recorded().provider, 'fast-provider')
  assert.equal(recorded().model, 'fast-model')
})

test('suppresses declined and incomplete suggestions', async () => {
  const signal = new AbortController().signal
  assert.equal(await setup({ response: 'NONE' }).predict(session, signal), null)
  assert.equal(await setup({ finish: 'max-tokens' }).predict(session, signal), null)
})

test('declines to predict if the session route is absent', async () => {
  const { predict, recorded } = setup()
  assert.equal(await predict({ ...session, requestContext: () => undefined }, new AbortController().signal), null)
  assert.equal(recorded(), undefined)
})

test('does not dispatch an auxiliary call after cancellation', async () => {
  const { predict, recorded } = setup()
  const signal = AbortSignal.abort()
  await assert.rejects(predict(session, signal), { name: 'AbortError' })
  assert.equal(recorded(), undefined)
})

test('caps long UTF-8 history without damaging the retained text', async () => {
  const { predict, recorded } = setup()
  await predict({ ...session, deriveMessages: () => [message('user', '请求'), message('assistant', '验'.repeat(8000))] }, new AbortController().signal)
  const body = recorded().messages[0].content[0].text
  assert.match(body, /^assistant: 验+$/u)
  assert.ok(Buffer.byteLength(body) <= 8000)
})
