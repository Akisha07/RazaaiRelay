export function nextAction({request, report, ready, free, retained, drafts}) {
  if (!ready) return ['Check records before planning','section-request']
  if (report?.verification === 'Unverified' && !report.beforeHandoff) return ['Review the field report','section-situation']
  if (!request) return ['Set a blanket target','section-request']
  if (!retained && report?.verification === 'Verified' && !report.beforeHandoff &&
      report.peopleLacking !== request.outstandingQuantity) return ['Compare the new count with the plan','delivery-review']
  if (drafts) return ['Review reserved drafts','Missions']
  if (!request.uncoveredQuantity) return request.activeCoverageQuantity
    ? ['Track assigned bags','Missions'] : ['Review activity','section-timeline']
  return free ? ['Choose bags for a draft','section-plan'] : ['Check stock availability','section-supplies']
}

export function recentActivity(entries, limit = 4) {
  return [...entries].sort((a,b) => (Date.parse(b.at) || Number(b.at) || 0) -
    (Date.parse(a.at) || Number(a.at) || 0)).slice(0,limit)
}
