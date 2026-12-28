import {
  CircleGeometry, DirectionalLight, HemisphereLight, Mesh, PerspectiveCamera, Scene, ShadowMaterial, Vector3, WebGLRenderer,
} from 'three'
import { Robot } from './robot.ts'
import type { Face } from './robot.ts'
import type { Surface } from './surface.ts'

export type PortraitKind = 'pause' | 'lost' | 'dead' | 'shocked'

/** Suelo plano para posar. */
const floor: Surface = {
  half: new Vector3(1, 1, 1),
  project: (p) => ({ point: new Vector3(p.x, 0, p.z), normal: new Vector3(0, 1, 0) }),
}
const FRONT = new Vector3(0.12, 0, 1).normalize()
const FACES: Record<PortraitKind, Face> = { pause: 'bars', lost: 'crosses', dead: 'skulls', shocked: 'skulls' }

/** Primer plano del robot, vivo, para la zona de ilustración de la caja. Tiene su propio lienzo 3D. */
export class Portrait {
  private readonly renderer: WebGLRenderer
  private readonly scene = new Scene()
  private readonly camera: PerspectiveCamera
  private readonly robot = new Robot({ surface: floor })
  private readonly calm = matchMedia('(prefers-reduced-motion: reduce)')
  private kind: PortraitKind = 'pause'
  private time = 0

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true })
    this.renderer.shadowMap.enabled = true
    // Para las cortinas de la cara del robot.
    this.renderer.localClippingEnabled = true
    this.camera = new PerspectiveCamera(24, canvas.width / canvas.height, 0.1, 20)
    const sun = new DirectionalLight('#fff0dc', 2.6)
    sun.position.set(-1.5, 4, 2.5)
    sun.castShadow = true
    sun.shadow.mapSize.set(512, 512)
    Object.assign(sun.shadow.camera, { left: -1.2, right: 1.2, top: 1.2, bottom: -1.2, near: 1, far: 8 })
    const ground = new Mesh(new CircleGeometry(4, 32), new ShadowMaterial({ opacity: 0.3 }))
    ground.rotation.x = -Math.PI / 2
    ground.receiveShadow = true
    this.scene.add(new HemisphereLight('#fff4ea', '#9a86b8', 2.2), sun, ground, this.robot.object)
    // Se dibuja ya una vez: así preparar los materiales no da un tirón al abrir la primera caja.
    this.show('pause')
  }

  show(kind: PortraitKind) {
    const { robot, camera } = this
    this.kind = kind
    this.time = 0
    robot.place(new Vector3(), FRONT)
    robot.sway.set(0, 0, 0)
    robot.face = FACES[kind]
    robot.mood = kind === 'lost' ? 'asleep' : 'normal'
    // Se deja que se asiente: sin batería el cuerpo baja.
    for (let i = 0; i < 90; i++) robot.update(1 / 60, FRONT)
    const height = kind === 'lost' ? 0.32 : 0.44
    camera.position.set(0, height + 0.58, 1.3)
    camera.lookAt(0, height, 0)
    this.renderer.render(this.scene, camera)
  }

  update(dt: number) {
    if (this.calm.matches) return
    this.time += dt
    const t = this.time
    const { sway } = this.robot
    // Empieza de frente y va cogiendo amplitud.
    const ease = Math.min(1, t / 0.8)
    if (this.kind === 'pause') {
      // Curiosea a los lados mientras espera.
      sway.set(Math.sin(t * 1.3) * 0.12, Math.sin(t * 0.9) * 0.38, Math.sin(t * 0.7) * 0.07)
    } else if (this.kind === 'lost') {
      // Cabecea despacio, sin fuerzas.
      sway.set(0.08 + Math.sin(t * 1.1) * 0.13, Math.sin(t * 0.6) * 0.24, Math.sin(t * 0.8) * 0.12)
    } else if (this.kind === 'shocked') {
      // Le quedan calambres: tiembla a ratos.
      const jolt = Math.max(0, Math.sin(t * 2.6)) ** 4
      sway.set(Math.sin(t * 1.4) * 0.1, Math.sin(t * 0.9) * 0.22, Math.sin(t * 1.1) * 0.08 + Math.sin(t * 70) * 0.07 * jolt)
    } else {
      // Mareado: la cabeza da vueltas.
      sway.set(Math.sin(t * 2.4) * 0.15, Math.cos(t * 2.4) * 0.28, Math.sin(t * 1.2) * 0.14)
    }
    sway.set(sway.x * ease, sway.y * ease, sway.z * ease)
    this.robot.update(dt, FRONT)
    this.renderer.render(this.scene, this.camera)
  }
}
