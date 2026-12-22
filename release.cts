const repository = 'nuanced-dev/mew'
const archive = 'Mew-mac-arm64.zip'
const manifest = 'mew-update.json'

function versionParts(value: unknown) {
  if (typeof value !== 'string' || value === '0.0.0' ||
      !/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(value))
    throw Error('Expected a stable Mew version')
  return value.split('.').map(Number)
}

function newer(candidate: string, current: string) {
  const a = versionParts(candidate)
  const b = versionParts(current)
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]
  return false
}

export interface Update extends Record<string, unknown> {
  version: string
  size: number
  sha256: string
}
function validate(input: unknown, version: string): Update {
  if (!input || typeof input !== 'object') throw Error('Invalid Mew update manifest')
  const data = input as Record<string, unknown>
  versionParts(version)
  if (data?.version !== version || data.platform !== 'darwin' || data.arch !== 'arm64' ||
      data.file !== archive || typeof data.size !== 'number' || !Number.isSafeInteger(data.size) || data.size < 1 ||
      data.size > 512 * 1024 * 1024 || typeof data.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(data.sha256))
    throw Error('Invalid Mew update manifest')
  return data as Update
}

module.exports = { repository, archive, manifest, versionParts, newer, validate }
export type Release = {repository: string, archive: string, manifest: string, validate: typeof validate, newer: typeof newer, versionParts: typeof versionParts}
