export function recognitionAPI(browser = globalThis) {
  return browser.SpeechRecognition || browser.webkitSpeechRecognition
}

// Browsers lack a standard Hinglish locale. Use Hindi (India) and allow edits.
export function listen(Recognition, lang, setStatus, transcript) {
  if (!Recognition) return setStatus('unavailable')
  let mic
  let ended = false
  let timer
  let received = false
  function guard(ms, state) {
    clearTimeout(timer)
    timer = setTimeout(() => {
      if (ended) return
      finish(received ? 'stopped' : state)
      try { mic.abort() } catch { /* Browser already stopped. */ }
    },ms)
  }
  const finish = state => {
    if (ended) return
    ended = true
    clearTimeout(timer)
    setStatus(state)
  }
  try {
    mic = new Recognition()
    mic.lang = lang === 0 ? 'en-IN' : 'hi-IN'
    mic.continuous = false
    mic.interimResults = false
    mic.onstart = () => {
      if (ended) return
      setStatus('listening')
      guard(30000, 'silent')
    }
    mic.onresult = e => {
      if (ended) return
      const result = e?.results?.[e.resultIndex ?? 0]
      if (!received && result?.isFinal && result[0]?.transcript) {
        received = true
        transcript(result[0].transcript)
      }
    }
    mic.onerror = e => finish(({
      'not-allowed':'denied', 'service-not-allowed':'denied', 'no-speech':'silent',
      'audio-capture':'noMic', network:'offlineVoice',
    })[e?.error] ?? 'speechError')
    mic.onend = () => finish(received ? 'stopped' : 'silent')
    mic.onnomatch = () => finish('speechError')
    setStatus('starting')
    guard(12000, 'notStarted')
    mic.start()
    return {
      stop() {
        if (ended) return
        // Leave listening synchronously so UI never stalls if browser delays or skips onend.
        finish('stopped')
        try {
          mic.stop()
        } catch {
          try { mic.abort() } catch { /* Ignore already-stopped recognizer. */ }
        }
      },
      abort() {
        if (ended) return
        ended = true
        clearTimeout(timer)
        try { mic.abort() } catch { /* Ignore already-ended recognizer. */ }
      },
    }
  } catch (error) {
    finish(error?.name === 'NotAllowedError' ? 'denied' : 'speechError')
  }
}
