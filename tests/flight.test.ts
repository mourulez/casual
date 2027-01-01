import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Vector3 } from 'three'
import { PAD_SPEED } from '../src/controls.ts'
import { CEILING } from '../src/flight.ts'
import { Game } from '../src/game.ts'
import { levels } from '../src/level.ts'
import { DT, goTo, march, run } from './play.ts'

const [, level] = levels
/** Sin nada que ganar por el camino. */
const free = { ...level, goal: new Vector3(0, 99, 0), stars: [] }

test('un toque mantenido apenas un instante da un salto corto', () => {
  const game = new Game(free)
  game.thrust(true)
  run(game, 0.05)
  game.thrust(false)
  let top = 0
  run(game, 3, () => (top = Math.max(top, game.flight.height)))
  assert.ok(top > 0.1 && top < 0.5, `sube ${top}`)
  assert.equal(game.flight.airborne, false)
  assert.ok(game.position.distanceTo(free.start) < 1e-3)
})

test('mientras se mantiene pulsado sigue en lo más alto; sin batería cae, y no vuelve a despegar solo', () => {
  const game = new Game(free)
  const { flight } = game
  game.thrust(true)
  run(game, 1)
  let heading = new Vector3(1, 0, 0.3)
  let seconds = 1
  for (; flight.thrusting && seconds < 10; seconds += DT) {
    heading = march(game, heading)
    game.update(DT)
    assert.ok(Math.abs(flight.height - CEILING) < 0.15, `a ${flight.height}`)
  }
  assert.ok(seconds > 2.5 && seconds < 4, `aguanta ${seconds}`)
  assert.equal(flight.battery, 0)
  run(game, 4)
  assert.ok(!flight.airborne && !flight.thrusting)
  assert.equal(game.phase, 'playing')
})

test('la batería solo la gastan los motores y se recarga al pisar suelo', () => {
  const game = new Game(free)
  const { flight } = game
  run(game, 1, () => march(game, new Vector3(1, 0, 0)))
  assert.equal(flight.battery, 1)
  game.thrust(true)
  run(game, 1)
  game.thrust(false)
  game.update(DT)
  const left = flight.battery
  assert.ok(left > 0.6 && left < 0.75, `queda ${left}`)
  run(game, 0.2)
  assert.ok(flight.airborne)
  assert.equal(flight.battery, left)
  run(game, 2)
  assert.equal(flight.battery, 1)
})

test('vuela igual de deprisa bajo o alto, y andando va más rápido', () => {
  for (const altitude of [0, 0.6, 1.8, 4]) {
    const game = new Game(free)
    let heading = new Vector3(1, 0, 0.35)
    if (altitude) {
      game.flight.airborne = true
      game.position.addScaledVector(game.up, altitude)
    }
    for (let i = 0; i < 400; i++) {
      const before = game.position.clone()
      heading = march(game, heading)
      const speed = game.position.distanceTo(before) / DT
      assert.ok(Math.abs(speed / PAD_SPEED[altitude ? 'airborne' : 'walking'] - 1) < 0.02, `a ${altitude} va a ${speed}`)
    }
  }
})

test('las estrellas se cogen también en pleno vuelo, sin pisar', () => {
  level.stars.forEach((star, i) => {
    const up = star.clone().normalize()
    const side = up.clone().cross(new Vector3(0.3, 0.5, 0.8)).normalize()
    const game = new Game(level)
    game.flight.airborne = true
    const at = (away: number) => star.clone().addScaledVector(up, 0.2).addScaledVector(side, away)
    game.position.copy(at(1))
    game.update(1e-6)
    assert.ok(!game.taken[i], 'lejos')
    game.position.copy(at(0.5))
    game.update(1e-6)
    assert.ok(game.taken[i] && game.flight.airborne, 'rozando')
  })
})

test('sobre la bandera no se gana hasta pisar, y ganar apaga los motores', () => {
  const near = level.goal.clone().add(new Vector3(0.6, 0, 0))
  const flown = new Game({ ...level, start: level.surface.project(near).point })
  flown.thrust(true)
  run(flown, 0.5)
  goTo(flown, level.goal, () => flown.position.clone().normalize().distanceTo(level.goal.clone().normalize()) < 0.01)
  assert.equal(flown.phase, 'playing')
  flown.thrust(false)
  run(flown, 2)
  assert.equal(flown.phase, 'won')

  // Justo al ir a despegar.
  const walked = new Game(level)
  walked.position.copy(near)
  walked.thrust(true)
  walked.position.copy(level.goal)
  walked.update(DT)
  assert.equal(walked.phase, 'won')
  assert.ok(!walked.flight.thrusting)
})
