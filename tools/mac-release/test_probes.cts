// Deterministic transport boundary tests. No network, credentials, or gate output.
const assert: typeof import('node:assert/strict') = require('node:assert/strict')
const { test }: typeof import('node:test') = require('node:test')
const { randomUUID }: typeof import('node:crypto') = require('node:crypto')
const { cloud }: {cloud:import('../../cloud.cts').Cloud} = require('../../cloud.cts')
const { config, allowed, qualify, destination }: import('./deployed.cts').Probes = require('./deployed.cts')
const base = 'https://app.nuanced.dev/api/mew/v1'
const probe = config(JSON.stringify({projectId:randomUUID(),sessionId:randomUUID(),revokedSessionId:randomUUID(),
  checkpointId:randomUUID(),personalRun:randomUUID(),verifier:'/qualification/test',token:randomUUID()}))
const point = {expectedTarget:randomUUID(),record:{kind:'checkpoint',command:'mew-agent',
  runId:randomUUID(),pin:randomUUID(),checkpointId:probe.checkpointId}}
const project = {projectId:probe.projectId,revision:1,history:[point]}

test('only the approved reads can reach the production adapter',() => {
  const {projectId,sessionId} = probe
  const post = (body:object):RequestInit => ({method:'POST',redirect:'error',body:JSON.stringify({projectId,sessionId,...body})})
  assert(allowed(base+'/sessions',post({op:'project',request:{task:'recover'}}),probe))
  for (const op of ['invoke','steer','join','message','invite','cancel','presence','project'])
    assert(!allowed(base+'/sessions',post({op,request:{task:'append'}}),probe))
  assert(!allowed(base+'/sessions',post({op:'read',after:0,text:'no'}),probe))
  assert(!allowed(base+'/runs',post({}),probe))
  assert(!allowed(base+'/runs',{method:'GET',redirect:'follow'},probe))
  assert(!allowed(base+'/sessions',post({op:'read',after:0,sessionId:randomUUID()}),probe))
  for (const verifier of ['/sessions','/runs','/qualification/../runs','https://example.invalid/','/qualification/test?x'])
    assert.throws(() => config(JSON.stringify({...probe,verifier})))
})

test('ambiguous, absent and unbound checkpoints cannot qualify',() => {
  for (const history of [[],[point,point],[{record:point.record}],[{...point,expectedTarget:' '}],
    [{...point,record:{...point.record,runId:''}}]]) {
    assert.throws(() => destination({...project,history},probe))
  }
})

function transport(fault?:string):typeof fetch {
  let id:string|undefined, calls=0
  return async (url,options) => {
    assert.equal((options?.headers as Record<string,string>).Authorization,'Bearer '+probe.token)
    assert.equal(options?.redirect,'error')
    if (url === base + '/runs') return Response.json({runs:fault === 'missing personal' ? [] : [{id:probe.personalRun}]})
    if (url === base + '/runs/' + probe.personalRun) return Response.json({id:probe.personalRun})
    const request = JSON.parse(String(options?.body))
    if (url === base + '/sessions') {
      assert(allowed(url,options!,probe))
      if (request.op === 'list') return Response.json({sessions:[{sessionId:probe.sessionId,role:'owner'}]})
      if (request.op === 'read') {
        if (request.sessionId === probe.revokedSessionId && fault !== 'revoked') {
          return Response.json({error:'Permission denied.'},{status:403})
        }
        return Response.json({messages:[],cursor:0})
      }
      if (request.op === 'history') return Response.json({execute:true,credentials:true,
        events:fault === 'side effect' && calls > 0 ? [{kind:'invoke',run:point.record.runId}] : []})
      if (request.op === 'project') return Response.json(project)
      throw Error()
    }
    assert.equal(url,base+probe.verifier)
    if (fault === 'unsupported') return new Response(null,{status:404})
    assert(!request.text && !request.op && !request.project && !request.prompt)
    id ??= request.requestId
    assert.equal(request.requestId,id)
    const decisions = ['valid','same-request','destination-changed','destination-required']
    const decision = decisions[calls++]
    return Response.json({
      requestId:id,challenge:fault === 'stale' ? randomUUID() : request.challenge,
      dispatches:fault === 'dispatched' ? 1 : 0,persisted:false,
      decision:fault === 'accepted missing' && calls === 4 ? 'valid' : decision,
      binding:fault === 'different retry' ? randomUUID() : 'stable',checkpointId:probe.checkpointId,
      expectedTarget:point.expectedTarget,pin:fault === 'redirected' ? randomUUID() : point.record.pin,
      run:point.record.runId
    })
  }
}

test('verifier requires actual access loss, personal continuity and side-effect-free decisions',async () => {
  await qualify(probe,cloud,transport())
  for (const fault of ['missing personal','revoked','side effect','unsupported','stale','dispatched',
    'accepted missing','different retry','redirected']) await assert.rejects(qualify(probe,cloud,transport(fault)))
})
