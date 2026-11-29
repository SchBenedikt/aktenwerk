import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createSaveScheduler } from '../src/scheduler'

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

test('schnelle Eingaben werden g bundelt und mit dem letzten Stand gespeichert', async () => {
  const saved: string[] = []
  const states: string[] = []
  const scheduler = createSaveScheduler<string>(async item => { await wait(5); saved.push(item) }, { delay: 20, onChange: state => states.push(state), onError: () => {} })
  scheduler.schedule('doc', 'v1')
  scheduler.schedule('doc', 'v2')
  scheduler.schedule('doc', 'v3')
  await wait(70)
  assert.deepEqual(saved, ['v3'], 'nur der aktuelle Stand wird gespeichert')
  assert.equal(scheduler.pending(), 0)
  assert.equal(states[states.length - 1], 'saved')
  assert.ok(states.includes('saving'), 'Speicherstand wird sofort gemeldet')
})

test('flush speichert sofort ohne Wartezeit', async () => {
  const saved: string[] = []
  const scheduler = createSaveScheduler<string>(async item => { saved.push(item) }, { delay: 500, onChange: () => {}, onError: () => {} })
  scheduler.schedule('doc', 'v1')
  await scheduler.flush()
  assert.deepEqual(saved, ['v1'])
  assert.equal(scheduler.pending(), 0)
})

test('Speicherungen laufen nacheinander, nie gleichzeitig', async () => {
  let active = 0
  let maxActive = 0
  const saved: string[] = []
  const scheduler = createSaveScheduler<string>(async item => {
    active++; maxActive = Math.max(maxActive, active)
    await wait(8)
    saved.push(item); active--
  }, { delay: 4, onChange: () => {}, onError: () => {} })
  scheduler.schedule('a', 'v1')
  scheduler.schedule('b', 'v2')
  scheduler.schedule('c', 'v3')
  await scheduler.flush()
  assert.equal(maxActive, 1)
  assert.deepEqual(saved, ['v1', 'v2', 'v3'])
  assert.equal(scheduler.pending(), 0)
})

test('bei einem Fehler bleibt die Änderung erhalten und wird erneut versucht', async () => {
  const saved: string[] = []
  const errors: string[] = []
  let fail = true
  const scheduler = createSaveScheduler<string>(async item => {
    if (fail) { fail = false; throw new Error('Verbindung unterbrochen') }
    saved.push(item)
  }, { delay: 4, onChange: () => {}, onError: error => errors.push(error.message) })
  scheduler.schedule('doc', 'v1')
  await scheduler.flush()
  assert.deepEqual(errors, ['Verbindung unterbrochen'])
  assert.equal(scheduler.pending(), 1, 'Änderung darf nicht verloren gehen')
  await scheduler.flush()
  assert.deepEqual(saved, ['v1'])
  assert.equal(scheduler.pending(), 0)
})
