import {
  DirectionalLight, Group, HemisphereLight, MathUtils, PerspectiveCamera, Quaternion, Raycaster, Scene, Vector2, Vector3,
  WebGLRenderer,
} from 'three'
import { Controls } from './controls.ts'
import { Game } from './game.ts'
import type { Phase } from './game.ts'
import { levels } from './level.ts'
import { Robot } from './robot.ts'
import { World } from './world.ts'

const LOW_BATTERY = 0.25
/** Hueco alrededor de la forma para que el robot quepa en pantalla al asomarse por el borde. */
const VIEW_MARGIN = 0.32

/** Margen del dedo, en píxeles, alrededor de una luz o de la estrella. Fuera de la forma no hay otro destino posible. */
const FINGER_ON_SHAPE = 26
const FINGER_OUTSIDE = 44

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!

const scene = new Scene()
const camera = new PerspectiveCamera(30, 1, 0.1, 50)
const renderer = new WebGLRenderer({ canvas: $<HTMLCanvasElement>('#scene'), antialias: true, alpha: true })
renderer.shadowMap.enabled = true

scene.add(new HemisphereLight('#fff4ea', '#b79ac0', 2.1))
const sun = new DirectionalLight('#fff0dc', 2.4)
sun.position.set(-2.5, 5, 7)
sun.castShadow = true
sun.shadow.mapSize.set(2048, 2048)
sun.shadow.radius = 4
sun.shadow.normalBias = 0.03
Object.assign(sun.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, near: 3, far: 15 })
scene.add(sun)

/** Lo que el jugador gira con el dedo; dentro va el nivel actual. */
const pivot = new Group()
scene.add(pivot)

let levelIndex = levelFromAddress()
let { game, world, robot } = build()

const raycaster = new Raycaster()
const controls = new Controls(renderer.domElement, pivot, (x, y) => {
  raycaster.setFromCamera(new Vector2((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2), camera)
  const hit = raycaster.intersectObject(world.shape)[0]
  const target = pickPending(x, y, hit ? FINGER_ON_SHAPE : FINGER_OUTSIDE) ?? (hit && world.object.worldToLocal(hit.point))
  if (!target || game.phase !== 'playing') return
  game.walkTo(target)
  world.showPath(game.path, game.battery, game.hazardAhead)
  $('#hint').classList.add('off')
})

/** La luz o la estrella visible más cercana al dedo: la estrella flota, así que el toque puede caer detrás o fuera de la forma. */
function pickPending(x: number, y: number, reach: number): Vector3 | undefined {
  let best: Vector3 | undefined
  for (const { seen, point } of world.pending) {
    const place = world.object.localToWorld(seen.clone())
    const screen = place.clone().project(camera)
    const distance = Math.hypot(((screen.x + 1) / 2) * innerWidth - x, ((1 - screen.y) / 2) * innerHeight - y)
    if (distance >= reach) continue
    raycaster.setFromCamera(new Vector2(screen.x, screen.y), camera)
    const cover = raycaster.intersectObject(world.shape)[0]
    // Las luces están medio hundidas en la superficie: se deja ese margen.
    if (cover && cover.distance < raycaster.ray.origin.distanceTo(place) - 0.12) continue
    best = point
    reach = distance
  }
  return best
}

let shown: Phase = 'playing'
let resultTimer = 0
let paused = false

/** El nivel va en la dirección (…/#2): así se puede recargar o compartir sin perderlo. */
function levelFromAddress() {
  const index = Number(location.hash.slice(1)) - 1
  return levels[index] ? index : 0
}

function build() {
  const level = levels[levelIndex]
  const parts = { game: new Game(level), world: new World(level), robot: new Robot(level) }
  parts.world.object.add(parts.robot.object)
  pivot.add(parts.world.object)
  return parts
}

function openLevel(index: number) {
  levelIndex = index
  history.replaceState(null, '', `#${index + 1}`)
  world.dispose()
  ;({ game, world, robot } = build())
  resize()
  restart()
}

function setPaused(value: boolean) {
  paused = value
  $('#menu').hidden = !paused
  $('#pause').hidden = paused
  if (paused) $('#continue').focus({ preventScroll: true })
}

function restart() {
  clearTimeout(resultTimer)
  shown = 'playing'
  game.reset()
  robot.place(game.level.start, new Vector3(0.3, 0, 1))
  world.hidePath()
  world.reset()
  pivot.rotation.set(...game.level.view, 0)
  controls.stop()
  $('#result').hidden = true
  setPaused(false)
}

function showResult() {
  const won = game.phase === 'won'
  $('#result h1').textContent = won ? (game.stars === game.lights.length ? '¡Perfecto!' : '¡Nivel superado!') : game.phase === 'dead' ? '¡Zona mortal!' : 'Sin batería'
  // No se explica de dónde salen las estrellas: descubrirlo es parte del juego.
  $('#result p').hidden = won
  $('#result p').textContent = game.phase === 'dead'
    ? 'Las franjas rojas matan. Si el camino se marca en rojo, toca otro sitio antes de que llegue.'
    : 'El robot se ha dormido. Caminar es lo que más gasta: gira la forma y planea la ruta.'
  $('#again').textContent = won ? 'Jugar otra vez' : 'Reintentar'
  $('#again').className = won ? 'second' : 'main'
  const last = levelIndex === levels.length - 1
  $('#next').hidden = !won
  $('#next').textContent = last ? 'Volver al primer nivel' : 'Siguiente nivel'
  $('#stars').hidden = !won
  $('#stars').ariaLabel = `${game.stars} de ${game.lights.length} estrellas`
  $('#stars').querySelectorAll('span').forEach((star, i) => star.classList.toggle('on', i < game.stars))
  $('#result').hidden = false
  $(won ? '#next' : '#again').focus({ preventScroll: true })
}

function updateBattery() {
  const charge = Math.max(0, game.charge)
  $('#battery i').style.width = `${charge * 100}%`
  $('#battery').classList.toggle('low', charge <= LOW_BATTERY)
  $('#battery').ariaValueNow = String(Math.round(charge * 100))
}

function update(dt: number) {
  controls.update(dt)
  const walking = game.path.length > 0
  game.update(dt)
  game.lights.forEach((on, i) => world.setLamp(i, on))
  if (walking) {
    if (game.path.length) world.trimPath(game.remaining)
    else world.hidePath()
  }
  if (game.phase !== shown) {
    shown = game.phase
    robot.mood = shown === 'won' ? 'happy' : shown === 'dead' ? 'dead' : 'asleep'
    if (shown === 'won') world.celebrate(game.position)
    $('#pause').hidden = true
    resultTimer = window.setTimeout(showResult, 1500)
  }

  // Caminando mira hacia donde va; quieto, se gira hacia la cámara.
  const look = game.path.length
    ? game.path[Math.min(3, game.path.length - 1)].clone().sub(game.position)
    : world.object.worldToLocal(camera.position.clone()).sub(game.position)
  robot.position.copy(game.position)
  robot.charge = game.charge
  robot.doomed = game.hazardAhead < Infinity
  if (look.lengthSq() > 1e-8) look.normalize()
  robot.update(dt, look)
  game.turn(robot.turned)
  world.update(dt)
  updateBattery()
}

function resize() {
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
  renderer.setSize(innerWidth, innerHeight, false)
  camera.aspect = innerWidth / innerHeight
  // La forma cabe siempre entera por encima de la batería; si sobra sitio, queda centrada.
  const margin = 12
  const bottom = $('#battery').getBoundingClientRect().top - margin
  const size = Math.min(innerWidth, bottom - margin)
  const center = Math.min(innerHeight / 2, bottom - size / 2)
  const angle = Math.atan((size / innerHeight) * Math.tan(MathUtils.degToRad(camera.fov / 2)))
  camera.position.z = (world.shape.geometry.boundingSphere!.radius + VIEW_MARGIN) / Math.sin(angle)
  camera.setViewOffset(innerWidth, innerHeight, 0, innerHeight / 2 - center, innerWidth, innerHeight)
  camera.updateProjectionMatrix()
}

addEventListener('resize', resize)
$('#pause').addEventListener('click', () => setPaused(true))
$('#continue').addEventListener('click', () => setPaused(false))
$('#retry').addEventListener('click', restart)
addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && game.phase === 'playing') setPaused(!paused)
})

const fullscreen = $('#fullscreen')
// Safari en iPhone no permite pantalla completa a las páginas: allí no se muestra el botón.
fullscreen.hidden = !document.fullscreenEnabled
fullscreen.addEventListener('click', () => {
  const change = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()
  change.catch((error) => console.warn('No se pudo cambiar la pantalla completa', error))
})
document.addEventListener('fullscreenchange', () => {
  fullscreen.ariaPressed = String(document.fullscreenElement !== null)
})
$('#again').addEventListener('click', restart)
$('#next').addEventListener('click', () => openLevel((levelIndex + 1) % levels.length))
addEventListener('hashchange', () => openLevel(levelFromAddress()))
resize()
restart()

let last = performance.now()
renderer.setAnimationLoop((now) => {
  const dt = Math.min(0.05, (now - last) / 1000)
  last = now
  if (dt <= 0) return
  if (!paused) update(dt)
  renderer.render(scene, camera)
})

// Acceso para pruebas manuales; no se incluye en la versión publicada.
if (import.meta.env.DEV) {
  Object.assign(window, { casual: { get game() { return game }, get robot() { return robot }, get world() { return world }, pivot, camera, renderer, scene, update, Vector3, Quaternion } })
}
