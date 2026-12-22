import type {Local} from './local.cts'
import type {Schedule} from './schedule.cts'
export type Agent = ReturnType<Local>
export type AgentState = Awaited<ReturnType<Agent['invoke']>>
export interface Project {id:string, name:string, path?:string, source?:string, branch?:string, repository?:string}
export interface Run {
  id:string
  project:string
  group?:string
  scope?:string
  name:string
  prompt:string
  automation?:string
  revisionId?:string
  active:boolean
  status:string
  at:number
  output:string
  progress?:string
  report?:{outcome:string, summary:string}
}
export interface Job {
  id:string
  name:string
  project:string
  prompt:string
  model:string
  enabled:boolean
  schedule:Schedule | null
  history:{at:number, trigger:string, status:string, runId?:string}[]
  memory?:string
  next?:number
}
interface Priority {id:string, title:string, done:boolean, run?:string}
export interface Home {
  projects:Project[]
  runs:Run[]
  sessions: Record<string, string | {id:string, signature:string}>
  selected:string
  threadBooks?:Record<string,{current:string,entries:{id:string,name:string}[]}>
  days?:Record<string,{revision:string,items:Priority[]}>
  automations?:Job[]
  repository?:string
  automationModel?:string
  childModel?:string
  approval?:string
}
export type Start = Parameters<Agent['invoke']>[1] & {automation?:string, revisionId?:string}
export type Spec = (name:string, description:string, properties?:Record<string,unknown>, required?:string[]) => unknown
export type Args = Record<string,unknown>
