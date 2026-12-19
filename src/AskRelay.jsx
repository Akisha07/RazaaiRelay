import { useRef, useState } from 'react'
import { answer, examples, limit } from './guide'
import { destination } from '../backend/helpTopics.mjs'
import './ask.css'

export function AskRelay({ role, navigate }) {
  const dialog = useRef(null)
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [reply, setReply] = useState(null)
  const [question, setQuestion] = useState('')
  const suggestions = examples(role)
  if (!suggestions.length) return null

  async function ask(value) {
    if (busy) return
    setBusy(true)
    setQuestion(value.trim())
    try {
      const result = await answer(role, value)
      setReply(result)
      if (!result.error) setInput('')
    } catch {
      setReply({ error: 'Sahaya is unavailable. Try another question.' })
    } finally {
      setBusy(false)
    }
  }

  const target = destination(role, reply?.topic)
  return <div className="ask-relay">
    <button type="button" className="secondary compact-btn" aria-haspopup="dialog"
      aria-label="Open Sahaya" onClick={() => dialog.current.showModal()}>Sahaya</button>
    <dialog ref={dialog} aria-labelledby="ask-title">
      <div className="row">
        <div>
          <h2 id="ask-title">Sahaya</h2>
          <p className="ask-subtitle">Your RazaaiRelay Guide</p>
        </div>
        <button className="secondary compact-btn" type="button" aria-label="Close Sahaya" onClick={() => dialog.current.close()}>Close</button>
      </div>
      <small>Guided help · {role} · No AI calls</small>
      <p>Ask how to do a task. I only show steps and links — leave out names, bag IDs and addresses.</p>
      <div aria-live="polite" aria-busy={busy}>
        {busy ? <p role="status">Finding steps…</p> : reply?.error ? <p role="alert">{reply.error}</p> :
          reply ? <>
            <p className="ask-question" dir="auto">{question}</p>
            <div className="ask-reply">
              <b>{reply.source}{target && ' · ' + target}</b>
              <ol lang={['en', 'hi', 'hi-Latn'][reply.lang]}>{reply.steps.map(step => <li key={step}>{step}</li>)}</ol>
              {target && <button type="button" onClick={() => {
                const tab = destination(role, reply.topic)
                if (!tab) return
                dialog.current.close()
                navigate(tab)
                window.scrollTo(0, 0)
              }}>Open {target}</button>}
            </div>
          </> : <p className="ask-reply">Hi, I'm Sahaya! 👋 I can help you navigate RazaaiRelay. Ask me in English, हिंदी, or Hinglish.</p>}
      </div>
      <form onSubmit={e => { e.preventDefault(); ask(input) }}>
        <input aria-label="Ask Sahaya" placeholder="How do I… / कैसे… / Kaise…" maxLength={limit}
          value={input} onChange={e => setInput(e.target.value)} />
        <button disabled={busy}>Ask</button>
      </form>
      <details open={!reply}>
        <summary>Example questions</summary>
        {suggestions.map(example => <button type="button" key={example} disabled={busy}
          className="secondary compact-btn" onClick={() => ask(example)}>{example}</button>)}
      </details>
    </dialog>
  </div>
}
