import { useEffect, useRef, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { parseBagQR, scanCamera } from './bagScanner'
import { bagCode } from './drift'
import { missingCustody } from './operations'
import { formatIstTimestamp } from './weather'

export function CollectionStep({ task, disabled, onConfirm }) {
  const video = useRef(null)
  const [scanning, setScanning] = useState(false)
  const [matched, setMatched] = useState(null)
  const [manual, setManual] = useState(false)
  const [error, setError] = useState('')
  const id = task.bundleId
  useEffect(() => {
    if (!scanning) return
    const stop = scanCamera(video.current, text => {
      setScanning(false)
      const bundleId = parseBagQR(text)
      if (bundleId === id) setMatched({ bundleId, collectionMethod: 'QR_SCANNED' })
      else setError(bundleId ? 'Wrong bag. Check your assignment and scan again.' : 'Unrecognised QR. Scan a RazaaiRelay bag label.')
    }, () => {
      setScanning(false)
      setError('Camera unavailable. Allow camera access or enter the printed bag ID manually.')
    })
    function cancel() { stop(); setScanning(false) }
    window.addEventListener('pagehide', cancel)
    document.addEventListener('visibilitychange', cancel)
    return () => {
      stop()
      window.removeEventListener('pagehide', cancel)
      document.removeEventListener('visibilitychange', cancel)
    }
  }, [scanning, id])
  if (!task.missionId || !task.destination) return <p>Refresh to confirm the current mission and destination before collection.</p>
  return <div className="destination-step">
    {error && <p role="alert">{error}</p>}
    {matched ? <>
      <strong>{matched.collectionMethod === 'QR_SCANNED' ? 'QR matched' : 'Manual ID matched'} · Bag {bagCode(id)}</strong>
      <p>{task.blankets} blankets → {task.destination}. Confirm only after taking the bag.</p>
      <button disabled={disabled} onClick={() => onConfirm(matched)}>Confirm collection</button>
      <button className="secondary" disabled={disabled} onClick={() => setMatched(null)}>Check another label</button>
    </> : scanning ? <>
      <video ref={video} muted playsInline style={{ width: '100%', maxHeight: 300 }} />
      <small>Centre the whole QR. Camera frames stay on this phone.</small>
      <button className="secondary" onClick={() => setScanning(false)}>Cancel scan</button>
    </> : <>
      <button disabled={disabled} onClick={() => { setError(''); setManual(false); setScanning(true) }}>Scan bag QR</button>
      <button className="secondary" disabled={disabled} onClick={() => { setManual(!manual); setError('') }}>
        {manual ? 'Cancel manual entry' : 'Enter printed bag ID manually'}
      </button>
      {manual && <form className="inline-subform" onSubmit={e => {
        e.preventDefault()
        const value = new FormData(e.currentTarget).get('bag').trim()
        if (value !== id && value.toUpperCase() !== bagCode(id)) return setError('Wrong bag ID. Read the bag label again.')
        setError('')
        setManual(false)
        setMatched({ bundleId: id, collectionMethod: 'MANUAL_ID' })
      }}>
        <label>Bag ID from the physical label<input name="bag" required autoComplete="off" /></label>
        <small>This will be recorded as manual identification.</small>
        <button disabled={disabled}>Check bag ID</button>
      </form>}
    </>}
  </div>
}

function ArrivalCard({ task }) {
  const { arrival, arrivedAt } = task
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!arrival?.receipt) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [arrival?.receipt])
  const supported = arrival?.method === 'LOCATION_SUPPORTED'
  return <div className="arrival-card">
    <strong>{supported ? 'Temporary arrival receipt' : 'Arrival recorded'}</strong>
    <p>{task.destination} · {formatIstTimestamp(new Date(arrivedAt))}</p>
    {supported ? <>
      <b>Location-supported · accepted</b>
      <p>{arrival.distance} m away · accuracy ±{arrival.accuracy} m · radius {arrival.radius} m</p>
      {arrival.receipt && arrival.expiresAt > now ?
        <><QRCodeSVG value={'razaai-arrival:' + arrival.receipt} size={136} marginSize={4} />
          <small>This QR records a location-supported arrival. The five-minute receipt expires in {Math.ceil((arrival.expiresAt - now) / 1000)} s. Only the QR expires. There is no handoff countdown.</small></> :
        <small>Receipt expired. The recorded arrival remains in history.</small>}
    </> : <b>{arrival ? 'Manually reported' : 'Earlier volunteer report'} · No location check</b>}
    <small>Arrival does not independently confirm delivery. Report the handoff separately after you give the bags to the destination team.</small>
  </div>
}

export function DestinationStep({ task, disabled, onReport }) {
  const [reviewing, setReviewing] = useState(false)
  const [locating, setLocating] = useState(false)
  const [error, setError] = useState('')
  const active = useRef(false)
  useEffect(() => () => { active.current = false }, [])
  const missing = missingCustody(task)
  if (missing.length) return <p className="notice warning">Missing {missing.join(', ')}. Keep the bag and contact your coordinator.</p>
  function locate() {
    setError('')
    function fail() {
      if (!active.current) return
      active.current = false
      setLocating(false)
      setError('Location unavailable. Check permission and signal, or report manually.')
    }
    active.current = true
    setLocating(true)
    try {
      navigator.geolocation.getCurrentPosition(({ coords, timestamp }) => {
        if (!active.current) return
        active.current = false
        setLocating(false)
        const { latitude, longitude, accuracy } = coords
        onReport('arrive', { method: 'LOCATION_SUPPORTED', position: { latitude, longitude, accuracy, timestamp } }, setError)
      }, fail, { maximumAge: 0, enableHighAccuracy: true, timeout: 12000 })
    } catch { fail() }
  }
  return <div className="destination-step">
    <small>Collected · {formatIstTimestamp(new Date(task.pickedUpAt))}</small>
    {!task.arrivedAt ? <>
      <b>At {task.destination}?</b>
      <small>Send one phone location reading to check proximity. Accuracy varies and readings can be spoofed. No continuous tracking.</small>
      {error && <p role="alert">{error}</p>}
      <button disabled={disabled || locating} onClick={locate}>{locating ? 'Getting location…' : 'Verify arrival at destination'}</button>
      <button className="secondary" disabled={disabled || locating} onClick={() => onReport('arrive', { method: 'MANUAL_REPORTED' })}>Report arrival manually</button>
    </> : <>
      <ArrivalCard task={task} />
      {!reviewing ? <button disabled={disabled} onClick={() => setReviewing(true)}>Report handoff completed</button> :
        <>
          <p>Confirm you handed over all {task.blankets} blankets at {task.destination}. This volunteer-reported handoff cannot be undone.</p>
          <button disabled={disabled} onClick={() => onReport('deliver')}>Confirm handoff</button>
          <button className="secondary" onClick={() => setReviewing(false)}>Go back</button>
        </>}
    </>}
  </div>
}
