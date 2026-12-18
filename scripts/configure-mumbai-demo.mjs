import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { COLLECTION_POINT_DATA, PLACES_CONFIG_KEY, normalizeConfiguredPlaces, RELIEF_SITE_DATA, regionalTasks } from '../backend/places.mjs'
import { activeRequestKey } from '../backend/requests.mjs'
import { digest, region, stack, tables } from './demo-data.mjs'

const SEEDED_SITE_IDS = new Set(RELIEF_SITE_DATA.map(([id]) => id))
const SEEDED_POINT_IDS = new Set(COLLECTION_POINT_DATA.map(([id]) => id))
const SEEDED_TASK_IDS = new Set(regionalTasks.map(t => t.taskId))
const SEEDED_BUNDLE_IDS = new Set(regionalTasks.map(t => t.bundleId))

const FORBIDDEN_ORG = /(foundation|trust|society|charity|ngo|organisation|organization|donor)/i
const FORBIDDEN_ADDRESS = /\b(flat|apt|apartment|bhk|floor|wing|bungalow|villa|door\s*no|house\s*no)\b/i

const S = value => ({ S: value })
const N = value => ({ N: String(value) })

function slugify(name, prefix) {
  const clean = String(name ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  if (!clean) throw new Error(`Invalid ${prefix} name.`)
  return `${prefix}-${clean}`
}

function validateLabel(label, kind) {
  const trimmed = String(label ?? '').trim()
  if (trimmed.length < 2 || trimmed.length > 60) {
    throw new Error(`${kind} name must be 2 to 60 characters.`)
  }
  if (FORBIDDEN_ORG.test(trimmed)) {
    throw new Error(`${kind} name must remain fictional and must not name an NGO or charity.`)
  }
  if (FORBIDDEN_ADDRESS.test(trimmed)) {
    throw new Error(`${kind} name must use an area/landmark label, never a private street or apartment address.`)
  }
  return trimmed
}

function validateCoords(latInput, lonInput, kind, allowOutsideMumbai = false) {
  const latitude = Number(latInput)
  const longitude = Number(lonInput)
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    throw new Error(`Provide valid numeric coordinates for ${kind}.`)
  }
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    throw new Error(`Coordinates for ${kind} are out of range.`)
  }
  if (!allowOutsideMumbai && (latitude < 18.8 || latitude > 19.4 || longitude < 72.7 || longitude > 73.15)) {
    throw new Error(`${kind} coordinates (${latitude}, ${longitude}) lie outside the Mumbai bounding box. Pass --allow-any-coords to override.`)
  }
  return {
    latitude: Math.round(latitude * 10000) / 10000,
    longitude: Math.round(longitude * 10000) / 10000,
  }
}

export function buildMumbaiConfigPlan({
  hubName,
  hubLat,
  hubLon,
  siteName,
  siteLat,
  siteLon,
  blankets = 6,
  bagCode = 'M6F',
  requestQty = null,
  anchor = new Date().toISOString(),
  allowAnyCoords = false,
} = {}) {
  const cleanHub = validateLabel(hubName, 'Collection hub')
  const cleanSite = validateLabel(siteName, 'Relief destination')
  const hubCoords = validateCoords(hubLat, hubLon, 'Collection hub', allowAnyCoords)
  const siteCoords = validateCoords(siteLat, siteLon, 'Relief destination', allowAnyCoords)

  const qty = Number(blankets)
  if (!Number.isSafeInteger(qty) || qty < 1 || qty > 100000) {
    throw new Error('Blankets must be a whole number between 1 and 100,000.')
  }
  const code = String(bagCode).trim().toUpperCase()
  if (!/^[A-Z0-9]{2,8}$/.test(code)) {
    throw new Error('Bag code must be 2 to 8 uppercase letters/digits.')
  }

  const hubId = slugify(cleanHub, 'mumbai') + '-hub'
  const siteId = slugify(cleanSite, 'mumbai')
  if (hubId === siteId) {
    throw new Error('Collection hub and relief destination must have distinct IDs.')
  }
  if (SEEDED_POINT_IDS.has(hubId)) {
    throw new Error(`Collection hub ID "${hubId}" collides with a seeded Mumbai collection point.`)
  }
  if (SEEDED_SITE_IDS.has(siteId)) {
    throw new Error(`Site ID "${siteId}" collides with a seeded Mumbai site (${siteId}). Choose another destination name.`)
  }

  const point = {
    id: hubId,
    area: cleanHub,
    cityId: 'mumbai',
    latitude: hubCoords.latitude,
    longitude: hubCoords.longitude,
    name: `DEMO · ${cleanHub}, Mumbai`,
    demo: true,
  }
  const site = {
    id: siteId,
    areaName: cleanSite,
    cityId: 'mumbai',
    cityName: 'Mumbai',
    latitude: siteCoords.latitude,
    longitude: siteCoords.longitude,
    name: `DEMO · ${cleanSite} (fictional)`,
    demo: true,
  }
  const task = {
    taskId: `demo26-pick-${code}`,
    bundleId: `demo26-bag-${code}`,
    code,
    blankets: qty,
    pointId: point.id,
    cityId: 'mumbai',
    demo: true,
  }
  if (['M6K', 'M4P', 'C8T'].includes(code)) throw new Error('Bag code already identifies a historical bag.')
  if (SEEDED_TASK_IDS.has(task.taskId) || SEEDED_BUNDLE_IDS.has(task.bundleId)) {
    throw new Error(`Bag code "${code}" collides with existing seeded regional inventory (${task.bundleId}).`)
  }

  let requestWrites = []
  if (requestQty !== null && requestQty !== undefined && requestQty !== '') {
    const reqNum = Number(requestQty)
    if (!Number.isSafeInteger(reqNum) || reqNum < 1 || reqNum > 100000) {
      throw new Error('Request quantity must be a whole number between 1 and 100,000.')
    }
    const nowMs = Date.parse(anchor)
    if (!Number.isFinite(nowMs)) throw new Error('Supply a valid ISO anchor timestamp.')
    const client = `mumbai-field-${code}-${siteId}`.slice(0, 120)
    const requestId = 'request-' + client
    const key = activeRequestKey(siteId)
    const common = { requestId: S(requestId), siteId: S(siteId), requestedQuantity: N(reqNum), createdBy: S('DEMO coordinator') }
    const summary = { peopleLacking: reqNum, exposure: 'Outdoors', reportedAt: nowMs, demo: true }
    const report = {
      ...summary,
      siteId,
      sequence: 1,
      id: client,
      reportedBy: 'DEMO reporter',
      reporterRole: 'DEMO reporter',
      ageBands: { unknown: true },
      verification: 'Unverified',
      notes: 'DEMO · Fictional Mumbai field demonstration count.',
    }
    requestWrites = [
      {
        Put: {
          TableName: tables.ReliefTableName,
          Item: {
            ...key,
            ...common,
            cityId: S('mumbai'),
            latitude: N(site.latitude),
            longitude: N(site.longitude),
            demo: { BOOL: true },
            label: S(site.name),
            createdAt: S(new Date(nowMs).toISOString()),
            clientRequestId: S(client),
            activeCoverageQuantity: N(0),
            deliveredQuantity: N(0),
            deliverBy: S(new Date(nowMs + 24 * 3600000).toISOString()),
            status: S('OPEN'),
            evidenceStatus: S('DEMO'),
            version: N(1),
          },
          ConditionExpression: 'attribute_not_exists(PK)',
        },
      },
      {
        Put: {
          TableName: tables.ReliefTableName,
          Item: { PK: S('CREATE_REQUEST#' + client), SK: S('RESULT'), ...common },
          ConditionExpression: 'attribute_not_exists(PK)',
        },
      },
      {
        Put: {
          TableName: tables.ReliefTableName,
          Item: {
            ...key,
            SK: S('FIELD#HEAD'),
            revision: S(client),
            data: S(JSON.stringify({ latest: client, sequence: 1, verified: false, summary })),
          },
          ConditionExpression: 'attribute_not_exists(PK)',
        },
      },
      {
        Put: {
          TableName: tables.ReliefTableName,
          Item: {
            ...key,
            SK: S('LOG#' + client + '-observe'),
            data: S(JSON.stringify({ id: client + '-observe', action: 'observe', siteId, demo: true, actor: report.reportedBy, role: report.reporterRole, at: nowMs, report, text: 'DEMO · Reported ' + reqNum + ' people lacking blankets' })),
          },
          ConditionExpression: 'attribute_not_exists(PK)',
        },
      },
    ]
  }

  const config = { sites: [site], points: [point], tasks: [task] }
  if (!normalizeConfiguredPlaces(config).sites.length || SEEDED_POINT_IDS.has(siteId)) {
    throw new Error('Choose a distinct destination with at least two letters or digits in its generated ID.')
  }
  const markerKey = { PK: S(`DEMO#mumbai-field-${code}`), SK: S('APPLIED') }
  const configDigest = createHash('sha256').update(JSON.stringify(config)).digest('hex')

  const writes = [
    {
      Put: {
        TableName: tables.ReliefTableName,
        Item: {
          ...PLACES_CONFIG_KEY,
          data: S(JSON.stringify(config)),
          demo: { BOOL: true },
          digest: S(configDigest),
        },
        ConditionExpression: 'attribute_not_exists(PK)',
      },
    },
    {
      Put: {
        TableName: tables.TableName,
        Item: {
          bundleId: S(task.bundleId),
          taskId: S(task.taskId),
          pointId: S(point.id),
          blankets: N(qty),
          state: S('AVAILABLE'),
          cityId: S('mumbai'),
          demo: { BOOL: true },
          code: S(code),
          latitude: N(point.latitude),
          longitude: N(point.longitude),
          pointName: S(point.name),
        },
        ConditionExpression: 'attribute_not_exists(bundleId)',
      },
    },
    ...requestWrites,
    {
      Put: {
        TableName: tables.ReliefTableName,
        Item: { ...markerKey, digest: S(configDigest) },
        ConditionExpression: 'attribute_not_exists(PK)',
      },
    },
  ]

  return { region, stack, tables, config, marker: markerKey, configDigest, writes }
}

export function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (!token.startsWith('--')) continue
    const flag = token.slice(2)
    if (['dry-run', 'allow-any-coords'].includes(flag)) {
      args[flag] = true
    } else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
      args[flag] = argv[++i]
    } else throw Error('Missing value for ' + token)
  }
  if (args['dry-run'] && Object.hasOwn(args, 'apply-approved')) throw Error('Dry run and apply cannot be combined.')
  return args
}

export async function provisionMumbaiConfig(plan, adapter) {
  const existing = await adapter.read(plan.marker)
  if (existing) {
    if (existing.digest?.S === plan.configDigest) return { applied: false, replay: true }
    throw new Error('Different Mumbai demo configuration marker already exists.')
  }
  await adapter.commit(plan.writes)
  return { applied: true, replay: false }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const parsed = parseArgs(process.argv.slice(2))
  const outPath = parsed.out || new URL('../mumbai-demo-manifest.json', import.meta.url)

  if (parsed['apply-approved']) {
    const approvedDigest = parsed['apply-approved']
    const plan = JSON.parse(readFileSync(outPath, 'utf8'))
    if (digest(plan) !== approvedDigest) {
      throw new Error('Supply the separately approved Mumbai config manifest digest. No writes attempted.')
    }
    function aws(...args) {
      const result = spawnSync('aws', [...args, '--region', region, '--no-cli-pager', '--output', 'json'], { encoding: 'utf8' })
      if (result.error || result.status) throw result.error ?? new Error(result.stderr)
      return JSON.parse(result.stdout.trim() || '{}')
    }
    const outputs = aws('cloudformation', 'describe-stacks', '--stack-name', stack).Stacks[0].Outputs
    for (const [k, v] of Object.entries(tables)) {
      if (!outputs.some(o => o.OutputKey === k && o.OutputValue === v)) throw new Error('Stack table mismatch')
    }
    const dir = mkdtempSync(join(tmpdir(), 'razaai-mumbai-'))
    function call(operation, input) {
      const file = join(dir, 'input.json')
      writeFileSync(file, JSON.stringify(input).replace(/[^\x20-\x7e]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')))
      try { return aws('dynamodb', operation, '--cli-input-json', 'file://' + file) }
      finally { unlinkSync(file) }
    }
    try {
      const outcome = await provisionMumbaiConfig(plan, {
        read: Key => call('get-item', { TableName: tables.ReliefTableName, Key, ConsistentRead: true }).Item,
        commit: TransactItems => call('transact-write-items', { TransactItems }),
      })
      console.log('APPLIED · Mumbai demo configuration', outcome)
    } finally { rmdirSync(dir) }
  } else {
    const plan = buildMumbaiConfigPlan({
      hubName: parsed['hub-name'],
      hubLat: parsed['hub-lat'],
      hubLon: parsed['hub-lon'],
      siteName: parsed['site-name'],
      siteLat: parsed['site-lat'],
      siteLon: parsed['site-lon'],
      blankets: parsed.blankets ?? 6,
      bagCode: parsed['bag-code'] ?? 'M6F',
      requestQty: parsed['request-qty'] ?? null,
      anchor: parsed.anchor ?? new Date().toISOString(),
      allowAnyCoords: Boolean(parsed['allow-any-coords']),
    })
    writeFileSync(outPath, JSON.stringify(plan, null, 2) + '\n')
    console.log('DRY RUN · no AWS calls · manifest', digest(plan))
  }
}
