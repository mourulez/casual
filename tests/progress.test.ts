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

test('lo guardado con el orden antiguo se lleva una sola vez al nuevo, sin perder estrellas', () => {
  const storage = memory('{"best":[3,1,2,null,3,2,1,0,3],"bought":2}')
  const progress = new Progress(storage)
  // La losa del 7 pasa a la piscina del 2 y los antiguos 2 a 6 avanzan un puesto.
  const now = (from: Progress) => Array.from({ length: 10 }, (_, i) => (from.passed(i) ? from.stars(i) : null))
  const expected = [3, 1, 1, 2, null, 3, 2, 0, 3, null]
  assert.deepEqual(now(progress), expected)
  assert.equal(progress.total, 17)
  progress.buyStar()
  const again = new Progress(storage)
  assert.deepEqual(now(again), expected)
  assert.equal(again.total, 18)
})

test('quien iba por los primeros niveles conserva lo abierto y tiene la piscina por jugar', () => {
  const progress = new Progress(memory('{"best":[3,2,1],"bought":0}'))
  assert.equal(progress.total, 6)
  assert.ok(progress.unlocked(1) && !progress.passed(1))
  assert.ok(progress.passed(2) && progress.passed(3) && progress.unlocked(4) && !progress.unlocked(5))
  assert.equal(progress.current(50), 1)
})
