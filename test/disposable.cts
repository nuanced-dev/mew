const { execFileSync }: typeof import('node:child_process') = require('node:child_process')
const fs: typeof import('node:fs') = require('node:fs')
const path: typeof import('node:path') = require('node:path')
const os: typeof import('node:os') = require('node:os')
const { home } = require('../home.cjs')

function disposable() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mew-home-')))
  const repo = path.join(root, 'Orchard')
  fs.mkdirSync(repo)
  function git(...args:string[]) {
    return execFileSync('git', args, { cwd: repo, encoding: 'utf8' })
  }
  git('init', '-q')
  fs.writeFileSync(path.join(repo, 'README.md'), 'Three pear trees')
  git('add', 'README.md')
  git('-c', 'user.name=Example', '-c', 'user.email=example@example.org', 'commit', '-qm', 'Example')
  let documentPath = path.join(repo, 'README.md')
  const edit = require('../writing.cjs').writing({
    showSaveDialog: async () => ({ filePath: documentPath = path.join(repo, 'Orchard.md') }),
    showOpenDialog: async () => ({ filePaths: [documentPath] })
  })
  type Context = NonNullable<Parameters<import('../local.cts').Local>[3]>
  type Home = import('../home-types').Home
  type Start = import('../agent-types').Start
  type Tool = NonNullable<Context['tool']>
  let snapshot:Home | undefined, supervisor:ReturnType<import('../home.cts').HomeFactory>, tool: Tool
  const fake: {time:number,approval:number,onApproval?:()=>Promise<unknown>,complete:boolean,folder?:string,disconnected?:boolean,started?:Start,worker?:Context,demoReport?:boolean} = { time: Date.now(), approval: 1, complete: false }
  const approvals: Electron.MessageBoxOptions[] = []
  let instructions = ''
  function restart() {
    supervisor?.stop()
    supervisor = home(root, {
      showOpenDialog: async () => ({ filePaths: [fake.folder || repo] }),
      showMessageBox: async (options: Electron.MessageBoxOptions) => {
        approvals.push(options)
        await fake.onApproval?.()
        return { response: fake.approval }
      }
    }, structuredClone(snapshot), (data:Home) => { snapshot = structuredClone(data) }, (_:string, __:unknown, ___:undefined, context:Context) => {
      if (context.unattended) fake.worker = context
      else if (context.tool) {
        tool = context.tool
        instructions = context.instructions ?? ''
      }
      return {
        stop() {},
        async invoke(action:string, options:Start) {
          if (action === 'localStart' && fake.disconnected) throw Error()
          if (action === 'localStart') fake.started = options
          if (action === 'localCancel') return { active: false, status: 'interrupted' }
          if (context.unattended && fake.demoReport && action === 'localStart') {
            context.tool!('update_automation_memory', { memory: 'Previous count was three.' })
            context.tool!('report_automation_result', { outcome: 'findings', summary: 'Three pear trees found.' })
          }
          if (fake.complete) return { active: false, status: 'completed', output: 'Three pear trees' }
          return { active: true, status: 'Running', progress: 'Reading README.md…' }
        }
      }
    }, () => fake.time)
  }
  restart()
  type Run = import('../home-types').Run
  type Results = {
    read_priorities:Awaited<ReturnType<typeof supervisor.invoke>>['today']
    update_priorities:Awaited<ReturnType<typeof supervisor.invoke>>['today']
    list_projects:{id:string,canDispatchLocal:boolean}[]
    list_tasks:Run[]
    dispatch_local:Run
    create_automation:{id:string,next:number}
  }
  async function invokeTool<K extends string>(name:K,args:Record<string,unknown> = {}) {
    return await tool(name,args) as K extends keyof Results ? Results[K] : unknown
  }
  return Object.assign(fake, { root, approvals, instructions: () => instructions, git, edit, restart, invoke: (...args:Parameters<typeof supervisor.invoke>) => supervisor.invoke(...args),
    tool: invokeTool, close() { supervisor.stop(); fs.rmSync(root, { recursive: true }) } })
}
module.exports = { disposable }
export type Disposable = {disposable:typeof disposable}
