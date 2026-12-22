// Desktop message types used by the encrypted Mew history.
type ISODateString = string
export type AssistantMessagePhase = "commentary" | "final_answer";
export interface CollaborationAgentActivityState {
  status: string;
  message?: string;
}

export interface CollaborationAgentActivity {
  tool: string;
  prompt?: string;
  receiverThreadIds: string[];
  agentsStates: Record<string, CollaborationAgentActivityState>;
}

export type ActivityRunState = "running" | "completed" | "failed" | "canceled";

export interface AppToolActivityDetail {
  label: string;
  value: string;
}

export interface AppToolActivity {
  tool: string;
  thread?: { workspaceId: string; threadId: string };
  details?: AppToolActivityDetail[];
  result?: string;
  failed?: boolean;
}

export interface ActivityChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: ISODateString;
  requestId?: string;
  error?: string;
  kind: "activity";
  isStreaming: false;
  activityLabel: string;
  activityState: ActivityRunState;
  activityPhase?: string;
  activityToolName?: string;
  activityCommandPreview?: string;
  activityCommandDisplay?: string;
  activityCommandCwd?: string;
  activityToolOutput?: string;
  activityFilePaths?: string[];
  activityCollaboration?: CollaborationAgentActivity;
  activityAppTool?: AppToolActivity;
  activityRawType?: string;
  activityItemType?: string;
  activityItemId?: string;
  activityStartedAtMs?: number;
  activityEndedAtMs?: number;
  unprompted?: boolean;
}
export interface StatusUpdate {
  phase: string;
  summary: string;
  toolName?: string;
  commandPreview?: string;
  commandDisplay?: string;
  commandCwd?: string;
  commandIntent?: CommandIntent;
  toolOutput?: string;
  filePaths?: string[];
  collaborationAgent?: CollaborationAgentActivity;
  appTool?: AppToolActivity;
  rawType?: string;
  itemType?: string;
  itemId?: string;
  timestampMs?: number;
}

export type CommandIntent = "read" | "search";

export interface TextMessage {
  id:string
  role:'user'|'assistant'
  kind:'text'
  requestId:string
  timestamp:string
  content:string
  agentMessageItemId?:string
  assistantMessagePhase?:AssistantMessagePhase
  isStreaming?:boolean
  unprompted?:boolean
}
export type ChatMessage = ActivityChatMessage | TextMessage | (Omit<TextMessage,'kind'> & {kind:'user_input_response'})
