import { nextAction } from './workspaceGuide'
import { DateGroups } from './DateGroups'
import { ReviewDecision } from './ReportInbox'
import { Allocation, Coverage } from './Allocation'
import { siteCoverage } from './coverage'
import { DriftPanel, ObservationForm, RevisionFeedbackBanner } from './FieldPanel'
import { bagCode } from './drift'
import { rememberSelection } from './draftRecovery'
import { useEffect, useState } from 'react'
import { Icon } from './Art'
import { SiteMap } from './SiteMap'
import { getCollectionPoint, getReliefSite, collectionPointsInCity, directionsUrl as mapsUrl, straightLineKm } from './geography'
import { forecastForPlace, overnightMinimumForPlace } from './forecast'
import { formatIstTimestamp } from './weather'
import {
  MAX_REQUEST_QUANTITY,
  eligibleBundles,
  formatEvidenceStatus,
  reconcileUncertainUpdate,
  selectedCoverage,
  validateLinkedMissionSelection,
  validateRequestDraft,
} from './operations'
import {
  EXPOSURE_OPTIONS,
  closeSiteRequest,
  exactMatchOptionsForSite,
  getFreshness,
  latestObservationForSite,
  observationHistoryForSite,
  requestForSite,
  submitObservationSnapshot,
  suppliesForSite,
  upsertSiteRequest,
  verifyObservationSnapshot,
} from './reliefDomain'

function newOperationId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return 'op-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10)
}

function buildEmptyObsForm(latestObs) {
  return {
    peopleLacking: String(latestObs?.peopleLacking ?? 20),
    exposure: latestObs?.exposure ?? 'Outdoors',
    unknown: latestObs?.ageBands?.unknown ?? false,
    band0to5: String(latestObs?.ageBands?.band0to5 ?? 0),
    band6to17: String(latestObs?.ageBands?.band6to17 ?? 0),
    band18to59: String(latestObs?.ageBands?.band18to59 ?? 0),
    band60plus: String(latestObs?.ageBands?.band60plus ?? 0),
    notRecorded: String(latestObs?.ageBands?.notRecorded ?? 0),
    notes: '',
  }
}

export function SiteDetailView({
  mode = 'demo',
  fixture, token, onExpired, fieldStatus, onField, openSite,
  siteId,
  demoState,
  onChangeDemoState,
  forecasts,
  weatherStatus,
  now,
  actorName,
  onBackToSites,
  onRefreshWeather,
  onInspectSupplies,
  onOpenMissions,
  liveAwsData = null,
  liveAwsRequests = [],
  awsRequestsStatus = 'idle',
  awsBusy = false,
  onRefreshAwsSite,
  onCreateAwsRequest,
  onCreateAwsMission,
  onRepack,
  onApproveAwsMission,
  onCancelAwsMission,
}) {
  const isAwsMode = mode === 'aws'
  const extraSites = isAwsMode ? (liveAwsData?.places?.sites ?? []) : []
  const site = getReliefSite(siteId, extraSites)

  const [showObsForm, setShowObsForm] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const [obsForm, setObsForm] = useState(() => buildEmptyObsForm(latestObservationForSite(demoState.observations, siteId)))
  const [obsError, setObsError] = useState('')
  const [keepReasonOpen, setKeepReasonOpen] = useState(false)
  const [keepReasonText, setKeepReasonText] = useState('')

  // Demo Request edit state
  const [reqEditOpen, setReqEditOpen] = useState(false)
  const [reqQtyInput, setReqQtyInput] = useState('')
  const [reqDeliverByInput, setReqDeliverByInput] = useState('Tonight, 22:00 IST')
  const [reqError, setReqError] = useState('')

  // Request create state (POST /requests with stable clientRequestId)
  const [awsQtyInput, setAwsQtyInput] = useState('')
  const [awsOpId, setAwsOpId] = useState(() => ({ quantity: '', clientRequestId: newOperationId() }))
  const [awsReqFeedback, setAwsReqFeedback] = useState(null)

  // Mission planning state (POST /missions)
  const [amount, setAmount] = useState('')
  const [selectedTaskIds, setSelectedTaskIds] = useState([])
  useEffect(() => {
    if (token) rememberSelection(token, siteId, selectedTaskIds)
  }, [token, siteId, selectedTaskIds])
  const [awsMissionFeedback, setAwsMissionFeedback] = useState(null)

  const [selectedPointDetailId, setSelectedPointDetailId] = useState(null)
  const [feedback, setFeedback] = useState('')
  const [revisionFeedback, setRevisionFeedback] = useState(null)
  const [pendingRevisionOp, setPendingRevisionOp] = useState(null)

  if (!site) return null

  const latestObs = latestObservationForSite(demoState.observations, site.id)
  const history = observationHistoryForSite(demoState.observations, site.id)
  const freshness = latestObs ? getFreshness(latestObs.reportedAt, now, demoState.thresholds) : null
  const demoRequest = requestForSite(demoState.requests, site.id)
  const awsRequest = liveAwsRequests.find(item => item.siteId === site.id) ?? null

  const activeRequestCount = isAwsMode ? awsRequest?.requestedQuantity : demoRequest?.needed
  const hasMismatch = Boolean(
    latestObs
    && activeRequestCount !== undefined
    && (isAwsMode ? awsRequest?.status === 'OPEN' : demoRequest?.status !== 'Closed')
    && latestObs.peopleLacking !== activeRequestCount,
  )

  const forecast = forecastForPlace(site.id, forecasts, extraSites)
  const overnight = forecast ? overnightMinimumForPlace(site.id, forecasts, { on: now, extraPlaces: extraSites }) : null

  // Supplies & Missions data switch strictly between vs Demo mode
  const freeAwsBundles = eligibleBundles(liveAwsData?.options ?? [], site.cityId)
  const awsPointById = new Map((liveAwsData?.inventory ?? []).map(p => [p.id, p]))
  const awsFreeGrouped = [...freeAwsBundles.reduce((acc, bundle) => {
    const entry = acc.get(bundle.pointId) ?? {
      pointId: bundle.pointId,
      point: awsPointById.get(bundle.pointId),
      km: straightLineKm(site, awsPointById.get(bundle.pointId)),
      pointName: awsPointById.get(bundle.pointId)?.name ?? 'Collection point',
      freeCount: 0,
      bundles: [],
    }
    entry.freeCount += bundle.blankets
    entry.bundles.push(bundle)
    acc.set(bundle.pointId, entry)
    return acc
  }, new Map()).values()].sort((a, b) => (a.km ?? Infinity) - (b.km ?? Infinity))
  const totalAwsFree = freeAwsBundles.reduce((sum, b) => sum + b.blankets, 0)
  const siteAwsMissions = (liveAwsData?.missions ?? []).filter(m => m.siteId === site.id)

  const demoSupplies = suppliesForSite(site.id, demoState.stockLots)
  const demoSiteMissions = demoState.missions.filter(m => m.siteId === site.id)
  const demoCovered = demoSiteMissions.filter(m => m.status !== 'Cancelled').reduce((sum, m) => sum + m.blankets, 0)
  const demoRemaining = demoRequest && demoRequest.status !== 'Closed' ? Math.max(0, demoRequest.needed - demoCovered) : 0
  const demoPlanPreview = exactMatchOptionsForSite(demoRemaining, demoState.stockLots, site.id)

  const awsDraftCheck = validateRequestDraft(site.id, awsQtyInput, extraSites)
  const activeClientReqId = awsOpId.quantity === awsQtyInput.trim() ? awsOpId.clientRequestId : null
  const target = amount === '' ? awsRequest?.uncoveredQuantity : Number(amount)
  const awsSelectionCheck = validateLinkedMissionSelection(awsRequest, freeAwsBundles, selectedTaskIds)
  const awsSelectedCoverage = selectedCoverage(freeAwsBundles, selectedTaskIds)
  const validTarget = Number.isSafeInteger(target) && target > 0 && target <= awsRequest?.uncoveredQuantity
  const canReserve = validTarget && awsSelectionCheck.valid && awsSelectedCoverage <= target

  const siteEvents = demoState.events.filter(ev => ev.siteId === site.id).sort((a, b) => b.at - a.at)

  function openNewObservationForm() {
    setObsForm(buildEmptyObsForm(latestObs))
    setObsError('')
    setShowObsForm(true)
  }

  function handleObsSubmit(event) {
    event.preventDefault()
    setObsError('')
    try {
      const next = submitObservationSnapshot(
        demoState,
        site.id,
        {
          peopleLacking: Number(obsForm.peopleLacking),
          exposure: obsForm.exposure,
          notes: obsForm.notes,
          ageBands: {
            unknown: obsForm.unknown,
            band0to5: Number(obsForm.band0to5),
            band6to17: Number(obsForm.band6to17),
            band18to59: Number(obsForm.band18to59),
            band60plus: Number(obsForm.band60plus),
            notRecorded: Number(obsForm.notRecorded),
          },
        },
        actorName,
      )
      onChangeDemoState(next)
      setShowObsForm(false)
      setFeedback('Recorded newer local observation snapshot. Earlier snapshot marked Superseded.')
    } catch (error) {
      setObsError(error.message)
    }
  }

  function handleVerifyReport() {
    if (!latestObs) return
    onChangeDemoState(verifyObservationSnapshot(demoState, site.id, latestObs.id, actorName))
    setFeedback('Verified local observation snapshot.')
  }

  function handleAcceptFieldCount() {
    if (!latestObs || isAwsMode) return
    onChangeDemoState(upsertSiteRequest(demoState, site.id, {
      needed: latestObs.peopleLacking,
      deliverBy: demoRequest?.deliverBy || 'Tonight, 22:00 IST',
      note: null,
    }, actorName))
    setKeepReasonOpen(false)
    setFeedback(`Updated local demo request to ${latestObs.peopleLacking} blankets.`)
  }

  function handleKeepWithReason(event) {
    event.preventDefault()
    if (!keepReasonText.trim()) return
    if (isAwsMode || !demoRequest) return
    onChangeDemoState(upsertSiteRequest(demoState, site.id, {
      needed: demoRequest.needed,
      deliverBy: demoRequest.deliverBy,
      note: keepReasonText.trim(),
    }, actorName))
    setKeepReasonOpen(false)
    setKeepReasonText('')
    setFeedback(`Kept local request at ${demoRequest.needed} blankets with coordinator note.`)
  }

  function handleDemoRequestSave(event) {
    event.preventDefault()
    setReqError('')
    try {
      const next = upsertSiteRequest(demoState, site.id, {
        needed: Number(reqQtyInput),
        deliverBy: reqDeliverByInput.trim() || 'Tonight, 22:00 IST',
        status: demoRequest?.status === 'Closed' ? 'Open' : (demoRequest?.status || 'Open'),
      }, actorName)
      onChangeDemoState(next)
      setReqEditOpen(false)
      setFeedback('Site request saved in local demo state.')
    } catch (error) {
      setReqError(error.message)
    }
  }

  function handleDemoCloseRequest() {
    onChangeDemoState(closeSiteRequest(demoState, site.id, actorName))
    setFeedback('Closed local demo request.')
  }

  function handleAwsQtyChange(nextVal) {
    setAwsQtyInput(nextVal)
    setAwsReqFeedback(null)
    const trimmed = nextVal.trim()
    setAwsOpId(prev => (prev.quantity === trimmed ? prev : { quantity: trimmed, clientRequestId: newOperationId() }))
  }

  async function submitAwsRequest(event) {
    event.preventDefault()
    if (!awsDraftCheck.valid || awsBusy || !onCreateAwsRequest) return
    const clientRequestId = activeClientReqId ?? newOperationId()
    const res = await onCreateAwsRequest({
      siteId: site.id,
      requestedQuantity: awsDraftCheck.quantity,
      clientRequestId,
    })
    if (res?.ok) {
      setAwsQtyInput('')
      setAwsOpId({ quantity: '', clientRequestId: newOperationId() })
      setAwsReqFeedback({ tone: 'ok', text: res.message, canRetry: false })
    } else if (res) {
      setAwsReqFeedback({ tone: 'warn', text: res.message, canRetry: Boolean(res.uncertain) })
      if (!res.uncertain) {
        setAwsOpId({ quantity: awsQtyInput.trim(), clientRequestId: newOperationId() })
      }
    }
  }

  async function retrySameAwsRequest() {
    if (!awsDraftCheck.valid || awsBusy || !activeClientReqId || !onCreateAwsRequest) return
    const res = await onCreateAwsRequest({
      siteId: site.id,
      requestedQuantity: awsDraftCheck.quantity,
      clientRequestId: activeClientReqId,
    })
    if (res?.ok) {
      setAwsQtyInput('')
      setAwsOpId({ quantity: '', clientRequestId: newOperationId() })
      setAwsReqFeedback({ tone: 'ok', text: res.message, canRetry: false })
    } else if (res) {
      setAwsReqFeedback({ tone: 'warn', text: res.message, canRetry: Boolean(res.uncertain) })
    }
  }

  function toggleAwsTask(taskId) {
    setAwsMissionFeedback(null)
    setSelectedTaskIds(cur => (cur.includes(taskId) ? cur.filter(id => id !== taskId) : [...cur, taskId]))
  }

  async function submitAwsMission() {
    if (!canReserve || awsBusy || !onCreateAwsMission) return
    const res = await onCreateAwsMission({ request: awsRequest, selectedTaskIds })
    if (res) {
      setSelectedTaskIds([])
      setAmount('')
      setAwsMissionFeedback({ tone: res.ok ? 'ok' : 'warn', text: res.message })
    }
  }

  const retained = siteEvents.find(ev => ev.action === 'keep' && ev.observationId === latestObs?.id &&
    ev.requestId === awsRequest?.requestId && ev.version === awsRequest?.version)

  const ready = awsRequestsStatus === 'ready' && !!liveAwsData
  const [nextLabel, nextId] = nextAction({request:awsRequest, report:latestObs, ready,
    free:totalAwsFree, retained, drafts:siteAwsMissions.some(m=>m.state==='DRAFT')})
  function jump(id) {
    if (id === 'Missions') return onOpenMissions()
    const node = document.getElementById(id)
    if (node) {
      node.tabIndex = -1
      node.focus({preventScroll:true})
      node.scrollIntoView({block:'center'})
    }
  }

  async function handleDriftSave(payload, explicitOp = null) {
    if (!onField) return null
    const signature = JSON.stringify(payload)
    const op = explicitOp ?? (pendingRevisionOp?.signature === signature
      ? pendingRevisionOp
      : { signature, clientRequestId: newOperationId(), payload, before: awsRequest?.requestedQuantity ?? null })
    if (!explicitOp && pendingRevisionOp?.signature !== signature) {
      setPendingRevisionOp(op)
    }
    const res = await onField({ siteId, ...op.payload, clientRequestId: op.clientRequestId })
    if (!res) return null
    if (res.ok) {
      setPendingRevisionOp(null)
      setRevisionFeedback(res)
      return res
    }
    if (res.uncertain) {
      const reconciled = reconcileUncertainUpdate({ pendingOp: op, synced: res.synced, siteId: site.id })
      if (reconciled) {
        if (reconciled.resolved || !reconciled.canRetrySameId) setPendingRevisionOp(null)
        setRevisionFeedback(reconciled.feedback)
        return reconciled.feedback
      }
    }
    if (!res.uncertain) setPendingRevisionOp(null)
    setRevisionFeedback(res)
    return res
  }

  async function handleCheckServerState() {
    const synced = await onRefreshAwsSite?.(site.id)
    if (!synced || synced.expired || synced.stale) return
    if (pendingRevisionOp) {
      const reconciled = reconcileUncertainUpdate({ pendingOp: pendingRevisionOp, synced, siteId: site.id })
      if (reconciled) {
        if (reconciled.resolved || !reconciled.canRetrySameId) setPendingRevisionOp(null)
        setRevisionFeedback(reconciled.feedback)
        return
      }
    }
    if (revisionFeedback?.ok && revisionFeedback.refreshOk === false && synced.requestsOk) {
      const updatedReq = synced.requests?.find(r => r.siteId === site.id)
      if (!updatedReq) return
      setRevisionFeedback({
        ...revisionFeedback,
        requestsOk: true,
        refreshOk: !synced.refreshError,
        refreshError: synced.refreshError || '',
        after: updatedReq?.requestedQuantity ?? revisionFeedback.after,
        version: updatedReq?.version ?? revisionFeedback.version,
      })
    }
  }

  const ageBandSum = obsForm.unknown
    ? null
    : Number(obsForm.band0to5 || 0) + Number(obsForm.band6to17 || 0) + Number(obsForm.band18to59 || 0) + Number(obsForm.band60plus || 0) + Number(obsForm.notRecorded || 0)

  return (
    <div className="phase1-stack">
      <div className="site-detail-topbar">
        <button type="button" className="secondary compact-btn" onClick={onBackToSites}>
          ← Back to all sites ({site.city})
        </button>
        <div className="row wrap-actions">
          <span className={isAwsMode ? 'pill' : 'pill neutral-pill'}>
            {isAwsMode ? 'Team records' : 'Offline Demo Mode'}
          </span>
          <span className="pill neutral-pill">fictional site geography</span>
        </div>
      </div>

      <section className="card panel site-hero-header">
        <div>
          <h2>{site.displayName}</h2>
          {isAwsMode && <div className="planning-path">
            <button onClick={()=>jump('section-situation')}><small>People reported</small>
              <b>{latestObs?.peopleLacking ?? 'No report'}</b>{latestObs?.verification} {latestObs?.beforeHandoff && '· Before handoff'}</button>
            <button onClick={()=>jump('section-request')}><small>Blankets approved</small>
              <b>{ready ? awsRequest?.requestedQuantity ?? 'No request' : 'Checking…'}</b>
              {awsRequest && ready && <>{awsRequest.activeCoverageQuantity} assigned · {awsRequest.deliveredQuantity} handed off (reported)</>}</button>
            <button onClick={()=>jump('section-supplies')}><small>Shared city stock</small>
              <b>{liveAwsData ? totalAwsFree + ' free blankets' : 'Checking…'}</b>{freeAwsBundles.length} available bags</button>
            <button onClick={()=>jump('section-plan')}><small>Still to allocate</small>
              <b>{ready && awsRequest ? awsRequest.uncoveredQuantity + (awsRequest.uncoveredQuantity === 1 ? ' blanket' : ' blankets') : '—'}</b>Plan a mission</button>
            <div className="row wrap-actions">
              <button onClick={()=>jump(nextId)}>Next · {nextLabel}</button>
              <button className="secondary" onClick={()=>jump(awsRequest?'delivery-review':'section-request')}>
                {awsRequest ? 'Update blanket request' : 'Create blanket request'}
              </button>
            </div>
          </div>}
          {site.cityId === 'mumbai' && <small>{isAwsMode && !fixture
            ? 'Mumbai physical logistics simulation · Real map coordinates and AWS transactions with fictional relief needs.'
            : 'Mumbai logistics simulation · Fictional relief needs.'} Weather is context only.</small>}
          <a className="source-link" href={mapsUrl(site)} target="_blank" rel="noreferrer">Open site in Google Maps</a>
          <p>{site.area}, {site.city} ({site.state}) · {extraSites.some(s => s.id === site.id) ? 'Selected pin' : 'Approximate legacy pin'} · {site.latitude.toFixed(6)}, {site.longitude.toFixed(6)} {extraSites.find(s => s.id === site.id)?.description}</p>
        </div>
        {feedback && <p className="notice" role="status">{feedback}</p>}
      </section>

      {isAwsMode && <SiteMap site={site} points={collectionPointsInCity(site.cityId, liveAwsData?.places?.points)} />}
      {/* SECTION 1: SITUATION */}
      <section className="card panel" aria-labelledby="section-situation">
        <div className="row section-title">
          <div>
            <div className="row wrap-actions">
              <h3 id="section-situation">1. Field observations</h3>
              <span className="pill neutral-pill">{isAwsMode ? 'Field reports' : 'Local demo only'}</span>
            </div>
            <small>{isAwsMode ? 'People counted on site. Submitting or verifying a report never changes blanket requests or mission bags by itself.' : 'Immutable local field snapshots'}</small>
            <details className="concept-help">
              <summary>Verified count vs blanket request</summary>
              <p>A verified observation means a coordinator reviewed the reported people count and exposure. The approved blanket request (Section 3) remains a separate planning target until you create or revise it.</p>
            </details>
          </div>
          <div className="row wrap-actions">
            {!isAwsMode && latestObs && latestObs.verification === 'Unverified' && (
              <button type="button" className="compact-btn" disabled={awsBusy} onClick={handleVerifyReport}>
                Verify this report
              </button>
            )}
            <button type="button" className="secondary compact-btn" disabled={isAwsMode && (awsBusy || fieldStatus !== 'ready')} onClick={openNewObservationForm}>
              Submit newer observation
            </button>
            <button type="button" className="secondary compact-btn" onClick={() => setShowHistory(v => !v)}>
              {showHistory ? 'Hide history' : `History (${history.length})`}
            </button>
          </div>
        </div>

        {!isAwsMode && hasMismatch && (
          <div className="mismatch-banner" role="region" aria-label="Field observation change notice">
            <div>
              <strong>Field report · {latestObs.peopleLacking} people. Open request · {activeRequestCount} blankets.</strong>
              <p>
                The report does not change the blanket request until you update it.
              </p>
            </div>
            <div className="row wrap-actions">
              {!isAwsMode && (
                <button type="button" className="compact-btn" onClick={handleAcceptFieldCount}>
                  Update request
                </button>
              )}
              <button type="button" className="secondary compact-btn" onClick={() => setKeepReasonOpen(v => !v)}>
                Keep {activeRequestCount} and note why
              </button>
            </div>
            {keepReasonOpen && (
              <form className="keep-reason-form" onSubmit={handleKeepWithReason}>
                <input
                  type="text"
                  required
                  placeholder="Enter reason for keeping previous count"
                  value={keepReasonText}
                  onChange={e => setKeepReasonText(e.target.value)}
                />
                <button type="submit" className="compact-btn">Save local note</button>
              </form>
            )}
          </div>
        )}

        {isAwsMode && latestObs?.verification === 'Unverified' && fieldStatus === 'ready' &&
          <details key={latestObs.id}><summary>Review report</summary>
            <ReviewDecision report={latestObs} busy={awsBusy} save={onField}/></details>}
        {latestObs?.reason && <p>Decision · {latestObs.reason}</p>}
        {latestObs ? (
          <div className="situation-grid">
            <div className="situation-stat">
              <small>People lacking blankets</small>
              <b>{latestObs.peopleLacking}</b>
            </div>
            <div className="situation-stat">
              <small>Shelter exposure</small>
              <b>{latestObs.exposure}</b>
            </div>
            <div className="situation-stat">
              <small>Verification</small>
              <span className={latestObs.verification === 'Verified' ? 'pill' : 'pill warning'}>
                {latestObs.demo && 'DEMO · '}{latestObs.verification}
              </span>
              <small>
                {latestObs.verifiedBy
                  ? `By ${latestObs.verifiedBy} · ${formatIstTimestamp(new Date(latestObs.verifiedAt))}`
                  : latestObs.verification === 'Rejected' ? 'Rejected by ' + latestObs.reviewedBy : 'Awaiting coordinator verification'}
              </small>
            </div>
            <div className="situation-stat">
              <small>Observation freshness</small>
              <span className={freshness?.bucket === 'Fresh' ? 'pill' : freshness?.bucket === 'Ageing' ? 'pill warning' : 'pill danger'}>
                {freshness?.bucket} ({freshness?.label})
              </span>
              <small>Reported by {latestObs.reportedBy || 'Reporter unavailable'} · {formatIstTimestamp(new Date(latestObs.reportedAt))}</small>
            </div>
          </div>
        ) : (
          <p className="notice warning">{isAwsMode && fieldStatus !== 'ready' ? 'Waiting for confirmed field records.' : 'No field observation recorded for this site yet.'}</p>
        )}

        {latestObs && (
          <div className="age-bands-box">
            <strong>Age breakdown · included in the reported count</strong>
            {latestObs.ageBands.unknown ? (
              <p>Ages were not recorded.</p>
            ) : (
              <div className="age-chips">
                <span className="age-chip">0–5 yrs: <b>{latestObs.ageBands.band0to5}</b></span>
                <span className="age-chip">6–17 yrs: <b>{latestObs.ageBands.band6to17}</b></span>
                <span className="age-chip">18–59 yrs: <b>{latestObs.ageBands.band18to59}</b></span>
                <span className="age-chip">60+ yrs: <b>{latestObs.ageBands.band60plus}</b></span>
                <span className="age-chip">Not recorded: <b>{latestObs.ageBands.notRecorded}</b></span>
              </div>
            )}
            <small>Field notes: {latestObs.notes}</small>
          </div>
        )}

        {showObsForm && isAwsMode && <ObservationForm onExpired={onExpired} token={token} siteId={siteId}
          onSaved={async () => { setShowObsForm(false); await onRefreshAwsSite() }}
          onCancel={() => setShowObsForm(false)} />}
        {showObsForm && !isAwsMode && (
          <form className="inline-subform" onSubmit={handleObsSubmit}>
            <h4>Submit newer observation snapshot (Local Demo Only)</h4>
            <small>Appends a new browser snapshot and marks the prior snapshot Superseded.</small>
            <div className="form-row-2">
              <label>
                People lacking blankets
                <input
                  type="number"
                  min={0}
                  max={100000}
                  required
                  value={obsForm.peopleLacking}
                  onChange={e => setObsForm(prev => ({ ...prev, peopleLacking: e.target.value }))}
                />
              </label>
              <label>
                Shelter exposure
                <select value={obsForm.exposure} onChange={e => setObsForm(prev => ({ ...prev, exposure: e.target.value }))}>
                  {EXPOSURE_OPTIONS.map(opt => <option key={opt}>{opt}</option>)}
                </select>
              </label>
            </div>
            <label className="checkbox-inline">
              <input
                type="checkbox"
                checked={obsForm.unknown}
                onChange={e => setObsForm(prev => ({ ...prev, unknown: e.target.checked }))}
              />
              <span>Mark age-band breakdown unknown</span>
            </label>
            {!obsForm.unknown && (
              <>
                <div className="age-input-grid">
                  <label>0–5 yrs<input type="number" min={0} required value={obsForm.band0to5} onChange={e => setObsForm(p => ({ ...p, band0to5: e.target.value }))} /></label>
                  <label>6–17 yrs<input type="number" min={0} required value={obsForm.band6to17} onChange={e => setObsForm(p => ({ ...p, band6to17: e.target.value }))} /></label>
                  <label>18–59 yrs<input type="number" min={0} required value={obsForm.band18to59} onChange={e => setObsForm(p => ({ ...p, band18to59: e.target.value }))} /></label>
                  <label>60+ yrs<input type="number" min={0} required value={obsForm.band60plus} onChange={e => setObsForm(p => ({ ...p, band60plus: e.target.value }))} /></label>
                  <label>Not recorded<input type="number" min={0} required value={obsForm.notRecorded} onChange={e => setObsForm(p => ({ ...p, notRecorded: e.target.value }))} /></label>
                </div>
                <small>Age-band sum: <b>{ageBandSum}</b> / {obsForm.peopleLacking || 0} counted</small>
              </>
            )}
            <label>
              Notes
              <input type="text" placeholder="Shelter conditions, arrivals, priority needs…" value={obsForm.notes} onChange={e => setObsForm(p => ({ ...p, notes: e.target.value }))} />
            </label>
            {obsError && <p className="field-error" role="alert">{obsError}</p>}
            <div className="row wrap-actions">
              <button type="button" className="secondary compact-btn" onClick={() => setShowObsForm(false)}>Cancel</button>
              <button type="submit" className="compact-btn">Save newer observation</button>
            </div>
          </form>
        )}

        {showHistory && (
          <div className="history-drawer">
            <h4>Observation history {isAwsMode ? '· saved reports' : '(Local Demo)'}</h4>
            <ul className="history-list">
              {history.map(item => (
                <li key={item.id}>
                  <div className="row wrap-actions">
                    <b>{item.peopleLacking} people lacking blankets · {item.exposure}</b>
                    <span className={item.verification === 'Verified' ? 'pill' : item.verification === 'Superseded' ? 'pill neutral-pill' : 'pill warning'}>
                      {item.demo && 'DEMO · '}{item.verification}
                    </span>
                  </div>
                  <small>
                    Reported by {item.reportedBy || 'Reporter unavailable'} at {formatIstTimestamp(new Date(item.reportedAt))}
                    {item.verifiedBy && ` · Verified by ${item.verifiedBy} at ${formatIstTimestamp(new Date(item.verifiedAt))}`}
                  </small>
                  <small>{item.ageBands.unknown ? 'Age breakdown unknown' : 'Ages 0–5 / 6–17 / 18–59 / 60+ / not recorded · ' + [item.ageBands.band0to5, item.ageBands.band6to17, item.ageBands.band18to59, item.ageBands.band60plus, item.ageBands.notRecorded].join(' / ')}</small>
                  <small>{item.notes}</small>

                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* SECTION 2: CONDITIONS */}
      <section className="card panel" aria-labelledby="section-conditions">
        <div className="row section-title">
          <div>
            <div className="row wrap-actions">
              <h3 id="section-conditions">2. Conditions ({site.area} forecast)</h3>
              <span className="pill cobalt">Live Open-Meteo</span>
            </div>
            <small>{site.area} model estimate from Open-Meteo. This is not a street-level measurement.</small>
          </div>
          <div className="row wrap-actions">
            <a href="https://open-meteo.com/en/docs" target="_blank" rel="noreferrer" className="source-link">
              Source: Open-Meteo Docs
            </a>
            <button type="button" className="secondary compact-btn" onClick={onRefreshWeather} disabled={weatherStatus === 'loading'}>
              <Icon name="refresh" size={13} /> Refresh forecast
            </button>
          </div>
        </div>

        {forecast?.available ? (
          <>
            <div className="city-weather-stats">
              <div className="telemetry-cell">
                <small>Overnight low (18:00–08:00 IST)</small>
                <b>{overnight ? `${overnight.minimum.toFixed(1)} °C` : 'Unavailable'}</b>
              </div>
              <div className="telemetry-cell">
                <small>Now (hourly 2m)</small>
                <b>{typeof forecast.temperature2m === 'number' ? `${forecast.temperature2m.toFixed(1)} °C` : 'Unavailable'}</b>
              </div>
              <div className="telemetry-cell">
                <small>Apparent temp</small>
                <b>{typeof forecast.apparentTemperature === 'number' ? `${forecast.apparentTemperature.toFixed(1)} °C` : 'Unavailable'}</b>
              </div>
              <div className="telemetry-cell">
                <small>Retrieved time</small>
                <b>{forecast.retrievedAt instanceof Date ? formatIstTimestamp(forecast.retrievedAt) : 'Unavailable'}</b>
              </div>
            </div>
            <p className="weather-decision-rule">
              <b>Planning impact</b> · {latestObs?.exposure === 'Outdoors' && 'People are outdoors. Review shelter options and delivery timing before the overnight low. '}
              The forecast can break ranking ties. It does not establish an emergency or change the blanket count.
            </p>
          </>
        ) : (
          <p className="notice warning">Open-Meteo weather telemetry is unavailable right now; counts remain driven by field observations only.</p>
        )}
      </section>

      {/* SECTION 3: REQUEST */}
      <section className="card panel" aria-labelledby="section-request">
        <div className="row section-title">
          <div>
            <div className="row wrap-actions">
              <h3 id="section-request">3. Blanket request</h3>
              <span className={isAwsMode ? 'pill' : 'pill neutral-pill'}>
                {isAwsMode ? awsRequest ? 'Approved request' : 'Record demand without stock' : 'Local Demo Request'}
              </span>
            </div>
            <small>Standing blanket need at {site.area} (can be created even with 0 free blankets)</small>
          </div>

          {isAwsMode ? (
            <button
              type="button"
              className="secondary compact-btn"
              disabled={awsBusy}
              onClick={() => {
                setAwsReqFeedback(null)
                onRefreshAwsSite?.(site.id)
              }}
            >
              <Icon name="refresh" size={13} /> Refresh records
            </button>
          ) : (
            <div className="row wrap-actions">
              <button
                type="button"
                className="secondary compact-btn"
                onClick={() => {
                  setReqQtyInput(String(demoRequest?.needed ?? latestObs?.peopleLacking ?? 20))
                  setReqDeliverByInput(demoRequest?.deliverBy || 'Tonight, 22:00 IST')
                  setReqError('')
                  setReqEditOpen(v => !v)
                }}
              >
                {demoRequest ? 'Update' : 'Create request'}
              </button>
              {demoRequest && demoRequest.status !== 'Closed' && (
                <button type="button" className="secondary compact-btn" onClick={handleDemoCloseRequest}>
                  Close
                </button>
              )}
            </div>
          )}
        </div>

        {isAwsMode ? (
          <>
            {awsRequestsStatus === 'loading' && (
              <p className="notice" role="status">Loading requests…</p>
            )}
            {awsRequestsStatus === 'error' && (
              <p className="notice warning" role="alert">Could not reach request service. Try refreshing.</p>
            )}
            {awsReqFeedback && (
              <div className={'notice' + (awsReqFeedback.tone === 'warn' ? ' warning' : '')} role="status">
                {awsReqFeedback.text}
                {awsReqFeedback.canRetry && activeClientReqId && (
                  <div className="row wrap-actions" style={{ marginTop: '8px' }}>
                    <button type="button" className="compact-btn" disabled={awsBusy} onClick={retrySameAwsRequest}>
                      Retry same request
                    </button>
                    <button type="button" className="secondary compact-btn" disabled={awsBusy} onClick={() => onRefreshAwsSite?.(site.id)}>
                      Check server state
                    </button>
                  </div>
                )}
              </div>
            )}

            {awsRequest ? (
              <div className="phase1-stack">
                <Coverage request={awsRequest} missions={liveAwsData.missions} history={history} free={totalAwsFree}
                  fromReport={siteEvents.some(e => e.action === 'create' && e.requestId === awsRequest.requestId && e.observationId)}
                  verified={history.find(o => o.verification === 'Verified')} />
                <small>
                  Request recorded {formatIstTimestamp(new Date(awsRequest.createdAt)) ?? awsRequest.createdAt}. Use Section 4 (Update blanket request) below to change this target or review how missions are affected.
                </small>
                {awsRequest.deliverBy && <small>Deliver by {formatIstTimestamp(new Date(awsRequest.deliverBy))}</small>}
              </div>
            ) : awsRequestsStatus === 'ready' ? (
              <form className="inline-subform" onSubmit={submitAwsRequest}>
                <h4>Create blanket request</h4>
                {fieldStatus === 'ready' && latestObs?.verification === 'Verified' && !latestObs.beforeHandoff && latestObs.peopleLacking > 0 &&
                  <button type="button" disabled={awsBusy} onClick={() => onField({ action: 'create', siteId, observationId: latestObs.id })}>
                    Create request for {latestObs.peopleLacking} blankets from verified report
                  </button>}
                <small>Or enter a coordinator count below.</small>
                <p>No active request exists at <b>{site.area}</b>. Save the count even if no bags are available.</p>
                <label>
                  Blankets needed (1–{MAX_REQUEST_QUANTITY})
                  <input
                    type="number"
                    min={1}
                    max={MAX_REQUEST_QUANTITY}
                    step={1}
                    required
                    placeholder="e.g. 40"
                    disabled={awsBusy}
                    value={awsQtyInput}
                    onChange={e => handleAwsQtyChange(e.target.value)}
                  />
                </label>
                {awsQtyInput.trim() !== '' && !awsDraftCheck.valid && (
                  <p className="field-error" role="alert">{awsDraftCheck.error}</p>
                )}
                <small>
                  Saved with evidence label <b>{formatEvidenceStatus('COORDINATOR_ENTERED')}</b> and idempotency safeguard.
                </small>
                <button type="submit" className="compact-btn" disabled={awsBusy || !awsDraftCheck.valid}>
                  {awsBusy ? 'Saving…' : 'Create blanket request'}
                </button>
              </form>
            ) : null}
          </>
        ) : (
          <>
            {demoRequest ? (
              <div className="situation-grid">
                <div className="situation-stat">
                  <small>Blankets needed</small>
                  <b>{demoRequest.needed}</b>
                </div>
                <div className="situation-stat">
                  <small>Deliver by</small>
                  <b>{demoRequest.deliverBy}</b>
                </div>
                <div className="situation-stat">
                  <small>Request status</small>
                  <span className={demoRequest.status === 'Closed' ? 'pill neutral-pill' : 'pill cobalt'}>{demoRequest.status}</span>
                </div>
                <div className="situation-stat">
                  <small>Covered vs remaining</small>
                  <b>{demoCovered} covered · {demoRemaining} left</b>
                </div>
              </div>
            ) : (
              <p className="notice warning">No open request at this site yet. Click Create request to record need independently of stock.</p>
            )}
            {demoRequest?.keepNote && <small>Coordinator keep-note: {demoRequest.keepNote}</small>}
            {reqEditOpen && (
              <form className="inline-subform" onSubmit={handleDemoRequestSave}>
                <div className="form-row-2">
                  <label>
                    Need (blankets)
                    <input type="number" min={1} max={100000} required value={reqQtyInput} onChange={e => setReqQtyInput(e.target.value)} />
                  </label>
                  <label>
                    Deliver-by window
                    <input type="text" required value={reqDeliverByInput} onChange={e => setReqDeliverByInput(e.target.value)} />
                  </label>
                </div>
                {reqError && <p className="field-error" role="alert">{reqError}</p>}
                <div className="row wrap-actions">
                  <button type="button" className="secondary compact-btn" onClick={() => setReqEditOpen(false)}>Cancel</button>
                  <button type="submit" className="compact-btn">Save request (demo)</button>
                </div>
              </form>
            )}
          </>
        )}
      </section>

      {isAwsMode && (fieldStatus === 'ready' && awsRequestsStatus === 'ready' && awsRequest ? (
        <DriftPanel key={[awsRequest.version, latestObs?.id, latestObs?.verification, freshness?.bucket].join(':')}
          request={awsRequest} retained={retained} history={history} data={liveAwsData} requests={liveAwsRequests}
          busy={awsBusy}
          save={body => handleDriftSave(body)}
          pendingOp={pendingRevisionOp}
          revisionFeedback={revisionFeedback}
          onClearFeedback={() => setRevisionFeedback(null)}
          onClearPendingOp={() => setPendingRevisionOp(null)}
          onRetryPendingOp={op => handleDriftSave(op.payload, op)}
          onPlanMission={() => document.getElementById('section-plan')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
          onRefreshSite={handleCheckServerState}
          freshness={freshness} openSite={openSite} sites={extraSites} />
      ) : revisionFeedback && (
        <section id="delivery-review" className="card panel delivery-review" aria-labelledby="review-title">
          <h3 id="review-title">4. Update blanket request</h3>
          <RevisionFeedbackBanner
            feedback={revisionFeedback}
            request={awsRequest}
            pendingOp={pendingRevisionOp}
            busy={awsBusy}
            onRetry={op => handleDriftSave(op.payload, op)}
            onCheckServer={handleCheckServerState}
            onPlanMission={() => document.getElementById('section-plan')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
          />
        </section>
      ))}

      {/* SECTION 4: SUPPLIES THAT COULD COVER THIS */}
      <section className="card panel" aria-labelledby="section-supplies">
        <div className="row section-title">
          <div>
            <div className="row wrap-actions">
              <h3 id="section-supplies">{isAwsMode ? '5' : '4'}. Available supplies</h3>
              <span className={isAwsMode ? 'pill' : 'pill neutral-pill'}>
                {isAwsMode ? 'Nearby bags' : 'Local Demo Stock'}
              </span>
            </div>
            <small>
              {isAwsMode
                ? 'Shared across the city. These bags are not reserved for this site. Nearest hubs appear first.'
                : `${site.city} collection points holding free stock only (sorted closest by straight line, approx)`}
            </small>
          </div>
          <button type="button" className="secondary compact-btn" onClick={() => onInspectSupplies(site.cityId)}>
            Open Supplies
          </button>
        </div>

        {isAwsMode ? (
          awsFreeGrouped.length === 0 ? (
            <p className="notice warning">
              No free bags in {site.city}. You can still record demand.
            </p>
          ) : (
            <div className="supplies-list">
              {awsFreeGrouped.map(group => (
                <article key={group.pointId} className="supply-option-row">
                  <div>
                    <b>{group.pointName}</b>
                    <small>{group.km === null ? 'Location unavailable' : <>{group.km.toFixed(1)} km straight-line · <a className="source-link" href={mapsUrl(group.point)} target="_blank" rel="noreferrer">Google Maps</a></>}</small>
                  </div>
                  <button
                    type="button"
                    className="secondary compact-btn"
                    onClick={() => setSelectedPointDetailId(cur => cur === group.pointId ? null : group.pointId)}
                  >
                    {group.freeCount} free blankets
                  </button>
                </article>
              ))}
            </div>
          )
        ) : demoSupplies.length === 0 ? (
          <p className="notice warning">
            No {site.city} collection points currently hold free stock. Requests remain open while stock is received under Supplies.
          </p>
        ) : (
          <div className="supplies-list">
            {demoSupplies.map(entry => (
              <article key={entry.point.id} className="supply-option-row">
                <div>
                  <div className="row wrap-actions">
                    <b>{entry.point.displayName}</b>
                    {entry.isClosest && <span className="pill">(closest)</span>}
                  </div>
                  <small>
                    {entry.point.area}, {entry.point.city} · {entry.kmApprox.toFixed(1)} km (closest by straight line, approx)
                  </small>
                  <small>{entry.reason}</small>
                </div>
                <button
                  type="button"
                  className="secondary compact-btn"
                  onClick={() => setSelectedPointDetailId(cur => cur === entry.point.id ? null : entry.point.id)}
                >
                  {entry.freeCount} free blankets
                </button>
              </article>
            ))}
          </div>
        )}

        {selectedPointDetailId && (
          <div className="explain-box" role="region" aria-label="Free stock lots breakdown">
            <b>Free blankets at selected collection point:</b>
            <ul className="plain-list">
              {isAwsMode
                ? (awsFreeGrouped.find(g => g.pointId === selectedPointDetailId)?.bundles ?? []).map((b, idx) => (
                    <li key={b.taskId}><b>{b.blankets} blankets</b> · package #{idx + 1} (free &amp; unassigned)</li>
                  ))
                : demoState.stockLots.filter(l => l.pointId === selectedPointDetailId).map(lot => (
                    <li key={lot.id}>
                      <b>{lot.blankets} blankets</b> · {lot.note} (received {formatIstTimestamp(new Date(lot.receivedAt))})
                    </li>
                  ))}
            </ul>
          </div>
        )}
      </section>

      {/* SECTION 5: PLAN A MISSION */}
      <section className="card panel" aria-labelledby="section-plan">
        <div className="row section-title">
          <div>
            <div className="row wrap-actions">
              <h3 id="section-plan">{isAwsMode ? '6' : '5'}. Plan a mission</h3>
              {isAwsMode && <small>Create a pickup and distribution assignment. A draft reserves bags. Approve it to let volunteers claim remotely.</small>}
              <span className={isAwsMode ? 'pill' : 'pill neutral-pill'}>
                {isAwsMode ? 'Assign bags' : 'Demo Preview'}
              </span>
            </div>
            <small>
              {isAwsMode
                ? 'Choose whole bags from free city stock. A draft reserves them immediately. Approve it in Missions to open pickup. Claimed and collected bags stay locked to prevent reassignment.'
                : 'Exact-match options shown first; team planning requires signing in'}
            </small>
          </div>
          <button type="button" className="secondary compact-btn" onClick={onOpenMissions}>
            View all missions ({isAwsMode ? siteAwsMissions.length : demoSiteMissions.length} here)
          </button>
        </div>

        {awsMissionFeedback && (
          <p className={'notice' + (awsMissionFeedback.tone === 'warn' ? ' warning' : '')} role="status">
            {awsMissionFeedback.text}
          </p>
        )}

        {isAwsMode && latestObs?.verification === 'Unverified' && (
          <div className="notice warning row wrap-actions" role="status">
            <span>Awaiting field report verification. A draft may reserve bags, but mission approval is blocked until the latest field observation is verified.</span>
            <button type="button" className="secondary compact-btn" onClick={() => jump('section-situation')}>
              Review field report
            </button>
          </div>
        )}

        {isAwsMode ? (
          <div className="phase1-stack">
            {siteAwsMissions.map(mission => {
              const draft = mission.state === 'DRAFT'
              const cancelled = mission.state === 'CANCELLED'
              const canCancel = !cancelled && mission.progress.claimed === 0
              const blockedByReport = draft && latestObs?.verification === 'Unverified'
              return (
                <div key={mission.missionId} className="supply-option-row">
                  <div>
                    <b>{mission.destination}</b>
                    {mission.tasks.filter(t => t.deliveredAt).map(t => <small key={t.taskId}>
                      Volunteer-reported handoff · {t.blankets} blankets · {formatIstTimestamp(new Date(t.deliveredAt))}
                    </small>)}
                    <small>This mission: {mission.progress.committed} blankets · {mission.tasks.length} physical {mission.tasks.length === 1 ? 'bag' : 'bags'}</small>
                  </div>
                  <div className="row wrap-actions">
                    <span className={'pill' + (draft ? ' cobalt' : cancelled ? ' neutral-pill' : mission.progress.delivered === mission.progress.total ? '' : mission.progress.claimed ? ' warning' : ' danger')}>
                      {cancelled ? 'Cancelled' : draft ? (blockedByReport ? 'Awaiting verification' : 'Draft') : mission.progress.delivered === mission.progress.total ? 'Completed' : mission.progress.claimed ? 'In delivery' : 'Open for volunteers'}
                    </span>
                    {draft && !blockedByReport && (
                      <button type="button" className="compact-btn" disabled={awsBusy} onClick={() => onApproveAwsMission?.(mission)}>
                        Approve mission
                      </button>
                    )}
                    {draft && blockedByReport && (
                      <button type="button" className="secondary compact-btn" onClick={() => jump('section-situation')}>
                        Review field report
                      </button>
                    )}
                    {canCancel && (
                      <button type="button" className="secondary mission-cancel compact-btn" disabled={awsBusy} onClick={() => onCancelAwsMission?.(mission)}>
                        Cancel &amp; free stock
                      </button>
                    )}
                  </div>
                </div>
              )
            })}

            {!awsRequest ? (
              <p className="notice">Record the request in section 3 before assigning bags.</p>
            ) : !siteCoverage(awsRequest, liveAwsData.missions) ? (
              <p role="alert">Refresh records to reconcile current commitments.</p>
            ) : awsRequest.uncoveredQuantity === 0 ? (
              <p className="notice">This request has 0 uncovered blankets left.</p>
            ) : totalAwsFree === 0 ? (
              <p className="notice warning">
                No available bags in this city (uncovered demand: <b>{awsRequest.uncoveredQuantity}</b> blankets).
              </p>
            ) : (
              <div className="inline-subform">
                <h4>Reserve bags for this site (uncovered: {awsRequest.uncoveredQuantity} blankets)</h4>
                <Allocation request={awsRequest} free={freeAwsBundles} points={awsPointById}
                  busy={awsBusy} selected={selectedTaskIds} onSelect={setSelectedTaskIds}
                  amount={amount} setAmount={setAmount} onRepack={onRepack} />
                <div className="supplies-list">
                  {freeAwsBundles.map(bundle => {
                    const checked = selectedTaskIds.includes(bundle.taskId)
                    const pointLabel = awsPointById.get(bundle.pointId)?.name ?? 'Collection point'
                    return (
                      <label key={bundle.taskId} className={'supply-option-row' + (checked ? ' selected-row' : '')} style={{ cursor: 'pointer' }}>
                        <div className="row wrap-actions">
                          <input
                            type="checkbox"
                            style={{ width: '18px', height: '18px' }}
                            checked={checked}
                            disabled={awsBusy}
                            onChange={() => toggleAwsTask(bundle.taskId)}
                          />
                          <div>
                            <b>Bag {bagCode(bundle.bundleId)} · {bundle.blankets} blankets</b>
                            <small>{pointLabel} → {site.displayName}</small>
                            {bundle.blankets > target && <small>Exceeds this target. Review repacking or choose a smaller bag.</small>}
                          </div>
                        </div>
                        <span className="pill">{bundle.blankets} blankets</span>
                      </label>
                    )
                  })}
                </div>

                <div className="row wrap-actions">
                  <span aria-live="polite">Selected {selectedTaskIds.length} {selectedTaskIds.length===1?'bag':'bags'} · <b>{awsSelectedCoverage} blankets</b> · Uncovered after draft: <b>{Math.max(0, awsRequest.uncoveredQuantity - awsSelectedCoverage)}</b></span>
                  <button
                    type="button"
                    className="compact-btn"
                    disabled={awsBusy || !canReserve}
                    onClick={submitAwsMission}
                  >
                    {awsBusy ? 'Reserving bags…' : 'Create draft mission'}
                  </button>
                </div>
                {awsSelectionCheck.valid && awsSelectedCoverage > target && <small>Reduce the selection or review the proposed repack before reserving.</small>}
                {selectedTaskIds.length > 0 && !awsSelectionCheck.valid && (
                  <p className="field-error" role="alert">{awsSelectionCheck.error}</p>
                )}
              </div>
            )}
          </div>
        ) : (
          <>
            {demoSiteMissions.length > 0 && (
              <div className="site-missions-summary">
                {demoSiteMissions.map(mission => {
                  const cp = getCollectionPoint(mission.pointId)
                  return (
                    <div key={mission.id} className="supply-option-row">
                      <div>
                        <b>Collect from {cp?.area ?? 'Collection point'} → Deliver to {site.area}</b>
                        <small>{mission.blankets} blankets · Deliver by {mission.deliverBy}</small>
                      </div>
                      <span className="pill cobalt">{mission.status}</span>
                    </div>
                  )
                })}
              </div>
            )}

            {demoRemaining > 0 && demoSupplies.length > 0 && (
              <div className="explain-box">
                <b>Eligible supply combinations for remaining {demoRemaining} blankets:</b>
                {demoPlanPreview.exact.length > 0 ? (
                  demoPlanPreview.exact.map((combo, idx) => (
                    <p key={idx}>
                      Exact match: Collect from {combo.points.map(p => `${p.point.displayName} (${p.freeCount} free)`).join(' + ')} → Deliver to {site.displayName}
                    </p>
                  ))
                ) : demoPlanPreview.overage.length > 0 ? (
                  demoPlanPreview.overage.map((opt, idx) => (
                    <p key={idx}>
                      Partial/split option: Collect {opt.total} from {opt.points[0].point.displayName} ({opt.availableAtPoint} free) → Deliver to {site.displayName}
                    </p>
                  ))
                ) : (
                  <p>
                    Partial coverage ready: {demoSupplies.map(s => `Collect from ${s.point.displayName} (${s.freeCount} free)`).join('; ')} → Deliver to {site.displayName}.
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </section>

      {/* SECTION 6: ACTIVITY TIMELINE */}
      <section className="card panel" aria-labelledby="section-timeline">
        <h3 id="section-timeline">{isAwsMode ? '7' : '6'}. Activity timeline</h3>
        <DateGroups items={[
          ...siteEvents,
          ...(isAwsMode && awsRequest && !siteEvents.some(e => e.action === 'create' && e.requestId === awsRequest.requestId)
            ? [{ id: awsRequest.requestId, at: awsRequest.createdAt, text: 'Relief request opened.', actor: awsRequest.createdBy }] : []),
          ...(isAwsMode ? siteAwsMissions.filter(m => !siteEvents.some(e => e.missionId === m.missionId)).map(m => ({
            id: m.missionId, at: m.createdAt, text: 'Mission (' + m.state.toLowerCase() + ') for ' +
              (m.missionCoverageQuantity ?? m.progress.committed) + ' blankets.',
          })) : []),
        ]}>{rows => <ol className="timeline-list">
          {rows.map(ev => <li key={ev.id}>
            <b>{ev.text}{ev.bundleId && ' · Bag ' + bagCode(ev.bundleId)}</b>
            <small>{ev.actor || ev.role || 'Actor unavailable'} · {ev.at ? formatIstTimestamp(new Date(ev.at)) : 'Time unavailable'}</small>
          </li>)}
        </ol>}</DateGroups>
      </section>
    </div>
  )
}
