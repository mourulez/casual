import {
  DirectionalLight, Group, HemisphereLight, MathUtils, PerspectiveCamera, Quaternion, Raycaster, Scene, Vector2, Vector3,
  WebGLRenderer,
} from 'three'
import { Confetti } from './confetti.ts'
import { Controls } from './controls.ts'
import { Game } from './game.ts'
import type { Phase } from './game.ts'
import { Ghost } from './ghost.ts'
import { Silhouette } from './shade.ts'
import { levels, trials } from './level.ts'
import type { Grip } from './level.ts'
import { Menu } from './menu.ts'
import { Portrait } from './portrait.ts'
import { colorOf, gateOf, groupOf, Progress } from './progress.ts'
import { BODY_HEIGHT, Robot } from './robot.ts'
import { World } from './world.ts'
import type { Target } from './world.ts'

const LOW_BATTERY = 0.25
/** Hueco alrededor de la forma para que el robot quepa en pantalla al asomarse por el borde. */
const VIEW_MARGIN = 0.32

/** Margen del dedo, en píxeles, alrededor de una estrella o de la bandera. Fuera de la forma no hay otro destino posible. */
const FINGER_ON_SHAPE = 26
const FINGER_OUTSIDE = 44
/** Hacia dónde empuja el dedo la bandera: de lado, que es como mejor se ve doblarse. */
const NUDGE = new Vector3(-1, 0, -0.4)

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

const progress = new Progress(browserStorage())
/** Con `#debug` se puede entrar a todos los niveles desde el listado. Lo demás funciona como siempre. */
let debug = false
/** Nombre del nivel de prueba que se está jugando, si es uno: `#cubo`, `#vuelo`… No están en el listado ni cuentan para el progreso. */
let trial = ''
const TRIAL_SKY = '#8fc3ea'
/** Donde girar la forma mueve al robot, él se queda aquí: de frente y algo de perfil, para apreciar la altura. */
const FLIGHT_VIEW = new Vector3(0, Math.sin(0.72), Math.cos(0.72))
/** Hasta dónde llega el robot en lo alto del vuelo, medido desde el centro de la pantalla. */
const FLIGHT_TOP = 3.8
/** Lo que se ve a los lados: una plataforma alta puede salirse, porque el robot está siempre en el centro. */
const FLIGHT_WIDE = 2.1
/** Lo que ocupa el robot por encima de sus pies, y lo cerca que puede quedar del borde de arriba, en píxeles. */
const HEAD_ROOM = 0.8
const HEAD_MARGIN = 24
/** Donde el robot se agarra a todo la forma no gira con él: solo se inclina esto, lo justo para ver de frente lo que pisa. */
const GRIP_TILT = 0.42
const TO_CAMERA = new Vector3(0, 0, 1)
/** Lo que se ve a los lados en esos niveles. */
const GRIP_WIDE = 2.95
const GROUND_HINT = $('#hint').innerHTML
const FLIGHT_HINT = 'Desliza el dedo y mantenlo para que el robot no pare de andar.<br />Deja pulsado sin mover para despegar y desliza para volar.'
const GRIP_HINT = 'Sube por la pared y anda boca abajo por el techo.<br />Deja pulsado sin mover para soltarte, y en el suelo, para despegar.'
let levelIndex = levelFromAddress()
let { game, world, robot, ghost, silhouette } = build()

const raycaster = new Raycaster()
const controls = new Controls(renderer.domElement, pivot, (x, y) => {
  raycaster.setFromCamera(new Vector2((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2), camera)
  const hit = raycaster.intersectObjects(solids(), false)[0]
  if (world.ball) {
    const [touch] = raycaster.intersectObject(world.ball.mesh, false)
    if (touch && !(hit && hit.distance < touch.distance)) {
      world.ball.tap(world.object.worldToLocal(touch.point))
      return
    }
  }
  const touched = hit && (hit.object === world.platform ? 'platform' : world.object.worldToLocal(hit.point))
  const target = pickPending(x, y, hit ? FINGER_ON_SHAPE : FINGER_OUTSIDE) ?? touched
  if (game.flight || !target || game.phase !== 'playing') return
  if (target === game.level.goal) world.nudgeFlag(NUDGE.clone().transformDirection(world.object.matrixWorld.clone().invert()))
  if (target === 'platform') game.board()
  else game.walkTo(target)
  if (game.path.length) world.showPath(game.path, game.hazardAhead)
  else world.hidePath()
  $('#hint').classList.add('off')
}, (on) => {
  if (on && (game.phase !== 'playing' || paused)) return
  game.thrust(on)
  if (on) world.hidePath()
})

const solids = () => world.solids

/** La estrella o la bandera visible más cercana al dedo: sobresalen de la superficie, así que el toque puede caer detrás o fuera de la forma. */
function pickPending(x: number, y: number, reach: number): Target | undefined {
  let best: Target | undefined
  for (const { seen, point } of world.pending) {
    const place = world.object.localToWorld(seen.clone())
    const screen = place.clone().project(camera)
    const distance = Math.hypot(((screen.x + 1) / 2) * innerWidth - x, ((1 - screen.y) / 2) * innerHeight - y)
    if (distance >= reach) continue
    raycaster.setFromCamera(new Vector2(screen.x, screen.y), camera)
    const cover = raycaster.intersectObjects(solids(), false)[0]
    if (cover && cover.distance < raycaster.ray.origin.distanceTo(place) - 0.12) continue
    best = point
    reach = distance
  }
  return best
}

/** Giro de la forma en el fotograma anterior. */
let shown: Phase = 'playing'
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
  const name = location.hash.slice(1)
  trial = Object.hasOwn(trials, name) ? name : ''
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
  const level = trial ? trials[trial] : levels[levelIndex]
  document.body.style.setProperty('--sky', trial ? TRIAL_SKY : colorOf(levelIndex))
  const [game, world, robot] = [new Game(level), new World(level), new Robot(level)]
  const ghost = new Ghost(robot.object, world.solids)
  const silhouette = world.shade && new Silhouette(robot.object, world.shade)
  const parts = { game, world, robot, ghost, silhouette }
  parts.world.object.add(parts.robot.object)
  pivot.add(parts.world.object)
  return parts
}

/** Del listado siempre se sale a un nivel normal. */
function openLevel(index: number) {
  trial = ''
  startLevel(index)
}

function startLevel(index: number) {
  closeMenu()
  levelIndex = index
  history.replaceState(null, '', trial ? `#${trial}` : `#${debug ? 'debug/' : ''}${index + 1}`)
  world.dispose()
  ghost.dispose()
  silhouette?.dispose()
  ;({ game, world, robot, ghost, silhouette } = build())
  resize()
  restart()
}

type PanelKind = 'pause' | Exclude<Phase, 'playing'>

const confetti = new Confetti($<HTMLCanvasElement>('#confetti'))
const portrait = new Portrait($<HTMLCanvasElement>('#portrait'))
let panelTimers: number[] = []

/** La misma caja sirve para la pausa, el éxito y los dos finales malos. */
function openPanel(kind: PanelKind) {
  // Si otra caja aún se estaba cerrando, su temporizador escondería esta.
  clearPanelEffects()
  const panel = $('#panel')
  panel.dataset.kind = kind
  panel.classList.remove('closing')
  for (const element of [$('.card'), $('#panel-title')]) element.classList.remove('hit')
  const won = kind === 'won'
  $('#panel h1').textContent = { pause: 'Pausa', won: trial ? '¡Has llegado!' : '¡Nivel superado!', lost: '¡Sin batería!', dead: '¡Achicharrado!', shocked: '¡Electrocutado!' }[kind]
  const advice = {
    dead: trial ? 'La lava mata. Crúzala volando: el aro marca dónde vas a aterrizar.' : 'La lava mata. Si se enciende al marcar el camino, toca otro sitio antes de que llegue.',
    shocked: 'El rayo va y viene. Espera cerca y cruza en cuanto se apague.',
  }
  const destroyed = kind === 'dead' || kind === 'shocked'
  const ahead = levelIndex + 1
  const nextOpen = !trial && canOpen(ahead)
  const note = destroyed ? advice[kind] : won && !nextOpen && !trial ? whyClosed(ahead) : ''
  $('#panel p').textContent = note
  $('#panel p').hidden = !note
  const canRecharge = kind === 'lost' && !game.recharged
  $('#continue').hidden = kind !== 'pause'
  $('#recharge').hidden = !canRecharge
  // Sale en todas las cajas, también al perder repitiendo un nivel ya superado.
  $('#next').hidden = !nextOpen && !trial
  $('#next').textContent = trial ? 'Otro nivel de prueba' : 'Siguiente nivel'
  // Un solo botón destacado, que va el primero.
  const main = kind === 'pause' ? 'continue' : canRecharge ? 'recharge' : won && nextOpen ? 'next' : 'retry'
  for (const button of document.querySelectorAll('.body button')) button.classList.toggle('main', button.id === main)
  panel.classList.toggle('landed', won && Boolean(trial))
  if (kind !== 'won') portrait.show(kind)
  else if (trial) portrait.show('landed')
  panel.hidden = false
  if (won) countStars()
  panel.focus({ preventScroll: true })
}

/** Por qué no se puede seguir al nivel siguiente tras superar este. */
function whyClosed(index: number) {
  if (!levels[index]) return 'Muy pronto habrá más niveles.'
  return `Reúne ${gateOf(groupOf(index))} estrellas para abrir el nivel\u00a0${index + 1}. Tienes ${progress.total}.`
}

const menu = new Menu($('#menu'), progress, { exists: (index) => Boolean(levels[index]), open: canOpen }, openLevel)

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
  // Solo aquí se ve cuántas había: durante la partida es parte del misterio.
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
    if (game.stars === game.taken.length && !trial) {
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

function restart() {
  shown = 'playing'
  game.reset()
  robot.surface = game.footing
  robot.place(game.level.start, new Vector3(0.3, 0, 1))
  world.hidePath()
  world.reset()
  pivot.rotation.set(...game.level.view, 0)
  controls.stop()
  controls.drive = null
  // Donde se vuela, las sombras no son de esta luz: caen rectas hacia el suelo.
  sun.castShadow = !game.flight
  if (game.flight) {
    elevation = HEIGHTS.open
    course = null
    face(1)
  }
  $('#hint').innerHTML = game.clings ? GRIP_HINT : trial ? FLIGHT_HINT : GROUND_HINT
  document.body.classList.remove('dark')
  setPaused(false)
}

/** Aquí irá el anuncio en vídeo. Mientras no haya proveedor de anuncios, la recarga y las estrellas son gratis. */
async function watchVideo() {}

async function recharge() {
  await watchVideo()
  game.recharge()
  if (game.phase !== 'playing') return
  shown = 'playing'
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

function updateBattery() {
  const charge = Math.max(0, game.charge)
  $('#battery i').style.width = `${charge * 100}%`
  $('#battery').classList.toggle('low', charge <= LOW_BATTERY)
  $('#battery').ariaValueNow = String(Math.round(charge * 100))
}

function update(dt: number) {
  controls.update(dt)
  const walking = game.path.length > 0
  const before = game.position.clone()
  if (game.flight) fly(dt)
  else game.update(dt)
  game.taken.forEach((taken, i) => taken && world.take(i))
  if (walking) {
    if (game.path.length) world.trimPath(game.remaining)
    else world.hidePath()
  }
  if (game.phase !== shown) {
    shown = game.phase
    robot.mood = shown === 'won' ? 'happy' : shown === 'lost' ? 'asleep' : shown === 'playing' ? 'normal' : shown
    if (shown === 'dead') world.burn()
    if (shown === 'won') {
      if (!trial) progress.record(levelIndex, game.stars)
      world.celebrate(game.position)
    } else document.body.classList.add('dark')
    $('#pause').hidden = true
    announced = false
  }

  // Caminando mira hacia donde va; quieto, se gira hacia la cámara, salvo donde se mueve girando la forma: ahí se queda como estaba.
  const flown = game.position.clone().sub(before).sub(game.flight ? game.carried : new Vector3())
  const look = game.ahead
    ? game.ahead.clone().sub(game.position)
    : game.flight
    ? flown.projectOnPlane(game.ground.normal).length() > 0.25 * dt ? flown : new Vector3()
    : world.object.worldToLocal(camera.position.clone()).sub(game.position)
  robot.surface = game.footing
  robot.carry(game.carried)
  if (game.tumbled) {
    robot.tumble()
    if (game.flight?.airborne) course = null
  }
  robot.position.copy(game.position)
  robot.charge = game.charge
  robot.wading = game.wading
  robot.doomed = game.hazardAhead < Infinity
  if (look.lengthSq() > 1e-8) look.normalize()
  robot.update(dt, look)
  game.turn(robot.turned)
  // La caja del final sale en cuanto acaba su animación.
  if (shown !== 'playing' && !announced && robot.settled && (shown !== 'won' || game.centered)) {
    announced = true
    openPanel(shown)
  }
  if (game.platform) world.movePlatform(game.platform)
  if (game.beam) world.updateBeam(game.beam, dt)
  world.update(dt, game.ground)
  updateBattery()
}

/** Gira a la vez la forma y el robot para dejarlo en su sitio de la pantalla: no cambia dónde está, solo cómo se ve. */
function face(ease: number) {
  const grip = game.level.flight?.grip
  if (grip && !grip.bounds) {
    follow(grip, ease)
    return
  }
  if (grip) {
    // Del suelo al techo pasa por la vista de frente, sin que nada se ponga del revés.
    const { up } = game
    const wanted = new Quaternion().setFromAxisAngle(up.clone().cross(new Vector3(0, 0, 1)).normalize(), Math.min(GRIP_TILT, up.angleTo(new Vector3(0, 0, 1))))
    pivot.quaternion.slerp(wanted, ease)
    return
  }
  const seen = game.position.clone().applyQuaternion(pivot.quaternion).normalize()
  const turn = new Quaternion().setFromUnitVectors(seen, FLIGHT_VIEW)
  pivot.quaternion.premultiply(new Quaternion().slerp(turn, ease)).normalize()
}

/** Rumbo que llevaba el robot, con el dedo y lo que era arriba entonces, para seguir recto al doblar una esquina. */
let course: { finger: Vector2; last: Vector2; touch: number; up: Vector3; heading: Vector3 } | null = null
/** Lo que tiene que cambiar el dedo para que el robot vuelva a hacerle caso tal como se ve en pantalla. */
const NEW_COURSE = 0.6
const SAME_FACE = 0.03

/**
 * Hacia dónde anda agarrado a paredes y techos: hacia donde apunta el dedo en la pantalla, también boca abajo. Si al
 * andar cambia de cara y el dedo no se ha movido, sigue recto: empujando hacia la pared, sube por ella y sale por el techo.
 */
function gripHeading(x: number, y: number): Vector3 {
  const { up } = game
  const finger = new Vector2(x, -y)
  if (finger.length() < 1e-3) return new Vector3()
  finger.normalize()
  const { gravity } = game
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

/** Desde cuánto por encima del horizonte se ve al robot, en radianes, según lo que pise: al aire libre, bajo techado, en una pared y colgado. */
const HEIGHTS = { open: Math.PI / 2 - 0.72, inside: 0.32, wall: 0.05, hung: -0.42 }
/** Lo que puede apartarse la cámara del frente de una pared por la que anda. */
const WALL_SLACK = 0.9
/** A qué distancia de un hueco empieza a prepararse la vista. */
const NOOK_NEAR = 1.5
let elevation = HEIGHTS.open

/**
 * La cámara de un planeta con paredes y techos. Como siempre, el robot se queda en su sitio y gira el planeta; además sube
 * o baja para ver lo que pisa, y si algo lo taparía rodea lo justo. Todo con calma: nunca hay un cambio de golpe.
 */
function follow({ nooks = [] }: Grip, ease: number) {
  const { up, gravity, position } = game
  let inside = 0
  let front = up.clone().projectOnPlane(gravity)
  // En el suelo da igual desde dónde se mire.
  let slack = MathUtils.lerp(Math.PI, WALL_SLACK, MathUtils.smoothstep(front.length(), 0.35, 0.9))
  for (const { turn, room, open, slack: free } of nooks) {
    const body = position.clone().addScaledVector(up, BODY_HEIGHT)
    const back = turn.clone().invert()
    const at = body.clone().applyQuaternion(back)
    at.y = body.length() - game.level.flight!.core.half.y
    const out = at.clone().sub(room.clampPoint(at, new Vector3()))
    const distance = out.length()
    // Por fuera, en el tejado o detrás de una pared, manda lo que pisa.
    const turned = distance > 0.3 ? up.clone().applyQuaternion(back).dot(out.normalize()) : 0
    const near = (1 - MathUtils.smoothstep(distance, 0.05, NOOK_NEAR)) * (1 - MathUtils.smoothstep(turned, 0.3, 0.7))
    if (near <= inside) continue
    inside = near
    if (near > 0.3) {
      // De los sitios desde los que se ve bien, el que quede más cerca de donde ya está.
      const facing = (side: Vector3) => side.clone().applyQuaternion(turn).applyQuaternion(pivot.quaternion).z
      front = open.reduce((a, b) => (facing(b) > facing(a) ? b : a)).clone().applyQuaternion(turn)
      slack = MathUtils.lerp(Math.PI, free, near)
    }
  }
  const lean = up.dot(gravity)
  const ground = MathUtils.lerp(HEIGHTS.open, HEIGHTS.inside, inside)
  const wanted = lean > 0 ? MathUtils.lerp(HEIGHTS.wall, ground, lean) : MathUtils.lerp(HEIGHTS.wall, HEIGHTS.hung, -lean)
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

/** Un paso donde el dedo mueve al robot: camina o vuela, la forma gira para que siga en su sitio y los motores echan humo. */
function fly(dt: number) {
  const flight = game.flight!
  const { airborne, speed } = flight
  if (game.phase === 'playing') {
    // Va hacia donde se aparta el dedo: a la derecha de la pantalla es x, y hacia arriba, alejarse por el suelo.
    const { x, y } = controls.flow
    const heading = game.clings
      ? gripHeading(x, y)
      : new Vector3(x, -y * FLIGHT_VIEW.z, y * FLIGHT_VIEW.y).applyQuaternion(pivot.quaternion.clone().invert())
    game.move(heading, Math.hypot(x, y) * dt)
  }
  const upright = game.up
  game.update(dt)
  // Al agarrarse a una pared con el dedo empujando hacia ella, sigue recto: hacia arriba.
  if (game.tumbled && !flight.airborne) {
    course?.heading.applyQuaternion(new Quaternion().setFromUnitVectors(upright, game.up))
    controls.grab()
  }
  if (game.phase === 'playing') face(1 - Math.exp(-(still() ? 5 : 14) * dt))
  const { ground } = game
  if (!airborne && flight.airborne) {
    if (flight.thrusting) world.puff(ground, 2.2)
    $('#hint').classList.add('off')
  }
  if (airborne && !flight.airborne) {
    robot.land(Math.abs(speed))
    world.puff(ground, 0.9)
  }
  const { point, up, height } = game.shadow
  world.castShade(point, up, height)
  if (flight.airborne && flight.thrusting) world.exhaust(dt, game.position, ground.normal)
  robot.airborne = flight.airborne
  robot.thrusting = flight.thrusting
  robot.falling = flight.airborne && !flight.thrusting && flight.speed <= 0 ? flight.height : Infinity
  controls.drive = game.phase !== 'playing' ? null : flight.airborne ? 'fly' : 'walk'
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
  // Volando sube por encima de la forma: en apaisado hay que alejarse para que no se salga por arriba.
  const zoom = game.level.flight?.zoom ?? 1
  const wide = Math.min(world.radius, FLIGHT_WIDE * zoom)
  // El robot sube lo mismo en un mapa grande: arriba solo crece el propio mapa.
  const top = FLIGHT_TOP + FLIGHT_WIDE * (zoom - 1)
  const radius = still() ? GRIP_WIDE : game.flight ? Math.max(wide, (top * size) / 2 / (center - margin)) : world.radius
  camera.position.z = (radius + VIEW_MARGIN) / Math.sin(angle)
  middle = center
  frame()
}

/** La forma no gira con el robot. */
const still = () => Boolean(game.level.flight?.grip?.bounds)

/** Altura de la pantalla donde queda el centro de la forma. */
let middle = 0

/** Coloca la vista. Volando muy alto, la forma baja lo justo para que el robot no se salga por arriba. */
function frame() {
  const place = (y: number) => {
    camera.setViewOffset(innerWidth, innerHeight, 0, innerHeight / 2 - y, innerWidth, innerHeight)
    camera.updateProjectionMatrix()
  }
  place(middle)
  if (!game.flight || still()) return
  const head = pivot.localToWorld(game.position.clone().addScaledVector(game.up, HEAD_ROOM)).project(camera)
  // Agarrado a un techo pasa mucho rato arriba: que no quede pegado al borde.
  const margin = game.clings ? Math.max(HEAD_MARGIN, innerHeight * 0.13) : HEAD_MARGIN
  const over = margin - ((1 - head.y) / 2) * innerHeight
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
$('#recharge').addEventListener('click', recharge)
$('#next').addEventListener('click', () => {
  if (!trial) return openLevel(levelIndex + 1)
  const names = Object.keys(trials)
  trial = names[(names.indexOf(trial) + 1) % names.length]
  startLevel(levelIndex)
})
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
  if (!$('#panel').hidden && ($('#panel').dataset.kind !== 'won' || trial)) portrait.update(dt)
  if (game.flight) frame()
  silhouette?.prepare(renderer, world.object, game.position)
  ghost.prepare(renderer, camera)
  renderer.render(scene, camera)
})

// Acceso para pruebas manuales; no se incluye en la versión publicada.
if (import.meta.env.DEV) {
  Object.assign(window, { casual: { get game() { return game }, get robot() { return robot }, get world() { return world }, get ghost() { return ghost }, get silhouette() { return silhouette }, pivot, camera, renderer, scene, update, Vector3, Quaternion } })
}
