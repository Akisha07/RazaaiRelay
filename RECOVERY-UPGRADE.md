# RazaaiRelay: operational recovery upgrade (review build)

**Not deployed.** These changes must be applied to your local repository, reviewed, and deployed via a CloudFormation **update** change set. They do not touch your live AWS data automatically.

## Why this exists

The previous release could approve a mission and lock all 18 sample blankets, but couldn't cancel an unused mission or let volunteers report an unsuccessful pickup. This adds meaningful recovery operations instead of another standalone dashboard.

## New end-to-end actions

| Person | Action | Backend rule | What it means |
| --- | --- | --- | --- |
| Coordinator | **Cancel mission** | One conditional DynamoDB transaction releases every selected bundle only if all remain `AVAILABLE` and bound to that mission. Draft **or** approved missions can be cancelled; claimed/collected inventory blocks cancellation. | An unused Park mission no longer traps all 18 demo blankets. |
| Volunteer | **I can't complete this pickup** | Only the current owner of a `CLAIMED` package in an approved mission can release it; the item stays attached to the mission and becomes `AVAILABLE` again. | A replacement volunteer can safely claim that same task. |
| Coordinator | **Recovery needed** | Coordinator's mission list shows a reported pickup problem and its current unclaimed state, refreshed from DynamoDB. | Disruptions are visible, not silently dropped. |
| Volunteer | **Confirm collected** | Only the current owner of a `CLAIMED` package can mark `PICKED_UP`. Same owner retries are idempotent. | Records physical collection from the source, **not final delivery to a beneficiary**. |
| Coordinator | **Why this site may need attention** | Explicit demo location mapping links a fictional field report with Open-Meteo weather, without inventing a numerical cold-risk score. | Puts winter context near the mission rather than in an unrelated tab. |

### Important operational safeguards

- No AWS credentials are sent to the frontend. Cognito JWT identity is checked on existing protected endpoints; coordinator-only permission applies to cancellation.
- The volunteer cannot release someone else's pickup or release a package after collection.
- The coordinator cannot cancel a mission with any package claimed or collected, even if other packages remain unclaimed.
- Mission cancellation uses an atomic DynamoDB transaction. A competing claim makes the cancellation fail, leaving the commitment intact.
- All operations use the existing two DynamoDB tables and existing catalog. **No automatic inventory reset or data migration.**
- Cancellation is available for existing approved missions **only when nothing was claimed/collected**. That is expected to let you undo your current approved Park test mission if it remains unclaimed.
- The recovery flow is **human-reported and coordinator-visible**, not automatic route optimisation, physical location detection, or proof of completed delivery.

## Manual review and deployment (later, NOT automatic)

1. Copy/merge this upgrade into your repository. Make a new Git checkpoint before changing the live backend.
2. Run in Windows PowerShell: `npm.cmd test`, `npm.cmd run lint`, `npm.cmd run build`.
3. Inspect `pickups.yaml`. It adds three JWT-protected POST routes and three narrowly scoped Lambda permissions:
   - `POST /missions/{missionId}/cancel`
   - `POST /pickups/{taskId}/release`
   - `POST /pickups/{taskId}/complete`
4. Re-package the updated `backend/` into the existing private S3 artifact bucket and create an **unexecuted** CloudFormation change set. Verify expected Add routes/permissions and Lambda modification; the existing DynamoDB tables and Cognito pool must not be replaced.
5. Review the change set, then obtain explicit approval before execution. Verify `UPDATE_COMPLETE`.
6. Restart the frontend at `http://localhost:5173/` with the existing `VITE_PICKUP_*` public values. Don't put AWS credentials in the browser.
7. Confirm the coordinator can see the previously approved Park mission and click **Cancel mission and release supplies**, if it has no claim/collection.
8. Create a 10-blanket mission. Approve it. In one volunteer account claim a 6-blanket task and report inability to complete. Refresh coordinator and another volunteer's browser. The coordinator sees recovery needed, another volunteer can claim the same task, and then confirm physical collection. Verify the first volunteer cannot confirm after releasing.

### Local checks performed on the uploaded ZIP

- **66/66 Node tests passed**, including new recovery and race-condition tests.
- ESLint passed.
- YAML parsed and the new AWS routes/permissions were checked for unique logical IDs.
- A Vite production bundle **could not be built in the Linux review container** because the uploaded `node_modules` has Windows-only Rolldown native bindings. Run `npm.cmd run build` on Windows before AWS deployment.
- No live AWS calls were made; live DynamoDB transaction behaviour is not yet independently verified for these changes.

## Still missing (important for an actual NGO or winning hackathon)

- **Dynamic stock intake**: catalog is still three hardcoded packages. A real NGO needs donations and new bundles added through a safe coordinator workflow.
- **Persistence of winter needs**: field observations and the 100-blanket planning scenario are still local/fictional, separate from the 18-blanket AWS pilot.
- **Last-mile proof**: picked up does not imply delivered; handoff/delivery receipts and audit trail are needed.
- **Verified weather alerting**: Open-Meteo forecasts are live; official IMD warnings are not yet integrated. Demo city mappings aren't verified relief-site coordinates.
- **Public deployment**: Cognito callback is localhost; no hosted HTTPS frontend is in the stack.
- **Recovery recommendation beyond re-assignment**: we handle volunteer withdrawal safely, but don't yet calculate alternate sources or transport time.

The next engineering priority after this upgrade should be a single shared AWS-backed inventory/request model plus verified field reports, then a genuinely explainable cold-window dispatch/recovery recommendation. Do not add an AI chatbot until the mission workflow and public deployment are solid.
