import { Quaternion, Vector3 } from 'three'
import { Beam } from './beam.ts'
import { BELT_SPEED, onBelt } from './belt.ts'
import { below, CEILING, Flight } from './flight.ts'
import type { Level } from './level.ts'
import { PathFinder, pathLength, pointAlong } from './path.ts'
import { join, Platform } from './platform.ts'
import { HEIGHT as STAR_HEIGHT, STAR_RADIUS } from './star.ts'
import { signedDistance } from './surface.ts'
import type { Surface, SurfacePoint } from './surface.ts'
import { depthAt } from './water.ts'

export type Phase = 'playing' | 'won' | 'lost' | 'dead' | 'shocked'

/** Distancia que el robot camina con la batería llena. Es la misma en todos los niveles, para que se aprenda hasta dónde llega: se ajusta el nivel, nunca esto. */
export const BATTERY = 10
const SPEED = 1.15
const ACCELERATION = 5
/** Un toque a esta distancia de una estrella o de la bandera lleva justo a ella. */
const SNAP = 0.6
/** Distancia a la que el robot recoge una estrella o toca la bandera: basta con que la alcance una pata. */
const REACH = 0.45
/** Las estrellas que están en la línea del rayo hay que ir a cogerlas: desde aquí, encendido, ya lo alcanza. */
const REACH_IN_BEAM = 0.15
/** En los niveles de vuelo, la esfera que envuelve al robot: coge las estrellas que toca. */
const ROBOT_RADIUS = 0.5
/**
 * Qué es una pared, según lo que mire hacia arriba: 1 es el suelo, 0 una pared a plomo y -1 un techo. Con holgura: vale
 * desde una rampa de 60 grados hasta una pared que se echa encima casi 40. Ya agarrado, se salta desde algo más: `hung`.
 */
const WALL = { floor: 0.5, ceiling: -0.6, hung: -0.7 }
const isWall = (lean: number) => lean < WALL.floor && lean > WALL.ceiling
/** El salto desde una pared: velocidad, lo que frena al final, lo que sale como poco y lo que sube de paso. */
const LEAP = { speed: 7, ease: 6, least: 0.8, brake: 0.2, rise: 0.35 }
/** Para agarrarse tiene que ir hacia la pared, no solo pasar rozando. */
const TOWARD = 1e-3
/** Las patas delanteras tocan una zona de muerte antes que el cuerpo. */
const FEET = 0.32
const HAZARD_STEP = 0.03
/** Donde se vuela, caminar más allá de un borde con al menos esta caída es despegar los pies y planear. */
const CLIFF = 0.62
/** Donde se vuela, en la orilla de una zona de muerte se perdona esto. */
const SHORE = 0.06
/** Altura del centro del cuerpo del robot y hueco que necesita alrededor. */
const BODY_HEIGHT = 0.39
const BODY_GAP = 0.32
/** El rayo lo alcanza al rozar el cuerpo, que mide un poco más: así un roce dudoso se perdona. */
const SHOCK_GAP = 0.27
/** Al subirse, la plataforma espera a que el robot recoja las patas de atrás. */
const SETTLE = 0.35
/** En el agua avanza a la mitad de velocidad y cada paso gasta el doble. */
const WADING_SPEED = 0.5
const WADING_COST = 2
/** Lo rápido que el robot coge la velocidad de la cinta al entrar y la pierde al salir. */
const BELT_GRIP = 6
/** Batería por radián girado en el sitio: una vuelta entera gasta como caminar 0,1. */
const TURN_COST = 0.1 / (Math.PI * 2)

/** Parte de la batería que devuelve la recarga de emergencia. */
const EMERGENCY = 0.2

/** Reglas del nivel, sin nada de dibujo: así se pueden probar solas. */
export class Game {
  readonly level: Level
  private readonly capacity: number
  readonly position = new Vector3()
  phase: Phase = 'playing'
  battery = 0
  /** Distancia a la que se coge cada estrella. */
  private readonly reaches: number[]
  /** Estrellas ya recogidas. */
  taken: boolean[] = []
  /** Camino pendiente desde la posición actual. Vacío si está quieto. */
  path: Vector3[] = []
  /** Distancia por el camino hasta la primera zona de muerte; infinita si no la cruza. */
  hazardAhead = Infinity
  /** La recarga de emergencia solo se puede usar una vez por intento. */
  recharged = false
  readonly platform?: Platform
  readonly beam?: Beam
  /** Solo en los niveles en los que se puede volar. */
  readonly flight?: Flight
  /** Va sobre la plataforma, o está subiendo o bajando de ella. */
  aboard = false
  /** Lo que la plataforma o la cinta han movido al robot en la última actualización. */
  readonly carried = new Vector3()

  /** Acaba de soltarse de una pared o del techo, o de agarrarse a una pared: tiene que darse la vuelta. */
  tumbled = false
  private letGo = false
  /** Salto desde una pared: hacia dónde, lo que lleva y lo que le queda. */
  private leaping: { heading: Vector3; gone: number; left: number } | null = null
  /** Dónde estaba al acabar el fotograma anterior. */
  private readonly last = new Vector3()

  private readonly finder: PathFinder
  private readonly both?: Surface
  private speed = 0
  /** Cuánto lo lleva ya la cinta, de 0 a 1. */
  private grip = 0
  /** El camino pendiente acaba subiendo a la plataforma. */
  private boarding = false
  /** Tramo recto entre la forma y la plataforma, que mientras tanto espera. */
  private crossing: { path: Vector3[]; leaving: boolean } | null = null
  private settling = 0

  /** `capacity` solo cambia en las pruebas. */
  constructor(level: Level, capacity = BATTERY) {
    this.level = level
    this.capacity = capacity
    this.finder = new PathFinder(level.surface, level.beam?.posts)
    if (level.beam) this.beam = new Beam(level.beam)
    if (level.flight) this.flight = new Flight()
    this.reaches = level.stars.map((star) => (this.beam && this.touchesBeam(this.beam, star) ? REACH_IN_BEAM : REACH))
    if (level.platform) {
      this.platform = new Platform(level.platform)
      this.both = join(level.surface, this.platform)
    }
    this.reset()
  }

  get stars(): number {
    return this.taken.filter(Boolean).length
  }

  get charge(): number {
    return this.battery / this.capacity
  }

  get remaining(): number {
    return pathLength(this.path)
  }

  /** Pisa bajo el agua. */
  get wading(): boolean {
    return this.effort(this.position) > 1
  }

  /** Está encima de la bandera, a ojos del jugador. */
  get centered(): boolean {
    return this.position.distanceTo(this.level.goal) < 0.01
  }

  /** Batería que gasta cada unidad de camino en un punto. */
  private effort(p: Vector3): number {
    const { water } = this.level
    return water && depthAt(water, p) > 0 ? WADING_COST : 1
  }

  /** Hacia dónde camina ahora mismo; nada si está quieto, aunque la plataforma lo lleve. */
  get ahead(): Vector3 | undefined {
    const path = this.crossing?.path ?? (this.aboard ? [] : this.path)
    return path[Math.min(3, path.length - 1)]
  }

  /** Lo que pisa el robot. */
  get footing(): Surface {
    if (!this.aboard || !this.platform || !this.both) return this.level.surface
    return this.crossing || this.settling > 0 ? this.both : this.platform
  }

  reset() {
    this.phase = 'playing'
    this.recharged = false
    this.battery = this.capacity
    this.taken = this.level.stars.map(() => false)
    this.position.copy(this.level.start)
    this.path = []
    this.hazardAhead = Infinity
    this.speed = 0
    this.grip = 0
    this.platform?.reset()
    this.beam?.reset()
    this.flight?.reset()
    this.aboard = false
    this.boarding = false
    this.crossing = null
    this.settling = 0
    this.tumbled = this.letGo = false
    this.leaping = null
    this.last.copy(this.position)
    this.carried.set(0, 0, 0)
  }

  /** Sigue la partida donde se quedó, con un poco de batería. */
  recharge() {
    if (this.phase !== 'lost' || this.recharged) return
    this.recharged = true
    this.battery = this.capacity * EMERGENCY
    this.phase = 'playing'
    // Si se quedó junto a los terminales, le da tiempo a salir.
    this.beam?.rest()
  }

  /** El dedo sigue puesto, o se ha levantado: enciende o apaga los micromotores. */
  thrust(on: boolean) {
    if (!this.flight || (on && this.phase !== 'playing')) return
    // Del techo no despega: se suelta.
    if (on && this.clings && !this.flight.airborne && this.up.dot(this.gravity) <= WALL.hung) this.letGo = true
    else this.flight.hold(on)
  }

  /** Avanza `distance` hacia `heading`, andando o volando. Por el aire va a la misma altura, siguiendo la forma del planeta. */
  move(heading: Vector3, distance: number) {
    if (this.phase !== 'playing' || !this.flight || distance < 1e-6) return
    const { up } = this
    const step = heading.clone().projectOnPlane(up)
    if (step.lengthSq() < 1e-8) return
    step.setLength(distance)
    if (this.flight.airborne) {
      this.glide(step)
      return
    }
    // El paso se da a lo largo de lo que pisa: contra la pared de un escalón, hacia arriba.
    const { surface } = this.level
    const { grip } = this.level.flight!
    if (grip) {
      const { track } = this
      const next = track.project(step.add(this.position)).point
      this.position.copy(grip.bounds ? track.project(grip.bounds.clampPoint(next, next)).point : next)
      return
    }
    const { normal } = surface.project(this.position)
    step.applyQuaternion(new Quaternion().setFromUnitVectors(up, normal))
    this.position.copy(surface.project(step.add(this.position)).point)
    this.stepOff(this.flight)
  }

  /** Se mueve por el aire a la misma altura. */
  private glide(step: Vector3) {
    const { core, grip } = this.level.flight!
    const altitude = signedDistance(core, this.position)
    const { point, normal } = core.project(this.position.clone().add(step))
    this.position.copy(point).addScaledVector(normal, altitude)
    grip?.bounds?.clampPoint(this.position, this.position)
  }

  /** Si se ha asomado a un borde sin nada cerca debajo, se deja caer. */
  private stepOff(flight: Flight) {
    const { surface } = this.level
    const { up } = this
    const { normal } = surface.project(this.position)
    if (normal.dot(up) > 0.45) return
    const outside = this.position.clone().addScaledVector(normal, 0.3)
    if (outside.distanceTo(below(surface, outside, up).point) < CLIFF) return
    // Una pared que llega hasta el suelo se baja andando.
    const under = this.position.clone().addScaledVector(up, -0.4)
    if (signedDistance(surface, under) < 0.05) return
    this.position.copy(outside)
    flight.airborne = true
  }

  /** Hacia dónde queda su cabeza: en el aire, hacia arriba; agarrado, lejos de lo que pisa. */
  get up(): Vector3 {
    if (this.clings && !this.flight!.airborne) return this.track.project(this.position).normal
    return this.gravity
  }

  /** Por dónde anda. */
  private get track(): Surface {
    return this.level.flight?.grip?.path ?? this.level.surface
  }

  /** Lo contrario de hacia donde se cae. */
  get gravity(): Vector3 {
    return (this.level.flight?.core ?? this.level.surface).project(this.position).normal
  }

  /** Aquí los pies se agarran a todo. */
  get clings(): boolean {
    return Boolean(this.level.flight?.grip)
  }

  /** Dónde cae su sombra y a qué altura está, también colgado del techo. */
  get shadow(): { point: Vector3; up: Vector3; height: number } {
    const { ground, gravity, flight } = this
    if (!this.clings || this.up.dot(gravity) > 0.9) return { point: ground.point, up: gravity, height: flight?.airborne ? flight.height : 0 }
    const body = this.position.clone().addScaledVector(this.up, BODY_HEIGHT)
    const { point } = below(this.level.surface, body, gravity)
    return { point, up: gravity, height: Math.max(0, body.sub(point).dot(gravity) - BODY_HEIGHT) }
  }

  /** Lo que tiene debajo: lo que pisa o, en el aire, donde caería. */
  get ground(): SurfacePoint {
    return this.flight?.airborne ? below(this.level.surface, this.position, this.up) : this.footing.project(this.position)
  }

  walkTo(target: Vector3) {
    if (this.phase !== 'playing' || this.flight) return
    const pending = [this.level.goal, ...this.level.stars.filter((_, i) => !this.taken[i])]
    const snap = pending
      .filter((p) => this.near(p, target, SNAP))
      .sort((a, b) => a.distanceTo(target) - b.distanceTo(target))[0]
    // Desde la plataforma, el camino empieza donde se va a bajar.
    const from = this.aboard && this.platform ? this.platform.route.docks[this.platform.next].edge : this.position
    const path = this.finder.find(from, snap ?? target)
    // Tocar algo a lo que no se llega no cambia nada.
    if (path.length) this.setPath(path, false)
  }

  /** Va a la parada más cercana y se sube si la plataforma está o está llegando. */
  board() {
    if (this.phase !== 'playing' || !this.platform) return
    if (this.aboard) {
      // Ya está arriba: se queda, salvo que ya haya empezado a bajarse.
      if (!this.crossing?.leaving) this.setPath([], false)
      return
    }
    const paths = this.platform.route.docks.map(({ edge }) => this.finder.find(this.position, edge))
    this.setPath(pathLength(paths[1]) < pathLength(paths[0]) ? paths[1] : paths[0], true)
  }

  private setPath(path: Vector3[], boarding: boolean) {
    this.path = path
    this.boarding = boarding
    this.hazardAhead = path.length ? this.findHazard() : Infinity
  }

  update(dt: number) {
    this.carried.set(0, 0, 0)
    this.tumbled = false
    this.beam?.update(dt)
    if (this.phase === 'won') this.settleOnGoal(dt)
    // Sin batería, la cinta lo sigue llevando, pero ya no recoge nada.
    if (this.phase === 'lost' && !this.aboard) this.drift(dt)
    if (this.phase !== 'playing') return
    if (this.flight) {
      this.fly(this.flight, dt)
      this.last.copy(this.position)
      this.touchStars()
      return
    }
    if (this.platform) this.updatePlatform(this.platform, dt)
    if (this.crossing) this.cross(dt)
    else if (!this.aboard && this.path.length) this.walk(dt)
    else if (!this.aboard && this.drift(dt)) this.arrive()
    if (this.phase === 'playing' && this.beam && this.inBeam(this.beam)) this.finish('shocked')
  }

  /** En el aire, el cuerpo no atraviesa nada: resbala por los lados y, si da con la cabeza, deja de subir. */
  private bump(flight: Flight, up: Vector3) {
    const body = this.position.clone().addScaledVector(up, BODY_HEIGHT)
    const { point, normal } = this.level.surface.project(body)
    const gap = body.sub(point).dot(normal)
    if (gap >= BODY_GAP) return
    this.position.addScaledVector(normal, BODY_GAP - gap)
    if (normal.dot(up) < -0.5) flight.speed = Math.min(flight.speed, 0)
  }

  /** Cambia lo que es arriba: el cuerpo se queda donde está y los pies pasan a estar debajo. */
  private turnOver(change: () => void) {
    const from = this.position.clone()
    this.position.addScaledVector(this.up, BODY_HEIGHT)
    change()
    this.position.addScaledVector(this.up, -BODY_HEIGHT)
    this.carried.copy(this.position).sub(from)
    this.tumbled = true
  }

  /** Salta desde una pared: hacia delante, alejándose de ella, y solo un poco hacia arriba. */
  private leap(flight: Flight) {
    const { up, gravity } = this
    const altitude = signedDistance(this.level.flight!.core, this.position)
    this.turnOver(() => flight.leap(altitude, LEAP.rise + CEILING * Math.max(0, up.dot(gravity))))
    this.leaping = { heading: up.projectOnPlane(gravity).normalize(), gone: 0, left: CEILING }
  }

  /** Lo que el salto desde la pared lo aleja de ella. Al soltar frena, pero siempre se aparta un mínimo. */
  private away(flight: Flight, dt: number) {
    const { leaping } = this
    if (!leaping) return
    if (!flight.thrusting) leaping.left = Math.min(leaping.left, Math.max(LEAP.brake, LEAP.least - leaping.gone))
    const step = Math.min(leaping.left, Math.min(LEAP.speed, leaping.left * LEAP.ease + 0.3) * dt)
    this.glide(leaping.heading.projectOnPlane(this.up).setLength(step))
    leaping.gone += step
    leaping.left -= step
    if (leaping.left < 1e-3) this.leaping = null
  }

  /** Si en el aire va contra una pared y la toca, se agarra a ella como quien cae al suelo. */
  private cling(flight: Flight): boolean {
    if (!this.clings) return false
    const { track, gravity } = this
    const body = this.position.clone().addScaledVector(gravity, BODY_HEIGHT)
    const { point, normal } = track.project(body)
    if (body.distanceTo(point) >= BODY_HEIGHT || !isWall(normal.dot(gravity))) return false
    if (this.position.clone().sub(this.last).dot(normal) > -TOWARD) return false
    // El canto de abajo de un techo no es una pared: más abajo la forma se mete hacia dentro.
    const lower = track.project(body.clone().addScaledVector(gravity, -0.25)).normal
    if (lower.dot(gravity) < normal.dot(gravity) - 0.1) return false
    const bounds = this.level.flight!.grip!.bounds
    if (bounds && bounds.distanceToPoint(point) > 0.05) return false
    this.leaping = null
    const from = this.position.clone()
    flight.land()
    this.position.copy(point)
    // El cuerpo no se mueve: cambian de sitio los pies.
    this.carried.copy(point).sub(from)
    this.tumbled = true
    return true
  }

  private fly(flight: Flight, dt: number) {
    const { hazard, goal } = this.level
    if (this.letGo) {
      this.letGo = false
      this.turnOver(() => flight.drop())
    } else if (this.clings && flight.leaving(dt) && this.up.dot(this.gravity) < WALL.floor) this.leap(flight)
    if (flight.airborne) this.away(flight, dt)
    const { up } = this
    const altitude = signedDistance(this.level.flight!.core, this.position)
    this.battery = flight.update(dt, this.position, this.ground, up, altitude, this.battery, this.capacity)
    if (flight.airborne) {
      if (!this.cling(flight)) this.bump(flight, up)
      return
    }
    this.leaping = null
    // Andando y al aterrizar cuenta lo mismo.
    if (hazard && hazard(this.position) > SHORE) this.finish('dead')
    else if (this.near(goal, this.position, REACH)) this.finish('won')
  }

  /** Si el recorrido del rayo, encendido o no, pasa por donde estaría el cuerpo sobre un punto de la forma. */
  private touchesBeam(beam: Beam, at: Vector3): boolean {
    const { point, normal } = this.level.surface.project(at)
    return beam.touches(point.addScaledVector(normal, BODY_HEIGHT), SHOCK_GAP)
  }

  /** Si el rayo encendido alcanza el cuerpo. */
  private inBeam(beam: Beam): boolean {
    const { point, normal } = this.footing.project(this.position)
    return beam.strikes(point.addScaledVector(normal, BODY_HEIGHT), SHOCK_GAP)
  }

  /** Tras ganar, sigue hasta quedar centrado en la bandera. Ya no gasta batería. */
  private settleOnGoal(dt: number) {
    const { goal, surface } = this.level
    const distance = this.position.distanceTo(goal)
    if (distance < 1e-4) return
    // Frena al llegar.
    const step = Math.min(distance, Math.min(SPEED, 0.15 + distance * 6) * dt)
    this.position.copy(surface.project(this.position.clone().lerp(goal, step / distance)).point)
  }

  private updatePlatform(platform: Platform, dt: number) {
    if (this.crossing) return
    if (this.settling > 0) {
      this.settling -= dt
      return
    }
    if (this.aboard && this.path.length && platform.docked) {
      this.crossing = { path: [this.position.clone(), platform.route.docks[platform.next].edge.clone()], leaving: true }
      return
    }
    const before = platform.position.clone()
    platform.update(dt, !this.aboard && this.inTheWay(platform, platform.next, this.position))
    if (!this.aboard) return
    this.carried.copy(platform.position).sub(before)
    this.position.copy(platform.position)
    this.collect()
  }

  /** Si el robot, en `at`, ocupa el sitio que la plataforma necesita para parar en `dock`. */
  private inTheWay(platform: Platform, dock: 0 | 1, at: Vector3): boolean {
    const { point, normal } = this.level.surface.project(at)
    return platform.hits(dock, point.addScaledVector(normal, BODY_HEIGHT), BODY_GAP)
  }

  /** Si la plataforma tapa el camino en `next`. Uno espera al otro: nunca coinciden en el mismo sitio. */
  private isBlocked(next: Vector3): boolean {
    const { platform } = this
    if (!platform) return false
    return ([0, 1] as const).some((dock) => platform.occupies(dock) && this.inTheWay(platform, dock, next))
  }

  /** Avanza por el camino, de largo `total`, y gasta la batería de lo que caminan las patas. `push`: lo que además lo mueve la cinta. */
  private advance(dt: number, total: number, push = 0): number {
    const effort = this.effort(this.position)
    const top = effort > 1 ? SPEED * WADING_SPEED : SPEED
    // Al entrar en el agua frena poco a poco.
    this.speed = this.speed > top ? Math.max(top, this.speed - ACCELERATION * dt) : Math.min(top, this.speed + ACCELERATION * dt)
    const step = Math.min(this.speed * dt, Math.max(0, total - push), this.battery / effort)
    this.battery -= step * effort
    // Al arrancar a contracorriente aguanta en el sitio.
    return Math.min(total, Math.max(0, step + push))
  }

  /** Lo que la cinta lo mueve en la dirección `ahead`: negativo a contracorriente y nada de lado. */
  private push(dt: number, ahead: Vector3): number {
    const { belt } = this.level
    if (!belt) return 0
    const change = Number(onBelt(belt, this.position)) - this.grip
    this.grip += Math.sign(change) * Math.min(Math.abs(change), BELT_GRIP * dt)
    return this.grip * BELT_SPEED * belt.pace(this.position) * dt * belt.flow(this.position).dot(ahead)
  }

  /** Va sobre la cinta sin caminar. */
  get drifting(): boolean {
    const { belt } = this.level
    return Boolean(belt) && !this.aboard && !this.path.length && onBelt(belt!, this.position)
  }

  /** La cinta lleva al robot parado, sin gastar batería. Devuelve si lo ha movido. */
  private drift(dt: number): boolean {
    if (!this.drifting) return false
    const from = this.position.clone()
    const flow = this.level.belt!.flow(from)
    const { point } = this.level.surface.project(from.clone().addScaledVector(flow, this.push(dt, flow)))
    if (this.isBlocked(point)) return false
    this.position.copy(point)
    this.carried.copy(point).sub(from)
    return true
  }

  /** Lo que se encuentra al dejarse llevar: recoge, muere o gana. */
  private arrive() {
    this.collect()
    const { hazard, goal, belt } = this.level
    if (hazard && hazard(this.position.clone().addScaledVector(belt!.flow(this.position), FEET)) > 0) this.finish('dead')
    else if (this.near(goal, this.position, REACH)) this.finish('won')
  }

  private cross(dt: number) {
    const { path, leaving } = this.crossing!
    const total = pathLength(path)
    const step = this.advance(dt, total)
    this.position.copy(pointAlong(path, step))
    this.crossing!.path = skip(path, step)
    if (total - step < 1e-6) {
      this.crossing = null
      this.aboard = !leaving
      if (!leaving) {
        this.settling = SETTLE
        this.speed = 0
      }
    }
    if (this.battery <= 1e-6) this.finish('lost')
  }

  /** Ha llegado al borde: sube si puede y, si la plataforma ya se ha ido, se queda ahí. */
  private stepAboard(platform: Platform) {
    const dock = platform.route.docks.findIndex(({ edge }) => edge.distanceTo(this.position) < 1e-3)
    if (platform.next !== dock) {
      this.boarding = false
      this.path = []
      this.speed = 0
    } else if (platform.docked) {
      this.boarding = false
      this.path = []
      this.aboard = true
      this.crossing = { path: [this.position.clone(), platform.position.clone()], leaving: false }
    }
  }

  /** Choque de dos esferas, la del robot y la de la estrella: da igual cómo se mueva o con qué parte la toque. */
  private touchStars() {
    const body = this.position.clone().addScaledVector(this.up, BODY_HEIGHT)
    this.level.stars.forEach((star, i) => {
      const { point, normal } = this.level.surface.project(star)
      if (body.distanceTo(point.addScaledVector(normal, STAR_HEIGHT)) < ROBOT_RADIUS + STAR_RADIUS) this.taken[i] = true
    })
  }

  private collect() {
    this.level.stars.forEach((star, i) => {
      if (this.near(star, this.position, this.reaches[i])) this.taken[i] = true
    })
  }

  private walk(dt: number) {
    const total = this.remaining
    if (this.isBlocked(pointAlong(this.path, Math.min(SPEED * dt, total)))) {
      this.speed = 0
      return
    }
    const ahead = pointAlong(this.path, Math.min(0.05, total)).sub(this.position).normalize()
    const push = this.push(dt, ahead)
    const step = this.advance(dt, total, push)
    // Lo que pone la cinta no lo caminan las patas: los pies apoyados van con ella.
    if (push) this.carried.copy(ahead).multiplyScalar(push)
    this.position.copy(this.level.surface.project(pointAlong(this.path, step)).point)
    this.path = skip(this.path, step)
    this.hazardAhead -= step

    this.collect()
    if (this.hazardAhead <= FEET) {
      this.finish('dead')
      return
    }
    if (this.near(this.level.goal, this.position, REACH)) {
      this.finish('won')
    } else if (this.battery <= 1e-6) {
      this.finish('lost')
    } else if (total - step < 1e-6) {
      if (this.boarding && this.platform) {
        this.stepAboard(this.platform)
        return
      }
      this.path = []
      this.speed = 0
    }
  }

  /** El robot ha girado sobre sí mismo. Caminando no cuenta aparte: ya lo cubre la distancia, y así el tramo en rojo es exacto. */
  turn(angle: number) {
    // Sobre la cinta tampoco: gira porque la forma lo pasea, no porque lo pida nadie.
    // Donde se vuela, la batería vuelve sola al pisar suelo.
    if (this.phase !== 'playing' || this.ahead || this.drifting || this.flight) return
    this.battery = Math.max(0, this.battery - Math.abs(angle) * TURN_COST)
    if (this.battery <= 1e-6) this.finish('lost')
  }

  /** Cerca y en la misma cara: a través de una forma fina, como la cinta, no cuenta. */
  private near(a: Vector3, b: Vector3, distance: number): boolean {
    if (a.distanceTo(b) >= distance) return false
    if (this.aboard) return true
    const { surface } = this.level
    return surface.project(a).normal.dot(surface.project(b).normal) > 0
  }

  private findHazard(): number {
    const { hazard } = this.level
    if (!hazard) return Infinity
    const total = this.remaining
    for (let distance = 0; distance < total; distance += HAZARD_STEP) {
      if (hazard(pointAlong(this.path, distance)) > 0) return distance
    }
    return hazard(this.path[this.path.length - 1]) > 0 ? total : Infinity
  }

  private finish(phase: Phase) {
    this.phase = phase
    this.path = []
    this.boarding = false
    this.speed = 0
  }
}

function skip(path: Vector3[], distance: number): Vector3[] {
  let left = distance
  for (let i = 1; i < path.length; i++) {
    const step = path[i].distanceTo(path[i - 1])
    if (left < step) return [path[i - 1].clone().lerp(path[i], left / step), ...path.slice(i)]
    left -= step
  }
  return path.slice(-1)
}
