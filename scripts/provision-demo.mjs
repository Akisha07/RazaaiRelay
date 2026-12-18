import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync, mkdtempSync, unlinkSync, rmdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as pause } from 'node:timers/promises'
import { manifest, region, tables, stack, provision, digest } from './demo-data.mjs'

const [mode, value] = process.argv.slice(2)
const path = new URL('../demo-manifest.json', import.meta.url)
if (!mode || mode === '--dry-run') {
  const plan = manifest(value)
  writeFileSync(path, JSON.stringify(plan, null, 2) + '\n')
  console.log('DRY RUN · no AWS calls · demo-manifest.json', digest(plan))
} else {
  const plan = JSON.parse(readFileSync(path, 'utf8'))
  if (mode !== '--apply-approved' || digest(plan) !== value || digest(manifest(plan.anchor)) !== value) {
    throw Error('Supply the separately approved manifest digest. No writes attempted.')
  }
  function aws(...args) {
    const result = spawnSync('aws', [...args, '--region', region, '--no-cli-pager', '--output', 'json'], { encoding: 'utf8' })
    if (result.error || result.status) throw result.error ?? Error(result.stderr)
    return JSON.parse(result.stdout.trim() || '{}')
  }
  const outputs = aws('cloudformation', 'describe-stacks', '--stack-name', stack).Stacks[0].Outputs
  for (const [k, v] of Object.entries(tables)) {
    if (!outputs.some(o => o.OutputKey === k && o.OutputValue === v)) throw Error('Stack mismatch')
  }
  // Use JSON files to avoid Windows shell quoting and command line length limits.
  const dir = mkdtempSync(join(tmpdir(), 'razaai-manifest-'))
  function call(operation, input) {
    const file = join(dir, 'input.json')
    writeFileSync(file, JSON.stringify(input).replace(/[^\x20-\x7e]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')))
    try { return aws('dynamodb', operation, '--cli-input-json', 'file://' + file) }
    finally { unlinkSync(file) }
  }
  try {
    await provision(plan, {
      read: Key => call('get-item', { TableName: tables.ReliefTableName, Key, ConsistentRead: true }).Item,
      async commit(TransactItems) {
        call('transact-write-items', { TransactItems })
        await pause(2000)
      },
    })
  } finally { rmdirSync(dir) }
}
