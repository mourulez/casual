import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Object3D } from 'three'
import { Matrix4, Vector3 } from 'three'
import { PAD_SPEED } from '../src/controls.ts'
import { School } from '../src/fish.ts'
import { Game } from '../src/game.ts'
import { groundGeometry } from '../src/land.ts'
import { levels } from '../src/level.ts'
import type { Level } from '../src/level.ts'
import { Raft, RAFT_HALF } from '../src/raft.ts'
import { Afloat, WADE } from '../src/relief.ts'
import { BODY_HEIGHT, Robot } from '../src/robot.ts'
import { DT, paceOf, run } from './play.ts'

const [level] = levels
const relief = level.relief!
const { sea } = relief.planet
const Y = new Vector3(0, 1, 0)
const shoreAt = (p: Vector3) => relief.shore(p.clone().normalize())
const centerOf = (raft: Raft) => Y.clone().applyQuaternion(raft.place).multiplyScalar(sea)
const toward = (down: number, heading: number) =>
  new Vector3().setFromSphericalCoords(sea, (down * Math.PI) / 180, (heading * Math.PI) / 180)

/** Un paso hacia `to`, sin pasarse. Si hay un cactus cerca, lo destruye con el molinillo. */
function step(game: Game, to: Vector3) {
  const body = game.position.clone().addScaledVector(game.up, BODY_HEIGHT)
  if (!game.flight.airborne && game.cacti.some((cactus) => cactus.broken === null && cactus.gap(body) < 0.9)) game.spin()
  const way = to.clone().setLength(game.position.length()).sub(game.position).projectOnPlane(game.up)
  game.move(way, Math.min(way.length(), paceOf(game) * DT))
  game.update(DT)
}

/** Lo que falta hasta un sitio, sin contar la altura. */
const gap = (game: Game, to: Vector3) => game.position.angleTo(to) * sea

/** Anda hasta un sitio. */
function walk(game: Game, to: Vector3, near = 0.02) {
  for (let i = 0; i < 1200 && game.phase === 'playing' && gap(game, to) > near; i++) step(game, to)
  assert.ok(gap(game, to) <= near || game.phase === 'won', `no llega: ${game.phase}`)
}

/** Anda en línea recta hacia algo que está en alto. */
function climb(game: Game, to: Vector3, done: () => boolean) {
  for (let i = 0; i < 600 && !done(); i++) {
    game.move(to.clone().sub(game.position), paceOf(game) * DT)
    game.update(DT)
  }
  assert.ok(done(), 'no sube')
}

/** Vuela hasta algo que puede moverse y aterriza en ello. */
function fly(game: Game, to: () => Vector3) {
  game.thrust(true)
  let over = false
  for (let i = 0; i < 400 && (i < 20 || game.flight.airborne); i++) {
    step(game, to())
    if (!over && gap(game, to()) < 0.25) {
      over = true
      game.thrust(false)
    }
  }
  game.thrust(false)
  assert.equal(game.phase, 'playing')
  assert.ok(!game.flight.airborne)
}

/** Espera hasta que se cumpla algo. */
function until(game: Game, done: () => boolean) {
  for (let i = 0; i < 60 * 40 && !done(); i++) game.update(DT)
  assert.ok(done() && game.phase === 'playing')
}

/** Empieza encima de una plataforma. */
function aboard(index: number, options = level) {
  const game = new Game(options)
  game.position.copy(game.surface.project(centerOf(game.rafts[index])).point)
  return game
}

test('la malla de la tierra mira hacia fuera y no tiene agujeros en los datos', () => {
  const { attributes: { position, normal, grass }, index } = groundGeometry(relief)
  for (const { array } of [position, normal, grass]) assert.ok(array.every(Number.isFinite))
  const corner = (i: number) => new Vector3().fromBufferAttribute(position, index!.getX(i))
  for (let i = 0; i < index!.count; i += 3) {
    const [a, b, c] = [corner(i), corner(i + 1), corner(i + 2)]
    assert.ok(b.clone().sub(a).cross(c.sub(a)).dot(a) > 0)
  }
})

test('hay una zona grande de tierra y otra de agua, y la bandera está en una isla al otro lado', () => {
  let land = 0
  for (let i = 0; i < 4000; i++) {
    // Reparto uniforme por la esfera.
    const y = 1 - (2 * i + 1) / 4000
    const turn = i * 2.399963
    if (relief.shore(new Vector3(Math.sqrt(1 - y * y) * Math.cos(turn), y, Math.sqrt(1 - y * y) * Math.sin(turn))) > 0) land++
  }
  assert.ok(land / 4000 > 0.35 && land / 4000 < 0.55, `tierra: ${land / 4000}`)
  assert.ok(level.start.angleTo(level.goal) > 3)
  assert.ok(shoreAt(level.goal) > 0.5 && shoreAt(toward(160, 0)) < 0)
})

test('las plataformas nunca tocan tierra ni se tocan entre ellas', () => {
  const rafts = level.rafts!.map((route) => new Raft(route, sea))
  for (let t = 0; t < 120; t += 0.1) {
    rafts.forEach((raft, i) => {
      raft.update(0.1, false)
      for (let k = 0; k < 24; k++) {
        const [x, z] = [Math.sin((k * Math.PI) / 12), Math.cos((k * Math.PI) / 12)]
        const size = RAFT_HALF / (x ** 4 + z ** 4) ** 0.25
        const rim = new Vector3(x * size, Math.sqrt(sea ** 2 - size ** 2), z * size).normalize().applyQuaternion(raft.place)
        assert.ok(relief.shore(rim) < -0.02, `la ${i + 1} toca tierra`)
        for (const other of rafts) if (other !== raft) assert.ok(other.reach(rim) < -0.02, `la ${i + 1} choca`)
      }
    })
  }
})

test('tocar el agua electrocuta, andando o cayendo, y al reintentar todo vuelve a su sitio', () => {
  const game = new Game(level)
  run(game, 1)
  for (let i = 0; i < 400 && game.phase === 'playing'; i++) step(game, toward(150, 90))
  assert.equal(game.phase, 'shocked')
  assert.ok(shoreAt(game.position) < -WADE && shoreAt(game.position) > -WADE - 0.15 && Math.abs(game.position.length() - sea) < 0.12)
  const places = game.rafts.map(({ place }) => place.clone())
  game.reset()
  assert.equal(game.phase, 'playing')
  assert.ok(game.rafts.some(({ place }, i) => place.angleTo(places[i]) > 0.01))
  assert.ok(game.position.distanceTo(level.start) < 1e-6)

  game.position.copy(toward(150, 0)).multiplyScalar(1.5)
  game.flight.drop()
  run(game, 0.1)
  assert.equal(game.phase, 'playing')
  run(game, 2)
  assert.equal(game.phase, 'shocked')
})

test('se puede rozar la orilla por toda la costa sin electrocutarse, con las patas en el fondo', () => {
  const game = new Game({ ...level, cacti: [], rafts: [] })
  for (let heading = 0; heading < 360; heading += 5) {
    // Hasta donde moja, por ese rumbo.
    let down = 50
    while (shoreAt(toward(down, heading)) > -WADE + 0.08) down += 0.2
    game.position.copy(game.surface.project(toward(down, heading)).point)
    game.battery = 100
    run(game, 0.2)
    assert.equal(game.phase, 'playing')
    const deep = sea - game.position.length()
    assert.ok(deep > 0.02 && deep < 0.12, `hondura ${deep}`)
  }
})

test('la playa es ancha y el fondo baja despacio', () => {
  for (let heading = 0; heading < 360; heading += 10) {
    let down = 50
    while (shoreAt(toward(down, heading)) > 0) down += 0.1
    const d = toward(down, heading).normalize()
    assert.ok(relief.beach(d) > 0.5)
    for (let off = 0; off < 2; off += 0.05) assert.ok(relief.depth(d, -off - 0.05) - relief.depth(d, -off) < 0.02)
  }
})

test('la playa sube sin escalones, y a una plataforma arrimada se sube sin dar un salto', () => {
  for (const index of [0, 2, 3]) {
    const game = new Game(level)
    const { from } = level.rafts![index]
    const axis = Y.clone().cross(from).normalize()
    let last: number | undefined
    for (let off = -1.6; off < 0; off += 0.02) {
      const length = game.surface.project(from.clone().applyAxisAngle(axis, off / sea)).point.length()
      if (last !== undefined) assert.ok(Math.abs(length - last) < 0.025, `escalón de ${length - last} a ${off}`)
      last = length
    }
  }
})

test('sobre una plataforma viaja con ella sin moverse', () => {
  for (const index of level.rafts!.keys()) {
    const game = aboard(index)
    run(game, 30, () => assert.ok(gap(game, centerOf(game.rafts[index])) < 1e-3))
    assert.equal(game.phase, 'playing')
  }
})

test('saltar o hacer el molinillo en una plataforma en marcha acaba encima de ella', () => {
  for (const leap of [(game: Game) => game.spin(), (game: Game) => game.thrust(true)]) for (let wait = 0; wait < 14; wait++) {
    const game = aboard(3)
    run(game, wait)
    leap(game)
    run(game, 0.5)
    assert.ok(game.flight.airborne)
    game.thrust(false)
    run(game, 2)
    assert.equal(game.phase, 'playing')
    assert.ok(gap(game, centerOf(game.rafts[3])) < 0.01)
  }
})

test('se puede cruzar el mar volando, pero gasta mucha más batería que las plataformas', () => {
  const game = new Game(level)
  while (shoreAt(game.position) > 0.12) step(game, level.goal)
  const before = game.battery
  game.thrust(true)
  for (let i = 0; i < 600 && game.phase === 'playing'; i++) {
    step(game, level.goal)
    if (gap(game, level.goal) < 1) game.thrust(false)
  }
  assert.equal(game.phase, 'won')
  const spent = before - game.battery
  assert.ok(spent > 25 && spent < 50, `gasta ${spent}`)
})

test('si la batería se acaba sobre el mar, cae y se electrocuta', () => {
  const game = new Game({ ...level, rafts: [] })
  while (shoreAt(game.position) > 0.12) step(game, level.goal)
  game.battery = 15
  game.thrust(true)
  for (let i = 0; i < 600 && game.phase === 'playing'; i++) step(game, level.goal)
  assert.equal(game.phase, 'shocked')
})

/** Coge las tres estrellas solo con las plataformas y llega a la bandera. */
function tour(options: Level): Game {
  const game = new Game(options)
  const [out, last, far, cruise] = game.rafts
  const over = (raft: Raft) => () => centerOf(raft)
  const resting = (raft: Raft, end: 'from' | 'to') => {
    const route = level.rafts![game.rafts.indexOf(raft)]
    return () => centerOf(raft).angleTo(route[end]) < 0.01
  }
  /** Sitio en tierra junto a la punta de una plataforma. */
  const bank = (raft: Raft) => relief.dry(centerOf(raft).applyAxisAngle(centerOf(raft).cross(Y).normalize(), (RAFT_HALF + 0.35) / sea))

  // La de detrás: lleva cerca de la segunda estrella, y se vuelve en ella.
  until(game, resting(far, 'from'))
  const beach = bank(far)
  walk(game, beach)
  until(game, () => !resting(far, 'from')())
  until(game, resting(far, 'from'))
  fly(game, over(far))
  until(game, resting(far, 'to'))
  game.thrust(true)
  for (let i = 0; i < 60 && !game.taken[1]; i++) {
    step(game, level.stars[1])
    // Un salto corto: a lo alto del vuelo pasaría por encima.
    if (i === 8) game.thrust(false)
  }
  assert.ok(game.taken[1], 'no coge la segunda')
  game.thrust(true)
  for (let i = 0; i < 300 && game.flight.airborne; i++) {
    step(game, centerOf(far))
    if (gap(game, centerOf(far)) < 0.3) game.thrust(false)
  }
  assert.equal(game.phase, 'playing')
  until(game, resting(far, 'from'))
  fly(game, () => beach)
  // La de la palmera pilla de paso.
  climb(game, level.stars[0], () => game.taken[0])
  // La que pasea por debajo de la tercera.
  until(game, resting(cruise, 'from'))
  const cape = bank(cruise)
  walk(game, cape)
  until(game, resting(cruise, 'from'))
  fly(game, over(cruise))
  until(game, () => game.taken[2])
  until(game, resting(cruise, 'from'))
  fly(game, () => cape)
  // Las dos que llevan a la isla.
  until(game, resting(out, 'from'))
  walk(game, bank(out))
  until(game, resting(out, 'from'))
  fly(game, over(out))
  until(game, () => resting(out, 'to')() && resting(last, 'from')())
  fly(game, over(last))
  until(game, resting(last, 'to'))
  walk(game, level.goal, 0.4)
  run(game, 1.5)
  assert.equal(game.phase, 'won')
  assert.equal(game.stars, 3)
  assert.ok(game.centered)
  return game
}

test('se pueden coger las tres estrellas y llegar a la bandera', () => {
  // Un reto: da para las tres sin fallos, con muy poco margen.
  const { battery } = tour({ ...level, cacti: [] })
  assert.ok(battery > 2 && battery < 15, `queda ${battery}`)
})

test('también con los cactus por medio, destruyendo los que estorban', () => {
  const game = tour(level)
  assert.ok(game.cacti.some(({ broken }) => broken !== null))
  assert.ok(game.battery > 2 && game.battery < 30, `queda ${game.battery}`)
})

test('los caminos llevan al muelle de cada plataforma, y en medio hay hierba', () => {
  for (const { from } of [0, 2, 3].map((i) => level.rafts![i])) {
    const inland = Y.clone().cross(from).normalize()
    const beside = from.clone().applyAxisAngle(inland, -(RAFT_HALF + 0.4) / sea)
    assert.ok(shoreAt(beside) > 0 && relief.grass(beside) < 0, 'no hay muelle')
  }
  assert.ok(relief.grass(level.start.clone().normalize()) < 0)
  for (const heading of [60, 110, 240, 347]) assert.ok(relief.grass(toward(50, heading).normalize()) > 0.2)
})

test('por los caminos cabe el robot, y la hierba queda un poco más alta', () => {
  let edges = 0
  for (const { from, to } of relief.planet.paths.slice(0, 3)) {
    const side = from.clone().cross(to).normalize()
    for (let t = 0.3; t < 0.7; t += 0.1) {
      const d = from.clone().lerp(to, t).normalize()
      const across = Array.from({ length: 161 }, (_, i) => d.clone().addScaledVector(side, (i - 80) * 0.02 / sea).normalize())
      // El trozo sin hierba que pasa por el eje; el otro lado de un pico de hierba es otro camino.
      const ends = [-1, 1].map((way) => {
        let i = 80
        while (across[i + way] && relief.grass(across[i]) < 0) i += way
        return i
      })
      // Junto a la costa el camino se abre en la playa: ahí no cuenta el ancho.
      const inland = across.slice(...ends).filter((at) => shoreAt(at) > relief.beach(at) + 0.3)
      const bare = (ends[1] - ends[0]) * 0.02
      assert.ok(bare > 0.85 && (t < 0.5 || inland.length * 0.02 < 1.9), `mide ${bare} a ${t}`)
      // De un lado a otro del bordillo, al pie y arriba, donde la hierba no es solo un pico.
      for (const [end, way] of [[ends[0], -1], [ends[1], 1]]) {
        const grown = across[end + way * 8]
        if (!grown || relief.grass(grown) < 0.1) continue
        const rise = relief.top(grown) - relief.top(across[end - way * 8])
        assert.ok(rise > 0.04 && rise < 0.12, `sube ${rise}`)
        edges++
      }
    }
  }
  assert.ok(edges > 12, `solo ${edges} bordes`)
})

test('los peces nadan siempre dentro del agua, sin acercarse a la orilla', () => {
  const school = new School(relief)
  const place = new Matrix4()
  const first = new Vector3().setFromMatrixPosition((school.mesh.getMatrixAt(0, place), place))
  for (let i = 0; i < 60 * 60; i++) {
    school.update(DT)
    if (i % 20) continue
    for (let k = 0; k < school.mesh.count; k++) {
      school.mesh.getMatrixAt(k, place)
      const at = new Vector3().setFromMatrixPosition(place)
      assert.ok(shoreAt(at) < -0.3, `a ${shoreAt(at)} de la orilla`)
      assert.ok(at.length() < sea - 0.08 && at.length() > sea - 0.22)
    }
  }
  school.mesh.getMatrixAt(0, place)
  assert.ok(first.distanceTo(new Vector3().setFromMatrixPosition(place)) > 0.05)
})

for (const index of [0, 2, 3]) test(`se sube andando, sin volar, a la plataforma ${index + 1} cuando está arrimada`, () => {
  const game = new Game(level)
  const out = game.rafts[index]
  const { from } = level.rafts![index]
  walk(game, from.clone().applyAxisAngle(Y.clone().cross(from).normalize(), -(RAFT_HALF + 0.4) / sea))
  until(game, () => centerOf(out).angleTo(from) > 0.1)
  until(game, () => centerOf(out).angleTo(from) < 1e-6)
  walk(game, centerOf(out), 0.1)
  assert.equal(game.phase, 'playing')
  run(game, 3)
  assert.ok(gap(game, centerOf(out)) < 0.2)
})

test('andando por la orilla o en una plataforma, el robot no mete los pies en lo hondo', () => {
  const feet = (robot: Robot) => (robot as unknown as { legs: { foot: Object3D }[] }).legs.map(({ foot }) => foot.position)
  let wet = 0
  let frames = 0
  const follow = (game: Game, robot: Robot, move: () => void, count: number) => {
    robot.place(game.position, new Vector3(0.3, 0, 1))
    for (let i = 0; i < count; i++) {
      const before = game.position.clone()
      move()
      game.update(DT)
      robot.ride(game.ridden)
      robot.position.copy(game.position)
      const moved = game.position.clone().sub(before.applyQuaternion(game.ridden))
      robot.update(DT, moved.length() > 1e-3 ? moved.normalize() : new Vector3())
      assert.equal(game.phase, 'playing')
      const { surface } = game
      frames++
      if (feet(robot).some((at) => at.length() < sea + 0.03 && (surface as Afloat).footing(at.clone().normalize()) < 0.02)) wet++
    }
  }
  const game = new Game(level)
  game.position.copy(relief.dry(toward(74, 0)))
  // Da la vuelta entera a la costa, pegado al borde.
  const robot = new Robot({ ...level, surface: game.surface })
  follow(game, robot, () => {
    const ahead = Y.clone().cross(game.position).normalize()
    const inland = (-0.3 - shoreAt(game.position)) * 6
    game.move(ahead.addScaledVector(Y.clone().projectOnPlane(game.up).normalize(), inland), PAD_SPEED.walking * 0.6 * DT)
  }, 900)
  const rider = aboard(3)
  follow(rider, new Robot({ ...level, surface: rider.surface }), () => {}, 900)
  assert.ok(wet / frames < 0.02, `pies mojados en ${wet} de ${frames} fotogramas`)
})
