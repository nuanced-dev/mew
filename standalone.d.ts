declare const MewUI: {
  sessionComposer(container: HTMLElement, change: (text: string) => void, submit: () => Promise<void>, recipient: (value: string) => void): (state: SessionDisplay) => void
}
interface Annotation {
  id:string
  quote:string
  anchor?:Span & {text:string,gone?:boolean,unique?:boolean}
  status:string
  detached?:boolean
  messages:{text:string,edit?:{status:string,id:string,find:string,replace:string}}[]
}
