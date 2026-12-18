# Plan-Drift Guard rehearsal

Run `node scripts/drift-demo.mjs` from the repository root and open http://127.0.0.1:5186/ in a browser. This loopback-only fixture uses the real handler, fake DynamoDB and simulated roles. No AWS credentials or writes. The normal Vite build has no fixture routes or role switch. The server starts with fictional records in memory. Restart it to reset, and use only fictional notes.

1. Open Delhi → Kashmere Gate. The fixture created a request for ten, a ten-person observation, an approved 6 + 4 mission and a separate request for six at Sarita Vihar. Mumbai has eight free blankets. The simulated legacy mission has 18 with another volunteer.
2. Select **Submit newer observation**, enter 4, choose Outdoors, leave age breakdown unknown and **Save field report**. Expand **History** for both reports. **Verify this report** records coordinator review. Self-review is possible.
3. Read **Plan-Drift Guard**. Approve the revision and cancellation. The request drops to four, coverage temporarily becomes zero and both bags become free. The revision, cancellation, bag release and activity writes succeed or fail together. Alternatively keep demand with a reason.
4. Section 5 → **Select exact match** → **Create draft mission** → **Approve mission**. This rebooks D4B for four. Return to the guard and click **Review site** for Sarita Vihar. Repeat the three steps for D6A. Reservations are separate transactions. If another coordinator takes a bag, refresh and review remaining demand.
5. Open **Missions → Package labels → Print labels**. Attach the FICTIONAL DEMO D6A label for Sarita Vihar to the six-blanket bag. The eight-character code changes with the mission. Discard old labels.
6. Use the top **Volunteer** link. Claim D6A for Sarita Vihar and confirm collection at Narela Collection Point. The six blankets are with the volunteer. Open the label QR link or enter its eight-character code. Loopback QR links only work on the computer running the rehearsal. For a remote phone use an authorized, reachable HTTPS deployment with the correct Cognito callback and API origin.
7. Select **I have arrived at this site**. Custody remains with the volunteer. Select **Volunteer-reported handoff → Confirm handoff** only after the fictional transfer. Verify History. No independent receipt is implied.
8. Return via **Coordinator**. Open Sarita Vihar and check the guard and activity. Inspect the mission for owner and timestamps. Supplies should show 8 free + 4 reserved + 18 with volunteers + 6 delivered = 36.
9. For the blocked case restart the server. Claim D6A before step 2. The original mission stays locked including D4B. The owner can release an uncollected claim with a reason. After collection the bag cannot be released.

## Controlled deployment

Keep the existing stack and table identities. Package backend/ including places.mjs, update pickups.yaml with the JWT problem route and its invocation permission, and publish the production Vite build only after approval. Preserve the production callback, logout and CORS entries.

Run `node scripts/provision-demo.mjs --dry-run` offline to reproduce demo-manifest.json. An optional second argument sets the UTC anchor before approval. The fixture shifts this anchor to startup. The default deadline is 01:00 IST December 19, 2026. Review the exact file and approve its printed digest separately. Only then use `node scripts/provision-demo.mjs --apply-approved <approved-digest>` with the intended AWS profile. Each site and the inventory batch commit independently. Stop on conflicts. Retry the same digest after an interruption. Never delete the markers to refresh history.

No mission is seeded. On the approved deployment first create and approve the exact ten-blanket match for Kashmere Gate. Then follow the rehearsal from step 2 using real team logins and fictional counts. Report a delay after collection to check the new route.

## Integration notes

Package the updated backend and review the existing stack update in ap-southeast-2 before any authorized deployment. The template adds the field, arrival and delivery JWT routes, Lambda invocation permissions, Query on Relief and ConditionCheckItem on Missions. Update the backend before serving the new frontend. The existing pilot needs no table replacement, migration or inventory reset. Check Cognito roles, effective limits, transaction conflicts and signed requests on an approved staging stack. Never seed a live site for rehearsal.

- GET /field optionally takes siteId. Coordinator only. Returns observations and events. This pilot queries all pages of site history and returns them together. Add client pagination before large-volume use.
- POST /field requires siteId, action and a unique clientRequestId. Retry uncertain outcomes with identical JSON and identity. Refresh on conflict. Observe accepts peopleLacking, exposure, notes and ageBands. Both signed roles may submit. Only coordinators may verify the latest observationId, keep demand with a reason or revise it.
- Keep and revise require requestId, expectedRequestVersion and latest observationId (null for a revision without evidence). Revise also requires requestedQuantity and cancelMissionIds, with optional future deliverBy in ISO UTC. The UI accepts IST. A zero request remains open. Versions advance on coverage or plan decisions.
- The guard compares reported unmet count with outstanding demand. Age bands are subsets. The coordinator can choose a different number. The UI prompts for confirmation of unverified or ageing evidence. Ranking uses verification and age, exposure, count and forecast low. Weather never changes quantities.
- Immutable LOG# entries and a conditional FIELD#HEAD share the existing Relief site partition. The decision checks the current report, request balances, mission phase and unclaimed custody. Volunteer transitions on linked missions write history in the same transaction. Legacy missions remain unlinked. There is no retrospective event backfill.
- Delhi bags D6A and D4B hold six and four blankets. Mumbai bags M5C and M3D hold five and three. They convey no authority. Each QR carries only the app URL and a public label hint. Destination reports check ownership and generations. Delivery atomically transfers coverage and updates the bag and history. Collection alone leaves active coverage unchanged.
