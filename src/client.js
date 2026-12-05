window.__ModuleLoader__.load({
  id: 'dsh-followup-hint',
  factory(require) {
    const React = require('react')
    const { createPortal } = require('react-dom')
    const h = React.createElement
    const endpoint = '/api/dsh-followup-hint/suggest'
    const slot = 'conversation.input.overlay'
    const menu = '[data-composer-overlay] [role="listbox"]'
    const css = `
      [data-dsh-followup-hint] {
        position: absolute;
        inset: var(--followup-top) var(--followup-end) auto var(--followup-start);
        display: flex;
        align-items: center;
        gap: 0.5em;
        color: var(--dsw-alias-label-caption, #777);
        white-space: nowrap;
        pointer-events: none;
        user-select: none;
      }
      [data-dsh-followup-hint] > span {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      [data-dsh-followup-hint] > kbd {
        font: inherit;
        font-size: 0.75em;
        line-height: 1.15;
        padding: 0 0.35em;
        border: 1px solid var(--dsw-alias-border-l2, currentColor);
        border-radius: 4px;
      }
      [data-composer-card]:has([data-dsh-followup-hint]):not(:has(${menu})) [data-composer-placeholder] {
        visibility: hidden;
      }
      [data-composer-card]:has(${menu}) [data-dsh-followup-hint] {
        display: none;
      }
    `

    function Hint({ sessionId, useSession, useInput, inputActions }) {
      const running = useSession(state => state.running)
      const draftRev = useInput(state => state.draftRev)
      const empty = useInput(state => state.phase === 'plain' && state.draft.trim() === '' && state.attachmentIds.length === 0)
      const anchor = React.useRef(null)
      const wasRunning = React.useRef(running)
      const composing = React.useRef(false)
      const request = React.useRef(null)
      const [card, setCard] = React.useState(null)
      const [hint, setHint] = React.useState(null)

      React.useLayoutEffect(() => {
        setCard(anchor.current?.closest('[data-composer-card]') ?? null)
      }, [])

      React.useLayoutEffect(() => {
        const settled = wasRunning.current && !running
        wasRunning.current = running
        setHint(null)
        if (!settled || !empty || composing.current || !card?.querySelector('[data-input-scroll] [contenteditable="true"]')) return

        const controller = new AbortController()
        request.current = controller
        void (async () => {
          try {
            const response = await fetch(endpoint, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ sessionId }),
              signal: controller.signal,
            })
            if (response.status !== 200) return
            const { text } = await response.json()
            if (!controller.signal.aborted && typeof text === 'string' && text.length > 0) setHint({ text, draftRev })
          } catch {
            // A failed or cancelled prediction leaves the composer available.
          }
        })()
        return () => {
          controller.abort()
          if (request.current === controller) request.current = null
        }
      }, [card, sessionId, running, empty, draftRev])

      const active = !running && empty && hint?.draftRev === draftRev ? hint : null
      const editor = card?.querySelector('[data-input-scroll] [contenteditable="true"]')

      React.useLayoutEffect(() => {
        if (!card) return
        function startComposition(event) {
          if (!editor?.contains(event.target)) return
          composing.current = true
          request.current?.abort()
          setHint(null)
        }
        function endComposition() {
          composing.current = false
        }
        function onKey(event) {
          if (!active || !editor?.contains(event.target) || event.defaultPrevented || event.key !== 'Tab') return
          if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.repeat || event.isComposing || composing.current) return
          if (card.querySelector(menu)) return
          const span = inputActions.captureInsertion()
          if (span.draftRev !== active.draftRev || !inputActions.insertText(active.text, span)) return
          event.preventDefault()
          event.stopPropagation()
          setHint(null)
        }
        card.addEventListener('compositionstart', startComposition, true)
        card.addEventListener('compositionend', endComposition, true)
        card.addEventListener('keydown', onKey, true)
        return () => {
          card.removeEventListener('compositionstart', startComposition, true)
          card.removeEventListener('compositionend', endComposition, true)
          card.removeEventListener('keydown', onKey, true)
        }
      }, [card, editor, active, inputActions])

      let display = null
      if (active && editor?.parentElement) {
        const style = getComputedStyle(editor)
        display = createPortal(h('span', {
          'data-dsh-followup-hint': '',
          'aria-hidden': true,
          style: {
            font: style.font,
            '--followup-top': style.paddingTop,
            '--followup-start': style.paddingLeft,
            '--followup-end': style.paddingRight,
          },
        }, h('span', null, active.text), h('kbd', null, 'Tab')), editor.parentElement)
      }
      return h(React.Fragment, null, h('span', { hidden: true, ref: anchor }), display)
    }

    function apply(ctx) {
      ctx.effect(() => {
        const style = document.createElement('style')
        style.textContent = css
        document.head.append(style)
        return () => style.remove()
      })
      ctx.slots.inject(slot, () => ctx.slots.register(
        { name: slot, id: 'dsh-followup-hint', order: 100 },
        props => h(Hint, { ...props, key: props.sessionId }),
      ))
    }

    return { inject: ['slots'], apply }
  },
})
