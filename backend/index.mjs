import { DynamoDB } from '@aws-sdk/client-dynamodb'
import { createHandler } from './service.mjs'

export const handler = createHandler(
  new DynamoDB({ maxAttempts: 2 }),
  process.env.TABLE,
  process.env.CLIENT_ID,
  process.env.MISSIONS_TABLE || null,
  process.env.COORDINATOR_GROUP || null,
  process.env.RELIEF_TABLE || null,
  Number(process.env.ARRIVAL_RADIUS_METRES ?? 150),
)
