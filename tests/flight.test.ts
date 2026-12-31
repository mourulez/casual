import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Quaternion, Vector3 } from 'three'
import { CEILING } from '../src/flight.ts'
import { PAD_SPEED } from '../src/controls.ts'
import { signedDistance } from '../src/surface.ts'
import { BATTERY, Game } from '../src/game.ts'
import { ballTest, ceilingTest, flightTest, levels, planetoidTest, stepsTest } from '../src/level.ts'
import type { Level } from '../src/level.ts'
import { block, either, place, Sculpture } from '../src/sculpt.ts'

const DT = 1 / 60

function run(game: Game, seconds: number, each?: () => void) {
  for (let i = 0; i < seconds * 60; i++) {
    each?.()
    game.update(DT)
  }
}

/** Despega, va hacia `to` sin soltar y, cuando está encima, suelta y cae. */
function flyTo(game: Game, to: Vector3) {
  game.thrust(true)
  run(game, 0.2)
  for (let i = 0; i < 600 && game.flight!.active; i++) {
    const over = to.clone().sub(game.ground.point).projectOnPlane(game.up)
    if (over.length() < 0.2 && to.dot(game.position) > 0) game.thrust(false)
    game.move(over, Math.min(over.length(), PAD_SPEED * DT))
    game.update(DT)
  }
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
  assert.ok(top > 1 && top < CEILING + 0.01, `sube ${top}`)
  assert.equal(game.flight!.active, false)
  assert.equal(game.phase, 'playing')
  assert.equal(game.battery, BATTERY)
})

test('el pad lo hace caminar pegado al suelo, y tocarla no', () => {
  const game = new Game(flightTest)
  game.walkTo(flightTest.goal)
  assert.equal(game.path.length, 0)
  let heading = new Vector3(-1, 0, 0)
  run(game, 0.8, () => {
    heading = march(game, heading)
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
  let heading = new Vector3(0, 0, 1)
  run(walked, 2, () => (heading = march(walked, heading)))
  assert.equal(walked.phase, 'dead')
})

test('en los niveles del listado no se vuela', () => {
  assert.ok(levels.every((level) => !level.flight))
})

/** Empuja el pad siempre hacia el mismo lado. Devuelve hacia dónde va ahora. */
function march(game: Game, heading: Vector3, speed = PAD_SPEED): Vector3 {
  const { up } = game
  const ahead = heading.clone().projectOnPlane(up).normalize()
  game.move(ahead, speed * DT)
  return ahead.applyQuaternion(new Quaternion().setFromUnitVectors(up, game.up))
}

for (const [name, level] of [['el cubo', stepsTest], ['la esfera', ballTest]] as const) test(`en ${name} sube y baja cualquier escalón andando, sin atascarse`, () => {
  const { surface, start } = level
  for (let i = 0; i < 12; i++) {
    const game = new Game(level)
    let heading = new Vector3(Math.cos((i * Math.PI) / 6), 0, Math.sin((i * Math.PI) / 6))
    let covered = 0
    let highest = 0
    for (let frame = 0; frame < 60 * 7 && game.phase === 'playing'; frame++) {
      const before = game.position.clone()
      heading = march(game, heading)
      game.update(DT)
      covered += game.position.distanceTo(before)
      assert.ok(game.position.distanceTo(before) < 0.08, `salta en la dirección ${i}`)
      assert.ok(Math.abs(signedDistance(surface, game.position)) < 1e-3 || game.flight!.airborne)
      highest = Math.max(highest, game.position.distanceTo(start))
    }
    assert.ok(covered > 5 || game.phase === 'won', `dirección ${i}: solo avanza ${covered}`)
    assert.ok(highest > 1.8, `dirección ${i}: se queda a ${highest}`)
  }
})

test('a la plataforma se llega volando, no andando por debajo, y al salirse de ella cae planeando', () => {
  const [star] = stepsTest.stars
  const game = new Game(stepsTest)
  // Primero sube en el sitio y después avanza.
  game.thrust(true)
  run(game, 0.9)
  const over = () => new Vector3(star.x - game.position.x, 0, star.z - game.position.z)
  for (let i = 0; i < 400 && game.flight!.airborne; i++) {
    if (over().length() > 0.05) march(game, over(), 1.8)
    if (over().length() < 0.4) game.thrust(false)
    game.update(DT)
  }
  assert.equal(game.stars, 1)
  assert.ok(Math.abs(game.position.y - star.y) < 0.02, `cae a ${game.position.y}`)
  let fell = false
  let heading = new Vector3(1, 0, 0.2)
  for (let i = 0; i < 400; i++) {
    if (!fell) heading = march(game, heading)
    game.update(DT)
    fell ||= game.flight!.airborne
    if (fell && !game.flight!.airborne) break
  }
  assert.ok(fell)
  assert.ok(game.position.y < star.y - 0.3)
  assert.equal(game.phase, 'playing')
})

test('subiendo desde debajo de la plataforma da con la cabeza y no la atraviesa', () => {
  const [star] = stepsTest.stars
  const game = new Game(stepsTest)
  game.position.copy(stepsTest.surface.project(new Vector3(star.x + 0.1, star.y - 1.1, star.z + 0.1)).point)
  game.thrust(true)
  run(game, 1.2, () => assert.ok(game.position.y < star.y - 0.3))
})

test('mientras se mantiene pulsado sigue en lo más alto aunque se mueva la forma, hasta soltar o agotar la batería', () => {
  for (const level of [flightTest, stepsTest, ballTest]) {
    const game = new Game(level)
    const flight = game.flight!
    game.thrust(true)
    run(game, 1)
    let heading = new Vector3(1, 0, 0.3)
    let lowest = Infinity
    let highest = 0
    let seconds = 1
    while (flight.thrusting && seconds < 10) {
      heading = march(game, heading)
      game.update(DT)
      seconds += DT
      const altitude = signedDistance(level.flight!.core, game.position)
      lowest = Math.min(lowest, altitude)
      highest = Math.max(highest, altitude)
    }
    assert.ok(seconds > 2.5 && seconds < 10, `aguanta ${seconds}`)
    assert.ok(lowest > CEILING - 0.15 && highest < CEILING + 0.15, `entre ${lowest} y ${highest}`)
    // Con el dedo aún puesto cae y no vuelve a despegar solo.
    run(game, 4)
    assert.equal(flight.active, false)
  }
})

/** Vuela sin soltar ni gastar batería hasta quedar encima de `to`, y devuelve su altura sobre la cara del cubo. */
function hoverTo(game: Game, to: Vector3, seconds = 4): number {
  run(game, seconds, () => {
    const over = new Vector3(to.x - game.position.x, 0, to.z - game.position.z)
    if (over.length() > 0.04) march(game, over, 1.8)
    game.battery = BATTERY
  })
  return signedDistance(game.level.flight!.core, game.position)
}

test('el tope se cuenta desde donde despega, no desde lo que va sobrevolando', () => {
  const [star] = stepsTest.stars
  const { start } = stepsTest
  const stair = new Vector3(-1, 0, -1.2)
  const near = (altitude: number, wanted: number) => assert.ok(Math.abs(altitude - wanted) < 0.05, `${altitude} en vez de ${wanted}`)
  const low = new Game(stepsTest)
  low.thrust(true)
  for (const to of [start, stair, star, start]) near(hoverTo(low, to), CEILING)
  const high = new Game(stepsTest)
  high.position.copy(star)
  const from = signedDistance(stepsTest.flight!.core, star)
  high.thrust(true)
  for (const to of [star, start, stair]) near(hoverTo(high, to), from + CEILING)
})

test('no atraviesa ni remonta un obstáculo más alto que su tope', () => {
  const { core } = stepsTest.flight!
  const side = core.half.y
  const tower = place(new Vector3(0, side + 1.2, -0.8), block(new Vector3(0.4, 1.6, 0.4), 0.08))
  const ground = (p: Vector3, gradient: Vector3) => {
    gradient.copy(core.project(p).normal)
    return signedDistance(core, p)
  }
  const surface = new Sculpture(new Vector3(side + 0.6, side + 3, side + 0.6), either(ground, tower))
  const level: Level = { ...stepsTest, surface, start: new Vector3(0, side, 1.2), stars: [] }
  const game = new Game(level)
  game.thrust(true)
  hoverTo(game, level.start, 1.5)
  run(game, 4, () => {
    march(game, new Vector3(0, 0, -1))
    game.battery = BATTERY
    assert.ok(signedDistance(surface, game.position) > -0.01, 'se mete dentro')
    assert.ok(signedDistance(core, game.position) < CEILING + 0.15, 'lo remonta')
  })
})

/** Despega desde `from`, vuela hasta quedar encima de `to`, suelta y espera a que caiga. Devuelve si acaba en `to`. */
function jump(level: Level, from: Vector3, to: Vector3): boolean {
  const game = new Game(level)
  game.position.copy(from)
  run(game, 0.1)
  game.thrust(true)
  run(game, 1)
  for (let i = 0; i < 600 && game.flight!.active; i++) {
    const over = to.clone().sub(game.position).projectOnPlane(game.up)
    if (over.length() > 0.05) march(game, over, 1.8)
    if (over.length() < 0.15) game.thrust(false)
    game.update(DT)
  }
  return game.position.distanceTo(to) < 0.4 && Math.abs(signedDistance(level.flight!.core, game.position) - signedDistance(level.flight!.core, to)) < 0.05
}

for (const [name, level] of [['el cubo', stepsTest], ['la esfera', ballTest]] as const) test(`en ${name}, a la plataforma alta solo se llega desde la baja`, () => {
  const [low, high] = level.stars
  assert.ok(jump(level, level.start, low), 'del suelo a la baja')
  assert.ok(jump(level, low, high), 'de la baja a la alta')
  assert.ok(!jump(level, level.start, high), 'del suelo a la alta')
  // Lo más alto del suelo es la cima de la escalera.
  const step = level.flight!.core.project(new Vector3(-1, 2.1, -1.15))
  const stair = level.surface.project(step.point.addScaledVector(step.normal, 0.54)).point
  assert.ok(signedDistance(level.flight!.core, stair) > 0.5)
  assert.ok(!jump(level, stair, high), 'de la escalera a la alta')
})

test('va igual de deprisa andando, volando bajo o alto, y al doblar una arista', () => {
  for (const { flight, start } of [stepsTest, ballTest]) {
    // Sin obstáculos: solo el planeta.
    const { core } = flight!
    const level: Level = { ...stepsTest, surface: core, flight: { core }, start: core.project(start).point, stars: [], goal: new Vector3(0, 99, 0) }
    for (const altitude of [0, 0.6, 1.8, 4]) {
      const game = new Game(level)
      let heading = new Vector3(1, 0, 0.35)
      if (altitude) {
        game.flight!.airborne = true
        game.position.addScaledVector(game.up, altitude)
      }
      for (let i = 0; i < 400; i++) {
        const before = game.position.clone()
        heading = march(game, heading)
        const speed = game.position.distanceTo(before) / DT
        assert.ok(Math.abs(speed / PAD_SPEED - 1) < 0.02, `a ${altitude} va a ${speed}`)
      }
    }
  }
})

/** Sube andando por la pared de dentro hasta quedar boca abajo. */
function hang(game: Game) {
  let heading = new Vector3(-1, 0, 0)
  for (let i = 0; i < 400 && !(game.up.y < -0.99 && game.position.x > -0.3); i++) {
    heading = march(game, heading)
    game.update(DT)
    assert.equal(game.flight!.airborne, false)
    assert.ok(Math.abs(signedDistance(ceilingTest.surface, game.position)) < 1e-3)
  }
  assert.ok(game.up.y < -0.99, 'no llega al techo')
}

test('por la pared se sube al techo y se anda boca abajo; al dejar pulsado cae de pie en el suelo', () => {
  const game = new Game(ceilingTest)
  hang(game)
  const { point, height } = game.shadow
  assert.ok(Math.abs(point.y - ceilingTest.start.y) < 0.01 && height > 1, 'la sombra marca el suelo de debajo')
  const { x } = game.position
  game.thrust(true)
  game.update(DT)
  assert.ok(game.flight!.airborne && game.tumbled && game.up.y > 0.99)
  // Con el dedo puesto, los motores no se encienden solos.
  run(game, 2, () => assert.equal(game.flight!.thrusting, false))
  assert.equal(game.flight!.airborne, false)
  assert.ok(Math.abs(game.position.y - ceilingTest.start.y) < 0.01 && Math.abs(game.position.x - x) < 0.01)
})

test('volando, el techo solo es un tope: ni se da la vuelta ni se agarra', () => {
  for (const [level, under] of [[ceilingTest, 1], [planetoidTest, 0.4]] as const) {
    const game = new Game(level)
    const { flight } = game
    game.position.copy(level.surface.project(level.flight!.core.project(new Vector3(under, level === ceilingTest ? 0 : 3, 0)).point).point)
    game.thrust(true)
    let top = 0
    run(game, 1.5, () => {
      top = Math.max(top, flight!.height)
      assert.equal(game.tumbled, false)
      assert.ok(game.up.dot(game.gravity) > 0.99)
    })
    assert.ok(top > 0.9 && flight!.airborne, `sube ${top}`)
    game.thrust(false)
    run(game, 2)
    assert.ok(!flight!.airborne && game.up.dot(game.gravity) > 0.9)
  }
})

test('donde se agarra a todo no se sale de la forma, vaya hacia donde vaya', () => {
  const grip = ceilingTest.flight!.grip!.bounds
  for (let i = 0; i < 12; i++) {
    const game = new Game({ ...ceilingTest, goal: new Vector3(0, 99, 0) })
    let heading = new Vector3(Math.cos((i * Math.PI) / 6), 0, Math.sin((i * Math.PI) / 6))
    run(game, 12, () => {
      const before = game.position.clone()
      heading = march(game, heading)
      assert.ok(grip!.distanceToPoint(game.position) < 0.02, `se sale: ${game.position.toArray()}`)
      assert.ok(game.position.distanceTo(before) < 0.1, 'da un salto')
    })
  }
})

test('en el planetoide se anda por todo sin saltos, y a los dos techos se llega andando', () => {
  const { surface, flight, stars } = planetoidTest
  const { path } = flight!.grip!
  const free: Level = { ...planetoidTest, goal: new Vector3(0, 99, 0) }
  for (let i = 0; i < 16; i++) {
    const game = new Game(free)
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
  for (const star of stars.slice(0, 2)) {
    const game = new Game(free)
    game.position.copy(flight!.core.project(star).point)
    let heading = new Vector3()
    // Hacia la pared del fondo, y por ella arriba.
    const back = star === stars[0] ? new Vector3(-1, 0, 0) : flight!.grip!.nooks![1].open[0].clone().applyQuaternion(flight!.grip!.nooks![1].turn).negate()
    heading = back
    for (let i = 0; i < 400 && !(game.up.dot(game.gravity) < -0.9 && game.position.distanceTo(star) < 0.5); i++) {
      heading = march(game, heading)
      game.update(DT)
    }
    assert.ok(game.up.dot(game.gravity) < -0.9, 'no llega al techo')
    game.thrust(true)
    run(game, 2)
    assert.ok(game.up.dot(game.gravity) > 0.9 && !game.flight!.airborne)
  }
})

test('en el planetoide no se llega volando desde el suelo a lo alto de una construcción', () => {
  const { surface, goal, flight } = planetoidTest
  const up = goal.clone().normalize()
  const side = new Vector3(1, 0, 0).cross(up).normalize()
  for (let i = 0; i < 12; i++) {
    const from = up.clone().multiplyScalar(3).addScaledVector(side.clone().applyAxisAngle(up, (i * Math.PI) / 6), 3)
    const { point } = surface.project(flight!.core.project(from).point)
    assert.ok(!jump(planetoidTest, point, goal), `desde la dirección ${i}`)
  }
})
