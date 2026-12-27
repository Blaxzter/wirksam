#!/usr/bin/env node
/**
 * The app the atlas is captured from: an isolated copy of the stack with its own database, on its
 * own ports, so a running `just dev` and its data are never touched.
 *
 *   node tools/ui-atlas/stack.mjs      (or `just ui-atlas-stack`)   Ctrl+C stops it
 *
 * Postgres is the dev container (started if it is down); the database is `wirksam_atlas`. Mail and
 * push point at nothing: whatever a root `.env` says, a made-up volunteer never mails anybody.
 */
import { execSync, spawn } from 'node:child_process'
import net from 'node:net'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const FRONTEND = `http://localhost:${process.env.UI_ATLAS_FRONTEND_PORT || 47310}`
export const BACKEND = `http://localhost:${process.env.UI_ATLAS_BACKEND_PORT || 47311}`
export const API = `${BACKEND}/api/v1`

const DB = 'wirksam_atlas'
export const ENV = {
  ...process.env,
  PYTHONIOENCODING: 'utf-8',
  POSTGRES_DB: DB,
  ENVIRONMENT: 'local',
  TESTING: 'true',
  STORAGE_BACKEND: 'postgres',
  FRONTEND_HOST: FRONTEND,
  BACKEND_CORS_ORIGINS: FRONTEND,
  // Not empty: the settings ignore an empty variable and would fall back to the one in `.env`.
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: '1',
  SMTP_USER: 'nobody',
  SMTP_PASSWORD: 'nothing',
  TELEGRAM_BOT_TOKEN: 'disabled',
  VITE_API_URL: API,
  VITE_E2E_AUTH_BYPASS: 'true',
}

// Not kept open: the seeding that follows blocks longer than uvicorn holds an idle connection, and
// the next request would go out on one that is already closed.
const answers = (url) => fetch(url, { headers: { Connection: 'close' } }).then((r) => r.ok, () => false)
export const isUp = async () => (await answers(`${API}/healthz`)) && (await answers(`${FRONTEND}/`))

const portOpen = (port) =>
  new Promise((done) => {
    const socket = net.connect({ port, host: '127.0.0.1' })
    socket.once('connect', () => (socket.destroy(), done(true)))
    socket.once('error', () => done(false))
  })

const children = []
export function stopStack() {
  for (const child of children.splice(0)) {
    if (process.platform === 'win32') {
      try {
        execSync(`taskkill /PID ${child.pid} /T /F`, { stdio: 'ignore' })
      } catch {
        // Already gone.
      }
    } else {
      try {
        process.kill(-child.pid, 'SIGTERM')
      } catch {
        // Already gone.
      }
    }
  }
}

/** Start what is not running yet. Resolves once both halves answer. */
export async function startStack({ output = 'ignore' } = {}) {
  if (await isUp()) return console.log(`→ using the atlas stack already on ${FRONTEND}`)
  const run = (cmd) => execSync(cmd, { cwd: ROOT, env: ENV, stdio: 'inherit' })
  if (!(await portOpen(Number(process.env.POSTGRES_PORT || 8432)))) run('docker compose up db -d --wait')
  run(`uv run --directory backend python ${JSON.stringify(resolve(ROOT, 'tools/ui-atlas/create_db.py'))}`)
  run('uv run --directory backend alembic upgrade head')
  const start = (cmd) =>
    children.push(spawn(cmd, { cwd: ROOT, env: ENV, shell: true, stdio: output, detached: process.platform !== 'win32' }))
  start(`uv run --directory backend uvicorn app.main:app --host 127.0.0.1 --port ${new URL(BACKEND).port}`)
  start(`pnpm --prefix frontend dev --host 127.0.0.1 --port ${new URL(FRONTEND).port} --strictPort`)
  for (let i = 0; i < 240; i++) {
    if (await isUp()) return console.log(`→ atlas stack on ${FRONTEND}`)
    await new Promise((r) => setTimeout(r, 500))
  }
  stopStack()
  throw new Error('the atlas stack did not come up; run `just ui-atlas-stack` to see why')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.on('SIGINT', () => (stopStack(), process.exit(0)))
  await startStack({ output: 'inherit' })
}
