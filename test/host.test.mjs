import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import test from 'node:test'
import { apply } from '../src/host.mjs'

function fixture() {
  const events = new EventEmitter()
  const started = Promise.withResolvers()
  const finish = Promise.withResolvers()
  const session = {
    id: 'session-1',
    requestContext: () => ({ provider: 'local', model: 'fixture' }),
    deriveMessages: () => [{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'Please test.' }] }],
  }
  let route, dispose
  const calls = []
  apply({
    on: events.on.bind(events),
    effect(install) { dispose = install() },
    sessions: { get: id => id === session.id ? session : undefined },
    webServer: { register(value) { route = value; return () => { route = undefined } } },
    llm: {
      async prepareCall(config) {
        return { config, async *stream(options) {
          calls.push(options)
          started.resolve(options.signal)
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'text-delta', index: 0, text: 'Summarize ' }
          await finish.promise
          yield { type: 'text-delta', index: 0, text: 'the results.' }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: 'Summarize the results.' } }
          yield { type: 'finish', reason: { kind: 'stop' } }
        } }
      },
    },
  }, { timeoutMs: 3000 })
  assert.equal(route.auth, 'required')
  assert.equal(route.path, '/api/dsh-followup-hint/suggest')
  async function suggest(kind = 'owner', site = 'same-origin') {
    const req = Readable.from([Buffer.from(JSON.stringify({ sessionId: session.id }))])
    req.method = 'POST'
    req.headers = { 'content-type': 'application/json', 'sec-fetch-site': site }
    const res = new EventEmitter()
    res.writeHead = (status, headers) => {
      res.status = status
      res.headers = headers
      return res
    }
    res.end = body => { res.body = body }
    await route.handler(req, res, { principal: { kind } })
    assert.equal(res.headers['cache-control'], 'no-store')
    assert.equal(res.listenerCount('close'), 0)
    return { status: res.status, body: res.body }
  }
  return {
    suggest, calls, started: started.promise, finish: finish.resolve,
    complete: () => events.emit('session/event', session, { type: 'turn/end', data: { reason: { kind: 'completed' } } }),
    restart: () => events.emit('session/event', session, { type: 'turn/start' }),
    close: () => events.emit('session/disposed', session),
    unload() { dispose(); assert.equal(route, undefined) },
  }
}

test('only the owner may request a completed turn, assembling one streamed suggestion', async () => {
  const host = fixture()
  assert.equal((await host.suggest()).status, 204)
  host.complete()
  assert.equal((await host.suggest('guest')).status, 403)
  assert.equal((await host.suggest('owner', 'cross-site')).status, 403)
  assert.equal(host.calls.length, 0)
  const response = host.suggest()
  await host.started
  assert.equal((await host.suggest()).status, 204)
  host.finish()
  assert.deepEqual(await response, { status: 200, body: JSON.stringify({ text: 'Summarize the results.' }) })
  assert.equal(host.calls.length, 1)
  assert.equal(host.calls[0].messages[0].source.kind, 'dsh-followup-hint')
  assert.equal(host.calls[0].messages[0].content[0].text, 'user: Please test.')
  host.unload()
})

for (const action of ['restart', 'close', 'unload']) {
  test(`${action} aborts the request and discards late chunks`, async () => {
    const host = fixture()
    host.complete()
    const response = host.suggest()
    const signal = await host.started
    host[action]()
    assert.ok(signal.aborted)
    host.finish()
    assert.deepEqual(await response, { status: 204, body: undefined })
    if (action !== 'unload') host.unload()
  })
}
