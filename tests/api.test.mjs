import { testEnvironment } from './support/integration.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const base = testEnvironment.apiUrl

test('health reports liveness without claiming mock data or exposing private configuration', async () => {
  const response = await fetch(base + '/api/health')
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { status: 'ok', app: 'Formula AI' })
})

test('server-rendered login does not serialize private configuration', async () => {
  const response = await fetch(base + '/login')
  assert.equal(response.status, 200)
  const html = await response.text()
  assert.ok(html.includes('<title>登录 · 墨析</title>'))
  for (const secret of ['formula-ai-private-check-20261020', 'recognitionApiKey', 'databaseUrl'])
    assert.equal(html.includes(secret), false)
})

test('retired visitor APIs no longer provide mock data or accept metadata-only submissions', async () => {
  for (const [path, method] of [
    ['/api/formulas', 'GET'],
    ['/api/recognitions', 'POST'],
    ['/api/chat', 'POST'],
  ]) {
    const response = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(method === 'POST'
        ? { body: JSON.stringify({ image: { name: 'x.png' }, messages: [] }) }
        : {}),
    })
    assert.equal(response.status, 404, path)
  }
})

test('account endpoints remain authenticated after visitor APIs are removed', async () => {
  for (const [path, method] of [
    ['/api/account/library', 'GET'],
    ['/api/account/recognitions', 'POST'],
    ['/api/account/conversations', 'POST'],
  ]) {
    const response = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', Origin: base },
      ...(method === 'POST' ? { body: '{}' } : {}),
    })
    assert.equal(response.status, 401, path)
  }
})
