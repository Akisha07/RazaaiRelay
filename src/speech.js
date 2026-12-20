export function recognitionAPI(browser = globalThis) {
  return browser.SpeechRecognition || browser.webkitSpeechRecognition
}

// Browsers lack a standard Hinglish locale. Use Hindi (India) and allow edits.
export function listen(Recognition, lang, setStatus, transcript) {
  if (!Recognition) return setStatus('unavailable')
  let mic
  let ended = false
  const finish = state => {
    if (ended) return
    ended = true
    setStatus(state)
  }
  try {
    mic = new Recognition()
    mic.lang = lang === 0 ? 'en-IN' : 'hi-IN'
    mic.continuous = false
    mic.interimResults = false
    mic.onresult = e => {
      if (ended) return
      const result = e?.results?.[e.resultIndex ?? 0]
      if (result?.isFinal && result[0]?.transcript) transcript(result[0].transcript)
    }
    mic.onerror = e => finish(['not-allowed', 'service-not-allowed'].includes(e?.error) ? 'denied' : 'speechError')
    mic.onend = () => finish('stopped')
    mic.onnomatch = () => finish('speechError')
    setStatus('listening')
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
        try { mic.abort() } catch { /* Ignore already-ended recognizer. */ }
      },
    }
  } catch (error) {
    finish(error?.name === 'NotAllowedError' ? 'denied' : 'speechError')
  }
}
