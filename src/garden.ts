import {
  BufferGeometry, CapsuleGeometry, CircleGeometry, Color, CurvePath, DataTexture, DataUtils, EquirectangularReflectionMapping, ExtrudeGeometry, Float32BufferAttribute,
  Group, HalfFloatType, InstancedMesh, LatheGeometry, LinearFilter, LineCurve3, MathUtils, Matrix4, MeshBasicMaterial, MeshStandardMaterial, Object3D,
  QuadraticBezierCurve3, Quaternion, RGBAFormat, Shape, SphereGeometry, TorusGeometry, TubeGeometry, Vector2, Vector3,
} from 'three'
import type { Curve, Material } from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { CACTUS } from './cactus.ts'
import type { Bolt, Cactus } from './cactus.ts'
import { BOLT } from './game.ts'
import { basis, BODY_RADIUS, FOOT_RADIUS, KNEE_RADIUS, paintMaterial, SIZE, solveKnee, spareShapes, stretch } from './robot.ts'
import { signedDistance } from './surface.ts'
import type { Surface } from './surface.ts'

const Y = new Vector3(0, 1, 0)
/** Los mismos acabados que el robot, más el metal verde. */
const PAINT = {
  green: { color: '#2fae80', roughness: 0.24 },
  pot: { color: '#fff6ea', roughness: 0.3 },
  coral: { color: '#ff8f70', roughness: 0.35 },
  dark: { color: '#2b3350', roughness: 0.25 },
  glass: { color: '#0c1013', roughness: 0.15 },
}
const EYES = '#ffb02e'

const POT = { height: 0.17, top: 0.2, bottom: 0.15 }
/** El tronco: una columna lisa que acaba en media esfera. `dome` es la altura de su centro. */
const TRUNK = { radius: 0.15, dome: 0.38 }
/** Los brazos: de qué lado, altura a la que nacen y lo que suben. */
const ARMS = { left: { side: -1, at: 0.24, rise: 0.09 }, right: { side: 1, at: 0.13, rise: 0.17 } }
const ARM = { radius: 0.047, joint: TRUNK.radius * 0.95 }
/** Las patas se mueven como las del robot, más pequeñas. Lo que levantan la maceta, y dónde quedan la cadera y el pie, desde el eje. */
const LEGS = { scale: 0.72, lift: 0.17, hip: 0.13, foot: 0.32 }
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

type Kind = 'pot' | 'trunk' | 'glass' | 'left' | 'right' | 'eye' | 'foot' | 'knee' | 'thigh' | 'shin' | 'shade'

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
    // Lo metálico refleja un estudio dibujado a mano: no hace falta ninguna foto.
    const metal = paintMaterial()
    Object.assign(metal, { metalness: 0.75, envMap: (reflection ??= studio()), envMapIntensity: 0.9 })
    const { glass, thigh, shin, foot } = spareShapes()
    this.parts = {
      pot: many(potShape(), paint),
      trunk: many(trunkShape(), metal),
      glass: many(glassShape(glass), metal),
      left: many(armShape(ARMS.left), metal),
      right: many(armShape(ARMS.right), metal),
      eye: many(new CapsuleGeometry(0.0145, 0.023, 4, 10).scale(1, 1, 0.3), new MeshBasicMaterial({ color: EYES }), 2),
      foot: many(foot, paint, 4),
      knee: many(painted(new SphereGeometry(KNEE_RADIUS * SIZE, 16, 12), 'dark'), paint, 4),
      thigh: many(thigh, paint, 4),
      shin: many(shin, paint, 4),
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
    // El tronco cabecea en la maceta: se queda atrás al arrancar y se mece con cada paso.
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
    // Al despertarse se asoma de la maceta.
    const trunk = body.clone().multiply(new Matrix4().compose(
      new Vector3(0, POT.height - 0.005 + 0.03 * stir, 0),
      new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -bend.lean),
      new Vector3(1, 1, 1),
    ))
    const face = trunk.clone().multiply(FACE)

    const pieces: [Kind, Matrix4][] = [['pot', body], ['trunk', trunk], ['glass', face]]
    for (const [kind, { side, at }] of Object.entries(ARMS) as ['left' | 'right', { side: number; at: number }][]) {
      // Los brazos caen un poco al dormir, y al andar suben y bajan como si remara.
      const swing = -0.16 * (1 - awake) + Math.sin(phase + (side > 0 ? 0 : Math.PI)) * 0.2 * moving
      pieces.push([kind, trunk.clone().multiply(new Matrix4().compose(
        new Vector3(side * ARM.joint, at, 0), new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), side * swing), new Vector3(1, 1, 1),
      ))])
    }
    // Los ojos solo se encienden despierto.
    if (awake > 0.02 && broken === null) {
      for (const side of [1, -1]) {
        const out = new Vector3(side * 0.34, -0.03, 0.94).normalize()
        const turn = new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), out)
          .multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), side * 0.32))
        this.put('eye', face.clone().multiply(new Matrix4().compose(out.multiplyScalar(TRUNK.radius * 1.085), turn, new Vector3(1, awake * this.blink(index), 1))))
      }
    }
    if (out > 0.01) pieces.push(...this.legs(cactus, ground, lift, phase, moving))
    for (const [i, [kind, matrix]] of pieces.entries()) {
      // El cristal no se suelta del tronco.
      const flung = () => (kind === 'glass' ? this.fling(trunk, cactus, broken!, 1).multiply(FACE) : this.fling(matrix, cactus, broken!, i))
      this.put(kind, broken === null ? matrix : flung())
    }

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
    painted(lathe([[0, 0], [bottom - 0.02, 0], [bottom, 0.008], [bottom + 0.012, 0.03], [top, height - 0.02]]), 'pot'),
    painted(new TorusGeometry(top, 0.03, 12, 40).rotateX(Math.PI / 2).translate(0, height - 0.005, 0), 'coral'),
    painted(lathe([[top, height], [0, height + 0.002]]), 'dark'),
  ])
}

/** Dónde va la cara en el tronco. Mira un poco hacia arriba, para que se vea desde la cámara. */
const FACE = new Matrix4().makeRotationX(-0.45).setPosition(0, TRUNK.dome, 0)

/** Tronco de una sola pieza, algo más estrecho por abajo. */
function trunkShape(): BufferGeometry {
  const { radius, dome } = TRUNK
  const profile: [number, number][] = [[0, -0.03], [radius * 0.86, -0.03], [radius * 0.86, 0]]
  for (let i = 1; i <= 8; i++) profile.push([radius * (0.86 + 0.14 * Math.sin(((i / 8) * Math.PI) / 2)), (dome * i) / 8])
  for (let i = 1; i <= 12; i++) profile.push([radius * Math.cos(((i / 12) * Math.PI) / 2), dome + radius * Math.sin(((i / 12) * Math.PI) / 2)])
  return painted(lathe(profile), 'green')
}

/** El mismo cristal que el protagonista, a la medida del tronco. */
function glassShape(glass: BufferGeometry): BufferGeometry {
  for (const name of ['screen', 'rim']) glass.deleteAttribute(name)
  return painted(glass.scale(...new Vector3().setScalar((TRUNK.radius / BODY_RADIUS) * 1.012).toArray()), 'glass')
}

/** Brazo en codo, liso y de una pieza, con la rótula oscura en el origen. */
function armShape({ side, rise }: { side: number; rise: number }): BufferGeometry {
  const { radius, joint } = ARM
  const elbow = TRUNK.radius + radius * 1.5 - joint
  const bend = radius * 1.35
  const path = new CurvePath<Vector3>()
  path.add(new LineCurve3(new Vector3(side * 0.03, 0, 0), new Vector3(side * elbow, 0, 0)))
  path.add(new QuadraticBezierCurve3(new Vector3(side * elbow, 0, 0), new Vector3(side * (elbow + bend), 0, 0), new Vector3(side * (elbow + bend), bend, 0)))
  path.add(new LineCurve3(new Vector3(side * (elbow + bend), bend, 0), new Vector3(side * (elbow + bend), bend + rise, 0)))
  // TubeGeometry solo usa lo que tiene cualquier curva.
  const tube = new TubeGeometry(path as unknown as Curve<Vector3>, 22, radius, 20)
  const ball = () => new SphereGeometry(radius, 20, 14)
  return mergeGeometries([
    painted(ball(), 'dark'),
    painted(tube, 'green'),
    painted(ball().scale(0.55, 1, 1).translate(side * 0.03, 0, 0), 'green'),
    painted(ball().translate(side * (elbow + bend), bend + rise, 0), 'green'),
  ])
}

/** Se dibuja una sola vez, al entrar en el primer nivel con cactus. */
let reflection: DataTexture | undefined

/** Lo que brillan los focos, respecto al blanco. */
const LAMP = 4

/** Lo que refleja el metal: cielo claro, suelo cálido y unos focos alargados, que son los que dibujan los brillos. */
function studio(): DataTexture {
  const [width, height] = [128, 64]
  const data = new Uint16Array(width * height * 4)
  const low = new Color('#8a7f8c')
  const high = new Color('#dfeaf2')
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const [x, y] = [(i + 0.5) / width, (j + 0.5) / height]
      const color = low.clone().lerp(high, MathUtils.smoothstep(y, 0.35, 0.8)).multiplyScalar(0.62)
      for (const [at, wide] of [[0.12, 0.03], [0.37, 0.018], [0.62, 0.035], [0.86, 0.018]]) {
        const lamp = (1 - MathUtils.smoothstep(Math.abs(x - at), wide * 0.7, wide)) * MathUtils.smoothstep(y, 0.5, 0.55) * (1 - MathUtils.smoothstep(y, 0.82, 0.87))
        color.lerp(new Color(LAMP, LAMP, LAMP), lamp)
      }
      data.set([...color.toArray(), 1].map(DataUtils.toHalfFloat), (j * width + i) * 4)
    }
  }
  const texture = new DataTexture(data, width, height, RGBAFormat, HalfFloatType)
  Object.assign(texture, { mapping: EquirectangularReflectionMapping, magFilter: LinearFilter, minFilter: LinearFilter, needsUpdate: true })
  return texture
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
