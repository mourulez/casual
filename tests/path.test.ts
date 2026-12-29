import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Vector3 } from 'three'
import { canvases } from '../src/canvas.ts'
import { levels } from '../src/level.ts'
import { PathFinder } from '../src/path.ts'
import { signedDistance } from '../src/surface.ts'

/** El robot no arranca hasta tener el camino, y un móvil tarda bastante más que un ordenador. */
const MAX_PROJECTIONS = 25_000

test('el camino se calcula con pocas cuentas y va siempre pegado a la forma', () => {
  ;[...levels, ...canvases].forEach(({ surface, start, goal, stars, beam }, index) => {
    const finder = new PathFinder(surface, beam?.posts)
    const project = surface.project.bind(surface)
    let count = 0
    surface.project = (p: Vector3) => {
      count++
      return project(p)
    }
    // Una estrella puede flotar: se usa el punto de la forma que tiene debajo.
    for (const target of [goal, ...stars].map((p) => project(p).point)) {
      count = 0
      const path = finder.find(start, target)
      assert.ok(count < MAX_PROJECTIONS, `nivel ${index + 1}: ${count} proyecciones`)
      // En medio de cada tramo: si se separa, el camino salta por el aire a otra parte de la forma.
      path.slice(1).forEach((p, i) => {
        const gap = signedDistance(surface, p.clone().lerp(path[i], 0.5))
        assert.ok(gap < 0.1, `nivel ${index + 1}: el camino se separa ${gap}`)
      })
    }
    surface.project = project
  })
})
