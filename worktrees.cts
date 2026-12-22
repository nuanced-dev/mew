const { execFile }: typeof import('node:child_process') = require('node:child_process')
const { promisify }: typeof import('node:util') = require('node:util')
const fs: typeof import('node:fs/promises') = require('node:fs/promises')
const path: typeof import('node:path') = require('node:path')

async function git(cwd: string, ...args: string[]) {
  const { stdout } = await promisify(execFile)('git', [
    '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args
  ], { cwd, timeout: 60000, env: {
    PATH: process.env.PATH, HOME: process.env.HOME, GIT_TERMINAL_PROMPT: '0',
    GIT_ALLOW_PROTOCOL: 'file', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1'
  } })
  return stdout.trim()
}

async function repositoryBase(folder: string) {
  const source = await fs.realpath(folder)
  if (source !== folder || source !== await git(source, 'rev-parse', '--show-toplevel')) throw Error()
  return git(source, 'rev-parse', '--verify', 'HEAD^{commit}')
}

async function createTree(root: string, project: {path: string, name: string}) {
  const source = project.path
  const base = await repositoryBase(source)
  const id = crypto.randomUUID()
  const branch = 'mew/' + id
  const directory = path.join(root, 'worktrees')
  await fs.mkdir(directory, { recursive: true, mode: 0o700 })
  const target = path.join(directory, id)
  await git(source, 'worktree', 'add', '-b', branch, target, base)
  return { id, path: target, source, base, branch, name: project.name + ' · ' + id.slice(0, 8) }
}

async function removeTree(root: string, project: import('./home-types').Project) {
  if (!project.branch || !project.source || project.path !== path.join(root, 'worktrees', project.id) ||
      await fs.realpath(project.path) !== project.path ||
      await git(project.path, 'branch', '--show-current') !== project.branch ||
      await git(project.path, 'status', '--porcelain', '--ignored')) throw Error()
  await git(project.source, 'worktree', 'remove', project.path)
}
module.exports = { createTree, removeTree, repositoryBase }
export type Worktrees = {repositoryBase:typeof repositoryBase,createTree:typeof createTree,removeTree:typeof removeTree}
