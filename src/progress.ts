/** Casillas del listado de niveles. */
export const TOTAL_LEVELS = 50
export const GROUP_SIZE = 5

const KEY = 'casual.progress'

/**
 * Versión del orden de los niveles. En la 2, la piscina entra como nivel 2 en lugar de la losa del 7, y los antiguos
 * 2 a 6 avanzan un puesto. Si se vuelve a cambiar el orden, hay que subirla y convertir lo guardado.
 */
const ORDER = 2

/** Lleva cada resultado al sitio nuevo de su nivel. La piscina hereda el de la losa, que enseñaba lo mismo: no se pierde ninguna estrella. */
function reorder(best: (number | null)[]): (number | null)[] {
  const old = Array.from({ length: Math.max(7, best.length) }, (_, i) => best[i] ?? null)
  return [old[0], old[6], ...old.slice(1, 6), ...old.slice(7)]
}

export const groupOf = (index: number) => Math.floor(index / GROUP_SIZE)

/** Color de cada grupo de cinco niveles: el de sus casillas en el listado y el del fondo al jugarlos. */
const COLORS = ['#9fd8c4', '#f7a88f', '#8fc3ea', '#f5cf86', '#b9a8ea', '#f29db6', '#c3dc86', '#7fd3d8', '#f6b26b', '#a3b0f0']
export const colorOf = (index: number) => COLORS[groupOf(index)]

/**
 * Estrellas que abren un grupo de niveles: 0, 6, 14, 23, 33, 44, 56, 69, 83 y 98. Cada puerta pide más que la
 * anterior, también en proporción: del 40 % de las estrellas que hay antes de ella al 73 %.
 */
export const gateOf = (group: number) => (group === 0 ? 0 : (group * (group + 13)) / 2 - 1)

/** Lo que el jugador ha conseguido. Se guarda en el navegador. */
export class Progress {
  /** Mejor número de estrellas de cada nivel; nada si no se ha superado. */
  private best: (number | null)[] = []
  private bought = 0
  private readonly storage?: Pick<Storage, 'getItem' | 'setItem'>

  constructor(storage?: Pick<Storage, 'getItem' | 'setItem'>) {
    this.storage = storage
    try {
      const saved = JSON.parse(storage?.getItem(KEY) ?? '{}')
      if (Array.isArray(saved?.best)) {
        this.best = saved.best.slice(0, TOTAL_LEVELS).map((n: unknown) => (isCount(n) ? Math.min(3, n) : null))
        if (saved.order !== ORDER) this.best = reorder(this.best)
      }
      if (isCount(saved?.bought)) this.bought = saved.bought
    } catch (error) {
      console.warn('No se pudo leer el progreso guardado', error)
    }
  }

  /** Todas las estrellas: las de los niveles y las compradas. */
  get total(): number {
    return this.best.reduce<number>((sum, stars) => sum + (stars ?? 0), this.bought)
  }

  stars(index: number): number {
    return this.best[index] ?? 0
  }

  passed(index: number): boolean {
    return this.best[index] != null
  }

  gateOpen(group: number): boolean {
    return this.total >= gateOf(group)
  }

  /** Hay que haber superado el anterior y tener las estrellas de la puerta. Lo ya superado no se vuelve a cerrar. */
  unlocked(index: number): boolean {
    return this.passed(index) || ((index === 0 || this.passed(index - 1)) && this.gateOpen(groupOf(index)))
  }

  /** El primer nivel abierto sin superar; si no queda ninguno, el último abierto. */
  current(count: number): number {
    const open = Array.from({ length: count }, (_, i) => i).filter((i) => this.unlocked(i))
    return open.find((i) => !this.passed(i)) ?? open[open.length - 1]
  }

  /** Nivel superado: solo cuenta si mejora lo que había. */
  record(index: number, stars: number) {
    while (this.best.length < index) this.best.push(null)
    this.best[index] = Math.max(stars, this.stars(index))
    this.save()
  }

  buyStar() {
    this.bought++
    this.save()
  }

  private save() {
    try {
      this.storage?.setItem(KEY, JSON.stringify({ order: ORDER, best: this.best, bought: this.bought }))
    } catch (error) {
      // Sin sitio o sin permiso se sigue jugando, pero el progreso se pierde al cerrar.
      console.warn('No se pudo guardar el progreso', error)
    }
  }
}

function isCount(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0
}
