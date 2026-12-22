const repository = 'nuanced-dev/mew'
const archive = 'Mew-mac-arm64.zip'
const manifest = 'mew-update.json'

function versionParts(value) {
  if (typeof value !== 'string' || value === '0.0.0' ||
      !/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(value))
    throw Error('Expected a stable Mew version')
  return value.split('.').map(Number)
}

function newer(candidate, current) {
  const a = versionParts(candidate)
  const b = versionParts(current)
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]
  return false
}

function validate(data, version) {
  versionParts(version)
  if (data?.version !== version || data.platform !== 'darwin' || data.arch !== 'arm64' ||
      data.file !== archive || !Number.isSafeInteger(data.size) || data.size < 1 ||
      data.size > 512 * 1024 * 1024 || typeof data.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(data.sha256))
    throw Error('Invalid Mew update manifest')
  return data
}

module.exports = { repository, archive, manifest, versionParts, newer, validate }
