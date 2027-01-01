import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Quaternion, Vector3 } from 'three'
import { PAD_SPEED } from '../src/controls.ts'
import { Game } from '../src/game.ts'
import { signedDistance } from '../src/surface.ts'
import { DT, march, run } from './play.ts'
import { backs, ceiling, hollow, planetoid, room } from './shapes.ts'

const toWall = new Vector3(-1, 0, 0)

for (const tilt of [-30, -20, -8, 0, 8, 20, 28]) test(`con la pared a ${tilt} grados de la vertical, volando se agarra y salta hacia delante`, () => {
  const level = room(tilt)
  const game = new Game(level)
  const { flight } = game
  game.thrust(true)
  run(game, 0.5)
  assert.ok(flight.airborne)
  let speed = 0
  for (let i = 0; i < 180 && flight.airborne; i++) {
    game.move(toWall, PAD_SPEED.airborne * DT)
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
  assert.ok(!game.flight.airborne && game.up.y > 0.99)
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
  assert.ok(game.flight.airborne)
  run(game, 1.5, () => game.flight.airborne && game.move(toWall, PAD_SPEED.airborne * DT))
  assert.ok(!game.flight.airborne && Math.abs(game.up.y) < 0.05)
})

test('por la pared se sube al techo y se anda boca abajo; al dejar pulsado cae de pie en el suelo', () => {
  const game = new Game(hollow)
  const { surface, start } = hollow
  let heading = new Vector3(-1, 0, 0)
  for (let i = 0; i < 400 && !(game.up.y < -0.99 && game.position.x > -0.3); i++) {
    heading = march(game, heading)
    game.update(DT)
    assert.equal(game.flight.airborne, false)
    assert.ok(Math.abs(signedDistance(surface, game.position)) < 1e-3)
  }
  assert.ok(game.up.y < -0.99, 'no llega al techo')
  const { point, height } = game.shadow
  assert.ok(Math.abs(point.y - start.y) < 0.01 && height > 1, 'la sombra marca el suelo de debajo')
  const { x } = game.position
  game.thrust(true)
  game.update(DT)
  assert.ok(game.flight.airborne && game.tumbled && game.up.y > 0.99)
  // Con el dedo puesto, los motores no se encienden solos.
  run(game, 2, () => assert.equal(game.flight.thrusting, false))
  assert.equal(game.flight.airborne, false)
  assert.ok(Math.abs(game.position.y - start.y) < 0.01 && Math.abs(game.position.x - x) < 0.01)
})

test('volando, el techo solo es un tope: ni se da la vuelta ni se agarra, y coge la estrella con la cabeza', () => {
  const game = new Game(hollow)
  const { flight } = game
  const [star] = hollow.stars
  game.position.set(star.x, hollow.start.y, star.z)
  run(game, 0.3)
  assert.equal(game.stars, 0)
  game.thrust(true)
  run(game, 1.5, () => {
    assert.equal(game.tumbled, false)
    assert.ok(game.up.y > 0.99 && game.position.y < ceiling - 0.6)
  })
  assert.ok(flight.airborne && flight.height > 0.9, `sube ${flight.height}`)
  assert.equal(game.stars, 1)
  game.thrust(false)
  run(game, 2)
  assert.ok(!flight.airborne && game.up.y > 0.9)
})

test('por un planeta con construcciones se anda por todo sin saltos, y a los dos techos se llega andando', () => {
  const { surface, core, path, stars } = planetoid
  for (let i = 0; i < 16; i++) {
    const game = new Game(planetoid)
    let heading = new Vector3(Math.cos((i * Math.PI) / 8), 0, Math.sin((i * Math.PI) / 8))
    let covered = 0
    run(game, 14, () => {
      const before = game.position.clone()
      heading = march(game, heading)
      covered += game.position.distanceTo(before)
      assert.ok(game.position.distanceTo(before) < 0.12, `da un salto en la dirección ${i}`)
      assert.ok(Math.abs(signedDistance(path!, game.position)) < 1e-3)
      // Lo que se dobla la esquina no lo aparta apenas de lo que se ve.
      assert.ok(Math.abs(signedDistance(surface, game.position)) < 0.2)
    })
    assert.ok(covered > 25, `se atasca en la dirección ${i}: ${covered}`)
  }
  backs.forEach((back, i) => {
    const game = new Game(planetoid)
    game.position.copy(core!.project(stars[i]).point)
    let heading = back
    for (let step = 0; step < 400 && !(game.up.dot(game.gravity) < -0.9 && game.position.distanceTo(stars[i]) < 0.5); step++) {
      heading = march(game, heading)
      game.update(DT)
    }
    assert.ok(game.up.dot(game.gravity) < -0.9, 'no llega al techo')
    game.thrust(true)
    run(game, 2)
    assert.ok(game.up.dot(game.gravity) > 0.9 && !game.flight.airborne)
  })
})

test('volando contra cualquier pared nunca acaba dentro ni dando tumbos', () => {
  let clung = 0
  for (const level of [hollow, planetoid]) for (let i = 0; i < 24; i++) for (const lift of [0.15, 0.5]) {
    const game = new Game(level)
    const { flight } = game
    game.thrust(true)
    run(game, lift)
    const heading = new Vector3(Math.cos((i * Math.PI) / 12), 0.3, Math.sin((i * Math.PI) / 12))
    let turns = 0
    run(game, 3, () => {
      const { up } = game
      if (flight.airborne) game.move(heading, PAD_SPEED.airborne * DT)
      heading.applyQuaternion(new Quaternion().setFromUnitVectors(up, game.up))
      turns += Number(game.tumbled)
      assert.ok(signedDistance(level.surface, game.position) > -0.2)
    })
    assert.ok(turns <= 1)
    if (!flight.airborne && Math.abs(game.up.dot(game.gravity)) < 0.6) clung++
  }
  assert.ok(clung > 4, `${clung}`)
})

test('contra el canto de un techo, al salir volando de debajo, no se agarra', () => {
  // Bajo el techo de la C del planeta, hacia los lados que no tienen pared.
  for (const side of [new Vector3(0, 0, 1), new Vector3(0, 0, -1), new Vector3(1, 0, 0)]) {
    const game = new Game(planetoid)
    game.position.copy(planetoid.core!.project(new Vector3(0.3, 3, 0)).point)
    game.thrust(true)
    run(game, 0.6)
    run(game, 1.2, () => {
      game.move(side, PAD_SPEED.airborne * DT)
      assert.equal(game.tumbled, false)
    })
  }
})
