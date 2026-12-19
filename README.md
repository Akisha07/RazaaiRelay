# RazaaiRelay

RazaaiRelay helps small relief teams revise blanket allocations when field counts change while protecting every bag a volunteer has already claimed or collected.

**AWS Winter Hacks 2026 · Blanket Run** · [Hosted application](https://prod.d1p4zfaxkbdasf.amplifyapp.com/) · [Field runbook](DEMO_RUNBOOK.md) · [Video storyboard](DEMO_VIDEO_SCRIPT.md)

> **Fictional demonstration.** The signed-in workspace stores pilot records on AWS. Sites, reports, inventory and handoffs are simulations. There is no live NGO partnership or independently verified beneficiary receipt. Use the isolated rehearsal below to evaluate the workflow without an AWS account.

## Why a change of plan matters

A volunteer group may reserve bags in the afternoon and receive a smaller headcount just before dispatch. Subtracting six from a spreadsheet says nothing about who is carrying those six blankets. RazaaiRelay separates three decisions — what was reported, what a coordinator approved and what happened to each physical bag.

### Plan-Drift Guard

1. A field report records unmet need, optional age breakdown and exposure. Verification and freshness are separate. Age groups are subsets of the count.
2. The coordinator compares the latest evidence with outstanding demand. The application explains which missions are locked and which whole bags could be released.
3. On approval, DynamoDB conditionally updates the request, cancels eligible whole missions, releases their bags and records activity together. A competing claim or stale revision prevents a conflicting adjustment.
4. A replacement mission requires its own reservation and approval. A claim locks the whole original mission, including any unclaimed sibling bags. Collected stock cannot be released by the volunteer.
5. Scan the permanent `#bundle=` QR at collection or explicitly enter the printed bag ID. Review the current assignment and confirm collection. Record arrival before separately reporting handoff.

For example, a six-blanket mission for Worli can be released when verified demand falls from nine to three, provided the mission remains unclaimed. A coordinator can then reserve a three-blanket bag for Worli and separately assign the six-blanket bag to another Mumbai site.

## What works

| Workspace | Capabilities |
|---|---|
| Sites | Delhi and Mumbai requests, evidence history, freshness, exposure, overnight estimates and site-level planning |
| Supplies | Team, regional and historical views, collection points, available bags and volunteer-reported delivery history |
| Missions | Draft reservation, approval, eligible cancellation, bag labels, custody status and deadlines |
| Volunteer | Field reports, pickup claims, release before collection, collection, problem reporting, location-supported or manual arrival, handoff and history |
| Sahaya | Your RazaaiRelay Guide (`src/AskRelay.jsx`) for English, हिंदी and Hinglish workflow navigation (`Guided help · No AI calls`; steps and workspace links only) |

Stock is counted once. **Free** is unassigned. **Reserved** includes drafts, open pickups and uncollected claims. **With volunteers** begins at physical collection. **Delivered** means the volunteer reported a handoff. Delivery transfers quantity from active coverage to delivered quantity in the same transaction as the bag and history update. Arrival alone never changes stock.

## Architecture

```text
React + Vite on Amplify Hosting
  ├── Cognito Hosted UI · authorization code + PKCE
  ├── API Gateway HTTP API · JWT authorizer
  │     └── Lambda · role checks, validation and custody rules
  │           └── DynamoDB · Bundles, Missions and Relief
  └── Open-Meteo forecasts and Leaflet / OpenStreetMap tiles
```

The pilot runs in Sydney (`ap-southeast-2`). Amplify serves the static client over HTTPS. Cognito provides account identity and coordinator group membership. API Gateway authenticates requests before Lambda handles them. Lambda applies coordinator permissions and ownership checks. DynamoDB conditional writes resolve competing claims, and transactions keep inventory, coverage and activity consistent. IAM limits backend access. CloudWatch receives operational logs. [CloudFormation](pickups.yaml) defines the backend infrastructure.

The [Lambda handler](backend/service.mjs) exposes protected operations under `/requests`, `/field`, `/missions` and `/pickups`. The browser does not need AWS credentials. The app uses explicit site coordinates or labelled city forecast fallbacks. Proximity is approximate straight-line distance. Weather can break priority ties and never creates blanket demand.

## Run locally

Use Node.js 24 LTS or a compatible newer release and npm. On Windows PowerShell, use `npm.cmd` if script execution is restricted.

```sh
npm ci
node scripts/drift-demo.mjs
```

The new collection and arrival controls require both the updated Lambda package (including `arrival.mjs`) and the updated HTTPS frontend. Publish Lambda first and refresh open tabs. No new API routes, tables or data migration are required. Earlier regional clients must refresh to collect. The eight-character mission hash remains an automatic consistency check. Older code-only arrival submissions count as manual reports. Unlocated legacy pilot clients retain their earlier collection and delivery protocol.

**Arrival evidence** — One foreground position request sends a reading to Lambda. The server uses the assigned site and accepts great-circle distance plus reported accuracy up to 150 m by default (optional Lambda setting `ARRIVAL_RADIUS_METRES`). Readings must be from collection onward, at most 60 seconds old and no more than five seconds ahead. The app stores the result without raw phone coordinates. A phone can provide inaccurate or spoofed readings. Use manual reporting if a pin, permission or reliable reading is unavailable. The random owner-visible receipt is displayed for up to five minutes during custody. No endpoint redeems it. Only the volunteer reports the handoff.

Open [the loopback rehearsal](http://127.0.0.1:5186/). The local server runs the real handler with in-memory DynamoDB and simulated roles. Its role links exist only in the rehearsal. The fixture starts with ten blankets assigned to Kashmere Gate. Follow the [local scenario](PLAN-DRIFT.md) to report four, verify the change, release the eligible mission, rebook four and move six to Sarita Vihar. Restarting this process clears only the in-memory fixture. A loopback QR will not open the laptop application on another phone.

For the normal frontend, stop the rehearsal or use another terminal and run `npm run dev -- --port 5173 --strictPort`. Open [localhost](http://localhost:5173/) and choose the offline demo for browser-only sample data. It is separate from shared stock.

### Optional connected development

Use only an authorised environment. The four public client settings below belong in an ignored `.env.development.local`. Restart Vite after changing them. Register the exact callback and logout URL and allow the frontend origin on the API. Do not use real credentials for local rehearsal.

```ini
VITE_PICKUP_API=https://<api-id>.execute-api.ap-southeast-2.amazonaws.com
VITE_PICKUP_LOGIN=https://<domain>.auth.ap-southeast-2.amazoncognito.com
VITE_PICKUP_CLIENT=<public-cognito-app-client-id>
VITE_PICKUP_REDIRECT=http://localhost:5173/
```

Vite embeds `VITE_*` values in browser assets. Never put a secret, password, access key or session token there. The tracked production settings identify the public pilot. A production build can reach real team records. No deployment or database provisioning is required to run the tests.

## Test and verify

```sh
npm test
npm run lint
npm run build
node --test tests/physicalQr.test.js
```

- **Locally tested** — allocation and revision, competing claims, replay protection, rollback, custody, configured Mumbai locations, map URLs, QR restoration with mocked OAuth, retired mission codes and handoff accounting.
- **Production checks on December 18, 2026** — public site reachable, Amplify job 4 successful, 15 JWT-protected API routes and existing Mumbai stock inspected read-only.
- **User-reported physical test · December 19, 2026** — The operator completed the Mumbai run on `9a41ef5` (Amplify Job 7, 17 protected routes). They created a hub and relief site, received simulated stock, assigned a mission, scanned the physical QR at collection, recorded GPS-supported arrival, viewed the temporary receipt and reported handoff. This used real coordinates and AWS transactions for a fictional scenario.
- The local tests above use simulated identities and data. Separate device checks such as a live two-volunteer claim race and camera-to-Cognito return are outside the reported result. See the [runbook](DEMO_RUNBOOK.md).

## Pilot limits

The authenticated pilot uses a shared team dataset. City filters are presentation controls, with same-city constraints on regional assignments. It has no production-grade multi-organisation isolation, independent receipt verification, offline write queue or GPS tracking. A browser reload may require sign-in again. Always refresh after an uncertain write. The Mumbai provisioning utility supports a single insert-only configuration slot. Do not run it on shared infrastructure without review and approval.

## Credits and development disclosure

- [React](https://react.dev/), [Vite](https://vite.dev/) and [qrcode.react](https://github.com/zpao/qrcode.react) provide the web UI, tooling and QR rendering. [jsQR](https://github.com/cozmo/jsQR) decodes camera frames locally.
- [Leaflet](https://leafletjs.com/) renders interactive maps. Map data and tiles © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). Google Maps links open coordinate searches.
- [Open-Meteo](https://open-meteo.com/) supplies forecast model estimates. They are not street-level measurements or medical predictions.
- **AI-assisted development** — OpenAI ChatGPT/Codex assisted with implementation, debugging, tests, rehearsal and documentation. Google Antigravity assisted with frontend structure and UI revisions. The application's allocation and custody decisions use explicit rules and coordinator approval. No generative model makes dispatch decisions.

Include this tool disclosure in the competition writeup as required by the [Winter Hacks rules](https://www.wemakedevs.org/aws/winter/rules).
