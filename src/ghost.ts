import {
  AlwaysStencilFunc, CustomBlending, DoubleSide, EqualStencilFunc, FramebufferTexture, LessEqualDepth, LinearFilter, Mesh, NotEqualStencilFunc,
  OneFactor, PlaneGeometry, ReplaceStencilOp, ShaderMaterial, Vector2, Vector3, Vector4, ZeroFactor,
} from 'three'
import type { Camera, Object3D, WebGLRenderer } from 'three'

/** Grosor de la línea (blanca, como el camino marcado: se lee también sobre la lava), en píxeles de la página. */
const WIDTH = 2.5
/** Lo que tiene que quedar por detrás de otra cosa para darse por oculto: un pie apoyado puede hundirse una pizca. */
const MARGIN = 0.1
/** Tras lo opaco y el fondo del agua (1), y antes de la superficie del agua (2), que así también lo refracta. */
const ORDER = 1.1
/** Radio que abarca cualquier pieza desde su centro. */
const REACH = 0.36
/** Marcas de la plantilla (stencil), un bit cada una. */
const SEEN = 1
const HIDDEN = 2

/**
 * Dibuja el contorno de `object` solo donde algo lo tapa, para no perderlo de vista.
 *
 * Decide píxel a píxel del propio robot, no de lo que tiene al lado: marca los que se ven, después los que no, y
 * bordea únicamente los segundos. Para saber cuáles hay cerca, los tapados se apuntan un momento en la transparencia
 * del lienzo, que se copia antes y después. El lienzo necesita `stencil: true` y `alpha: true`.
 */
export function addGhost(object: Object3D) {
  const parts: Mesh[] = []
  object.traverse((child) => {
    // Lo que da sombra es el bulto del robot.
    if (child instanceof Mesh && child.castShadow) parts.push(child)
  })
  const shared = { side: DoubleSide, transparent: true, depthWrite: false, stencilWrite: true, stencilZPass: ReplaceStencilOp }
  const seen = new ShaderMaterial({
    ...shared,
    vertexShader: partVertex(MARGIN),
    fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }',
    colorWrite: false,
    depthFunc: LessEqualDepth,
    stencilRef: SEEN,
    stencilFunc: AlwaysStencilFunc,
  })
  /** Solo cambia la transparencia: el color que hay debajo no se toca. */
  const alphaOnly = { blending: CustomBlending, blendSrc: ZeroFactor, blendDst: OneFactor, blendSrcAlpha: OneFactor, blendDstAlpha: ZeroFactor } as const
  const hidden = new ShaderMaterial({
    ...shared,
    ...alphaOnly,
    vertexShader: partVertex(0),
    fragmentShader: 'void main() { gl_FragColor = vec4(0.0, 0.0, 0.0, 0.5); }',
    depthTest: false,
    // Donde no esté la marca SEEN, pone HIDDEN: las máscaras separan la que se mira de la que se escribe.
    stencilRef: SEEN | HIDDEN,
    stencilFunc: NotEqualStencilFunc,
    stencilFuncMask: SEEN,
    stencilWriteMask: HIDDEN,
  })

  const uniforms = {
    before: { value: copies.before },
    after: { value: copies.after },
    /** Trozo de pantalla en el que está el robot: origen y tamaño, en píxeles. */
    area: { value: new Vector4() },
    screen: { value: new Vector2(1, 1) },
    width: { value: 1 },
  }
  const flat = { transparent: true, depthTest: false, depthWrite: false, stencilWrite: true, uniforms, vertexShader: AREA_VERTEX }
  const line = new Mesh(new PlaneGeometry(2, 2), new ShaderMaterial({ ...flat, fragmentShader: LINE, stencilRef: 0, stencilFunc: EqualStencilFunc }))
  /** Devuelve la transparencia a su sitio: lo que tapa al robot es siempre opaco. */
  const mend = new Mesh(line.geometry, new ShaderMaterial({
    ...flat, ...alphaOnly, fragmentShader: 'void main() { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); }', stencilRef: HIDDEN, stencilFunc: EqualStencilFunc,
  }))

  const marks = parts.map((part) => {
    const [first, second] = [new Mesh(part.geometry, seen), new Mesh(part.geometry, hidden)]
    first.renderOrder = ORDER
    second.renderOrder = ORDER + 0.02
    // Al ser hijas, siguen a la pieza también cuando sale volando.
    part.add(first, second)
    return second
  })
  const [start, end] = [marks[0], marks[marks.length - 1]]
  start.renderOrder = ORDER + 0.01
  end.renderOrder = ORDER + 0.03
  line.renderOrder = ORDER + 0.04
  mend.renderOrder = ORDER + 0.05
  for (const mesh of [start, end, line, mend]) mesh.frustumCulled = false
  line.visible = false
  object.add(line, mend)

  // Copiar la pantalla cuesta en un móvil: solo se hace si en los últimos fotogramas había algo tapado.
  const query = new HiddenQuery()
  start.onBeforeRender = (renderer, _scene, camera) => {
    const gl = renderer.getContext() as WebGL2RenderingContext
    locate(parts, renderer, camera, uniforms.screen.value, uniforms.area.value)
    if (line.visible) {
      uniforms.width.value = WIDTH * renderer.getPixelRatio()
      copies.resize(uniforms.area.value)
      uniforms.before.value = copies.before
      uniforms.after.value = copies.after
      copies.take(renderer, 'before', uniforms.area.value)
    }
    line.visible = query.read(gl)
    query.begin(gl)
  }
  end.onAfterRender = (renderer) => query.end(renderer.getContext() as WebGL2RenderingContext)
  line.onBeforeRender = (renderer) => copies.take(renderer, 'after', uniforms.area.value)
}

/** Pregunta a la tarjeta gráfica si ha marcado algún píxel tapado. Contesta uno o dos fotogramas después. */
class HiddenQuery {
  private query: WebGLQuery | null = null
  private asking = false
  private waiting = false
  private any = false

  read(gl: WebGL2RenderingContext): boolean {
    if (this.waiting && this.query && gl.getQueryParameter(this.query, gl.QUERY_RESULT_AVAILABLE)) {
      this.any = Boolean(gl.getQueryParameter(this.query, gl.QUERY_RESULT))
      this.waiting = false
    }
    return this.any
  }

  begin(gl: WebGL2RenderingContext) {
    if (this.waiting) return
    this.query ??= gl.createQuery()
    if (!this.query) return
    gl.beginQuery(gl.ANY_SAMPLES_PASSED, this.query)
    this.asking = true
  }

  end(gl: WebGL2RenderingContext) {
    if (!this.asking) return
    gl.endQuery(gl.ANY_SAMPLES_PASSED)
    this.asking = false
    this.waiting = true
  }
}

/** Copias del trozo de pantalla del robot. Son las mismas para todos los niveles. */
const copies = {
  before: copyOf(1, 1),
  after: copyOf(1, 1),
  resize({ z: width, w: height }: Vector4) {
    if (this.before.image.width === width && this.before.image.height === height) return
    this.before.dispose()
    this.after.dispose()
    this.before = copyOf(width, height)
    this.after = copyOf(width, height)
  },
  take(renderer: WebGLRenderer, which: 'before' | 'after', area: Vector4) {
    renderer.copyFramebufferToTexture(this[which], new Vector2(area.x, area.y))
  },
}

function copyOf(width: number, height: number): FramebufferTexture {
  const texture = new FramebufferTexture(width, height)
  texture.minFilter = texture.magFilter = LinearFilter
  return texture
}

/** Trozo de pantalla que ocupan las piezas. Su tamaño va a saltos para no rehacer las copias en cada fotograma. */
function locate(parts: Mesh[], renderer: WebGLRenderer, camera: Camera, screen: Vector2, area: Vector4) {
  const STEP = 128
  renderer.getDrawingBufferSize(screen)
  const low = new Vector2(Infinity, Infinity)
  const high = new Vector2(-Infinity, -Infinity)
  for (const part of parts) {
    const center = new Vector3().setFromMatrixPosition(part.matrixWorld).applyMatrix4(camera.matrixWorldInverse)
    const reach = (REACH / -center.z) * camera.projectionMatrix.elements[5] * 0.5 * screen.y + WIDTH * 4
    const { x, y } = center.applyMatrix4(camera.projectionMatrix)
    const at = new Vector2((x * 0.5 + 0.5) * screen.x, (y * 0.5 + 0.5) * screen.y)
    low.min(at.clone().subScalar(reach))
    high.max(at.addScalar(reach))
  }
  const size = (from: number, to: number, most: number) => Math.max(1, Math.min(most, Math.ceil((to - from) / STEP) * STEP))
  const [width, height] = [size(low.x, high.x, screen.x), size(low.y, high.y, screen.y)]
  const start = (from: number, length: number, most: number) => Math.max(0, Math.min(most - length, Math.floor(from)))
  area.set(start(low.x, width, screen.x), start(low.y, height, screen.y), width, height)
}

/** Acerca la pieza a la cámara por su línea de visión: cambia la profundidad, pero no el sitio en pantalla. */
const partVertex = (margin: number) => /* glsl */ `
  void main() {
    vec4 place = modelViewMatrix * vec4(position, 1.0);
    place.xyz *= 1.0 - ${margin.toFixed(2)} / length(place.xyz);
    gl_Position = projectionMatrix * place;
  }
`

const AREA_VERTEX = /* glsl */ `
  uniform vec4 area;
  uniform vec2 screen;

  void main() {
    gl_Position = vec4((area.xy + (position.xy * 0.5 + 0.5) * area.zw) / screen * 2.0 - 1.0, 0.0, 1.0);
  }
`

/** Fuera del robot, blanco si hay algún píxel tapado a menos de una línea de distancia. */
const LINE = /* glsl */ `
  uniform sampler2D before;
  uniform sampler2D after;
  uniform vec4 area;
  uniform float width;

  float hidden(vec2 pixel) {
    vec2 at = (pixel - area.xy) / area.zw;
    return (texture2D(before, at).a - texture2D(after, at).a) * 2.0;
  }

  void main() {
    float near = 0.0;
    for (int i = 0; i < 16; i++) {
      float angle = float(i) * 0.392699;
      vec2 way = vec2(cos(angle), sin(angle)) * (width - 0.5);
      near = max(near, max(hidden(gl_FragCoord.xy + way), hidden(gl_FragCoord.xy + way * 0.5)));
    }
    // Nunca sobre el fondo, que es transparente: ahí no hay nada que tape.
    float solid = texture2D(before, (gl_FragCoord.xy - area.xy) / area.zw).a;
    gl_FragColor = vec4(1.0, 1.0, 1.0, clamp(near, 0.0, 1.0) * solid);
  }
`
