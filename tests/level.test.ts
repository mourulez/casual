import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Vector3 } from 'three'
import { Game } from '../src/game.ts'
import { levels } from '../src/level.ts'
import { meshSurface } from '../src/mesh.ts'
import { TOTAL_LEVELS } from '../src/progress.ts'
import { Sphere } from '../src/surface.ts'
import { MESH_CELL } from '../src/world.ts'
import { goTo, run } from './play.ts'

// Mientras los niveles compartan forma basta con mirarla una vez. El nivel 1, que no se cruza andando, tiene sus pruebas en ocean.test.ts.
const distinct = [...new Set(levels)].filter(({ relief }) => !relief)

test('hay tantos niveles como casillas, todos con tres estrellas', () => {
  assert.equal(levels.length, TOTAL_LEVELS)
  for (const { stars } of levels) assert.equal(stars.length, 3)
})

for (const level of distinct) {
  const name = `nivel ${levels.indexOf(level) + 1}`

  test(`${name}: la malla es cerrada y mira hacia fuera`, () => {
    const { vertices, quads } = meshSurface(level.surface, MESH_CELL)
    const edges = new Set<string>()
    for (const quad of quads) {
      quad.forEach((a, i) => {
        const edge = `${a} ${quad[(i + 1) % 4]}`
        assert.ok(!edges.has(edge))
        edges.add(edge)
      })
      const [a, b, c] = quad.map((i) => vertices[i])
      const out = b.point.clone().sub(a.point).cross(c.point.clone().sub(a.point))
      assert.ok(out.dot(a.normal) > 0)
    }
    for (const edge of edges) assert.ok(edges.has(edge.split(' ').reverse().join(' ')))
  })

  test(`${name}: al empezar no se coge nada y todo está separado`, () => {
    const game = new Game(level)
    run(game, 0.5)
    assert.equal(game.stars, 0)
    assert.equal(game.phase, 'playing')
    const spots = [level.start, level.goal, ...level.stars]
    spots.forEach((a, i) => {
      assert.ok(a.distanceTo(level.surface.project(a).point) < 1e-6)
      for (const b of spots.slice(i + 1)) assert.ok(a.distanceTo(b) > 1.5)
    })
  })

  test(`${name}: andando se cogen las tres estrellas y se gana al llegar a la bandera`, () => {
    const game = new Game(level)
    level.stars.forEach((star, i) => {
      goTo(game, star, () => game.taken[i])
      assert.equal(game.stars, i + 1)
    })
    assert.equal(game.phase, 'playing')
    goTo(game, level.goal, () => game.phase === 'won')
    assert.equal(game.phase, 'won')
    run(game, 1)
    assert.ok(game.centered)
    game.reset()
    assert.equal(game.phase, 'playing')
    assert.equal(game.stars, 0)
    assert.ok(game.position.distanceTo(level.start) < 1e-6)
  })
}

test('la esfera se proyecta bien, también desde su centro', () => {
  const sphere = new Sphere(2)
  assert.ok(sphere.project(new Vector3(0, 0, 5)).point.distanceTo(new Vector3(0, 0, 2)) < 1e-9)
  assert.ok(Math.abs(sphere.project(new Vector3()).point.length() - 2) < 1e-9)
  assert.equal(sphere.distance(new Vector3(0, 1, 0)), -1)
})
