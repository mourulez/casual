import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { InstancedMesh, Object3D } from 'three'
import { Matrix4, Vector3 } from 'three'
import { Garden } from '../src/garden.ts'
import { BOLT, COST, FULL, Game, STING } from '../src/game.ts'
import { HURT } from '../src/hurt.ts'
import { levels } from '../src/level.ts'
import { BODY_HEIGHT, Robot } from '../src/robot.ts'
import { DT, run } from './play.ts'

const [level] = levels
const relief = level.relief!

/** Con el robot en tierra, a cierta distancia de un cactus, que aún duerme. */
function beside(distance: number, index = 0) {
  const game = new Game(level)
  const cactus = game.cacti[index]
  const inland = level.start.clone().sub(cactus.position).projectOnPlane(cactus.up).setLength(distance)
  game.position.copy(game.surface.project(inland.add(cactus.position)).point)
  return { game, cactus }
}

/** Anda contra él hasta pincharse. */
function bump(game: Game) {
  for (let i = 0; i < 120 && game.hurt === null; i++) {
    game.move(game.cacti[0].position.clone().sub(game.position), 3.3 * DT)
    game.update(DT)
  }
  assert.ok(game.hurt !== null)
}

test('duerme quieto, se despierta, saca las patas, anda y se vuelve a parar', () => {
  const game = new Game({ ...level, cacti: [{ ...level.cacti![0], ahead: 0 }] })
  const [cactus] = game.cacti
  const home = cactus.position.clone()
  run(game, 2, () => assert.ok(cactus.position.distanceTo(home) < 1e-9 && cactus.out === 0 && cactus.awake === 0))
  run(game, 1.2)
  assert.ok(cactus.awake === 1 && cactus.out === 1)
  let last = cactus.position.clone()
  let stops = 0
  let still = true
  run(game, 40, () => {
    const gone = cactus.position.distanceTo(last)
    last = cactus.position.clone()
    assert.ok(gone < 0.03, 'va a tirones')
    // Solo se mueve con las patas fuera.
    if (gone > 1e-6) assert.ok(cactus.out > 0.98)
    const asleep = cactus.awake === 0
    if (asleep && !still) stops++
    still = asleep
  })
  assert.ok(stops >= 4, `se para ${stops} veces`)
})

test('los cactus andan siempre por tierra, lejos del inicio, y no se cruzan', () => {
  const game = new Game(level)
  run(game, 90, () => {
    game.cacti.forEach((cactus, i) => {
      assert.ok(relief.shore(cactus.position.clone().normalize()) > 0.3)
      assert.ok(cactus.position.distanceTo(level.start) > 1.5)
      for (const other of game.cacti.slice(i + 1)) assert.ok(cactus.position.distanceTo(other.position) > 0.6)
    })
  })
})

test('tocarlo quita batería, tira al robot hacia atrás y lo deja un momento sin control', () => {
  const { game, cactus } = beside(1.1)
  bump(game)
  assert.ok(FULL - game.battery > STING && FULL - game.battery < STING + 2)
  const hit = game.position.distanceTo(cactus.position)
  run(game, HURT.fall)
  assert.ok(game.position.distanceTo(cactus.position) > hit + 0.7)
  const at = game.position.clone()
  game.move(new Vector3(1, 0, 0), 0.2)
  game.thrust(true)
  game.spin()
  run(game, 0.1)
  assert.ok(game.stunned && !game.flight.airborne && game.flight.spin === null)
  assert.ok(game.position.distanceTo(at) < 0.05)
  run(game, HURT.end)
  assert.ok(!game.stunned && game.hurt !== null)
  // Recién levantado, no le vuelve a hacer daño.
  const { battery } = game
  game.position.copy(cactus.position)
  run(game, 0.2)
  assert.ok(battery - game.battery < 1)
  game.reset()
  assert.equal(game.hurt, null)
})

test('caerle encima también pincha, y volar por lo alto no', () => {
  for (const [height, hurts] of [[0.8, true], [2, false]] as const) {
    const { game, cactus } = beside(1.1)
    game.position.copy(cactus.position).addScaledVector(cactus.up, height)
    game.flight.drop()
    run(game, 0.15)
    assert.equal(game.hurt !== null, hurts)
  }
})

test('el golpe nunca lo echa al agua', () => {
  for (let turn = 0; turn < 12; turn++) {
    const game = new Game(level)
    game.position.copy(relief.dry(new Vector3().setFromSphericalCoords(3.05, 1.34, (turn * Math.PI) / 6)))
    const inland = new Vector3(0, 1, 0).projectOnPlane(game.up).normalize()
    // Un cactus justo tierra adentro: lo empuja hacia el mar.
    game.cacti[0].position.copy(game.position).addScaledVector(inland, 0.4)
    game.cacti[0].up.copy(game.up)
    game.cacti[0].update = () => {}
    run(game, 2)
    assert.ok(game.hurt !== null)
    assert.equal(game.phase, 'playing')
  }
})

test('el molinillo cerca lo destruye, no hace daño al robot y suelta energía que recarga un poco', () => {
  const { game, cactus } = beside(1)
  game.battery = 50
  game.spin()
  run(game, 1.5)
  assert.ok(cactus.broken !== null && game.hurt === null)
  assert.equal(game.bolts.length, BOLT.count)
  for (const bolt of [...game.bolts]) {
    for (let i = 0; i < 90 && bolt.taken === null; i++) {
      game.move(bolt.at.clone().sub(game.position), 3.3 * DT)
      game.update(DT)
    }
    assert.ok(bolt.taken !== null)
  }
  // Compensa, pero no regala media batería.
  const gain = game.battery - 50
  assert.ok(gain > 0 && gain < BOLT.count * BOLT.energy - COST.jump, `gana ${gain}`)
  // Ya no está: se puede pasar por encima.
  game.position.copy(cactus.position)
  run(game, 0.5)
  assert.equal(game.hurt, null)
  game.reset()
  assert.ok(cactus.broken === null && game.bolts.length === 0)
})

test('lejos, el molinillo no le hace nada; y la batería no pasa de llena', () => {
  const far = beside(1.9)
  far.game.spin()
  run(far.game, 1.5)
  assert.equal(far.cactus.broken, null)
  const { game } = beside(0.9)
  game.spin()
  run(game, 1.5, () => assert.ok(game.battery <= FULL))
})

test('si el pinchazo lo deja sin batería, se levanta y entonces se apaga', () => {
  const { game } = beside(1.1)
  game.battery = 5
  bump(game)
  assert.equal(game.battery, 0)
  run(game, 1)
  assert.equal(game.phase, 'playing')
  run(game, 0.6)
  assert.equal(game.phase, 'lost')
})

test('el robot cae de espaldas, se queda sobre el suelo y acaba otra vez de pie', () => {
  const { game, cactus } = beside(1.1)
  const robot = new Robot({ ...level, surface: game.surface })
  robot.place(game.position, cactus.position.clone().sub(game.position))
  const body = (robot as unknown as { body: Object3D }).body
  let lying = 0
  for (let i = 0; i < 300; i++) {
    if (game.hurt === null && i < 120) game.move(cactus.position.clone().sub(game.position), 3.3 * DT)
    game.update(DT)
    robot.position.copy(game.position)
    robot.hurt = game.hurt
    robot.blow.copy(game.blow)
    robot.update(DT, new Vector3())
    robot.object.updateMatrixWorld(true)
    const center = new Vector3().setFromMatrixPosition(body.matrixWorld)
    const height = center.clone().sub(game.position).dot(game.up)
    assert.ok(height > 0.24 && height < 0.85, `el cuerpo queda a ${height}`)
    const top = new Vector3(0, 1, 0).transformDirection(body.matrixWorld)
    if (top.dot(game.up) < 0.5) {
      lying++
      // Hacia atrás: la cabeza, del lado contrario al cactus.
      assert.ok(top.dot(game.blow) > 0.5)
    }
  }
  assert.ok(lying > 25, `tumbado ${lying} fotogramas`)
  assert.ok(robot.object.visible)
  assert.ok(robot.object.quaternion.w > 0.9999 && robot.object.position.length() < 1e-6)
  assert.ok(robot.position.distanceTo(game.position) < 1e-6 && BODY_HEIGHT > 0.24)
})

test('las patas del cactus pisan el suelo sin resbalar, y dibujarlo no da números raros', () => {
  const game = new Game({ ...level, cacti: [level.cacti![0]] })
  const garden = new Garden(level.surface, 1)
  const { foot } = (garden as unknown as { parts: Record<string, InstancedMesh> }).parts
  const place = new Matrix4()
  const last: (Vector3 | undefined)[] = []
  let steps = 0
  let slips = 0
  run(game, 20, () => {
    garden.update(DT, game.cacti, game.bolts, game.position, game.up)
    for (let i = 0; i < 4; i++) {
      if (!foot.count) last[i] = undefined
      if (!foot.count || game.cacti[0].out < 1) continue
      foot.getMatrixAt(i, place)
      assert.ok(place.elements.every(Number.isFinite))
      const at = new Vector3().setFromMatrixPosition(place)
      const height = at.length() - level.surface.project(at).point.length()
      assert.ok(height > -0.03 && height < 0.13, `pie a ${height}`)
      const before = last[i]
      last[i] = at
      // A paso normal, el pie apoyado no se mueve.
      if (before && height < 0.004 && game.cacti[0].speed > 0.6) {
        if (at.distanceTo(before) < 0.006) steps++
        else slips++
      }
    }
  })
  // Solo el fotograma en el que despega.
  assert.ok(steps > 100 && slips < steps * 0.1, `pisa ${steps}, resbala ${slips}`)
})
