import { Vector3 } from 'three'
import { meshSurface } from './mesh.ts'
import { signedDistance } from './surface.ts'
import type { Surface } from './surface.ts'

const CELL = 0.21
/** Al rodear una arista, los tramos rectos del camino se hunden un poco; más que esto es atravesar una pared. */
const MAX_DEPTH = 0.12
/** Lo que el centro del robot se aparta de un obstáculo clavado en la forma. */
export const OBSTACLE_GAP = 0.5

/** Busca el camino más corto sobre la superficie: Dijkstra en una malla y después se tensa como un hilo. */
export class PathFinder {
  private readonly surface: Surface
  private readonly nodes: Vector3[]
  private readonly obstacles: Vector3[]
  private readonly edges: { to: number; cost: number }[][]

  /** `obstacles`: puntos de la superficie que hay que rodear. */
  constructor(surface: Surface, obstacles: Vector3[] = []) {
    this.surface = surface
    this.obstacles = obstacles
    const { vertices, quads } = meshSurface(surface, CELL)
    this.nodes = vertices.map((v) => v.point)
    const near = vertices.map(() => new Set<number>())
    for (const quad of quads) {
      for (const a of quad) for (const b of quad) if (a !== b) near[a].add(b)
    }
    // También se une cada nodo con los vecinos de sus vecinos: más direcciones, menos error.
    const blocked = this.nodes.map((node) => obstacles.some((at) => at.distanceTo(node) < OBSTACLE_GAP))
    this.edges = near.map((ring, a) => {
      if (blocked[a]) return []
      const reach = new Set(ring)
      for (const b of ring) for (const c of near[b]) if (c !== a) reach.add(c)
      return [...reach].filter((to) => !blocked[to]).map((to) => ({ to, cost: this.nodes[a].distanceTo(this.nodes[to]) }))
    })
  }

  /** Nada si no se puede llegar, como a una pieza suelta de la forma. */
  find(from: Vector3, target: Vector3): Vector3[] {
    const to = this.obstacles.length ? this.settle(target) : target
    if (from.distanceTo(to) < 0.3) return [from.clone(), to.clone()]
    const route = this.dijkstra(this.nearest(from), this.nearest(to))
    if (!route.length) return []
    // Se sustituyen los extremos para no retroceder hasta el nodo más cercano.
    const rough = [from, ...route.slice(1, -1), to].map((p) => p.clone())
    // Empezar con pocos puntos es más rápido, pero en una pared fina el hilo puede acabar atravesándola.
    for (const counts of [[12, 24, 48], [24, 48], [48, 48]]) {
      let path = rough
      for (const count of counts) {
        path = resample(path, count)
        this.tighten(path, count * 25)
      }
      if (!this.crossesWall(path)) return path
    }
    return resample(rough, 48).map((p) => this.settle(p))
  }

  /** Lleva un punto a la superficie, fuera de los obstáculos. */
  private settle(p: Vector3): Vector3 {
    let { point } = this.surface.project(p)
    for (const at of this.obstacles) {
      // Al volver a la superficie se acerca un poco: se repite hasta que queda fuera.
      for (let i = 0; i < 4 && point.distanceTo(at) < OBSTACLE_GAP - 1e-3; i++) {
        const away = point.clone().sub(at)
        if (away.lengthSq() < 1e-9) away.set(0, 1, 0)
        point = this.surface.project(away.setLength(OBSTACLE_GAP).add(at)).point
      }
    }
    return point
  }

  /** Si algún tramo pasa por dentro de la forma en vez de ir por su superficie. */
  private crossesWall(path: Vector3[]): boolean {
    return path.some((p, i) => {
      if (!i) return false
      return [0.25, 0.5, 0.75].some((t) => signedDistance(this.surface, path[i - 1].clone().lerp(p, t)) < -MAX_DEPTH)
    })
  }

  private tighten(path: Vector3[], iterations: number) {
    for (let k = 0; k < iterations; k++) {
      for (let i = 1; i < path.length - 1; i++) {
        path[i] = this.settle(path[i - 1].clone().add(path[i + 1]).multiplyScalar(0.5))
      }
    }
  }

  private nearest(p: Vector3): number {
    let best = this.edges.findIndex((edges) => edges.length)
    this.nodes.forEach((n, i) => {
      if (this.edges[i].length && n.distanceToSquared(p) < this.nodes[best].distanceToSquared(p)) best = i
    })
    return best
  }

  private dijkstra(start: number, goal: number): Vector3[] {
    const cost = new Array<number>(this.nodes.length).fill(Infinity)
    const previous = new Array<number>(this.nodes.length).fill(-1)
    const open = new Set([start])
    cost[start] = 0
    while (open.size) {
      let current = -1
      for (const i of open) if (current < 0 || cost[i] < cost[current]) current = i
      if (current === goal) break
      open.delete(current)
      for (const { to, cost: step } of this.edges[current]) {
        if (cost[current] + step >= cost[to]) continue
        cost[to] = cost[current] + step
        previous[to] = current
        open.add(to)
      }
    }
    if (cost[goal] === Infinity) return []
    const route: Vector3[] = []
    for (let i = goal; i >= 0; i = previous[i]) route.unshift(this.nodes[i])
    return route
  }
}

export function pathLength(path: Vector3[]): number {
  let total = 0
  for (let i = 1; i < path.length; i++) total += path[i].distanceTo(path[i - 1])
  return total
}

/** Punto a cierta distancia del inicio del camino. */
export function pointAlong(path: Vector3[], distance: number): Vector3 {
  let left = distance
  for (let i = 1; i < path.length; i++) {
    const step = path[i].distanceTo(path[i - 1])
    if (left <= step && step > 0) return path[i - 1].clone().lerp(path[i], left / step)
    left -= step
  }
  return path[path.length - 1].clone()
}

function resample(path: Vector3[], count: number): Vector3[] {
  const total = pathLength(path)
  return Array.from({ length: count + 1 }, (_, i) => pointAlong(path, (total * i) / count))
}
