import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Vector3 } from 'three'
import { Game } from '../src/game.ts'
import type { Level } from '../src/level.ts'
import { levels } from '../src/level.ts'
import { meshSurface } from '../src/mesh.ts'
import { PathFinder, pathLength } from '../src/path.ts'

const [level1, level2] = levels

function play(level: Level, ...targets: Vector3[]) {
  const game = new Game(level)
  for (const target of targets) {
    game.walkTo(target)
    for (let i = 0; i < 3000 && game.path.length; i++) game.update(1 / 60)
  }
  return game
}

const [right, back, left] = level1.lights

levels.forEach((level, index) => {
  const name = `nivel ${index + 1}`

  test(`${name}: el camino queda sobre la superficie y rodea la forma`, () => {
    const path = new PathFinder(level.surface).find(level.start, level.goal)
    for (const p of path) assert.ok(p.distanceTo(level.surface.project(p).point) < 1e-6)
    assert.ok(pathLength(path) > level.start.distanceTo(level.goal) * 1.15)
  })

  test(`${name}: la malla es cerrada y mira hacia fuera`, () => {
    const { vertices, quads } = meshSurface(level.surface, 0.15)
    const sides = new Map<string, number>()
    for (const quad of quads) {
      const [a, b, c] = quad.map((i) => vertices[i])
      const facing = b.point.clone().sub(a.point).cross(c.point.clone().sub(a.point))
      assert.ok(facing.dot(a.normal) > 0)
      quad.forEach((from, i) => {
        const key = [from, quad[(i + 1) % 4]].sort((x, y) => x - y).join()
        sides.set(key, (sides.get(key) ?? 0) + 1)
      })
    }
    assert.ok([...sides.values()].every((count) => count === 2))
  })

  test(`${name}: ir directo a la estrella gana sin luces`, () => {
    const game = play(level, level.goal)
    assert.equal(game.phase, 'won')
    assert.equal(game.stars, 0)
  })

  test(`${name}: hay una ruta que consigue las tres estrellas`, () => {
    const game = play(level, ...level.lights, level.goal)
    assert.equal(game.phase, 'won')
    assert.equal(game.stars, 3)
  })
})

test('un mal orden agota la batería', () => {
  assert.equal(play(level1, left, right, back, level1.goal).phase, 'lost')
  const [front, under, side] = level2.lights
  assert.equal(play(level2, front, side, under, level2.goal).phase, 'lost')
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

test('la batería solo baja al caminar y reiniciar la rellena', () => {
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
