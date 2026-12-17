import { spawnSync } from 'node:child_process'
import { seedItem, tasks } from '../backend/catalog.mjs'

const table = process.argv[2]
if (!/^razaai-pickups-[a-z0-9-]+$/.test(table ?? '')) throw new Error('Supply the stack output TableName.')
for (const task of tasks) {
  const result = spawnSync('aws', [
    'dynamodb', 'put-item', '--region', 'ap-southeast-2', '--table-name', table,
    '--item', JSON.stringify(seedItem(task)), '--condition-expression', 'attribute_not_exists(bundleId)',
  ], { encoding: 'utf8' })
  if (result.error) throw result.error
  if (result.status && !result.stderr.includes('ConditionalCheckFailedException')) throw new Error(result.stderr)
  console.log(task.bundleId, result.status ? 'already exists; unchanged' : 'created')
}
