# Volunteer pickup pilot

Local implementation only. No stack has been deployed or tested against AWS.
Keep all AWS commands below behind explicit deployment approval.

## Design and limits

The Sydney stack in pickups.yaml creates a regional API Gateway HTTP API, JWT authorizer,
two routes, Lambda proxy integration, Node.js 24 Lambda, execution role, scoped invoke
permissions, seven-day log group, on-demand DynamoDB table and invite-only Cognito pool,
domain and public OAuth client. No public SPA hosting is created.

The fixed catalog in backend/catalog.mjs has two fictional collection points and three
indivisible bundles (18 blankets). These are independent of the dashboard's local 100.
Each task owns exactly one bundle. The DynamoDB partition key is bundleId. taskId,
pointId, blankets and state are seeded together. Do not remap IDs on a populated table.
Pickup claims never edit shelter demand, plans or field assessments.

| Authenticated HTTP route | Behavior |
| --- | --- |
| GET /pickups | Returns collectionPoints with available blanket counts and pickups with taskId, bundleId, pointId, blankets, state and mine. |
| POST /pickups/{taskId}/claim | Empty body. Returns 200 with replay false for the winner or true for that same user's retry. A different owner or PICKED_UP returns 409. |

Both require a Bearer access token from this client with openid scope. API Gateway
checks issuer, audience/client ID, signature, time and scope. Lambda also checks
token_use and client_id, then uses sub from the authorized event. Do not give volunteers
Lambda invocation, DynamoDB or other AWS permissions. Never expose this handler via a
function URL or a route without the JWT authorizer. The public client has no shared
secret. The SPA uses OAuth code + S256 PKCE and one-time state. Only the pending
verifier and state use session storage. The access token stays in memory for the page
lifetime and expires in 15 minutes. Sign in again after expiry or reload.

Only AVAILABLE without an owner can transition to CLAIMED. A single conditional update
checks task, point and count too. A failed condition triggers a strongly consistent
read for replay/conflict classification. No read-before-write lock or separate stock
counter is required. Different tasks can be claimed by the same volunteer. No release,
handover or pickup-completion route exists. PICKED_UP is protected if already present.
Reads are strongly consistent per item, not a multi-item snapshot. Refresh after races.
Missing or inconsistent stock fails closed with 503. Unknown tasks return 404 and
nonempty claim bodies return 400. After a timeout, retry the same task with the same
account. Never infer failure from a lost response.

## Local verification without AWS

Run npm.cmd ci on a clean checkout, then npm.cmd test, npm.cmd run lint and
npm.cmd run build. For a second pass using the AWS SDK against an in-memory
DynamoDB-compatible server, use PowerShell and Node 24 or later.

```powershell
$tools = Join-Path $env:TEMP 'razaai-db-check'
npm.cmd install --prefix $tools --ignore-scripts --no-audit --no-fund @aws-sdk/client-dynamodb@3.1192.0 dynalite@4.0.0
$env:PICKUP_TEST_MODULES = $tools
node --test tests/pickups.test.js
Remove-Item Env:PICKUP_TEST_MODULES
```

Tests use mock Gateway identity contexts and local SDK requests signed with dummy
credentials to a loopback emulator. They do not validate Cognito, IAM, AWS networking
or the deployed Lambda runtime. There is no local bypass in the production handler.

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
2. Use two isolated browser profiles signed in as different invited volunteers.
   Open Volunteer pickups in both before either claims. Verify 10 available at
   Maple Community Hall and 8 at Cedar Depot on a new table.
3. Claim bundle-001 in both profiles without refreshing the second. Check the Network
   panel for one 200 and one 409. Refresh both. Maple has 4 left, Cedar still has 8.
   Only the winner sees Claimed by you. Neither response exposes the other subject.
4. In the winner's browser use the Network panel's resend request feature on the
   original POST while the token is valid. Expect 200 and replay true. Refresh and
   confirm Maple stays at 4. Do not export the authenticated request.
5. Rerun the seed command and refresh. The claim must persist. Check that the
   dashboard's Plan-Drift Guard still revises 40/30/30 to 20/40/40 locally.

## Cost and cleanup

API requests, Lambda execution, DynamoDB reads/writes and storage, Cognito active
users, logs and S3 artifacts may incur charges. The API targets three requests per
second with burst six. DynamoDB targets 20 read and five write units per second.
These are throttling targets, not hard billing limits. Even an authenticated internet
endpoint can receive unwanted traffic. Monitor usage, errors and throttling.
Before a public rollout review MFA, offboarding, abuse controls, monitoring, backup,
retention policy, HTTPS hosting and approved callback origins. No production data
should enter this disposable stack.

With explicit cleanup approval, delete the demo stack only after confirming its name,
account and region. This destroys the table, user pool, logs and all claims.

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
