import {
  DirectionalLight, HemisphereLight, MathUtils, PerspectiveCamera, Quaternion, Raycaster, Scene, Vector2, Vector3,
  WebGLRenderer,
} from 'three'
import { Controls } from './controls.ts'
import { Game } from './game.ts'
import type { Phase } from './game.ts'
import { level1 } from './level.ts'
import { Robot } from './robot.ts'
import { World } from './world.ts'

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

const game = new Game(level1)
const world = new World(level1)
const robot = new Robot(level1.surface)
world.object.add(robot.object)
scene.add(world.object)

const raycaster = new Raycaster()
const controls = new Controls(renderer.domElement, world.object, (x, y) => {
  raycaster.setFromCamera(new Vector2((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2), camera)
  const hit = raycaster.intersectObject(world.shape)[0]
  if (!hit || game.phase !== 'playing') return
  game.walkTo(world.object.worldToLocal(hit.point))
  world.showPath(game.path, game.battery)
  $('#hint').classList.add('off')
})

let shown: Phase = 'playing'
let resultTimer = 0

function restart() {
  clearTimeout(resultTimer)
  shown = 'playing'
  game.reset()
  robot.place(level1.start, new Vector3(0.3, 0, 1))
  world.hidePath()
  world.celebrating = false
  world.object.rotation.set(0.62, -0.5, 0)
  controls.stop()
  $('#result').hidden = true
}

function showResult() {
  const won = game.phase === 'won'
  const missing = game.lights.length - game.stars
  $('#result h1').textContent = won ? (missing ? '¡Nivel superado!' : '¡Perfecto!') : 'Sin batería'
  $('#result p').textContent = won
    ? missing
      ? `Te ${missing === 1 ? 'falta una luz' : `faltan ${missing} luces`} por encender.`
      : 'Has encendido las tres luces.'
    : 'El robot se ha dormido. Mirar es gratis: gira la forma y planea la ruta.'
  $('#again').textContent = won ? 'Jugar otra vez' : 'Reintentar'
  $('#stars').hidden = !won
  $('#stars').ariaLabel = `${game.stars} de ${game.lights.length} estrellas`
  $('#stars').querySelectorAll('span').forEach((star, i) => star.classList.toggle('on', i < game.stars))
  $('#result').hidden = false
  $('#again').focus({ preventScroll: true })
}

function updateHud() {
  const charge = Math.max(0, game.charge)
  const bar = $('#battery i')
  bar.style.width = `${charge * 100}%`
  bar.style.background = charge < 0.25 ? '#ff7a5c' : '#7df3ff'
  $('#battery').ariaValueNow = String(Math.round(charge * 100))
  $('#lights').ariaLabel = `${game.stars} de ${game.lights.length} luces encendidas`
  $('#lights').querySelectorAll('b').forEach((light, i) => light.classList.toggle('on', i < game.stars))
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
    robot.mood = shown === 'won' ? 'happy' : 'asleep'
    world.celebrating = shown === 'won'
    resultTimer = window.setTimeout(showResult, 1500)
  }

  // Caminando mira hacia donde va; quieto, se gira hacia la cámara.
  const look = game.path.length
    ? game.path[Math.min(3, game.path.length - 1)].clone().sub(game.position)
    : world.object.worldToLocal(camera.position.clone()).sub(game.position)
  robot.position.copy(game.position)
  robot.charge = game.charge
  if (look.lengthSq() > 1e-8) look.normalize()
  robot.update(dt, look)
  world.update(dt)
  updateHud()
}

function resize() {
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
  renderer.setSize(innerWidth, innerHeight, false)
  camera.aspect = innerWidth / innerHeight
  // La forma cabe siempre entera, en vertical y en horizontal.
  const vertical = MathUtils.degToRad(camera.fov / 2)
  const horizontal = Math.atan(Math.tan(vertical) * camera.aspect)
  camera.position.z = 2.55 / Math.sin(Math.min(vertical, horizontal))
  camera.updateProjectionMatrix()
}

addEventListener('resize', resize)
$('#restart').addEventListener('click', restart)
$('#again').addEventListener('click', restart)
resize()
restart()

let last = performance.now()
renderer.setAnimationLoop((now) => {
  const dt = Math.min(0.05, (now - last) / 1000)
  last = now
  if (dt <= 0) return
  update(dt)
  renderer.render(scene, camera)
})

// Acceso para pruebas manuales; no se incluye en la versión publicada.
if (import.meta.env.DEV) {
  Object.assign(window, { casual: { game, robot, world, camera, renderer, scene, update, Vector3, Quaternion } })
}
