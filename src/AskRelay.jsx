import { useEffect, useRef, useState } from 'react'
import { answer, limit, topicGroups } from './guide'
import { destination } from '../backend/helpTopics.mjs'
import './ask.css'

const NUDGE_KEY = 'razaai-sahaya-nudge-dismissed'

function readNudgeState() {
  try {
    return typeof sessionStorage !== 'undefined' && sessionStorage.getItem(NUDGE_KEY) === '1'
  } catch {
    return false
  }
}

function saveNudgeDismissed() {
  try {
    if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(NUDGE_KEY, '1')
  } catch {
    // Ignore storage restrictions cleanly.
  }
}

function SahayaMascot({ size = 28, inHeader = false }) {
  const [imgFailed, setImgFailed] = useState(false)
  if (!imgFailed) {
    return (
      <span className={'sahaya-mascot-badge' + (inHeader ? ' in-header' : '')} aria-hidden="true">
        <img
          src="/sahaya-mascot.png"
          alt=""
          width={size}
          height={size}
          className="sahaya-mascot sahaya-mascot-img"
          decoding="async"
          onError={() => setImgFailed(true)}
        />
      </span>
    )
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden="true"
      className="sahaya-mascot"
    >
      <path
        d="M20 3.5l4.4 9.2 10.1 1.4-7.4 7 1.8 10-8.9-4.8-8.9 4.8 1.8-10-7.4-7 10.1-1.4L20 3.5z"
        fill="#ffffff"
        stroke="#1b5ec7"
        strokeWidth="2.6"
        strokeLinejoin="round"
      />
      <circle cx="16" cy="18.2" r="1.6" fill="#17313d" />
      <circle cx="24" cy="18.2" r="1.6" fill="#17313d" />
      <path
        d="M15.8 22.4c1.2 1.7 2.5 2.4 4.2 2.4s3-.7 4.2-2.4"
        stroke="#1b5ec7"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    </svg>
  )
}

export function AskRelay({ role, navigate }) {
  const inputRef = useRef(null)
  const launcherRef = useRef(null)
  const [open, setOpen] = useState(false)
  const [nudgeDismissed, setNudgeDismissed] = useState(readNudgeState)
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [reply, setReply] = useState(null)
  const [question, setQuestion] = useState('')

  const groups = topicGroups(role)
  useEffect(() => {
    if (!open) return
    const id = requestAnimationFrame(() => inputRef.current?.focus())
    return () => cancelAnimationFrame(id)
  }, [open])

  if (!groups.length) return null

  function dismissNudge() {
    saveNudgeDismissed()
    setNudgeDismissed(true)
  }

  function openPanel() {
    dismissNudge()
    setOpen(true)
  }

  function closePanel() {
    setOpen(false)
    requestAnimationFrame(() => launcherRef.current?.focus())
  }

  function togglePanel() {
    if (open) closePanel()
    else openPanel()
  }

  async function ask(value) {
    if (busy) return
    setBusy(true)
    setQuestion(value.trim())
    try {
      const result = await answer(role, value)
      setReply(result)
      if (!result.error) setInput('')
    } catch {
      setReply({ error: 'Sahaya is unavailable right now. Try another question.' })
    } finally {
      setBusy(false)
    }
  }

  const target = destination(role, reply?.topic)

  return (
    <div className="ask-relay">
      {open && (
        <aside
          id="sahaya-panel"
          className="sahaya-panel"
          aria-label="Sahaya guidance panel"
          onKeyDown={e => {
            if (e.key === 'Escape') {
              e.stopPropagation()
              closePanel()
            }
          }}
        >
          <header className="sahaya-header">
            <div className="sahaya-brand">
              <SahayaMascot size={32} inHeader={true} />
              <div>
                <h2 id="sahaya-title">Sahaya</h2>
                <p className="ask-subtitle">Your RazaaiRelay Guide</p>
              </div>
            </div>
            <button
              type="button"
              className="secondary compact-btn"
              aria-label="Close Sahaya"
              onClick={closePanel}
            >
              Close
            </button>
          </header>

          <div className="sahaya-meta">
            <small>Step-by-step guidance · {role}</small>
            <small className="sahaya-privacy">
              Shows instructions and screen links only. Omit names, bag IDs, and private addresses.
            </small>
          </div>

          <div className="sahaya-body">
            <div aria-live="polite" aria-busy={busy} className="sahaya-thread">
              {busy ? (
                <p role="status" className="ask-reply">Finding steps…</p>
              ) : reply?.error ? (
                <p role="alert" className="sahaya-error">{reply.error}</p>
              ) : reply ? (
                <>
                  <p className="ask-question" dir="auto">{question}</p>
                  <div className="ask-reply">
                    <b>{reply.source}{target && ' · ' + target}</b>
                    {reply.steps.length === 1 && (reply.unknown || reply.restricted || reply.ambiguous) ? (
                      <p lang={['en', 'hi', 'hi-Latn'][reply.lang]}>{reply.steps[0]}</p>
                    ) : (
                      <ol lang={['en', 'hi', 'hi-Latn'][reply.lang]}>
                        {reply.steps.map(step => <li key={step}>{step}</li>)}
                      </ol>
                    )}

                    {reply.choices?.length > 0 && (
                      <div className="sahaya-choice-list">
                        {reply.choices.map(c => (
                          <button
                            key={c.topic}
                            type="button"
                            className="secondary compact-btn"
                            disabled={busy}
                            onClick={() => ask(c.question)}
                          >
                            {c.question}
                          </button>
                        ))}
                      </div>
                    )}

                    {reply.suggestions?.length > 0 && (
                      <div className="sahaya-choice-list">
                        <small>Supported topics for your role:</small>
                        {reply.suggestions.map(s => (
                          <button
                            key={s.topic}
                            type="button"
                            className="secondary compact-btn"
                            disabled={busy}
                            onClick={() => ask(s.question)}
                          >
                            {s.question}
                          </button>
                        ))}
                      </div>
                    )}

                    {target && (
                      <div className="sahaya-nav-row">
                        <button
                          type="button"
                          onClick={() => {
                            const tab = destination(role, reply.topic)
                            if (!tab) return
                            navigate(tab)
                            window.scrollTo(0, 0)
                          }}
                        >
                          Open {target}
                        </button>
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <p className="ask-reply">
                  Hi, I&apos;m Sahaya! 👋 I can help you navigate RazaaiRelay. Ask me in English, हिंदी, or Hinglish.
                </p>
              )}
            </div>

            <details className="sahaya-topics" open={!reply}>
              <summary>Common tasks by category</summary>
              <div className="sahaya-groups">
                {groups.map(group => (
                  <div key={group.label} className="sahaya-group">
                    <span className="sahaya-group-label">{group.label}</span>
                    <div className="sahaya-group-items">
                      {group.items.map(item => (
                        <button
                          key={item.topic}
                          type="button"
                          className="secondary compact-btn"
                          disabled={busy}
                          onClick={() => ask(item.question)}
                        >
                          {item.question}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </details>
          </div>

          <form className="sahaya-form" onSubmit={e => { e.preventDefault(); ask(input) }}>
            <input
              ref={inputRef}
              aria-label="Ask Sahaya"
              placeholder="Ask in English, हिंदी, or Hinglish…"
              maxLength={limit}
              value={input}
              onChange={e => setInput(e.target.value)}
            />
            <button type="submit" disabled={busy}>Ask</button>
          </form>
        </aside>
      )}

      <div className="sahaya-launcher-wrap">
        {!open && !nudgeDismissed && (
          <div className="sahaya-nudge" role="status">
            <span>Need help? Ask Sahaya ✨</span>
            <button
              type="button"
              className="sahaya-nudge-close"
              aria-label="Dismiss Sahaya tip"
              onClick={dismissNudge}
            >
              ×
            </button>
          </div>
        )}
        <button
          ref={launcherRef}
          type="button"
          className="sahaya-launcher"
          aria-expanded={open}
          aria-controls={open ? 'sahaya-panel' : undefined}
          aria-label={open ? 'Close Sahaya' : 'Open Sahaya'}
          onClick={togglePanel}
        >
          <SahayaMascot size={24} />
          <span>Ask Sahaya</span>
        </button>
      </div>
    </div>
  )
}
