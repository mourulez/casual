import { Quaternion, Vector3 } from 'three'
import { Cactus } from './cactus.ts'
import type { Bolt } from './cactus.ts'
import { below, CEILING, Flight } from './flight.ts'
import { HURT, hurtSlide } from './hurt.ts'
import type { Level } from './level.ts'
import { Raft } from './raft.ts'
import { Afloat } from './relief.ts'
import { BODY_HEIGHT } from './robot.ts'
import { HEIGHT as STAR_HEIGHT, STAR_RADIUS } from './star.ts'
import { SPIN } from './spin.ts'
import { signedDistance } from './surface.ts'
import type { Surface, SurfacePoint } from './surface.ts'

/** Formas de perder: sin batería, quemado o electrocutado. */
export type Defeat = 'lost' | 'dead' | 'shocked'
type Phase = 'playing' | 'won' | Defeat

/** Distancia a la que toca la bandera: basta con que la alcance una pata. */
const REACH = 0.45
/** Al ganar, velocidad con la que se centra en la bandera. */
const SETTLE_SPEED = 1.15
/** La esfera que envuelve al robot: coge las estrellas que toca. */
const ROBOT_RADIUS = 0.5
/** Hueco que necesita el centro del cuerpo alrededor. */
const BODY_GAP = 0.32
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

/** La batería va de 0 a esto, y es una sola carga para todo el nivel. */
export const FULL = 100
/**
 * Lo que gasta, igual en todos los niveles. El tiempo, por segundo, aunque no haga nada; andar, además, por metro; cada
 * vez que salta, volando o con el molinillo; y los motores, además, por segundo. Es lo único que limita el vuelo.
 */
export const COST = { time: 0.65, walk: 0.14, jump: 2, thrust: 15.35 }
/** Lo que devuelve la recarga de emergencia. */
const EMERGENCY = 20

/** El cuerpo del robot, a la hora de tocar un cactus, y hasta dónde barren sus patas abiertas en el molinillo, desde su centro. */
const TOUCH = 0.3
const SWEEP = 0.95
/** Lo que quita tocar un cactus, y lo que devuelve cada rayo de los que suelta un cactus destruido. */
export const STING = 12
export const BOLT = { energy: 3, count: 3, scatter: 0.42, height: 0.28, reach: 0.62, ready: 0.35 }

/** El panel solar no se atraviesa: lo cerca que puede pasar el robot, hasta qué altura, y lo deprisa que lo aparta. */
const CHARGER = { gap: 0.62, height: 0.6, push: 6 }

/** Reglas del nivel, sin nada de dibujo: así se pueden probar solas. */
export class Game {
  readonly level: Level
  readonly flight = new Flight()
  /** Lo que se pisa, con las plataformas donde estén ahora. */
  readonly surface: Surface
  readonly rafts: Raft[]
  /** Dónde pisa. En el aire, dónde están sus pies. */
  readonly position = new Vector3()
  phase: Phase = 'playing'
  /** De 0 a `FULL`. Baja sola desde que se desenchufa, y más con lo que haga. No se recarga. */
  battery = FULL
  /** Sigue enchufado al panel solar: se suelta en cuanto hace algo. */
  plugged = true
  /** La recarga de emergencia solo se puede usar una vez por intento. */
  recharged = false
  /** Estrellas ya recogidas. */
  taken: boolean[] = []
  readonly cacti: Cactus[]
  /** La energía que han soltado los cactus destruidos. */
  bolts: Bolt[] = []
  /** Segundos desde que lo golpeó un cactus; nada si ya se le ha pasado. Al principio está aturdido y luego es invulnerable. */
  hurt: number | null = null
  /** Hacia dónde lo ha lanzado el golpe. */
  readonly blow = new Vector3()
  /** Acaba de soltarse de una pared o del techo, o de agarrarse a una pared: tiene que darse la vuelta. */
  tumbled = false
  /** Lo que han cambiado de sitio sus pies al darse la vuelta, sin que el cuerpo se moviera. */
  readonly carried = new Vector3()
  /** Lo que lo ha llevado la plataforma que tiene debajo, girando alrededor del planeta. */
  readonly ridden = new Quaternion()

  /** Va a soltarse del techo. */
  private letGo = false
  /** Salto desde una pared: hacia dónde, lo que lleva y lo que le queda. */
  private leaping: { heading: Vector3; gone: number; left: number } | null = null
  /** Dónde estaba al acabar el fotograma anterior. */
  private readonly last = new Vector3()
  /** Lo mismo que `surface`, si tiene agua. */
  private readonly sea?: Afloat

  constructor(level: Level) {
    this.level = level
    const { relief, rafts = [] } = level
    this.rafts = relief ? rafts.map((route) => new Raft(route, relief.planet.sea)) : []
    if (relief) this.sea = new Afloat(relief, this.rafts)
    this.surface = this.sea ?? level.surface
    this.cacti = (level.cacti ?? []).map((patrol) => new Cactus(patrol, level.surface))
    this.reset()
  }

  /** Está tumbado por un golpe: no responde al dedo. */
  get stunned(): boolean {
    return this.hurt !== null && this.hurt < HURT.end
  }

  get stars(): number {
    return this.taken.filter(Boolean).length
  }

  /** Está encima de la bandera, a ojos del jugador. */
  get centered(): boolean {
    return this.position.distanceTo(this.level.goal) < 0.01
  }

  /** El planeta, sin lo que tenga encima. */
  private get core(): Surface {
    return this.level.core ?? this.surface
  }

  /** Por dónde anda. */
  private get track(): Surface {
    return this.level.path ?? this.surface
  }

  /** Lo contrario de hacia donde se cae. */
  get gravity(): Vector3 {
    return this.core.project(this.position).normal
  }

  /** Hacia dónde queda su cabeza: en el aire, hacia arriba; agarrado, lejos de lo que pisa. */
  get up(): Vector3 {
    return this.flight.airborne ? this.gravity : this.track.project(this.position).normal
  }

  /** Lo que tiene debajo: lo que pisa o, en el aire, donde caería. */
  get ground(): SurfacePoint {
    const { surface } = this
    return this.flight.airborne ? below(surface, this.position, this.up) : surface.project(this.position)
  }

  /** Dónde cae su sombra y a qué altura está, también colgado del techo. */
  get shadow(): { point: Vector3; up: Vector3; height: number } {
    const { ground, gravity, up, flight } = this
    if (up.dot(gravity) > 0.9) return { point: ground.point, up: gravity, height: flight.airborne ? flight.height : 0 }
    const body = this.position.clone().addScaledVector(up, BODY_HEIGHT)
    const { point } = below(this.surface, body, gravity)
    return { point, up: gravity, height: Math.max(0, body.sub(point).dot(gravity) - BODY_HEIGHT) }
  }

  reset() {
    this.phase = 'playing'
    this.recharged = false
    this.battery = FULL
    this.plugged = true
    this.taken = this.level.stars.map(() => false)
    this.position.copy(this.level.start)
    this.last.copy(this.position)
    this.carried.set(0, 0, 0)
    this.ridden.identity()
    for (const raft of this.rafts) raft.reset()
    for (const cactus of this.cacti) cactus.reset()
    this.bolts = []
    this.hurt = null
    this.flight.reset()
    this.tumbled = this.letGo = false
    this.leaping = null
  }

  /** Gasta batería. Si se acaba en el aire, cae; se pierde al pisar. */
  private spend(amount: number) {
    this.battery = Math.max(0, this.battery - amount)
    if (this.battery === 0) this.flight.cut()
  }

  /** Pierde la partida: sin batería, quemado o electrocutado. Quemarse aún no lo usa ninguna regla, pero está listo. */
  lose(how: Defeat) {
    if (this.phase !== 'playing') return
    this.phase = how
    this.flight.cut()
  }

  /** Sigue donde se quedó sin batería, con un poco más. */
  recharge() {
    if (this.phase !== 'lost' || this.recharged) return
    this.recharged = true
    this.battery = EMERGENCY
    this.phase = 'playing'
  }

  /** El dedo sigue puesto, o se ha levantado: enciende o apaga los micromotores. */
  thrust(on: boolean) {
    if (on && (this.phase !== 'playing' || this.battery === 0 || this.stunned)) return
    if (on) this.plugged = false
    // Del techo no despega: se suelta.
    if (on && !this.flight.airborne && this.up.dot(this.gravity) <= WALL.hung) this.letGo = true
    else this.flight.hold(on)
  }

  /** Da una vuelta sobre sí mismo, flotando. Solo desde el suelo: en una pared o un techo no hace nada. */
  spin() {
    const { flight } = this
    if (this.phase !== 'playing' || this.stunned || flight.spin !== null || this.up.dot(this.gravity) <= WALL.floor) return
    flight.whirl()
    if (flight.spin === null) return
    this.plugged = false
    this.spend(COST.jump)
  }

  /** Avanza `distance` hacia `heading`, andando o volando. */
  move(heading: Vector3, distance: number) {
    if (this.phase !== 'playing' || this.stunned || distance < 1e-6) return
    const step = heading.clone().projectOnPlane(this.up)
    if (step.lengthSq() < 1e-8) return
    step.setLength(distance)
    this.plugged = false
    if (!this.flight.airborne) this.spend(distance * COST.walk)
    if (this.flight.airborne) this.glide(step)
    else this.position.copy(this.track.project(step.add(this.position)).point)
  }

  update(dt: number) {
    this.carried.set(0, 0, 0)
    this.tumbled = false
    this.ride(dt)
    for (const cactus of this.cacti) cactus.update(dt)
    for (const bolt of this.bolts) {
      bolt.age += dt
      if (bolt.taken !== null) bolt.taken += dt
    }
    if (this.phase === 'won') {
      this.settleOnGoal(dt)
      return
    }
    if (this.phase !== 'playing') {
      // Sin batería en el aire, cae.
      if (this.phase === 'lost' && this.flight.airborne) this.fly(dt)
      this.last.copy(this.position)
      return
    }
    const { airborne, spin } = this.flight
    this.fly(dt)
    if (!this.plugged) this.spend(COST.time * dt)
    if (this.flight.airborne && this.flight.thrusting) {
      // El molinillo ya ha pagado su salto.
      this.spend(COST.thrust * dt + (airborne || spin !== null ? 0 : COST.jump))
    }
    this.recoil(dt)
    this.touchCacti()
    this.avoidCharger(dt)
    this.last.copy(this.position)
    this.touchStars()
    this.touchBolts()
    if (!this.flight.airborne && this.sea?.wet(this.position)) {
      this.lose('shocked')
      return
    }
    // Hasta que no se levanta del golpe, ni gana ni se apaga.
    if (this.stunned) return
    if (!this.flight.airborne && this.nearGoal) {
      this.phase = 'won'
      this.flight.land()
    } else if (this.battery === 0 && !this.flight.airborne && this.flight.spin === null) this.lose('lost')
  }

  /** El golpe lo lleva hacia atrás, pero nunca hasta el agua: bastante tiene con el golpe. */
  private recoil(dt: number) {
    if (this.hurt === null) return
    const before = hurtSlide(this.hurt)
    this.hurt += dt
    const step = hurtSlide(this.hurt) - before
    if (this.hurt >= HURT.safe) this.hurt = null
    if (step < 1e-6) return
    const from = this.position.clone()
    const way = this.blow.projectOnPlane(this.up).normalize().clone().multiplyScalar(step)
    if (this.flight.airborne) this.glide(way)
    else this.position.copy(this.track.project(way.add(from)).point)
    if (this.sea && this.sea.footing(this.position.clone().normalize()) < 0.1) this.position.copy(from)
  }

  /** Un cactus hace daño con solo tocarlo, también dormido. El molinillo destruye los que tenga cerca. */
  private touchCacti() {
    const { spin } = this.flight
    const body = this.position.clone().addScaledVector(this.up, BODY_HEIGHT)
    for (const cactus of this.cacti) {
      if (cactus.broken !== null) continue
      if (spin !== null) {
        // Cuenta lo cerca que está por el suelo: lo que flota al girar no lo aleja.
        const low = this.ground.point.addScaledVector(this.up, BODY_HEIGHT)
        if (spin >= SPIN.leave && cactus.gap(low) < SWEEP) this.shatter(cactus)
      } else if (this.hurt === null && cactus.gap(body) < TOUCH) this.strike(cactus)
    }
  }

  private strike(cactus: Cactus) {
    this.hurt = 0
    this.plugged = false
    this.blow.copy(this.position).sub(cactus.position).projectOnPlane(this.up)
    // Si le cae justo encima, sale por delante del cactus.
    if (this.blow.lengthSq() < 1e-4) this.blow.copy(cactus.heading).projectOnPlane(this.up)
    this.blow.normalize()
    this.flight.cut()
    this.spend(STING)
  }

  private shatter(cactus: Cactus) {
    cactus.broken = 0
    for (let i = 0; i < BOLT.count; i++) {
      const way = cactus.heading.clone().applyAxisAngle(cactus.up, ((i + 0.5) / BOLT.count) * Math.PI * 2)
      const spot = way.multiplyScalar(BOLT.scatter).add(cactus.position)
      const { point, normal } = this.level.surface.project(this.level.surface.dry?.(spot) ?? spot)
      this.bolts.push({ from: cactus.position.clone(), at: point, up: normal, age: 0, taken: null })
    }
  }

  private touchBolts() {
    const body = this.position.clone().addScaledVector(this.up, BODY_HEIGHT)
    for (const bolt of this.bolts) {
      if (bolt.taken !== null || bolt.age < BOLT.ready || this.stunned) continue
      if (body.distanceTo(bolt.at.clone().addScaledVector(bolt.up, BOLT.height)) > BOLT.reach) continue
      bolt.taken = 0
      this.battery = Math.min(FULL, this.battery + BOLT.energy)
    }
  }

  /** Rodea el panel solar y, si le cae encima, resbala hacia un lado. */
  private avoidCharger(dt: number) {
    const { charger } = this.level
    if (!charger) return
    const { point, normal } = this.surface.project(charger)
    const away = this.position.clone().sub(point)
    if (away.dot(normal) > CHARGER.height || away.length() > CHARGER.gap + CHARGER.height) return
    away.projectOnPlane(normal)
    const inside = CHARGER.gap - away.length()
    if (inside <= 0) return
    // Justo en el centro da igual hacia dónde.
    if (away.lengthSq() < 1e-8) away.copy(this.level.start).sub(point).projectOnPlane(normal)
    away.setLength(Math.min(inside, CHARGER.push * dt))
    if (this.flight.airborne) this.glide(away)
    else this.position.copy(this.track.project(away.add(this.position)).point)
  }

  /** Mueve las plataformas. La que tenga debajo lo lleva con ella, también en el aire: si salta en el sitio, cae encima. */
  private ride(dt: number) {
    this.ridden.identity()
    const under = this.sea?.raftAt(this.position)
    for (const raft of this.rafts) raft.update(dt, raft === under && !this.flight.airborne)
    if (!under) return
    this.ridden.copy(under.moved)
    this.position.applyQuaternion(this.ridden)
    this.last.applyQuaternion(this.ridden)
    if (!this.flight.airborne) this.position.copy(this.surface.project(this.position).point)
  }

  private fly(dt: number) {
    const { flight } = this
    if (this.letGo) {
      this.letGo = false
      this.turnOver(() => flight.drop())
    } else if (flight.leaving(dt) && this.up.dot(this.gravity) < WALL.floor) this.leap()
    if (flight.airborne) this.away(dt)
    const { up } = this
    flight.update(dt, this.position, this.ground, up, signedDistance(this.core, this.position))
    if (!flight.airborne) this.leaping = null
    else if (!this.cling()) this.bump(up)
  }

  /** Se mueve por el aire a la misma altura, siguiendo la forma del planeta. */
  private glide(step: Vector3) {
    const altitude = signedDistance(this.core, this.position)
    const { point, normal } = this.core.project(this.position.clone().add(step))
    this.position.copy(point).addScaledVector(normal, altitude)
  }

  /** En el aire, el cuerpo no atraviesa nada: resbala por los lados y, si da con la cabeza, deja de subir. */
  private bump(up: Vector3) {
    const body = this.position.clone().addScaledVector(up, BODY_HEIGHT)
    const { point, normal } = this.surface.project(body)
    const gap = body.sub(point).dot(normal)
    if (gap >= BODY_GAP) return
    this.position.addScaledVector(normal, BODY_GAP - gap)
    if (normal.dot(up) < -0.5) this.flight.speed = Math.min(this.flight.speed, 0)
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
  private leap() {
    const { up, gravity } = this
    const altitude = signedDistance(this.core, this.position)
    this.turnOver(() => this.flight.leap(altitude, LEAP.rise + CEILING * Math.max(0, up.dot(gravity))))
    this.leaping = { heading: up.projectOnPlane(gravity).normalize(), gone: 0, left: CEILING }
  }

  /** Lo que el salto desde la pared lo aleja de ella. Al soltar frena, pero siempre se aparta un mínimo. */
  private away(dt: number) {
    const { leaping } = this
    if (!leaping) return
    if (!this.flight.thrusting) leaping.left = Math.min(leaping.left, Math.max(LEAP.brake, LEAP.least - leaping.gone))
    const step = Math.min(leaping.left, Math.min(LEAP.speed, leaping.left * LEAP.ease + 0.3) * dt)
    this.glide(leaping.heading.projectOnPlane(this.up).setLength(step))
    leaping.gone += step
    leaping.left -= step
    if (leaping.left < 1e-3) this.leaping = null
  }

  /** Si en el aire va contra una pared y la toca, se agarra a ella como quien cae al suelo. */
  private cling(): boolean {
    // Girando no puede agarrarse: antes tiene que recoger las patas.
    if (this.flight.spin !== null) return false
    const { track, gravity } = this
    const body = this.position.clone().addScaledVector(gravity, BODY_HEIGHT)
    const { point, normal } = track.project(body)
    if (body.distanceTo(point) >= BODY_HEIGHT || !isWall(normal.dot(gravity))) return false
    if (this.position.clone().sub(this.last).dot(normal) > -TOWARD) return false
    // El canto de abajo de un techo no es una pared: más abajo la forma se mete hacia dentro.
    const lower = track.project(body.clone().addScaledVector(gravity, -0.25)).normal
    if (lower.dot(gravity) < normal.dot(gravity) - 0.1) return false
    this.leaping = null
    this.flight.land()
    // El cuerpo no se mueve: cambian de sitio los pies.
    this.carried.copy(point).sub(this.position)
    this.position.copy(point)
    this.tumbled = true
    return true
  }

  /** Choque de dos esferas, la del robot y la de la estrella: da igual cómo se mueva o con qué parte la toque. */
  private touchStars() {
    const body = this.position.clone().addScaledVector(this.up, BODY_HEIGHT)
    this.level.stars.forEach((star, i) => {
      const { point, normal } = this.level.surface.project(star)
      if (body.distanceTo(point.addScaledVector(normal, STAR_HEIGHT)) < ROBOT_RADIUS + STAR_RADIUS) this.taken[i] = true
    })
  }

  /** Cerca de la bandera y en su misma cara: a través de una pared fina no cuenta. */
  private get nearGoal(): boolean {
    const { goal, surface } = this.level
    if (this.position.distanceTo(goal) >= REACH) return false
    return surface.project(goal).normal.dot(surface.project(this.position).normal) > 0
  }

  /** Tras ganar, sigue hasta quedar centrado en la bandera. */
  private settleOnGoal(dt: number) {
    const { goal, surface } = this.level
    const distance = this.position.distanceTo(goal)
    if (distance < 1e-4) return
    // Frena al llegar.
    const step = Math.min(distance, Math.min(SETTLE_SPEED, 0.15 + distance * 6) * dt)
    this.position.copy(surface.project(this.position.clone().lerp(goal, step / distance)).point)
  }
}
