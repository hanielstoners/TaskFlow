import express from 'express'
import fs from 'fs'
import { randomUUID as uid } from 'crypto'

const FILE = 'database.json'
const empty = () => ({ tasks: [], audit: [], points: 0 })
const app = express()
app.use(express.json())

// Optional shared password for the online version (set APP_PASSWORD in Vercel). Not used locally.
if (process.env.APP_PASSWORD) {
  app.use('/api', (req, res, next) => {
    const pass = Buffer.from((req.headers.authorization || '').slice(6), 'base64').toString().split(':').slice(1).join(':')
    if (pass === process.env.APP_PASSWORD) return next()
    res.set('WWW-Authenticate', 'Basic realm="TaskFlow"').status(401).send('Password required')
  })
}

// Storage layer. With SUPABASE_URL + SUPABASE_SECRET_KEY: Supabase Postgres (table taskflow_data, one JSON row).
// Without them: local database.json file. Server-side only; the secret key never reaches the browser.
const SB_URL = process.env.SUPABASE_URL ? process.env.SUPABASE_URL.replace(/\/$/, '') : ''
const SB_KEY = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || ''
const useSb = !!(SB_URL && SB_KEY)
const sb = async (path, opts = {}) => {
  const headers = { apikey: SB_KEY, 'Content-Type': 'application/json', ...(SB_KEY.startsWith('eyJ') ? { Authorization: `Bearer ${SB_KEY}` } : {}), ...opts.headers }
  const r = await fetch(`${SB_URL}/rest/v1/taskflow_data${path}`, { ...opts, headers })
  if (!r.ok) throw new Error(`Supabase ${r.status}: ${await r.text()}`)
  const text = await r.text() // saves reply with an empty body
  return text ? JSON.parse(text) : null
}
const fromFile = () => (fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : empty())
const load = async () => {
  if (useSb) { const rows = await sb('?id=eq.main&select=data'); return rows.length ? rows[0].data : fromFile() } // first run: start from database.json
  return fromFile()
}
const save = async (d) => {
  if (useSb) return sb('?on_conflict=id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ id: 'main', data: d, updated_at: new Date().toISOString() }) })
  if (process.env.VERCEL) throw Object.assign(new Error('Online storage is not set up yet. Add SUPABASE_URL and SUPABASE_SECRET_KEY in the Vercel project settings, then redeploy.'), { friendly: true })
  fs.writeFileSync(FILE, JSON.stringify(d, null, 2))
}

const now = () => new Date().toISOString()
const log = (d, action, t) => d.audit.unshift({ at: now(), action, task: t.title })
const snap = (t) => { const { versions, ...data } = t; t.versions.push({ at: now(), data }) }
const local = (dt) => new Date(dt - dt.getTimezoneOffset() * 6e4).toISOString().slice(0, 16)

function nextDeadline(iso, rec) {
  const dt = new Date(iso)
  if (rec === 'daily') dt.setDate(dt.getDate() + 1)
  if (rec === 'weekly') dt.setDate(dt.getDate() + 7)
  if (rec === 'monthly') dt.setMonth(dt.getMonth() + 1)
  return local(dt)
}

const route = (fn) => async (req, res) => {
  try {
    const d = await load()
    const t = d.tasks.find((x) => x.id === req.params.id)
    if (req.params.id && !t) return res.status(404).json({ error: 'Task not found' })
    fn(d, t, req.body)
    await save(d)
    res.json(d)
  } catch (e) { console.error(e); res.status(500).json({ error: e.friendly ? e.message : 'Could not save. Please try again.' }) }
}

app.get('/api/state', async (_q, res) => { try { res.json(await load()) } catch (e) { console.error(e); res.status(500).json({ error: 'Could not load' }) } })

app.post('/api/tasks', route((d, _t, b) => {
  const t = { ...b, id: uid(), status: 'active', createdAt: now(), earned: 0, versions: [] }
  d.tasks.push(t); log(d, 'Created', t)
}))

app.put('/api/tasks/:id', route((d, t, b) => {
  snap(t); Object.assign(t, b, { id: t.id, versions: t.versions }); log(d, 'Edited', t)
}))

app.delete('/api/tasks/:id', route((d, t) => {
  d.tasks = d.tasks.filter((x) => x.id !== t.id); log(d, 'Deleted', t)
}))

app.post('/api/tasks/:id/complete', route((d, t) => {
  snap(t)
  const overdue = t.deadline && new Date(t.deadline) < new Date()
  t.status = 'completed'; t.completedAt = now()
  t.earned = overdue ? 0.5 : 1 // 1 point on time, half a point if overdue
  d.points += t.earned; log(d, `Completed (+${t.earned} points)`, t)
  if (t.recurrence && t.recurrence !== 'none' && t.deadline) {
    d.tasks.push({
      ...t, id: uid(), status: 'active', createdAt: now(), earned: 0, versions: [], completedAt: undefined,
      deadline: nextDeadline(t.deadline, t.recurrence), items: (t.items || []).map((i) => ({ ...i, done: false })),
    })
  }
}))

app.post('/api/tasks/:id/abort', route((d, t) => {
  snap(t); t.status = 'aborted'; log(d, 'Aborted', t)
}))

app.post('/api/tasks/:id/undo', route((d, t) => {
  const v = t.versions.pop()
  if (!v) return
  d.points -= t.earned || 0
  Object.assign(t, v.data); log(d, 'Undid last change', t)
}))

if (!process.env.VERCEL) {
  if (fs.existsSync('dist')) app.use(express.static('dist'))
  app.listen(3001, () => console.log('TaskFlow API running on http://localhost:3001'))
}

export default app
