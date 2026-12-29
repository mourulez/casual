import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Vector3 } from 'three'
import { canvases } from '../src/canvas.ts'
import { Game } from '../src/game.ts'
import { levels } from '../src/level.ts'
import { meshSurface } from '../src/mesh.ts'
import { colorOf, TOTAL_LEVELS } from '../src/progress.ts'
import { BODY_CLEARANCE, BODY_HEIGHT } from '../src/robot.ts'
import { keepClear, signedDistance } from '../src/surface.ts'
import { MESH_CELL } from '../src/world.ts'

test('las figuras caben en el listado y cada cinco niveles cambia el color', () => {
  assert.ok(levels.length + canvases.length <= TOTAL_LEVELS)
  const colors = Array.from({ length: TOTAL_LEVELS }, (_, i) => colorOf(i))
  assert.equal(new Set(colors).size, 10)
  colors.forEach((color, i) => assert.equal(color, colors[i - (i % 5)]))
})

const saturn = canvases[10]

test('tocar el planeta de Saturno no mueve al robot ni le cambia el rumbo', () => {
  const game = new Game(saturn)
  const planet = saturn.surface.project(new Vector3(0, 0.9, 0.5)).point
  game.walkTo(planet)
  assert.equal(game.path.length, 0)
  game.walkTo(saturn.stars[0])
  const { path } = game
  game.walkTo(planet)
  assert.equal(game.path, path)
})

canvases.forEach((level, index) => {
  const name = `figura ${levels.length + index + 1}`
  const { surface, start, goal, stars } = level

  test(`${name}: se alcanza entera, es cerrada, y cabe en su caja`, () => {
    const { vertices, quads } = meshSurface(surface, MESH_CELL)
    const next = new Map<number, number[]>()
    const sides = new Map<string, number>()
    for (const quad of quads) {
      quad.forEach((from, i) => {
        const to = quad[(i + 1) % 4]
        next.set(from, [...(next.get(from) ?? []), to])
        const key = [from, to].sort((a, b) => a - b).join()
        sides.set(key, (sides.get(key) ?? 0) + (from < to ? 1 : -1))
      })
    }
    assert.ok([...sides.values()].every((balance) => balance === 0))
    // Todo lo que hay que alcanzar está en la misma pieza. Solo el planeta de Saturno queda suelto.
    const nearest = (spot: Vector3) => vertices.reduce((best, v, i) => (v.point.distanceTo(spot) < vertices[best].point.distanceTo(spot) ? i : best), 0)
    const seen = new Set([nearest(start)])
    for (const at of seen) for (const to of next.get(at)!) seen.add(to)
    for (const spot of [goal, ...stars]) assert.ok(seen.has(nearest(spot)))
    if (level !== saturn) assert.equal(seen.size, vertices.length)
    for (const { point } of vertices) {
      for (const axis of ['x', 'y', 'z'] as const) assert.ok(Math.abs(point[axis]) < surface.half[axis])
      assert.ok(Math.abs(signedDistance(surface, point)) < 1e-6)
    }
    // Sitio para el cuerpo del robot en cualquier punto de la figura, sin apartarse tanto que las patas no lleguen.
    const points = vertices.map((v) => v.point)
    vertices.filter((_, i) => i % 40 === 0).forEach(({ point, normal }) => {
      const body = point.clone().addScaledVector(normal, BODY_HEIGHT)
      keepClear(surface, body, BODY_CLEARANCE)
      assert.ok(points.every((p) => p.distanceTo(body) > 0.28), `sin sitio en ${point.toArray()}`)
      assert.ok(body.distanceTo(point) < 0.7, `demasiado lejos de ${point.toArray()}`)
    })
  })

  test(`${name}: la bandera y las estrellas quedan sobre la superficie y separadas`, () => {
    const spots = [start, goal, ...stars]
    spots.forEach((spot, i) => {
      assert.ok(Math.abs(signedDistance(surface, spot)) < 1e-6)
      for (const other of spots.slice(i + 1)) assert.ok(spot.distanceTo(other) > 1)
    })
    // El círculo de la bandera no se dobla por un canto.
    const { normal } = surface.project(goal)
    const side = new Vector3(normal.y, normal.z, normal.x).cross(normal).normalize()
    for (let i = 0; i < 12; i++) {
      const around = goal.clone().addScaledVector(side.clone().applyAxisAngle(normal, (i * Math.PI) / 6), 0.35)
      assert.ok(Math.abs(signedDistance(surface, around)) < 0.2, `bandera en un canto (${i})`)
    }
  })

  test(`${name}: se cogen las tres estrellas y después la bandera`, () => {
    const game = new Game(level)
    for (const stop of [...stars, goal]) {
      assert.equal(game.phase, 'playing')
      game.walkTo(stop)
      for (let i = 0; i < 3000 && game.path.length; i++) game.update(1 / 60)
    }
    assert.equal(game.phase, 'won')
    assert.equal(game.stars, 3)
    assert.ok(game.charge > 0.9)
  })
})
