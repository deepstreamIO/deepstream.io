import 'mocha'
import { expect } from 'chai'
import * as http from 'http'
import { AnyOAuthAuthentication } from './anyoauth-authentication'
import { getDeepstreamOptions } from '../../../test/helper/test-helper'

describe('anyoauth authentication handler', () => {
  let server: http.Server
  let port: number
  let lastRequest: { url?: string, method?: string, authorization?: string } = {}
  let respondWith: (statusCode: number, body: any) => void
  const { config, services } = getDeepstreamOptions()

  beforeEach((done) => {
    lastRequest = {}
    server = http.createServer((req, res) => {
      req.resume()
      req.on('end', () => {
        lastRequest = {
          url: req.url,
          method: req.method,
          authorization: req.headers.authorization
        }
        res.setHeader('content-type', 'application/json')
        respondWith = (statusCode: number, body: any) => {
          res.writeHead(statusCode)
          res.end(typeof body === 'string' ? body : JSON.stringify(body))
        }
        server.emit('request-received')
      })
    })
    server.listen(0, '127.0.0.1', () => {
      port = (server.address() as any).port
      done()
    })
  })

  afterEach((done) => {
    server.close(done)
  })

  const createHandler = (options: any = {}) => new AnyOAuthAuthentication({
    apiUrl: `http://127.0.0.1:${port}`,
    requestTimeout: 1000,
    ...options
  }, services)

  const reply = async (statusCode: number, body: any) => {
    server.once('request-received', () => respondWith(statusCode, body))
  }

  it('creates the handler', () => {
    const handler = createHandler()
    expect(typeof handler.isValidUser).to.equal('function')
    expect(handler.description).to.equal(`AnyOAuth authentication (http://127.0.0.1:${port})`)
  })

  it('validates an access token and maps the profile', async () => {
    const handler = createHandler()
    await reply(200, {
      subject: 'usr_123',
      provider: 'github',
      name: 'Jane Doe',
      username: 'jane',
      email: 'jane@example.com',
      emailVerified: true,
      avatarUrl: 'https://avatars.example/jane.png'
    })

    const result = await handler.isValidUser({}, { token: 'token_abc' })
    expect(result).to.deep.equal({
      isValid: true,
      id: 'anyoauth_usr_123',
      clientData: {
        subject: 'usr_123',
        provider: 'github',
        name: 'Jane Doe',
        username: 'jane',
        email: 'jane@example.com',
        emailVerified: true,
        avatarUrl: 'https://avatars.example/jane.png'
      }
    })
    expect(lastRequest).to.deep.equal({
      url: '/v1/profile',
      method: 'GET',
      authorization: 'Bearer token_abc'
    })
  })

  it('rejects a missing token', async () => {
    const handler = createHandler()
    const result = await handler.isValidUser({}, {})
    expect(result).to.deep.equal({
      isValid: false,
      clientData: { error: 'missing authentication parameter: token' }
    })
  })

  it('rejects an unauthorized token', async () => {
    const handler = createHandler()
    await reply(401, { error: 'invalid_token' })
    const result = await handler.isValidUser({}, { token: 'bad' })
    expect(result).to.deep.equal({
      isValid: false,
      clientData: { error: 'invalid AnyOAuth token' }
    })
  })

  it('rejects an invalid profile', async () => {
    const handler = createHandler()
    await reply(200, { email: 'jane@example.com' })
    const result = await handler.isValidUser({}, { token: 'token_abc' })
    expect(result.isValid).to.equal(false)
  })

  it('rejects a server error', async () => {
    const handler = createHandler()
    await reply(500, { error: 'server_error' })
    const result = await handler.isValidUser({}, { token: 'token_abc' })
    expect(result.isValid).to.equal(false)
  })

  it('returns null for invalid parameters when reportInvalidParameters is false', async () => {
    const handler = createHandler({ reportInvalidParameters: false })
    const result = await handler.isValidUser({}, {})
    expect(result).to.equal(null)
  })

  it('rejects a non-HTTPS API origin that is not loopback', () => {
    expect(() => createHandler({ apiUrl: 'http://api.anyoauth.com' }))
      .to.throw('AnyOAuth apiUrl must use HTTPS (HTTP is allowed only for loopback)')
  })
})
