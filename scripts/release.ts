// Publishes this plugin's package, `@shadestack/plugin-website`, to npm, public, under @shadestack (SHADE decision 0005):
//
//   pnpm release [--dry-run]  → stages the package, packs it and checks it; publishes nothing
//   pnpm release --publish    → the same, then publishes it, with npm provenance (the release workflow only)
//
// The package has a version line of its own (decisions 0012 point 7 and website:0001 point 20), so it is released alone, with
// the rules SHADE's `pnpm release:packages` holds a framework adapter to (shade: scripts/release-packages.mjs):
// - its version is a version, with a `## <version>` section in CHANGELOG.md;
// - it takes SHADE's plugin SDK as a peer, never a dependency, with one caret range that holds the SDK version in the
//   workspace (the one its tests ran against), the same range as the manifest's `shade`;
// - `publishConfig.access` is public, `license` Apache-2.0, and the tarball carries LICENSE (the Apache License) and
//   NOTICE (SHADE's);
// - `workspace:` ranges become the linked package's version, as pnpm publishes them, and none is left in the tarball;
// - the tarball holds the plugin (its `files`), every export target, nothing of test/, e2e/ or the repository's
//   configuration, every relative import inside the package and every other import a dependency, a peer or Node's own.
// Publishing also refuses a version npm has already, an `@shadestack` dependency npm doesn't have yet (frontends and
// plugins install it from npm), a git tree with changes, and a release tag (`v<version>`) other than the version.
//
// The package stays `private` in the workspace, so a stray `pnpm publish` refuses it; only this script publishes, from
// a staged copy without `private`. The token comes from the npm configuration of the runner (the release workflow's
// `NPM_TOKEN` secret), never from this repository; nothing here prints it.
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, posix, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const NPM_REGISTRY = 'https://registry.npmjs.org/'
export const LICENCE = 'Apache-2.0'
const SDK = '@shadestack/plugin-sdk'
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/
const CARET = /^\^(\d+)\.(\d+)\.(\d+)$/

/** What the tarball must hold besides the export targets. */
export const REQUIRED = ['package.json', 'plugin.ts', 'README.md', 'LICENSE', 'NOTICE', 'CHANGELOG.md', 'migrations/meta/_journal.json']
/** What it must never hold: tests, browser tests, the repository's own configuration and secrets. */
export const FORBIDDEN = /^(test|e2e|scripts|node_modules|dist|\.github)\/|\.test\.ts$|(^|\/)\.env|\.pem$|^(tsconfig\.json|vitest\.config\.ts|drizzle\.config\.ts|AGENTS\.md|CLAUDE\.md|CONTRIBUTING\.md|SECURITY\.md|engineering-principles\.md)$/

type Ranges = Record<string, string>
export interface Manifest {
  name: string
  version: string
  versioning?: string
  license?: string
  private?: boolean
  exports?: Record<string, string>
  publishConfig?: { access?: string }
  dependencies?: Ranges
  peerDependencies?: Ranges
  devDependencies?: Ranges
  [field: string]: unknown
}

/** The options from the arguments: a dry run unless `--publish`. */
export function releaseOptions(args: string[]): { publish: boolean } {
  for (const arg of args) if (arg !== '--dry-run' && arg !== '--publish') throw new Error(`Unknown argument ${arg}: use [--dry-run] or --publish`)
  if (args.includes('--publish') && args.includes('--dry-run')) throw new Error('Give --publish or --dry-run, not both')
  return { publish: args.includes('--publish') }
}

/** Whether a changelog has a section (`## <version>`) for a version. */
export const changelogHas = (text: string, version: string) => [...text.matchAll(/^## (\S+)/gm)].some(match => match[1] === version)

/** Whether a version is in a caret range (`^0.1.0` holds 0.1.x, `^1.2.0` holds 1.x from 1.2.0). */
export function inCaret(version: string, range: string): boolean {
  const want = CARET.exec(range)
  const have = /^(\d+)\.(\d+)\.(\d+)$/.exec(version)
  if (!want || !have) return false
  const [w, h] = [want.slice(1).map(Number), have.slice(1).map(Number)] as [number[], number[]]
  const fixed = w[0] !== 0 ? 1 : w[1] !== 0 ? 2 : 3
  for (let i = 0; i < fixed; i++) if (w[i] !== h[i]) return false
  for (let i = 0; i < 3; i++) if (h[i] !== w[i]) return h[i]! > w[i]!
  return true
}

/** A `workspace:` range as pnpm publishes it, given the linked package's version: `^` → `^<v>`, `~` → `~<v>`, `*` → `<v>`. */
export function publishedRange(range: string, version: string): string {
  if (!range.startsWith('workspace:')) return range
  const rest = range.slice('workspace:'.length)
  return rest === '*' ? version : rest === '^' || rest === '~' ? `${rest}${version}` : rest
}

/** What is wrong with the manifest itself, the SDK's version in the workspace and the manifest's `shade` range given. */
export function manifestProblems(manifest: Manifest, sdkVersion: string, shadeRange: string | null, changelog: string | null): string[] {
  const problems: string[] = []
  const { name, version } = manifest
  if (!VERSION.test(version ?? '')) problems.push(`${name}: its version ${JSON.stringify(version)} is no version`)
  if (manifest.versioning !== 'own') problems.push(`${name}: it has a version line of its own (versioning: 'own', decision 0012 point 7)`)
  if (manifest.license !== LICENCE) problems.push(`${name}: its license is ${JSON.stringify(manifest.license)}, not ${LICENCE}`)
  if (manifest.publishConfig?.access !== 'public') problems.push(`${name}: its publishConfig says access ${JSON.stringify(manifest.publishConfig?.access)}, not "public"`)
  if (manifest.dependencies?.[SDK]) problems.push(`${name} depends on ${SDK}; it takes the SDK as a peer, with the SHADE versions it supports`)
  const peer = manifest.peerDependencies?.[SDK]
  if (!peer) problems.push(`${name}: no peer on ${SDK} says which SHADE versions it supports`)
  else if (!CARET.test(peer)) problems.push(`${name}: its peer on ${SDK} is ${JSON.stringify(peer)}, not one caret range (^0.1.0)`)
  else {
    if (!inCaret(sdkVersion, peer)) problems.push(`${name} supports SHADE ${peer}, which leaves out the workspace's SDK ${sdkVersion}: release it with a range that holds ${sdkVersion}`)
    if (shadeRange !== peer) problems.push(`${name}: the manifest's shade range ${JSON.stringify(shadeRange)} differs from its peer on ${SDK} (${peer})`)
  }
  if (changelog === null) problems.push(`${name}: it has no CHANGELOG.md`)
  else if (!changelogHas(changelog, version)) problems.push(`${name}: its CHANGELOG.md has no section for ${version} (## ${version})`)
  return problems
}

/** The package.json that goes out: no `private`, scripts or devDependencies; `workspace:` ranges as published. */
export function stagedManifest(manifest: Manifest, linkedVersion: (name: string) => string): Manifest {
  const { private: _private, scripts: _scripts, devDependencies: _dev, versioning: _versioning, ...rest } = manifest
  const ranges = (deps: Ranges | undefined) => deps && Object.fromEntries(Object.entries(deps).map(([dep, range]) => [dep, range.startsWith('workspace:') ? publishedRange(range, linkedVersion(dep)) : range]))
  return { ...rest, dependencies: ranges(manifest.dependencies), peerDependencies: ranges(manifest.peerDependencies) }
}

/** The modules a code file imports (`import … from`, `export … from`, `import 'x'`, `import('x')`), comments left out. */
export function importsOf(code: string): string[] {
  const text = code.replace(/^\s*\/\*[\s\S]*?\*\//gm, '').replace(/^\s*\/\/.*$/gm, '')
  const found = new Set<string>()
  for (const match of text.matchAll(/(?:^|[\s;}])(?:import|export)\s[^'";]*?\bfrom\s*['"]([^'"]+)['"]|(?:^|[\s;])import\s*['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)/gm)) {
    found.add((match[1] ?? match[2] ?? match[3])!)
  }
  return [...found]
}

const packageOf = (specifier: string) => specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0]!
const EXTENSIONS = ['', '.ts', '.mts', '.js', '.mjs', '.json', '.vue', '/index.ts']

/** What is wrong with the files as packed: required files, forbidden ones, export targets and imports. */
export function packedProblems(manifest: Manifest, files: Map<string, string>): string[] {
  const problems: string[] = []
  const { name } = manifest
  for (const path of REQUIRED) if (!files.has(path)) problems.push(`${name}: the tarball has no ${path}`)
  for (const path of files.keys()) if (FORBIDDEN.test(path)) problems.push(`${name}: the tarball holds ${path}, which is not the plugin's`)
  for (const [key, target] of Object.entries(manifest.exports ?? {})) if (!files.has(target.replace(/^\.\//, ''))) problems.push(`${name}: its export ${key} names ${target}, which is not in the tarball`)
  const licence = files.get('LICENSE')
  if (licence !== undefined && !/^\s*Apache License\s*\r?\n\s*Version 2\.0, January 2004/.test(licence)) problems.push(`${name}: LICENSE is not the Apache License 2.0`)
  const notice = files.get('NOTICE')
  if (notice !== undefined && notice.split(/\r?\n/, 1)[0] !== 'SHADE') problems.push(`${name}: NOTICE is not SHADE's`)
  const packed = files.get('package.json') ?? ''
  if (packed.includes('workspace:')) problems.push(`${name}: its packed package.json still says workspace:`)
  if (JSON.parse(packed || '{}').private) problems.push(`${name}: its packed package.json is private`)
  const declared = new Set([name, ...Object.keys(manifest.dependencies ?? {}), ...Object.keys(manifest.peerDependencies ?? {})])
  for (const [path, text] of files) {
    if (!/\.(ts|mts|js|mjs|vue)$/.test(path)) continue
    for (const specifier of importsOf(text)) {
      if (specifier.startsWith('.')) {
        const base = posix.normalize(posix.join(posix.dirname(path), specifier))
        const candidates = [...EXTENSIONS.map(ext => base + ext), base.replace(/\.js$/, '.ts')]
        if (!candidates.some(candidate => files.has(candidate))) problems.push(`${name}: ${path} imports ${specifier}, which is not in the package`)
      } else if (!specifier.startsWith('node:') && !builtinModules.includes(specifier) && !specifier.startsWith('#') && !declared.has(packageOf(specifier))) {
        problems.push(`${name}: ${path} imports ${specifier}, which it does not depend on`)
      }
    }
  }
  return problems
}

/** Runs npm, git or tar; npm on Windows through cmd, each argument quoted (a `^` is cmd's escape character). */
function run(command: string, args: string[], cwd: string) {
  const result = process.platform === 'win32' && command === 'npm'
    ? spawnSync([command, ...args.map(arg => `"${arg}"`)].join(' '), { cwd, encoding: 'utf8', shell: true })
    : spawnSync(command, args, { cwd, encoding: 'utf8' })
  return { ok: result.status === 0, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

/** Whether npm has a version in a range of a package: true, false (none, or no such package), or the error. */
function onNpm(spec: string, cwd: string): boolean | string {
  const result = run('npm', ['view', spec, 'version', '--json', '--registry', NPM_REGISTRY], cwd)
  if (result.ok) return result.stdout.trim() !== ''
  return /E404|is not in this registry/.test(result.stdout + result.stderr) ? false : (result.stderr.trim().split('\n').pop() ?? 'npm view failed')
}

/** Stages, packs and checks the package; with `publish`, also checks the registry and git, then publishes it. */
export function release({ publish = false, repo = fileURLToPath(new URL('..', import.meta.url)), log = console.info } = {}) {
  const manifest = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')) as Manifest
  const linked = (dep: string) => (JSON.parse(readFileSync(join(repo, 'node_modules', dep, 'package.json'), 'utf8')) as Manifest).version
  const changelog = existsSync(join(repo, 'CHANGELOG.md')) ? readFileSync(join(repo, 'CHANGELOG.md'), 'utf8') : null
  const shadeRange = /^\s*shade:\s*'([^']+)'/m.exec(readFileSync(join(repo, 'plugin.ts'), 'utf8'))?.[1] ?? null
  const problems = manifestProblems(manifest, linked(SDK), shadeRange, changelog)

  const work = mkdtempSync(join(tmpdir(), 'plugin-website-release-'))
  try {
    // The files `files` gives, as npm packs them, copied into a stage with the package.json that goes out.
    const listing = run('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], repo)
    if (!listing.ok) throw new Error(`npm pack --dry-run failed:\n${listing.stderr}`)
    const stage = join(work, 'package')
    for (const { path } of (JSON.parse(listing.stdout) as { files: { path: string }[] }[])[0]!.files) {
      if (path === 'package.json') continue
      mkdirSync(dirname(join(stage, path)), { recursive: true })
      copyFileSync(join(repo, path), join(stage, path))
    }
    const outgoing = stagedManifest(manifest, linked)
    writeFileSync(join(stage, 'package.json'), `${JSON.stringify(outgoing, null, 2)}\n`)
    const packing = run('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', work], stage)
    if (!packing.ok) throw new Error(`npm pack failed:\n${packing.stderr}`)
    const packed = (JSON.parse(packing.stdout) as { filename: string, size: number, unpackedSize: number, files: { path: string }[] }[])[0]!
    // Read back from the tarball itself, not from the stage.
    const unpacked = join(work, 'unpacked')
    mkdirSync(unpacked)
    // From inside the folder, by a relative path: GNU tar reads `C:\…` as a remote host.
    const untar = run('tar', ['-xzf', `../${packed.filename}`], unpacked)
    if (!untar.ok) throw new Error(`tar could not read ${packed.filename}:\n${untar.stderr}`)
    const files = new Map(packed.files.map(({ path }) => [path, readFileSync(join(unpacked, 'package', path), 'utf8')]))
    problems.push(...packedProblems(outgoing, files))
    log(`${manifest.name}@${manifest.version}: ${files.size} files, ${(packed.size / 1024).toFixed(1)} kB packed, ${(packed.unpackedSize / 1024).toFixed(1)} kB unpacked; for SHADE ${manifest.peerDependencies?.[SDK]}`)
    log(`dependencies: ${Object.entries(outgoing.dependencies ?? {}).map(([dep, range]) => `${dep} ${range}`).join(', ')}`)

    // What only publishing needs: the registry and the checkout.
    const refusals: string[] = []
    const own = onNpm(`${manifest.name}@${manifest.version}`, repo)
    if (own === true) refusals.push(`${manifest.name}@${manifest.version} is on npm already: give it a new version and a changelog section`)
    else if (own !== false) refusals.push(`npm could not say whether ${manifest.name}@${manifest.version} is published: ${own}`)
    for (const [dep, range] of Object.entries({ ...outgoing.dependencies, ...outgoing.peerDependencies })) {
      if (!dep.startsWith('@shadestack/')) continue
      const there = onNpm(`${dep}@${range}`, repo)
      if (there !== true) refusals.push(`${dep}@${range} is not on npm${there === false ? '' : ` (${there})`}: publish SHADE's packages first`)
    }
    const status = run('git', ['status', '--porcelain'], repo)
    if (!status.ok) refusals.push(`git status failed: ${status.stderr.trim()}`)
    else if (status.stdout.trim()) refusals.push(`the git tree has changes:\n  ${status.stdout.trim().split('\n').join('\n  ')}`)
    if (process.env.GITHUB_REF_TYPE === 'tag' && process.env.GITHUB_REF_NAME !== `v${manifest.version}`) refusals.push(`the tag ${process.env.GITHUB_REF_NAME} is not v${manifest.version}`)

    if (problems.length) throw new Error(`Not ready to publish:\n- ${[...problems, ...refusals].join('\n- ')}`)
    if (!publish) {
      log(refusals.length ? `Dry run: packed and checked, nothing published; --publish would refuse:\n- ${refusals.join('\n- ')}` : `Dry run: packed and checked, nothing published; --publish would publish ${manifest.name}@${manifest.version} to ${NPM_REGISTRY}.`)
      return { files: [...files.keys()], size: packed.size, refusals }
    }
    if (refusals.length) throw new Error(`Not publishing:\n- ${refusals.join('\n- ')}`)
    const published = run('npm', ['publish', join(work, packed.filename), '--access', 'public', '--provenance', '--registry', NPM_REGISTRY], repo)
    if (!published.ok) throw new Error(`npm publish failed:\n${published.stderr}`)
    log(`Published ${manifest.name}@${manifest.version} to ${NPM_REGISTRY}, with provenance`)
    return { files: [...files.keys()], size: packed.size, refusals }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    release(releaseOptions(process.argv.slice(2)))
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  }
}
