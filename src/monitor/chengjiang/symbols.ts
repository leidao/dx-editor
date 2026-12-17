import type { Feeder } from './plant'

// Separate winding terminals let the two banks mirror each other without
// reversing port numbers: 0 high, 1 medium, 2 low.
export const colors = { 110: '#FF8082', 35: '#FFCC69', 10: '#58CEFA' }

export function windings(bank: 1 | 2) {
  const mid = bank === 1 ? 32 : 108
  const low = 140 - mid
  return `<g stroke-width="4">
    <g stroke="${colors[110]}">
      <path d="M70 0V12"/><circle cx="70" cy="45" r="33"/>
      <path stroke-width="3" d="M70 26V42L57 50M70 42L83 50"/>
    </g>
    <g stroke="${colors[35]}" transform="translate(${mid} 78)">
      <circle r="30"/><path d="M0 30V46"/><path stroke-width="3" d="M0 -15V0L-12 7M0 0L12 7"/>
    </g>
    <g stroke="${colors[10]}" transform="translate(${low} 78)">
      <circle r="30"/><path d="M0 30V46"/><path stroke-width="3" d="M0 -13L13 9H-13Z"/>
    </g>
  </g>`
}

// Each outgoing symbol has one AC terminal at (26, 0). PV and storage
// represent the complete generating station behind its point of connection.
export const terminals: Record<Feeder['kind'], string> = {
  wind: '<path d="M26 0V10"/><circle cx="26" cy="33" r="22"/><circle cx="26" cy="33" r="3"/><path d="M26 30L23 25L26 17ZM29 34L35 34L40 42ZM23 34L20 40L12 42Z"/>',
  pv: '<path d="M26 0V11M9 11H43L50 43H2ZM7 21H45M5 32H47M19 11L16 43M33 11L36 43M26 43V53M14 53H38"/>',
  load: '<path d="M26 0V16M5 16H47L26 51Z"/>',
  ev: '<path d="M26 0V9M7 53H41M11 52V11Q11 9 14 9H35Q38 9 38 11V52M39 23H43Q48 23 48 28V43Q48 47 44 47H38M41 13L48 19V29M27 17L18 31H29L22 43"/>',
  storage:
    '<path d="M26 0V11M18 11H34"/><rect x="7" y="15" width="38" height="39" rx="4"/><path d="M16 27H36M26 21V33M16 43H36"/>'
}
