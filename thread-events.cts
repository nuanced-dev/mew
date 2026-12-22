// Desktop Codex item notifications. Provider admission and RPC ownership stay in local.cts.
import type { StatusUpdate, AssistantMessagePhase } from './thread-types'
type Fields = Record<string,unknown>
type Stream = ReturnType<import('./thread-engine.cts').Engine['threadEngine']>
function readString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}
function normalizeAssistantMessagePhase(value: unknown): AssistantMessagePhase | undefined {
  return value === "commentary" || value === "final_answer" ? value : undefined;
}
function extractDeltaText(params: Record<string, unknown>, item: Record<string, unknown>): string | undefined {
  const deltaObj = params.delta as Record<string, unknown> | undefined;
  if (deltaObj) {
    const text = readString(deltaObj.text) || readString(deltaObj.content);
    if (text) {
      return text;
    }
  }

  return (
    readString(params.delta) ||
    readString(params.text) ||
    readString(params.content) ||
    readString(item.text) ||
    readString(item.content) ||
    readString(((params.message as Record<string, unknown> | undefined) ?? {}).text)
  );
}
function extractItemId(params: Record<string, unknown>, item: Record<string, unknown>): string | undefined {
  return (
    readString(item.id) ||
    readString(params.itemId) ||
    readString(item.itemId)
  );
}
// Desktop's command display and tool text extraction. Keep raw structured payloads out of history.
const TOOL_OUTPUT_MAX_LENGTH = 8000
function cleanCommandPreview(command: string | undefined): string | undefined {
  if (!command) {
    return undefined;
  }

  const unwrapped = unwrapShellWrappedCommand(command).trim();
  return unwrapped.length > 0 ? unwrapped : command;
}

function unwrapShellWrappedCommand(command: string): string {
  const shellMatch = command.match(/^\S*(?:bash|zsh)\s+.*?-\w*c\w*\s+(['"])(.*)\1$/s);
  return shellMatch ? shellMatch[2] : command;
}

function extractToolCallOutput(item: Record<string, unknown>): string | undefined {
  const text =
    readToolOutputText(item.aggregated_output) ??
    readToolOutputText(item.aggregatedOutput) ??
    readToolOutputText(item.output) ??
    readToolOutputText(item.result) ??
    readToolOutputText(item.error);
  const trimmed = text?.trim();
  if (!trimmed) {
    return undefined;
  }
  if (trimmed.length <= TOOL_OUTPUT_MAX_LENGTH) {
    return trimmed;
  }
  return `${trimmed.slice(0, TOOL_OUTPUT_MAX_LENGTH)}\n… (output truncated)`;
}

function readToolOutputText(value: unknown): string | undefined {
  if (typeof value === "string") {
    return value.trim().length > 0 ? value : undefined;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  const record = value as Fields
  if (Array.isArray(record.content)) return record.content.flatMap(block =>
    block && typeof block === 'object' && 'text' in block && typeof block.text === 'string' ? [block.text] : []).join('\n')
  for (const key of ['output', 'text', 'value', 'message']) {
    if (typeof record[key] === 'string') return record[key]
  }
}


function describeItemStatus(method:string,itemType:string,item:Fields,cwd:string):StatusUpdate|undefined {
  const done = method === 'item/completed'
  const failed = item.status === 'failed' || item.status === 'declined' || item.success === false ||
    (typeof item.exitCode === 'number' && item.exitCode !== 0)
  const toolOutput = done ? extractToolCallOutput(item) : undefined
  switch (itemType.replaceAll('_','').toLowerCase()) {
    case 'commandexecution': {
      const commandDisplay = cleanCommandPreview(readString(item.command))
      return {phase:failed?'error':'running_command',summary:item.status === 'declined'?'Command declined':failed?'Command failed':done?'Command completed':'Running command',
        commandDisplay,commandPreview:commandDisplay?.slice(0,80),commandCwd:readString(item.cwd) ?? cwd,toolOutput}
    }
    case 'filechange':
    case 'workspacepatch':
    case 'workspaceedit':
    case 'fileedit':
    case 'applypatch': {
      const filePaths = Array.isArray(item.changes) ? item.changes.flatMap(change =>
        change && typeof change.path === 'string' ? [change.path] : []) : []
      return {phase:failed?'error':'editing_files',summary:item.status === 'declined'?'Edit declined':failed?'Edit failed':done?'Files edited':'Editing files',filePaths}
    }
    case 'mcptoolcall':
    case 'toolcall':
    case 'dynamictoolcall':
      return {phase:failed?'error':'tool_call',summary:failed?'Tool failed':done?'Tool completed':'Calling tool',
        toolName:readString(item.tool) ?? readString(item.tool_name),toolOutput}
    case 'websearch': return {phase:'web_search',summary:done?'Web search completed':'Searching web'}
    case 'reasoning': return {phase:'thinking',summary:done?'Finished thinking':'Thinking'}
    case 'plan': return {phase:'planning',summary:done?'Plan updated':'Updating plan',toolOutput:readString(item.text)}
  }
}

async function handleNotification(run:Stream,method:string,params:Fields,cwd:string) {
  if (!method.startsWith('item/')) return
  const item = ((params.item as Record<string, unknown> | undefined) ?? params) as Record<string, unknown>;
  const itemType = readString(item.type) || readString(params.itemType) || "";
  const normalizedItemType = itemType.replaceAll("_", "").toLowerCase();
  const itemId = extractItemId(params, item);
  if (method === "item/started" || method === "item/updated" || method === "item/completed") {
    const update =
      describeItemStatus(method,itemType,item,cwd) ||
      fallbackStatusForUnmappedItemStarted({
        method,
        itemType,
        statusUpdate: input => input
      });
    if (update) {
      run.onStatus( {
        ...update,
        rawType: method,
        itemType,
        itemId,
        timestampMs: Date.now()
      });
    }
  }

  if (method === "item/agentMessage/delta") {
    const delta = extractDeltaText(params, item);
    if (!delta || !run) {
      return;
    }

    const isNewItem = itemId && !run.agentMessageTextByItemId.has(itemId);
    if (itemId) {
      const previous = run.agentMessageTextByItemId.get(itemId) ?? "";
      run.agentMessageTextByItemId.set(itemId, `${previous}${delta}`);
    }
    if (isNewItem) {
      run.agentMessageItemCount += 1;
    }

    await run.onAgentMessageDelta(itemId,delta)
    return
  }
  if (method === "item/completed" && normalizedItemType === "agentmessage") {
    const finalText = readString(item.text);
    if (!finalText || !itemId || !run?.onAgentMessageFinal) {
      return;
    }
    const deltaText = run.agentMessageTextByItemId.get(itemId) ?? "";
    run.agentMessageTextByItemId.delete(itemId);
    run.onAgentMessageFinal(itemId, finalText, deltaText, normalizeAssistantMessagePhase(item.phase));
  }
}
function fallbackStatusForUnmappedItemStarted(args: {
  method: string;
  itemType: string;
  statusUpdate: (input: {
    phase: string;
    summary: string;
    toolName?: string;
    commandPreview?: string;
    commandDisplay?: string;
    commandCwd?: string;
    rawType?: string;
    itemType?: string;
    itemId?: string;
  }) => StatusUpdate;
}): StatusUpdate | undefined {
  if (args.method !== "item/started") {
    return undefined;
  }
  const summary = describeFallbackItemStartedSummary(args.itemType);
  if (!summary) {
    return undefined;
  }
  return args.statusUpdate({ phase: "working", summary, itemType: args.itemType });
}

function describeFallbackItemStartedSummary(itemType: string): string | undefined {
  const raw = itemType.trim();
  if (!raw) {
    return undefined;
  }
  const normalized = raw.replaceAll("_", "").toLowerCase();
  if (
    normalized === "agentmessage" ||
    normalized === "usermessage" ||
    normalized === "plan" ||
    normalized === "reasoning"
  ) {
    return undefined;
  }
  const words = raw
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim();
  if (!words) {
    return undefined;
  }
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

module.exports = {handleNotification}
export type Events = {handleNotification:typeof handleNotification}
