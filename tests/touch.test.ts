import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Vector3 } from 'three'
import { Game } from '../src/game.ts'
import { ballTest, ceilingTest, flightTest, planetoidTest, stepsTest } from '../src/level.ts'

const DT = 1 / 60

for (const [name, level] of Object.entries({ planetoide: planetoidTest, techo: ceilingTest, cubo: stepsTest, esfera: ballTest, vuelo: flightTest })) {
  test(`en ${name} las estrellas se cogen en pleno vuelo, sin pisar`, () => {
    level.stars.forEach((star, i) => {
      const { point, normal } = level.surface.project(star)
      // Sin agarrarse: aquí se le pone en cada sitio de golpe.
      const game = new Game({ ...level, flight: { ...level.flight!, grip: undefined } })
      game.flight!.airborne = true
      const up = level.flight!.core.project(point).normal
      // El cuerpo queda a la altura de la estrella, a un lado.
      const side = up.clone().cross(new Vector3(0.3, 0.5, 0.8)).normalize()
      const at = (d: number) => point.clone().addScaledVector(normal, 0.3).addScaledVector(up, -0.39).addScaledVector(side, d)
      game.position.copy(at(1))
      game.update(1e-6)
      assert.ok(!game.taken[i], 'lejos')
      game.position.copy(at(0.5))
      game.update(1e-6)
      assert.ok(game.taken[i], 'rozando')
    })
  })
}

test('la coge con la cabeza al subir, y desde el suelo no llega', () => {
  const game = new Game(ceilingTest)
  const [star] = ceilingTest.stars
  game.position.copy(ceilingTest.surface.project(new Vector3(star.x, -1.5, star.z)).point)
  for (let i = 0; i < 20; i++) game.update(DT)
  assert.ok(!game.taken[0])
  game.thrust(true)
  for (let i = 0; i < 60 && !game.taken[0]; i++) game.update(DT)
  assert.ok(game.taken[0] && game.flight!.airborne)
})

test('la estrella de la plataforma alta no se coge volando desde debajo, ni desde la altura de la escalera', () => {
  for (const level of [stepsTest, ballTest]) for (const from of [0, 0.54]) {
    const game = new Game(level)
    const { core } = level.flight!
    const { point, normal } = core.project(level.stars[1])
    const side = normal.clone().cross(new Vector3(0, 0, 1)).normalize()
    for (let d = 0; d < 1.5; d += 0.1) {
      const under = core.project(point.clone().addScaledVector(side, d))
      game.flight!.airborne = true
      game.position.copy(under.point).addScaledVector(under.normal, from + 2.15)
      game.update(1e-6)
      assert.ok(!game.taken[1], `a ${d}`)
    }
  }
})
