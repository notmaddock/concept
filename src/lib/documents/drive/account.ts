import type { DocumentInfo } from '../storage'

// Offline access stays available in this browser. Sync requires an exact match.
export function matchesDriveAccount(
  document: DocumentInfo,
  accountId?: string,
) {
  const owner = document.drive?.accountId
  return !owner || !accountId || owner === accountId
}

export function assertDriveAccount(document: DocumentInfo, accountId?: string) {
  if (!matchesDriveAccount(document, accountId))
    throw new Error(
      'Reconnect the original Google Drive account to access this offline copy.',
    )
}
