import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_FORMAT } from '../src/storage'
import { buildBackup, inspectBackup } from '../src/backup'
import { linkCandidate, normalizeProject, openCandidates, projectStats, type Project } from '../src/projects'
import { remoteCreateProject, remoteDeleteProject, remoteDeleteResearchTask, remoteSaveProject } from '../src/remote'

const now = '2026-12-08T10:00:00.000Z'

const project: Project = {
  id: 'project-1', number: 1, code: 'SCH-00001', name: 'Herkunft der Familie Müller', question: 'Woher stammt Anna Müller?',
  notes: [
    { id: 'note-1', text: 'Tauf- und Heiratsregister prüfen', shared: true, createdAt: now, updatedAt: now },
    { id: 'note-2', text: 'Interner Hinweis', shared: false, createdAt: now, updatedAt: now },
  ],
  createdAt: now, updatedAt: now,
  candidates: [
    { id: 'candidate-1', number: 2, code: 'SCH-00002', title: 'Taufregister Musterstadt 1881', kind: 'Kirchenbuch', repository: 'Pfarrarchiv', reference: 'KB 12', url: '', note: 'Noch nicht digitalisiert', status: 'idea', documentId: '', createdAt: now, updatedAt: now },
    { id: 'candidate-2', number: 3, code: 'SCH-00003', title: 'Heiratsregister 1902', kind: 'Standesamt', repository: 'Stadtarchiv', reference: 'C 4', url: '', note: '', status: 'linked', documentId: 'doc-1', createdAt: now, updatedAt: now },
  ],
}

const snapshot = (projects: Project[], documents: Array<{ id: string; code?: string; assets: unknown[] }> = []) => ({
  format: 'aktenwerk-webdav', version: 2,
  idFormat: DEFAULT_FORMAT, documentTypes: ['Urkunde'], sequence: 0, documents,
  personSequence: 0, people: [], relations: [], researchTasks: [], projectSequence: projects.length ? 1 : 0, projects,
})

function mockFetch(initial: unknown) {
  let manifest = initial
  let saved: any = null
  const realFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, options?: RequestInit) => {
    const url = String(input)
    const json = (data: unknown) => new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } })
    if (url === '/api/archive/snapshot' && (!options?.method || options.method === 'GET')) return json({ manifest, etag: 'etag-1' })
    if (url === '/api/archive/snapshot' && options?.method === 'PUT') { saved = JSON.parse(String(options.body)); manifest = saved; return json({ saved: true }) }
    throw new Error(`Unerwartete Anfrage: ${url}`)
  }) as typeof fetch
  return { saved: () => saved, restore: () => { globalThis.fetch = realFetch } }
}

test('legacy projects gain missing fields without losing their question or candidate order', () => {
  const legacy = {
    id: 'project-1', name: 'Herkunft', question: 'Woher?', note: 'Alte Notiz', createdAt: now,
    candidates: [{ id: 'candidate-1', title: 'Taufregister', documentId: 'doc-1' }],
  } as unknown as Project
  const normalized = normalizeProject(legacy)
  assert.equal(normalized.question, 'Woher?')
  assert.equal(normalized.notes[0].text, 'Alte Notiz')
  assert.equal(normalized.notes[0].shared, true)
  assert.equal(normalized.code, '')
  assert.equal(normalized.candidates[0].kind, 'Sonstiges')
  assert.equal(normalized.candidates[0].code, '')
  assert.equal(normalized.candidates[0].number, 0)
  assert.equal(normalized.candidates[0].status, 'linked')
  assert.equal(normalized.candidates[0].repository, '')
})

test('project statistics separate linked, open and discarded candidates', () => {
  const stats = projectStats(project)
  assert.deepEqual(stats, { candidates: 2, linked: 1, open: 1, excluded: 0 })
  assert.deepEqual(projectStats({ ...project, candidates: [...project.candidates, { ...project.candidates[0], id: 'c3', status: 'excluded' }] }), { candidates: 3, linked: 1, open: 1, excluded: 1 })
  assert.equal(linkCandidate(project.candidates[0], 'doc-1').status, 'linked')
  assert.equal(linkCandidate(project.candidates[1], '').status, 'found')
})

test('projects can be created with a name and question before any source exists', async () => {
  const mock = mockFetch(snapshot([]))
  try {
    const created = await remoteCreateProject('Herkunft der Familie Müller', 'Woher stammt Anna?')
    assert.equal(created.code, 'SCH-00001')
    assert.equal(created.name, 'Herkunft der Familie Müller')
    assert.equal(created.question, 'Woher stammt Anna?')
    assert.deepEqual(created.candidates, [])
    const saved = mock.saved()
    assert.equal(saved.projects.length, 1)
    assert.equal(saved.sequence, 1)
    assert.equal(saved.idFormat.nextNumber, 2)
    assert.equal(saved.projects[0].code, 'SCH-00001')
  } finally { mock.restore() }
})

test('projects draw from the same running signature as documents', async () => {
  const mock = mockFetch(snapshot([], [{ id: 'doc-1', code: 'SCH-00001', assets: [] }]))
  try {
    const created = await remoteCreateProject('Neues Projekt', 'Frage')
    assert.equal(created.code, 'SCH-00002')
    assert.equal(mock.saved().idFormat.nextNumber, 3)
    assert.equal(mock.saved().sequence, 2)
  } finally { mock.restore() }
})

test('saving a project keeps candidates without files and only links existing archive documents', async () => {
  const mock = mockFetch(snapshot([project], [{ id: 'doc-1', assets: [] }]))
  try {
    const draft = {
      ...project,
      candidates: [
        project.candidates[0],
        { ...project.candidates[1], documentId: 'doc-1' },
        { ...project.candidates[0], id: 'candidate-3', title: 'Verlorene Quelle', documentId: 'doc-fehlt' },
      ],
    }
    await remoteSaveProject(draft)
    const saved = mock.saved()
    assert.equal(saved.projects[0].candidates.length, 3)
    assert.equal(saved.projects[0].candidates[0].title, 'Taufregister Musterstadt 1881')
    assert.equal(saved.projects[0].candidates[0].documentId, '')
    assert.equal(saved.projects[0].candidates[1].documentId, 'doc-1')
    assert.equal(saved.projects[0].candidates[1].status, 'linked')
    assert.equal(saved.projects[0].candidates[2].documentId, '')
    assert.equal(saved.projects[0].candidates[2].status, 'idea')
    assert.equal(saved.projects[0].candidates[2].code, 'SCH-00004')
  } finally { mock.restore() }
})

test('project questions create one research task and keep it in sync', async () => {
  const mock = mockFetch(snapshot([]))
  try {
    const created = await remoteCreateProject('Herkunft der Familie Müller', 'Woher stammt Anna?')
    let saved = mock.saved()
    assert.equal(saved.researchTasks.length, 1)
    const taskId = saved.researchTasks[0].id
    assert.equal(saved.researchTasks[0].projectId, created.id)
    assert.equal(saved.researchTasks[0].title, 'Herkunft der Familie Müller')
    assert.equal(saved.researchTasks[0].question, 'Woher stammt Anna?')

    await remoteSaveProject({ ...created, name: 'Familie Müller', question: 'Woher stammt Anna Müller genau?' })
    saved = mock.saved()
    assert.equal(saved.researchTasks.length, 1)
    assert.equal(saved.researchTasks[0].id, taskId)
    assert.equal(saved.researchTasks[0].title, 'Familie Müller')
    assert.equal(saved.researchTasks[0].question, 'Woher stammt Anna Müller genau?')

    await remoteDeleteProject(created.id)
    saved = mock.saved()
    assert.equal(saved.researchTasks[0].projectId, '')
  } finally { mock.restore() }
})

test('deleting a linked research task clears the project question instead of recreating it', async () => {
  const mock = mockFetch(snapshot([]))
  try {
    const created = await remoteCreateProject('Projekt', 'Frage aus dem Projekt')
    const taskId = mock.saved().researchTasks[0].id
    await remoteDeleteResearchTask(taskId)
    const saved = mock.saved()
    assert.equal(saved.researchTasks.length, 0)
    assert.equal(saved.projects[0].question, '')
    assert.equal(saved.projects[0].id, created.id)
  } finally { mock.restore() }
})

test('projects without a question do not create empty research tasks', async () => {
  const mock = mockFetch(snapshot([]))
  try {
    await remoteCreateProject('Nur ein Arbeitstitel')
    assert.equal(mock.saved().researchTasks.length, 0)
  } finally { mock.restore() }
})

test('the catalog lists only project candidates that are not yet linked to a file', () => {
  const open = openCandidates([project])
  assert.equal(open.length, 1)
  assert.equal(open[0].project.id, project.id)
  assert.equal(open[0].candidate.id, 'candidate-1')
})

test('backup roundtrip retains projects with their candidate questions and links', async () => {
  const zip = await buildBackup([], DEFAULT_FORMAT, undefined, undefined, [], [], [], [project])
  const preview = await inspectBackup(new File([zip], 'aktenwerk.zip'))
  assert.equal(preview.projects.length, 1)
  assert.equal(preview.projects[0].question, 'Woher stammt Anna Müller?')
  assert.equal(preview.projects[0].candidates[1].documentId, 'doc-1')
  assert.equal(preview.projects[0].candidates[0].note, 'Noch nicht digitalisiert')
})
