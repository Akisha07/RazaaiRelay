# Mumbai field demonstration · December 19, 2026

**User-reported result** — On December 19 the operator completed a physical Mumbai logistics simulation on Amplify Job 7 (`9a41ef5`). Coordinator-created locations, stock intake, assignment, physical QR collection, GPS-supported arrival, the temporary arrival receipt and volunteer-reported handoff worked with real AWS transactions. No NGO partnership or independent receipt verification is claimed.

**Repeat-run safety** — The December 18 checks and optional CLI procedure below are historical preparation notes. They do not describe the exact locations, bag IDs or account flows used on December 19. No live changes have been approved by this checklist. Use fictional counts, a labelled prop and consenting teammates. Do not film recipients, private addresses, passwords, browser storage, auth headers or account IDs.

**Evidence key** — VERIFIED means a read-only production check on December 18. LOCALLY TESTED ONLY means the CLI, application logic or Lambda was exercised with simulated data. UNVERIFIED IN PRODUCTION means an operator must still check the device or real AWS result. Recheck current records before each run. Use `main` at `ae2644b` (Amplify Job 11).

## Repeat the demo using the app

Use existing approved demo locations and stock where possible. With explicit permission for new records, open Sites → Setup · Locations and stock. Add the collection point and relief site, then Receive stock → Record bags. Open the destination to create a blanket request. Check All sites if the location is absent from Featured. Continue at step 6 with the actual bag code and quantity. Skip CLI provisioning.

## Optional CLI rehearsal for a separate, empty configuration

### 1. Check prerequisites · 0–10 min

- [ ] Open [the public app](https://prod.d1p4zfaxkbdasf.amplifyapp.com/). Confirm the intended workspace and sign-in. The current template defines 18 JWT-protected HTTP routes.
- [ ] Use a coordinator on the laptop and a volunteer on the phone in separate sessions. The normal journey needs only these two accounts. A genuine conflict requires a second distinct volunteer identity. Two tabs signed into the same volunteer test replay instead.
- [ ] Refresh Sites → Mumbai, Supplies → Mumbai and Missions. Check current demand, commitments and free bags. The quantities and codes below are examples. Leave unrelated records untouched.
- [ ] Recheck the Relief table for PK `CONFIG#PLACES`, SK `ACTIVE`. The CLI supports only one active configuration. If occupied, stop and inspect. A different bag code cannot create a second active configuration. Never delete or overwrite the first.

### 2. Select two nearby points · 10–20 min · UNVERIFIED IN PRODUCTION

- [ ] Use two permitted, public and recognisable landmarks within walking distance. The first is the pickup hub and the second the final handoff. Worli can serve as an initial **simulated** assignment without travel there.
- [ ] Drop a pin on the public landmark in Google Maps. Copy latitude then longitude as decimal degrees. Use approximate public pins, preferably rounded to three decimals, never a home or exact vulnerable-person location. Check both pins on foot and on a second device. The script stores at most four decimals. Its bounding box is 18.8–19.4 north and 72.7–73.15 east. Do not override it.
- [ ] Use distinct fictional labels, 2–60 characters, with simple English letters and spaces. Avoid organisation names, private addresses, existing sites and codes. IDs use lowercase slugs truncated to 40 characters. Confirm labels and pins were not swapped.

### 3. Generate the exact proposal · 20–30 min · LOCALLY TESTED ONLY

Run in PowerShell from the repository root. These commands generate a **local file only**. M6F is an example unique bag name. Use six blankets only if the demo bag represents six. The request must accommodate the whole bag.

```powershell
$hub = Read-Host 'Fictional pickup landmark label'
$hubLat = Read-Host 'Pickup latitude'
$hubLon = Read-Host 'Pickup longitude'
$site = Read-Host 'Fictional handoff landmark label'
$siteLat = Read-Host 'Handoff latitude'
$siteLon = Read-Host 'Handoff longitude'
$anchor = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ss.fffZ')
$file = Join-Path $env:TEMP 'mumbai-demo-manifest.json'
node scripts/configure-mumbai-demo.mjs --dry-run --hub-name "$hub" --hub-lat $hubLat --hub-lon $hubLon --site-name "$site" --site-lat $siteLat --site-lon $siteLon --bag-code M6F --blankets 6 --request-qty 6 --anchor $anchor --out "$file"
if ($LASTEXITCODE -ne 0) { throw 'Stop. Do not use an older manifest.' }
Get-Content -LiteralPath $file -Raw -Encoding UTF8
```

- [ ] Supply all six location values. Explicitly include `--request-qty 6`. Omitting it produces only three writes and no request or observation. The deadline is anchor + 24 hours. Check it covers filming. If necessary generate a new file closer to the demo, before approval. Never future-date an observation to extend the deadline.
- [ ] Save the CLI's full SHA-256 digest of the parsed plan. A file hash of pretty-printed JSON differs. Reuse the exact file. Any change requires fresh review. Do not use the repository-wide seed or publish this location file.

### 4. Review every write · 30–40 min · LOCALLY TESTED ONLY

Review `region`, `stack`, both table names, `config`, `writes` and the printed digest together. The intended stack is `razaai-pickups-demo` in `ap-southeast-2`. Compare table names with stack outputs TableName and ReliefTableName. For the example, let S be the generated site ID and C be `mumbai-field-M6F-<S>`. Expect one transaction of exactly seven conditional Put operations.

| Table | Key | Expected contents |
|---|---|---|
| Relief | CONFIG#PLACES / ACTIVE | One site, one hub, one linked task, both coordinates and config digest |
| Bundles | demo26-bag-M6F | demo26-pick-M6F, hub ID, Mumbai, 6, AVAILABLE, no mission or owner |
| Relief | SITE#S / REQUEST#ACTIVE | request-C, OPEN, version 1, demand 6, active 0, delivered 0, deadline |
| Relief | CREATE_REQUEST#C / RESULT | Creation result for that request |
| Relief | SITE#S / FIELD#HEAD | Latest C, sequence 1, unverified |
| Relief | SITE#S / LOG#C-observe | Fictional outdoor count 6, ages unknown |
| Relief | DEMO#mumbai-field-M6F / APPLIED | Config replay marker |

S and C denote substitutions, not literal suffixes. Confirm every Put uses attribute_not_exists on PK or bundleId. Reject updates, deletes, extra records or unexpected tables. Collection point metadata lives in the shared configuration and bag record. No separate hub table or mission is created.

### 5. Approval gate · 40–50 min · UNVERIFIED IN PRODUCTION

**STOP unless the operator has explicitly approved this exact file, digest, account, region and seven writes.** This is a separate decision from approving a mission. The following is the future write command, never part of preflight.

```powershell
aws sts get-caller-identity
$approved = Read-Host 'Paste separately approved full plan digest'
node scripts/configure-mumbai-demo.mjs --apply-approved $approved --out "$file"
```

Check the intended account before executing the Node command. Do not combine modes. The CLI compares the approved digest and stack outputs. A condition failure rolls back the transaction. On timeout or replay inspect the actual records first. The marker covers the places and bag configuration, not changed request details. A replay does not refresh counts or deadlines. Never remove a marker. Refresh both workspaces and confirm Mumbai free stock rose by six, the custom site appears and the request is open. If missing, stop and check configuration and reads. Do not seed again.

### 6. Choose a filming path and print · 50–60 min · LOCALLY TESTED ONLY

Proceed with live operations only when separately authorised. If awaiting approval, rehearse with `node scripts/drift-demo.mjs` instead. This uses the Delhi fixture and cannot provide a live phone label.

- [ ] Volunteer → Report → Existing relief site includes coordinator-created destinations. Refresh if needed. For a new proposal, wait for coordinator approval before treating it as a destination.
- [ ] **Direct path** — Sites → Mumbai → custom destination → Open site detail. Check any pending report in Field reports → Review report. Enter a reason and select Approve for planning only after checking the scenario. Create or update the blanket request separately. In Plan a mission manually check M6F alone. Confirm six selected and zero remaining. Create draft mission, check Missions, then Approve mission. Do not run the revision path on this same bag afterwards.
- [ ] **Revision path for the video** — Start instead at Worli if its nine-blanket request is still fully uncovered. Select M6F alone, leaving three uncovered. Create the draft and approve. Do not claim yet. No manual DynamoDB edits are needed.
- [ ] Missions → Package labels → Print labels. Select only the intended bag in print preview or cut it out. Keep the FICTIONAL DEMO marking and a clear white QR border. Check the phone previews the production address with `#bundle=` followed by the actual bundle ID on the label. The short code alone is not the bundle ID. Save that URL and a spare label. Avoid localhost labels, glare and folds.

## Field sequence

### 7. Sign in and optionally preview the label

- [ ] Claim pickup works remotely without a scan. To preview a label before collection, use Android Camera/Lens or iPhone Camera and tap the URL banner. Open the complete URL in Chrome or Safari before sign-in. Keep the same tab through Cognito. The client saves the bundle hint with PKCE state and verifier. Confirm the bag, quantity and current destination after returning.
- [ ] Reload may require another login because the access token is held in memory. A full bundle fragment survives a normal reload. Reopen the permanent bag QR after reassignment and confirm its current destination.
- [ ] If the camera strips the fragment, paste the full saved URL. If the in-app browser loses state, start again in the normal browser. Refresh pickups before trusting an already open tab. Check both Google Maps links against the intended pins. They open coordinate searches, not guaranteed walking routes. Use prechecked offline pins if needed.

The operator reported successful in-app QR collection and GPS arrival. Treat the optional reassignment scenario below as a separate test.

### 8. Optional revision before any claim · LOCALLY TESTED ONLY

- [ ] Film the approved Worli destination on the original QR. Submit a newer fictional observation of three at Worli via Volunteer → Report or coordinator Site Detail. Save field report. The coordinator opens Field reports → Refresh reports → Review report, checks the count, enters a decision reason and selects Approve for planning.
- [ ] Open the site and review **4. Update blanket request**. Request 9 → 3, current active coverage 6 → 0, exactly one whole unclaimed M6F mission released. Stop if a different mission would be cancelled or any bag is locked. Only after review, choose **Update blanket request & cancel 1 unclaimed mission**. If the save succeeds but refresh fails, refresh records without submitting again.
- [ ] The count revision and release are atomic. Rebooking is separate. If the three-blanket M3D is free, reserve and approve it for Worli to cover the remaining three. Otherwise show the gap honestly. Open the custom site, check its count and create and approve a separate six-blanket M6F mission as in the direct path.
- [ ] Reopen the **same** QR. Confirm the new destination. Update the printed destination and retain the QR. The client supplies the mission hash automatically.

### 9. Claim and carry · Physical journey reported successful, live race unverified

- [ ] With two distinct volunteer accounts, open the same available task on both before claiming. Let the designated carrier claim first. Then try from the second still-open list. Expect a conflict and refresh, or an already-held status. Do not collect under the wrong account. With one volunteer, show the labelled local concurrency test instead.
- [ ] The winning volunteer checks the bag and point, taps Claim pickup once if not already claimed, chooses **Scan bag QR** in the updated app, checks the match and confirms collection after taking the prop. If the camera fails, explicitly enter the printed bag ID. Check that Collected by volunteers increased by the quantity collected. Collection is not delivery. A claim can be released before collection only. Never attempt to reroute collected bags.
- [ ] At the final public landmark, select **Verify arrival at destination**. Review distance and accuracy. If accepted, the five-minute QR is read-only. If unavailable or rejected, use **Report arrival manually**. Check that custody stays with the volunteer. After the simulated transfer select **Report handoff completed → Confirm handoff** once. Check History and coordinator mission details. No receiver verification is implied.

### 10. Verify persistence · UNVERIFIED IN PRODUCTION

- [ ] From the other device refresh Missions, Supplies → Mumbai, the destination request and Activity. Expect M6F completed, six delivered, active coverage zero and zero uncovered on the new six-count request. Team total remains 42 if nothing else changed after adding six to the baseline 36.
- [ ] In the AWS console select Sydney → DynamoDB → Explore table items. Read the bag by bundleId, the mission by missionId and the Relief partition by PK. Confirm the bag state DELIVERED, destination, deliveredAt, correct owner and LOG# activity. Verify the request’s active coverage dropped and reported distributions rose by the same bag quantity. The parent mission can remain APPROVED while its UI shows Completed. Do not edit items. Show only non-sensitive projected fields on film.
- [ ] Weak signal or uncertain save? Stop, keep custody, restore connectivity and refresh before deciding what happened. Do not repeat a write blindly. No offline sync exists. Carry a power bank, saved route, spare label and consented backup footage. If live access fails, explicitly label the local rehearsal. Never stage a successful AWS response.
