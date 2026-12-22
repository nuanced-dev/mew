declare const module: {exports: unknown}
interface SessionDisplay {
  choices: {value: string, label: string, disabled?: boolean}[]
  session?: string | null
  mode: string
  locked: boolean
  text: string
  placeholder: string
  canSend: boolean
  focus?: boolean
}
interface Window {sharedSummary?: string, resumeShared(): void}
type LocalRun = import('./home-types').Run
type Project = import('./home-types').Project
type JobView = Omit<import('./home-types').Job, 'history' | 'schedule'> & {
  description: string
  schedule?: {kind:string, days?:number[], time?:string, everyMinutes?:number}
  history: {at:number, trigger:string, status:string, runId?:string, outcome?:string, summary?:string}[]
}
type QuestionSet = {token:string, questions:{id:string, question:string, options?:{label:string, description:string}[]}[]}
type Today = {day:string, revision:string, items:{id:string,title:string,done:boolean,run?:string}[]}
type HomeSnapshot = Omit<import('./home-types').Home, 'sessions'|'automations'> & {
  decisions?: Record<string, import('./home-types').Decision>
  automations: JobView[], today: Today, questions: Record<string, QuestionSet>
}
interface Window {onTodayChanged?(fn: () => void): void}
interface ProviderState {
  active: boolean
  status: string
  accountLabel?: string
  models?: {id:string, name:string, isDefault:boolean, efforts:string[], defaultEffort?:string, supportsFast:boolean, supportsUltrafast:boolean}[]
  usage?: {observed:number, allowed?:boolean, limits:{
    limitName?:string, normalModelSlug?:string, limitId?:string, primary?:UsageWindow, secondary?:UsageWindow,
    credits?: {balance?:number, unlimited?:boolean}
  }[]}
}
type CloudRequest = {project:string, prompt:string, requestId?:string}
type CloudRun = CloudRequest & {id:string, at:number, status?:string, events?:{seq:number,text?:string,type:string}[], result?:unknown}
type Connection = {connected:boolean, history: CloudRun[], pending?:CloudRequest}
type Span = {from:number,to:number}
type SelectionText = Span & {quote:string,source:string}
type Passage = SelectionText & {id:string,prompt:string,reply?:string,sent?:boolean}
type CommentNote = SelectionText & {messages:string[], resolved?:boolean, reply?:string}
type Version = {text:string,time:string}
type NoteTarget = {fileId:string} & ({kind:'comment', passage: Span & {quote:string}} | {kind:'reply',threadId:string,editId?:string})
type NoteKey = NoteTarget & {source?:string}
type NoteDraft = NoteKey & {text:string}
type Candidate = {threadId:string,editId?:string,range:Span,content:string,replacement:string}
interface OpenFile {
  id:string
  key:string
  name:string
  original:string
  raw:string
  draft?:string
  crlf:boolean
  versions:Version[]
  detached:boolean
  conflict:boolean
  disk:string
  review?:{noteDrafts?:NoteDraft[],comments?:CommentNote[],passage?:Passage,note?:string,annotations?:Annotation[],annotationSource?:string}
}
interface EditorActions {
  unavailable(owner:string,candidate:Candidate):string | undefined
  verify(owner:string,id:string,range:Span,content:string,replacement:string):boolean
  drafts(opened:OpenFile):ReturnType<typeof documentDrafts>
  reviewed(id:string):void
  recoverRange(thread:Annotation,text:string):Span|undefined
  annotations(items:Annotation[],notes?:NoteDraft[]):void
  edit(items:Annotation[]):void
}
interface Editor {
  open(file:OpenFile):void
  value:string
  hidden:boolean
  selectionStart:number
  selectionEnd:number
  setSelectionRange(start:number,end:number):void
  focus(options?:FocusOptions):void
  replace(from:number,to:number,insert:string):void
  history(command:string):void
  oninput():void
  reveal?(id:string):void
  refreshReview?():void
  suggest?(passage:Passage & {reply:string},span:Span):boolean
  reject?(id:string):void
}
interface Host {
  editor(store: EditorActions):Editor
  passage(message:string):void | Promise<void>
  focus():void
  keydown(event:KeyboardEvent):void
  fileUpdated?():void
  updateFileTools?():void
  panelChanged?(panel:string):void
  showUsage?(lines:string[]):void
  onConnection?(state:ProviderState):void
  leave?():Promise<void>
  beforeDestination?():Promise<void>
  populateModels?(state:HomeSnapshot):void
  prepareProject?(row:HTMLElement, button:HTMLButtonElement, project:Project, state:HomeSnapshot):void
  unsaved?():boolean
  disclosure?(summary:HTMLElement):void
}
type DraftRow = [string,string,string|null,string]
interface Responses {
  homeSkills: (import('./home-types').Skill & {cwd:string,description:string,enabled:boolean})[]
  pair:{code:string}
  state:Connection
  poll:Connection
  discard:Connection
  get:CloudRun
  list:CloudRun[]
  start:{id:string}
  preferences:Record<string,string>
  preference:Record<string,string>
  composerDrafts:DraftRow[]
  searchMarkdown:{key:string,name:string,dirty:boolean}[]
  compareMarkdown:{conflict:boolean,disk:string}
  saveMarkdown:{versions:Version[]}
}
type ControlTag = {
  'reviewSource': 'button'
  'add': 'button'
  'addToday': 'button'
  'again': 'button'
  'backHome': 'button'
  'cancelLogin': 'button'
  'check': 'button'
  'close': 'button'
  'comment': 'button'
  'connectNow': 'button'
  'copyConflict': 'button'
  'discuss': 'button'
  'dismissJob': 'button'
  'expand': 'button'
  'folder': 'button'
  'forget': 'button'
  'fullText': 'button'
  'history': 'button'
  'login': 'button'
  'newFile': 'button'
  'newJob': 'button'
  'openFile': 'button'
  'openSessions': 'button'
  'out': 'button'
  'pinnedSession': 'button'
  'preview': 'button'
  'project': 'button'
  'ready': 'button'
  'redo': 'button'
  'refresh': 'button'
  'refreshUsage': 'button'
  'reject': 'button'
  'replace': 'button'
  'retryDraft': 'button'
  'retryReview': 'button'
  'save': 'button'
  'saveCopy': 'button'
  'saveJob': 'button'
  'saveToday': 'button'
  'send': 'button'
  'sign': 'button'
  'suggest': 'button'
  'takeDisk': 'button'
  'tryAgain': 'button'
  'undo': 'button'
  'workToggle': 'button'
  'catalog': 'datalist'
  'addProject': 'details'
  'conflict': 'details'
  'detachedNotes': 'details'
  'library': 'details'
  'permissions': 'details'
  'quotas': 'details'
  'reviewNotes': 'details'
  'unsentNotes': 'details'
  'composer': 'form'
  'automationModel': 'input' | 'select'
  'childModel': 'input' | 'select'
  'findDocument': 'input'
  'jobModel': 'input'
  'jobName': 'input'
  'minutes': 'input'
  'model': 'input' | 'select'
  'note': 'input'
  'runSearch': 'input'
  'time': 'input'
  'url': 'input'
  'write': 'input'
  'disk': 'pre'
  'approval': 'select'
  'frequency': 'select'
  'jobProject': 'select'
  'textSize': 'select'
  'draft': 'textarea'
  'jobPrompt': 'textarea'
  'prompt': 'textarea'
  'todayDraft': 'textarea'
}
