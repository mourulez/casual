import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Quaternion, Vector3 } from 'three'
import { Game } from '../src/game.ts'
import { levels } from '../src/level.ts'
import { goTo, march, run } from './play.ts'

const [level] = levels
const relief = level.relief!
const trunk = relief.trunk!
const [star] = level.stars

/** Un punto cualquiera cerca de la palmera, siempre los mismos. */
function* around(count: number) {
  let seed = 11
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let i = 0; i < count; i++) {
    yield trunk.axis(random()).add(new Vector3(random() - 0.5, random() - 0.5, random() - 0.5).multiplyScalar(2))
  }
}

test('el tronco y el suelo son una sola superficie, sin esquinas', () => {
  for (const p of around(4000)) {
    if (p.length() < relief.planet.sea + 0.1) continue
    const { point, normal } = relief.project(p)
    assert.ok(Math.abs(relief.distance(point)) < 1e-5)
    const beside = relief.project(point.clone().add(new Vector3(0.006, -0.006, 0.004)))
    assert.ok(beside.normal.angleTo(normal) < 0.2, `gira ${beside.normal.angleTo(normal)}`)
  }
})

test('la estrella está arriba del todo, lejos del alcance desde el suelo', () => {
  assert.ok(star.length() - relief.planet.sea > 1.6)
  assert.ok(relief.project(star).normal.dot(star.clone().normalize()) > 0.95)
  const game = new Game(level)
  for (let i = 0; i < 36; i++) {
    game.reset()
    const foot = star.clone().setLength(3.3).applyAxisAngle(new Vector3(1, 0.3, 0).cross(star).normalize(), 0.3).applyAxisAngle(star.clone().normalize(), i / 5.7)
    game.position.copy(relief.project(foot).point)
    run(game, 0.1)
    if (game.up.dot(game.gravity) > 0.9) assert.ok(!game.taken[0])
  }
})

test('se sube andando por cualquier lado del tronco, sin volar, y arriba se queda de pie', () => {
  for (let i = 0; i < 12; i++) {
    const game = new Game(level)
    const out = new Vector3(0, 1, 0).cross(star).normalize().applyAxisAngle(star.clone().normalize(), (i / 12) * Math.PI * 2)
    game.position.copy(relief.project(trunk.axis(0.2).addScaledVector(out, 0.9)).point)
    goTo(game, star, () => game.taken[0] || game.flight.airborne)
    assert.ok(game.taken[0], `no llega desde ${i}`)
    goTo(game, star, () => game.position.distanceTo(star) < 0.02)
    assert.ok(game.up.dot(game.gravity) > 0.95)
    assert.ok(game.battery > 90)
  }
})

test('las hojas no cuentan: se vuela a través de ellas', () => {
  const game = new Game(level)
  // Por fuera del tronco, a la altura de las hojas, no hay nada.
  const beyond = trunk.axis(1).addScaledVector(trunk.side, 0.9)
  assert.ok(relief.distance(beyond) > 0.45)
  game.position.copy(star)
  // Desde arriba se sale andando por el borde y se baja por el tronco hasta el suelo.
  let heading = trunk.side.clone()
  let { up } = game
  for (let i = 0; i < 240 && game.position.length() > 3.4; i++) {
    heading = march(game, heading)
    game.update(1 / 60)
    heading.applyQuaternion(new Quaternion().setFromUnitVectors(up, up = game.up))
    assert.ok(!game.flight.airborne)
  }
  assert.ok(game.position.length() < 3.5)
})
