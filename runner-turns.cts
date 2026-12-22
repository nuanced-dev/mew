// Desktop's single-provider turn controls. Mew owns the transport, credentials,
// validated roots and encrypted session registry. No remote execution mode.
type Fields = Record<string,unknown>
type Inputs = import('./home-types').Inputs
type SandboxMode = 'read-only'|'workspace-write'
type ServiceTier = 'flex'|'fast'|'ultrafast'
type Turn = {threadId:string,turnId:string}
type Pending = {method:string,params:Fields,id?:string|number,enqueuedAtMs:number}
type Request = (method:string,params:Fields)=>Promise<unknown>
type ResolvedSkillMention = import('./home-types').Skill
type CodexImageInput = NonNullable<Inputs['images']>[number]

function dedupeResolvedSkills(skills?: readonly ResolvedSkillMention[]): ResolvedSkillMention[] {
  if (!skills || skills.length === 0) {
    return [];
  }

  const seen = new Set<string>();
  const deduped: ResolvedSkillMention[] = [];
  for (const skill of skills) {
    const key = `${skill.name}\u0000${skill.path}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    deduped.push(skill);
  }
  return deduped;
}

function buildTurnInputItems(
  prompt: string,
  images?: CodexImageInput[],
  skills?: ResolvedSkillMention[]
): Array<Record<string, unknown>> {
  const dedupedSkills = dedupeResolvedSkills(skills);
  return [
    ...(prompt.length > 0 ? [{ type: "text", text: prompt }] : []),
    ...dedupedSkills.map((skill) => ({
      type: "skill",
      name: skill.name,
      path: skill.path
    })),
    ...(images ?? []).map((image) => ({
      type: "image",
      url: image.dataUrl,
      mediaType: image.mediaType,
      fileName: image.name
    }))
  ];
}

function readString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}
function readRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : undefined;
}
function extractRoutingIds(payload: Record<string, unknown>): {
  itemId?: string;
  threadId?: string;
  turnId?: string;
} {
  const params = readRecord(payload.params);
  const result = readRecord(payload.result);
  const thread = readRecord(payload.thread) ?? readRecord(params?.thread) ?? readRecord(result?.thread);
  const turn = readRecord(payload.turn) ?? readRecord(params?.turn) ?? readRecord(result?.turn);
  const item = readRecord(payload.item) ?? readRecord(params?.item) ?? readRecord(result?.item);
  return {
    itemId:
      readString(payload.itemId) ||
      readString(payload.callId) ||
      readString(params?.itemId) ||
      readString(params?.callId) ||
      readString(result?.itemId) ||
      readString(result?.callId) ||
      readString(item?.id) ||
      readString(item?.itemId) ||
      readString(item?.callId),
    turnId:
      readString(payload.turnId) ||
      readString(payload.expectedTurnId) ||
      readString(params?.turnId) ||
      readString(params?.expectedTurnId) ||
      readString(result?.turnId) ||
      readString(turn?.turnId) ||
      readString(turn?.id) ||
      readString(item?.turnId),
    threadId:
      readString(payload.threadId) ||
      readString(payload.conversationId) ||
      readString(params?.threadId) ||
      readString(params?.conversationId) ||
      readString(result?.threadId) ||
      readString(result?.conversationId) ||
      readString(thread?.threadId) ||
      readString(thread?.conversationId) ||
      readString(thread?.id) ||
      readString(item?.threadId) ||
      readString(item?.conversationId)
  };
}
function sandboxPolicyObject(
  mode: SandboxMode,
  additionalWritableRoots: string[] = []
): Record<string, unknown> {
  switch (mode) {
    case "read-only":
      return { type: "readOnly", networkAccess: false };
    case "workspace-write":
      return {
        type: "workspaceWrite",
        writableRoots: additionalWritableRoots,
        networkAccess: false,
        excludeTmpdirEnvVar: true,
        excludeSlashTmp: true
      };
  }
}

function toCodexServiceTierOverride(serviceTier?:ServiceTier) {
  return serviceTier === 'flex' ? 'default' : serviceTier
}

class CodexRunnerTurns {
  private pendingNotifications:Pending[] = []
  private starting?:string
  private sendRequest:Request
  turn?:Turn
  canceled = false

  constructor(sendRequest:Request) { this.sendRequest = sendRequest }

  buildTurnStartParams(args:{
    threadId:string, input:Fields[], workingDirectory:string, clientMessageId?:string,
    options:{approvalPolicy:string,sandboxMode:SandboxMode,model?:string,effort?:string,serviceTier?:ServiceTier}
  }) {
    const params:Fields = {threadId:args.threadId,input:args.input}
    if (args.clientMessageId) params.clientUserMessageId = args.clientMessageId
    params.cwd = args.workingDirectory
    params.approvalPolicy = args.options.approvalPolicy
    params.sandboxPolicy = sandboxPolicyObject(args.options.sandboxMode)
    if (args.options.model) params.model = args.options.model
    if (args.options.effort) params.effort = args.options.effort
    const serviceTierOverride = toCodexServiceTierOverride(args.options.serviceTier)
    if (serviceTierOverride) params.serviceTier = serviceTierOverride
    return params
  }

  async start(args:Parameters<CodexRunnerTurns['buildTurnStartParams']>[0]) {
    if (this.canceled || this.turn || this.starting) throw Error('Turn unavailable')
    this.starting = args.threadId
    const payload = await this.sendRequest('turn/start',this.buildTurnStartParams(args))
    const {threadId,turnId} = extractRoutingIds(readRecord(payload) ?? {})
    if (!turnId || (threadId && threadId !== args.threadId)) throw Error('Invalid turn/start response')
    this.turn = {threadId:args.threadId,turnId}
    this.starting = undefined
    if (this.canceled) await this.sendRequest('turn/interrupt',this.turn)
    const pending = this.pendingNotifications
    this.pendingNotifications = []
    return pending
  }

  // Codex can deliver several notifications in the same read as the start
  // response, before its Promise continuation has bound the run to the turn.
  route(method:string,params:Fields,id?:string|number) {
    const routing = extractRoutingIds(params)
    if (this.canceled && (id !== undefined || !['turn/completed','turn/failed'].includes(method))) return 'reject'
    if (this.starting && (!routing.threadId || routing.threadId === this.starting)) {
      const now = Date.now()
      if (this.pendingNotifications.length >= 200 || now - (this.pendingNotifications[0]?.enqueuedAtMs ?? now) > 15000)
        throw Error('Turn never bound')
      this.pendingNotifications.push({method,params,id,enqueuedAtMs:now})
      return 'buffer'
    }
    if (!this.turn || (routing.threadId && routing.threadId !== this.turn.threadId) ||
        (routing.turnId && routing.turnId !== this.turn.turnId)) return 'reject'
    return 'deliver'
  }

  async steer(input:Fields[]) {
    const run = this.turn
    if (!run || this.canceled) throw Error('The active Codex turn is not ready for steering yet.')
    const steerParams = {threadId:run.threadId, expectedTurnId:run.turnId, input}
    const payload = await this.sendRequest('turn/steer',steerParams)
    const {turnId} = extractRoutingIds(readRecord(payload) ?? {})
    if (turnId && turnId !== run.turnId && this.turn === run) {
      run.turnId = turnId
      if (this.canceled) await this.sendRequest('turn/interrupt',run)
    }
  }

  async cancel() {
    if (this.canceled) return
    this.canceled = true
    if (this.turn) await this.sendRequest('turn/interrupt',this.turn)
  }
  finish() {
    this.turn = undefined
    this.pendingNotifications = []
  }
}
const runner = {CodexRunnerTurns,buildTurnInputItems}
module.exports = runner
export type Runner = typeof runner
