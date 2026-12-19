const date = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'long' })

export function DateGroups({ items, children }) {
  const groups = new Map()
  for (const item of [...items].sort((a,b) => new Date(b.at) - new Date(a.at))) {
    const day = item.at && Number.isFinite(+new Date(item.at)) ? date.format(new Date(item.at)) : 'Date unavailable'
    if (!groups.has(day)) groups.set(day, [])
    groups.get(day).push(item)
  }
  return [...groups].map(([day, rows]) => <section key={day}>
    <h4>{day} · IST</h4>{children(rows)}
  </section>)
}
