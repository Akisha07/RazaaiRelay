import { DynamoDB } from '@aws-sdk/client-dynamodb'
import { createHandler } from './service.mjs'

export const handler = createHandler(new DynamoDB({ maxAttempts: 2 }), process.env.TABLE, process.env.CLIENT_ID)
