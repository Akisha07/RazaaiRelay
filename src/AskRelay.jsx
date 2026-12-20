import { useEffect, useRef, useState } from 'react'
import { listen, recognitionAPI } from './speech'
import { words, openLabel } from './sahayaText'
import { detectLanguage, limit, topicGroups } from './guide'
import { command, controls, explanation, move, turnFor } from './conversation'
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
  const [history, setHistory] = useState([])
  const [another, setAnother] = useState(false)
  const turn = history.at(-1)
  const context = history.findLast(item => item.results[0].topic)
  const [manual, setManual] = useState(null)
  const [voice, setVoice] = useState('')
  const recording = voice === 'listening' || voice === 'starting'
  const [copy, setCopy] = useState('')
  const mic = useRef(null)
  const voiceSeq = useRef(0)
  const voiceUsed = useRef(false)
  const body = useRef(null)
  const lang = manual ?? turn?.lang ?? detectLanguage(input)
  const reply = turn?.results[lang]
  const question = turn?.prompts[lang]
  const t = key => (controls[key] ?? words[key])[lang]
  const latest = useRef(null)
  useEffect(() => {
    if (!open || !turn || another) return
    const frame = requestAnimationFrame(() => {
      latest.current?.focus({preventScroll:true})
      if (body.current && latest.current) body.current.scrollTop += latest.current.getBoundingClientRect().top - body.current.getBoundingClientRect().top - 8
    })
    return () => cancelAnimationFrame(frame)
  }, [turn, open, another, lang])
  const groups = topicGroups(role, lang)
  const Recognition = recognitionAPI()
  useEffect(() => () => {
    voiceSeq.current += 1
    mic.current?.abort()
    mic.current = null
  }, [])
  function stopVoice() {
    voiceSeq.current += 1
    mic.current?.abort()
    mic.current = null
    setVoice('')
  }
  function speak() {
    if (recording) {
      const active = mic.current
      mic.current = null
      if (active) active.stop()
      else {
        voiceSeq.current += 1
        setVoice('stopped')
      }
      return
    }
    mic.current?.abort()
    const seq = ++voiceSeq.current
    mic.current = listen(
      Recognition,
      lang,
      state => { if (voiceSeq.current === seq) setVoice(state) },
      text => {
        if (voiceSeq.current !== seq) return
        voiceUsed.current = true
        setInput(old => (old + ' ' + text).trim().slice(0, limit))
        inputRef.current?.focus()
      },
    )
  }
  function changeLanguage(value) {
    stopVoice()
    setManual(value)
  }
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
    stopVoice()
    setOpen(false)
    requestAnimationFrame(() => launcherRef.current?.focus())
  }

  function togglePanel() {
    if (open) closePanel()
    else openPanel()
  }

  function append(item) {
    setHistory(old => [...old, item])
    setAnother(false)
    setCopy('')
  }
  function progress(action) {
    stopVoice()
    append(move(context, action))
  }
  async function ask(value, selectedTopic) {
    if (busy) return
    stopVoice()
    const action = command(value)
    if (context && action && !another) {
      setInput('')
      return progress(action)
    }
    setBusy(true)
    try {
      const option = !another && reply?.choices?.[Number(value.trim()) - 1]
      const usedVoice = !selectedTopic && !option && voiceUsed.current
      voiceUsed.current = false
      const item = await turnFor(role,option?.question ?? value.trim(),option?.topic ?? selectedTopic, { fromVoice: usedVoice })
      if (!value.trim()) item.lang = lang
      append(item)
      if (!item.results[0].error) setInput('')
    } catch {
      append({lang, prompts:[value,value,value], results:words.error.map(error=>({error}))})
    } finally {
      setBusy(false)
    }
  }
  function renderTurn(item, active) {
    const result = item.results[lang]
    return <div className="guide-turn" tabIndex={-1} ref={active ? latest : null}>
      {(item.action || item.prompts[lang]) && <p className="ask-question" dir="auto">{item.action ? t(item.action) : item.prompts[lang]}</p>}
      {result.error ? <p className="sahaya-error">{result.error}</p> : <div className="ask-reply">
        {result.topic && <b>{item.action && item.titles[lang] + ' · '}{t('step')} {item.index+1}/{result.steps.length}</b>}
        <p>{result.steps[item.index]}</p>
        {item.action === 'explain' && <p>{explanation(result.topic,item.index,lang)}</p>}
        {item.note && <small>{t(item.note)}</small>}
      </div>}
    </div>
  }

  const target = destination(role, reply?.topic)

  return (
    <div className="ask-relay">
      {open && (
        <aside
          id="sahaya-panel"
          className="sahaya-panel"
          aria-labelledby="sahaya-title" lang={['en','hi','hi-Latn'][lang]}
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
                <p className="ask-subtitle">{t('title')}</p>
              </div>
            </div>
            <button
              type="button"
              className="secondary compact-btn"
              aria-label={t('close')}
              onClick={closePanel}
            >
              {t('close')}
            </button>
          </header>

          <div className="sahaya-languages" role="group" aria-label={t('language')}>
            {[t('auto'), 'English', 'हिंदी', 'Hinglish'].map((name, i) => {
              const value = i === 0 ? null : i - 1
              return <button type="button" key={i} disabled={busy} aria-pressed={manual === value}
                className={manual === value ? '' : 'secondary'} onClick={() => changeLanguage(value)}>{name}</button>
            })}
          </div>
          <div className="sahaya-body" ref={body}>
          <div className="sahaya-meta">
            <small>{t('source')} · {t(role)}</small>
            <small className="sahaya-privacy">
              {t('privacy')}
            </small>
          </div>


            <div aria-live="polite" aria-busy={busy} className="sahaya-thread">
              {history.map((item,i) => <div key={i}>{renderTurn(item, i === history.length-1)}</div>)}
              {busy ? <p role="status">{t('loading')}</p> : reply && !another ? (
                <>
                  <div className="guide-actions">
                    {target && <div className="guide-controls">
                      <button type="button" className="secondary" disabled={!turn.index} onClick={() => progress('previous')}>{t('previous')}</button>
                      <button type="button" className="secondary" onClick={() => progress('explain')}>{t('explain')}</button>
                      {turn.index < reply.steps.length-1 ? <button type="button" onClick={() => progress('next')}>{t('next')}</button> : <small>{t('done')}</small>}
                    </div>}
                    {!target && context && <button className="secondary" onClick={() => progress('resume')}>{t('resume')}</button>}
                    {reply.choices?.length > 0 && (
                      <div className="sahaya-choice-list">
                        {reply.choices.map((c,i) => (
                          <button
                            key={c.topic}
                            type="button"
                            className="secondary compact-btn"
                            disabled={busy}
                            onClick={() => ask(c.question,c.topic)}
                          >
                            {i+1}. {c.question}
                          </button>
                        ))}
                      </div>
                    )}

                    {reply.suggestions?.length > 0 && (
                      <div className="sahaya-choice-list">
                        <small>{t('supported')}</small>
                        {reply.suggestions.map(s => (
                          <button
                            key={s.topic}
                            type="button"
                            className="secondary compact-btn"
                            disabled={busy}
                            onClick={() => ask(s.question,s.topic)}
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
                            if (window.matchMedia('(max-width: 959px)').matches) closePanel()
                            navigate(tab)
                            window.scrollTo(0, 0)
                          }}
                        >
                          {openLabel(target, lang)}
                        </button>
                      </div>
                    )}
                    {reply.unknown && <>
                      <button type="button" className="secondary compact-btn" onClick={async () => {
                        try {
                          if (!navigator.clipboard?.writeText) throw Error('unavailable')
                          await navigator.clipboard.writeText(question)
                          setCopy('copied')
                        } catch { setCopy('failed') }
                      }}>{t('copy')}</button>
                      <small>{t('copyNote')}</small>
                      {copy && <p role="status">{t(copy)}</p>}
                    </>}
                  </div>
                </>
              ) : (
                <p className="ask-reply">
                  {t('welcome')}
                </p>
              )}
            </div>

            {reply && <div className="guide-controls">
              {!another && <button className="secondary compact-btn" type="button" onClick={() => {
                stopVoice()
                setAnother(true)
                body.current?.scrollTo(0,body.current.scrollHeight)
                inputRef.current?.focus()
              }}>{t('another')}</button>}
              {another && context && <button className="secondary" onClick={() => progress('resume')}>{t('resume')}</button>}
              <button className="secondary compact-btn" disabled={busy} onClick={() => {
                stopVoice()
                setHistory([])
                setAnother(false)
                setInput('')
                setCopy('')
                body.current?.scrollTo(0,0)
                inputRef.current?.focus()
              }}>{t('restart')}</button>
            </div>}
            <details className="sahaya-topics" open={!reply || another}>
              <summary>{t('common')}</summary>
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
                          onClick={() => ask(item.question,item.topic)}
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

          <small className="speech-note" role="status">{t(Recognition ? voice || 'speech' : 'unavailable')}</small>
          <form className="sahaya-form" onSubmit={e => { e.preventDefault(); ask(input) }}>
            <input
              ref={inputRef}
              aria-label={t('question')}
              placeholder={t('question')}
              maxLength={limit}
              value={input}
              onChange={e => { voiceUsed.current = false; setInput(e.target.value) }}
            />
            <button type="button" className="secondary mic" disabled={!Recognition || busy} aria-pressed={recording}
              aria-label={t(recording ? 'stop' : 'mic')} onClick={speak}>
              <svg width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth="2" aria-hidden="true">
                <rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8"/>
              </svg>
            </button>
            <button type="submit" disabled={busy || recording}>{t('ask')}</button>
          </form>
        </aside>
      )}

      <div className="sahaya-launcher-wrap">
        {!open && !nudgeDismissed && (
          <div className="sahaya-nudge" role="status">
            <span>{t('tip')} ✨</span>
            <button
              type="button"
              className="sahaya-nudge-close"
              aria-label={t('dismiss')}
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
          aria-label={open ? t('close') : t('launcher')}
          onClick={togglePanel}
        >
          <SahayaMascot size={24} />
          <span>{t(open ? 'close' : 'launcher')}</span>
        </button>
      </div>
    </div>
  )
}
