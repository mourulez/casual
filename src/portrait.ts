import {
  CircleGeometry, DirectionalLight, HemisphereLight, Mesh, PerspectiveCamera, Scene, ShadowMaterial, Vector3, WebGLRenderer,
} from 'three'
import { Robot } from './robot.ts'
import type { Surface } from './surface.ts'

/** Suelo plano para posar. */
const floor: Surface = {
  half: new Vector3(1, 1, 1),
  project: (p) => ({ point: new Vector3(p.x, 0, p.z), normal: new Vector3(0, 1, 0) }),
  distance: (p) => p.y,
}
const FRONT = new Vector3(0.12, 0, 1).normalize()
/** Altura a la que mira la cámara. */
const HEIGHT = 0.44

/** Primer plano del robot, vivo, para la caja de pausa. Tiene su propio lienzo 3D. */
export class Portrait {
  private readonly renderer: WebGLRenderer
  private readonly scene = new Scene()
  private readonly camera: PerspectiveCamera
  private readonly robot = new Robot({ surface: floor })
  private readonly calm = matchMedia('(prefers-reduced-motion: reduce)')
  private time = 0

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true })
    this.renderer.shadowMap.enabled = true
    this.camera = new PerspectiveCamera(24, canvas.width / canvas.height, 0.1, 20)
    this.camera.position.set(0, HEIGHT + 0.58, 1.3)
    this.camera.lookAt(0, HEIGHT, 0)
    const sun = new DirectionalLight('#fff0dc', 2.6)
    sun.position.set(-1.5, 4, 2.5)
    sun.castShadow = true
    sun.shadow.mapSize.set(512, 512)
    Object.assign(sun.shadow.camera, { left: -1.2, right: 1.2, top: 1.2, bottom: -1.2, near: 1, far: 8 })
    const ground = new Mesh(new CircleGeometry(4, 32), new ShadowMaterial({ opacity: 0.3 }))
    ground.rotation.x = -Math.PI / 2
    ground.receiveShadow = true
    this.scene.add(new HemisphereLight('#fff4ea', '#9a86b8', 2.2), sun, ground, this.robot.object)
    this.robot.face = 'bars'
    // Se dibuja ya una vez: así preparar los materiales no da un tirón al abrir la caja.
    this.show()
  }

  /** Vuelve a posar de frente. */
  show() {
    this.time = 0
    this.robot.place(new Vector3(), FRONT)
    this.robot.sway.set(0, 0, 0)
    this.robot.update(1 / 60, FRONT)
    this.renderer.render(this.scene, this.camera)
  }

  /** Curiosea a los lados mientras espera. */
  update(dt: number) {
    if (this.calm.matches) return
    this.time += dt
    const t = this.time
    // Empieza de frente y va cogiendo amplitud.
    const ease = Math.min(1, t / 0.8)
    this.robot.sway.set(Math.sin(t * 1.3) * 0.12 * ease, Math.sin(t * 0.9) * 0.38 * ease, Math.sin(t * 0.7) * 0.07 * ease)
    this.robot.update(dt, FRONT)
    this.renderer.render(this.scene, this.camera)
  }
}
