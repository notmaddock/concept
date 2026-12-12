type Expression = (x: number, a: number) => number

const functions = new Map<string, (n: number) => number>([
  ['sin', Math.sin],
  ['cos', Math.cos],
  ['tan', Math.tan],
  ['sqrt', Math.sqrt],
  ['abs', Math.abs],
  ['exp', Math.exp],
  ['log', Math.log10],
  ['ln', Math.log],
  ['round', Math.round],
  ['floor', Math.floor],
  ['ceil', Math.ceil],
])

// Documents can arrive from another author. Parse only bounded arithmetic,
// never identifiers from the host language or executable JavaScript.
export function expression(
  source: string,
  variables?: ReadonlyMap<string, number>,
): Expression {
  const tokens =
    source.match(/(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[a-zA-Z_]\w*|\S/g) ?? []
  if (tokens.length > 120) throw new Error('Use a shorter expression.')
  let cursor = 0
  function take(symbol: string) {
    if (tokens.at(cursor) !== symbol) return false
    cursor++
    return true
  }
  function group(): Expression {
    if (!take('(')) throw new Error('Expected an opening parenthesis.')
    const inner = sum()
    if (!take(')')) throw new Error('Missing closing parenthesis.')
    return inner
  }
  function primary(): Expression {
    if (tokens.at(cursor) === '(') return group()
    const token = tokens.at(cursor++)
    if (!token) throw new Error('Expected a value.')
    const f = functions.get(token)
    if (f) {
      const operand = group()
      return (x, a) => f(operand(x, a))
    }
    if (!variables && token === 'x') return (x) => x
    if (!variables && token === 'a') return (_, a) => a
    if (token === 'pi' || token === 'π') return () => Math.PI
    if (token === 'e') return () => Math.E
    const value = variables?.get(token) ?? Number(token)
    if (!Number.isFinite(value)) throw new Error(`Unknown value “${token}”.`)
    return () => value
  }
  function signedPower(): Expression {
    if (take('-')) {
      const value = signedPower()
      return (x, a) => -value(x, a)
    }
    if (take('+')) return signedPower()
    const base = primary()
    if (!take('^')) return base
    const exponent = signedPower()
    return (x, a) => base(x, a) ** exponent(x, a)
  }
  function product(): Expression {
    let result = signedPower()
    while (cursor < tokens.length) {
      const multiply = take('*')
      if (!multiply && !take('/')) break
      const left = result
      const right = signedPower()
      result = multiply
        ? (x, a) => left(x, a) * right(x, a)
        : (x, a) => left(x, a) / right(x, a)
    }
    return result
  }
  function sum(): Expression {
    let result = product()
    while (cursor < tokens.length) {
      const add = take('+')
      if (!add && !take('-')) break
      const left = result
      const right = product()
      result = add
        ? (x, a) => left(x, a) + right(x, a)
        : (x, a) => left(x, a) - right(x, a)
    }
    return result
  }
  const result = sum()
  if (cursor !== tokens.length)
    throw new Error(`Expected an operator before “${tokens[cursor]}”.`)
  return result
}

export function formatNumber(value: number, precision = 10) {
  return Number.isFinite(value)
    ? Number(value.toPrecision(precision)).toString()
    : 'undefined'
}

export function calculate(input: string) {
  const variables = new Map<string, number>()
  const lines = input
    .trim()
    .split(/\r?\n/)
    .filter((line) => line.trim())
  if (!lines.length || lines.length > 32)
    throw new Error('Enter 1 to 32 calculations.')
  return lines.map((line, index) => {
    const assignment = /^\s*([a-zA-Z_]\w*)\s*=/.exec(line)
    const name = assignment?.[1]
    try {
      if (name && (functions.has(name) || name === 'pi' || name === 'e'))
        throw new Error(`“${name}” is reserved.`)
      const value = expression(
        line.slice(assignment?.[0].length ?? 0),
        variables,
      )(0, 0)
      if (!Number.isFinite(value)) throw new Error('Result is undefined.')
      if (name) variables.set(name, value)
      return { line: line.trim(), value: formatNumber(value) }
    } catch (error) {
      throw new Error(
        `Line ${index + 1}: ${error instanceof Error ? error.message : 'Invalid expression.'}`,
      )
    }
  })
}
