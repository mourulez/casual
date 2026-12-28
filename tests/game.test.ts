import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Vector3 } from 'three'
import { Game } from '../src/game.ts'
import type { Level } from '../src/level.ts'
import { levels } from '../src/level.ts'
import { meshSurface } from '../src/mesh.ts'
import { PathFinder, pathLength } from '../src/path.ts'
import { Moebius, TunnelDrop } from '../src/surface.ts'
import { MESH_CELL } from '../src/world.ts'

const [level1, level2, level3, level4] = levels
const ribbon = level3.surface as Moebius
const drop = level4.surface as TunnelDrop

function play(level: Level, ...targets: Vector3[]) {
  const game = new Game(level)
  for (const target of targets) {
    game.walkTo(target)
    for (let i = 0; i < 3000 && game.path.length; i++) game.update(1 / 60)
  }
  return game
}

const [right, back, left] = level1.stars

/** En la escalera, la boca del pasillo que sube por la espalda y un lateral para rodearla. */
const stair = (x: number, y: number, z: number) => level2.surface.project(new Vector3(x, y, z)).point
const mouth = stair(0, -1.35, -1.3)
const flank = stair(1.3, 0, -0.9)
const [front, under, spine] = level2.stars

/** En la cinta hay que ir por etapas: el camino directo atajaría por un lateral. */
const around = (...turns: number[]) => turns.map((turn) => ribbon.at(turn))
const [behind, below, beyond] = level3.stars
const [lure, hidden, bottom] = level4.stars
const routes = [
  { direct: [level1.goal], perfect: [...level1.stars, level1.goal] },
  { direct: [level2.goal], perfect: [front, under, mouth, spine, mouth, flank, level2.goal] },
  {
    direct: [...around(0.25, 0.5, 0.75), level3.goal],
    perfect: [behind, ...around(0.1), below, ...around(0.55), beyond, level3.goal],
  },
  { direct: [level4.goal], perfect: [bottom, hidden, lure, level4.goal] },
]

levels.forEach((level, index) => {
  const name = `nivel ${index + 1}`

  test(`${name}: el camino queda sobre la superficie y rodea la forma`, () => {
    const path = new PathFinder(level.surface).find(level.start, level.goal)
    for (const p of path) assert.ok(p.distanceTo(level.surface.project(p).point) < 1e-6)
    assert.ok(pathLength(path) > level.start.distanceTo(level.goal) * 1.15)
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

  test(`${name}: hay una ruta que consigue las tres estrellas`, () => {
    const game = play(level, ...routes[index].perfect)
    assert.equal(game.phase, 'won')
    assert.equal(game.stars, 3)
  })
})

test('un mal orden no consigue las tres estrellas', () => {
  // De izquierda a derecha se pasa por la bandera antes de tener todas las estrellas.
  assert.ok(play(level1, left, right, back, level1.goal).stars < 3)
  assert.equal(play(level2, mouth, spine, mouth, front, level2.goal).phase, 'lost')
  const wrongWay = play(level3, ...around(0.2), below, ...around(0.1), behind, ...around(0.1, 0.35, 0.55), beyond, level3.goal)
  assert.equal(wrongWay.phase, 'lost')
  // En la gota solo sale a cuenta un orden de los seis.
  for (const order of [[lure, hidden, bottom], [lure, bottom, hidden], [hidden, lure, bottom], [hidden, bottom, lure], [bottom, lure, hidden]]) {
    const game = play(level4, ...order, level4.goal)
    assert.ok(game.phase === 'lost' || game.stars < 3)
  }
})

test('basta con acercarse a las estrellas y a la bandera', () => {
  const beside = (level: Level, p: Vector3, x: number) => level.surface.project(p.clone().add(new Vector3(x, 0, 0))).point
  assert.equal(play(level1, beside(level1, level1.goal, 0.55)).phase, 'won')
  // El camino de la estrella derecha a la izquierda pasa junto a la bandera: también cuenta.
  assert.equal(play(level1, right, left).phase, 'won')
  const passing = new Game(level3)
  passing.walkTo(ribbon.at(-0.2))
  while (passing.path.length) passing.update(1 / 60)
  assert.equal(passing.taken[0], true)
})

test('nada se recoge a través del grosor de la cinta', () => {
  const game = new Game(level3)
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
  const { surface } = level2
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
  const reach = (light: Vector3) => pathLength(new PathFinder(drop).find(level4.start, light))
  assert.ok(reach(lure) < reach(hidden) && reach(lure) < reach(bottom))
  // De la boca derecha a la izquierda, el camino más corto va por dentro.
  const game = play(level4, drop.project(new Vector3(2, 0.3, 0)).point)
  game.walkTo(drop.project(new Vector3(-2, -1.9, 0)).point)
  assert.ok(game.path.some((p) => drop.isInside(p)))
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
  const game = play(level2, mouth, spine)
  assert.equal(game.phase, 'playing')
  assert.equal(game.taken[2], true)
  for (const exit of [level2.goal, flank, stair(-1.3, 0, -0.9)]) {
    assert.equal(play(level2, mouth, spine, exit).phase, 'dead')
  }
  assert.equal(play(level2, mouth, spine, mouth).phase, 'playing')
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
  const spent = level1.battery - game.battery
  assert.ok(spent > 0 && game.charge > 0.99)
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

levels.forEach((level, index) => {
  test(`nivel ${index + 1}: explorar con calma deja batería para las tres estrellas`, () => {
    const game = new Game(level)
    for (let i = 0; i < 10; i++) game.turn(Math.PI * 2)
    for (const target of routes[index].perfect) {
      game.walkTo(target)
      while (game.path.length) game.update(1 / 60)
    }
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
