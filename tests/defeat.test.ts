import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Vector3 } from 'three'
import { Game } from '../src/game.ts'
import type { Defeat } from '../src/game.ts'
import { levels } from '../src/level.ts'
import { Robot } from '../src/robot.ts'
import { DT, run } from './play.ts'

const [, level] = levels
const ASIDE = new Vector3(1, 0, 0)

test('sin batería en el aire cae, y ya no responde al dedo', () => {
  const game = new Game(level)
  game.thrust(true)
  run(game, 0.6)
  assert.ok(game.flight.airborne)
  game.lose('lost')
  run(game, 2)
  assert.equal(game.flight.airborne, false)
  assert.equal(game.flight.thrusting, false)
  const at = game.position.clone()
  game.thrust(true)
  game.move(ASIDE, 0.1)
  run(game, 1)
  assert.ok(game.position.distanceTo(at) < 1e-9)
  assert.equal(game.phase, 'lost')
})

test('la recarga de emergencia deja seguir una sola vez por intento, y solo sin batería', () => {
  const game = new Game(level)
  game.recharge()
  assert.equal(game.recharged, false)
  game.lose('lost')
  game.recharge()
  assert.equal(game.phase, 'playing')
  assert.equal(game.flight.battery, 0.2)
  game.lose('lost')
  game.recharge()
  assert.equal(game.phase, 'lost')
  game.reset()
  assert.deepEqual([game.phase, game.recharged], ['playing', false])
  game.lose('dead')
  game.recharge()
  assert.equal(game.phase, 'dead')
})

test('tras ganar o perder ya no se puede perder de otra forma', () => {
  const game = new Game(level)
  game.lose('shocked')
  game.lose('dead')
  assert.equal(game.phase, 'shocked')
})

for (const [how, mood] of [['lost', 'asleep'], ['dead', 'dead'], ['shocked', 'shocked']] as [Defeat, Robot['mood']][]) {
  test(`la animación de «${how}» acaba, y al reintentar el robot vuelve entero`, () => {
    const robot = new Robot(level)
    robot.place(level.start, ASIDE)
    const parts = () => robot.object.children.map(({ scale }) => scale.toArray())
    robot.update(DT, ASIDE)
    const before = parts()
    robot.mood = mood
    assert.equal(robot.settled, false)
    let seconds = 0
    for (; !robot.settled && seconds < 5; seconds += DT) robot.update(DT, ASIDE)
    assert.ok(seconds > 0.05 && seconds < 2, `tarda ${seconds}`)
    robot.place(level.start, ASIDE)
    robot.update(DT, ASIDE)
    assert.equal(robot.mood, 'normal')
    assert.deepEqual(robot.object.scale.toArray(), [1, 1, 1])
    assert.deepEqual(robot.object.position.toArray(), [0, 0, 0])
    parts().forEach((scale, i) => scale.forEach((s, axis) => assert.ok(Math.abs(s - before[i][axis]) < 0.02)))
  })
}
