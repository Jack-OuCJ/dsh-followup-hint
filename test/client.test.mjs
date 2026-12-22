import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { runInThisContext } from 'node:vm'

const require = createRequire(import.meta.url)
const { JSDOM } = require('jsdom')
const React = require('react')
const { act, createElement: h } = React
const { createRoot } = require('react-dom/client')
const source = readFileSync(new URL('../src/client.js', import.meta.url), 'utf8')
const suggestion = '请汇总验收结果。'

function setup(t, { mobile = false } = {}) {
  const dom = new JSDOM('<main></main>')
  const { document } = dom.window
  const resizeListeners = new Map()
  const globals = {
    ResizeObserver: class {
      constructor(callback) { this.callback = callback }
      observe(element) { resizeListeners.set(this, element) }
      disconnect() { resizeListeners.delete(this) }
    },
    window: dom.window,
    document,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  }
  const previous = Object.fromEntries(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
  const root = createRoot(document.querySelector('main'))
  const disposers = []
  t.after(() => {
    act(() => root.unmount())
    for (const dispose of disposers.reverse()) dispose?.()
    dom.window.close()
    for (const [key, descriptor] of Object.entries(previous)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
  })

  const requests = []
  t.mock.method(globalThis, 'fetch', (url, init) => new Promise(resolve => {
    assert.equal(url, '/api/dsh-followup-hint/suggest')
    requests.push({ init, resolve })
  }))

  let renderHint
  let injectHint
  dom.window.__ModuleLoader__ = { load({ factory }) {
    factory(require).apply({
      effect: effect => { disposers.push(effect()) },
      slots: {
        inject: (_name, install) => install(),
        register: (entry, render) => { injectHint = entry.inject; renderHint = render },
      },
    })
  } }
  runInThisContext(source, { filename: 'dsh-followup-hint/src/client.js' })

  let sessionId = 'first'
  const sessions = new Map([[sessionId, { running: true, openState: 'open', end: null }]])
  let nextSeq = 1
  function session(id = sessionId) {
    if (!sessions.has(id)) sessions.set(id, { running: false, openState: 'open', end: null })
    return sessions.get(id)
  }
  function finish(reason) {
    return { seq: nextSeq++, time: Date.now(), data: { reason: { kind: reason } } }
  }
  let menuOpen = false
  let blocked = false
  let input = { draft: '', attachmentIds: [], phase: 'plain', draftRev: 0 }
  let capturedRev
  let insertionAllowed = true
  const inserted = []
  const actions = {
    captureInsertion: () => ({ start: 0, end: 0, draftRev: capturedRev ?? input.draftRev }),
    insertText(text, span) {
      if (!insertionAllowed) return false
      inserted.push({ text, span })
      input = { ...input, draft: text, draftRev: input.draftRev + 1 }
      render()
      return true
    },
  }
  function render() {
    const current = session()
    const { hooks, ...injected } = injectHint?.(sessionId) ?? {}
    const source = hooks?.followupHint
    const editable = !blocked && !current.removed && !['adjudicating', 'submitting', 'sending'].includes(input.phase)
    root.render(h('div', { 'data-composer-card': '' },
      h('div', { 'data-composer-overlay': '' },
        renderHint({
          ...injected,
          sessionId,
          useMobile: () => mobile,
          useSession: select => select(current),
          useChat: select => select({ timeline: { turnOrder: [1], turns: new Map([[1, { end: current.end }]]) } }),
          useFollowupHint: source && (select => select(React.useSyncExternalStore(source.subscribe, source.getSnapshot))),
          useInput: select => select(input),
          inputActions: actions,
        }),
        menuOpen ? h('div', { 'data-trigger-menu': '' }, h('div', { role: 'listbox' })) : null),
      h('div', { 'data-input-scroll': '' },
        h('div', null,
          h('div', { 'data-composer-input': '', role: 'textbox', contentEditable: editable, suppressContentEditableWarning: true }, input.draft),
          input.draft === '' && !input.attachmentIds.length ? h('div', { 'data-composer-placeholder': '' }, 'Placeholder') : null,
        ),
      ),
    ))
  }
  const editor = () => document.querySelector('[data-composer-input]')
  act(render)

  return {
    requests, inserted, editor,
    observingEditor: () => [...resizeListeners.values()].includes(editor()),
    resizeEditor() {
      act(() => {
        for (const [observer, target] of resizeListeners) {
          if (target === editor()) observer.callback([{ target }], observer)
        }
      })
    },
    set(next) {
      if ('sessionId' in next) sessionId = next.sessionId
      const current = session()
      if ('running' in next) {
        if (current.running && !next.running && !next.deferEnd) current.end = finish('completed')
        current.running = next.running
      }
      if ('end' in next) current.end = finish(next.end)
      if ('openState' in next) current.openState = next.openState
      if ('menuOpen' in next) menuOpen = next.menuOpen
      if ('blocked' in next) blocked = next.blocked
      if ('removed' in next) current.removed = next.removed
      if ('insertionAllowed' in next) insertionAllowed = next.insertionAllowed
      if ('capturedRev' in next) capturedRev = next.capturedRev
      if ('draft' in next && next.draft !== input.draft) input = { ...input, draft: next.draft, draftRev: input.draftRev + 1 }
      if ('attachmentIds' in next) input = { ...input, attachmentIds: next.attachmentIds }
      if ('phase' in next) input = { ...input, phase: next.phase }
      act(render)
    },
    finishInBackground(id, reason) {
      session(id).end = finish(reason)
    },
    hint() {
      const element = document.querySelector('[data-dsh-followup-hint]')
      return element ? [element.querySelector('span').textContent, element.querySelector('kbd').textContent] : null
    },
    async reply(index, text = suggestion) {
      await act(async () => requests[index].resolve({ status: 200, json: async () => ({ text }) }))
    },
    composition(type) {
      act(() => editor().dispatchEvent(new dom.window.CompositionEvent(type, { bubbles: true })))
    },
    space(options = {}) {
      const event = new dom.window.InputEvent('beforeinput', {
        inputType: 'insertText', data: ' ', bubbles: true, cancelable: true, ...options,
      })
      act(() => editor().dispatchEvent(event))
      return event.defaultPrevented
    },
    tab(options = {}) {
      const event = new dom.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true, ...options })
      act(() => editor().dispatchEvent(event))
      return event.defaultPrevented
    },
  }
}

test('accepts a mobile space without keydown and leaves the next space to the editor', async t => {
  const ui = setup(t, { mobile: true })
  ui.set({ running: false })
  assert.equal(ui.space(), false)
  await ui.reply(0)
  assert.equal(ui.space(), true)
  assert.equal(ui.editor().textContent, suggestion)
  assert.equal(ui.hint(), null)
  assert.equal(ui.space(), false)
  assert.equal(ui.inserted.length, 1)
  ui.set({ draft: '' })
  assert.deepEqual(ui.hint(), [suggestion, 'Space'])
  assert.equal(ui.tab(), true)
})

test('leaves desktop spaces to the editor even when Tab can accept a hint', async t => {
  const ui = setup(t)
  ui.set({ running: false })
  await ui.reply(0)
  assert.equal(ui.space(), false)
  assert.deepEqual(ui.hint(), [suggestion, 'Tab'])
  assert.equal(ui.tab(), true)
})

test('does not consume mobile composition, paste, replacement or rejected insertions', async t => {
  let time = 100
  t.mock.method(Date, 'now', () => time)
  const ui = setup(t, { mobile: true })
  ui.set({ running: false })
  await ui.reply(0)
  for (const options of [
    { isComposing: true }, { inputType: 'insertCompositionText' }, { inputType: 'insertFromPaste' },
    { inputType: 'insertReplacementText' }, { data: '  ' }, { data: '字' }, { cancelable: false },
  ]) assert.equal(ui.space(options), false)
  ui.composition('compositionstart')
  assert.equal(ui.space(), false)
  ui.composition('compositionend')
  assert.equal(ui.space(), false)
  time += 11
  ui.editor().setAttribute('data-composer-composing', '')
  assert.equal(ui.space(), false)
  ui.editor().removeAttribute('data-composer-composing')
  ui.set({ menuOpen: true })
  assert.equal(ui.space(), false)
  ui.set({ menuOpen: false, capturedRev: 1 })
  assert.equal(ui.space(), false)
  ui.set({ capturedRev: undefined, insertionAllowed: false })
  assert.equal(ui.space(), false)
  assert.deepEqual(ui.inserted, [])
  ui.set({ insertionAllowed: true })
  assert.equal(ui.space(), true)
})

test('restores the same hint after deleting draft text or attachments without requesting another hint', async t => {
  const ui = setup(t)
  ui.set({ running: false })
  await ui.reply(0)
  assert.deepEqual(ui.hint(), [suggestion, 'Tab'])
  for (const draft of ['自己的问题', ' ', '\n']) {
    ui.set({ draft })
    assert.equal(ui.hint(), null)
    assert.equal(ui.tab(), false)
    ui.set({ draft: '' })
    assert.deepEqual(ui.hint(), [suggestion, 'Tab'])
  }
  ui.set({ attachmentIds: ['image'] })
  assert.equal(ui.hint(), null)
  ui.set({ attachmentIds: [] })
  assert.deepEqual(ui.hint(), [suggestion, 'Tab'])
  assert.equal(ui.requests.length, 1)
  assert.equal(ui.requests[0].init.signal.aborted, false)

  assert.equal(ui.tab({ shiftKey: true }), false)
  ui.set({ menuOpen: true })
  assert.equal(ui.tab(), false)
  ui.set({ menuOpen: false, capturedRev: 0 })
  assert.equal(ui.tab(), false)
  ui.set({ capturedRev: undefined, insertionAllowed: false })
  assert.equal(ui.tab(), false)
  ui.set({ insertionAllowed: true })
  assert.equal(ui.tab(), true)
  assert.deepEqual(ui.inserted, [{ text: suggestion, span: { start: 0, end: 0, draftRev: 6 } }])
  assert.equal(ui.editor().textContent, suggestion)
  assert.equal(ui.hint(), null)
  assert.equal(ui.requests.length, 1)
})

test('restores the same hint after accepting it with Tab and deleting the draft', async t => {
  const ui = setup(t)
  ui.set({ running: false })
  await ui.reply(0)
  assert.deepEqual(ui.hint(), [suggestion, 'Tab'])
  assert.equal(ui.tab(), true)
  assert.equal(ui.editor().textContent, suggestion)
  assert.equal(ui.hint(), null)
  assert.equal(ui.tab(), false)
  ui.set({ draft: '' })
  assert.deepEqual(ui.hint(), [suggestion, 'Tab'])
  assert.equal(ui.tab(), true)
  assert.deepEqual(ui.inserted.map(({ text }) => text), [suggestion, suggestion])
  assert.equal(ui.requests.length, 1)
})

test('keeps a response that arrives while the user is typing, but does not request on a late clear', async t => {
  const ui = setup(t)
  ui.set({ running: false })
  ui.set({ draft: '还在输入' })
  await ui.reply(0)
  assert.equal(ui.hint(), null)
  ui.set({ draft: '' })
  assert.deepEqual(ui.hint(), [suggestion, 'Tab'])
  assert.equal(ui.requests.length, 1)

  ui.set({ running: true, draft: '回复完成时已有草稿' })
  ui.set({ running: false })
  ui.set({ draft: '' })
  assert.equal(ui.hint(), null)
  assert.equal(ui.requests.length, 1)
})

for (const [theme, padding, insets] of [
  ['standard', '4px 8px 0 14px', ['4px', '14px', '8px']],
  ['Claude inline', '0px', ['0px', '0px', '0px']],
]) {
  test(`anchors the ${theme} suggestion beside the editor and yields to the menu`, async t => {
    const ui = setup(t)
    const editor = ui.editor()
    editor.style.padding = padding
    ui.set({ running: false })
    await ui.reply(0)
    const hint = editor.parentElement.querySelector('[data-dsh-followup-hint]')
    const placeholder = editor.parentElement.querySelector('[data-composer-placeholder]')
    assert.deepEqual(['top', 'start', 'end'].map(side => hint.style.getPropertyValue(`--followup-${side}`)), insets)
    assert.equal(getComputedStyle(placeholder).visibility, 'hidden')
    ui.set({ menuOpen: true })
    assert.equal(getComputedStyle(hint).display, 'none')
    assert.equal(getComputedStyle(placeholder).visibility, 'visible')
    assert.equal(ui.tab(), false)
  })
}

test('keeps a visible suggestion on the first line when the composer switches to inline layout', async t => {
  const ui = setup(t)
  const editor = ui.editor()
  editor.style.cssText = 'padding: 4px 8px 0 14px; font: 15px/24px sans-serif'
  ui.set({ running: false })
  await ui.reply(0)

  editor.style.cssText = 'padding: 0; font: 14px/24px sans-serif'
  ui.resizeEditor()
  const hint = editor.parentElement.querySelector('[data-dsh-followup-hint]')
  assert.deepEqual(['top', 'start', 'end'].map(side => hint.style.getPropertyValue(`--followup-${side}`)), ['0px', '0px', '0px'])
  assert.equal(getComputedStyle(hint).fontSize, '14px')
  assert.equal(ui.tab(), true)
  assert.equal(ui.observingEditor(), false)
  assert.equal(editor.textContent, suggestion)
  assert.equal(ui.requests.length, 1)
})

test('follows the resident composer when a model block disables and re-enables editing', async t => {
  const ui = setup(t)
  const editor = ui.editor()
  ui.set({ running: false })
  await ui.reply(0)
  ui.set({ blocked: true })
  assert.equal(ui.editor(), editor)
  assert.equal(ui.tab(), false)
  assert.equal(ui.hint(), null)
  ui.set({ blocked: false })
  assert.deepEqual(ui.hint(), [suggestion, 'Tab'])
  assert.equal(ui.tab(), true)
  assert.equal(ui.requests.length, 1)
})

test('restores a cached suggestion when the composer leaves the sending phase without a new turn', async t => {
  const ui = setup(t)
  ui.set({ running: false })
  await ui.reply(0)
  ui.set({ phase: 'sending' })
  assert.equal(ui.hint(), null)
  assert.equal(ui.tab(), false)
  ui.set({ phase: 'plain' })
  assert.deepEqual(ui.hint(), [suggestion, 'Tab'])
  assert.equal(ui.requests.length, 1)
})

test('drops the in-flight prediction when its session is removed', async t => {
  const ui = setup(t)
  ui.set({ running: false })
  ui.set({ removed: true })
  assert.equal(ui.requests[0].init.signal.aborted, true)
  await ui.reply(0)
  ui.set({ removed: false })
  assert.equal(ui.hint(), null)
  assert.equal(ui.tab(), false)
  assert.equal(ui.requests.length, 1)
})

test('keeps IME keys in the editor and restores the suggestion after an empty cancellation', async t => {
  let time = 100
  t.mock.method(Date, 'now', () => time)
  const ui = setup(t)
  ui.set({ running: false })
  ui.composition('compositionstart')
  await ui.reply(0)
  assert.equal(ui.hint(), null)
  assert.equal(ui.tab({ isComposing: true }), false)
  ui.composition('compositionend')
  assert.deepEqual(ui.hint(), [suggestion, 'Tab'])
  assert.equal(ui.tab(), false)
  time += 11
  assert.equal(ui.tab({ keyCode: 229 }), false)
  ui.editor().setAttribute('data-composer-composing', '')
  assert.equal(ui.tab(), false)
  ui.editor().removeAttribute('data-composer-composing')
  assert.equal(ui.tab(), true)
  assert.equal(ui.requests.length, 1)
})

test('clears stale suggestions and ignores late responses when a new turn starts', async t => {
  const ui = setup(t)
  ui.set({ running: false })
  ui.set({ running: true })
  assert.equal(ui.requests[0].init.signal.aborted, true)
  await ui.reply(0, '旧回合建议')
  ui.set({ running: false })
  assert.equal(ui.hint(), null)
  await ui.reply(1)
  assert.deepEqual(ui.hint(), [suggestion, 'Tab'])
  ui.set({ running: true })
  assert.equal(ui.hint(), null)
})

test('keeps each session’s suggestion across switches without another request', async t => {
  const ui = setup(t)
  ui.set({ running: false })
  await ui.reply(0)
  ui.set({ sessionId: 'second' })
  assert.equal(ui.hint(), null)
  assert.equal(ui.tab(), false)
  ui.set({ running: true })
  ui.set({ running: false })
  await ui.reply(1, '第二个会话的建议')
  assert.deepEqual(ui.hint(), ['第二个会话的建议', 'Tab'])
  ui.set({ sessionId: 'first', openState: 'loading' })
  assert.equal(ui.hint(), null)
  assert.equal(ui.tab(), false)
  ui.set({ openState: 'open' })
  assert.deepEqual(ui.hint(), [suggestion, 'Tab'])
  ui.set({ sessionId: 'second' })
  assert.deepEqual(ui.hint(), ['第二个会话的建议', 'Tab'])
  assert.equal(ui.requests.length, 2)
})

test('delivers an in-flight prediction only to its original session', async t => {
  const ui = setup(t)
  ui.set({ running: false })
  assert.equal(JSON.parse(ui.requests[0].init.body).sessionId, 'first')
  ui.set({ sessionId: 'second' })
  assert.equal(ui.requests[0].init.signal.aborted, false)
  await ui.reply(0)
  assert.equal(ui.hint(), null)
  ui.set({ sessionId: 'first' })
  assert.deepEqual(ui.hint(), [suggestion, 'Tab'])
  assert.equal(ui.requests.length, 1)
})

test('discards the old suggestion after an unseen turn in the original session', async t => {
  const ui = setup(t)
  ui.set({ running: false })
  await ui.reply(0)
  for (const reason of ['cancelled', 'completed']) {
    ui.set({ sessionId: 'second' })
    ui.finishInBackground('first', reason)
    ui.set({ sessionId: 'first' })
    assert.equal(ui.hint(), null)
    assert.equal(ui.tab(), false)
    assert.equal(ui.requests.length, reason === 'cancelled' ? 1 : 2)
    if (reason === 'cancelled') {
      ui.set({ running: true })
      ui.set({ running: false })
      await ui.reply(1)
    }
  }
})

test('waits for the new turn end if the busy flag clears before the chat timeline updates', async t => {
  const ui = setup(t)
  ui.set({ running: false })
  await ui.reply(0)
  ui.set({ running: true })
  ui.set({ running: false, deferEnd: true })
  assert.equal(ui.hint(), null)
  assert.equal(ui.requests.length, 1)
  ui.set({ end: 'completed' })
  await ui.reply(1, '新一轮的建议')
  assert.deepEqual(ui.hint(), ['新一轮的建议', 'Tab'])
})
