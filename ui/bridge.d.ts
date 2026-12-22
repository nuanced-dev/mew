declare const module: {exports: unknown}
declare const aside: HTMLElement
declare function pane(name: string): void
declare function $(id: string): HTMLElement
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
declare const MewUI: {
  sessionComposer(container: HTMLElement, change: (text: string) => void, submit: () => Promise<void>, recipient: (value: string) => void): (state: SessionDisplay) => void
}
declare const workspaceHost: {focus(): void}
declare function closePane(): void
