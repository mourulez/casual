import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Quaternion, Vector3 } from 'three'
import { CEILING } from '../src/flight.ts'
import { BATTERY, Game } from '../src/game.ts'
import { flightTest, levels } from '../src/level.ts'

const DT = 1 / 60

function run(game: Game, seconds: number, each?: () => void) {
  for (let i = 0; i < seconds * 60; i++) {
    each?.()
    game.update(DT)
  }
}

/** Mantiene pulsado un rato y después planea hasta caer, girando la forma para ir hacia `to`. */
function flyTo(game: Game, to: Vector3, seconds = 1.2) {
  game.thrust(true)
  run(game, seconds)
  game.thrust(false)
  const steer = () => {
    const from = game.position.clone().normalize()
    const turn = new Quaternion().setFromUnitVectors(from, to.clone().normalize())
    game.roam(new Quaternion().rotateTowards(turn, 1.8 * DT))
  }
  for (let i = 0; i < 600 && game.flight!.airborne; i++) run(game, DT, steer)
}

test('un toque mantenido apenas un instante da un salto corto', () => {
  const game = new Game(flightTest)
  game.thrust(true)
  run(game, 0.05)
  game.thrust(false)
  let top = 0
  run(game, 3, () => (top = Math.max(top, game.flight!.height)))
  assert.ok(top > 0.1 && top < 0.5, `sube ${top}`)
  assert.equal(game.flight!.airborne, false)
  assert.ok(game.position.distanceTo(flightTest.start) < 1e-3)
})

test('nunca pasa del techo, y sin batería deja de empujar y planea hasta el suelo', () => {
  const game = new Game(flightTest)
  game.thrust(true)
  let top = 0
  run(game, 12, () => (top = Math.max(top, game.flight!.height)))
  assert.ok(top > 1 && top <= CEILING, `sube ${top}`)
  assert.equal(game.flight!.active, false)
  assert.equal(game.phase, 'playing')
  assert.equal(game.battery, BATTERY)
})

test('girar la forma lo hace caminar pegado al suelo, y tocarla no', () => {
  const game = new Game(flightTest)
  game.walkTo(flightTest.goal)
  assert.equal(game.path.length, 0)
  const step = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 1.2 * DT)
  run(game, 0.8, () => {
    game.roam(step)
    assert.ok(game.position.distanceTo(flightTest.surface.project(game.position).point) < 1e-6)
  })
  assert.ok(game.position.distanceTo(flightTest.start) > 1)
  assert.equal(game.phase, 'playing')
})

test('se cruza la lava volando y se gana al aterrizar junto a la bandera', () => {
  const game = new Game(flightTest)
  flyTo(game, flightTest.goal)
  assert.equal(game.phase, 'won')
})

test('caer en la lava mata, y caminar hasta la bandera también', () => {
  const lava = new Vector3(1.6, -0.1, 0.4)
  assert.ok(flightTest.hazard!(flightTest.surface.project(lava).point) > 0.1)
  const flown = new Game(flightTest)
  flyTo(flown, lava)
  assert.equal(flown.phase, 'dead')
  const walked = new Game(flightTest)
  const down = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 1.2 * DT)
  run(walked, 2, () => walked.roam(down))
  assert.equal(walked.phase, 'dead')
})

test('en los niveles del listado no se vuela', () => {
  assert.ok(levels.every((level) => !level.flight))
})
