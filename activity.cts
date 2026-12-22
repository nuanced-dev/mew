// Desktop inline activity reducer. No provider or storage access.
import type { ActivityChatMessage, ActivityRunState, AppToolActivity, CollaborationAgentActivity, StatusUpdate } from './thread-types'
const uuid = () => crypto.randomUUID()
const THREAD_SESSION_STATUS = {
  reuse: { rawType: "thread/reuse", summary: "Reusing live thread" },
  resume: { rawType: "thread/resume", summary: "Resuming thread" },
  resumeFallback: { rawType: "thread/resume_fallback", summary: "Resume failed, started new thread" },
  toolsRefresh: { rawType: "thread/tools_refresh", summary: "Starting a thread with current tools" }
} as const;

const SESSION_STATUSES: ReadonlyArray<{ rawType: string; summary: string }> = Object.values(THREAD_SESSION_STATUS);

function isThreadSessionStatus(status: { rawType?: string }): boolean {
  return SESSION_STATUSES.some((session) => session.rawType === status.rawType);
}
const DEFAULT_DEDUPE_WINDOW_MS = 500;
const DEFAULT_WORKING_COOLDOWN_MS = 1200;

type TerminalActivityRunState = Exclude<ActivityRunState, "running">;

export interface TranscriptMessage {
  kind?: string;
  requestId?: string;
  timestamp: string;
  isStreaming?: boolean;
}

function isInlineActivityMessage(message: TranscriptMessage): message is ActivityChatMessage {
  return message.kind === "activity";
}



function applyStatusToInlineActivityMessages<M extends TranscriptMessage>(args: {
  status: StatusUpdate;
  requestId: string;
  chatMessages: Array<M | ActivityChatMessage>;
  dedupeWindowMs?: number;
  workingCooldownMs?: number;
  unprompted?: boolean;
}): void {
  const { status, requestId, chatMessages } = args;

  if (isThreadSessionStatus(status)) {
    return;
  }

  if (shouldSuppressGenericWebSearchStatus(status)) {
    return;
  }

  const eventTs = status.timestampMs ?? Date.now();
  const state = stateFromStatus(status);
  const dedupeWindowMs = args.dedupeWindowMs ?? DEFAULT_DEDUPE_WINDOW_MS;
  const workingCooldownMs = args.workingCooldownMs ?? DEFAULT_WORKING_COOLDOWN_MS;
  const isGenericWorkingFallback = status.summary === "Working";

  if (status.itemId) {
    const idx = findLastIndex(
      chatMessages,
      (message) => isInlineActivityMessage(message) && message.requestId === requestId && message.activityItemId === status.itemId
    );
    const existing = idx >= 0 ? chatMessages[idx] : undefined;
    if (existing && isInlineActivityMessage(existing)) {
      chatMessages[idx] = patchActivityMessage(existing, status, state, requestId, eventTs);
      return;
    }
  }

  const lastActivityIdx = findLastIndex(
    chatMessages,
    (message) => isInlineActivityMessage(message) && message.requestId === requestId
  );
  const lastActivityCandidate = lastActivityIdx >= 0 ? chatMessages[lastActivityIdx] : undefined;
  const lastActivity = lastActivityCandidate && isInlineActivityMessage(lastActivityCandidate) ? lastActivityCandidate : undefined;

  if (
    lastActivity &&
    !status.itemId &&
    isDuplicateActivity(lastActivity, status, eventTs, dedupeWindowMs)
  ) {
    chatMessages[lastActivityIdx] = patchActivityMessage(lastActivity, status, state, requestId, eventTs);
    return;
  }


  if (isGenericWorkingFallback && shouldSuppressGenericWorking(chatMessages, requestId, eventTs, workingCooldownMs)) {
    return;
  }

  const next = createActivityMessage(status, state, requestId, eventTs, args.unprompted);
  insertActivityMessage(next, chatMessages, requestId);
}

function settleRunningInlineActivityMessages<M extends TranscriptMessage>(args: {
  requestId: string;
  state: TerminalActivityRunState;
  chatMessages: Array<M | ActivityChatMessage>;
  timestampMs?: number;
}): number {
  const eventTs = args.timestampMs ?? Date.now();
  let settledCount = 0;

  for (let index = 0; index < args.chatMessages.length; index += 1) {
    const message = args.chatMessages[index];
    if (
      !isInlineActivityMessage(message) ||
      message.requestId !== args.requestId ||
      message.activityState !== "running"
    ) {
      continue;
    }

    args.chatMessages[index] = {
      ...message,
      timestamp: isoFromMs(eventTs),
      isStreaming: false,
      activityState: args.state,
      activityEndedAtMs: eventTs
    };
    settledCount += 1;
  }

  return settledCount;
}

function createActivityMessage(
  status: StatusUpdate,
  state: ActivityRunState,
  requestId: string,
  eventTs: number,
  unprompted?: boolean
): ActivityChatMessage {
  return {
    id: uuid(),
    role: "assistant",
    kind: "activity",
    content: "",
    timestamp: isoFromMs(eventTs),
    requestId,
    isStreaming: false,
    activityLabel: status.summary,
    activityState: state,
    activityPhase: status.phase,
    activityToolName: status.toolName,
    activityCommandPreview: status.commandPreview,
    activityCommandDisplay: status.commandDisplay,
    activityCommandCwd: status.commandCwd,
    activityToolOutput: status.toolOutput,
    activityFilePaths: status.filePaths,
    activityCollaboration: status.collaborationAgent,
    activityAppTool: status.appTool,
    activityRawType: status.rawType,
    activityItemType: status.itemType,
    activityItemId: status.itemId,
    activityStartedAtMs: eventTs,
    activityEndedAtMs: isTerminalState(state) ? eventTs : undefined,
    ...(unprompted ? { unprompted: true } : {})
  };
}

function patchActivityMessage(
  message: ActivityChatMessage,
  status: StatusUpdate,
  state: ActivityRunState,
  requestId: string,
  eventTs: number
): ActivityChatMessage {
  const startedAtMs = message.activityStartedAtMs ?? eventTs;
  return {
    ...message,
    role: "assistant",
    kind: "activity",
    content: "",
    timestamp: isoFromMs(eventTs),
    requestId,
    isStreaming: false,
    activityLabel: status.summary,
    activityState: state,
    activityPhase: status.phase,
    activityToolName: status.toolName,
    activityCommandPreview: status.commandPreview,
    activityCommandDisplay: status.commandDisplay ?? message.activityCommandDisplay,
    activityCommandCwd: status.commandCwd ?? message.activityCommandCwd,
    activityToolOutput: status.toolOutput ?? message.activityToolOutput,
    activityFilePaths: status.filePaths ?? message.activityFilePaths,
    activityCollaboration: mergeCollaborationAgentActivity(
      message.activityCollaboration,
      status.collaborationAgent
    ),
    activityAppTool: mergeAppToolActivity(message.activityAppTool, status.appTool),
    activityRawType: status.rawType,
    activityItemType: status.itemType,
    activityItemId: status.itemId ?? message.activityItemId,
    activityStartedAtMs: startedAtMs,
    activityEndedAtMs: isTerminalState(state) ? eventTs : undefined
  };
}

function mergeAppToolActivity(
  previous: AppToolActivity | undefined,
  next: AppToolActivity | undefined
): AppToolActivity | undefined {
  if (!next || !previous) {
    return next ?? previous;
  }
  return {
    ...next,
    thread: next.thread ?? previous.thread,
    details: next.details ?? previous.details
  };
}

function mergeCollaborationAgentActivity(
  previous: CollaborationAgentActivity | undefined,
  next: CollaborationAgentActivity | undefined
): CollaborationAgentActivity | undefined {
  if (!next) {
    return previous;
  }
  if (!previous) {
    return next;
  }
  return {
    tool: next.tool || previous.tool,
    prompt: next.prompt ?? previous.prompt,
    receiverThreadIds: next.receiverThreadIds.length > 0 ? next.receiverThreadIds : previous.receiverThreadIds,
    agentsStates: {
      ...previous.agentsStates,
      ...next.agentsStates
    }
  };
}

function insertActivityMessage(message: ActivityChatMessage, chatMessages: TranscriptMessage[], requestId: string): void {
  const requestIdx = findLastIndex(chatMessages, (candidate) => candidate.requestId === requestId);
  if (requestIdx >= 0) {
    const lastRequestMessage = chatMessages[requestIdx];
    if (lastRequestMessage && lastRequestMessage.kind === "text" && lastRequestMessage.isStreaming === true) {
      lastRequestMessage.isStreaming = false;
    }
    chatMessages.splice(requestIdx + 1, 0, message);
    return;
  }
  chatMessages.push(message);
}

function shouldSuppressGenericWorking(
  chatMessages: TranscriptMessage[],
  requestId: string,
  eventTs: number,
  cooldownMs: number
): boolean {
  const lastWorkingIdx = findLastIndex(
    chatMessages,
    (message) =>
      isInlineActivityMessage(message) &&
      message.requestId === requestId &&
      message.activityLabel === "Working"
  );
  if (lastWorkingIdx < 0) {
    return false;
  }
  const last = chatMessages[lastWorkingIdx];
  if (!last || !isInlineActivityMessage(last)) {
    return false;
  }
  const lastTimestamp = timestampMs(last);
  return Math.abs(eventTs - lastTimestamp) <= cooldownMs;
}

function shouldSuppressGenericWebSearchStatus(status: StatusUpdate): boolean {
  return (
    normalizeItemType(status.itemType) === "websearch" &&
    status.summary === "Searching web" &&
    status.rawType !== "item/completed"
  );
}

function isDuplicateActivity(
  last: ActivityChatMessage,
  status: StatusUpdate,
  eventTs: number,
  dedupeWindowMs: number
): boolean {
  if (last.activityLabel !== status.summary) {
    return false;
  }
  if (last.activityToolName !== status.toolName) {
    return false;
  }
  if (last.activityCommandPreview !== status.commandPreview) {
    return false;
  }
  if (!stringArraysEqual(last.activityFilePaths, status.filePaths)) {
    return false;
  }
  if (status.commandDisplay !== undefined && last.activityCommandDisplay !== status.commandDisplay) {
    return false;
  }
  if (status.commandCwd !== undefined && last.activityCommandCwd !== status.commandCwd) {
    return false;
  }
  if (last.activityItemType !== status.itemType) {
    return false;
  }
  if (last.activityRawType !== status.rawType) {
    return false;
  }
  const lastTs = timestampMs(last);
  return Math.abs(eventTs - lastTs) <= dedupeWindowMs;
}

function stringArraysEqual(left: string[] | undefined, right: string[] | undefined): boolean {
  if (!left && !right) {
    return true;
  }
  if (!left || !right || left.length !== right.length) {
    return false;
  }
  const leftValues = [...left].sort();
  const rightValues = [...right].sort();
  return leftValues.every((value, index) => value === rightValues[index]);
}

function stateFromStatus(status: StatusUpdate): ActivityRunState {
  if (status.phase === "error" || status.appTool?.failed) {
    return "failed";
  }
  if (status.phase === "done") {
    return status.summary.toLowerCase() === "canceled" ? "canceled" : "completed";
  }
  if (status.rawType === "item/completed") {
    return "completed";
  }
  return "running";
}

function isTerminalState(state: ActivityRunState): boolean {
  return state !== "running";
}

function timestampMs(message: TranscriptMessage): number {
  const parsed = Date.parse(message.timestamp);
  if (Number.isFinite(parsed)) {
    return parsed;
  }
  if (isInlineActivityMessage(message)) {
    return message.activityStartedAtMs ?? message.activityEndedAtMs ?? 0;
  }
  return 0;
}

function isoFromMs(timestampMs: number): string {
  return new Date(timestampMs).toISOString();
}

function findLastIndex<T>(items: T[], predicate: (item: T) => boolean): number {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    if (predicate(items[index])) {
      return index;
    }
  }
  return -1;
}

function normalizeItemType(itemType: string | undefined): string {
  return itemType ? itemType.replace(/[\s_-]+/g, "").toLowerCase() : "";
}

const activity = {applyStatusToInlineActivityMessages, settleRunningInlineActivityMessages}
module.exports = activity
export type Activity = typeof activity
