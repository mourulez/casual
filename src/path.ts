import { Vector3 } from 'three'
import { meshSurface } from './mesh.ts'
import type { Surface } from './surface.ts'

const CELL = 0.21

/** Busca el camino más corto sobre la superficie: Dijkstra en una malla y después se tensa como un hilo. */
export class PathFinder {
  private readonly surface: Surface
  private readonly nodes: Vector3[]
  private readonly edges: { to: number; cost: number }[][]

  constructor(surface: Surface) {
    this.surface = surface
    const { vertices, quads } = meshSurface(surface, CELL)
    this.nodes = vertices.map((v) => v.point)
    const near = vertices.map(() => new Set<number>())
    for (const quad of quads) {
      for (const a of quad) for (const b of quad) if (a !== b) near[a].add(b)
    }
    // También se une cada nodo con los vecinos de sus vecinos: más direcciones, menos error.
    this.edges = near.map((ring, a) => {
      const reach = new Set(ring)
      for (const b of ring) for (const c of near[b]) if (c !== a) reach.add(c)
      return [...reach].map((to) => ({ to, cost: this.nodes[a].distanceTo(this.nodes[to]) }))
    })
  }

  find(from: Vector3, to: Vector3): Vector3[] {
    if (from.distanceTo(to) < 0.3) return [from.clone(), to.clone()]
    const route = this.dijkstra(this.nearest(from), this.nearest(to))
    // Se sustituyen los extremos para no retroceder hasta el nodo más cercano.
    let path = [from, ...route.slice(1, -1), to].map((p) => p.clone())
    for (const count of [12, 24, 48]) {
      path = resample(path, count)
      this.tighten(path, count * 25)
    }
    return path
  }

  private tighten(path: Vector3[], iterations: number) {
    for (let k = 0; k < iterations; k++) {
      for (let i = 1; i < path.length - 1; i++) {
        path[i] = this.surface.project(path[i - 1].clone().add(path[i + 1]).multiplyScalar(0.5)).point
      }
    }
  }

  private nearest(p: Vector3): number {
    let best = 0
    this.nodes.forEach((n, i) => {
      if (n.distanceToSquared(p) < this.nodes[best].distanceToSquared(p)) best = i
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
