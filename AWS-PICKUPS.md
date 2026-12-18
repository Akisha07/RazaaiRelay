# Volunteer pickups and coordinator missions

All AWS commands below are approval-gated. Never deploy automatically: backend
changes ship as a reviewed CloudFormation change set that an operator executes
by hand after inspecting every IAM and table change.

## Design and limits

The Sydney stack in pickups.yaml creates a regional API Gateway HTTP API, JWT
authorizer, eight routes, Lambda proxy integration, Node.js 24 Lambda, execution
role, scoped invoke permissions, seven-day log group, two on-demand DynamoDB
tables and an invite-only Cognito pool with a `coordinators` group, domain and
public OAuth client. No public SPA hosting is created.

The fixed catalog in backend/catalog.mjs has two fictional collection points and three
indivisible bundles (18 blankets). The Bundles DynamoDB table is the single
authoritative stock record for everything AWS-backed: taskId, pointId, blankets
and state are seeded together, every read compares the stored item against the
catalog and fails closed on mismatch, and mission commitments are counted from
the same items. The dashboard's 100-blanket scenario stays in React state as a
clearly labelled local demonstration; it is never added to the AWS inventory.
Pickup claims never edit shelter demand, plans or field assessments.

| Authenticated HTTP route | Behavior |
| --- | --- |
| GET /pickups | Returns collectionPoints with claimable blanket counts and pickups with taskId, bundleId, pointId, blankets, state, missionState, destination and mine. Open approved offers and personal assignments include assignmentId. Only the owner receives claimId when present. Only unclaimed approved assignments count as available. Unassigned inventory and draft reservations remain in the response but are hidden in the volunteer view. |
| POST /pickups/{taskId}/claim | Send JSON `{assignmentId}`. Returns the winning claimId with replay false, or the same claimId with replay true for that owner retrying the same offer. Unassigned inventory, a draft reservation, a different owner or PICKED_UP returns 409. |

### Coordinator role

Access tokens carry the `cognito:groups` claim. Membership of the `coordinators`
group is the only way to reach the mission routes; the Lambda reads the group
from the signed token, so a volunteer token gets 403 on every mission route and
frontend changes cannot grant the role. Identity always comes from the token,
never from a request body. The frontend holds no AWS credentials or privileged
tokens. Sign in again after changing group membership, because the group is
fixed when the access token is issued.

The app opens Operations after a successful GET /missions. Only a 403 followed
by a successful GET /pickups opens the volunteer workspace. The pickup reader
looks up each relevant approved mission once per request and shares its destination
only on open or personally owned pickups. Earlier claims without a mission have
no destination. Update Lambda before using the new UI so these destinations
are available. No table or permission changes are needed on a mission-enabled stack.

### Supply review

Find available supplies refreshes the inventory and compares subsets of the
three free, indivisible packages. The smallest total meeting the request wins.
Ties prefer fewer pickups, then ascending task IDs for repeatability. This is
a packing convention, not a relief priority rule. Nothing is reserved until
the coordinator creates a draft. If stock changes, review a fresh suggestion.

### Mission data model

| Table | Key | Contents |
| --- | --- | --- |
| razaai-pickups-*(Bundles) | bundleId | Physical bundle: taskId, pointId, blankets, state (AVAILABLE, CLAIMED, PICKED_UP, DELIVERED), optional owner, plus missionId and missionState (DRAFT, APPROVED) once committed. |
| razaai-missions-*(Missions) | missionId | Mission: destination, requirement, state (DRAFT, APPROVED, CANCELLED), the task list (taskId, bundleId, pointId, blankets), createdBy/at and approvedBy/at. |

A bundle carrying missionState DRAFT is reserved for a pending mission: it is
not claimable and cannot be committed elsewhere. missionState only ever moves
DRAFT to APPROVED, and only inside the approval transaction. The catalog
produces exactly three tasks, so a mission commits at most three bundles and
its transaction stays within one transaction's write budget.

| Authenticated HTTP route | Behavior |
| --- | --- |
| GET /missions | Coordinator only. Returns per-point inventory buckets (free, draft, approved, claimed, picked up — exclusive and summing to total), planning options for every catalog task, and every mission with per-task owner and progress counters. |
| POST /missions | Coordinator only. Body {destination, requirement, taskIds}. Validates the destination, a positive whole-number requirement, distinct known tasks, every bundle still AVAILABLE and uncommitted, and that the selected tasks cover the requirement. One transaction then writes the DRAFT mission and reserves every bundle. 201 created, 400 malformed or under-covered, 409 when stock moved. |
| POST /missions/{missionId}/approve | Coordinator only. Empty body. Re-reads every bundle, then one transaction moves the mission DRAFT to APPROVED and each bundle's missionState DRAFT to APPROVED. Re-approving is an idempotent 200 replay; approval never runs backwards and no revocation route exists. 404 unknown mission, 409 when a bundle no longer matches. |

Mission states are DRAFT, APPROVED, and CANCELLED. A coordinator can cancel an
unclaimed draft or approved mission using one conditional transaction, freeing
its bundles; any claimed or physically collected bundle blocks the whole cancellation.
The cancellation is retained as a historical mission record, with no current
commitment. Other mission edits and deliveries to beneficiaries are not supported.

### Request-linked missions (backend Phase 2)

The existing unlinked POST remains available. For a linked draft, first read
`GET /requests?siteId=delhi-kashmere-gate` as a coordinator. Use the open
request's ID and version in `POST /missions`, for example:

```json
{
  "requestId": "request-<uuid>",
  "siteId": "delhi-kashmere-gate",
  "expectedRequestVersion": 1,
  "taskIds": ["pick-001", "pick-002"]
}
```

Do not send a destination or calculated coverage. The server derives the label
from the persisted site. Optional `requirement` is the mission's positive minimum
target and defaults to the selected package total. The response includes
`requestId`, `siteId` and `missionCoverageQuantity`. This last field always
records the original physical contribution, even on a cancelled mission.

Draft creation adds the entire package sum to active coverage. Packages must
fit within uncovered demand. Eligible cancellation subtracts that same sum
once. Both changes increment the request version in the same transaction as
the mission and bundles. Approval, pickup claim, release and collection leave
the request unchanged. For 40 requested and 10 reserved, 40 are outstanding
and 30 are uncovered. Refresh requests and inventory after each write. On
409 or a lost response, inspect missions before reviewing another selection.
Retrying the original create with an old version cannot reserve again.

Only the owner of a collected package may report handoff. The transaction
checks mission state and destination, claim and assignment generations and
the bag label. It updates the physical state and writes the activity event.
For linked missions it also transfers the full bag quantity from active to
delivered coverage and increments the request version. Source collection
and optional arrival alone never reduce outstanding demand. Legacy named
destinations have no request credit. A report is not independent evidence of receipt.

Deployment requires the Phase 1 Relief table, request routes, RELIEF_TABLE
configuration and scoped UpdateItem permission on Relief. Upgrade all writers
before enabling linked creates. Older cancellation handlers cannot restore
coverage for linked missions.

All routes require a Bearer access token from this client with openid scope. API Gateway
checks issuer, audience/client ID, signature, time and scope. Lambda also checks
token_use and client_id, then uses sub from the authorized event, plus the
coordinator group for mission routes. Do not give volunteers
Lambda invocation, DynamoDB or other AWS permissions. Never expose this handler via a
function URL or a route without the JWT authorizer. The public client has no shared
secret. The SPA uses OAuth code + S256 PKCE and one-time state. Only the pending
verifier and state use session storage. The access token stays in memory for the page
lifetime and expires in 15 minutes. Sign in again after expiry or reload.

A new claim requires AVAILABLE, no owner, a nonempty string missionId and
missionState APPROVED on the bundle. Approval stores that phase atomically with
the mission. Each reservation gets a new assignmentId. For an approved legacy
bundle with no assignmentId attribute, the reviewed taskId and missionId identify
the original offer. The first claim stores that missionId as assignmentId and
issues a fresh claimId. Release removes claimId and rotates assignmentId even if
the mission stays the same. Existing claims without claimId remain protected and
read-only pending coordinator review. No migration or reset is required.
Conditional transaction cancellations return 409. Unknown, mixed, throttling,
permission and validation failures return 503. A single conditional claim update
checks task, point and count too. A failed condition triggers a strongly consistent
read for replay/conflict classification. No read-before-write lock or separate stock
counter is required. Different tasks can be claimed by the same volunteer. The original claim route stays conditional. Volunteer release returns only that
volunteer's uncollected claimed bundle to an approved mission's available list.
Collection confirmation changes CLAIMED to PICKED_UP; this is not proof of delivery.
Mission creation and approval each run as one DynamoDB transaction across the
mission record and every bundle, so two missions can never commit the same bundle
and a failed condition changes nothing. Reads are strongly consistent per item,
not a multi-item snapshot. Refresh after races.
Missing or inconsistent stock fails closed with 503. Unknown tasks return 404 and
missing or invalid identifiers return 400. After a timeout refresh the list.
Never attach new IDs to an old request. Stale actions and repeated releases
return 409 without changing inventory.

For rollout, pause pickup actions, update Lambda first, let old invocations drain,
then publish the matching frontend and reload open tabs. Old clients cannot
supply the required identifiers. Avoid overlapping old and new writers.


### Recovery operations added in this upgrade

| Authenticated HTTP route | Behavior |
| --- | --- |
| POST /missions/{missionId}/cancel | Coordinator only; atomically releases all still-unclaimed bundles from a draft or approved mission, and marks its mission record CANCELLED. Refuses to cancel if any selected stock was claimed or collected. |
| POST /pickups/{taskId}/release | Owner only. Send `{assignmentId, claimId, reason}` with UNAVAILABLE, DELAYED or OTHER. Returns an uncollected approved-mission pickup for reassignment. |
| POST /pickups/{taskId}/arrive | Optional owner report after collection. Send `{assignmentId, claimId, labelCode}`. Records arrival without changing custody. |
| POST /pickups/{taskId}/deliver | Same payload. Records Volunteer-reported handoff only from PICKED_UP. Returns 409 on duplicate or stale actions. Refresh History after uncertain responses. |
| POST /pickups/{taskId}/complete | Owner only. Send `{assignmentId, claimId}` to confirm collection at the source. Idempotent for that exact claim only; final beneficiary delivery is not verified. |

The coordinator sees a recovery alert when a released package needs a replacement volunteer.
These endpoints require CloudFormation route and scoped invoke-permission additions.
See `RECOVERY-UPGRADE.md` for tests, upgrade and demo instructions.

## Local verification without AWS

Run npm.cmd ci on a clean checkout, then npm.cmd test, npm.cmd run lint and
npm.cmd run build. For a second pass using the AWS SDK against an in-memory
DynamoDB-compatible server, use PowerShell and Node 24 or later.

```powershell
$tools = Join-Path $env:TEMP 'razaai-db-check'
npm.cmd install --prefix $tools --ignore-scripts --no-audit --no-fund @aws-sdk/client-dynamodb@3.1192.0 dynalite@4.0.0
$env:PICKUP_TEST_MODULES = $tools
node --test
Remove-Item Env:PICKUP_TEST_MODULES
```

Tests use mock Gateway identity contexts and local SDK requests signed with dummy
credentials to a loopback emulator. They do not validate Cognito, IAM, AWS networking
or the deployed Lambda runtime. There is no local bypass in the production handler.

dynalite 4.0.0 implements conditional expressions but not TransactWriteItems. In the
second pass the pickup tests and the non-transaction mission tests run against it
with real expression parsing, while mission create and approve tests fall back to
tests/fakeDynamo.mjs, an in-memory store with the same conditional and
all-or-nothing transaction semantics. The fixture probes for transaction support
and reports the fallback with a test diagnostic instead of failing.

## Deployment after approval only

Use AWS CLI v2, a short-lived operator session, a reviewed sandbox account and a
private deployment artifact bucket in ap-southeast-2 with public access blocked.
Use an existing bucket. Configure a small AWS Budget alert before testing.
Review account and region. Run each block from the repo root and stop on any error.
The package step uploads backend/ only. The runtime supplies AWS SDK v3.

```powershell
$region = 'ap-southeast-2'
$stack = 'razaai-pickups-demo'
$bucket = '<approved-private-sydney-bucket>'
$packaged = Join-Path $env:TEMP 'razaai-packaged.yaml'
aws sts get-caller-identity --region $region
aws cloudformation package --region $region --template-file pickups.yaml --s3-bucket $bucket --s3-prefix $stack --output-template-file $packaged
aws cloudformation validate-template --region $region --template-body "file://$packaged"
aws cloudformation deploy --region $region --stack-name $stack --template-file $packaged --capabilities CAPABILITY_IAM --no-execute-changeset
```

Inspect the returned change set ARN and all IAM permissions. Execute only the reviewed change set.

```powershell
$change = '<reviewed-change-set-arn>'
aws cloudformation describe-change-set --region $region --change-set-name $change
aws cloudformation execute-change-set --region $region --change-set-name $change
aws cloudformation wait stack-create-complete --region $region --stack-name $stack
$outputs = aws cloudformation describe-stacks --region $region --stack-name $stack --query 'Stacks[0].Outputs' --output json | ConvertFrom-Json
$cfg = @{}
foreach ($entry in $outputs) { $cfg[$entry.OutputKey] = $entry.OutputValue }
$cfg
```

### What the mission change set must contain

Review the change set for exactly these changes: a new razaai-missions-* DynamoDB
table, a `coordinators` UserPoolGroup, three new routes (GET /missions,
POST /missions, POST /missions/{missionId}/approve) with matching scoped Lambda
invoke permissions, GetItem/PutItem/UpdateItem/Scan on the missions table only,
two Lambda environment variables (MISSIONS_TABLE, COORDINATOR_GROUP), `content-type`
added to the CORS allow-headers for JSON mission bodies, and
MaxWriteRequestUnits raised from 5 to 20 on the bundles table so a four-item
transaction is not throttled by the on-demand cap. Nothing in the existing
bundles table is altered and no existing route changes. If the change set shows
anything else, stop and investigate.

After the update, grant the coordinator role to exactly the intended operator
user, then sign in again so the new access token carries the group claim. Leave
every other user group-less; those are volunteers. Group membership is never sent
to the browser.

```powershell
aws cognito-idp admin-add-user-to-group --region $region --user-pool-id $cfg.UserPoolId --username '<coordinator-username>' --group-name coordinators
```

For an existing stack use stack-update-complete instead. Seed only the displayed table
with the operator account. The seeder needs dynamodb:PutItem on that table.
Every insert has an attribute_not_exists condition, so reruns never reset claims.

```powershell
node scripts/seed.mjs $cfg.TableName
```

Use the Cognito console in Sydney, select UserPoolId from the outputs, and create two
distinct pilot users with usernames and temporary passwords. Share each password
privately with its tester. Complete first-login password changes in Cognito. Do not
put passwords or tokens in files, screenshots, terminal history or client config.

Set these three public values in the PowerShell session that starts Vite.

```powershell
$env:VITE_PICKUP_API = $cfg.ApiUrl
$env:VITE_PICKUP_LOGIN = $cfg.LoginUrl
$env:VITE_PICKUP_CLIENT = $cfg.ClientId
npm.cmd run dev -- --host localhost --port 5173 --strictPort
```

Use exactly http://localhost:5173/ and wait for the Cognito domain to become available.
The pilot restricts callback, logout and CORS to this origin. Use a separate tab for
local planning because redirect sign-in and sign-out reload the page and reset local
React state. Do not expose the dev server publicly.

## Live acceptance checks after deployment

1. From another shell, send GET /pickups and POST /pickups/pick-001/claim without
   authorization to the ApiUrl. Expect 401 or 403 on both. Stop if either succeeds.
2. Inspect existing stock first. Preserve all old claims. Use only free test
   bundles authorized for this check. If none remain, stop without resetting data.
   On fresh inventory Maple has 10 free blankets and Cedar has 8, with zero
   claimable at either point. A volunteer must get 403 on all mission routes.
3. For example, if pick-001 and pick-002 are free, confirm an unassigned claim
   returns 409. As coordinator create a draft for both with requirement 10.
   Verify 10 reserved at Maple, no claim button and 409 on a direct claim.
4. Approve the mission. Re-approval returns 200 with replay true. Refresh two
   volunteer profiles. Maple now has 10 claimable blankets. Unassigned Cedar
   inventory still contributes zero claimable blankets.
5. Race both volunteers on pick-001. Expect one 200 and one 409. Replay the
   winner's request and expect 200 with replay true. Refresh to confirm 4
   claimable blankets at Maple and coordinator progress of one claim out of two.
   Neither volunteer response should expose the other volunteer's subject.

## Cost and cleanup

API requests, Lambda execution, DynamoDB reads/writes and storage, Cognito active
users, logs and S3 artifacts may incur charges. The API targets three requests per
second with burst six. DynamoDB targets 20 read and 20 write units per second
across both tables, including the raised bundles-table write cap for mission
transactions. These are throttling targets, not hard billing limits. Even an authenticated internet
endpoint can receive unwanted traffic. Monitor usage, errors and throttling.
Before a public rollout review MFA, offboarding, abuse controls, monitoring, backup,
retention policy, HTTPS hosting and approved callback origins. No production data
should enter this disposable stack.

With explicit cleanup approval, delete the demo stack only after confirming its name,
account and region. This destroys both tables, the user pool with the coordinators
group, logs and all claims and missions.

```powershell
aws cloudformation delete-stack --region $region --stack-name $stack
aws cloudformation wait stack-delete-complete --region $region --stack-name $stack
```

Review and remove only this stack's S3 artifacts including versions separately.
The existing bucket is outside CloudFormation.

AWS references for [JWT authorization](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-jwt-authorizer.html),
[PKCE](https://docs.aws.amazon.com/cognito/latest/developerguide/authorization-endpoint.html),
[conditional updates](https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_UpdateItem.html),
[package](https://docs.aws.amazon.com/cli/latest/reference/cloudformation/package.html)
and [on-demand limits](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/on-demand-capacity-mode-max-throughput.html).
