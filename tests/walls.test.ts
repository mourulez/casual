import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Quaternion, Vector3 } from 'three'
import { PAD_SPEED } from '../src/controls.ts'
import { Game } from '../src/game.ts'
import { ceilingTest, planetoidTest } from '../src/level.ts'
import type { Level } from '../src/level.ts'
import { signedDistance } from '../src/surface.ts'
import { block, either, place, Sculpture } from '../src/sculpt.ts'
import { Floor } from '../src/surface.ts'

const DT = 1 / 60

/** Un suelo con una pared inclinada: 0 grados es a plomo, más se echa hacia atrás y menos se echa encima. Mira hacia +x. */
function room(tilt: number): Level {
  const floor = new Floor(0)
  const ground = (p: Vector3, gradient: Vector3) => {
    gradient.copy(floor.project(p).normal)
    return signedDistance(floor, p)
  }
  const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), (tilt * Math.PI) / 180)
  const wall = place(new Vector3(0, 1.6, 0).add(new Vector3(-1, 0, 0).applyQuaternion(turn)), block(new Vector3(1, 4, 4), 0.1), turn)
  const surface = new Sculpture(new Vector3(8, 8, 8), either(ground, wall))
  return { surface, start: new Vector3(3, 0, 0), goal: new Vector3(0, 99, 0), stars: [], flight: { core: floor, grip: {} }, view: [0, 0] }
}

function run(game: Game, seconds: number, each: () => void = () => {}) {
  for (let t = 0; t < seconds; t += DT) {
    each()
    game.update(DT)
  }
}

const toWall = new Vector3(-1, 0, 0)

for (const tilt of [-30, -20, -8, 0, 8, 20, 28]) test(`con la pared a ${tilt} grados de la vertical, volando se agarra y salta hacia delante`, () => {
  const level = room(tilt)
  const game = new Game(level)
  const flight = game.flight!
  game.thrust(true)
  run(game, 0.5)
  assert.ok(flight.airborne)
  let speed = 0
  for (let i = 0; i < 180 && flight.airborne; i++) {
    game.move(toWall, PAD_SPEED * DT)
    game.update(DT)
    speed = i
  }
  assert.ok(!flight.airborne && speed > 5, 'no se agarra')
  assert.ok(!flight.thrusting, 'los motores siguen')
  assert.ok(Math.abs(signedDistance(level.surface, game.position)) < 1e-3 && game.position.y > 1, `a ${game.position.y}`)
  assert.ok(Math.abs(game.up.y - Math.sin((tilt * Math.PI) / 180)) < 0.05, `queda mirando a ${game.up.y}`)
  // Agarrado no se cae solo.
  const held = game.position.clone()
  game.thrust(false)
  run(game, 1)
  assert.ok(game.position.distanceTo(held) < 1e-6)

  game.thrust(true)
  let top = 0
  run(game, 1, () => (top = Math.max(top, game.position.y)))
  assert.ok(flight.airborne, 'no salta')
  const out = game.position.x - held.x
  assert.ok(out > 1.7 && out < 2.8, `sale ${out}`)
  assert.ok(Math.abs(game.position.z) < 0.01)
  assert.ok(top - held.y < 0.5 + 2.2 * Math.max(0, game.up.y && Math.sin((tilt * Math.PI) / 180)), `sube ${top - held.y}`)
  game.thrust(false)
  run(game, 2)
  assert.ok(!flight.airborne && game.position.y < 0.01 && game.up.y > 0.99, 'no cae de pie')
})

test('un toque corto en la pared es un salto corto, y no se vuelve a agarrar', () => {
  const game = new Game(room(0))
  game.position.set(0, 1.5, 0)
  game.thrust(true)
  game.update(DT)
  game.thrust(false)
  run(game, 2)
  assert.ok(!game.flight!.airborne && game.up.y > 0.99)
  assert.ok(game.position.x > 0.6 && game.position.x < 1.8, `sale ${game.position.x}`)
})

test('despegar junto a una pared, o caer a su lado sin ir hacia ella, no lo agarra', () => {
  const game = new Game(room(0))
  game.position.set(0.36, 0, 0)
  game.thrust(true)
  run(game, 0.6, () => assert.ok(game.up.y > 0.99))
  game.thrust(false)
  run(game, 2)
  assert.ok(game.up.y > 0.99 && game.position.y < 0.01)
})

test('con el dedo hacia la pared se vuelve a ella después de saltar', () => {
  const game = new Game(room(0))
  game.position.set(0, 1.5, 0)
  game.thrust(true)
  run(game, 0.6)
  assert.ok(game.flight!.airborne)
  run(game, 1.5, () => game.flight!.airborne && game.move(toWall, PAD_SPEED * DT))
  assert.ok(!game.flight!.airborne && Math.abs(game.up.y) < 0.05)
})

test('en los niveles de prueba, volando contra cualquier pared nunca acaba dentro ni dando tumbos', () => {
  let clung = 0
  for (const level of [ceilingTest, planetoidTest]) for (let i = 0; i < 24; i++) for (const lift of [0.15, 0.5]) {
    const game = new Game({ ...level, goal: new Vector3(0, 99, 0) })
    const { flight } = game
    game.thrust(true)
    run(game, lift)
    let heading = new Vector3(Math.cos((i * Math.PI) / 12), 0.3, Math.sin((i * Math.PI) / 12))
    let turns = 0
    run(game, 3, () => {
      const up = game.up
      if (flight!.airborne) game.move(heading, PAD_SPEED * DT)
      heading.applyQuaternion(new Quaternion().setFromUnitVectors(up, game.up))
      turns += Number(game.tumbled)
      assert.ok(signedDistance(level.surface, game.position) > -0.2)
    })
    assert.ok(turns <= 1)
    if (!flight!.airborne && Math.abs(game.up.dot(game.gravity)) < 0.6) clung++
  }
  assert.ok(clung > 4, `${clung}`)
})

test('contra el canto de un techo, al salir volando de debajo, no se agarra', () => {
  // Bajo el techo de la C del planetoide, hacia los lados que no tienen pared.
  for (const side of [new Vector3(0, 0, 1), new Vector3(0, 0, -1), new Vector3(1, 0, 0)]) {
    const game = new Game({ ...planetoidTest, goal: new Vector3(0, 99, 0) })
    game.position.copy(planetoidTest.flight!.core.project(new Vector3(0.3, 3, 0)).point)
    game.thrust(true)
    run(game, 0.6)
    run(game, 1.2, () => {
      game.move(side, PAD_SPEED * DT)
      assert.equal(game.tumbled, false)
    })
  }
})
