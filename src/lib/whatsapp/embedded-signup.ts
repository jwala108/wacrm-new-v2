// The Connect WhatsApp button: Meta's Embedded Signup.
// https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation

import { throwMetaError } from './meta-api'
import { metaApiBase, metaApiVersion } from './meta-version'
import { parseAppSecrets } from './webhook-signature'

export interface SignupSetup {
  appId: string
  configId: string
  version: string
}

/** What the button needs, or null until the platform's Meta app is approved for it and set up. */
export function signupSetup(): SignupSetup | null {
  const { META_APP_ID: appId, META_SIGNUP_CONFIG_ID: configId, META_APP_SECRET: secret } = process.env
  return appId && configId && secret ? { appId, configId, version: metaApiVersion() } : null
}

/** Meta's one-time code for the client's own token. The app's secret is the first one in META_APP_SECRET. */
export async function exchangeSignupCode(code: string): Promise<string> {
  const query = new URLSearchParams({
    client_id: process.env.META_APP_ID!,
    client_secret: parseAppSecrets(process.env.META_APP_SECRET)[0],
    code,
  })
  const answer = await fetch(`${metaApiBase()}/oauth/access_token?${query}`)
  if (!answer.ok) await throwMetaError(answer, `Meta API error: ${answer.status}`)
  return ((await answer.json()) as { access_token: string }).access_token
}
