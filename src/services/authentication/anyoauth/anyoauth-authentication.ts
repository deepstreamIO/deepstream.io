import { get as httpGet } from 'needle'
import { DeepstreamPlugin, DeepstreamAuthentication, DeepstreamServices, EVENT, DeepstreamAuthenticationResult } from '@deepstream/types'
import { JSONObject } from '../../../constants'

interface AnyOAuthAuthenticationSettings {
  // AnyOAuth API origin, defaults to https://api.anyoauth.com
  apiUrl?: string
  // milliseconds to wait for the profile request
  requestTimeout?: number
  // fail authentication process if invalid login parameters are used
  reportInvalidParameters?: boolean
}

const DEFAULT_API_URL = 'https://api.anyoauth.com'
const DEFAULT_REQUEST_TIMEOUT = 5000
const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]']

export class AnyOAuthAuthentication extends DeepstreamPlugin implements DeepstreamAuthentication {
  public description: string
  private apiUrl: string
  private requestTimeout: number
  private reportInvalidParameters: boolean

  constructor (private settings: AnyOAuthAuthenticationSettings, private services: DeepstreamServices) {
    super()
    this.settings = settings || {}
    this.apiUrl = (this.settings.apiUrl || DEFAULT_API_URL).replace(/\/+$/, '')
    this.validateApiUrl(this.apiUrl)
    this.requestTimeout = this.settings.requestTimeout || DEFAULT_REQUEST_TIMEOUT
    this.reportInvalidParameters = this.settings.reportInvalidParameters !== false
    this.description = `AnyOAuth authentication (${this.apiUrl})`
  }

  public async isValidUser (connectionData: JSONObject, authData: JSONObject): Promise<DeepstreamAuthenticationResult | null> {
    const token = authData && typeof authData.token === 'string' ? authData.token.trim() : ''
    if (!token) {
      return this.invalid({ error: 'missing authentication parameter: token' })
    }

    return new Promise((resolve) => {
      httpGet(`${this.apiUrl}/v1/profile`, {
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`
        },
        json: true,
        open_timeout: this.requestTimeout,
        response_timeout: this.requestTimeout,
        read_timeout: this.requestTimeout
      }, (error, response) => {
        if (error) {
          this.services.logger.warn(EVENT.AUTH_ERROR, `AnyOAuth auth error: ${error}`)
          resolve(this.invalid({ error: 'AnyOAuth verification failed' }))
          return
        }
        const statusCode = response ? response.statusCode : undefined
        if (statusCode !== 200) {
          if (statusCode && statusCode >= 500) {
            this.services.logger.warn(EVENT.AUTH_ERROR, `AnyOAuth server error: ${statusCode}`)
          }
          resolve(this.invalid({ error: 'invalid AnyOAuth token' }))
          return
        }
        const profile = this.parseProfile(response.body)
        if (!profile) {
          this.services.logger.warn(EVENT.AUTH_ERROR, 'AnyOAuth returned an invalid profile')
          resolve(this.invalid({ error: 'AnyOAuth verification failed' }))
          return
        }
        resolve({
          isValid: true,
          id: `anyoauth_${profile.subject}`,
          clientData: profile
        })
      })
    })
  }

  private invalid (clientData: JSONObject): DeepstreamAuthenticationResult | null {
    return this.reportInvalidParameters ? { isValid: false, clientData } : null
  }

  private parseProfile (body: any): JSONObject | null {
    let data = body
    if (typeof body === 'string') {
      try {
        data = JSON.parse(body)
      } catch (error) {
        return null
      }
    }
    if (!data || typeof data !== 'object' || typeof data.subject !== 'string' || data.subject.length === 0) {
      return null
    }
    const text = (value: any) => typeof value === 'string' ? value : null
    return {
      subject: data.subject,
      provider: text(data.provider),
      name: text(data.name),
      username: text(data.username),
      email: text(data.email),
      emailVerified: data.emailVerified === true,
      avatarUrl: text(data.avatarUrl)
    }
  }

  private validateApiUrl (apiUrl: string): void {
    const url = new URL(apiUrl)
    if (url.protocol === 'https:') {
      return
    }
    if (url.protocol === 'http:' && LOOPBACK_HOSTS.indexOf(url.hostname) !== -1) {
      return
    }
    throw new Error('AnyOAuth apiUrl must use HTTPS (HTTP is allowed only for loopback)')
  }
}
