// Minimal in-memory DynamoDB for tests: only the operations the pickup and
// mission services use, with real conditional-expression semantics so a wrong
// condition fails exactly like AWS. Attributes are plain JSON values, so a
// JSON round-trip is a safe deep copy.

const clone = value => JSON.parse(JSON.stringify(value))

function conditionalFailed() {
  const error = new Error('The conditional request failed')
  error.name = 'ConditionalCheckFailedException'
  return error
}

function resolveName(name, names) {
  if (!name.startsWith('#')) return name
  const resolved = names?.[name]
  if (!resolved) throw new Error('Unknown expression attribute name ' + name)
  return resolved
}

// and := or (AND or)* ; or := primary (OR primary)* ;
// primary := '(' or ')' | attribute_not_exists(name) | name (= | <>) value
function parseCondition(text) {
  let i = 0
  const skip = () => { while (i < text.length && /\s/.test(text[i])) i += 1 }
  const fail = () => { throw new Error('Cannot parse condition: ' + text) }
  const name = () => {
    skip()
    const match = /^[:#A-Za-z][#A-Za-z0-9_]*/.exec(text.slice(i))
    if (!match) fail()
    i += match[0].length
    return match[0]
  }
  const keyword = word => {
    skip()
    if (!text.startsWith(word, i) || /[\w]/.test(text[i + word.length] ?? '')) return false
    i += word.length
    return true
  }
  const expect = character => {
    skip()
    if (text[i] !== character) fail()
    i += 1
  }
  function primary() {
    skip()
    if (text[i] === '(') {
      i += 1
      const node = orNode()
      expect(')')
      return node
    }
    if (text.startsWith('attribute_not_exists', i)) {
      i += 'attribute_not_exists'.length
      expect('(')
      const argument = name()
      expect(')')
      return { op: 'missing', name: argument }
    }
    if (keyword('attribute_type')) {
      expect('(')
      const attribute = name()
      expect(',')
      const type = name()
      expect(')')
      return { op: 'type', name: attribute, type }
    }
    if (keyword('size')) {
      expect('(')
      const attribute = name()
      expect(')')
      expect('>')
      return { op: 'sizeAbove', name: attribute, value: name() }
    }
    const attribute = name()
    skip()
    let op
    if (text.startsWith('<>', i)) { i += 2; op = 'ne' } else if (text[i] === '=') { i += 1; op = 'eq' } else fail()
    const value = name()
    if (!value.startsWith(':')) fail()
    return { op, name: attribute, value }
  }
  function andNode() {
    let node = primary()
    while (keyword('AND')) node = { op: 'and', left: node, right: primary() }
    return node
  }
  function orNode() {
    let node = andNode()
    while (keyword('OR')) node = { op: 'or', left: node, right: andNode() }
    return node
  }
  const node = orNode()
  skip()
  if (i !== text.length) fail()
  return node
}

function evaluate(node, item, names, values) {
  switch (node.op) {
    case 'and':
      return evaluate(node.left, item, names, values) && evaluate(node.right, item, names, values)
    case 'or':
      return evaluate(node.left, item, names, values) || evaluate(node.right, item, names, values)
    case 'type':
      return item?.[resolveName(node.name, names)]?.[values[node.type].S] !== undefined
    case 'sizeAbove':
      return item?.[resolveName(node.name, names)]?.S?.length > Number(values[node.value].N)
    case 'missing':
      return !(item && resolveName(node.name, names) in item)
    case 'eq':
    case 'ne': {
      if (!(node.value in values)) throw new Error('Unknown expression attribute value ' + node.value)
      const equal = JSON.stringify(item?.[resolveName(node.name, names)]) === JSON.stringify(values[node.value])
      return node.op === 'eq' ? equal : !equal
    }
    default:
      throw new Error('Unknown condition node ' + node.op)
  }
}

function checkCondition(request, item) {
  if (!request.ConditionExpression) return true
  return evaluate(parseCondition(request.ConditionExpression), item,
    request.ExpressionAttributeNames, request.ExpressionAttributeValues)
}

// Supports SET and REMOVE used by the production handlers.
function applyUpdate(item, request) {
  const expression = request.UpdateExpression ?? ''
  const match = /^(?:SET\s+([\s\S]+?))?(?:\s*REMOVE\s+([\s\S]+))?$/.exec(expression)
  if (!match || (!match[1] && !match[2])) throw new Error('Unsupported update expression: ' + expression)
  if (match[1]) for (const assignment of match[1].split(',')) {
    const [left, right] = assignment.split('=').map(part => part.trim())
    const value = request.ExpressionAttributeValues?.[right]
    if (!value) throw new Error('Unknown expression attribute value ' + right)
    item[resolveName(left, request.ExpressionAttributeNames)] = clone(value)
  }
  if (match[2]) for (const attribute of match[2].split(',')) {
    delete item[resolveName(attribute.trim(), request.ExpressionAttributeNames)]
  }
}

export function createFakeDb() {
  const tables = new Map()
  const table = name => {
    const found = tables.get(name)
    if (!found) throw new Error('Unknown table ' + name)
    return found
  }
  const idOf = (target, key) => {
    const parts = target.keys.map(name => key[name]?.S)
    if (parts.some(part => !part)) throw new Error('Missing DynamoDB key')
    return JSON.stringify(parts)
  }

  return {
    createTable(name, ...keys) {
      tables.set(name, { keys, items: new Map() })
    },

    async getItem({ TableName, Key }) {
      const target = table(TableName)
      const item = target.items.get(idOf(target, Key))
      return { Item: item ? clone(item) : undefined }
    },

    async putItem(request) {
      const target = table(request.TableName)
      const id = idOf(target, request.Item)
      if (!checkCondition(request, target.items.get(id))) throw conditionalFailed()
      target.items.set(id, clone(request.Item))
    },

    async updateItem(request) {
      const target = table(request.TableName)
      const id = idOf(target, request.Key)
      let item = target.items.get(id)
      // Evaluate before writing: a failed condition must not mutate anything.
      if (!checkCondition(request, item)) throw conditionalFailed()
      if (!item) {
        item = clone(request.Key)
        target.items.set(id, item)
      }
      applyUpdate(item, request)
    },

    async query({ TableName, ExpressionAttributeValues: values }) {
      const Items = [...table(TableName).items.values()].filter(item =>
        item.PK.S === values[':site'].S && item.SK.S.startsWith(values[':prefix'].S))
      return { Items: clone(Items) }
    },

    async scan({ TableName, Limit, ExclusiveStartKey }) {
      const target = table(TableName)
      const ids = [...target.items.keys()]
      let start = 0
      if (ExclusiveStartKey) {
        start = Math.max(0, ids.indexOf(idOf(target, ExclusiveStartKey)) + 1)
      }
      const page = ids.slice(start, Limit ? start + Limit : undefined)
      const Items = page.map(id => clone(target.items.get(id)))
      if (page.length && start + page.length < ids.length) {
        const last = Items.at(-1)
        return { Items, LastEvaluatedKey: Object.fromEntries(target.keys.map(name => [name, clone(last[name])])) }
      }
      return { Items }
    },

    async transactWriteItems({ TransactItems }) {
      // Every condition is evaluated against current state before any write,
      // so one failure leaves all tables untouched: all-or-nothing.
      const steps = TransactItems.map(entry => {
        if (entry.ConditionCheck) {
          const request = entry.ConditionCheck
          const target = table(request.TableName)
          return { kind: 'check', target, id: idOf(target, request.Key), request }
        }
        if (entry.Put) {
          const target = table(entry.Put.TableName)
          const id = idOf(target, entry.Put.Item)
          return { kind: 'put', target, id, request: entry.Put }
        }
        if (entry.Update) {
          const target = table(entry.Update.TableName)
          return { kind: 'update', target, id: idOf(target, entry.Update.Key), request: entry.Update }
        }
        throw new Error('Unsupported transaction item')
      })
      const reasons = steps.map(step => ({
        Code: checkCondition(step.request, step.target.items.get(step.id)) ? 'None' : 'ConditionalCheckFailed',
      }))
      if (reasons.some(reason => reason.Code !== 'None')) {
        throw Object.assign(new Error('Transaction cancelled'), {
          name: 'TransactionCanceledException', CancellationReasons: reasons,
        })
      }
      for (const step of steps) {
        if (step.kind === 'check') continue
        if (step.kind === 'put') {
          step.target.items.set(step.id, clone(step.request.Item))
        } else {
          let item = step.target.items.get(step.id)
          if (!item) {
            item = clone(step.request.Key)
            step.target.items.set(step.id, item)
          }
          applyUpdate(item, step.request)
        }
      }
    },
  }
}
