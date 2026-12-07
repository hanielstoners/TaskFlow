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

// Storage layer. Online: Upstash Redis (private, REST). Local: database.json file.
const RURL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL
const RTOK = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN
const redis = async (cmd) => {
  const r = await fetch(RURL, { method: 'POST', headers: { Authorization: `Bearer ${RTOK}` }, body: JSON.stringify(cmd) })
  const j = await r.json()
  if (j.error) throw new Error(j.error)
  return j.result
}
const fromFile = () => (fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : empty())
const load = async () => {
  if (RURL) { const v = await redis(['GET', 'taskflow']); return v ? JSON.parse(v) : fromFile() } // first run online: start from database.json in git
  return fromFile()
}
const save = async (d) => {
  if (process.env.VERCEL && !RURL) throw Object.assign(new Error('Online storage is not set up yet. Add Upstash Redis to the Vercel project, then redeploy.'), { friendly: true })
  if (RURL) return redis(['SET', 'taskflow', JSON.stringify(d)])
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
