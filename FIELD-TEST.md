# Mumbai field test

## Live run reported by the operator · December 19, 2026

The operator completed the physical Mumbai logistics simulation on the deployed AWS application (`9a41ef5`, Amplify Job 7). They created a collection point and a relief site, received custom stock, assigned a mission, scanned the physical bag QR at collection, then recorded a location-supported arrival and a separate volunteer-reported handoff. The QR receipt was valid for five minutes. Only that display expires. The handoff has no five-minute deadline.

The test used real coordinates and AWS transactions with fictional demand. It establishes neither an NGO partnership nor independent confirmation of beneficiary receipt. The following isolated exercise uses simulated identities, camera frames and coordinates. Its automated results are separate from the operator's report. Repacking below is a local addition outside the reported live run.

## Local rehearsal

Run `node scripts/drift-demo.mjs` and open http://127.0.0.1:5186/. This runs the Lambda handler against isolated memory tables and simulated JWT claims. Restarting clears the local fixture. The normal Vite build uses the configured API and is unsuitable for rehearsing writes against production.

1. In Sites open **Setup · Locations and stock** and choose **Add collection point**, Mumbai. Enter a fictional name and optional description. Tap a public landmark on the map, request a device reading, or enter decimal coordinates. Confirm the pin and save. Example hub coordinates are 19.052311, 72.840629.
2. The selected hub opens in **Receive stock**. Enter `9, 3` for two labelled physical bags. Entering `12` creates one bag. To allocate nine from that bag, review and confirm a 9 + 3 repack before reserving it. Verify the two permanent IDs before proceeding.
3. In Setup choose **Add relief site**. Example destination coordinates are 19.041913, 72.840629. Save and request nine blankets. Demand accepts 1–100,000 whole blankets even with no inventory. City availability is a shared pool. Only whole bags within remaining demand can be reserved.
4. Select the new nine-blanket bag, create a draft, then approve. Open **Missions → View mission details** to copy or print its QR. Draft labels show a proposed destination. Replace that text after reassignment. A cancelled mission has no active destination.
5. In Volunteer, claim the bag. For a local sensor rehearsal reload the Volunteer page after claiming and choose **Simulate sensors** for that field bag. The fixture supplies generated QR video and a synthetic reading at the saved pin with 10 m accuracy. It never opens a real camera or requests actual location in this mode. Reload to stop. The control is absent from production.
6. Select **Scan bag QR**, compare the match with the bag and confirm collection. Verify arrival. In a real field test use the HTTPS app on a phone, its camera, and a fresh location reading. The acceptance rule remains distance plus accuracy at most 150 m. Report manual arrival separately if needed.
7. Confirm the fictional handoff only after the simulated transfer. Check coordinator Missions for the timestamps and Supplies for the hub row. Expect 3 free, 0 reserved, 0 with volunteers, 9 delivered and 12 total.

## Release review

The baseline is 9a41ef5. Review and package the whole backend before updating the frontend. The new coordinator-only POST /repack needs one API Gateway JWT route and its Lambda invocation permission, bringing the total to 18. Existing inventory and Relief table permissions cover the transaction. No inventory migration or account changes are required. After the first repack, only roll back to a Lambda that understands retired parents. Older versions cannot reconcile them.

Both POST /places and POST /stock enforce the coordinator group in Lambda. Field additions use the Relief table item with PK `CONFIG#PLACES`, SK `FIELD`. The operator-configured `ACTIVE` item is read separately and remains unchanged. The field catalog stores client operation IDs, subjects, timestamps and results. Each stock transaction conditionally replaces the prior catalog and inserts each new bundle only if absent. A repeated operation ID with the same actor and input returns its original result. If a response is uncertain, check inventory before re-entering an intake, especially after a reload, which creates a fresh operation ID.

The pilot bounds this single field catalog at 80 operations and 60 field bags, with 10 bags per intake. Move to paginated per-record storage before increasing these limits. Avoid private addresses and personal data. The map requests tiles from OpenStreetMap.

The client retains Cognito credentials in memory for the open tab. It renews near expiry and retries a rejected GET once. A rejected write requires a fresh human decision. A 403 leaves the workspace open. Interactive recovery requires popups and BroadcastChannel, and resumes only the same Cognito subject. A full reload discards unsaved in-memory forms. Before a field release exercise a real session past 15 minutes and test reauthentication on the intended phone.

## Repacking and coverage

Open the site request and go to Plan a mission. Choose the quantity, defaulting to unallocated need. Check specific bags to constrain the proposal or clear the selection to use every free hub in the city. A whole-bag match takes precedence. Otherwise the planner uses larger bags first and suggests at most one split. Supply below the target produces partial coverage. Over-allocation is blocked.

For a request of 40 select a free 30 and a free 20 from different hubs. Review the suggested 10 + 10 at the second hub. Confirm only when ready to repack at that point. Retire the old label and attach both new QR labels. Both children are immediately free. Review the suggested 30 + 10 selection and save a draft, then approve it separately. If another coordinator already reserved a child, refresh and replan. Reprint unassigned replacement labels in Supplies → Free and assigned labels in mission details.

Repacking is irreversible. Draft and approved bags must first be released by eligible whole-mission cancellation. A parent with custody cannot be split. Each split consumes two of the 60 field bag slots and one of the 80 catalog operations. The original record remains with its previous history, child IDs, actor and timestamp. No physical stock is duplicated. Check Supplies after an uncertain response before retrying.

The visible coordinator workspace polls missions and requests every 20 seconds and refreshes evidence on a request version change. Committed means reserved (including claimed) plus in transit. Awaiting handoff equals requested minus reported handoffs. Unallocated equals awaiting handoff minus commitments, floored at zero. Only an approved demand change revises the planning baseline. Historical verified counts remain observations.
