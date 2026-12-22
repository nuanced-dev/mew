// Browser demonstration only. No network or filesystem access.
interface SimulatedRun {
  id:string
  start:number
  status:string
  events?:{seq:number,text:string}[]
  result?:string
}
type DemoHandler = (action:string,args:Record<string,string>) => Promise<{value?:unknown,error?:boolean}>
declare global {
  interface Window {mew:DemoHandler, demoFile?:DemoHandler, demoHome?:DemoHandler}
}
document.title = 'Mew · Simulated'
document.getElementById('hint')!.textContent = 'Browser preview · simulated services only'
let approved = false
window.mew = async (action, args) => {
  if (window.demoFile && action.endsWith('Markdown')) return window.demoFile(action, args)
  if (window.demoHome && action.startsWith('home')) return window.demoHome(action, args)
  const state: {connected:boolean,history:SimulatedRun[],repository?:string} = JSON.parse(sessionStorage.demo || '{"connected":false,"history":[]}')
  const run = state.history.find(item => item.id === args?.id)!
  let value
  switch (action) {
    case 'pair': approved = false; value = { code: 'DEMO' }; break
    case 'openMarkdown': value = { name: 'Example.md', original: 'Example document' }; break
    case 'localLogin': value = { status: 'Connected' }; break
    case 'localCheck':
      value = { accountLabel: 'Example plan', status: 'Connected',
        models: [{ id: 'example', name: 'Example model' }],
        usage: { observed: Date.now(), limits: [{ limitName: 'Example model', primary: {
          windowDurationMins: 300, usedPercent: 29, resetsAt: Date.now() / 1000 + 7200 } }] } }
      break
    case 'localState': value = { project: 'Home', status: 'Preview' }; break
    case 'homeRepository': state.repository = args.repository; break
    case 'homeSelect': delete state.repository; break
    case 'homeState': value = { repository: state.repository, projects: [{ id: 'home', name: 'Home' }], selected: 'home', runs: [] }; break
    case 'state': break;
    case 'openPairing': approved = confirm('Simulated browser · Approve this Mac for the preview?'); break
    case 'poll': state.connected = approved; break
    case 'logout': sessionStorage.clear(); location.reload(); return {}
    case 'start':
      value = { id: 'sample-' + (state.history.length + 1) }
      state.history.push({ ...args, ...value, start: Date.now(), status: 'running' })
      break
    case 'get':
      run.events = [{ seq: 1, text: 'Reading the example README…' }]
      if (run.status === 'running' && Date.now() - run.start > 4200) {
        run.status = 'completed'
        run.result = 'The example README says “Hello World!”'
      }
      value = run
      break
    case 'list': value = state.history.slice().reverse(); break
    case 'cancel': run.status = 'cancelled'; break
    default: value = { status: 'Preview only', project: 'Home' }
  }
  if (action === 'homeRepository' || action === 'homeSelect') {
    value = { repository: state.repository, projects: [{ id: 'home', name: 'Home' }], selected: 'home', runs: [] }
  }
  sessionStorage.demo = JSON.stringify(state)
  return { value: value ?? state }
}
