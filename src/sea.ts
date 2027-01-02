import {
  BufferGeometry, Float32BufferAttribute, Group, InstancedMesh, Matrix3, Matrix4, Mesh, MeshBasicMaterial, ShaderMaterial, SphereGeometry, Vector3,
} from 'three'
import { School } from './fish.ts'
import { ball } from './land.ts'
import { RAFT_HALF } from './raft.ts'
import type { Raft } from './raft.ts'
import type { Relief } from './relief.ts'
import { paintShade } from './shade.ts'
import type { Shade } from './shade.ts'

const GRID = 46
const BUBBLES = 70
/** El agua va después de lo opaco y antes de las llamas y el humo. */
const ORDER = -1
/** Lo que dura la descarga. */
const ZAP_TIME = 1.1

/**
 * El océano: la gelatina de siempre, pero más barata. Es una capa transparente sobre el fondo del mar, sin copiar lo ya
 * dibujado: la red de luz se calcula hundida bajo la superficie, y con eso ya parece honda.
 */
export class Sea {
  readonly object = new Group()
  private readonly rafts: Matrix3[]
  private readonly uniforms
  private readonly bubbles = new InstancedMesh(new SphereGeometry(1, 8, 6), new MeshBasicMaterial({ color: '#c9fbff' }), BUBBLES)

  private readonly school: School

  constructor(relief: Relief, rafts: number, shade: Shade) {
    this.rafts = Array.from({ length: rafts }, () => new Matrix3())
    this.uniforms = {
      time: { value: 0 },
      toRaft: { value: this.rafts },
      zapAt: { value: new Vector3() },
      /** Segundos desde la descarga. */
      zap: { value: ZAP_TIME },
    }
    const material = new ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      defines: { RAFTS: rafts, SEA: relief.planet.sea.toFixed(3), HALF: RAFT_HALF.toFixed(3) },
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
    })
    paintShade(material, shade)
    const water = new Mesh(waterGeometry(relief), material)
    water.renderOrder = ORDER
    this.school = new School(relief)
    this.object.add(water, this.bubbles, this.school.mesh)
    this.scatter(relief)
  }

  float(rafts: Raft[]) {
    rafts.forEach(({ place }, i) => this.rafts[i].setFromMatrix4(new Matrix4().makeRotationFromQuaternion(place.clone().invert())))
  }

  /** El agua se ilumina desde donde ha caído el robot. */
  electrify(at: Vector3) {
    this.uniforms.zapAt.value.copy(at)
    this.uniforms.zap.value = 0
  }

  reset() {
    this.uniforms.zap.value = ZAP_TIME
  }

  update(dt: number) {
    this.uniforms.time.value += dt
    this.school.update(dt)
    this.uniforms.zap.value = Math.min(ZAP_TIME, this.uniforms.zap.value + dt)
  }

  /** Burbujas atrapadas entre el fondo y la superficie, siempre las mismas. */
  private scatter(relief: Relief) {
    let seed = 7
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    let count = 0
    for (let tries = 0; tries < 3000 && count < BUBBLES; tries++) {
      const d = new Vector3(random() * 2 - 1, random() * 2 - 1, random() * 2 - 1)
      const size = 0.01 + random() ** 3 * 0.03
      if (d.lengthSq() > 1 || relief.shore(d.normalize()) > -0.8) continue
      const at = d.multiplyScalar(relief.planet.sea - 0.07 - random() * (relief.depth(d) - 0.14))
      this.bubbles.setMatrixAt(count++, new Matrix4().makeScale(size, size, size).setPosition(at))
    }
    this.bubbles.count = count
    this.bubbles.frustumCulled = false
  }
}

/** La esfera de agua, sin lo que queda enterrado. */
function waterGeometry(relief: Relief): BufferGeometry {
  const { sea } = relief.planet
  const { directions, index } = ball(GRID)
  const shore = directions.map((d) => relief.shore(d))
  const seen: number[] = []
  for (let i = 0; i < index.length; i += 3) {
    const corners = index.slice(i, i + 3)
    if (corners.some((c) => shore[c] < 0.05)) seen.push(...corners)
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(directions.flatMap((d) => d.clone().multiplyScalar(sea).toArray()), 3))
  geometry.setAttribute('shore', new Float32BufferAttribute(shore, 1))
  geometry.setIndex(seen)
  return geometry
}

const VERTEX = /* glsl */ `
  #include <common>
  attribute float shore;
  varying float vShore;
  varying vec3 vEye;

  void main() {
    #include <begin_vertex>
    vShore = shore;
    vec4 place = modelViewMatrix * vec4(transformed, 1.0);
    // Hacia la cámara, en los ejes del planeta.
    vEye = -place.xyz * mat3(modelViewMatrix);
    gl_Position = projectionMatrix * place;
  }
`

const FRAGMENT = /* glsl */ `
  #include <common>
  uniform float time;
  uniform mat3 toRaft[RAFTS];
  uniform vec3 zapAt;
  uniform float zap;
  uniform mat3 normalMatrix;
  varying float vShore;
  varying vec3 vEye;

  /** Pendiente de una onda. */
  vec3 wave(vec3 k, float speed, float height) {
    return k * cos(dot(vPlace, k) + time * speed) * height;
  }

  /** Red de luz que se mueve. */
  float net(vec3 q) {
    for (int i = 0; i < 3; i++) q += sin(q.yzx * 1.3 + time * vec3(0.7, 0.9, 0.6) + float(i)) * 0.55;
    return pow(1.0 - abs(sin(q.x + q.y + q.z)), 6.0);
  }

  void main() {
    vec3 up = normalize(vPlace);
    vec3 eye = normalize(vEye);
    vec3 slope = wave(vec3(3.1, 1.7, 2.3), 1.3, 0.018) + wave(vec3(-2.2, 3.9, -1.9), -1.7, 0.014) + wave(vec3(4.7, -3.3, 5.1), 2.1, 0.008);
    vec3 n = normalize(up - slope);

    // Lo que hay hasta la orilla o la plataforma más cercana.
    float land = -vShore;
    float rafts = 9.0;
    for (int i = 0; i < RAFTS; i++) {
      vec3 own = toRaft[i] * up * SEA;
      vec2 square = own.xz * own.xz;
      if (own.y > 0.0) rafts = min(rafts, sqrt(sqrt(dot(square, square))) - HALF);
    }

    float facing = max(0.0, dot(n, eye));
    float fresnel = pow(1.0 - facing, 3.0);
    // Más clara junto a la tierra, donde hay poco fondo.
    float shallow = exp(-max(0.0, land) * 1.7);
    float body = mix(0.34, 0.12, shallow) + 0.55 * fresnel;
    vec3 color = mix(vec3(0.1, 0.56, 0.68), vec3(0.34, 0.86, 0.88), clamp(0.15 + fresnel + shallow * 0.45, 0.0, 1.0));

    // La red se mira un poco por debajo de la superficie, doblada por las ondas.
    vec3 under = vPlace - (eye + slope * 2.5) * 0.22 / max(0.35, facing);
    float glow = net(under * 2.1);
    color += vec3(0.2, 0.55, 0.52) * glow;
    body += glow * 0.3 * (1.0 - fresnel) * (1.0 - 0.6 * shallow);

    // Brillo de borde nítido, como en un caramelo, que no gira con el planeta.
    vec3 shown = normalize(normalMatrix * n);
    vec3 halfway = normalize(normalize(normalMatrix * eye) + normalize(vec3(-0.35, 0.62, 0.7)));
    float shine = smoothstep(0.978, 0.986, dot(shown, halfway)) * 0.42;
    // Olas que llegan a la playa, rotas a trozos, y una línea fina alrededor de las plataformas.
    float crooked = 0.05 * sin(dot(vPlace, vec3(5.0, 3.0, 6.0))) + 0.02 * sin(dot(vPlace, vec3(-13.0, 9.0, 11.0)));
    float way = (land + crooked) * 2.6 + time * 0.16;
    float roll = fract(way);
    // Cada una es una línea seguida a lo largo de la costa, que engorda al acercarse.
    float thick = 0.15 * smoothstep(0.95, 0.15, land) * (0.72 + 0.28 * sin(dot(vPlace, vec3(4.0, -3.0, 4.6)) + floor(way) * 2.4));
    float edge = max(fwidth(way), 0.01);
    float foam = thick > 0.01 ? smoothstep(0.5 * thick + edge, 0.5 * thick, abs(roll - 0.8)) * 0.9 * smoothstep(0.01, 0.04, thick) : 0.0;
    foam = max(foam, 0.7 * (1.0 - smoothstep(0.012, 0.035, rafts)));
    float light = max(shine, foam);
    color = mix(color, vec3(0.93, 1.0, 1.0), light);
    body = mix(min(body, 1.0), 1.0, light);

    if (zap < ${ZAP_TIME.toFixed(1)}) {
      float far = distance(vPlace, zapAt);
      float fade = 1.0 - zap / ${ZAP_TIME.toFixed(1)};
      float spark = net(vPlace * 5.0 + floor(time * 18.0) * 1.7) * exp(-far * 1.1);
      float front = smoothstep(0.3, 0.0, abs(far - zap * 5.0));
      float charge = clamp((spark * 1.6 + front * 0.6) * fade, 0.0, 1.0);
      color = mix(color, vec3(0.93, 0.88, 1.0), charge);
      body = mix(body, 1.0, charge);
    }

    vec3 outgoingLight = color;
    vec4 diffuseColor = vec4(1.0, 1.0, 1.0, body);
    #include <opaque_fragment>
  }
`
