import { describe, expect, it } from 'vitest'
import { changelogHas, importsOf, inCaret, manifestProblems, packedProblems, publishedRange, releaseOptions, stagedManifest, type Manifest } from '../../scripts/release.ts'

const manifest: Manifest = {
  name: '@shadestack/plugin-website',
  version: '0.2.0',
  versioning: 'own',
  license: 'Apache-2.0',
  private: true,
  publishConfig: { access: 'public' },
  exports: { '.': './plugin.ts', './sdk': './sdk/index.ts' },
  scripts: { test: 'vitest run' },
  dependencies: { '@shadestack/tree': 'workspace:^', 'zod': '^4.0.0' },
  peerDependencies: { '@shadestack/plugin-sdk': '^0.1.0' },
  devDependencies: { vitest: '^5.0.0' }
}
const CHANGELOG = '# @shadestack/plugin-website\n\n## 0.2.0\n\n- Something.\n\n## 0.1.0\n'
const LICENSE = '                                 Apache License\n                           Version 2.0, January 2004\n'

describe('release', () => {
  it('is a dry run unless told to publish, and refuses arguments it does not know', () => {
    expect(releaseOptions([])).toEqual({ publish: false })
    expect(releaseOptions(['--dry-run'])).toEqual({ publish: false })
    expect(releaseOptions(['--publish'])).toEqual({ publish: true })
    expect(() => releaseOptions(['--publish', '--dry-run'])).toThrow('not both')
    expect(() => releaseOptions(['--adapter', 'next'])).toThrow('Unknown argument --adapter')
  })

  it('finds a version\'s changelog section only as its own heading', () => {
    expect(changelogHas(CHANGELOG, '0.2.0')).toBe(true)
    expect(changelogHas(CHANGELOG, '0.2')).toBe(false)
    expect(changelogHas('Mentions 0.3.0 in passing\n### 0.3.0\n', '0.3.0')).toBe(false)
  })

  it('reads caret ranges as npm does, below 1.0 too', () => {
    expect(inCaret('0.1.4', '^0.1.0')).toBe(true)
    expect(inCaret('0.2.0', '^0.1.0')).toBe(false)
    expect(inCaret('0.1.0', '^0.1.2')).toBe(false)
    expect(inCaret('1.9.0', '^1.2.0')).toBe(true)
    expect(inCaret('2.0.0', '^1.2.0')).toBe(false)
    expect(inCaret('0.0.3', '^0.0.3')).toBe(true)
    expect(inCaret('0.0.4', '^0.0.3')).toBe(false)
    expect(inCaret('0.1.0', '>=0.1.0')).toBe(false)
  })

  it('turns workspace: ranges into what pnpm publishes', () => {
    expect(publishedRange('workspace:^', '0.1.0')).toBe('^0.1.0')
    expect(publishedRange('workspace:~', '0.1.0')).toBe('~0.1.0')
    expect(publishedRange('workspace:*', '0.1.0')).toBe('0.1.0')
    expect(publishedRange('workspace:^0.1.0', '0.1.3')).toBe('^0.1.0')
    expect(publishedRange('^4.0.0', '9.9.9')).toBe('^4.0.0')
  })

  it('stages a package.json without private, scripts or devDependencies, with no workspace: left', () => {
    const staged = stagedManifest(manifest, () => '0.1.0')
    expect(staged).not.toHaveProperty('private')
    expect(staged).not.toHaveProperty('scripts')
    expect(staged).not.toHaveProperty('devDependencies')
    expect(staged.dependencies).toEqual({ '@shadestack/tree': '^0.1.0', 'zod': '^4.0.0' })
    expect(JSON.stringify(staged)).not.toContain('workspace:')
  })

  it('holds the manifest to an adapter\'s rules: version, changelog, licence, access and one SDK range that holds the workspace\'s SDK', () => {
    expect(manifestProblems(manifest, '0.1.0', '^0.1.0', CHANGELOG)).toEqual([])
    expect(manifestProblems({ ...manifest, version: '0.3.0' }, '0.1.0', '^0.1.0', CHANGELOG)).toEqual([expect.stringContaining('no section for 0.3.0')])
    expect(manifestProblems(manifest, '0.1.0', '^0.1.0', null)).toEqual([expect.stringContaining('no CHANGELOG.md')])
    expect(manifestProblems(manifest, '0.2.0', '^0.1.0', CHANGELOG)).toEqual([expect.stringContaining('leaves out the workspace\'s SDK 0.2.0')])
    expect(manifestProblems(manifest, '0.1.0', '^0.2.0', CHANGELOG)).toEqual([expect.stringContaining('shade range "^0.2.0" differs')])
    expect(manifestProblems({ ...manifest, license: 'MIT', publishConfig: { access: 'restricted' } }, '0.1.0', '^0.1.0', CHANGELOG)).toHaveLength(2)
    expect(manifestProblems({ ...manifest, dependencies: { '@shadestack/plugin-sdk': '^0.1.0' }, peerDependencies: {} }, '0.1.0', '^0.1.0', CHANGELOG)).toEqual([
      expect.stringContaining('takes the SDK as a peer'),
      expect.stringContaining('no peer on @shadestack/plugin-sdk')
    ])
  })

  it('reads the modules code imports, multi-line ones too, but not those in comments', () => {
    const code = [
      '/**',
      ' * import { x } from \'not-a-dependency\'',
      ' */',
      'import { a,',
      '  b } from \'./a\'',
      'import \'./side-effect\'',
      'export * from \'@shadestack/tree/build\'',
      '// import y from \'commented-out\'',
      'const lazy = () => import(\'node:fs\')'
    ].join('\n')
    expect(importsOf(code).sort()).toEqual(['./a', './side-effect', '@shadestack/tree/build', 'node:fs'])
  })

  it('refuses a tarball without its files, with test or dev files, workspace: ranges, or imports it does not hold or declare', () => {
    const staged = stagedManifest(manifest, () => '0.1.0')
    const good = new Map([
      ['package.json', JSON.stringify(staged)],
      ['plugin.ts', 'import * as z from \'zod\'\nimport { s } from \'./server/s\'\nimport { t } from \'@shadestack/tree\'\nimport { readFileSync } from \'node:fs\'\n'],
      ['server/s.ts', 'export const s = 1\n'],
      ['sdk/index.ts', 'export * from \'../server/s.js\'\n'],
      ['migrations/meta/_journal.json', '{}'],
      ['README.md', ''],
      ['LICENSE', LICENSE],
      ['NOTICE', 'SHADE\nCopyright'],
      ['CHANGELOG.md', CHANGELOG]
    ])
    expect(packedProblems(staged, good)).toEqual([])
    const bad = new Map([...good,
      ['package.json', JSON.stringify(manifest)],
      ['test/plugin.test.ts', ''],
      ['server/s.test.ts', ''],
      ['.env', 'SECRET=1'],
      ['server/x.ts', 'import { e } from \'../e2e/seed\'\nimport { u } from \'vitest\'\n'],
      ['LICENSE', 'MIT License']
    ])
    bad.delete('NOTICE')
    bad.delete('sdk/index.ts')
    const found = packedProblems(manifest, bad)
    expect(found).toHaveLength(10)
    for (const text of [
      'LICENSE is not the Apache License 2.0',
      'export ./sdk names ./sdk/index.ts',
      'its packed package.json is private',
      'its packed package.json still says workspace:',
      'server/x.ts imports ../e2e/seed, which is not in the package',
      'server/x.ts imports vitest, which it does not depend on',
      'the tarball has no NOTICE',
      'the tarball holds .env',
      'the tarball holds server/s.test.ts',
      'the tarball holds test/plugin.test.ts'
    ]) expect(found.some(problem => problem.includes(text)), text).toBe(true)
  })
})
