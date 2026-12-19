import { useEffect, useRef, useState } from 'react'

export function SiteMap({ site, points }) {
  const [open, setOpen] = useState(false)
  const [error, setError] = useState(false)
  const target = useRef(null)
  // Only rebuild when marker data changes, not on each clock tick.
  const markers = JSON.stringify([site, ...points]
    .map(p => [p.latitude, p.longitude, p.name]))
  useEffect(() => {
    if (!open) return
    let cancelled = false
    let map
    let ro
    Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css')]).then(([L]) => {
      if (cancelled || !target.current) return
      map = L.map(target.current, { scrollWheelZoom: false })
      const points = JSON.parse(markers)
      const coords = points.map(([lat, lon]) => [lat, lon])
      map.fitBounds(coords, { padding: [30, 30], maxZoom: 14 })
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
      }).on('tileerror', () => { if (!cancelled) setError(true) }).addTo(map)
      points.forEach(([, , name], i) => {
        const label = document.createElement('span')
        label.textContent = name
        L.circleMarker(coords[i], { color: i ? '#08735b' : '#2845be', fillOpacity: 0.9, radius: 9 })
          .bindTooltip(label).addTo(map)
      })
      requestAnimationFrame(() => !cancelled && map.invalidateSize())
      if (typeof ResizeObserver !== 'undefined' && target.current) {
        ro = new ResizeObserver(() => !cancelled && map.invalidateSize())
        ro.observe(target.current)
      }
    }).catch(() => { if (!cancelled) setError(true) })
    return () => { cancelled = true; ro?.disconnect(); map?.remove() }
  }, [open, markers])
  return <section className="card panel">
    <button className="secondary" aria-expanded={open} onClick={() => { setError(false); setOpen(!open) }}>
      {open ? 'Hide map' : 'Map of site and collection points'}
    </button>
    {open && <>
      <p><b style={{color:'#2845be'}}>● Relief site</b> · <b style={{color:'#08735b'}}>● Collection points ({points.length})</b></p>
      <p>All city hubs, including empty ones. Legacy pins are approximate. Custom locations use selected coordinates.</p>
      <div ref={target} style={{ width: '100%', height: 300, minHeight: 300, isolation: 'isolate' }} />
      {error && <small>Map unavailable or incomplete. Use the Google Maps links.</small>}
    </>}
  </section>
}
