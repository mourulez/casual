import { Vector3 } from 'three'
import { signedDistance } from './surface.ts'
import type { Surface, SurfacePoint } from './surface.ts'

export interface SurfaceMesh {
  vertices: SurfacePoint[]
  /** Índices de cada cuadrilátero, en sentido antihorario visto desde fuera. */
  quads: [number, number, number, number][]
}

/** Puntos por lado de los bloques en que se reparte la rejilla. */
const BLOCK = 6
/** Margen para no saltarse un trozo de superficie donde la distancia es solo aproximada. */
const CAUTION = 1.6

/**
 * Cubre de cuadriláteros cualquier forma, también con entrantes («surface nets»): pone un vértice
 * en cada celda de una rejilla 3D que corta la superficie y une los de las celdas vecinas.
 *
 * `skim` se salta lo que queda lejos de la superficie: para formas grandes, si su distancia es de fiar.
 */
export function meshSurface(surface: Surface, cell: number, skim = false): SurfaceMesh {
  const size = surface.half.toArray().map((half) => Math.ceil((half * 2) / cell) + 3)
  const [sx, sy, sz] = size
  const stride = [1, sx, sx * sy]
  const corner = (x: number, y: number, z: number) =>
    new Vector3(x - (sx - 1) / 2, y - (sy - 1) / 2, z - (sz - 1) / 2).multiplyScalar(cell)

  const distance = new Float32Array(sx * sy * sz)
  // La rejilla va por bloques: si la superficie queda lejos del centro de uno, no hace falta mirar sus puntos.
  const middle = (BLOCK - 1) / 2
  const far = middle * Math.sqrt(3) * cell * CAUTION
  for (let bz = 0; bz < sz; bz += BLOCK) {
    for (let by = 0; by < sy; by += BLOCK) {
      for (let bx = 0; bx < sx; bx += BLOCK) {
        const around = signedDistance(surface, corner(bx + middle, by + middle, bz + middle))
        const skip = skim && Math.abs(around) > far
        for (let z = bz; z < Math.min(sz, bz + BLOCK); z++) {
          for (let y = by; y < Math.min(sy, by + BLOCK); y++) {
            for (let x = bx; x < Math.min(sx, bx + BLOCK); x++) {
              distance[x + y * stride[1] + z * stride[2]] = skip ? around : signedDistance(surface, corner(x, y, z))
            }
          }
        }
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
