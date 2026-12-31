import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Vector3 } from 'three'
import { Beam, BEAM_OFF } from '../src/beam.ts'
import { BELT_SPEED, onBelt } from '../src/belt.ts'
import { BATTERY, Game } from '../src/game.ts'
import type { Level } from '../src/level.ts'
import { levels } from '../src/level.ts'
import { meshSurface } from '../src/mesh.ts'
import { PathFinder, pathLength } from '../src/path.ts'
import { Moebius, Pebble, RoundedBox, signedDistance, Torus, TunnelDrop } from '../src/surface.ts'
import { depthAt } from '../src/water.ts'
import { Block, PLATFORM_SIZE } from '../src/platform.ts'
import { MESH_CELL, PLATFORM_CELL } from '../src/world.ts'

const [level1, level2, level3, level4, level5, level6, level7, level8, level9, level10] = levels
const ribbon = level3.surface as Moebius
const drop = level5.surface as TunnelDrop

/** Subirse a la plataforma y dejarse llevar hasta la parada del otro lado, esperar a que se apague el rayo o dejar que la cinta lo lleve hasta la altura de un punto. */
type Stop = Vector3 | 'ride' | 'calm' | { drift: Vector3 }

function follow(game: Game, stops: Stop[]) {
  for (const stop of stops) {
    if (stop === 'ride') {
      ride(game)
      continue
    }
    if (stop === 'calm') {
      waitForCalm(game)
      continue
    }
    if ('drift' in stop) {
      drift(game, stop.drift)
      continue
    }
    game.walkTo(stop)
    for (let i = 0; i < 3000 && (game.path.length || game.ahead); i++) game.update(1 / 60)
  }
  return game
}

/** Espera a que el rayo se apague, con toda la calma por delante. */
function waitForCalm(game: Game) {
  while (!game.beam!.on) game.update(1 / 60)
  while (game.beam!.on) game.update(1 / 60)
}

/** Se sube a la cinta por donde está y espera quieto. */
function drift(game: Game, to: Vector3) {
  const belt = game.level.belt!
  // Entra por el borde más cercano: desde donde está, baja o sube por la forma hasta pisar la cinta.
  const inside = (p: Vector3) => belt.covers(p) && Math.abs(belt.across(p)) < belt.halfWidth - 0.1
  const edge = game.position.clone()
  while (!inside(edge)) {
    const out = new Vector3(edge.x, 0, edge.z).setLength(0.02)
    edge.add(out).y -= Math.sign(belt.across(edge)) * 0.02
    edge.copy(game.level.surface.project(edge).point)
  }
  follow(game, [edge])
  const left = () => (belt.lap(to) - belt.lap(game.position) + 1) % 1
  for (let i = 0; i < 3000 && left() > 0.02 && game.phase === 'playing'; i++) game.update(1 / 60)
}

function ride(game: Game) {
  const platform = game.platform!
  // Primero va al borde y, si hace falta, vuelve a intentarlo hasta que la plataforma esté.
  for (let i = 0; i < 3000 && !game.aboard && game.phase === 'playing'; i++) {
    if (!game.path.length) game.board()
    game.update(1 / 60)
  }
  const from = platform.next
  for (let i = 0; i < 3000 && (platform.next === from || !platform.docked) && game.phase === 'playing'; i++) game.update(1 / 60)
}

const play = (level: Level, ...stops: Stop[]) => follow(new Game(level), stops)

const [right, back, left] = level1.stars

/** En la escalera, la boca del pasillo que sube por la espalda y un lateral para rodearla. */
const stair = (x: number, y: number, z: number) => level6.surface.project(new Vector3(x, y, z)).point
const mouth = stair(0, -1.35, -1.3)
const flank = stair(1.3, 0, -0.9)
const [front, under, spine] = level6.stars

/** En la cinta hay que ir por etapas: el camino directo atajaría por un lateral. */
const around = (...turns: number[]) => turns.map((turn) => ribbon.at(turn))
const [behind, below, beyond] = level3.stars
const [lure, hidden, bottom] = level5.stars
const [, backside, outside] = level4.stars
/** Lo más bajo de la corteza: por aquí se rodea la lava para ir a la bandera. */
const underside = level4.surface.project(new Vector3(0, -2.3, 0)).point
const [sunken, near, far] = level7.stars
const [inGel, topLeft, topRight] = level2.stars
/** El borde de la piscina, junto a la primera estrella: por aquí se sale del agua para rodearla. */
const shore = level2.surface.project(new Vector3(-1.05, -1.2, 0.8)).point
const [visible, behindBall, top] = level8.stars
/** Junto a la cintura, por el lado al que se llega desde detrás: aquí se espera a que se apague el rayo. */
const brink = level8.surface.project(new Vector3(-0.5, -0.25, 0.87)).point
const [onGel, lower, upper] = level9.stars
const donut = level10.surface as Torus
const [third, twoThirds, inHole] = level10.stars
/** Junto al rayo, por el lado del que viene la cinta: aquí se espera a que se apague. */
const lip = donut.at(185, 125)
/** El borde de fuera del glaseado, por donde la cinta pasa junto a las estrellas. */
const rim = donut.at(14, 18)
/** Los niveles con mecánicas, que son los primeros. Los demás se prueban en figures.test.ts. */
const routes: { direct: Stop[]; perfect: Stop[] }[] = [
  { direct: [level1.goal], perfect: [...level1.stars, level1.goal] },
  { direct: [level2.goal], perfect: [inGel, shore, topLeft, topRight, level2.goal] },
  {
    direct: [...around(0.25, 0.5, 0.75), level3.goal],
    perfect: [behind, ...around(0.14), below, ...around(0.54), beyond, level3.goal],
  },
  { direct: [underside, level4.goal], perfect: [backside, 'ride', outside, level4.goal] },
  { direct: [level5.goal], perfect: [bottom, hidden, lure, level5.goal] },
  { direct: [level6.goal], perfect: [front, under, mouth, spine, mouth, flank, level6.goal] },
  { direct: [level7.goal], perfect: [far, sunken, near, level7.goal] },
  { direct: [brink, 'calm', level8.goal], perfect: [behindBall, brink, 'calm', visible, top, level8.goal] },
  { direct: [level9.goal], perfect: [{ drift: lower }, lower, { drift: upper }, upper, { drift: level9.goal }, level9.goal] },
  { direct: [level10.goal], perfect: [rim, { drift: twoThirds }, lip, 'calm', inHole, level10.goal] },
]

routes.forEach((_, index) => {
  const level = levels[index]
  const name = `nivel ${index + 1}`

  test(`${name}: el camino queda sobre la superficie y rodea la forma`, () => {
    // En el dónut la bandera está al lado: se mira la estrella de detrás. En la piscina todo está en la misma cara: se mira la espalda.
    const back = level2.surface.project(new Vector3(0, 0, -1)).point
    const far = level === level10 ? twoThirds : level === level2 ? back : level.goal
    const path = new PathFinder(level.surface).find(level.start, far)
    for (const p of path) assert.ok(p.distanceTo(level.surface.project(p).point) < 1e-6)
    assert.ok(pathLength(path) > level.start.distanceTo(far) * 1.05)
  })

  test(`${name}: la malla es cerrada y mira hacia fuera`, () => {
    // Se comprueba la malla que se dibuja.
    const { vertices, quads } = meshSurface(level.surface, MESH_CELL)
    const sides = new Map<string, number>()
    for (const quad of quads) {
      const [a, b, c] = quad.map((i) => vertices[i])
      const facing = b.point.clone().sub(a.point).cross(c.point.clone().sub(a.point))
      // En las aristas torcidas puede plegarse algún triángulo minúsculo, que no se ve.
      assert.ok(facing.dot(a.normal) > 0 || facing.length() < 0.01 * MESH_CELL ** 2)
      quad.forEach((from, i) => {
        // Cerrada: cada lado se recorre tantas veces en un sentido como en el otro.
        const to = quad[(i + 1) % 4]
        const key = [from, to].sort((x, y) => x - y).join()
        sides.set(key, (sides.get(key) ?? 0) + (from < to ? 1 : -1))
      })
    }
    assert.ok([...sides.values()].every((count) => count === 0))
  })

  test(`${name}: llegar a la bandera gana sin necesitar todas las estrellas`, () => {
    const game = play(level, ...routes[index].direct)
    assert.equal(game.phase, 'won')
    assert.ok(game.stars < 3)
  })

  test(`${name}: al ganar, el robot acaba centrado en la bandera sin gastar batería`, () => {
    const game = play(level, ...routes[index].direct)
    const { battery, stars } = game
    for (let i = 0; i < 60; i++) game.update(1 / 60)
    assert.ok(game.position.distanceTo(level.goal) < 0.01)
    assert.equal(game.phase, 'won')
    assert.equal(game.battery, battery)
    assert.equal(game.stars, stars)
  })

  test(`${name}: llegue por donde llegue, el robot se centra en la bandera en menos de un segundo`, () => {
    for (let i = 0; i < 12; i++) {
      const angle = (i / 12) * Math.PI * 2
      const { normal } = level.surface.project(level.goal)
      const side = new Vector3(1, 0.3, 0.2).cross(normal).normalize()
      const game = new Game(level)
      game.position.copy(level.surface.project(level.goal.clone().addScaledVector(side.applyAxisAngle(normal, angle), 0.45)).point)
      game.phase = 'won'
      let time = 0
      for (; !game.centered && time < 3; time += 1 / 60) game.update(1 / 60)
      assert.ok(time < 1, `tarda ${time.toFixed(2)} s`)
    }
  })

  test(`${name}: hay una ruta que consigue las tres estrellas`, () => {
    const game = play(level, ...routes[index].perfect)
    assert.equal(game.phase, 'won')
    assert.equal(game.stars, 3)
  })
})

test('un mal orden no consigue las tres estrellas', () => {
  assert.ok(play(level1, left, right, back, level1.goal).stars < 3)
  assert.equal(play(level6, mouth, spine, mouth, front, level6.goal).phase, 'lost')
  const wrongWay = play(level3, ...around(0.2), below, ...around(0.17), behind, ...around(0.14, 0.36, 0.54), beyond, level3.goal)
  assert.equal(wrongWay.phase, 'lost')
  // En la gota solo sale a cuenta un orden de los seis.
  for (const order of [[lure, hidden, bottom], [lure, bottom, hidden], [hidden, lure, bottom], [hidden, bottom, lure], [bottom, lure, hidden]]) {
    const game = play(level5, ...order, level5.goal)
    assert.ok(game.phase === 'lost' || game.stars < 3)
  }
})

test('basta con acercarse a las estrellas y a la bandera', () => {
  const beside = (level: Level, p: Vector3, x: number) => level.surface.project(p.clone().add(new Vector3(x, 0, 0))).point
  assert.equal(play(level1, beside(level1, level1.goal, 0.55)).phase, 'won')
  // Pasar junto a la bandera de camino a otro sitio también cuenta.
  assert.equal(play(level1, right, level1.surface.project(new Vector3(-1.2, -1.5, 0.5)).point).phase, 'won')
  const passing = new Game(level3)
  passing.walkTo(ribbon.at(-0.2))
  while (passing.path.length) passing.update(1 / 60)
  assert.equal(passing.taken[0], true)
})

test('nada se recoge a través del grosor de la cinta', () => {
  // Una estrella y la bandera, al otro lado de donde se pisa.
  const game = new Game({ ...level3, goal: ribbon.at(1), stars: [ribbon.at(-0.14, 0.3)] })
  game.walkTo(ribbon.at(0.02))
  while (game.path.length) game.update(1 / 60)
  assert.equal(game.phase, 'playing')
  // Al otro lado de la primera estrella.
  for (const p of around(0.25, 0.5, 0.7, 0.86)) {
    game.walkTo(p)
    while (game.path.length) game.update(1 / 60)
  }
  assert.equal(game.phase, 'playing')
  assert.equal(game.taken[0], false)
})

test('la escalera se proyecta bien cerca de rincones y aristas', () => {
  const { surface } = level6
  for (const { point, normal } of meshSurface(surface, 0.15).vertices) {
    for (const height of [-0.1, 0.2, 0.4]) {
      const on = surface.project(point.clone().addScaledVector(normal, height))
      assert.ok(on.point.distanceTo(point) < 1e-6)
      assert.ok(on.normal.distanceTo(normal) < 1e-6)
    }
  }
})

test('la cinta se proyecta bien y tiene una sola cara', () => {
  for (const { point, normal } of meshSurface(ribbon, 0.15).vertices) {
    for (const height of [-0.1, 0.2]) {
      const on = ribbon.project(point.clone().addScaledVector(normal, height))
      assert.ok(on.point.distanceTo(point) < 1e-6)
      assert.ok(on.normal.distanceTo(normal) < 1e-6)
    }
  }
  const [here, other, again] = [0, 1, 2].map((turns) => ribbon.project(ribbon.at(turns)))
  assert.ok(here.normal.dot(other.normal) < -0.999)
  assert.ok(here.point.distanceTo(again.point) < 1e-6)
})

test('ningún camino atraviesa la forma, aunque sea fina', () => {
  const tablet = new RoundedBox(new Vector3(2.5, 2.5, 0.25), 0.2)
  const finder = new PathFinder(tablet)
  for (const x of [-0.6, 0, 0.6]) {
    // De una cara a la otra hay que rodear el canto.
    const [front, back] = [0.25, -0.25].map((z) => tablet.project(new Vector3(x, 0, z)).point)
    const path = finder.find(front, back)
    assert.ok(pathLength(path) > 4)
    for (let i = 1; i < path.length; i++) {
      assert.ok(signedDistance(tablet, path[i - 1].clone().lerp(path[i], 0.5)) > -0.05)
    }
  }
})

test('la gota se proyecta bien, también en el túnel y en sus bocas', () => {
  for (const { point, normal } of meshSurface(drop, 0.15).vertices) {
    for (const height of [-0.1, 0.2, 0.35]) {
      const on = drop.project(point.clone().addScaledVector(normal, height))
      assert.ok(on.point.distanceTo(point) < 1e-6)
      assert.ok(on.normal.distanceTo(normal) < 1e-6)
    }
  }
})

test('el túnel es un atajo y la estrella más cercana es un cebo', () => {
  // La estrella más cercana, a la vista, es la que hay que dejar para el final.
  const reach = (light: Vector3) => pathLength(new PathFinder(drop).find(level5.start, light))
  assert.ok(reach(lure) < reach(hidden) && reach(lure) < reach(bottom))
  // De la boca derecha a la izquierda, el camino más corto va por dentro.
  const game = play(level5, drop.project(new Vector3(2, 0.3, 0)).point)
  game.walkTo(drop.project(new Vector3(-2, -1.9, 0)).point)
  assert.ok(game.path.some((p) => drop.isInside(p)))
})

test('en la cinta, la bandera está a un paso por la lava y a una vuelta entera por el camino bueno', () => {
  const finder = new PathFinder(ribbon)
  const { start, goal } = level3
  assert.ok(pathLength(finder.find(start, goal)) < BATTERY / 4)
  // Por cualquiera de los dos sentidos se llega, pero ninguno pasa por las tres estrellas.
  for (const way of [around(0.25, 0.5, 0.75), around(-0.25, -0.5, -0.75)]) {
    const game = play(level3, ...way, goal)
    assert.equal(game.phase, 'won')
    assert.ok(game.stars < 3)
    assert.ok(game.battery < BATTERY / 2)
  }
})

test('atajar por el lateral de la cinta mata y reiniciar lo deshace', () => {
  const game = play(level3, level3.goal)
  assert.equal(game.phase, 'dead')
  assert.ok(level3.hazard!(game.position) < 0, 'muere al tocar la zona con las patas, sin entrar en ella')
  game.reset()
  assert.equal(game.phase, 'playing')
  assert.equal(game.hazardAhead, Infinity)
})

test('de la estrella de la espalda solo se sale por donde se entra', () => {
  const game = play(level6, mouth, spine)
  assert.equal(game.phase, 'playing')
  assert.equal(game.taken[2], true)
  for (const exit of [level6.goal, flank, stair(-1.3, 0, -0.9)]) {
    assert.equal(play(level6, mouth, spine, exit).phase, 'dead')
  }
  assert.equal(play(level6, mouth, spine, mouth).phase, 'playing')
})

test('cambiar de rumbo antes de la zona de muerte salva al robot', () => {
  const game = new Game(level3)
  game.walkTo(level3.goal)
  assert.ok(game.hazardAhead < game.remaining)
  for (let i = 0; i < 15; i++) game.update(1 / 60)
  game.walkTo(ribbon.at(0.2))
  assert.equal(game.hazardAhead, Infinity)
  while (game.path.length) game.update(1 / 60)
  assert.equal(game.phase, 'playing')
})

test('quieto del todo no gasta batería, caminar sí y reiniciar la rellena', () => {
  const game = new Game(level1)
  for (let i = 0; i < 600; i++) game.update(1 / 60)
  assert.equal(game.charge, 1)
  game.walkTo(right)
  for (let i = 0; i < 60; i++) game.update(1 / 60)
  assert.ok(game.charge < 1)
  game.reset()
  assert.equal(game.charge, 1)
  assert.equal(game.path.length, 0)
})

test('girar en el sitio gasta muy poca batería, en los dos sentidos', () => {
  const game = new Game(level1)
  game.turn(Math.PI)
  game.turn(-Math.PI)
  const spent = BATTERY - game.battery
  assert.ok(spent > 0 && game.charge > 0.98)
  game.walkTo(right)
  const { battery } = game
  game.turn(Math.PI)
  assert.equal(game.battery, battery, 'caminando ya gasta la distancia')
})

test('girar puede agotar la última batería', () => {
  const game = new Game(level1)
  game.battery = 0.01
  game.turn(Math.PI * 2)
  assert.equal(game.phase, 'lost')
  assert.equal(game.battery, 0)
})

routes.forEach((_, index) => {
  const level = levels[index]
  test(`nivel ${index + 1}: explorar con calma deja batería para las tres estrellas`, () => {
    const game = new Game(level)
    for (let i = 0; i < 10; i++) game.turn(Math.PI * 2)
    follow(game, routes[index].perfect)
    assert.equal(game.phase, 'won')
    assert.equal(game.stars, 3)
  })
})

test('la recarga de emergencia sigue la partida con un 20 %, una vez por intento', () => {
  const game = new Game(level1)
  const drain = () => {
    game.battery = 0.01
    game.turn(Math.PI * 2)
  }
  game.recharge()
  assert.equal(game.charge, 1, 'jugando no hace nada')
  game.walkTo(right)
  while (game.path.length) game.update(1 / 60)
  const at = game.position.clone()
  drain()
  game.recharge()
  assert.equal(game.phase, 'playing')
  assert.ok(Math.abs(game.charge - 0.2) < 1e-9)
  assert.equal(game.stars, 1)
  assert.ok(game.position.equals(at))
  drain()
  game.recharge()
  assert.equal(game.phase, 'lost')
  game.reset()
  drain()
  game.recharge()
  assert.equal(game.phase, 'playing')
})

test('la herradura se proyecta bien', () => {
  const surface = level4.body!
  for (const { point, normal } of meshSurface(surface, 0.15).vertices) {
    for (const height of [-0.1, 0.2, 0.35]) {
      const on = surface.project(point.clone().addScaledVector(normal, height))
      assert.ok(on.point.distanceTo(point) < 1e-6)
      assert.ok(on.normal.distanceTo(normal) < 1e-6)
    }
  }
})

test('subirse a la plataforma lo primero no deja batería para las tres estrellas', () => {
  const orders: Stop[][] = [
    ['ride', backside, outside], ['ride', outside, backside], ['ride', backside, 'ride', outside],
    [outside, 'ride', backside], [outside, backside, 'ride'], [backside, outside, 'ride'],
  ]
  for (const order of orders) {
    const game = play(level4, ...order, level4.goal)
    assert.ok(game.phase === 'lost' || game.stars < 3)
  }
})

test('la estrella que flota solo se coge desde la plataforma, y el viaje no gasta batería', () => {
  const game = new Game(level4)
  const { docks } = level4.platform!
  game.walkTo(docks[0].edge)
  while (game.path.length) game.update(1 / 60)
  assert.equal(game.taken[0], false)
  while (!game.aboard || game.ahead) {
    if (!game.path.length) game.board()
    game.update(1 / 60)
  }
  const { battery } = game
  const platform = game.platform!
  while (platform.next === 0 || !platform.docked) game.update(1 / 60)
  assert.equal(game.taken[0], true)
  assert.equal(game.battery, battery)
  assert.ok(game.position.distanceTo(docks[1].center) < 1e-6)
})

test('si llega tarde, el robot se queda en el borde y no se cae', () => {
  const game = new Game(level4)
  const { edge } = level4.platform!.docks[0]
  game.walkTo(edge)
  while (game.path.length || game.platform!.next === 0) game.update(1 / 60)
  game.board()
  game.update(1 / 60)
  assert.equal(game.path.length, 0)
  for (let i = 0; i < 1200; i++) game.update(1 / 60)
  assert.equal(game.aboard, false)
  assert.ok(game.position.distanceTo(edge) < 1e-6)
})

test('un destino tocado en pleno viaje se cumple al parar', () => {
  const game = new Game(level4)
  const platform = game.platform!
  while (!game.aboard || platform.docked) {
    if (!game.path.length && !game.aboard) game.board()
    game.update(1 / 60)
  }
  const target = level4.surface.project(new Vector3(1.7, -0.4, 0.75)).point
  game.walkTo(target)
  assert.ok(game.path[0].distanceTo(level4.platform!.docks[1].edge) < 1e-6)
  while (game.path.length) game.update(1 / 60)
  assert.equal(game.aboard, false)
  assert.ok(game.position.distanceTo(target) < 1e-6)
})

test('quedarse sin batería al subir se puede recargar y seguir', () => {
  const game = new Game(level4)
  while (!game.aboard) {
    if (!game.path.length) game.board()
    game.update(1 / 60)
  }
  game.battery = 0.1
  while (game.phase === 'playing') game.update(1 / 60)
  assert.equal(game.phase, 'lost')
  game.recharge()
  for (let i = 0; i < 60; i++) game.update(1 / 60)
  assert.equal(game.phase, 'playing')
  assert.equal(game.aboard, true)
  assert.equal(game.ahead, undefined)
  game.reset()
  assert.equal(game.aboard, false)
  assert.ok(game.position.equals(level4.start))
})

test('bajo el agua va a la mitad de velocidad y cada paso gasta el doble', () => {
  const water = { shape: new RoundedBox(new Vector3(3, 3, 3), 0.5), center: new Vector3() }
  const measure = (level: Level) => {
    const game = new Game(level)
    game.walkTo(back)
    for (let i = 0; i < 60; i++) game.update(1 / 60)
    const before = { left: game.remaining, battery: game.battery }
    for (let i = 0; i < 30; i++) game.update(1 / 60)
    const walked = before.left - game.remaining
    return { walked, effort: (before.battery - game.battery) / walked }
  }
  const dry = measure(level1)
  const wet = measure({ ...level1, water })
  assert.ok(Math.abs(wet.walked / dry.walked - 0.5) < 0.02)
  assert.ok(Math.abs(dry.effort - 1) < 0.01 && Math.abs(wet.effort - 2) < 0.02)
})

test('el agua solo moja su cara del cubo', () => {
  const water = level7.water!
  assert.ok(depthAt(water, sunken) > 0)
  for (const p of [level7.start, level7.goal, near, far]) assert.ok(depthAt(water, p) < 0)
})

test('en el nivel del agua solo un orden da las tres estrellas, aunque se apure cada recogida', () => {
  const orders = [[sunken, near, far], [sunken, far, near], [near, sunken, far], [near, far, sunken], [far, near, sunken]]
  for (const order of orders) {
    const game = new Game(level7)
    for (const star of order) {
      const i = level7.stars.indexOf(star)
      game.walkTo(star)
      while (game.path.length && !game.taken[i]) game.update(1 / 60)
    }
    follow(game, [level7.goal])
    assert.ok(game.phase === 'lost' || game.stars < 3, `${order.map((star) => level7.stars.indexOf(star))} deja ${game.battery}`)
  }
})

test('el canto rodado se proyecta bien', () => {
  const surface = new Pebble(new Vector3(1.5, 2.1, 0.65), 0.6)
  for (const { point, normal } of meshSurface(surface, 0.15).vertices) {
    for (const height of [-0.1, 0.2, 0.4]) {
      const on = surface.project(point.clone().addScaledVector(normal, height))
      assert.ok(on.point.distanceTo(point) < 1e-6)
      assert.ok(on.normal.distanceTo(normal) < 1e-6)
    }
  }
})

test('para la primera estrella de la piscina hay que mojarse, y todo lo demás está en seco', () => {
  const { surface, water, start, goal } = level2
  for (const p of [start, goal, shore, topLeft, topRight]) assert.ok(depthAt(water!, p) < -0.05)
  // Desde ningún punto seco se alcanza.
  const dry = meshSurface(surface, 0.05).vertices.filter(({ point }) => depthAt(water!, point) <= 0)
  const gap = Math.min(...dry.map(({ point }) => point.distanceTo(inGel)))
  assert.ok(gap > 0.47, `queda a ${gap}`)
})

test('de una estrella a otra, el camino marcado va por el agua: la orilla la tiene que elegir el jugador', () => {
  const finder = new PathFinder(level2.surface)
  const straight = finder.find(inGel, topLeft)
  assert.ok(straight.filter((p) => depthAt(level2.water!, p) > 0).length > straight.length * 0.8)
  const detour = [finder.find(inGel, shore), finder.find(shore, topLeft)]
  assert.ok(detour[1].every((p) => depthAt(level2.water!, p) < 0))
  assert.ok(pathLength(detour[0]) + pathLength(detour[1]) > pathLength(straight) + 0.4)
})

test('en la piscina, ir de estrella en estrella no da las tres en ningún orden, aunque se apure cada recogida', () => {
  const stars = [inGel, topLeft, topRight]
  for (const early of [true, false]) {
    for (const [a, b, c] of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
      const game = new Game(level2)
      for (const i of [a, b, c]) {
        if (game.taken[i]) continue
        game.walkTo(stars[i])
        while (game.path.length && !(early && game.taken[i])) game.update(1 / 60)
      }
      follow(game, [level2.goal])
      assert.ok(game.phase === 'lost' || game.stars < 3, `${[a, b, c]} deja ${game.battery}`)
    }
  }
})

test('por cualquiera de las dos orillas de la piscina se llega con las tres, y se puede salir pronto o tarde', () => {
  for (const side of [-1, 1]) {
    for (const y of [-1.6, -1.2, -0.8]) {
      const exit = level2.surface.project(new Vector3(side * 1.05, y, 0.8)).point
      const pair = side < 0 ? [topLeft, topRight] : [topRight, topLeft]
      const game = play(level2, inGel, exit, ...pair, level2.goal)
      assert.equal(game.phase, 'won')
      assert.equal(game.stars, 3)
      assert.ok(game.battery > 0.9, `sobran ${game.battery}`)
    }
  }
})

test('en la sandía, subirse a la plataforma y rodear la corteza no roza la lava', () => {
  const { docks } = level4.platform!
  const finder = new PathFinder(level4.surface)
  const legs: [Vector3, Vector3][] = [
    [level4.start, docks[0].edge], [level4.start, backside], [backside, docks[0].edge], [docks[1].edge, outside],
    [outside, level4.goal], [docks[1].edge, level4.goal],
  ]
  for (const [from, to] of legs) assert.ok(finder.find(from, to).every((p) => level4.hazard!(p) < -0.05))
})

test('el camino cruza la lava de la sandía por encima, a la vista, y mata al tocarla', () => {
  for (const target of [level4.goal, new Vector3(0, -0.5, 0.75), new Vector3(0.3, 0.1, 0)]) {
    const game = new Game(level4)
    game.walkTo(target)
    // Desde el principio hay tiempo de arrepentirse.
    assert.ok(game.hazardAhead > 0.8 && game.hazardAhead < Infinity, `${game.hazardAhead}`)
    for (const p of game.path) assert.ok(depthAt(level4.magma!, p) < 0.02)
    while (game.path.length) game.update(1 / 60)
    assert.equal(game.phase, 'dead')
  }
})

test('sobre la plataforma, el robot queda por encima de la lava', () => {
  for (const { center, edge } of level4.platform!.docks) {
    for (const p of [center, edge]) assert.ok(level4.hazard!(p) < -0.1)
  }
})

test('la plataforma encaja en la pared de las dos paradas sin atravesarla', () => {
  const { body, platform } = level4
  const block = new Block(platform!.wall)
  const { vertices } = meshSurface(block, PLATFORM_CELL)
  platform!.docks.forEach(({ center }, i) => {
    const side = i ? 1 : -1
    const gaps = vertices
      .filter(({ normal }) => normal.x * side > 0.75 && normal.y < 1e-6 && Math.abs(normal.z) < 1e-6)
      .map(({ point }) => {
        const at = point.clone().add(center).setY(point.y + center.y - PLATFORM_SIZE / 2)
        const on = body!.project(at)
        return at.sub(on.point).dot(on.normal)
      })
    assert.ok(gaps.length > 20)
    assert.ok(Math.min(...gaps) > 0.02 && Math.max(...gaps) < 0.09)
  })
})

test('la plataforma se proyecta bien, también en los cantos de abajo', () => {
  const block = new Block(level4.platform!.wall)
  for (const { point, normal } of meshSurface(block, 0.05).vertices) {
    for (const height of [-0.05, 0.2, 0.35]) {
      const on = block.project(point.clone().addScaledVector(normal, height))
      assert.ok(on.point.distanceTo(point) < 1e-6)
      assert.ok(on.normal.distanceTo(normal) < 1e-6)
    }
  }
})

test('el robot y la plataforma se esperan y nunca se atraviesan', () => {
  // Sin la lava, para poder caminar por donde se arrima la plataforma.
  const dry: Level = { ...level4, surface: level4.body!, hazard: undefined }
  const { surface, platform: route } = dry
  const at = (x: number, y: number) => surface.project(new Vector3(x, y, 0)).point
  const [low, wall] = [at(0, -1.3), at(-1.3, 0)]
  // Se prueba a salir en distintos momentos del vaivén.
  for (let delay = 0; delay < 600; delay += 60) {
    const game = new Game(dry, 100)
    for (let i = 0; i < delay; i++) game.update(1 / 60)
    for (const stop of [low, wall, low, route!.docks[1].edge, route!.docks[0].edge]) {
      game.walkTo(stop)
      let steps = 0
      while (game.path.length && steps++ < 1500) {
        game.update(1 / 60)
        const { point, normal } = surface.project(game.position)
        const body = point.addScaledVector(normal, 0.39)
        const near = game.platform!.project(body)
        assert.ok(body.sub(near.point).dot(near.normal) > 0.3)
      }
      assert.equal(game.path.length, 0, 'llega sin quedarse atascado')
      // Un robot parado en la pared deja a la plataforma esperando en lo alto.
      for (let i = 0; stop === wall && i < 600; i++) game.update(1 / 60)
      if (stop === wall) assert.ok(game.platform!.position.y > 1.2 || game.platform!.position.x > 0)
    }
  }
})

test('la calabaza se proyecta bien', () => {
  const { surface } = level8
  for (const { point, normal } of meshSurface(surface, 0.15).vertices) {
    for (const height of [-0.1, 0.2, 0.4]) {
      const on = surface.project(point.clone().addScaledVector(normal, height))
      assert.ok(on.point.distanceTo(point) < 1e-6)
      assert.ok(on.normal.distanceTo(normal) < 1e-6)
    }
  }
})

/** Cruza la cintura cuando han pasado `wait` segundos desde que se apagó el rayo. */
function crossAfter(wait: number) {
  const game = play(level8, brink, 'calm')
  for (let i = 0; i < wait * 60; i++) game.update(1 / 60)
  return follow(game, [visible])
}

test('el rayo destruye al robot si lo toca y se puede volver a empezar', () => {
  const game = crossAfter(BEAM_OFF)
  assert.equal(game.phase, 'shocked')
  game.reset()
  assert.equal(game.phase, 'playing')
  assert.ok(game.beam!.on)
})

test('hay margen de sobra para cruzar, y junto al rayo se espera a salvo', () => {
  // Un segundo de reflejos.
  for (const wait of [0, 0.5, 1]) assert.equal(crossAfter(wait).phase, 'playing')
  const game = play(level8, brink)
  for (let i = 0; i < 1200; i++) game.update(1 / 60)
  assert.equal(game.phase, 'playing')
})

test('si salta con el robot debajo, también lo destruye', () => {
  const game = play(level8, brink, 'calm', level8.surface.project(new Vector3(-0.5, 0.41, 0.87)).point)
  assert.equal(game.phase, 'playing')
  while (!game.beam!.on) game.update(1 / 60)
  assert.equal(game.phase, 'shocked')
})

test('no hay forma de pasar de una bola a otra sin cruzar el rayo, y se rodean los terminales', () => {
  const { surface, beam } = level8
  const finder = new PathFinder(surface, beam!.posts)
  const bare = new Game(level8).beam!
  for (let k = 0; k < 12; k++) {
    const at = (y: number) => surface.project(new Vector3(Math.cos((k * Math.PI) / 6), y, Math.sin((k * Math.PI) / 6))).point
    const path = finder.find(at(-1.2), at(1.4))
    assert.ok(path.some((p) => {
      const { point, normal } = surface.project(p)
      return bare.touches(point.addScaledVector(normal, 0.39), 0.27)
    }))
    for (const post of beam!.posts) assert.ok(Math.min(...path.map((p) => p.distanceTo(post))) > 0.48)
  }
  // Tocar un terminal lleva al lado, no encima.
  assert.ok(finder.find(level8.start, beam!.posts[0]).at(-1)!.distanceTo(beam!.posts[0]) > 0.48)
})

test('tras la recarga de emergencia junto al rayo da tiempo a salir', () => {
  const game = play(level8, brink, 'calm', level8.surface.project(new Vector3(-0.5, 0.41, 0.87)).point)
  game.battery = 0.01
  game.turn(Math.PI * 2)
  while (!game.beam!.on) game.update(1 / 60)
  game.recharge()
  follow(game, [brink])
  assert.equal(game.phase, 'playing')
})

test('en el nivel del rayo, subir primero no da las tres estrellas aunque se apure cada recogida', () => {
  const orders = [
    [behindBall, visible, top], [behindBall, top, visible], [visible, behindBall, top], [visible, top, behindBall],
    [top, behindBall, visible], [top, visible, behindBall],
  ]
  for (const early of [true, false]) {
    for (const order of orders.slice(1)) {
      // Sin rayo, que solo puede empeorarlo.
      const game = new Game({ ...level8, beam: undefined })
      for (const star of order) {
        const i = level8.stars.indexOf(star)
        game.walkTo(star)
        while (game.path.length && !(early && game.taken[i])) game.update(1 / 60)
      }
      follow(game, [level8.goal])
      assert.ok(game.phase === 'lost' || game.stars < 3, `${order.map((star) => level8.stars.indexOf(star))} deja ${game.battery}`)
    }
  }
})

const onEgg = (degrees: number, y = 0) => {
  const angle = (degrees * Math.PI) / 180
  return level9.surface.project(new Vector3(Math.sin(angle) * 1.5, y, Math.cos(angle) * 1.5)).point
}
/** El nivel de la cinta, empezando encima de ella y sin nada alrededor. */
const conveyor: Level = { ...level9, start: onEgg(0), goal: onEgg(180, 1.9), stars: [] }

test('la cinta suma su velocidad a la del robot, y las patas gastan siempre lo mismo', () => {
  const belt = level9.belt!
  const measure = (target: Vector3, level: Level = conveyor) => {
    const game = new Game(level)
    game.walkTo(target)
    for (let i = 0; i < 30; i++) game.update(1 / 60)
    const before = { left: game.remaining, battery: game.battery }
    const pushed = new Vector3()
    for (let i = 0; i < 15; i++) {
      game.update(1 / 60)
      pushed.add(game.carried)
    }
    const time = 15 / 60
    return { speed: (before.left - game.remaining) / time, spent: before.battery - game.battery, push: pushed.dot(belt.flow(game.position)) / time }
  }
  const still = measure(onEgg(100), { ...conveyor, belt: undefined })
  const along = measure(onEgg(100))
  const against = measure(onEgg(-100))
  const across = measure(onEgg(0, 1.4))
  for (const { spent } of [along, against, across]) assert.ok(Math.abs(spent - still.spent) < 1e-6)
  assert.ok(Math.abs(along.speed - still.speed - BELT_SPEED) < 0.01)
  assert.ok(Math.abs(against.speed - still.speed + BELT_SPEED) < 0.01)
  assert.ok(Math.abs(across.speed - still.speed) < 0.01)
  for (const { push } of [along, against]) assert.ok(Math.abs(push - BELT_SPEED) < 0.01)
})

test('la cinta lleva al robot parado sin gastar batería, ni siquiera al girarse', () => {
  const game = new Game(conveyor)
  const { belt } = level9
  for (let i = 0; i < 60; i++) game.update(1 / 60)
  const from = belt!.lap(game.position)
  for (let i = 0; i < 120; i++) {
    game.update(1 / 60)
    game.turn(0.05)
  }
  assert.ok(Math.abs((belt!.lap(game.position) - from) * belt!.length - BELT_SPEED * 2) < 0.02)
  assert.ok(onBelt(belt!, game.position))
  assert.equal(game.charge, 1)
  // Fuera de la cinta se queda donde está.
  const beside = new Game(level9)
  for (let i = 0; i < 60; i++) beside.update(1 / 60)
  assert.ok(beside.position.equals(level9.start))
})

test('dejándose llevar recoge lo que hay en la cinta, y sin batería ya no', () => {
  const game = new Game({ ...conveyor, stars: [onEgg(60)] })
  for (let i = 0; i < 300; i++) game.update(1 / 60)
  assert.equal(game.stars, 1)
  const flat = new Game({ ...conveyor, start: onEgg(0), stars: [onEgg(60)] })
  flat.battery = 0.02
  flat.walkTo(onEgg(90))
  for (let i = 0; i < 300; i++) flat.update(1 / 60)
  assert.equal(flat.phase, 'lost')
  assert.equal(flat.stars, 0)
  assert.ok(flat.position.distanceTo(onEgg(0)) > 1, 'la cinta lo sigue llevando')
})

test('la vuelta de la cinta crece hacia donde empuja', () => {
  const belt = level9.belt!
  for (const p of [onEgg(0), onEgg(120), onEgg(-65)]) {
    const next = p.clone().addScaledVector(belt.flow(p), 0.01)
    const step = belt.lap(next) - belt.lap(p)
    assert.ok(step > 0 && Math.abs(step * belt.length - 0.01) < 1e-3)
  }
})

test('en el nivel de la cinta, ir andando a todas las estrellas no llega aunque se apure cada recogida', () => {
  const orders = [
    [onGel, lower, upper], [onGel, upper, lower], [lower, onGel, upper],
    [lower, upper, onGel], [upper, onGel, lower], [upper, lower, onGel],
  ]
  for (const order of orders) {
    const game = new Game(level9)
    for (const star of order) {
      const i = level9.stars.indexOf(star)
      game.walkTo(star)
      while (game.path.length && !game.taken[i]) game.update(1 / 60)
    }
    follow(game, [level9.goal])
    assert.ok(game.phase === 'lost' || game.stars < 3, `${order.map((star) => level9.stars.indexOf(star))} deja ${game.battery}`)
  }
})

test('el huevo se proyecta bien', () => {
  const { surface } = level9
  for (const { point, normal } of meshSurface(surface, 0.15).vertices) {
    for (const height of [-0.1, 0.2, 0.4]) {
      const on = surface.project(point.clone().addScaledVector(normal, height))
      assert.ok(on.point.distanceTo(point) < 1e-6)
      assert.ok(on.normal.distanceTo(normal) < 1e-6)
    }
  }
})

test('el dónut se proyecta bien, y el glaseado solo cubre la mitad de arriba', () => {
  for (const { point, normal } of meshSurface(donut, 0.15).vertices) {
    for (const height of [-0.1, 0.2, 0.4]) {
      const on = donut.project(point.clone().addScaledVector(normal, height))
      assert.ok(on.point.distanceTo(point) < 1e-6)
      assert.ok(on.normal.distanceTo(normal) < 1e-6)
    }
  }
  for (const heading of [0, 100, 200, 300]) {
    for (const around of [2, 90, 178]) assert.ok(onBelt(level10.belt!, donut.at(heading, around)))
    for (const around of [-4, 184, 270]) assert.ok(!onBelt(level10.belt!, donut.at(heading, around)))
  }
})

test('en el dónut, la estrella del agujero no se coge sin ponerse al alcance del rayo', () => {
  const bare = new Game(level10).beam!
  const atRisk = (p: Vector3) => {
    const { point, normal } = donut.project(p)
    return bare.touches(point.addScaledVector(normal, 0.39), 0.27)
  }
  // Se mira toda la zona que la rodea, no solo los caminos rectos.
  for (let heading = 165; heading <= 265; heading += 2) {
    for (let around = 120; around <= 240; around += 2) {
      const start = donut.at(heading, around)
      const game = new Game({ ...level10, start, beam: { ...level10.beam!, others: undefined } })
      game.beam!.rest()
      game.walkTo(start)
      game.update(1 / 60)
      if (game.taken[2]) assert.ok(atRisk(start), `se coge a salvo desde ${heading}, ${around}`)
    }
  }
  // Y no basta con cogerla: hay que salir antes de que vuelva.
  const game = play(level10, rim, { drift: twoThirds }, lip, 'calm', inHole)
  assert.equal(game.stars, 3)
  assert.equal(game.phase, 'playing')
  for (let i = 0; i < 60 * BEAM_OFF; i++) game.update(1 / 60)
  assert.equal(game.phase, 'shocked')
})

test('en el dónut, andarlo todo no da las tres estrellas aunque se apure cada recogida', () => {
  for (const order of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
    const game = new Game({ ...level10, beam: undefined })
    for (const i of order) {
      game.walkTo(level10.stars[i])
      while (game.path.length && !game.taken[i]) game.update(1 / 60)
    }
    follow(game, [level10.goal])
    assert.ok(game.phase === 'lost' || game.stars < 3, `${order} deja ${game.battery}`)
  }
})

test('en el dónut, bajarse de la cinta en la primera estrella no llega', () => {
  // Con las tres estrellas en la mano, se queda a un paso de la bandera.
  const early = play(level10, rim, { drift: third }, twoThirds, lip, 'calm', inHole, level10.goal)
  assert.equal(early.phase, 'lost')
  assert.equal(early.stars, 3)
  assert.ok(early.position.distanceTo(level10.goal) < 1.5)
})

test('en el dónut, la cinta lleva por el borde hasta sus dos estrellas, pero quedarse quieto no da nada', () => {
  const along = play(level10, rim, { drift: donut.at(250, 0) })
  assert.deepEqual(along.taken, [true, true, false])
  const still = new Game(level10)
  for (let i = 0; i < 60 * 45; i++) still.update(1 / 60)
  assert.equal(still.phase, 'playing')
  assert.equal(still.stars, 0)
  assert.equal(still.charge, 1)
})

test('el glaseado gira de una pieza: en el mismo tiempo se da la misma vuelta por dentro que por fuera', () => {
  const laps = [20, 90, 150].map((around) => {
    const game = new Game({ ...level10, start: donut.at(20, around), goal: donut.at(200, 270), stars: [], beam: undefined })
    for (let i = 0; i < 30; i++) game.update(1 / 60)
    const from = level10.belt!.lap(game.position)
    for (let i = 0; i < 300; i++) game.update(1 / 60)
    return level10.belt!.lap(game.position) - from
  })
  for (const lap of laps) assert.ok(Math.abs(lap - (BELT_SPEED * 5) / level10.belt!.length) < 1e-3)
})

test('en el dónut, las dos mitades del rayo se turnan y dan la misma calma', () => {
  const beam = new Beam(level10.beam!)
  const lit = [0, 0]
  for (let i = 0; i < 60 * BEAM_OFF * 2; i++) {
    const [one, two] = [beam.state(0), beam.state(1)]
    assert.notEqual(one.on, two.on)
    lit[0] += Number(one.on)
    lit[1] += Number(two.on)
    beam.update(1 / 60)
  }
  for (const frames of lit) assert.ok(Math.abs(frames / 60 - BEAM_OFF) < 0.05)
  // La recarga de emergencia apaga las dos.
  beam.rest()
  for (let time = 0; time < BEAM_OFF - 0.05; time += 1 / 60) {
    assert.ok(!beam.state(0).on && !beam.state(1).on)
    beam.update(1 / 60)
  }
})

test('en el dónut, solo destruye la mitad encendida', () => {
  // En el fondo del agujero, justo bajo cada mitad.
  const under = (heading: number) => {
    const game = new Game({ ...level10, start: donut.at(heading, 180), stars: [] })
    game.update(1 / 60)
    return game
  }
  assert.equal(under(215).phase, 'shocked')
  const other = under(35)
  assert.equal(other.phase, 'playing')
  for (let i = 0; i < 60 * BEAM_OFF; i++) other.update(1 / 60)
  assert.equal(other.phase, 'shocked')
})
