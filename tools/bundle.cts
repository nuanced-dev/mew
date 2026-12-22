// Bundle the packed UI's public ESM entry. Never consume its application checkout.
const path: typeof import('node:path') = require('node:path')
const fs: typeof import('node:fs') = require('node:fs')
const { pin, sha, unpack }: import('./ui.cts').Ui = require('./ui.cts')

interface BundleResult {
  metafile: { inputs: Record<string,unknown>, outputs: Record<string,{imports:{path: string,external?: boolean}[]}> }
  outputFiles: {path:string, contents:Uint8Array}[]
}
function within(root: string, name: string) {
  const relative = path.relative(root, name)
  return relative && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)
}

function inspect(result: BundleResult, pkg: string, dependencies: string, diagramGuard: string) {
  const packages = new Map<string,{name:string, version:string, license:string}>()
  const files: Record<string,string> = {}
  const licenses = JSON.parse(fs.readFileSync(path.join(pkg, 'dist/licenses.json'), 'utf8')) as import('./ui.cts').Notice[]
  const lock = JSON.parse(fs.readFileSync(path.join(dependencies, '..', 'package-lock.json'), 'utf8')) as {packages: Record<string,{version:string}>}
  for (const name of Object.keys(result.metafile.inputs)) {
    if (name === 'mew.tsx') continue
    const source = path.resolve(path.dirname(dependencies), name)
    if (fs.realpathSync(source) !== source) throw Error('Linked renderer input')
    if (source === diagramGuard || source === path.join(pkg, 'dist/index.js')) continue
    if (!within(dependencies, source)) throw Error('Renderer dependency outside the approved lock')
    const relative = path.relative(dependencies, source)
    const root = relative.match(/^((?:.*\/node_modules\/)?(?:@[^/]+\/)?[^/]+)\//)?.[1]
    if (!root) throw Error('Invalid dependency path')
    const entry = lock.packages['node_modules/' + root]
    if (!entry) throw Error('Unknown dependency ' + relative)
    files[relative] = sha(fs.readFileSync(source))
    if (packages.has(root)) continue
    const manifest = path.join(dependencies, root, 'package.json')
    const bytes = fs.readFileSync(manifest)
    files[root + '/package.json'] = sha(bytes)
    const { name: id, version } = JSON.parse(bytes.toString()) as {name:string, version:string}
    if (entry.version !== version || !(id === root || root.endsWith('/node_modules/' + id)))
      throw Error('Dependency identity mismatch')
    if (/^(?:mermaid|@mermaid-js\/.*|layout-base|cose-base|cytoscape.*|elkjs)$/.test(id))
      throw Error('Diagram code cannot be distributed')
    const notice = licenses.find(row => row.name === id && row.version === version)
    if (!notice?.notices?.length) throw Error('Missing attribution for ' + id)
    packages.set(root, { name: id, version, license: notice.license })
  }
  const modules = [...packages.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  for (const expected of ['react', 'react-dom', '@codemirror/state', '@codemirror/view']) {
    const copies = modules.filter(entry => entry.name === expected)
    if (copies.length !== 1 || (pin.tools[expected] && copies[0].version !== pin.tools[expected]))
      throw Error('Expected one pinned ' + expected)
  }
  const outputs = new Set(Object.keys(result.metafile.outputs))
  for (const output of Object.values(result.metafile.outputs)) {
    for (const edge of output.imports) {
      if (edge.external) throw Error('Unexpected external import')
      if (!outputs.has(edge.path)) throw Error('Missing browser chunk')
    }
  }
  const inputsSha256 = sha(
    JSON.stringify(
      Object.keys(files)
        .sort()
        .map(key => [key, files[key]])
    )
  )
  return { modules, inputsSha256, externalImports: [], browserInputs: Object.keys(result.metafile.inputs).length }
}

function bundle(dir: string, stage: string, entry: string, app: string, revision: string) {
  const pkg = unpack(dir, stage)
  const dependencies = path.join(dir, 'node_modules')
  if (fs.realpathSync(dependencies) !== dependencies || process.env.ESBUILD_BINARY_PATH)
    throw Error('Use the pinned UI toolchain')
  const esbuild: {version: string, buildSync(options: Record<string,unknown>): BundleResult} = require(path.join(dependencies, 'esbuild'))
  if (esbuild.version !== pin.tools.esbuild) throw Error('Wrong esbuild version')
  const ui = path.join(app, 'ui')
  // Resolve the optional dependency to a local refusal. Never ship or fetch the diagram engine.
  const diagramGuard = path.join(__dirname, 'no-diagrams.ts')
  const result = esbuild.buildSync({
    absWorkingDir: dir,
    stdin: { contents: entry, loader: 'tsx', resolveDir: dir, sourcefile: 'mew.tsx' },
    alias: { '@nuanced/ui': path.join(pkg, 'dist/index.js'), mermaid: diagramGuard },
    nodePaths: [dependencies],
    platform: 'browser',
    format: 'esm',
    target: 'chrome140',
    jsx: 'automatic',
    splitting: true,
    define: { 'process.env.NODE_ENV': '"production"' },
    bundle: true,
    minify: true,
    legalComments: 'eof',
    metafile: true,
    write: false,
    entryNames: 'components',
    chunkNames: 'chunks/[name]-[hash]',
    outdir: ui
  })
  const graph = inspect(result, pkg, dependencies, diagramGuard)
  if (graph.inputsSha256 !== pin.inputsSha256) throw Error('Unreviewed browser input graph ' + graph.inputsSha256)
  for (const { path: output, contents } of result.outputFiles) {
    if (!within(ui, output) || !output.endsWith('.js')) throw Error('Unexpected bundle output')
    fs.mkdirSync(path.dirname(output), { recursive: true })
    fs.writeFileSync(output, contents, { flag: 'wx' })
  }
  const notices = path.join(app, 'notices')
  fs.mkdirSync(notices)
  for (const [source, target] of [
    ['LICENSE', 'ui-LICENSE'],
    ['THIRD_PARTY_NOTICES.md', 'THIRD_PARTY_NOTICES.md'],
    ['dist/THIRD_PARTY_NOTICES.txt', 'THIRD_PARTY_NOTICES.txt'],
    ['dist/licenses.json', 'licenses.json']
  ]) {
    fs.copyFileSync(path.join(pkg, source), path.join(notices, target), fs.constants.COPYFILE_EXCL)
  }
  const css = fs.readFileSync(path.join(pkg, 'dist/style.css'))
  fs.writeFileSync(path.join(ui, 'components.css'), css, { flag: 'wx' })
  return {
    revision,
    package: pin,
    diagrams: false,
    ...graph,
    js: sha(fs.readFileSync(path.join(ui, 'components.js'))),
    css: sha(css)
  }
}
module.exports = { bundle }
export type Bundle = { bundle: typeof bundle }
