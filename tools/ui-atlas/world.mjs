/**
 * The people and data behind the screens: the public demo's event (`just seed`), run by Lena, with a
 * volunteer who has booked, a newcomer in no event, a founder whose event is still empty, and a guest
 * who signed up through a shared list.
 * Made-up, idempotent, and one per language and day, since the demo's dates hang on today.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import { API, ENV, ROOT } from './stack.mjs'

const NAMES = {
  de: { organiser: 'Lena Hartmann', volunteer: 'Miriam Vogt', newcomer: 'Jonas Neumann', founder: 'Nora Falk', admin: 'Petra Lindner', guest: 'Anke Brandt' },
  en: { organiser: 'Helen Hart', volunteer: 'Miriam Vaughan', newcomer: 'Jonas Newman', founder: 'Nora Falk', admin: 'Petra Lindley', guest: 'Annie Brand' },
}

export async function call(method, path, as, body) {
  const res = await fetch(API + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(as ? { 'X-Test-User-Email': as } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text.slice(0, 300)}`)
  return text ? JSON.parse(text) : null
}

export async function buildWorld(lang) {
  const now = new Date()
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`
  const people = Object.fromEntries(
    Object.entries(NAMES[lang]).map(([role, name]) => [role, { name, email: `${name.split(' ')[0].toLowerCase()}.${lang}${stamp}@example.org` }]),
  )
  const { organiser, volunteer, newcomer, founder, admin, guest } = people
  const seedUser = (p, roles = []) =>
    call('POST', '/testing/seed', null, { email: p.email, name: p.name, roles, preferred_language: lang })

  const seeded = spawnSync('uv', ['run', '--directory', 'backend', 'python', '-m', 'app.scripts.seed_demo', '--lang', lang], {
    cwd: ROOT,
    env: { ...ENV, DEV_SEED_EMAIL: organiser.email },
    encoding: 'utf8',
  })
  if (seeded.status !== 0) throw new Error(`the demo seed failed:\n${seeded.stderr}`)
  await seedUser(organiser) // the seeder makes a platform admin; Lena is an ordinary organiser
  await Promise.all([seedUser(volunteer), seedUser(newcomer), seedUser(founder), seedUser(admin, ['admin'])])

  const eventId = (await call('GET', '/users/me', organiser.email)).selected_event_id
  const members = await call('GET', `/events/${eventId}/members`, organiser.email)
  const isNew = !JSON.stringify(members).includes(volunteer.email)
  const { items: tasks } = await call('GET', `/tasks/?event_id=${eventId}&limit=100`, organiser.email)
  const { items: lists } = await call('GET', `/events/${eventId}/shared-lists`, organiser.email)
  const { items: shifts } = await call('GET', '/shifts/?limit=200', organiser.email)
  const mine = shifts.filter((s) => tasks.some((t) => t.id === s.task_id))
  const today = now.toLocaleDateString('sv')
  const free = mine
    .filter((s) => s.date > today && s.current_bookings < s.max_bookings)
    .sort((a, b) => `${a.date}${a.start_time}`.localeCompare(`${b.date}${b.start_time}`))

  if (isNew) {
    const invitation = await call('POST', `/events/${eventId}/invitations`, organiser.email, { email: volunteer.email, role: 'member' })
    await call('POST', `/invitations/${invitation.token}/accept`, volunteer.email)
    await call('PUT', '/users/me/selected-event', volunteer.email, { selected_event_id: eventId })
    let booked = 0
    const days = new Set()
    for (const shift of free) {
      if (booked === 3) break
      if (days.has(shift.date)) continue
      // Some shifts belong to a team; those refuse, the next one will do.
      if (await call('POST', '/bookings/', volunteer.email, { shift_id: shift.id }).then(() => true, () => false)) {
        days.add(shift.date)
        booked++
      }
    }
  }
  // An event as it is a minute after it was created: nothing in it yet.
  if (!(await call('GET', '/users/me', founder.email)).selected_event_id) {
    const day = (n) => new Date(now.getTime() + n * 86_400_000).toLocaleDateString('sv')
    const own = await call('POST', '/events/', founder.email, {
      name: lang === 'de' ? 'Stadtteilfest 2027' : 'Neighbourhood day 2027',
      start_date: day(150), end_date: day(151), status: 'published', visibility: 'private',
    })
    await call('PUT', '/users/me/selected-event', founder.email, { selected_event_id: own.id })
  }
  const { items: bookings } = await call('GET', '/bookings/me', volunteer.email).catch(() => call('GET', '/bookings/', volunteer.email))

  const open = await call('POST', `/events/${eventId}/invitations`, organiser.email, { role: 'member' })
  const code = lists[0].code

  // A guest with two sign-ups through the shared list; the token opens their own page. Kept for the
  // next run on the same event, or every run would take two more places until none is left.
  const saved = resolve(ROOT, 'tools/ui-atlas/.out', `guest-${eventId}.json`)
  const listed = new Set(lists[0].tasks.map((t) => t.id))
  let guestToken = existsSync(saved) ? JSON.parse(readFileSync(saved, 'utf8')) : undefined
  const known = guestToken && (await call('POST', '/public/guest-signups/manage', null, { token: guestToken.token }).then(() => true, () => false))
  if (!known) guestToken = undefined
  for (const shift of known ? [] : free.filter((s) => listed.has(s.task_id))) {
    if (guestToken && shift.date === guestToken.date) continue
    const answer = await call('POST', `/public/shared-lists/${code}/signups`, null, {
      shift_id: shift.id,
      name: guest.name,
      email: guest.email,
      show_names: 'first',
      language: lang,
      guest_token: guestToken?.token,
    }).catch(() => null)
    if (!answer) continue
    const second = !!guestToken
    guestToken = { token: answer.guest_token, date: shift.date }
    if (second) break
  }
  if (!guestToken) throw new Error('nobody could sign up through the shared list, so the guest has no page to show')
  mkdirSync(dirname(saved), { recursive: true })
  writeFileSync(saved, JSON.stringify(guestToken))
  return { lang, people, eventId, tasks, shifts: mine, free, lists, code, bookings, inviteToken: open.token, guestToken: guestToken?.token }
}

if (process.argv[2] === '--print') {
  const w = await buildWorld(process.argv[3] ?? 'de')
  console.log(JSON.stringify({ ...w, shifts: w.shifts.length, free: w.free.slice(0, 2), tasks: w.tasks.map((t) => [t.id, t.name]) }, null, 1).slice(0, 5000))
}
