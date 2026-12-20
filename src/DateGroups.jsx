import { useState } from 'react'
const date = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'long' })

export function DateGroups({ items, children, limit = 5, reveal }) {
  const groups = new Map()
  const [all,setAll] = useState(false)
  const sorted = [...items].sort((a,b) => new Date(b.at) - new Date(a.at))
  const visible = all || reveal ? sorted : sorted.slice(0,limit)
  for (const item of visible) {
    const day = item.at && Number.isFinite(+new Date(item.at)) ? date.format(new Date(item.at)) : 'Date unavailable'
    if (!groups.has(day)) groups.set(day, [])
    groups.get(day).push(item)
  }
  return <>{[...groups].map(([day, rows]) => <section key={day}>
    <h4>{day} · IST</h4>{children(rows)}
  </section>)}
    {!reveal && items.length > limit && <button className="secondary" onClick={()=>setAll(!all)}>{all ? "Show recent " + limit : "Show all (" + items.length + ")"}</button>}
  </>
}
