# Four-site request changes | approval required

Read-only snapshot of the Sydney demo stack during this pass. Consistent reads of the request, mission and bundle tables are separate reads. Recheck before any action. No writes authorized or performed.

| Site | Version | Total now → goal | Handoffs | Active coverage | Expected uncovered after permitted edit |
| --- | ---: | --- | ---: | --- | ---: |
| Chandni Chowk | 1 | 1 → 20 | 0 | 0 | 20 |
| Kashmere Gate | 8 | 36 → 30 | 10 | 0 | 20 |
| Andheri East | 7 | 30 → 20 **HOLD** | 5 | 25 draft | 0 at unchanged 30 |
| Kurla | 2 | 3 → 30 | 0 | 3 picked up | 27 |

**Do not edit Andheri East.** Its draft already reserves three bags of 7, 3 and 15. The minimum total is 25 + 5 = 30. A reduction to 20 cannot preserve that commitment. Leave it at 30 until the underlying commitments legitimately change and a fresh review permits the target. No mission cancellation, stock adjustment or substitution is authorized.

## After separate explicit approval

1. Sign in as coordinator. Refresh records, inspect Missions and compare each site's current request, reported handoffs, assignment states and deadlines with this snapshot. Stop on any discrepancy. Check the request version in the authenticated GET /requests response if needed. Do not share tokens.
2. Open Sites → All sites, select Delhi and open Chandni Chowk. In **4. Update blanket request**, enter **20** in **New total blanket request**. Leave the delivery deadline untouched. Only check field team confirmation if genuinely confirmed. Otherwise stop for confirmation. Never submit or verify evidence to bypass this check.
3. Verify the preview retains all assignments and shows no cancellations. Use only **Update blanket request**. If cancellation is proposed, stop. Refresh, verify the total, coverage, unchanged deadline and history before continuing. On timeout or failed refresh, inspect shared records before any retry. Do not create a second operation.
4. Repeat for Delhi → Kashmere Gate with **30** including both handoffs (4 + 6), then Mumbai → Kurla with **30** retaining the collected bag of 3. Verify the uncovered amounts in the table. No stock, custody, report or mission changes. Keep Andheri East on hold.
