window.__ModuleLoader__.load({
  id: 'dsh-followup-hint',
  factory(require) {
    const React = require('react')
    const { createPortal } = require('react-dom')
    const h = React.createElement
    const endpoint = '/api/dsh-followup-hint/suggest'
    const slot = 'conversation.input.overlay'
    const menu = '[data-composer-overlay] [role="listbox"]'
    const composingEditor = '[data-composer-composing]'
    const editableInput = '[data-input-scroll] [data-composer-input][contenteditable="true"]'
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
      [data-composer-card]:has([data-dsh-followup-hint]):not(:has(${menu}, ${composingEditor})) [data-composer-placeholder] {
        visibility: hidden;
      }
      [data-composer-card]:has(${menu}, ${composingEditor}) [data-dsh-followup-hint] {
        display: none;
      }
    `

    function createSessionHint(sessionId) {
      let attempt = null
      let snapshot = null
      const listeners = new Set()
      const source = {
        getSnapshot: () => snapshot,
        subscribe(listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
      }
      function publish(next) {
        if (snapshot === next) return
        snapshot = next
        for (const listener of listeners) listener()
      }
      function keepTurn(turnKey) {
        if (attempt?.turnKey === turnKey) return
        attempt?.controller.abort()
        attempt = null
        publish(null)
      }
      async function request(turnKey) {
        if (attempt?.turnKey === turnKey) return
        keepTurn(turnKey)
        const controller = new AbortController()
        const current = attempt = { turnKey, controller }
        try {
          const response = await fetch(endpoint, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId }),
            signal: controller.signal,
          })
          if (response.status !== 200) return
          const { text } = await response.json()
          if (attempt === current && typeof text === 'string' && text.length > 0) publish({ turnKey, text })
        } catch {
          // A failed or cancelled prediction leaves the composer available.
        }
      }
      return { source, keepTurn, request }
    }

    function Hint({ useMobile, useSession, useChat, useInput, inputActions, useFollowupHint, keepHintTurn, requestHint }) {
      const mobile = useMobile()
      const running = useSession(state => state.running)
      const ready = useSession(state => state.openState === 'open' && !state.removed)
      const removed = useSession(state => state.removed)
      const latestEnd = useChat(state => {
        const { turnOrder, turns } = state.timeline
        return turns.get(turnOrder.at(-1))?.end ?? null
      })
      const turnKey = latestEnd === null ? null : `${latestEnd.seq}:${latestEnd.time}`
      const completed = latestEnd?.data.reason.kind === 'completed'
      const hint = useFollowupHint(state => state)
      const draftRev = useInput(state => state.draftRev)
      const empty = useInput(state => state.phase === 'plain' && state.draft === '' && state.attachmentIds.length === 0)
      const anchor = React.useRef(null)
      const observed = React.useRef({ idleTurn: turnKey, sawRun: running })
      const composing = React.useRef(false)
      const composingUntil = React.useRef(0)
      const [editor, setEditor] = React.useState(null)
      const [isComposing, setIsComposing] = React.useState(false)

      const currentEditor = () => anchor.current?.closest('[data-composer-card]')?.querySelector(editableInput) ?? null
      const canRequestHint = React.useEffectEvent(() => {
        const current = currentEditor()
        return empty && !composing.current && current && !current.matches(composingEditor)
      })

      // InputBar toggles contenteditable on the same node. During render it still has the previous value.
      React.useLayoutEffect(() => {
        const current = currentEditor()
        if (current !== editor) setEditor(current)
      })

      React.useLayoutEffect(() => {
        if (removed || running) {
          observed.current.sawRun = running
          keepHintTurn(null)
          return
        }
        if (!ready || turnKey === null) return
        keepHintTurn(turnKey)
        const { sawRun, idleTurn } = observed.current
        // The running flag can clear before Chat publishes the new turn end.
        if (sawRun && turnKey === idleTurn) return
        observed.current = { idleTurn: turnKey, sawRun: false }
        if (sawRun && completed && canRequestHint()) void requestHint(turnKey)
      }, [running, ready, removed, turnKey, completed, keepHintTurn, requestHint])

      const active = ready && !running && completed && empty && !isComposing && hint?.turnKey === turnKey ? hint.text : null

      React.useLayoutEffect(() => {
        const card = anchor.current?.closest('[data-composer-card]')
        if (!card) return
        function startComposition(event) {
          if (!editor?.contains(event.target)) return
          composing.current = true
          setIsComposing(true)
        }
        function endComposition() {
          if (!composing.current) return
          composing.current = false
          // Match the editor's guard for Safari's late composition keydown.
          composingUntil.current = Date.now() + 10
          setIsComposing(false)
        }
        function onKey(event) {
          if (event.key !== 'Tab' || event.keyCode === 229) return
          if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.repeat) return
          accept(event)
        }
        // Soft keyboards can insert a space without a usable keydown.
        function onBeforeInput(event) {
          if (event.inputType === 'insertText' && event.data === ' ' && event.cancelable) accept(event)
        }
        function accept(event) {
          if (!active || !editor?.contains(event.target) || event.defaultPrevented) return
          if (event.isComposing || composing.current || Date.now() < composingUntil.current) return
          if (!editor.matches(editableInput) || editor.matches(composingEditor) || card.querySelector(menu)) return
          const span = inputActions.captureInsertion()
          if (span.draftRev !== draftRev || !inputActions.insertText(active, span)) return
          event.preventDefault()
          event.stopPropagation()
        }
        card.addEventListener('compositionstart', startComposition, true)
        card.addEventListener('compositionend', endComposition, true)
        card.addEventListener('keydown', onKey, true)
        if (mobile) card.addEventListener('beforeinput', onBeforeInput, true)
        return () => {
          card.removeEventListener('compositionstart', startComposition, true)
          card.removeEventListener('compositionend', endComposition, true)
          card.removeEventListener('keydown', onKey, true)
          if (mobile) card.removeEventListener('beforeinput', onBeforeInput, true)
        }
      }, [editor, active, draftRev, inputActions, mobile])

      // Themes can resize the editor after the suggestion mounts without a React render.
      const alignHint = React.useCallback(element => {
        function align() {
          const style = getComputedStyle(editor)
          element.style.font = style.font
          element.style.setProperty('--followup-top', style.paddingTop)
          element.style.setProperty('--followup-start', style.paddingLeft)
          element.style.setProperty('--followup-end', style.paddingRight)
        }
        align()
        const observer = new ResizeObserver(align)
        observer.observe(editor)
        return () => observer.disconnect()
      }, [editor])

      let display = null
      if (active && editor?.parentElement) {
        display = createPortal(h('span', {
          'data-dsh-followup-hint': '',
          'aria-hidden': true,
          ref: alignHint,
        }, h('span', null, active), h('kbd', null, mobile ? 'Space' : 'Tab')), editor.parentElement)
      }
      return h(React.Fragment, null, h('span', { hidden: true, ref: anchor }), display)
    }

    function apply(ctx) {
      const hints = new Map()
      ctx.effect(() => {
        const style = document.createElement('style')
        style.textContent = css
        document.head.append(style)
        return () => {
          for (const hint of hints.values()) hint.keepTurn(null)
          hints.clear()
          style.remove()
        }
      })
      ctx.slots.inject(slot, () => ctx.slots.register(
        {
          name: slot, id: 'dsh-followup-hint', order: 100,
          inject(sessionId) {
            let hint = hints.get(sessionId)
            if (!hint) {
              hint = createSessionHint(sessionId)
              hints.set(sessionId, hint)
            }
            return { hooks: { followupHint: hint.source }, keepHintTurn: hint.keepTurn, requestHint: hint.request }
          },
        },
        props => h(Hint, { ...props, key: props.sessionId }),
      ))
    }

    return { inject: ['slots', 'uiResponsive'], apply }
  },
})
