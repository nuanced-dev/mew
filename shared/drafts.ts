// The UI owns draft keys. Mew persists text separately from the cloud transport.
type ComposerDraft = NonNullable<ReturnType<Parameters<typeof MewUI.mountHome>[1]['drafts']['read']>>
function composerStorage(owner: (key:string) => string | null, publish: () => void) {
  const drafts = new Map<string,ComposerDraft>()
  const records = new Map<string,DraftRow>()
  let waiting = 0,
    returning: CloudRequest | undefined
  const lastTarget = new Map<string,string|null>()
  const retry = $('retryDraft')
  const storageMessage = 'Draft not saved. Retry or copy it before closing.'
  function storageFailed() {
    failedSave = true
    retry.hidden = false
    report(Error(storageMessage))
  }
  function stored() {
    if (failedSave && document.activeElement === retry) workspaceHost.focus()
    failedSave = false
    retry.hidden = true
    if ($('notice').textContent === storageMessage) $('notice').textContent = ''
  }
  async function leave() {
    await pendingSave
    if (failedSave) {
      try {
        await call('saveComposerDrafts', { entries: [...records.values()] })
        stored()
      } catch {
        storageFailed()
        throw Error(storageMessage)
      }
    }
  }
  async function confirmed({ project, prompt }: CloudRequest) {
    const candidates = [...records.values()].filter(
      ([, text, owner]) => owner === project && text.trim() === prompt
    )
    const entries = await call('composerDrafts')
    for (const [key, , , id] of candidates) {
      if (id && records.get(key)?.[3] === id && !entries.some(([k]) => k === key)) {
        drafts.delete(key)
        records.delete(key)
        publish()
      }
    }
  }

  let pendingSave = Promise.resolve(),
    failedSave = false
  const draftStore = {
    read(key:string) {
      return drafts.get(key)
    },
    write(key:string, value:ComposerDraft) {
      const before = drafts.get(key)?.text || ''
      if (value.text || value.files?.length || value.images?.length) drafts.set(key, value)
      else drafts.delete(key)
      if (before === (value.text || '')) return
      const text = value.text || ''
      const last = lastTarget.get(key)
      const restore =
        returning && returning.project === last && returning.prompt === text.trim() ? returning : undefined
      // A rejected send can restore an old key after another project opens.
      // Its destination belongs to the key, never to the newly visible panel.
      const project = lastTarget.has(key) ? last! : owner(key)
      if (restore) returning = undefined
      if (text) lastTarget.set(key, project)
      const entry: DraftRow = [key, text, project, crypto.randomUUID()]
      if (text) records.set(key, entry)
      else records.delete(key)
      waiting++
      pendingSave = pendingSave
        .then(async () => {
          if (failedSave) {
            await call('saveComposerDrafts', { entries: [...records.values()] })
          } else await call('saveComposerDraft', { entry, restore: restore?.requestId })
          stored()
        })
        .catch(storageFailed)
        .finally(() => waiting--)
    }
  }

  async function load() {
    const entries = await call('composerDrafts')
    for (const entry of entries) {
      const [key, text] = entry
      drafts.set(key, { text, files: [], images: [] })
      records.set(key, entry)
      lastTarget.set(key, entry[2])
    }
    // A pointer retry can keep the draft selection in place. Keyboard users
    // return to it only if they are still on Retry when storage recovers.
    retry.onmousedown = event => {
      if (event.button === 0 && $('homeView').contains(document.activeElement)) event.preventDefault()
    }
    retry.onclick = async () => {
      if (retry.ariaDisabled === 'true') return
      retry.ariaDisabled = 'true'
      try { await leave() } catch (error) { report(error) }
      finally { retry.ariaDisabled = null }
    }
  }
  function retain(request: CloudRequest) {
    returning = request
    setTimeout(() => {
      returning = undefined
    }, 0)
  }
  return { load, store: draftStore, leave, retain, confirmed, unsaved: () => waiting > 0 || failedSave }
}
