import {
  BufferGeometry, CapsuleGeometry, CircleGeometry, Color, ConeGeometry, ExtrudeGeometry, Float32BufferAttribute, Group, InstancedMesh, LatheGeometry,
  MathUtils, Matrix4, MeshBasicMaterial, MeshStandardMaterial, Object3D, Quaternion, Shape, SphereGeometry, TorusGeometry, Vector2, Vector3,
} from 'three'
import type { Material } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { CACTUS } from './cactus.ts'
import type { Bolt, Cactus } from './cactus.ts'
import { BOLT } from './game.ts'
import { basis, FOOT_RADIUS, KNEE_RADIUS, paintMaterial, SIZE, solveKnee, stretch } from './robot.ts'
import { signedDistance } from './surface.ts'
import type { Surface } from './surface.ts'

const Y = new Vector3(0, 1, 0)
/** Los mismos acabados que el robot, más el verde, la maceta y la flor. */
const PAINT = {
  green: { color: '#2fb583', roughness: 0.42 },
  deep: { color: '#1c8463', roughness: 0.5 },
  spine: { color: '#fff6ea', roughness: 0.35 },
  pot: { color: '#fff6ea', roughness: 0.35 },
  coral: { color: '#ff8f70', roughness: 0.4 },
  dark: { color: '#2b3350', roughness: 0.25 },
  glass: { color: '#0c1013', roughness: 0.18 },
  petal: { color: '#ff5f8a', roughness: 0.45 },
  heart: { color: '#ffd35c', roughness: 0.45 },
}
const EYES = '#ffb02e'

const POT = { height: 0.2, top: 0.185, bottom: 0.135 }
const TRUNK = { height: 0.43, radius: 0.135, ribs: 10 }
/** Las patas se mueven como las del robot, más pequeñas y con piezas más sencillas: hay muchas y se ven de lejos. Lo que levantan la maceta, y dónde quedan la cadera y el pie, desde el eje. */
const LEGS = { scale: 0.6, lift: 0.12, hip: 0.115, foot: 0.27 }
/** Lo que avanza con cada ciclo de pasos y lo que levanta el pie. */
const STRIDE = { length: 0.44, lift: 0.06 }
const SIDES = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([x, z]) => new Vector3(x, 0, z).normalize())
/** Al romperse, sus piezas saltan y desaparecen en este tiempo. */
const BREAK = { time: 0.85, out: 1.7, up: 2.3, gravity: 3.4 }
/** Lo que tarda un rayo en caer al suelo y, al recogerlo, en llegar al robot. */
const TOSS = 0.45
const GATHER = 0.3
/** Altura sobre los pies del robot a la que acaba. */
const CHEST = 0.5

type Kind = 'pot' | 'trunk' | 'arm' | 'flower' | 'eye' | 'foot' | 'knee' | 'thigh' | 'shin' | 'shade'

/** Los cactus robot y la energía que sueltan. Cada tipo de pieza se dibuja de una vez, por muchos cactus que haya. */
export class Garden {
  readonly object = new Group()
  private readonly surface: Surface
  private readonly parts: Record<Kind, InstancedMesh>
  private readonly bolts: InstancedMesh
  private readonly bend: { lean: number; speed: number }[]
  private time = 0

  constructor(surface: Surface, cacti: number) {
    this.surface = surface
    this.bend = Array.from({ length: cacti }, () => ({ lean: 0, speed: 0 }))
    const paint = paintMaterial()
    const many = (shape: BufferGeometry, material: Material, each = 1, count = cacti) => {
      const mesh = new InstancedMesh(shape, material, count * each)
      mesh.frustumCulled = false
      mesh.count = 0
      this.object.add(mesh)
      return mesh
    }
    this.parts = {
      pot: many(potShape(), paint),
      trunk: many(trunkShape(), paint),
      arm: many(armShape(), paint, 2),
      flower: many(flowerShape(), paint),
      eye: many(new CapsuleGeometry(0.017, 0.03, 4, 10).scale(1, 1, 0.45), new MeshBasicMaterial({ color: EYES }), 2),
      foot: many(footShape(), paint, 4),
      knee: many(painted(new SphereGeometry(KNEE_RADIUS * SIZE, 14, 10), 'dark'), paint, 4),
      thigh: many(boneShape(0.034, 0.066), paint, 4),
      shin: many(boneShape(0.064, 0.05), paint, 4),
      shade: many(shadeShape(), new MeshBasicMaterial({
        vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -400,
      })),
    }
    this.bolts = many(boltShape(), new MeshStandardMaterial({ color: '#4fe6ff', roughness: 0.3, emissive: '#19b8ff', emissiveIntensity: 0.7 }), BOLT.count)
  }

  /** `robot` y `up`: dónde pisa el robot y hacia dónde es arriba allí, para llevarle la energía. */
  update(dt: number, cacti: Cactus[], bolts: Bolt[], robot: Vector3, up: Vector3) {
    this.time += dt
    for (const part of Object.values(this.parts)) part.count = 0
    cacti.forEach((cactus, i) => this.pose(cactus, i, dt))
    this.bolts.count = 0
    for (const bolt of bolts) this.poseBolt(bolt, robot, up)
    for (const mesh of [...Object.values(this.parts), this.bolts]) mesh.instanceMatrix.needsUpdate = true
  }

  private put(kind: Kind, matrix: Matrix4) {
    const part = this.parts[kind]
    part.setMatrixAt(part.count++, matrix)
  }

  private pose(cactus: Cactus, index: number, dt: number) {
    const { position, up, heading, out, awake, walked, speed, broken } = cactus
    if (broken !== null && broken > BREAK.time) return
    const moving = Math.min(1, speed * 2)
    const phase = (walked / CACTUS / STRIDE.length) * Math.PI * 2
    // El tronco es algo blando: se queda atrás al arrancar y se mece con cada paso.
    const bend = this.bend[index]
    const push = (speed * 0.1 - bend.lean) * 90
    bend.speed = (bend.speed + push * dt) * Math.exp(-7 * dt)
    bend.lean += bend.speed * dt

    // Antes de salir las patas, la maceta tiembla.
    const stir = awake * (1 - out)
    const ground = new Matrix4().compose(position, basis(up, heading), new Vector3().setScalar(CACTUS))
    const sway = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.sin(phase) * 0.07 * moving + Math.sin(this.time * 60) * 0.05 * stir)
    const lift = LEGS.lift * out + Math.abs(Math.sin(phase)) * 0.02 * moving
    const body = ground.clone().multiply(new Matrix4().compose(new Vector3(0, lift, 0), sway, new Vector3(1, 1, 1)))
    // Dormido respira; al despertarse se estira.
    const breath = Math.sin(this.time * 1.8 + index * 2) * 0.012 * (1 - awake) + 0.07 * stir
    const trunk = body.clone().multiply(new Matrix4().compose(
      new Vector3(0, POT.height - 0.015, 0),
      new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -bend.lean),
      new Vector3(1 - breath * 0.5, 1 + breath, 1 - breath * 0.5),
    ))

    const pieces: [Kind, Matrix4][] = [['pot', body], ['trunk', trunk]]
    for (const side of [1, -1]) {
      // Los brazos caen un poco al dormir, y al andar suben y bajan como si remara.
      const swing = -0.22 * (1 - awake) + Math.sin(phase + (side > 0 ? 0 : Math.PI)) * 0.2 * moving
      pieces.push(['arm', trunk.clone().multiply(new Matrix4().compose(
        new Vector3(side * (TRUNK.radius - 0.02), side > 0 ? 0.15 : 0.2, 0),
        new Quaternion().setFromAxisAngle(Y, side > 0 ? 0 : Math.PI).multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), swing)),
        new Vector3().setScalar(side > 0 ? 1 : 0.85),
      ))])
    }
    pieces.push(['flower', trunk.clone().multiply(new Matrix4().compose(
      new Vector3(0, TRUNK.height - 0.006, 0),
      new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.25 - bend.lean * 2.5),
      new Vector3().setScalar(0.85 + 0.15 * awake),
    ))])
    // Los ojos solo se encienden despierto.
    if (awake > 0.02 && broken === null) {
      for (const side of [1, -1]) {
        this.put('eye', trunk.clone().multiply(VISOR).multiply(new Matrix4().compose(
          new Vector3(side * 0.045, 0, 0.043),
          new Quaternion().setFromAxisAngle(Y, side * 0.3).multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), side * 0.28)),
          new Vector3(1, awake * this.blink(index), 1),
        )))
      }
    }
    if (out > 0.01) pieces.push(...this.legs(cactus, ground, lift, phase, moving))
    for (const [i, [kind, matrix]] of pieces.entries()) this.put(kind, broken === null ? matrix : this.fling(matrix, cactus, broken, i))

    const fade = broken === null ? 1 : Math.max(0, 1 - broken * 4)
    if (fade > 0) this.put('shade', ground.clone().multiply(new Matrix4().makeScale(fade + 0.25 * out, 1, fade + 0.25 * out)))
  }

  private blink(index: number): number {
    return (this.time + index * 1.3) % 2.7 < 0.12 ? 0.15 : 1
  }

  /** Van al trote: cada diagonal a su vez, y el pie que pisa no resbala. */
  private legs({ out, walked }: Cactus, ground: Matrix4, lift: number, phase: number, moving: number): [Kind, Matrix4][] {
    const { scale } = LEGS
    const pieces: [Kind, Matrix4][] = []
    SIDES.forEach((side, i) => {
      const u = (((walked / CACTUS / STRIDE.length + (i % 2) / 2) % 1) + 1) % 1
      const reach = STRIDE.length / 4
      const along = u < 0.5 ? reach * (1 - 4 * u) : reach * (2 * MathUtils.smoothstep(u, 0.5, 1) - 1)
      const raised = u < 0.5 ? 0 : Math.sin((u - 0.5) * 2 * Math.PI) * STRIDE.lift * Math.max(moving, 0.6 * Number(phase > 0 && out < 1))
      const spot = side.clone().multiplyScalar(MathUtils.lerp(LEGS.hip, LEGS.foot, out))
      spot.z += along * moving
      // El suelo no es plano: cada pie pisa a su altura.
      const on = spot.clone().applyMatrix4(ground)
      spot.y = MathUtils.clamp(-signedDistance(this.surface, on) / CACTUS, -0.08, 0.08) + raised
      const hip = side.clone().multiplyScalar(LEGS.hip).setY(lift + 0.045).divideScalar(scale)
      const foot = spot.divideScalar(scale)
      const ankle = foot.clone().addScaledVector(Y, FOOT_RADIUS * SIZE * 0.8)
      const knee = solveKnee(hip, ankle, side.clone().add(Y))
      const crook = hip.clone().add(ankle).multiplyScalar(0.5).sub(knee)
      // Salen de la maceta creciendo desde la cadera.
      const grow = ground.clone().scale(new Vector3(scale, scale, scale)).multiply(new Matrix4().makeTranslation(hip))
        .scale(new Vector3().setScalar(Math.max(0.01, out))).multiply(new Matrix4().makeTranslation(hip.clone().negate()))
      const piece = new Object3D()
      const add = (kind: Kind) => {
        piece.updateMatrix()
        pieces.push([kind, grow.clone().multiply(piece.matrix)])
      }
      stretch(piece, hip, knee, crook)
      add('thigh')
      stretch(piece, knee, ankle, crook)
      add('shin')
      piece.scale.setScalar(1)
      piece.position.copy(knee)
      add('knee')
      piece.position.copy(foot)
      piece.quaternion.copy(basis(Y, side))
      add('foot')
    })
    return pieces
  }

  /** Cada pieza sale volando por su lado, dando vueltas, y se encoge hasta desaparecer. */
  private fling(matrix: Matrix4, { position, up }: Cactus, time: number, index: number): Matrix4 {
    const at = new Vector3().setFromMatrixPosition(matrix)
    const turn = index * 2.39996
    const way = new Vector3(Math.cos(turn), 0, Math.sin(turn)).applyQuaternion(new Quaternion().setFromUnitVectors(Y, up))
      .addScaledVector(at.clone().sub(position).projectOnPlane(up), 3).normalize()
    const spin = new Quaternion().setFromAxisAngle(way.clone().cross(up).normalize(), -(7 + (index % 3) * 3) * time)
    const moved = at.clone().addScaledVector(way, BREAK.out * time * (0.6 + (index % 4) * 0.15))
      .addScaledVector(up, BREAK.up * time - BREAK.gravity * time * time)
    return new Matrix4().compose(moved, spin, new Vector3().setScalar(1 - (time / BREAK.time) ** 3))
      .multiply(new Matrix4().makeTranslation(at.negate())).multiply(matrix)
  }

  private poseBolt({ from, at, up, age, taken }: Bolt, robot: Vector3, over: Vector3) {
    const gone = taken === null ? 0 : taken / GATHER
    if (gone >= 1) return
    const t = Math.min(1, age / TOSS)
    const place = from.clone().lerp(at, t)
      .addScaledVector(up, BOLT.height + Math.sin(t * Math.PI) * 0.55 + Math.sin(this.time * 2.6 + at.x * 9) * 0.025 * t)
      .lerp(robot.clone().addScaledVector(over, CHEST), gone * gone)
    const turn = new Quaternion().setFromUnitVectors(Y, up).multiply(new Quaternion().setFromAxisAngle(Y, this.time * 2.2 + at.z * 5))
    this.bolts.setMatrixAt(this.bolts.count++, new Matrix4().compose(place, turn, new Vector3().setScalar((0.3 + 0.7 * t) * (1 - 0.6 * gone))))
  }
}

/** Da a toda una pieza el color y el brillo de un acabado. */
function painted(shape: BufferGeometry, paint: keyof typeof PAINT): BufferGeometry {
  const whole = shape.index ? shape : mergeIndex(shape)
  const { count } = whole.attributes.position
  const color = new Color(PAINT[paint].color).toArray()
  whole.deleteAttribute('uv')
  whole.setAttribute('color', new Float32BufferAttribute(Array.from({ length: count }, () => color).flat(), 3))
  whole.setAttribute('gloss', new Float32BufferAttribute(new Float32Array(count).fill(PAINT[paint].roughness), 1))
  return whole
}

const mergeIndex = (shape: BufferGeometry) => shape.setIndex(Array.from({ length: shape.attributes.position.count }, (_, i) => i))

/** Perfil [radio, altura], de abajo arriba, girado alrededor del eje. */
const lathe = (profile: [number, number][]) => new LatheGeometry(profile.map(([x, y]) => new Vector2(x, y)), 40)

/** Maceta lisa como la carcasa del robot, con el borde gordito y la junta oscura de la que sale el tronco. */
function potShape(): BufferGeometry {
  const { height, top, bottom } = POT
  return mergeGeometries([
    painted(lathe([[0, 0.004], [bottom - 0.03, 0.004], [bottom - 0.008, 0.01], [bottom, 0.03], [top - 0.018, height - 0.05]]), 'pot'),
    painted(new TorusGeometry(top - 0.02, 0.026, 10, 32).rotateX(Math.PI / 2).translate(0, height - 0.03, 0), 'coral'),
    painted(lathe([[top - 0.02, height - 0.012], [0, height - 0.008]]), 'dark'),
  ])
}

/** Radio del tronco a cada altura: un barril de punta redonda, algo más gordo por el medio. */
function trunkRadius(y: number): number {
  const t = y / TRUNK.height
  const dome = Math.sqrt(Math.max(0, 1 - MathUtils.clamp((t - 0.66) / 0.34, 0, 1) ** 2.4))
  return TRUNK.radius * (0.84 + 0.16 * Math.sin(Math.min(1, t * 1.35) * Math.PI * 0.62)) * dome
}

/** Dónde va el cristal de los ojos. Mira un poco hacia arriba, para que se vea desde la cámara. */
const VISOR = new Matrix4().compose(new Vector3(0, 0.3, 0.115), new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -0.5), new Vector3(1, 1, 1))
const VISOR_Y = 0.3

function trunkShape(): BufferGeometry {
  const [ROWS, COLUMNS] = [18, TRUNK.ribs * 6]
  const points: number[] = []
  const colors: number[] = []
  const index: number[] = []
  const [green, deep] = [new Color(PAINT.green.color), new Color(PAINT.deep.color)]
  const rib = (turn: number) => Math.abs(Math.cos((turn * TRUNK.ribs) / 2)) ** 0.8
  for (let j = 0; j <= ROWS; j++) {
    const y = TRUNK.height * Math.sin((j / ROWS) * Math.PI * 0.5)
    for (let i = 0; i < COLUMNS; i++) {
      const turn = (i / COLUMNS) * Math.PI * 2
      const r = trunkRadius(y) * (0.87 + 0.13 * rib(turn))
      points.push(Math.sin(turn) * r, y, Math.cos(turn) * r)
      colors.push(...deep.clone().lerp(green, MathUtils.smoothstep(rib(turn), 0.1, 0.7)).toArray())
      if (j === ROWS) continue
      const [a, b] = [j * COLUMNS + i, j * COLUMNS + ((i + 1) % COLUMNS)]
      index.push(a, b, a + COLUMNS, b, b + COLUMNS, a + COLUMNS)
    }
  }
  const trunk = new BufferGeometry()
  trunk.setAttribute('position', new Float32BufferAttribute(points, 3))
  trunk.setIndex(index)
  trunk.computeVertexNormals()
  painted(trunk, 'green').setAttribute('color', new Float32BufferAttribute(colors, 3))

  const spines: BufferGeometry[] = []
  for (let i = 0; i < TRUNK.ribs; i++) {
    const turn = (i / TRUNK.ribs) * Math.PI * 2
    for (let k = 0; k < 4; k++) {
      const y = 0.07 + k * 0.09 + (i % 2) * 0.045
      // Delante va el cristal.
      if (Math.cos(turn) > 0.7 && Math.abs(y - VISOR_Y) < 0.09) continue
      const out = new Vector3(Math.sin(turn), 0.25, Math.cos(turn)).normalize()
      spines.push(spine(new Vector3(Math.sin(turn), 0, Math.cos(turn)).multiplyScalar(trunkRadius(y)).setY(y), out))
    }
  }
  const visor = new SphereGeometry(1, 24, 12).scale(0.1, 0.064, 0.05).applyMatrix4(VISOR)
  const frame = new SphereGeometry(1, 24, 12).scale(0.111, 0.075, 0.042).translate(0, 0, -0.004).applyMatrix4(VISOR)
  return mergeGeometries([
    trunk, painted(frame, 'spine'), painted(visor, 'glass'), ...spines,
    // La base, que se ve al arrancarlo de la maceta.
    painted(new CircleGeometry(TRUNK.radius * 0.84, 40).rotateX(Math.PI / 2), 'dark'),
  ])
}

/** Púa corta, de punta redonda: pincha, pero no da miedo. */
function spine(at: Vector3, out: Vector3): BufferGeometry {
  const shape = mergeGeometries([new ConeGeometry(0.012, 0.042, 7).translate(0, 0.016, 0), new SphereGeometry(0.003, 5, 3).translate(0, 0.0335, 0)])
  return painted(shape.applyQuaternion(new Quaternion().setFromUnitVectors(Y, out)).translate(at.x, at.y, at.z), 'spine')
}

/** Brazo en codo hacia +x, que nace de una junta como las del robot. */
function armShape(): BufferGeometry {
  const radius = 0.046
  const green = (shape: BufferGeometry) => painted(shape, 'green')
  return mergeGeometries([
    painted(new SphereGeometry(0.04, 12, 8).translate(0.012, 0, 0), 'dark'),
    green(new CapsuleGeometry(radius, 0.05, 5, 14).rotateZ(Math.PI / 2).translate(0.067, 0, 0)),
    green(new CapsuleGeometry(radius, 0.1, 5, 14).translate(0.092, 0.05, 0)),
    ...[[0.137, 0.02, 1, 0], [0.137, 0.085, 1, 0], [0.092, 0.05, 0, 1], [0.092, 0.05, 0, -1], [0.092, 0.145, 0, 0]].map(([x, y, side, front]) =>
      spine(new Vector3(x, y, front * radius), new Vector3(side, side || front ? 0.25 : 1, front).normalize())),
  ])
}

/** Hueso de largo 1, centrado, como los del robot: `stretch` lo estira. Radios arriba y abajo. */
function boneShape(from: number, to: number): BufferGeometry {
  const shape = new LatheGeometry([[0, -0.5], [from * 0.8, -0.49], [from, -0.42], [to, 0.36], [to * 0.8, 0.46], [0, 0.48]].map(([x, y]) => new Vector2(x, y)), 14)
  return painted(shape, 'pot')
}

/** Pezuña de media esfera con la suela de color, y la bola del tobillo. */
function footShape(): BufferGeometry {
  const radius = FOOT_RADIUS * SIZE
  const half = [1, 0.96, 0.82, 0.6, 0.35].map((x, i): [number, number] => [radius * x, radius * (0.26 + [0, 0.24, 0.48, 0.66, 0.76][i])])
  const turned = (profile: [number, number][]) => new LatheGeometry(profile.map(([x, y]) => new Vector2(x, y)), 20)
  return mergeGeometries([
    painted(turned([[0, 0], [radius * 0.94, 0], [radius, radius * 0.06], [radius, radius * 0.24]]), 'coral'),
    painted(turned(half), 'pot'),
    painted(new SphereGeometry(0.046, 14, 10).translate(0, radius * 0.85, 0), 'dark'),
  ])
}

/** La flor de la cabeza, que hace de antena. */
function flowerShape(): BufferGeometry {
  const petals = Array.from({ length: 5 }, (_, i) =>
    painted(new SphereGeometry(1, 10, 6).scale(0.03, 0.013, 0.036).rotateX(-0.35).translate(0, 0.045, 0.036).rotateY((i / 5) * Math.PI * 2), 'petal'))
  return mergeGeometries([
    painted(new CapsuleGeometry(0.011, 0.03, 3, 8).translate(0, 0.018, 0), 'dark'),
    ...petals,
    painted(new SphereGeometry(0.021, 10, 7).translate(0, 0.05, 0), 'heart'),
  ])
}

/** El rayo de la batería, en bulto. Va casi tumbado: así, desde arriba, se ve siempre qué es aunque gire. */
function boltShape(): BufferGeometry {
  const shape = new Shape([[13.5, 2], [5, 13.5], [11, 13.5], [10, 22], [19, 10], [12.8, 10]].map(([x, y]) => new Vector2((x - 12) * 0.0155, (12 - y) * 0.0155)))
  return new ExtrudeGeometry(shape, { depth: 0.04, bevelSize: 0.019, bevelThickness: 0.019, bevelSegments: 4 }).center().rotateX(-1.2)
}

/** Sombra redonda bajo la maceta. */
function shadeShape(): BufferGeometry {
  const shape = new CircleGeometry(0.27, 32).rotateX(-Math.PI / 2)
  const tint = new Color('#1d2440').toArray()
  const { count } = shape.attributes.position
  // El centro es el primer vértice.
  shape.setAttribute('color', new Float32BufferAttribute(Array.from({ length: count }, (_, i) => [...tint, i ? 0 : 0.85]).flat(), 4))
  return shape.translate(0, 0.012, 0)
}
