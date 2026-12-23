#!/usr/bin/env node
/**
 * `just ui-atlas [--lang de|en] [--name now] [--jobs 6] [screen-id-part …]`
 *
 * Stack, made-up data, capture, canvas files, in one go. What was already running stays running.
 */
import { execSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

import { makeConfig } from './atlas.config.mjs'
import { capture, expand } from './engine/capture.mjs'
import { ROOT, startStack, stopStack } from './stack.mjs'
import { buildWorld } from './world.mjs'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    lang: { type: 'string', default: 'de' },
    name: { type: 'string', default: 'now' },
    jobs: { type: 'string', default: '6' },
  },
})

// Playwright and postcss belong to the frontend; the atlas installs nothing of its own.
const frontend = createRequire(join(ROOT, 'frontend', 'package.json'))
const { chromium } = frontend('@playwright/test')
const postcss = createRequire(frontend.resolve('vite'))('postcss')

await startStack()
let failed = 1
try {
  const world = await buildWorld(values.lang)
  const config = makeConfig({ lang: values.lang })
  const every = expand(config.screens, config.devices)
  config.order = every.map((s) => s.id)
  config.commit = execSync('git rev-parse --short HEAD', { cwd: ROOT, encoding: 'utf8' }).trim()
  const screens = every.filter((s) => !positionals.length || positionals.some((p) => s.id.includes(p)))
  const out = join(ROOT, 'tools', 'ui-atlas', '.out', values.name)
  const { atlas, failures } = await capture({ chromium, postcss, config, screens, out, context: world, concurrency: Number(values.jobs) })
  failed = failures.length
  console.log(`\n${atlas.screens.length} screens in ${out}${failed ? `, ${failed} failed: ${failures.map((f) => f.id).join(', ')}` : ''}`)
} finally {
  stopStack()
}
process.exit(failed ? 1 : 0)
