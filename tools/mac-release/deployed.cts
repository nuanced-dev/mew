// Use the signed Cloud adapter only for reads. Never send a worker command,
// replay a real request, pair a device or change membership in this job.
const assert: typeof import('node:assert/strict') = require('node:assert/strict')
const { randomUUID }: typeof import('node:crypto') = require('node:crypto')
const { resolve }: typeof import('node:path') = require('node:path')
const base = 'https://app.nuanced.dev/api/mew/v1'
type Fields = Record<string,unknown>
type Probe = { token:string, projectId:string, sessionId:string, revokedSessionId:string,
  personalRun:string, checkpointId:string, verifier:string }
function check(value:unknown): asserts value {
  if (!value) throw Error('Cloud qualification failed')
}
function object(value:unknown):Fields {
  check(value && typeof value === 'object' && !Array.isArray(value))
  return value as Fields
}
function rows(value:unknown) {
  check(Array.isArray(value))
  return value.map(object)
}
function text(value:unknown):string {
  check(typeof value === 'string' && value.trim() && value.length <= 256)
  return value
}
function config(value:string):Probe {
  const data = object(JSON.parse(value))
  for (const field of ['projectId','sessionId','revokedSessionId'])
    check(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(text(data[field])))
  check(data.sessionId !== data.revokedSessionId && /^[\w:-][\w.:-]*$/.test(text(data.personalRun)))
  check(typeof data.token === 'string' && /^\S{16,4096}$/.test(data.token))
  check(text(data.checkpointId))
  // The service-side validation facility must live off the dispatch
  // routes. It receives test cases, never a task, message or repository.
  check(/^\/qualification\/[a-z0-9-]+$/.test(text(data.verifier)))
  return data as Probe
}
function allowed(url:string, options:RequestInit, auth:Probe) {
  if (options.redirect !== 'error') return false
  if (options.method === 'GET') return !options.body &&
    (url === base + '/runs' || url === base + '/runs/' + encodeURIComponent(auth.personalRun))
  if (url !== base + '/sessions' || options.method !== 'POST' || typeof options.body !== 'string') return false
  const body = object(JSON.parse(options.body))
  if (body.projectId !== auth.projectId) return false
  const keys = Object.keys(body).sort().join(',')
  if (body.op === 'list') return keys === 'op,projectId'
  if (body.sessionId !== auth.sessionId && body.sessionId !== auth.revokedSessionId) return false
  if (body.op === 'project') return keys === 'op,projectId,request,sessionId' &&
    JSON.stringify(body.request) === '{"task":"recover"}'
  return (body.op === 'read' || body.op === 'history') && keys === 'after,op,projectId,sessionId' && body.after === 0
}
function destination(data:Fields, probe:Probe) {
  check(data.projectId === probe.projectId && Number.isSafeInteger(data.revision))
  const targets = rows(data.history).filter(row => object(row.record).checkpointId === probe.checkpointId)
  check(targets.length === 1)
  const point = object(targets[0].record)
  check(point.command === 'mew-agent' && point.kind === 'checkpoint')
  return {expectedTarget:text(targets[0].expectedTarget), run:text(point.runId), pin:text(point.pin)}
}
async function validate(probe:Probe, target:ReturnType<typeof destination>, send:typeof fetch) {
  // The service owner must expose a side-effect-free validator using the
  // deployed request checks. An absent route or unverifiable response blocks.
  const requestId = randomUUID()
  const cases = [
    ['initial',target.expectedTarget,'valid'],
    ['retry',target.expectedTarget,'same-request'],
    ['changed',randomUUID(),'destination-changed'],
    ['missing',undefined,'destination-required']
  ] as const
  let binding:string|undefined
  for (const [scenario,expectedTarget,decision] of cases) {
    const challenge = randomUUID()
    const response = await send(base + probe.verifier,{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(20000),
      headers:{Authorization:'Bearer '+probe.token,'Content-Type':'application/json'},
      body:JSON.stringify({challenge,scenario,projectId:probe.projectId,sessionId:probe.sessionId,
        checkpointId:probe.checkpointId,requestId,expectedTarget})
    })
    check(response.ok)
    const result = object(await response.json())
    check(result.challenge === challenge && result.requestId === requestId && result.dispatches === 0 &&
      result.decision === decision && result.persisted === false)
    if (scenario === 'initial' || scenario === 'retry') {
      check(result.checkpointId === probe.checkpointId && result.run === target.run &&
        result.pin === target.pin && result.expectedTarget === target.expectedTarget)
      if (scenario === 'initial') binding = text(result.binding)
      else check(result.binding === binding)
    }
  }
}
async function qualify(probe:Probe, cloud:import('../../cloud.cts').Cloud, send:typeof fetch) {
  const {token,projectId,sessionId,revokedSessionId,personalRun} = probe
  const revoked:string[] = []
  const client = cloud({
    read:() => ({token,history:[]}), write:() => { throw Error() },
    revoke:(project,id) => { check(project === projectId && id === revokedSessionId); revoked.push(id) }
  },null,async (url,options) => {
    check(allowed(url,options,probe))
    return send(url,options)
  })
  const session = async (body:Fields) => object(await client('session',{body:{projectId,...body}}))
  const personal = async () => {
    check(rows(await client('list')).some(row => row.id === personalRun))
    check(object(await client('get',{id:personalRun})).id === personalRun)
  }
  const recover = async () => destination(await session({op:'project',sessionId,request:{task:'recover'}}),probe)
  await personal()
  const rooms = rows((await session({op:'list'})).sessions)
  check(rooms.some(room => room.sessionId === sessionId && ['owner','member'].includes(String(room.role))) &&
    !rooms.some(room => room.sessionId === revokedSessionId))
  const messages = await session({op:'read',sessionId,after:0})
  check(Number.isSafeInteger(messages.cursor))
  rows(messages.messages)
  const history = async () => session({op:'history',sessionId,after:0})
  const before = await history()
  check(before.execute === true && before.credentials === true && !before.more)
  const point = await recover()
  check(!rows(before.events).some(event => event.kind === 'invoke' && event.run === point.run))
  await assert.rejects(session({op:'read',sessionId:revokedSessionId,after:0}),
    (error:{status?:number}) => error.status === 403 || error.status === 404)
  assert.deepEqual(revoked,[revokedSessionId])
  await personal()
  await validate(probe,point,send)
  assert.deepEqual(await recover(),point)
  assert.deepEqual((await history()).events,before.events)
}
if (require.main === module) {
  const run = async () => {
    check(process.env.GITHUB_JOB === 'deployed-cloud' && process.env.RUNNER_ENVIRONMENT === 'github-hosted')
    const probe = config(process.env.MEW_CLOUD_PROBE || '')
    delete process.env.MEW_CLOUD_PROBE
    const {cloud} = require(resolve('out/Mew-darwin-arm64/Mew.app/Contents/Resources/app/cloud.cjs'))
    await qualify(probe,cloud,fetch)
  }
  run().catch(() => { console.error('Deployed Cloud verification failed'); process.exitCode = 1 })
}
module.exports = { config, allowed, destination, validate, qualify }
export type Probes = { config:typeof config, allowed:typeof allowed, destination:typeof destination,
  validate:typeof validate, qualify:typeof qualify }
