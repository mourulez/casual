import { gateOf, GROUP_SIZE, groupOf, TOTAL_LEVELS } from './progress.ts'
import type { Progress } from './progress.ts'

/** Color de las casillas de cada grupo de cinco niveles. */
const COLORS = ['#9fd8c4', '#f7a88f', '#8fc3ea', '#f5cf86', '#b9a8ea', '#f29db6', '#c3dc86', '#7fd3d8', '#f6b26b', '#a3b0f0']

const icon = (name: string, style = '') => `<svg class="${style}" viewBox="0 0 48 48" aria-hidden="true"><use href="#${name}" /></svg>`

/** Listado de niveles: una fila de color por grupo y, entre filas, la puerta que pide estrellas. */
export class Menu {
  private readonly element: HTMLElement
  private readonly progress: Progress
  /** Niveles que existen; el resto sale con cerrojo. */
  private readonly count: number

  constructor(element: HTMLElement, progress: Progress, count: number, play: (index: number) => void) {
    this.element = element
    this.progress = progress
    this.count = count
    this.find('.grid').addEventListener('click', (e) => {
      const tile = (e.target as Element).closest<HTMLButtonElement>('.tile')
      if (tile && !tile.disabled) play(Number(tile.dataset.level))
    })
  }

  get isOpen(): boolean {
    return !this.element.hidden
  }

  /** `playing`: el nivel que se deja a la vista. */
  open(playing: number) {
    this.refresh()
    this.element.hidden = false
    this.element.focus({ preventScroll: true })
    this.find(`[data-level="${playing}"]`).scrollIntoView({ block: 'center' })
  }

  close() {
    this.element.hidden = true
  }

  refresh() {
    const { progress } = this
    this.find('.total span').textContent = String(progress.total)
    this.find('.total').ariaLabel = `${progress.total} estrellas en total`
    let html = ''
    for (let i = 0; i < TOTAL_LEVELS; i++) {
      if (i > 0 && i % GROUP_SIZE === 0) html += this.gate(groupOf(i))
      html += this.tile(i)
    }
    this.find('.grid').innerHTML = html
  }

  private gate(group: number) {
    const open = this.progress.gateOpen(group)
    const label = `Puerta de ${gateOf(group)} estrellas, ${open ? 'abierta' : 'cerrada'}`
    return `<div class="gate ${open ? 'open' : ''}" role="img" aria-label="${label}"><span>${icon(open ? 'unlock' : 'lock')}${gateOf(group)}${icon('star', 'gold')}</span></div>`
  }

  private tile(index: number) {
    const { progress } = this
    const exists = index < this.count
    const unlocked = exists && progress.unlocked(index)
    const stars = progress.stars(index)
    const state = !exists ? 'missing' : !unlocked ? 'locked' : progress.passed(index) ? 'passed' : 'fresh'
    const label = {
      missing: 'aún no disponible', locked: 'bloqueado', fresh: 'sin superar', passed: `${stars} de 3 estrellas`,
    }[state]
    const row = [0, 1, 2].map((i) => icon('star', i < stars ? 'gold' : '')).join('')
    return `<button class="tile ${state}" type="button" data-level="${index}" style="--tile: ${COLORS[groupOf(index)]}"
      aria-label="Nivel ${index + 1}, ${label}" ${unlocked ? '' : 'disabled'}>
      <b>${index + 1}</b>${exists ? `<span>${row}</span>` : icon('lock')}</button>`
  }

  private find(selector: string) {
    return this.element.querySelector<HTMLElement>(selector)!
  }
}
