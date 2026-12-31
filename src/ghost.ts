import {
  Camera, DepthTexture, DoubleSide, LinearFilter, Matrix4, Mesh, MeshBasicMaterial, NearestFilter, PlaneGeometry, Scene, ShaderMaterial, Vector2, Vector3,
  Vector4, WebGLRenderTarget,
} from 'three'
import type { Object3D, PerspectiveCamera, WebGLRenderer } from 'three'

/** Grosor de la línea (blanca, como el camino marcado: se lee también sobre la lava), en píxeles de la página. */
const WIDTH = 2.5
/** Lo que tiene que quedar por detrás de otra cosa para darse por oculto: un pie apoyado puede hundirse una pizca. */
const MARGIN = 0.1
/** Tras lo opaco y el fondo del agua (1), y antes de la superficie del agua (2), que así también lo refracta. */
const ORDER = 1.1
/** Radio que abarca cualquier pieza desde su centro. */
const REACH = 0.36

/**
 * El contorno del robot, solo donde algo lo tapa, para no perderlo de vista.
 *
 * Antes de cada fotograma dibuja aparte el trozo de pantalla del robot: primero la profundidad de lo que puede taparlo
 * y después el robot, donde cada píxel anota si queda detrás. La escena solo recibe un rectángulo con la línea, que
 * bordea los píxeles anotados. No usa nada del lienzo principal (ni su profundidad, ni su plantilla, ni copias): en
 * muchos móviles, leerlo a medio dibujar estropea los bordes suavizados.
 */
export class Ghost {
  private readonly parts: Copies
  private readonly solids: Copies
  private readonly camera = new Camera()
  private readonly depth = new WebGLRenderTarget(1, 1, { minFilter: NearestFilter, magFilter: NearestFilter, depthTexture: new DepthTexture(1, 1) })
  private readonly mask = new WebGLRenderTarget(1, 1, { minFilter: LinearFilter, magFilter: LinearFilter })
  private readonly uniforms = {
    depth: { value: this.depth.depthTexture },
    mask: { value: this.mask.texture },
    /** Trozo de pantalla en el que está el robot: origen y tamaño, en píxeles. */
    area: { value: new Vector4() },
    screen: { value: new Vector2(1, 1) },
    width: { value: 1 },
    range: { value: new Vector2() },
  }

  /** `solids`: lo que puede tapar a `robot`. */
  constructor(robot: Object3D, solids: Mesh[]) {
    const { uniforms } = this
    // Lo que da sombra es el bulto del robot.
    const parts: Mesh[] = []
    robot.traverse((child) => {
      if (child instanceof Mesh && child.castShadow) parts.push(child)
    })
    this.parts = new Copies(parts, new ShaderMaterial({ side: DoubleSide, uniforms, vertexShader: PART_VERTEX, fragmentShader: PART }))
    this.solids = new Copies(solids, new MeshBasicMaterial())
    const line = new Mesh(new PlaneGeometry(2, 2), new ShaderMaterial({
      uniforms, vertexShader: AREA_VERTEX, fragmentShader: LINE, transparent: true, depthTest: false, depthWrite: false,
    }))
    line.renderOrder = ORDER
    line.frustumCulled = false
    robot.add(line)
  }

  dispose() {
    this.depth.dispose()
    this.mask.dispose()
    this.parts.material.dispose()
    this.solids.material.dispose()
  }

  /** Hay que llamarlo justo antes de dibujar la escena, con todo ya en su sitio. */
  prepare(renderer: WebGLRenderer, camera: PerspectiveCamera) {
    const { area, screen, width, range } = this.uniforms
    camera.updateMatrixWorld()
    this.parts.follow()
    this.solids.follow()
    this.locate(renderer, camera)
    width.value = WIDTH * renderer.getPixelRatio()
    range.value.set(camera.near, camera.far)
    const { x, y, z, w } = area.value
    if (this.mask.width !== z || this.mask.height !== w) {
      this.depth.setSize(z, w)
      this.mask.setSize(z, w)
    }
    // La misma cámara, recortada a ese trozo.
    const [sx, sy] = [screen.value.x / z, screen.value.y / w]
    this.camera.projectionMatrix.set(
      sx, 0, 0, sx - 1 - (2 * x) / z,
      0, sy, 0, sy - 1 - (2 * y) / w,
      0, 0, 1, 0,
      0, 0, 0, 1,
    ).multiply(camera.projectionMatrix)
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert()
    this.camera.matrixWorldAutoUpdate = false
    this.camera.matrixWorld.copy(camera.matrixWorld)
    this.camera.matrixWorldInverse.copy(camera.matrixWorldInverse)

    renderer.setRenderTarget(this.depth)
    renderer.render(this.solids.scene, this.camera)
    renderer.setRenderTarget(this.mask)
    renderer.render(this.parts.scene, this.camera)
    renderer.setRenderTarget(null)
  }

  /** Trozo de pantalla que ocupan las piezas. Su tamaño va a saltos para no rehacer las texturas en cada fotograma. */
  private locate(renderer: WebGLRenderer, camera: PerspectiveCamera) {
    const STEP = 128
    const screen = renderer.getDrawingBufferSize(this.uniforms.screen.value)
    const border = 2 * WIDTH * renderer.getPixelRatio()
    const low = new Vector2(Infinity, Infinity)
    const high = new Vector2(-Infinity, -Infinity)
    for (const matrix of this.parts.places) {
      const center = new Vector3().setFromMatrixPosition(matrix).applyMatrix4(camera.matrixWorldInverse)
      const reach = (REACH / -center.z) * camera.projectionMatrix.elements[5] * 0.5 * screen.y + border
      center.applyMatrix4(camera.projectionMatrix)
      const at = new Vector2(center.x * 0.5 + 0.5, center.y * 0.5 + 0.5).multiply(screen)
      low.min(at.clone().subScalar(reach))
      high.max(at.addScalar(reach))
    }
    const size = (from: number, to: number, most: number) => Math.max(1, Math.min(most, Math.ceil((to - from + 1) / STEP) * STEP))
    const [width, height] = [size(low.x, high.x, screen.x), size(low.y, high.y, screen.y)]
    const start = (from: number, length: number, most: number) => Math.max(0, Math.min(most - length, Math.floor(from)))
    this.uniforms.area.value.set(start(low.x, width, screen.x), start(low.y, height, screen.y), width, height)
  }
}

/** Las mismas mallas en otra escena, con otro material. */
export class Copies {
  readonly scene = new Scene()
  readonly material: ShaderMaterial | MeshBasicMaterial
  private readonly pairs: { source: Mesh; copy: Mesh }[]

  constructor(sources: Mesh[], material: ShaderMaterial | MeshBasicMaterial) {
    this.material = material
    this.scene.matrixWorldAutoUpdate = false
    this.pairs = sources.map((source) => {
      const copy = new Mesh(source.geometry, material)
      copy.matrixWorldAutoUpdate = false
      this.scene.add(copy)
      return { source, copy }
    })
  }

  follow() {
    for (const { source, copy } of this.pairs) {
      source.updateWorldMatrix(true, false)
      copy.matrixWorld.copy(source.matrixWorld)
    }
  }

  get places(): Matrix4[] {
    return this.pairs.map(({ copy }) => copy.matrixWorld)
  }
}

const PART_VERTEX = /* glsl */ `
  varying float vDistance;

  void main() {
    vec4 place = modelViewMatrix * vec4(position, 1.0);
    vDistance = -place.z;
    gl_Position = projectionMatrix * place;
  }
`

/** Verde: hay robot. Rojo: y además algo lo tapa. */
const PART = /* glsl */ `
  uniform highp sampler2D depth;
  uniform vec2 range;
  varying float vDistance;

  void main() {
    float z = texelFetch(depth, ivec2(gl_FragCoord.xy), 0).r;
    float cover = range.x * range.y / (range.y - z * (range.y - range.x));
    gl_FragColor = vec4(vDistance > cover + ${MARGIN.toFixed(2)} ? 1.0 : 0.0, 1.0, 0.0, 1.0);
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
  uniform sampler2D mask;
  uniform highp sampler2D depth;
  uniform vec4 area;
  uniform float width;

  vec2 look(vec2 pixel) {
    return texture2D(mask, pixel / area.zw).rg;
  }

  void main() {
    vec2 pixel = gl_FragCoord.xy - area.xy;
    float near = 0.0;
    for (int i = 0; i < 16; i++) {
      float angle = float(i) * 0.392699;
      vec2 way = vec2(cos(angle), sin(angle)) * (width - 0.5);
      near = max(near, max(look(pixel + way).r, look(pixel + way * 0.5).r));
    }
    if (near == 0.0) discard;
    // El borde de dentro se suaviza con los píxeles de alrededor.
    float robot = 0.25 * (look(pixel + vec2(0.5)).g + look(pixel - vec2(0.5)).g + look(pixel + vec2(0.5, -0.5)).g + look(pixel - vec2(0.5, -0.5)).g);
    // Nunca sobre el fondo: ahí no hay nada que tape.
    float solid = texelFetch(depth, ivec2(pixel), 0).r < 1.0 ? 1.0 : 0.0;
    gl_FragColor = vec4(1.0, 1.0, 1.0, near * (1.0 - robot) * solid);
  }
`
