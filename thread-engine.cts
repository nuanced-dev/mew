// Desktop thread engine with a local, single-run host. The owning Home supervisor
// persists snapshots and checks the selected workspace before accepting responses.
import type { ChatMessage, TextMessage, AssistantMessagePhase, StatusUpdate } from './thread-types'
import type { Decision } from './home-types'
const {applyStatusToInlineActivityMessages, settleRunningInlineActivityMessages}:import('./activity.cts').Activity = require('./activity.cjs')
const uuid = () => crypto.randomUUID()
const nowIso = () => new Date().toISOString()
const isTextMessage = (m:ChatMessage):m is TextMessage => m.kind === 'text'
type Question = {id:string, question:string, header?:string, isSecret?:boolean}
type UserInputRequest = {id:string, questions:Question[]}
type UserInputAnswerMap = Record<string,{answers:string[]}>
type ApprovalResponse = {decision:'accept'|'decline'}
type PendingPrompt = ({kind:'approval', request:Decision & {id:string}} |
  {kind:'user_input', request:UserInputRequest}) & {rpcId:string|number}
type PromptResponseOwner = {workspaceId:string,specId:string}
type ActiveChatRunState = PromptResponseOwner & {requestId:string,unprompted?:boolean,finalAssistantText?:string,finalReplyText?:string}
interface SpecUiState extends PendingPromptQueue<PendingPrompt> {
  chatMessages:ChatMessage[]
  activeRequestId?:string
  isStreaming:boolean
}
interface ChatDomainContext {
  getActiveChatRun(id:string):ActiveChatRunState|undefined
  allActiveChatRuns():ActiveChatRunState[]
  getSpecUi(workspaceId:string,threadId:string):SpecUiState|undefined
  markTranscriptChanged():void
  codexRespondToApproval(id:string,response:ApprovalResponse,runId:string):void
  codexRespondToUserInput(id:string,answers:UserInputAnswerMap,runId:string):void
}
type RunResolutionContext = ChatDomainContext
const pending = new WeakMap<object, Promise<unknown>>();
async function withDispatchLock<T>(
  key: object,
  action: () => Promise<T>,
): Promise<T> {
  const previous = pending.get(key) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(action);
  pending.set(key, next);
  try {
    return await next;
  } finally {
    if (pending.get(key) === next) pending.delete(key);
  }
}
export interface QueuedPrompt {
  kind: string;
  request: { id: string };
}

export interface PendingPromptQueue<P extends QueuedPrompt> {
  pendingPrompt?: P;
  pendingPromptQueue: P[];
}

function findPendingPrompt<P extends QueuedPrompt>(queue: PendingPromptQueue<P>, requestId: string, kind?: P["kind"]): P | undefined {
  const matches = (prompt: P) => prompt.request.id === requestId && (kind === undefined || prompt.kind === kind);
  if (queue.pendingPrompt && matches(queue.pendingPrompt)) return queue.pendingPrompt;
  return queue.pendingPromptQueue.find(matches);
}

function enqueuePendingPrompt<P extends QueuedPrompt>(queue: PendingPromptQueue<P>, prompt: P): { alreadyPending: boolean } {
  const alreadyPending = Boolean(findPendingPrompt(queue, prompt.request.id, prompt.kind));
  if (!queue.pendingPrompt) queue.pendingPrompt = prompt;
  else queue.pendingPromptQueue.push(prompt);
  return { alreadyPending };
}

function resolvePendingPrompt<P extends QueuedPrompt>(queue: PendingPromptQueue<P>, prompt: P): void {
  if (queue.pendingPrompt !== prompt) {
    queue.pendingPromptQueue = queue.pendingPromptQueue.filter((queued) => queued !== prompt);
    if (queue.pendingPrompt) return;
  }
  const [next, ...rest] = queue.pendingPromptQueue;
  queue.pendingPrompt = next;
  queue.pendingPromptQueue = rest;
}

function clearPendingPrompts<P extends QueuedPrompt>(queue: PendingPromptQueue<P>): P[] {
  const cleared = [...(queue.pendingPrompt ? [queue.pendingPrompt] : []), ...queue.pendingPromptQueue];
  queue.pendingPrompt = undefined;
  queue.pendingPromptQueue = [];
  return cleared;
}
const INPUT_PROMPT_DISMISSED_MESSAGE = "Input prompt dismissed.";
const USER_INPUT_WRAP_THRESHOLD = 80;
function findAssistantTextSegmentIndex(messages: ChatMessage[], requestId: string, itemId?: string): number {
  return findLastIndex(
    messages,
    (message) =>
      message.role === "assistant" &&
      message.requestId === requestId &&
      isTextMessage(message) &&
      message.agentMessageItemId === itemId
  );
}

function createAssistantTextSegment(
  requestId: string,
  content: string,
  options?: {
    itemId?: string;
    isStreaming?: boolean;
    phase?: AssistantMessagePhase;
    unprompted?: boolean;
  }
): ChatMessage {
  return {
    id: uuid(),
    role: "assistant",
    kind: "text",
    content,
    timestamp: nowIso(),
    requestId,
    isStreaming: options?.isStreaming ?? true,
    agentMessageItemId: options?.itemId,
    assistantMessagePhase: options?.phase,
    ...(options?.unprompted ? { unprompted: true } : {})
  };
}

function appendAssistantTextSegment(
  messages: ChatMessage[],
  requestId: string,
  content: string,
  options?: {
    itemId?: string;
    isStreaming?: boolean;
    phase?: AssistantMessagePhase;
    unprompted?: boolean;
  }
): void {
  messages.push(createAssistantTextSegment(requestId, content, options));
}

function isCanceledStatus(status: StatusUpdate): boolean {
  return status.phase === "done" && status.summary.trim().toLowerCase() === "canceled";
}

function assertSteerableTurn(specUi: SpecUiState, requestId: string): void {
  if (!specUi.isStreaming) {
    throw new Error("No active Codex turn is available to steer.");
  }
  if (specUi.activeRequestId !== requestId) {
    throw new Error("The active Codex turn changed before steering could be sent.");
  }
  if (specUi.pendingPrompt) {
    throw new Error("Resolve the pending approval or user input before steering.");
  }
}

function findLastIndex<T>(items: T[], predicate: (item: T) => boolean): number {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    if (predicate(items[index])) {
      return index;
    }
  }
  return -1;
}
async function applyToken(
  ctx: RunResolutionContext,
  delta: string,
  requestId: string,
  itemId?: string
): Promise<void> {
  const run = ctx.getActiveChatRun(requestId);
  if (!run) {
    return;
  }
  const specUi = ctx.getSpecUi(run.workspaceId, run.specId);
  if (!specUi) {
    return;
  }
  const targetMessages = specUi.chatMessages;
  const lastRequestMessageIndex = findLastIndex(targetMessages, (message) => message.requestId === requestId);
  const lastRequestMessage = lastRequestMessageIndex >= 0 ? targetMessages[lastRequestMessageIndex] : undefined;
  const matchingTextMessageIndex =
    itemId === undefined
      ? lastRequestMessage && isTextMessage(lastRequestMessage) && lastRequestMessage.isStreaming === true
        ? lastRequestMessageIndex
        : -1
      : findAssistantTextSegmentIndex(targetMessages, requestId, itemId);
  const matchingTextMessage =
    matchingTextMessageIndex >= 0 ? targetMessages[matchingTextMessageIndex] : undefined;
  const canAppendToStreamingText =
    Boolean(matchingTextMessage && isTextMessage(matchingTextMessage) && matchingTextMessage.isStreaming === true);
  const normalizedDelta = canAppendToStreamingText ? delta : delta.replace(/^\n+/, "");
  if (!normalizedDelta) {
    return;
  }

  if (canAppendToStreamingText && matchingTextMessage && isTextMessage(matchingTextMessage)) {
    matchingTextMessage.content += normalizedDelta;
    matchingTextMessage.isStreaming = true;
    if (itemId) {
      matchingTextMessage.agentMessageItemId = itemId;
    }
  } else if (itemId && matchingTextMessageIndex >= 0) {
    return;
  } else if (lastRequestMessageIndex >= 0) {
    targetMessages.splice(
      lastRequestMessageIndex + 1,
      0,
      createAssistantTextSegment(requestId, normalizedDelta, { itemId, unprompted: run.unprompted })
    );
  } else {
    appendAssistantTextSegment(targetMessages, requestId, normalizedDelta, { itemId, unprompted: run.unprompted });
  }

  ctx.markTranscriptChanged();
}

function applyStatusUpdate(
  ctx: RunResolutionContext,
  requestId: string,
  status: StatusUpdate
): void {
  const run = ctx.getActiveChatRun(requestId);
  if (!run) {
    return;
  }
  const specUi = ctx.getSpecUi(run.workspaceId, run.specId);
  if (!specUi) {
    return;
  }
  if (!isCanceledStatus(status)) {
    applyStatusToInlineActivityMessages({
      status,
      requestId,
      chatMessages: specUi.chatMessages,
      unprompted: run.unprompted
    });
  }
  ctx.markTranscriptChanged();
}
function applyAgentMessageFinal(
  ctx: RunResolutionContext,
  requestId: string,
  itemId: string | undefined,
  finalText: string,
  deltaText: string,
  phase?: AssistantMessagePhase
): void {
  const run = ctx.getActiveChatRun(requestId);
  if (!run) {
    return;
  }
  const specUi = ctx.getSpecUi(run.workspaceId, run.specId);
  if (!specUi) {
    return;
  }
  const targetMessages = specUi.chatMessages;
  const idx =
    itemId === undefined
      ? findLastIndex(
          targetMessages,
          (message) =>
            message.role === "assistant" &&
            message.requestId === requestId &&
            isTextMessage(message) &&
            message.isStreaming === true
        )
      : findAssistantTextSegmentIndex(targetMessages, requestId, itemId);
  if (idx < 0) {
    recordFinalAssistantText(run, finalText, phase);
    appendAssistantTextSegment(targetMessages, requestId, finalText, { itemId, isStreaming: false, phase, unprompted: run.unprompted });
    ctx.markTranscriptChanged();
    return;
  }

  const targetMessage = targetMessages[idx];
  if (!isTextMessage(targetMessage)) {
    return;
  }

  if (itemId) {
    targetMessage.agentMessageItemId = itemId;
  }
  if (phase) {
    targetMessage.assistantMessagePhase = phase;
  }

  if (finalText === deltaText) {
    recordFinalAssistantText(run, finalText, targetMessage.assistantMessagePhase);
    targetMessage.isStreaming = false;
    ctx.markTranscriptChanged();
    return;
  }

  if (!deltaText) {
    targetMessage.content = finalText;
    recordFinalAssistantText(run, finalText, targetMessage.assistantMessagePhase);
    targetMessage.isStreaming = false;
    ctx.markTranscriptChanged();
    return;
  }

  const content = targetMessage.content;
  const endsWithDelta = content.endsWith(deltaText);
  const position = endsWithDelta ? Math.max(0, content.length - deltaText.length) : content.lastIndexOf(deltaText);
  if (position !== -1) {
    const before = targetMessage.content.slice(0, position);
    const after = targetMessage.content.slice(position + deltaText.length);
    targetMessage.content = `${before}${finalText}${after}`;
  } else {
    targetMessage.content = finalText;
  }
  recordFinalAssistantText(run, targetMessage.content, targetMessage.assistantMessagePhase);
  targetMessage.isStreaming = false;

  ctx.markTranscriptChanged();
}

function recordFinalAssistantText(
  run: ActiveChatRunState,
  text: string,
  phase: AssistantMessagePhase | undefined
): void {
  const visible = text;
  run.finalAssistantText = visible;
  if (phase !== "commentary" && visible.trim()) {
    run.finalReplyText = visible;
  }
}
type PendingPromptOfKind<K extends PendingPrompt["kind"]> = Extract<PendingPrompt, { kind: K }>;

type PendingPromptResolution<TPrompt extends PendingPrompt = PendingPrompt> = {
  run: ActiveChatRunState;
  specUi: SpecUiState;
  prompt: TPrompt;
};

async function appendUserInputResponseToTranscript(
  ctx: ChatDomainContext,
  resolution: PendingPromptResolution,
  request: UserInputRequest,
  answers: UserInputAnswerMap
): Promise<void> {
  const content = isEmptyUserInputAnswerMap(answers)
    ? INPUT_PROMPT_DISMISSED_MESSAGE
    : formatUserInputResponseTranscript(request, answers);
  if (!content) {
    return;
  }

  resolution.specUi.chatMessages.push({
    id: uuid(),
    role: "user",
    kind: "user_input_response",
    requestId: resolution.run.requestId,
    timestamp: nowIso(),
    content
  });
  ctx.markTranscriptChanged();
}
function resolvePendingPromptForRequest<K extends PendingPrompt["kind"]>(
  ctx: ChatDomainContext,
  requestId: string,
  owner: PromptResponseOwner | undefined,
  kind: K
): PendingPromptResolution<PendingPromptOfKind<K>> | undefined {
  const candidates = resolvePendingPromptCandidates(ctx, requestId, owner, kind);
  if (candidates.length === 1) {
    return candidates[0];
  }
  if (candidates.length > 1) {
    console.warn("[chatDomain] Ambiguous pending prompt response; leaving prompts pending.", {
      requestId,
      kind,
      workspaceId: owner?.workspaceId,
      specId: owner?.specId,
      candidateCount: candidates.length
    });
  }
  return undefined;
}

function resolvePendingPromptCandidates<K extends PendingPrompt["kind"]>(
  ctx: ChatDomainContext,
  requestId: string,
  owner: PromptResponseOwner | undefined,
  kind: K
): PendingPromptResolution<PendingPromptOfKind<K>>[] {
  const candidates: PendingPromptResolution<PendingPromptOfKind<K>>[] = [];
  for (const run of ctx.allActiveChatRuns()) {
    if (owner?.workspaceId && run.workspaceId !== owner.workspaceId) {
      continue;
    }
    if (owner?.specId && run.specId !== owner.specId) {
      continue;
    }
    const specUi = ctx.getSpecUi(run.workspaceId, run.specId);
    if (!specUi) {
      continue;
    }
    const prompt = findPendingPrompt(specUi, requestId, kind);
    if (prompt) {
      candidates.push({ run, specUi, prompt: prompt as PendingPromptOfKind<K> });
    }
  }
  return candidates;
}

function isEmptyUserInputAnswerMap(answers: UserInputAnswerMap): boolean {
  return Object.keys(answers).length === 0;
}

function formatUserInputResponseTranscript(request: UserInputRequest, answers: UserInputAnswerMap): string | undefined {
  const lines: string[] = [];
  for (const question of request.questions) {
    const label = userInputQuestionLabel(question);
    if (!label) {
      continue;
    }

    const rawAnswers = answers[question.id]?.answers;
    const normalizedAnswers = Array.isArray(rawAnswers)
      ? rawAnswers
          .map((rawAnswer) => normalizeUserInputAnswer(rawAnswer))
          .filter((answer) => answer.length > 0)
      : [];
    if (normalizedAnswers.length === 0) {
      continue;
    }

    const value = question.isSecret ? "[hidden]" : normalizedAnswers.join(", ");
    if (!question.isSecret && value.length > USER_INPUT_WRAP_THRESHOLD) {
      lines.push(`- ${label}:`);
      lines.push(`  ${value}`);
      continue;
    }
    lines.push(`- ${label}: ${value}`);
  }

  if (lines.length === 0) {
    return undefined;
  }
  return `Input decisions:\n${lines.join("\n")}`;
}

function userInputQuestionLabel(question: UserInputRequest["questions"][number]): string | undefined {
  const header = question.header?.trim();
  if (header) {
    return header;
  }
  const prompt = question.question?.trim();
  return prompt ? prompt : undefined;
}

function normalizeUserInputAnswer(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

async function respondToApproval(
  ctx: ChatDomainContext,
  requestId: string,
  response: ApprovalResponse,
  owner?: PromptResponseOwner,
): Promise<void> {
  const resolution = resolvePendingPromptForRequest(ctx, requestId, owner, "approval");
  if (!resolution || resolution.specUi.pendingPrompt !== resolution.prompt) throw Error("Prompt changed");
  ctx.codexRespondToApproval(requestId, response, resolution.run.requestId);
  resolvePendingPrompt(resolution.specUi, resolution.prompt);
}

async function respondToUserInput(
  ctx: ChatDomainContext,
  requestId: string,
  answers: UserInputAnswerMap,
  owner?: PromptResponseOwner,
): Promise<void> {
  const resolution = resolvePendingPromptForRequest(ctx, requestId, owner, "user_input");
  if (!resolution || resolution.specUi.pendingPrompt !== resolution.prompt) throw Error("Prompt changed");
  ctx.codexRespondToUserInput(requestId, answers, resolution.run.requestId);
  resolvePendingPrompt(resolution.specUi, resolution.prompt);
  await appendUserInputResponseToTranscript(ctx, resolution, resolution.prompt.request, answers);
}

// One Desktop run owns one provider and one UI queue. Never persist RPC IDs or
// unresolved permissions. A restart settles the transcript and requires a fresh turn.
function settle(chatMessages:ChatMessage[], requestId:string, state:'completed'|'canceled'|'failed') {
  settleRunningInlineActivityMessages({chatMessages, requestId, state})
  for (const row of chatMessages) if (row.requestId === requestId) row.isStreaming = false
}
function threadEngine(owner:PromptResponseOwner, requestId:string, send:(message:Record<string,unknown>)=>void) {
  const run:ActiveChatRunState = {...owner,requestId}
  const ui:SpecUiState = {activeRequestId:requestId,isStreaming:true,chatMessages:[],pendingPromptQueue:[]}
  let snapshot:ChatMessage[]|undefined
  function respond(token:string,result:unknown,runId:string) {
    const current = ui.pendingPrompt
    if (!ui.isStreaming || runId !== requestId || !current || current.request.id !== token) throw Error('Prompt expired')
    send({id:current.rpcId,result})
  }
  const ctx:ChatDomainContext = {
    getActiveChatRun:id => ui.isStreaming && id === requestId ? run : undefined,
    allActiveChatRuns:() => ui.isStreaming ? [run] : [],
    getSpecUi:(workspace,thread) => workspace === owner.workspaceId && thread === owner.specId ? ui : undefined,
    markTranscriptChanged:() => { snapshot = undefined },
    codexRespondToApproval:respond,
    codexRespondToUserInput:(id,answers,runId) => respond(id,{answers},runId)
  }
  return {
    agentMessageTextByItemId:new Map<string,string>(),
    agentMessageItemCount:0,
    onAgentMessageDelta(itemId:string|undefined,delta:string) { return applyToken(ctx,delta,requestId,itemId) },
    onAgentMessageFinal(itemId:string,text:string,delta:string,phase?:AssistantMessagePhase) {
      applyAgentMessageFinal(ctx,requestId,itemId,text,delta,phase)
    },
    onStatus(status:StatusUpdate) { applyStatusUpdate(ctx,requestId,status) },
    get output() {
      const last = ui.chatMessages.findLast(m => m.role === 'assistant' && m.kind === 'text')
      return last?.isStreaming ? last.content : run.finalReplyText ?? run.finalAssistantText ?? last?.content ?? ''
    },
    get messages() { return snapshot ??= structuredClone(ui.chatMessages) },
    enqueue(prompt:PendingPrompt) {
      if (!ui.isStreaming || ui.pendingPromptQueue.length >= 16) throw Error('Prompt queue unavailable')
      enqueuePendingPrompt(ui,prompt)
    },
    get prompt() { return ui.pendingPrompt },
    approve(token:string,decision:'accept'|'decline') {
      return respondToApproval(ctx,token,{decision},owner)
    },
    answer(token:string,responses:string[]) {
      const prompt = ui.pendingPrompt
      if (prompt?.kind !== 'user_input') throw Error('Question expired')
      const answers = Object.fromEntries(prompt.request.questions.map((q,index)=>{
        const answer = responses[index]?.trim()
        if (!answer) throw Error('Missing answer')
        return [q.id,{answers:[answer]}]
      }))
      return respondToUserInput(ctx,token,answers,owner)
    },
    async steer(message:string,dispatch:()=>Promise<void>) {
      return withDispatchLock(ui,async ()=>{
        assertSteerableTurn(ui,requestId)
        await dispatch()
        ui.chatMessages.push({id:uuid(),role:'user',kind:'text',content:message.trim(),timestamp:nowIso(),requestId})
        ctx.markTranscriptChanged()
      })
    },
    cancel() {
      for (const prompt of clearPendingPrompts(ui))
        if (prompt.kind === 'approval') send({id:prompt.rpcId,result:{decision:'decline'}})
    },
    finish(state:'completed'|'canceled'|'failed') {
      if (!ui.isStreaming) return
      clearPendingPrompts(ui)
      ui.isStreaming = false
      ui.activeRequestId = undefined
      settle(ui.chatMessages,requestId,state)
      ctx.markTranscriptChanged()
    }
  }
}
const engine = {threadEngine,settle,withDispatchLock}
module.exports = engine
export type Engine = typeof engine
