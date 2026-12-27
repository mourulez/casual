import { Vector3 } from 'three'
import type { Surface, SurfacePoint } from './surface.ts'

export interface SurfaceMesh {
  vertices: SurfacePoint[]
  /** Índices de cada cuadrilátero, en sentido antihorario visto desde fuera. */
  quads: [number, number, number, number][]
}

/**
 * Cubre de cuadriláteros cualquier forma, también con entrantes («surface nets»): pone un vértice
 * en cada celda de una rejilla 3D que corta la superficie y une los de las celdas vecinas.
 */
export function meshSurface(surface: Surface, cell: number): SurfaceMesh {
  const size = surface.half.toArray().map((half) => Math.ceil((half * 2) / cell) + 3)
  const [sx, sy, sz] = size
  const stride = [1, sx, sx * sy]
  const corner = (x: number, y: number, z: number) =>
    new Vector3(x - (sx - 1) / 2, y - (sy - 1) / 2, z - (sz - 1) / 2).multiplyScalar(cell)

  const distance = new Float32Array(sx * sy * sz)
  for (let z = 0, i = 0; z < sz; z++) {
    for (let y = 0; y < sy; y++) {
      for (let x = 0; x < sx; x++, i++) {
        const p = corner(x, y, z)
        const { point, normal } = surface.project(p)
        distance[i] = p.sub(point).dot(normal)
      }
    }
  }

  const vertices: SurfacePoint[] = []
  const quads: SurfaceMesh['quads'] = []
  const ids = new Int32Array(distance.length).fill(-1)
  const vertexAt = (index: number) => {
    if (ids[index] >= 0) return ids[index]
    const x = index % sx
    const y = Math.floor(index / sx) % sy
    const z = Math.floor(index / stride[2])
    // Media de los puntos donde la superficie corta las doce aristas de la celda.
    const sum = new Vector3()
    let crossings = 0
    for (let axis = 0; axis < 3; axis++) {
      const [u, v] = [(axis + 1) % 3, (axis + 2) % 3]
      for (let k = 0; k < 4; k++) {
        const grid = [x, y, z]
        grid[u] += k & 1
        grid[v] += k >> 1
        const i = grid[0] + grid[1] * stride[1] + grid[2] * stride[2]
        const a = distance[i]
        const b = distance[i + stride[axis]]
        if (a < 0 === b < 0) continue
        grid[axis] += a / (a - b)
        sum.add(corner(grid[0], grid[1], grid[2]))
        crossings++
      }
    }
    ids[index] = vertices.length
    vertices.push(surface.project(sum.divideScalar(crossings)))
    return ids[index]
  }

  for (let z = 1; z < sz - 1; z++) {
    for (let y = 1; y < sy - 1; y++) {
      for (let x = 1; x < sx - 1; x++) {
        const i = x + y * stride[1] + z * stride[2]
        for (let axis = 0; axis < 3; axis++) {
          const inside = distance[i] < 0
          if (inside === distance[i + stride[axis]] < 0) continue
          const u = stride[(axis + 1) % 3]
          const v = stride[(axis + 2) % 3]
          const around = [i - u - v, i - v, i, i - u].map(vertexAt)
          quads.push((inside ? around : around.reverse()) as SurfaceMesh['quads'][number])
        }
      }
    }
  }
  return { vertices, quads }
}
