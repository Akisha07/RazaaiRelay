import { useEffect, useRef, useState } from 'react'
import { saveIntake } from './pickupClient'
import { bagCode } from './drift'

export function Pin({ city, coords, select, color }) {
  const node = useRef(null)
  const [map, setMap] = useState(null)
  const [error, setError] = useState(false)
  const [lat, lon] = coords.map(Number)
  const valid = coords.every(Boolean) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180
  useEffect(() => {
    let closed = false
    let view
    let ro
    Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css')]).then(([L]) => {
      if (closed || !node.current) return
      const centre = city === 'mumbai' ? [19.07, 72.88] : [28.65, 77.22]
      view = L.map(node.current, { scrollWheelZoom: false }).setView(centre, 11)
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '© OpenStreetMap contributors', maxZoom: 19,
      }).on('tileerror', () => { if (!closed) setError(true) }).addTo(view)
      const marker = L.circleMarker(centre, { color, fillOpacity: 0.9 })
      setMap({ view, marker })
      view.on('click', ({ latlng }) => select([latlng.lat.toFixed(6), latlng.lng.toFixed(6)]))
      requestAnimationFrame(() => !closed && view.invalidateSize())
      if (typeof ResizeObserver !== 'undefined' && node.current) {
        ro = new ResizeObserver(() => !closed && view.invalidateSize())
        ro.observe(node.current)
      }
    }).catch(() => { if (!closed) setError(true) })
    return () => { closed = true; ro?.disconnect(); view?.remove() }
  }, [city, color, select])
  useEffect(() => {
    if (!map) return
    const { view, marker } = map
    if (!valid) return void marker.remove()
    marker.setLatLng([lat, lon]).addTo(view)
    view.panTo([lat, lon])
  }, [map, valid, lat, lon])
  return <>
    <div ref={node} style={{ width: '100%', height: 225, minHeight: 225, isolation: 'isolate' }} />
    {error && <small>Map incomplete. Use coordinates or device location.</small>}
  </>
}

export function Intake({ session, data, refresh, openSite }) {
  const [mode, setMode] = useState('')
  const [city, setCity] = useState('mumbai')
  const [coords, select] = useState(['', ''])
  const [point, setPoint] = useState('')
  const [bags, setBags] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const operation = useRef({})
  const stock = mode === 'stock'
  const hubs = (data.inventory ?? []).filter(p => p.cityId === city)
  const sizes = bags.split(',').map(n => Number(n.trim()))
  const valid = sizes.length <= 10 && sizes.every(n => Number.isSafeInteger(n) && n > 0 && n <= 100000)
  function locate() {
    if (!navigator.geolocation) return setNotice('Location unavailable. Enter coordinates.')
    setBusy(true)
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      select([coords.latitude.toFixed(6), coords.longitude.toFixed(6)])
      setBusy(false)
      setNotice('Check the selected pin before saving.')
    }, () => { setBusy(false); setNotice('Location unavailable. Select a pin or enter coordinates.') },
    { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 })
  }
  async function submit(e) {
    e.preventDefault()
    const values = new FormData(e.currentTarget)
    const body = stock ? { pointId: point, bags: sizes } : { type: mode, cityId: city,
      name: values.get('name').trim(), description: values.get('description').trim(),
      latitude: Number(coords[0]), longitude: Number(coords[1]) }
    const signature = JSON.stringify(body)
    if (operation.current.signature !== signature) operation.current = { signature, id: crypto.randomUUID() }
    setBusy(true)
    setNotice('')
    try {
      const result = await saveIntake(session.token, stock, { ...body, clientRequestId: operation.current.id })
      const latest = await refresh()
      if (!latest.data?.inventory || (stock && !result.bundleIds.every(id => latest.data.options.some(b => b.bundleId === id))) ||
          (!stock && !latest.data.places?.[mode === 'site' ? 'sites' : 'points']?.some(p => p.id === result.placeId))) {
        return setNotice('Saved. Refresh records to see the change before continuing.')
      }
      operation.current = {}
      select(['', ''])
      setBags('')
      if (mode === 'site') return openSite(result.placeId)
      if (!stock) setPoint(result.placeId)
      setMode(stock ? '' : 'stock')
      setNotice(stock ? 'Received bags · ' + result.bundleIds.map(bagCode).join(', ') : 'Collection point saved. Add the physical bags below.')
    } catch (error) {
      if (error.status === 401) session.onExpired(401)
      setNotice(error.message)
    } finally { setBusy(false) }
  }
  return <section className="card panel intake">
    <div className="row wrap-actions">
      {['point', 'site', 'stock'].map((id, i) => <button type="button" key={id} disabled={busy}
        className={id === mode ? '' : 'secondary'} aria-expanded={mode === id}
        onClick={() => { setMode(mode === id ? '' : id); setNotice(''); select(['', '']) }}>
        {['Add collection point', 'Add relief site', 'Receive stock'][i]}</button>)}
    </div>
    {notice && <p role="status">{notice}</p>}
    {mode && <form key={mode} onSubmit={submit}>
      <fieldset disabled={busy}>
        <legend>{stock ? 'Receive simulated blankets' : mode === 'site' ? 'New relief site' : 'New collection point'}</legend>
        <small>Fictional relief simulation · Use public landmarks only. Saved records are shared with your team.</small>
        <label>City<select value={city} onChange={e => { setCity(e.target.value); setPoint(''); select(['', '']) }}>
          <option value="mumbai">Mumbai</option><option value="delhi">Delhi</option></select></label>
        {stock ? <>
          <label>Collection point<select required value={point} onChange={e => setPoint(e.target.value)}>
            <option value="">Choose a hub</option>
            {hubs.map(h => <option key={h.id} value={h.id}>{h.name} · {h.total} on record</option>)}
          </select></label>
          <label>Blankets per physical bag<input required value={bags} onChange={e => setBags(e.target.value)} placeholder="9, 3" /></label>
          <small>Separate up to ten bags with commas. Each gets its own permanent QR. Only unassigned bags can be repacked.</small>
          {valid && <strong>{sizes.length} bags · {sizes.reduce((a,b) => a+b,0)} blankets</strong>}
        </> : <>
          <label>Name<input name="name" required maxLength={60} /></label>
          <label>Address or description (optional)<input name="description" maxLength={160} /></label>
          <button type="button" className="secondary" onClick={locate}>Use current location</button>
          <small>Tap the map to set the pin or enter decimal degrees.</small>
          <Pin key={city} city={city} coords={coords} select={select} color={mode === 'site' ? '#2845be' : '#08735b'} />
          <div className="pins">{['Latitude', 'Longitude'].map((name, i) =>
            <label key={name}>{name}<input required type="number" step="any" min={i ? -180 : -90} max={i ? 180 : 90}
              value={coords[i]} onChange={e => select(coords.map((v,j) => j === i ? e.target.value : v))} /></label>)}</div>
        </>}
        <button disabled={busy || (stock && !valid)}>{busy ? 'Please wait…' : stock ? 'Record bags' : 'Save location'}</button>
      </fieldset>
    </form>}
  </section>
}
