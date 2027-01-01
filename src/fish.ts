import { BufferGeometry, Color, Float32BufferAttribute, InstancedBufferAttribute, InstancedMesh, MathUtils, Matrix4, MeshStandardMaterial, Vector3 } from 'three'
import type { Relief } from './relief.ts'

const COUNT = 22
const COLORS = ['#ff8a3d', '#ffc93d', '#ff7d92', '#fff1dc']
/** Lo cerca que se ponen de la orilla, y lo que miran por delante para no llegar a ella. */
const SHALLOWS = 0.65
const AHEAD = 0.35
/** Hondura a la que nadan: siempre sobre el fondo. */
const DEEP = { least: 0.1, most: 0.2 }
const CRUISE = 0.22
/** De vez en cuando pegan un acelerón. */
const DART = 0.9

interface Fish {
  /** Dirección desde el centro del planeta, y hacia dónde nada. */
  at: Vector3
  heading: Vector3
  size: number
  speed: number
  /** Lo que gira, hacia dónde quiere girar y cuándo cambia de idea. */
  turn: number
  wish: number
  patience: number
  time: number
  /** Movimiento de la cola acumulado: nada más deprisa si va más deprisa. */
  stroke: number
}

/** Peces pequeños que nadan a su aire dentro del agua. Son solo un adorno: las reglas no saben que existen. */
export class School {
  readonly mesh: InstancedMesh<BufferGeometry, MeshStandardMaterial>
  private readonly relief: Relief
  private readonly fish: Fish[] = []
  private readonly strokes = new Float32Array(COUNT)

  constructor(relief: Relief) {
    this.relief = relief
    const material = new MeshStandardMaterial({ roughness: 0.6, vertexColors: true })
    // Más claros de la cuenta: el agua que tienen encima los apaga.
    material.color.setScalar(1.8)
    material.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float stroke;')
        // El cuerpo ondula, más cuanto más cerca de la cola.
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          float back = 0.5 - position.z;
          transformed.x += sin(stroke - back * 3.5) * 0.17 * back * back;`)
    }
    this.mesh = new InstancedMesh(fishGeometry(), material, COUNT)
    this.mesh.frustumCulled = false
    for (let i = 0; i < COUNT; i++) {
      const at = new Vector3()
      do at.randomDirection()
      while (relief.shore(at) > -SHALLOWS - AHEAD)
      this.fish.push({
        at, heading: new Vector3().randomDirection().projectOnPlane(at).normalize(), size: MathUtils.randFloat(0.19, 0.29),
        speed: CRUISE, turn: 0, wish: 0, patience: 0, time: Math.random() * 99, stroke: 0,
      })
      this.mesh.setColorAt(i, new Color(COLORS[i % COLORS.length]))
    }
    this.mesh.geometry.setAttribute('stroke', new InstancedBufferAttribute(this.strokes, 1))
    this.update(0)
  }

  update(dt: number) {
    const { sea } = this.relief.planet
    this.fish.forEach((fish, i) => {
      this.swim(fish, dt)
      const { at, heading, size, time } = fish
      const depth = MathUtils.lerp(DEEP.least, DEEP.most, 0.5 + 0.5 * Math.sin(time * 0.37))
      const place = new Matrix4().makeBasis(at.clone().cross(heading), at, heading).scale(new Vector3().setScalar(size))
      this.mesh.setMatrixAt(i, place.setPosition(at.clone().multiplyScalar(sea - depth)))
      this.strokes[i] = fish.stroke
    })
    this.mesh.instanceMatrix.needsUpdate = true
    this.mesh.geometry.attributes.stroke.needsUpdate = true
  }

  private swim(fish: Fish, dt: number) {
    const { at, heading } = fish
    const { planet: { sea } } = this.relief
    fish.time += dt
    fish.patience -= dt
    if (fish.patience < 0) {
      fish.patience = MathUtils.randFloat(0.6, 3)
      fish.wish = MathUtils.randFloatSpread(2.4)
      if (Math.random() < 0.18) fish.speed = DART
    }
    fish.speed += (CRUISE - fish.speed) * (1 - Math.exp(-1.6 * dt))
    // Si delante hay poco fondo, gira hacia el lado en el que hay más.
    const look = (side: number) => this.relief.shore(at.clone().addScaledVector(heading.clone().applyAxisAngle(at, side), AHEAD / sea).normalize())
    let wish = fish.wish
    if (look(0) > -SHALLOWS) wish = look(0.7) < look(-0.7) ? 4 : -4
    fish.turn += (wish - fish.turn) * (1 - Math.exp(-5 * dt))
    heading.applyAxisAngle(at, fish.turn * dt)
    at.addScaledVector(heading, (fish.speed * dt) / sea).normalize()
    heading.projectOnPlane(at).normalize()
    fish.stroke = (fish.stroke + dt * (5 + fish.speed * 22)) % (Math.PI * 2)
  }
}

/** Un pez de una unidad de largo que mira hacia +z: cuerpo de huso, algo aplastado, cola y aleta. Los ojos, oscuros. */
function fishGeometry(): BufferGeometry {
  const points: number[] = []
  const shades: number[] = []
  const add = (shade: number, ...corners: Vector3[]) => {
    for (const { x, y, z } of corners) points.push(x, y, z)
    for (let i = 0; i < corners.length; i++) shades.push(shade, shade, shade)
  }
  const SIDES = 8
  // Lo ancho del cuerpo de la nariz a la cola.
  const spine = [[0.5, 0], [0.42, 0.1], [0.25, 0.17], [0.02, 0.17], [-0.18, 0.09], [-0.28, 0.035]]
  const ring = ([z, radius]: number[], i: number) => {
    const angle = (i / SIDES) * Math.PI * 2
    return new Vector3(Math.sin(angle) * radius * 0.75, Math.cos(angle) * radius, z)
  }
  for (let s = 0; s < spine.length - 1; s++) {
    for (let i = 0; i < SIDES; i++) {
      const [a, b] = [ring(spine[s], i), ring(spine[s], i + 1)]
      const [c, d] = [ring(spine[s + 1], i), ring(spine[s + 1], i + 1)]
      add(1, a, d, b)
      add(1, a, c, d)
    }
  }
  // Vistas desde arriba, unas aletas de canto no se verían: la cola va un poco tumbada, con las dos caras.
  const fin = (shade: number, a: Vector3, b: Vector3, c: Vector3) => {
    add(shade, a, b, c)
    add(shade, a, c, b)
  }
  const root = new Vector3(0, 0, -0.22)
  for (const side of [1, -1]) {
    fin(0.85, root, new Vector3(0.15 * side, 0.12, -0.5), new Vector3(0, 0, -0.38))
    fin(0.85, new Vector3(0.1 * side, 0, 0.2), new Vector3(0.27 * side, -0.02, 0.02), new Vector3(0.1 * side, 0, 0.04))
    const eye = new Vector3(0.085 * side, 0.1, 0.36)
    fin(0.06, eye, eye.clone().add(new Vector3(0.03 * side, -0.01, -0.07)), eye.clone().add(new Vector3(-0.03 * side, 0.045, -0.06)))
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(points, 3))
  geometry.setAttribute('color', new Float32BufferAttribute(shades, 3))
  geometry.computeVertexNormals()
  return geometry
}
