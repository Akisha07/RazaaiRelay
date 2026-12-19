# Mumbai field test · Phase A

## Local rehearsal

Run `node scripts/drift-demo.mjs` and open http://127.0.0.1:5186/. This runs the Lambda handler against isolated memory tables and simulated JWT claims. Restarting clears the local fixture. The normal Vite build uses the configured API and is unsuitable for rehearsing writes against production.

1. In Sites choose **Add collection point**, Mumbai. Enter a fictional name and optional description. Tap a public landmark on the map, request a device reading, or enter decimal coordinates. Confirm the pin and save. Example hub coordinates are 19.052311, 72.840629.
2. The selected hub opens in **Receive stock**. Enter `9, 3` for two labelled physical bags. Entering `12` creates one indivisible bag and cannot fill a request for nine. Verify the two permanent IDs before proceeding.
3. Choose **Add relief site**. Example destination coordinates are 19.041913, 72.840629. Save and request nine blankets. Demand accepts 1–100,000 whole blankets even with no inventory. City availability is a shared pool. Only whole bags within remaining demand can be reserved.
4. Select the new nine-blanket bag, create a draft, then approve. Open **Missions → View mission details** to copy or print its QR. Draft labels show a proposed destination. Replace that text after reassignment. A cancelled mission has no active destination.
5. In Volunteer, claim the bag. For a local sensor rehearsal reload the Volunteer page after claiming and choose **Simulate sensors** for that field bag. The fixture supplies generated QR video and a synthetic reading at the saved pin with 10 m accuracy. It never opens a real camera or requests actual location in this mode. Reload to stop. The control is absent from production.
6. Select **Scan bag QR**, compare the match with the bag and confirm collection. Verify arrival. In a real field test use the HTTPS app on a phone, its camera, and a fresh location reading. The acceptance rule remains distance plus accuracy at most 150 m. Report manual arrival separately if needed.
7. Confirm the fictional handoff only after the simulated transfer. Check coordinator Missions for the timestamps and Supplies for the hub row. Expect 3 free, 0 reserved, 0 with volunteers, 9 delivered and 12 total.

## Release review

The baseline is de19ea3. Deploy only after independent approval. Review the stack change set for two additional JWT routes, their scoped invocation permissions and permission for the Lambda role to put new Bundles keys matching `field-bag-*`. No new tables or account changes are required. Package the entire backend including `intake.mjs`. Release the updated backend and routes before the frontend. Existing clients can still use the original 15 routes. Old Lambda code cannot enumerate field additions, so avoid a backend downgrade after intake begins.

Both POST /places and POST /stock enforce the coordinator group in Lambda. Field additions use the Relief table item with PK `CONFIG#PLACES`, SK `FIELD`. The operator-configured `ACTIVE` item is read separately and remains unchanged. The field catalog stores client operation IDs, subjects, timestamps and results. Each stock transaction conditionally replaces the prior catalog and inserts each new bundle only if absent. A repeated operation ID with the same actor and input returns its original result. If a response is uncertain, check inventory before re-entering an intake, especially after a reload, which creates a fresh operation ID.

The pilot bounds this single field catalog at 80 operations and 60 field bags, with 10 bags per intake. Move to paginated per-record storage before increasing these limits. Avoid private addresses and personal data. The map requests tiles from OpenStreetMap.

The client retains Cognito credentials in memory for the open tab. It renews near expiry and retries a rejected GET once. A rejected write requires a fresh human decision. A 403 leaves the workspace open. Interactive recovery requires popups and BroadcastChannel, and resumes only the same Cognito subject. A full reload discards unsaved in-memory forms. Before a field release exercise a real session past 15 minutes and test reauthentication on the intended phone.

## Follow-up for split allocations

Existing same-city whole bags from multiple hubs can already be selected together up to uncovered demand. For 30 from one hub and 10 from another, receive those distinct packages at their actual hubs. A future split must be a physical repack at the original hub. Require coordinator authorization, a versioned free parent with no mission or owner, and a unique operation ID. In one conditional transaction retire the parent, insert uniquely labelled children whose positive counts sum exactly to the parent, and record parentage, original receipt, hub, actor and timestamp. Exclude retired parents from all stock totals and reject old QR actions. Print and affix the new labels before making the children eligible. Reserve chosen children and request coverage together against current versions. Test competing split, reserve and claim operations, duplicate receipts, rollback and ledger conservation. No split or automatic reassignment is enabled here.
