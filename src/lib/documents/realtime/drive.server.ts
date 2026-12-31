import { capabilitiesFromDrive } from './capabilities'
import type { DocumentCapabilities, DriveCapabilityFlags } from './capabilities'
import {
  clearCachedDriveTokenForUser,
  getDriveAccessTokenForUser,
} from './user-token.server'
import type { DriveVerifier } from './room'

const capabilitiesFields =
  'id,capabilities(canEdit,canModifyContent,canComment)'

/** Non-2xx Drive responses other than 403/404 (which mean "no access"). */
export class DriveRequestError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'DriveRequestError'
  }
}

/** Drive error reasons that mean "throttled", not "no access". */
const rateLimitReasons = new Set([
  'userRateLimitExceeded',
  'rateLimitExceeded',
  'dailyLimitExceeded',
  'sharingRateLimitExceeded',
])

/**
 * Reads the `reason` codes out of a Drive error body. A 403 is normally an ACL
 * refusal, but Drive also reports quota and per-user limits that way; telling
 * them apart is what keeps a rate-limit blip from looking like lost access.
 */
async function driveRateLimitReason(
  response: Response,
): Promise<string | undefined> {
  try {
    const body = (await response.json()) as {
      error?: { errors?: Array<{ reason?: unknown }> }
    }
    const errors = body.error?.errors
    if (!Array.isArray(errors)) return undefined
    for (const error of errors) {
      const reason = error.reason
      if (typeof reason === 'string' && rateLimitReasons.has(reason))
        return reason
    }
    return undefined
  } catch {
    // A 403 with an unparseable body is still just "no access".
    return undefined
  }
}

/**
 * Fetches the caller's capabilities on a Drive file. 404/403 mean the user
 * has no access and resolve to undefined, except a 403 whose body reports a
 * rate or quota limit: that is a "could not check" and throws. Any other
 * failure throws.
 */
export async function fetchDriveCapabilities(
  fileId: string,
  accessToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<DocumentCapabilities | undefined> {
  const response = await fetchImpl(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=${capabilitiesFields}&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  )
  if (response.status === 404) return undefined
  if (response.status === 403) {
    const reason = await driveRateLimitReason(response)
    if (reason)
      throw new DriveRequestError(
        403,
        `Drive files.get was rate limited with status 403 (${reason}).`,
      )
    return undefined
  }
  if (!response.ok)
    throw new DriveRequestError(
      response.status,
      `Drive files.get failed with status ${response.status}.`,
    )
  const body = (await response.json()) as {
    capabilities?: DriveCapabilityFlags
  }
  return capabilitiesFromDrive(body.capabilities)
}

/**
 * Drive-backed verifier for the Durable Object: checks the user's current
 * capabilities with their own token. A 403/404 means the user genuinely has no
 * access and resolves to `undefined`. Any other failure (network, 5xx, expired
 * refresh token, a 403 that reports a rate or quota limit) throws: the caller
 * must treat it as "could not check" rather than "no access", otherwise a Drive
 * outage would revoke every connected user.
 */
export function createDriveVerifier(
  env: Cloudflare.Env,
  origin: string,
): DriveVerifier {
  const verifyOnce = async (fileId: string, userId: string) => {
    const accessToken = await getDriveAccessTokenForUser(env, origin, userId)
    return fetchDriveCapabilities(fileId, accessToken)
  }
  return {
    async verify(fileId, userId) {
      try {
        return await verifyOnce(fileId, userId)
      } catch (error) {
        if (error instanceof DriveRequestError && error.status === 401) {
          clearCachedDriveTokenForUser(userId)
          return verifyOnce(fileId, userId)
        }
        throw error
      }
    },
  }
}
