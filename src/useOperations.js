import { useState } from 'react'
import { missionRequest, pickupRequest } from './pickupClient'

export function useOperations({ role, token, data: initial, onExpired }) {
  const [data, setData] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [stale, setStale] = useState(false)
  const [message, setMessage] = useState('')
  const coordinator = role === 'Coordinator'

  // Re-read after every mutation, including conflicts and uncertain outcomes.
  // Never retry a write automatically or reuse a reviewed package selection.
  async function refresh(write, success, action, onLocationError) {
    if (busy) return
    setBusy(true)
    let notice = ''
    try {
      if (write) {
        try {
          await write()
          notice = success
        } catch (error) {
          if ([401, 403].includes(error.status)) throw error
          if (action === 'arrive' && error.status === 422) {
            const { distance, accuracy, radius } = error.data ?? {}
            notice = 'Location check not accepted. ' + (Number.isFinite(distance)
              ? distance + ' m away · accuracy ±' + accuracy + ' m · radius ' + radius + ' m. ' : '') + error.message
            onLocationError?.(notice)
          } else notice = error.status === 409
            ? coordinator ? 'Supplies or mission status changed. Review the latest inventory and progress.'
              : action === 'claim' ? 'Claim unavailable. Another volunteer may have claimed this bag or the assignment changed. Check available pickups.'
              : 'This pickup changed. Review the refreshed list before taking another action.'
            : 'We couldn’t confirm the change. Check the list before trying again.'
        }
      }
      const latest = await (coordinator ? missionRequest(token) : pickupRequest(token))
      setData(latest)
      setStale(false)
      setMessage(notice)
      return latest
    } catch (error) {
      if ([401, 403].includes(error.status)) return onExpired(error.status)
      setStale(true)
      setMessage((notice ? notice + ' ' : '') + 'The list may be outdated. Refresh before continuing.')
    } finally {
      setBusy(false)
    }
  }

  return { data, refresh, busy, stale, message }
}
