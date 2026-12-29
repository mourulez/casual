import { Color, DoubleSide, GreaterDepth, Mesh, NotEqualStencilFunc, ReplaceStencilOp, ShaderMaterial, Vector2 } from 'three'
import type { Object3D } from 'three'

/** Grosor de la línea (blanca, como el camino marcado: se lee también sobre las franjas rojas), en píxeles de la página. */
const WIDTH = 2.5
/** Lo que tiene que quedar por detrás para darlo por oculto: así no se bordean los pies al apoyarse. */
const MARGIN = 0.1
/** Tras lo opaco y el fondo del agua (1), y antes de la superficie del agua (2), que así también lo refracta. */
const MASK_ORDER = 1.1
const LINE_ORDER = 1.2

/**
 * Dibuja el contorno de `object` solo donde algo lo tapa, para no perderlo de vista.
 * Primero marca en la plantilla (stencil) toda la silueta; después dibuja las mismas piezas un poco más
 * gordas, solo fuera de la silueta y por detrás de otra cosa. El lienzo necesita `stencil: true`.
 */
export function addGhost(object: Object3D) {
  const shared = { side: DoubleSide, transparent: true, depthWrite: false, stencilWrite: true, stencilRef: 1, stencilZPass: ReplaceStencilOp }
  const mask = new ShaderMaterial({
    ...shared,
    vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }',
    colorWrite: false,
    depthTest: false,
  })
  const viewport = { value: new Vector2(1, 1) }
  const line = new ShaderMaterial({
    ...shared,
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    depthFunc: GreaterDepth,
    stencilFunc: NotEqualStencilFunc,
    uniforms: { viewport, color: { value: new Color('#ffffff') } },
  })
  // Lo que da sombra es el bulto del robot; los dibujos de la cara no cuentan.
  const parts: Mesh[] = []
  object.traverse((child) => {
    if (child instanceof Mesh && child.castShadow) parts.push(child)
  })
  for (const part of parts) {
    const inner = new Mesh(part.geometry, mask)
    const outer = new Mesh(part.geometry, line)
    inner.renderOrder = MASK_ORDER
    outer.renderOrder = LINE_ORDER
    outer.onBeforeRender = (renderer) => renderer.getSize(viewport.value)
    // Al ser hijas, siguen a la pieza también cuando sale volando.
    part.add(inner, outer)
  }
}

const VERTEX = /* glsl */ `
  uniform vec2 viewport;

  void main() {
    vec4 place = modelViewMatrix * vec4(position, 1.0);
    // Acercarlo por su línea de visión cambia la profundidad, pero no el sitio en pantalla.
    place.xyz *= 1.0 - ${MARGIN.toFixed(2)} / length(place.xyz);
    gl_Position = projectionMatrix * place;
    vec2 outward = (normalMatrix * normal).xy;
    outward /= max(length(outward), 1e-4);
    gl_Position.xy += outward * ${(WIDTH * 2).toFixed(1)} / viewport * gl_Position.w;
  }
`

const FRAGMENT = /* glsl */ `
  uniform vec3 color;

  void main() {
    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
  }
`
