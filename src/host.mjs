import Schema from '@deepseek-ai/schemastery'
import { BlockAssembler, createUserMessage } from '@deepseek-ai/dsh-llm'
import { createPredictor } from './prediction.mjs'

const PATH = '/api/dsh-followup-hint/suggest'
const BODY_BYTES = 1024

export const name = 'dsh-followup-hint'
export const inject = ['webServer', 'sessions', 'llm']
export const Config = Schema.object({
  provider: Schema.string().description('Provider override. Set together with model.'),
  model: Schema.string().description('Model override. Set together with provider.'),
  timeoutMs: Schema.number().step(1).min(500).max(30_000).default(12_000),
})

function end(res, status) {
  res.writeHead(status, { 'cache-control': 'no-store' }).end()
}

async function readSessionId(req) {
  const chunks = []
  let bytes = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length
    if (bytes > BODY_BYTES) {
      req.resume()
      return { status: 413 }
    }
    chunks.push(chunk)
  }
  try {
    const { sessionId } = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (typeof sessionId === 'string' && sessionId.length > 0 && sessionId.length <= 256) return { sessionId }
  } catch {
    return { status: 400 }
  }
  return { status: 400 }
}

export function apply(ctx, config) {
  const provider = config.provider?.trim()
  const model = config.model?.trim()
  if (Boolean(provider) !== Boolean(model)) throw new Error('dsh-followup-hint: provider and model must be set together')
  const route = provider && model ? { provider, model } : undefined
  const predict = createPredictor({ llm: ctx.llm, BlockAssembler, createUserMessage, route, timeoutMs: config.timeoutMs })
  const completed = new WeakMap()
  const lifetime = new AbortController()

  function clear(session) {
    completed.get(session)?.request?.abort()
    completed.delete(session)
  }

  ctx.on('session/event', (session, event) => {
    if (event.type !== 'turn/start' && event.type !== 'turn/end') return
    clear(session)
    if (event.type === 'turn/end' && event.data.reason.kind === 'completed') completed.set(session, {})
  }, { global: true })
  ctx.on('session/disposed', clear, { global: true })
  ctx.effect(() => {
    const unregister = ctx.webServer.register({
      kind: 'exact', path: PATH, auth: 'required',
      async handler(req, res, peer) {
        if (peer?.principal.kind !== 'owner' || req.headers['sec-fetch-site'] === 'cross-site') return end(res, 403)
        if (req.method !== 'POST') return res.writeHead(405, { allow: 'POST' }).end()
        if (req.headers['content-type']?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') return end(res, 415)

        let input
        try {
          input = await readSessionId(req)
        } catch {
          if (!res.destroyed) end(res, 400)
          return
        }
        if (input.status !== undefined) return end(res, input.status)
        const session = ctx.sessions.get(input.sessionId)
        const turn = session === undefined ? undefined : completed.get(session)
        if (turn === undefined || turn.request !== undefined) return end(res, 204)

        const request = new AbortController()
        turn.request = request
        const onClose = () => request.abort()
        res.once('close', onClose)
        try {
          const signal = AbortSignal.any([request.signal, lifetime.signal])
          const text = await predict(session, signal)
          if (res.destroyed) return
          if (text === null || signal.aborted || completed.get(session) !== turn) return end(res, 204)
          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
            .end(JSON.stringify({ text }))
        } catch {
          if (!res.destroyed) end(res, 204)
        } finally {
          res.off('close', onClose)
          delete turn.request
        }
      },
    })
    return () => {
      lifetime.abort()
      unregister()
    }
  }, 'dsh-followup-hint HTTP route')
}
