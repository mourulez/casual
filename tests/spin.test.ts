import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Vector3 } from 'three'
import type { Object3D } from 'three'
import { Game } from '../src/game.ts'
import { levels } from '../src/level.ts'
import { Robot } from '../src/robot.ts'
import { SPIN, spinHeight, spinTwist } from '../src/spin.ts'
import { DT, march, run } from './play.ts'

const free = { ...levels[1], goal: new Vector3(0, 99, 0), stars: [] }

test('da una vuelta entera, y la acaba antes de tocar el suelo', () => {
  assert.ok(Math.abs(spinTwist(0)) < 1e-9)
  assert.equal(spinHeight(SPIN.leave), 0)
  assert.ok(Math.abs(spinTwist(SPIN.land - 0.02) - Math.PI * 2) < 1e-3)
  assert.ok(spinHeight(SPIN.land - 0.02) > 0)
})

test('flota, vuelve a caer donde estaba y gasta lo que un salto corto', () => {
  const game = new Game(free)
  game.spin()
  let top = 0
  run(game, SPIN.land + 0.1, () => (top = Math.max(top, game.flight.height)))
  assert.ok(top > 0.45 && top < 0.65, `sube ${top}`)
  assert.ok(!game.flight.airborne && game.flight.spin === null)
  assert.ok(game.position.distanceTo(free.start) < 1e-3)
  assert.equal(Math.round(game.battery), 97)
})

test('en el aire no empieza otro, y con los motores se puede seguir hacia arriba', () => {
  const game = new Game(free)
  game.spin()
  run(game, 0.5)
  const { spin } = game.flight
  game.spin()
  assert.equal(game.flight.spin, spin)
  game.thrust(true)
  run(game, 1)
  assert.ok(game.flight.height > 1.5)
  game.spin()
  assert.equal(game.flight.spin, null)
})

test('las patas se abren al girar y acaba de pie, mirando a donde miraba, también en marcha', () => {
  for (const speed of [0, 2.4]) {
    const game = new Game(free)
    const robot = new Robot(free)
    const { body, legs, heading } = robot as unknown as { body: Object3D; legs: { foot: Object3D; hang: Vector3 }[]; heading: Vector3 }
    let ahead = new Vector3(0, 0, 1)
    robot.place(game.position, ahead)
    const last = legs.map(({ foot }) => foot.position.clone())
    let [widest, fastest] = [0, 0]
    const frame = () => {
      if (speed) ahead = march(game, ahead, speed)
      const { airborne, speed: falling } = game.flight
      game.update(DT)
      const { flight } = game
      if (airborne && !flight.airborne) robot.land(Math.abs(falling))
      robot.airborne = flight.airborne
      robot.falling = flight.falling
      robot.spin = flight.spin
      robot.position.copy(game.position)
      robot.update(DT, speed ? ahead : new Vector3())
      legs.forEach(({ foot }, i) => {
        const out = foot.position.clone().sub(body.position)
        if (flight.spin !== null) widest = Math.max(widest, out.clone().projectOnPlane(game.up).length())
        fastest = Math.max(fastest, foot.position.distanceTo(last[i]))
        last[i].copy(foot.position)
      })
    }
    for (let i = 0; i < 30; i++) frame()
    fastest = 0
    game.spin()
    for (let i = 0; i < 90; i++) frame()
    assert.ok(widest > 0.72, `se abren ${widest}`)
    assert.ok(fastest < 0.3, `un pie salta ${fastest} en un fotograma`)
    const front = new Vector3(0, 0, 1).applyQuaternion(body.quaternion)
    assert.ok(front.angleTo(heading) < 0.25)
    for (const { foot } of legs) assert.ok(Math.abs(foot.position.length() - 2.6) < 0.15)
  }
})
