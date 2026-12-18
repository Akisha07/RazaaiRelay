const production = 'https://prod.d1p4zfaxkbdasf.amplifyapp.com/'

export function parseBagQR(text, origin = window.location.origin) {
  if (typeof text !== 'string') return null
  const id = /#bundle=([A-Za-z0-9_-]{1,64})$/.exec(text)?.[1]
  if (!id) return null
  const bases = [production]
  if (/^https:\/\//.test(origin) || /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin)) {
    bases.push(origin + '/')
    if (/^http:\/\/127\.0\.0\.1:518[67]$/.test(origin)) bases.push(origin + '/?volunteer')
  }
  return bases.some(base => text === base + '#bundle=' + id) ? id : null
}

export function scanCamera(video, onCode, onFailure, devices = navigator.mediaDevices) {
  let stopped = false
  let stream, timer
  const stopTracks = source => source?.getTracks().forEach(track => track.stop())
  function stop() {
    if (stopped) return
    stopped = true
    clearTimeout(timer)
    stopTracks(stream)
    video.srcObject = null
  }
  function fail() {
    if (stopped) return
    stop()
    onFailure()
  }
  async function start() {
    const source = await devices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
    if (stopped) return stopTracks(source)
    stream = source
    video.srcObject = source
    await video.play()
    const { default: decode } = await import('jsqr')
    if (stopped) return
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d', { willReadFrequently: true })
    function frame() {
      if (stopped) return
      try {
        if (video.readyState >= 2 && video.videoWidth && video.videoHeight) {
          const scale = Math.min(1, 960 / Math.max(video.videoWidth, video.videoHeight))
          canvas.width = Math.round(video.videoWidth * scale)
          canvas.height = Math.round(video.videoHeight * scale)
          const { width, height } = canvas
          context.drawImage(video, 0, 0, width, height)
          const qr = decode(context.getImageData(0, 0, width, height).data, width, height)
          if (qr) {
            stop()
            onCode(qr.data)
            return
          }
        }
        timer = setTimeout(frame, 140)
      } catch { fail() }
    }
    frame()
  }
  start().catch(fail)
  return stop
}
