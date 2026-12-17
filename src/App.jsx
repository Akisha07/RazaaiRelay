import { useEffect, useRef, useState } from 'react'
import { inventory, sites, initialPlan, total, revise } from './plan'
import { fetchWeather, formatIstTimestamp } from './weather'
import { WeatherSection } from './WeatherSection'
import { AssessmentSection } from './AssessmentSection'
import { Icon, Winter } from './Art'
import './App.css'

function toReadyWeatherState(data) {
  return {
    status: 'ready',
    data,
    error: null,
    attemptedAtLabel: data.retrievedAtLabel,
  }
}

function toErrorWeatherState(err) {
  return {
    status: 'error',
    data: null,
    error: err instanceof Error ? err.message : 'Failed to load Open-Meteo weather data.',
    attemptedAtLabel: formatIstTimestamp(new Date()),
  }
}

function subscribeWeatherFetch(signal, onUpdate) {
  fetchWeather({ signal }).then(
    (data) => {
      if (!signal.aborted) {
        onUpdate(toReadyWeatherState(data))
      }
    },
    (err) => {
      if (!signal.aborted && err?.name !== 'AbortError') {
        onUpdate(toErrorWeatherState(err))
      }
    },
  )
}

function App() {
  const dialog = useRef(null)
  const weatherAbortRef = useRef(null)
  const [needs, setNeeds] = useState(sites.map(site => site.need))
  const [approved, setApproved] = useState(initialPlan)
  const [draft, setDraft] = useState(null)
  const [weather, setWeather] = useState({
    status: 'loading',
    data: null,
    error: null,
    attemptedAtLabel: null,
  })
  const changed = needs[0] === 20
  const version = approved === initialPlan ? 1 : 2
  const drift = changed && version === 1
  const metrics = [
    ['box', 'Total inventory', inventory],
    ['people', 'Verified need', total(needs)],
    ['check', 'Allocated', total(approved)],
    ['truck', 'Picked up', total(sites.map(site => site.picked))],
  ]

  useEffect(() => {
    const controller = new AbortController()
    weatherAbortRef.current = controller
    subscribeWeatherFetch(controller.signal, setWeather)
    return () => {
      controller.abort()
    }
  }, [])

  function handleRefreshWeather() {
    if (weatherAbortRef.current) {
      weatherAbortRef.current.abort()
    }
    const controller = new AbortController()
    weatherAbortRef.current = controller
    setWeather(prev => ({
      ...prev,
      status: 'loading',
      error: null,
    }))
    subscribeWeatherFetch(controller.signal, setWeather)
  }

  function updateNeed() {
    const updated = [20, ...needs.slice(1)]
    setNeeds(updated)
    setDraft(revise(approved, updated))
    dialog.current.close()
  }

  return <>
    <header><div className="wrap row">
      <div className="brand"><span className="tile"><Icon name="layers" size={25}/></span>Razaai<span>Relay</span></div>
      <div className="profile"><span className="avatar">AS</span><div>Ananya Singh<small>Coordinator</small></div></div>
    </div></header>
    <main className="wrap">
      <section className="hero">
        <Winter/>
        <div><strong><Icon name="snow" size={17}/> Winter relief 2026</strong>
        <h1>Blanket distribution</h1>
        <p>Coordinator dashboard &nbsp;·&nbsp; 3 locations</p></div>
      </section>
      <section className="metrics card">
        {metrics.map(([icon,label,value], i) => <div className="metric" key={label}>
          <span className={'tile tone'+i}><Icon name={icon} size={23}/></span>
          <div>{label}<div className="value"><b>{value}</b> blankets</div></div>
        </div>)}
      </section>

      <section className={'guard '+(drift?'warning':'')} aria-live="polite">
        <Icon name="guard" size={27}/>
        <div><h2>Plan-Drift Guard <span className="pill">{drift?'Drift detected':'In sync'}</span></h2>
        <p>{drift ? 'Plan v1 is outdated. Railway Station Area needs 20 blankets instead of 50.' :
          version === 2 ? 'Plan v2 approved. All verified needs are met and the 10 pickups remain protected.' :
          'Verified needs are unchanged since Plan v1 was approved.'}</p>
        {drift && !draft && <p>Revision rejected. Plan v1 remains approved.</p>}</div>
        {drift && !draft && <button onClick={()=>setDraft(revise(approved,needs))}>Review again</button>}
      </section>

      {draft && <section className="card review">
        <div className="row heading"><h2>Review revision</h2><span className="pill">Draft · Plan v2</span></div>
        <table>
          <thead><tr><th>Location</th><th>Plan v1<br/>Approved</th><th>Plan v2<br/>Proposed</th><th>Change</th></tr></thead>
          <tbody>{sites.map((site,i)=>{
            const delta = draft[i]-approved[i]
            return <tr key={site.name}><td>{site.name}</td><td>{approved[i]}</td><td>{draft[i]}</td><td>{delta>0?'+':''}{delta}</td></tr>
          })}</tbody>
          <tfoot><tr><td>Total</td><td>{total(approved)}</td><td>{total(draft)}</td><td>0</td></tr></tfoot>
        </table>
        <p className="note"><Icon name="lock"/>The 10 already picked up stay within Railway Station Area’s 20. Only 20 uncollected blankets move, 10 to each other location.</p>
        <div className="actions"><button className="secondary" onClick={()=>setDraft(null)}>Reject revision</button>
        <button onClick={()=>{setApproved(draft); setDraft(null)}}>Approve Plan v2</button></div>
      </section>}

      <section className="card locations">
        <div className="row heading"><h2>Location allocations</h2><span className="pill"><Icon name="check" size={15}/> Plan v{version} · Approved</span></div>
        <div className="grid labels"><span>Location</span><span>Verified need</span><span>Allocated</span><span>Picked up</span><span/></div>
        {sites.map(({name,icon,picked},i)=><div key={name} className="grid site">
          <div className="name"><span className={'tile tone'+[1,0,3][i]}><Icon name={icon}/></span>{name}</div>
          <div><small>Verified need</small>{needs[i]}</div>
          <div><small>Allocated</small><div className="bar">{approved[i]}<meter aria-label={name+' allocation against need'} value={approved[i]} max={needs[i]}/></div></div>
          <div><small>Picked up</small>{picked} {picked>0 && <Icon name="lock" size={15}/>}</div>
          {i===0 && !changed && <button className="secondary" onClick={()=>dialog.current.showModal()}><Icon name="edit" size={15}/>Update need</button>}
        </div>)}
        <div className="grid totals"><span>Total</span><span>{total(needs)}</span><span>{total(approved)}</span><span>{total(sites.map(s=>s.picked))}</span></div>
      </section>
      <p className="note"><Icon name="lock" size={16}/>Picked-up blankets are included in allocations and locked to their location.</p>

      <AssessmentSection
        forecasts={weather.status === 'ready' ? weather.data.locations : []}
        weatherStatus={weather.status}
      />
      <WeatherSection weather={weather} onRefresh={handleRefreshWeather} />
    </main>
    <dialog ref={dialog} aria-labelledby="update">
      <h2 id="update">Update verified need</h2>
      <p>Railway Station Area</p>
      <div className="change">50 → 20 blankets</div>
      <p>Apply this field report to review a revision. Plan v1 stays approved until you approve a new plan.</p>
      <div className="actions"><button className="secondary" onClick={()=>dialog.current.close()}>Cancel</button><button onClick={updateNeed}>Confirm update</button></div>
    </dialog>
  </>
}

export default App
