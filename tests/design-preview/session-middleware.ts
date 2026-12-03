import {
  defineEventHandler,
  getRequestURL,
  getCookie,
  setResponseHeader,
  setCookie,
  sendRedirect,
} from 'h3'
import { homeFixtureResponse, isHomeScenario } from './home-fixtures'
import { libraryFixture, hasLibraryFixture } from './library-fixtures'
import { detailFixture, hasDetailFixture } from './detail-fixtures'
import { recognitionFixture, hasRecognitionFixture } from './recognition-fixtures'
import { chatFixture, hasChatFixture } from './chat-fixtures'
import { accountFixture, hasAccountFixture } from './account-fixtures'
import { finalFixture, hasFinalFixture } from './final-pages-fixtures'

/** 仅隔离预览层：避免真实页面的 SSR 会话读取触及认证和数据库。 */
export default defineEventHandler((event) => {
  if (getRequestURL(event).pathname === '/__ui-review') {
    const scenarios: Record<string, [string, string, string]> = {
      home: ['r4-home', 'empty', '/'],
      library: ['r5-library', 'empty', '/library'],
      ai: ['r8-chat', 'empty', '/ai'],
      chat: ['r8-chat', 'empty', '/ai/new'],
      upload: ['r7-recognition', 'success', '/upload'],
      batch: ['r7-recognition', 'success', '/recognition-batches'],
      manual: ['r5-library', 'empty', '/formulas/new'],
    }
    const [cookie, mode, destination] =
      scenarios[getRequestURL(event).searchParams.get('page') || 'home'] ?? scenarios.home!
    for (const name of [
      'r4-home',
      'r5-library',
      'r7-recognition',
      'r8-chat',
      'r9-account',
      'r10-final',
    ])
      setCookie(event, name, '', { maxAge: 0, path: '/' })
    setCookie(event, cookie, mode, { path: '/' })
    if (cookie !== 'r4-home')
      setCookie(event, cookie.slice(0, 2) + '-run', cookie.slice(0, 2) + '-ui-local', { path: '/' })
    return sendRedirect(event, destination, 302)
  }
  if (hasFinalFixture(event) && getRequestURL(event).pathname.startsWith('/api/'))
    return finalFixture(event)
  if (hasAccountFixture(event) && getRequestURL(event).pathname.startsWith('/api/'))
    return accountFixture(event)
  if (hasChatFixture(event) && getRequestURL(event).pathname.startsWith('/api/'))
    return chatFixture(event)
  if (hasRecognitionFixture(event) && getRequestURL(event).pathname.startsWith('/api/'))
    return recognitionFixture(event)
  if (hasDetailFixture(event) && getRequestURL(event).pathname.startsWith('/api/'))
    return detailFixture(event)
  if (hasLibraryFixture(event) && getRequestURL(event).pathname.startsWith('/api/'))
    return libraryFixture(event)
  const scenario = getCookie(event, 'r4-home')
  if (isHomeScenario(scenario) && getRequestURL(event).pathname.startsWith('/api/')) {
    setResponseHeader(event, 'Cache-Control', 'no-store')
    return homeFixtureResponse(getRequestURL(event).pathname, scenario)
  }
  if (getRequestURL(event).pathname === '/api/account/session') return { user: null }
})
