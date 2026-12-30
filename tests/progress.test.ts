import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gateOf, GROUP_SIZE, Progress, TOTAL_LEVELS } from '../src/progress.ts'

function memory(initial?: string) {
  let value = initial ?? null
  return { getItem: () => value, setItem: (_: string, next: string) => void (value = next) }
}

test('un nivel se abre al superar el anterior, aunque sea sin estrellas', () => {
  const progress = new Progress()
  assert.ok(progress.unlocked(0))
  assert.ok(!progress.unlocked(1))
  progress.record(0, 0)
  assert.ok(progress.unlocked(1))
  assert.ok(!progress.unlocked(2))
  assert.equal(progress.current(9), 1)
})

test('repetir un nivel solo cuenta si mejora', () => {
  const progress = new Progress()
  progress.record(0, 2)
  progress.record(0, 1)
  assert.equal(progress.total, 2)
  progress.record(0, 3)
  assert.equal(progress.total, 3)
})

test('la puerta del nivel 6 pide estrellas además de superar el 5, y valen las compradas', () => {
  const progress = new Progress()
  for (let i = 0; i < 5; i++) progress.record(i, 1)
  assert.ok(!progress.unlocked(5))
  assert.equal(progress.current(9), 4)
  progress.buyStar()
  assert.equal(progress.total, 6)
  assert.ok(progress.unlocked(5))
})

test('las puertas piden cada vez más y siempre se pueden abrir jugando', () => {
  const gates = Array.from({ length: TOTAL_LEVELS / GROUP_SIZE }, (_, group) => gateOf(group))
  assert.deepEqual(gates, [0, 6, 14, 23, 33, 44, 56, 69, 83, 98])
  const share = gates.slice(1).map((stars, i) => stars / ((i + 1) * GROUP_SIZE * 3))
  share.forEach((part, i) => assert.ok(part < 1 && (i === 0 || part > share[i - 1])))
})

test('el progreso sobrevive a cerrar el juego, también con niveles saltados por enlace', () => {
  const storage = memory()
  const progress = new Progress(storage)
  progress.record(0, 2)
  progress.record(8, 3)
  progress.buyStar()
  const again = new Progress(storage)
  assert.equal(again.total, 6)
  assert.ok(again.passed(8) && again.unlocked(8) && !again.passed(7))
  assert.equal(again.stars(0), 2)
})

test('un guardado estropeado o un navegador que no deja guardar no rompen el juego', (t) => {
  t.mock.method(console, 'warn', () => {})
  for (const text of ['{', 'null', '[]', '{"best":"x","bought":-1}', '{"best":["a",-2,null],"bought":null}']) {
    assert.equal(new Progress(memory(text)).total, 0)
  }
  const full = new Progress({ getItem: () => null, setItem: () => { throw new Error('lleno') } })
  full.record(0, 3)
  assert.equal(full.total, 3)
})

test('borrar el progreso lo deja como el primer día, también al volver a abrir', () => {
  const storage = memory('{"best":[3,2,1],"bought":4}')
  const progress = new Progress(storage)
  progress.reset()
  for (const now of [progress, new Progress(storage)]) {
    assert.equal(now.total, 0)
    assert.equal(now.current(50), 0)
    assert.ok(!now.unlocked(1))
  }
})
