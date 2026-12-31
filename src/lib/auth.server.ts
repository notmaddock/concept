import { betterAuth } from 'better-auth'
import { oAuthProxy } from 'better-auth/plugins/oauth-proxy'

function stripIdToken<TAccount extends { idToken?: unknown }>(
  account: TAccount,
) {
  return Promise.resolve({ data: { ...account, idToken: null } })
}

function buildAuth(bindings: Cloudflare.Env, origin: string) {
  return betterAuth({
    appName: 'Concept',
    baseURL: origin,
    secret: bindings.BETTER_AUTH_SECRET,
    database: bindings.DB,
    trustedOrigins: bindings.AUTH_TRUSTED_ORIGINS.split(',')
      .map((value) => value.trim())
      .filter(Boolean),
    account: { encryptOAuthTokens: true },
    disabledPaths: ['/get-access-token', '/refresh-token'],
    socialProviders: {
      google: {
        clientId: bindings.GOOGLE_CLIENT_ID,
        clientSecret: bindings.GOOGLE_CLIENT_SECRET,
        scope: [
          'https://www.googleapis.com/auth/drive.file',
          'https://www.googleapis.com/auth/drive.install',
        ],
        accessType: 'offline',
        prompt: 'consent',
      },
    },
    databaseHooks: {
      account: {
        create: {
          before: stripIdToken,
        },
        update: {
          before: stripIdToken,
        },
      },
    },
    plugins: [
      oAuthProxy({
        currentURL: origin,
        productionURL: bindings.OAUTH_PROXY_URL,
        secret: bindings.OAUTH_PROXY_SECRET,
      }),
    ],
  })
}

export type ServerAuth = ReturnType<typeof buildAuth>

const authCache = new WeakMap<Cloudflare.Env, Map<string, ServerAuth>>()

export function createAuth(
  bindings: Cloudflare.Env,
  origin: string,
): ServerAuth {
  let byOrigin = authCache.get(bindings)
  if (!byOrigin) {
    byOrigin = new Map()
    authCache.set(bindings, byOrigin)
  }
  const cached = byOrigin.get(origin)
  if (cached) return cached
  const auth = buildAuth(bindings, origin)
  byOrigin.set(origin, auth)
  return auth
}
