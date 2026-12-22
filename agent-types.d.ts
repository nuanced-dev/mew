import type {Local} from './local.cts'
export type Agent = ReturnType<Local>
export type AgentState = Awaited<ReturnType<Agent['invoke']>>
export type Start = Parameters<Agent['invoke']>[1] & {automation?:string, revisionId?:string}
