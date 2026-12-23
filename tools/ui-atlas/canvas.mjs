#!/usr/bin/env node
/** `just ui-atlas-canvas [--name now] [--before before]`: canvas files from an atlas already captured. */
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

import { buildCanvas } from './engine/canvas.mjs'
import { FLOWS } from './screens/flows.mjs'
import { ROOT } from './stack.mjs'

const { values } = parseArgs({ options: { name: { type: 'string', default: 'now' }, before: { type: 'string', default: 'before' } } })
const frontend = createRequire(join(ROOT, 'frontend', 'package.json'))
const out = join(ROOT, 'tools', 'ui-atlas', '.out')
const reviewFile = join(ROOT, 'tools', 'ui-atlas', 'review.json')
const result = await buildCanvas({
  chromium: frontend('@playwright/test').chromium,
  postcss: createRequire(frontend.resolve('vite'))('postcss'),
  atlasDir: join(out, values.name),
  beforeDir: existsSync(join(out, values.before)) ? join(out, values.before) : undefined,
  out: join(out, 'canvas'),
  title: 'WirkSam: every screen',
  flows: FLOWS,
  review: existsSync(reviewFile) ? JSON.parse(readFileSync(reviewFile, 'utf8')).canvas : undefined,
})
console.log(`${result.boards} artboards (${result.pairs} before/after pairs), ${result.files} files in ${join(out, 'canvas')}`)
