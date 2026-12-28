import {
  CircleGeometry, DirectionalLight, HemisphereLight, Mesh, PerspectiveCamera, Scene, ShadowMaterial, Vector3,
} from 'three'
import type { WebGLRenderer } from 'three'
import { Robot } from './robot.ts'
import type { Surface } from './surface.ts'

/** Suelo plano para posar. */
const floor: Surface = {
  half: new Vector3(1, 1, 1),
  project: (p) => ({ point: new Vector3(p.x, 0, p.z), normal: new Vector3(0, 1, 0) }),
}

export type PortraitKind = 'lost' | 'dead' | 'pause'

const painted = new Map<string, HTMLCanvasElement>()

/**
 * Pinta al robot: primer plano de la cara en pausa y sin batería, y panza arriba al morir.
 * Cambia el tamaño del lienzo de `renderer`: quien llama tiene que restaurarlo.
 */
export function paintPortrait(renderer: WebGLRenderer, target: HTMLCanvasElement, kind: PortraitKind) {
  let image = painted.get(kind)
  if (!image) {
    image = document.createElement('canvas')
    image.width = target.width
    image.height = target.height
    render(renderer, image, kind)
    painted.set(kind, image)
  }
  const context = target.getContext('2d')!
  context.clearRect(0, 0, target.width, target.height)
  context.drawImage(image, 0, 0)
}

function render(renderer: WebGLRenderer, image: HTMLCanvasElement, kind: PortraitKind) {
  const scene = new Scene()
  const camera = new PerspectiveCamera(24, image.width / image.height, 0.1, 20)
  camera.position.set(0, 1.25, 3.1)
  camera.lookAt(0, 0.3, 0)
  scene.add(new HemisphereLight('#fff4ea', '#9a86b8', 2.2))
  const sun = new DirectionalLight('#fff0dc', 2.6)
  sun.position.set(-1.5, 4, 2.5)
  sun.castShadow = true
  sun.shadow.mapSize.set(1024, 1024)
  Object.assign(sun.shadow.camera, { left: -1.5, right: 1.5, top: 1.5, bottom: -1.5, near: 1, far: 8 })
  const ground = new Mesh(new CircleGeometry(4, 32), new ShadowMaterial({ opacity: 0.3 }))
  ground.rotation.x = -Math.PI / 2
  ground.receiveShadow = true
  scene.add(sun, ground)

  const robot = new Robot({ surface: floor })
  const front = new Vector3(kind === 'dead' ? 0.25 : 0.12, 0, 1).normalize()
  robot.place(new Vector3(), front)
  robot.charge = 0
  if (kind === 'lost') robot.mood = 'asleep'
  if (kind === 'pause') robot.mood = 'paused'
  for (let i = 0; i < 90; i++) robot.update(1 / 60, front)
  if (kind === 'dead') {
    robot.object.rotation.set(0.35, 0, Math.PI - 0.35)
    robot.object.position.y = 0.56
  }
  if (kind !== 'dead') {
    // Mismo primer plano para los dos; sin batería el cuerpo está más bajo.
    const drop = kind === 'lost' ? 0.12 : 0
    camera.position.set(0, 1.02 - drop, 1.3)
    camera.lookAt(0, 0.44 - drop, 0)
  }
  scene.add(robot.object)

  renderer.setPixelRatio(1)
  renderer.setSize(image.width, image.height, false)
  camera.clearViewOffset()
  renderer.render(scene, camera)
  image.getContext('2d')!.drawImage(renderer.domElement, 0, 0)
  scene.traverse((child) => {
    if (!(child instanceof Mesh)) return
    child.geometry.dispose()
    child.material.dispose()
  })
  sun.shadow.dispose()
}
