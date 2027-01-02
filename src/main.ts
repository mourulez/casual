import {
  DirectionalLight, Group, HemisphereLight, MathUtils, PerspectiveCamera, Quaternion, Scene, Vector2, Vector3, WebGLRenderer,
} from 'three'
import { Confetti } from './confetti.ts'
import { Controls } from './controls.ts'
import { FULL, Game } from './game.ts'
import type { Defeat } from './game.ts'
import { Ghost } from './ghost.ts'
import { levels } from './level.ts'
import type { Level } from './level.ts'
import { Menu } from './menu.ts'
import { Portrait } from './portrait.ts'
import { colorOf, gateOf, groupOf, Progress } from './progress.ts'
import { BODY_HEIGHT, Robot } from './robot.ts'
import { Silhouette } from './shade.ts'
import { World } from './world.ts'

const LOW_BATTERY = 0.25
/** Hueco alrededor de la forma para que el robot quepa en pantalla al asomarse por el borde. */
const VIEW_MARGIN = 0.32
/** Hasta dónde llega el robot en lo alto del vuelo, medido desde el centro de la pantalla. */
const VIEW_TOP = 5.06
/** Lo que se ve a los lados como mucho: una forma más ancha puede salirse, porque el robot está siempre en el centro. */
const VIEW_WIDE = 3.36
/** Lo que ocupa el robot por encima de sus pies, y lo cerca que puede quedar del borde de arriba, con la batería encima: en píxeles y en parte de la pantalla. */
const HEAD_ROOM = 0.8
const HEAD_MARGIN = 54
const HEAD_SHARE = 0.13
/** Lo que queda la batería por encima del centro del cuerpo, en la pantalla. */
const BATTERY_LIFT = 0.62

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!

const scene = new Scene()
const camera = new PerspectiveCamera(30, 1, 0.1, 50)
const renderer = new WebGLRenderer({ canvas: $<HTMLCanvasElement>('#scene'), antialias: true, alpha: true })

scene.add(new HemisphereLight('#fff4ea', '#b79ac0', 2.1))
// No da sombras: la del robot cae siempre recta hacia el suelo (`Silhouette`).
const sun = new DirectionalLight('#fff0dc', 2.4)
sun.position.set(-2.5, 5, 7)
scene.add(sun)

/** Lo que gira para que el robot no se mueva de su sitio en la pantalla; dentro va el nivel actual. */
const pivot = new Group()
scene.add(pivot)

const progress = new Progress(browserStorage())
/** Con `#debug` se puede entrar a todos los niveles desde el listado. Lo demás funciona como siempre. */
let debug = false
let levelIndex = levelFromAddress()
let { game, world, robot, ghost, silhouette } = build()

const controls = new Controls(renderer.domElement, (on) => {
  if (!on || !paused) game.thrust(on)
}, () => {
  if (!paused) game.spin()
})

/** Ya ha empezado el final, bueno o malo. */
let ended = false
/** Ya ha salido la caja del final. */
let announced = false
let paused = false

/**
 * El nivel va en la dirección (…/#2): así se puede recargar o compartir sin perderlo, y probar cualquiera aunque
 * siga bloqueado en el listado. Sin número, se sigue por donde se iba. Con `#reset` se borra el progreso.
 */
function levelFromAddress() {
  if (location.hash === '#reset') {
    progress.reset()
    // Se quita de la dirección: recargar después no debe borrar otra vez.
    history.replaceState(null, '', '#1')
  }
  const [, flag, number] = /^#(debug)?\/?(\d*)$/.exec(location.hash) ?? []
  debug = Boolean(flag)
  const index = Number(number) - 1
  return levels[index] ? index : progress.current(levels.length)
}

const canOpen = (index: number) => Boolean(levels[index]) && (debug || progress.unlocked(index))

/** Con las cookies bloqueadas, hasta leer `localStorage` falla: se juega sin guardar. */
function browserStorage() {
  try {
    return localStorage
  } catch {
    return undefined
  }
}

function build() {
  const level = levels[levelIndex]
  document.body.style.setProperty('--sky', colorOf(levelIndex))
  const game = new Game(level)
  const world = new World(level)
  const robot = new Robot({ ...level, surface: game.surface })
  const ghost = new Ghost(robot.object, world.solids)
  const silhouette = new Silhouette(robot.object, world.shade)
  world.object.add(robot.object)
  pivot.add(world.object)
  return { game, world, robot, ghost, silhouette }
}

function startLevel(index: number) {
  closeMenu()
  levelIndex = index
  history.replaceState(null, '', `#${debug ? 'debug/' : ''}${index + 1}`)
  world.dispose()
  ghost.dispose()
  silhouette.dispose()
  ;({ game, world, robot, ghost, silhouette } = build())
  resize()
  restart()
}

const confetti = new Confetti($<HTMLCanvasElement>('#confetti'))
const portrait = new Portrait($<HTMLCanvasElement>('#portrait'))
let panelTimers: number[] = []

const TITLES = { pause: 'Pausa', won: '¡Nivel superado!', lost: '¡Sin batería!', dead: '¡Achicharrado!', shocked: '¡Electrocutado!' }
/** Consejo para la próxima vez. */
const ADVICE = { dead: 'La lava mata. Crúzala volando.', shocked: 'El agua da calambre. Crúzala volando o en las plataformas.' }

/** La misma caja sirve para la pausa, el final y las derrotas. */
function openPanel(kind: 'pause' | 'won' | Defeat) {
  // Si otra caja aún se estaba cerrando, su temporizador escondería esta.
  clearPanelEffects()
  const panel = $('#panel')
  panel.dataset.kind = kind
  panel.classList.remove('closing')
  for (const element of [$('.card'), $('#panel-title')]) element.classList.remove('hit')
  const won = kind === 'won'
  const ahead = levelIndex + 1
  const nextOpen = canOpen(ahead)
  const note = kind === 'dead' || kind === 'shocked' ? ADVICE[kind] : won && !nextOpen ? whyClosed(ahead) : ''
  const canRecharge = kind === 'lost' && !game.recharged
  $('#panel-title').textContent = TITLES[kind]
  $('#panel p').textContent = note
  $('#panel p').hidden = !note
  $('#continue').hidden = kind !== 'pause'
  $('#recharge').hidden = !canRecharge
  // También en pausa o al perder, si se está repitiendo un nivel ya superado.
  $('#next').hidden = !nextOpen
  // Un solo botón destacado, que va el primero.
  const main = kind === 'pause' ? 'continue' : canRecharge ? 'recharge' : won && nextOpen ? 'next' : 'retry'
  for (const button of document.querySelectorAll('.body button')) button.classList.toggle('main', button.id === main)
  panel.hidden = false
  if (kind === 'won') countStars()
  else portrait.show(kind)
  panel.focus({ preventScroll: true })
}

/** Por qué no se puede seguir al nivel siguiente tras superar este. */
function whyClosed(index: number) {
  if (!levels[index]) return 'Muy pronto habrá más niveles.'
  return `Reúne ${gateOf(groupOf(index))} estrellas para abrir el nivel\u00a0${index + 1}. Tienes ${progress.total}.`
}

const menu = new Menu($('#menu'), progress, canOpen, startLevel)

/** Se abre encima de la caja de pausa o de final, que sigue ahí al volver. */
function openMenu() {
  $('#panel').inert = true
  menu.open(levelIndex)
}

function closeMenu() {
  $('#panel').inert = false
  menu.close()
}

function clearPanelEffects() {
  panelTimers.forEach(clearTimeout)
  panelTimers = []
  confetti.clear()
}

function closePanel() {
  clearPanelEffects()
  const panel = $('#panel')
  if (panel.hidden) return
  panel.classList.add('closing')
  panelTimers.push(window.setTimeout(() => (panel.hidden = true), 180))
}

/** Las estrellas caen de una en una en sus huecos, cada una con más confeti que la anterior. */
function countStars() {
  $('#stars').ariaLabel = `${game.stars} de ${game.taken.length} estrellas`
  const slots = [...$('#stars').children]
  slots.forEach((slot) => slot.classList.remove('on'))
  const later = (seconds: number, action: () => void) => panelTimers.push(window.setTimeout(action, seconds * 1000))
  for (let i = 0; i < game.stars; i++) {
    const start = 0.55 + i * 0.5
    later(start, () => slots[i].classList.add('on'))
    // Al tocar el hueco.
    later(start + 0.29, () => {
      const { left, top, width, height } = slots[i].getBoundingClientRect()
      confetti.burst(left + width / 2, top + height / 2, 30 + i * 35)
      replay($('.card'), 'hit')
    })
  }
  const end = 0.55 + game.stars * 0.5
  later(end + 0.1, () => {
    if (game.stars === 0) confetti.burst(innerWidth / 2, innerHeight * 0.3, 14)
    if (game.stars === game.taken.length) {
      $('#panel-title').textContent = '¡Perfecto!'
      confetti.rain(220)
    }
    replay($('#panel-title'), 'hit')
  })
}

function replay(element: HTMLElement, name: string) {
  element.classList.remove(name)
  void element.offsetWidth
  element.classList.add(name)
}

function setPaused(value: boolean) {
  paused = value
  $('#pause').hidden = paused
  if (paused) openPanel('pause')
  else closePanel()
}

/** Al empezar le da la espalda al panel solar, que está enchufado ahí. */
const facing = ({ start, charger }: Level) => (charger ? start.clone().sub(charger) : new Vector3(0.3, 0, 1))

function restart() {
  ended = announced = false
  document.body.classList.remove('dark')
  game.reset()
  robot.place(game.level.start, facing(game.level))
  world.reset()
  controls.stop()
  course = null
  elevation = HEIGHTS.ground
  pivot.quaternion.identity()
  follow(1)
  setPaused(false)
}

/** Aquí irá el anuncio en vídeo. Mientras no haya proveedor de anuncios, las estrellas son gratis. */
async function watchVideo() {}

async function recharge() {
  await watchVideo()
  game.recharge()
  if (game.phase !== 'playing') return
  ended = announced = false
  robot.mood = 'normal'
  document.body.classList.remove('dark')
  $('#battery').classList.add('charging')
  setTimeout(() => $('#battery').classList.remove('charging'), 900)
  setPaused(false)
}

async function buyStar() {
  await watchVideo()
  progress.buyStar()
  menu.refresh()
  replay($('.total'), 'hit')
}

/** Las estrellas que lleva cogidas, sin decir cuáles. */
function updateCount() {
  const label = `${game.stars} de ${game.taken.length} estrellas`
  if ($('#count').ariaLabel === label) return
  $('#count').ariaLabel = label
  ;[...$('#count').children].forEach((slot, i) => slot.classList.toggle('on', i < game.stars))
}

/** La batería va encima del robot, siempre derecha y del mismo tamaño. */
function pinBattery() {
  const body = pivot.localToWorld(game.position.clone().addScaledVector(game.up, BODY_HEIGHT))
  const { x, y } = body.add(new Vector3(0, BATTERY_LIFT, 0)).project(camera)
  $('#battery').style.translate = `${((1 + x) / 2) * innerWidth}px ${((1 - y) / 2) * innerHeight}px`
}

function updateBattery() {
  const battery = game.battery / FULL
  // Al ganar, la bandera ondea ahí mismo; electrocutado o quemado, ya no dice nada.
  $('#battery').classList.toggle('off', game.phase !== 'playing' && game.phase !== 'lost')
  $('#battery i').style.width = `${battery * 100}%`
  $('#battery').classList.toggle('low', battery <= LOW_BATTERY)
  $('#battery').ariaValueNow = String(Math.round(battery * 100))
}

function update(dt: number) {
  const { flight } = game
  const { airborne, speed } = flight
  controls.airborne = airborne
  controls.update(dt)
  const before = game.position.clone()
  const whole = game.cacti.filter(({ broken }) => broken === null)
  const { hurt, battery } = game
  if (game.phase === 'playing') game.move(headingOf(controls.flow), controls.flow.length() * dt)
  const upright = game.up
  game.update(dt)
  before.applyQuaternion(game.ridden)
  robot.ride(game.ridden)
  if (game.tumbled) {
    robot.tumble()
    if (flight.airborne) course = null
    else {
      // Al agarrarse a una pared con el dedo empujando hacia ella, sigue recto: hacia arriba.
      course?.heading.applyQuaternion(new Quaternion().setFromUnitVectors(upright, game.up))
      controls.grab()
    }
  }
  if (game.phase === 'playing') follow(1 - Math.exp(-14 * dt))
  else finish(game.phase)

  const { ground } = game
  if (!airborne && flight.airborne) {
    world.puff(ground, flight.thrusting ? 2.2 : 1.3)
    $('#hint').classList.add('off')
  }
  if (airborne && !flight.airborne) {
    robot.land(Math.abs(speed))
    world.puff(ground, 0.9)
  }
  for (const cactus of whole) if (cactus.broken !== null) world.shatter(cactus)
  if (hurt === null && game.hurt !== null) {
    world.puff(ground, 1)
    replay($('#battery'), 'hit')
  } else if (game.battery > battery) replay($('#battery'), 'fed')
  if (flight.airborne && flight.thrusting) world.exhaust(dt, game.position, ground.normal)
  world.float(game.rafts)
  world.castShade(game.shadow)
  game.taken.forEach((taken, i) => taken && world.take(i))
  world.update(dt, ground)
  world.tend(dt, game.cacti, game.bolts, game.position, game.up)

  // Mira hacia donde va; quieto, se queda como estaba.
  const moved = game.position.clone().sub(before).sub(game.carried).projectOnPlane(ground.normal)
  const look = moved.length() > 0.25 * dt ? moved.normalize() : new Vector3()
  robot.carry(game.carried)
  robot.position.copy(game.position)
  robot.charge = game.battery / FULL
  robot.airborne = flight.airborne
  robot.thrusting = flight.thrusting
  robot.falling = flight.falling
  robot.spin = flight.spin
  robot.hurt = game.hurt
  robot.blow.copy(game.blow)
  robot.update(dt, look)
  world.charge(dt, game.plugged ? robot.port : null)
  world.rustle(dt, game.position.clone().addScaledVector(game.up, BODY_HEIGHT))
  updateBattery()
  updateCount()
}

/** Ha llegado a la bandera o ha perdido. La caja sale en cuanto acaba su animación, y al ganar, cuando queda centrado. */
function finish(how: 'won' | Defeat) {
  if (!ended) {
    ended = true
    robot.mood = how === 'won' ? 'happy' : how === 'lost' ? 'asleep' : how
    if (how === 'won') {
      progress.record(levelIndex, game.stars)
      world.celebrate(game.position)
    } else document.body.classList.add('dark')
    if (how === 'shocked') world.electrify(game.position)
    $('#pause').hidden = true
  }
  if (!announced && robot.settled && (how !== 'won' || game.centered)) {
    announced = true
    openPanel(how)
  }
}

const TO_CAMERA = new Vector3(0, 0, 1)
/** Rumbo que llevaba el robot, con el dedo y lo que era arriba entonces, para seguir recto al doblar una esquina. */
let course: { finger: Vector2; last: Vector2; touch: number; up: Vector3; heading: Vector3 } | null = null
/** Lo que tiene que cambiar el dedo para que el robot vuelva a hacerle caso tal como se ve en pantalla. */
const NEW_COURSE = 0.6
const SAME_FACE = 0.03

/**
 * Hacia dónde va: hacia donde apunta el dedo en la pantalla, también boca abajo. Si al andar cambia de cara y el dedo no
 * se ha movido, sigue recto: empujando hacia la pared, sube por ella y sale por el techo.
 */
function headingOf({ x, y }: Vector2): Vector3 {
  const { up, gravity } = game
  const finger = new Vector2(x, -y)
  if (finger.length() < 1e-3) return new Vector3()
  finger.normalize()
  const lean = up.dot(gravity)
  // En un rincón cuenta como si ya estuviera en el suelo o en el techo.
  const flat = Math.abs(lean) > 0.35 ? gravity.multiplyScalar(Math.sign(lean)) : up.clone().projectOnPlane(gravity).normalize()
  const direct = () => new Vector3(finger.x, finger.y, 0)
    .applyQuaternion(new Quaternion().setFromUnitVectors(TO_CAMERA, flat.applyQuaternion(pivot.quaternion)))
    .applyQuaternion(pivot.quaternion.clone().invert()).projectOnPlane(up).normalize()
  if (!course || course.touch !== controls.touches || Math.abs(course.finger.angleTo(finger)) > NEW_COURSE) {
    course = { finger, last: finger, touch: controls.touches, up, heading: direct() }
  } else if (course.up.angleTo(up) < SAME_FACE) {
    Object.assign(course, { finger, last: finger, heading: direct() })
  } else {
    const turned = Math.atan2(course.last.cross(finger), course.last.dot(finger))
    course.last = finger
    course.heading.projectOnPlane(up).normalize().applyAxisAngle(up, turned)
  }
  return course.heading.clone()
}

/** Desde cuánto por encima del horizonte se ve al robot, en radianes, según lo que pise: el suelo, una pared o un techo. */
const HEIGHTS = { ground: Math.PI / 2 - 0.72, wall: 0.05, hung: -0.42 }
/** Lo que puede apartarse la cámara del frente de una pared por la que anda. */
const WALL_SLACK = 0.9
let elevation = HEIGHTS.ground

/**
 * El robot se queda en su sitio de la pantalla y gira la forma; además sube o baja, y rodea lo justo, para ver lo que
 * pisa. Todo con calma: nunca hay un cambio de golpe.
 */
function follow(ease: number) {
  const { up, gravity } = game
  const front = up.clone().projectOnPlane(gravity)
  // En el suelo da igual desde dónde se mire.
  const slack = MathUtils.lerp(Math.PI, WALL_SLACK, MathUtils.smoothstep(front.length(), 0.35, 0.9))
  const lean = up.dot(gravity)
  const wanted = MathUtils.lerp(HEIGHTS.wall, lean > 0 ? HEIGHTS.ground : HEIGHTS.hung, Math.abs(lean))
  const slow = 1 - (1 - ease) ** 0.36
  elevation += (wanted - elevation) * slow
  const axis = new Vector3(0, Math.cos(elevation), Math.sin(elevation))
  const seen = gravity.applyQuaternion(pivot.quaternion)
  pivot.quaternion.premultiply(new Quaternion().slerp(new Quaternion().setFromUnitVectors(seen, axis), ease))
  front.applyQuaternion(pivot.quaternion).projectOnPlane(axis)
  if (front.lengthSq() > 1e-3) {
    const camera = TO_CAMERA.clone().projectOnPlane(axis)
    const away = Math.atan2(front.clone().cross(camera).dot(axis), front.dot(camera))
    const excess = Math.sign(away) * Math.max(0, Math.abs(away) - slack)
    pivot.quaternion.premultiply(new Quaternion().setFromAxisAngle(axis, excess * slow))
  }
  pivot.quaternion.normalize()
}

function resize() {
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
  renderer.setSize(innerWidth, innerHeight, false)
  camera.aspect = innerWidth / innerHeight
  // La forma cabe siempre entera, centrada.
  const margin = 12
  const size = Math.min(innerWidth, innerHeight - 2 * margin)
  const center = innerHeight / 2
  const angle = Math.atan((size / innerHeight) * Math.tan(MathUtils.degToRad(camera.fov / 2)))
  // Al volar sube por encima de la forma: en apaisado hay que alejarse para que no se salga por arriba.
  const radius = Math.max(Math.min(world.radius, VIEW_WIDE), (VIEW_TOP * size) / 2 / (center - margin))
  camera.position.z = (radius + VIEW_MARGIN) / Math.sin(angle)
  middle = center
  frame()
}

/** Altura de la pantalla donde queda el centro de la forma. */
let middle = 0

/** Coloca la vista. Si el robot sube mucho, la forma baja lo justo para que no se salga por arriba. */
function frame() {
  const place = (y: number) => {
    camera.setViewOffset(innerWidth, innerHeight, 0, innerHeight / 2 - y, innerWidth, innerHeight)
    camera.updateProjectionMatrix()
  }
  place(middle)
  const head = pivot.localToWorld(game.position.clone().addScaledVector(game.up, HEAD_ROOM)).project(camera)
  const over = Math.max(HEAD_MARGIN, innerHeight * HEAD_SHARE) - ((1 - head.y) / 2) * innerHeight
  if (over > 0) place(middle + over)
}

addEventListener('resize', resize)
// Dejar pulsado es un gesto del juego.
addEventListener('contextmenu', (e) => e.preventDefault())
$('#pause').addEventListener('click', () => setPaused(true))
$('#continue').addEventListener('click', () => setPaused(false))
$('#retry').addEventListener('click', restart)
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return
  if (menu.isOpen) closeMenu()
  else if (game.phase === 'playing') setPaused(!paused)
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
$('#next').addEventListener('click', () => startLevel(levelIndex + 1))
$('#recharge').addEventListener('click', recharge)
$('#levels').addEventListener('click', openMenu)
$('#back').addEventListener('click', closeMenu)
$('#buy').addEventListener('click', buyStar)
addEventListener('hashchange', () => {
  const choose = choosing()
  startLevel(levelFromAddress())
  if (choose) chooseLevel()
})
resize()
restart()
if (choosing()) chooseLevel()

/** Con `#debug` a secas se abre el listado para elegir. */
function choosing() {
  return location.hash === '#debug'
}

function chooseLevel() {
  setPaused(true)
  openMenu()
}

let last = performance.now()
renderer.setAnimationLoop((now) => {
  const dt = Math.min(0.05, (now - last) / 1000)
  last = now
  // El listado tapa la escena entera.
  if (dt <= 0 || menu.isOpen) return
  if (!paused) update(dt)
  if (!$('#panel').hidden && $('#panel').dataset.kind !== 'won') portrait.update(dt)
  frame()
  pinBattery()
  silhouette.prepare(renderer, world.object, game.position)
  ghost.prepare(renderer, camera)
  renderer.render(scene, camera)
})

// Acceso para pruebas manuales; no se incluye en la versión publicada.
if (import.meta.env.DEV) {
  Object.assign(window, { casual: { get game() { return game }, get robot() { return robot }, get world() { return world }, pivot, camera, renderer, scene, update } })
}
