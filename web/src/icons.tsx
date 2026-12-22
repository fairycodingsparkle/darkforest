/** Small line icons, drawn on a 16 by 16 grid. */
const PATHS = {
  chevron: 'M5 6.5L8 9.5L11 6.5', close: 'M4.5 4.5l7 7m0-7l-7 7', play: 'M5.5 3.5v9l7-4.5z', pause: 'M5.5 4v8M10.5 4v8', back: 'M10 4L6 8l4 4', on: 'M6 4l4 4l-4 4', plus: 'M8 4v8M4 8h8', minus: 'M4 8h8',
  help: 'M5.5 6a2.500 2.500 0 1 1 3.700 2.200c-.8.5-1.200.9-1.200 1.800M8 12.800v.01', whole: 'M3 6V3h3M10 3h3v3M13 10v3h-3M6 13H3v-3', panels: 'M2.5 3.5h11v9h-11zM6 3.5v9M10.5 3.5v9', eye: 'M1.5 8S4 4 8 4s6.5 4 6.5 4S12 12 8 12S1.5 8 1.5 8zM8 6.500a1.5 1.5 0 1 0 .01 0z', crown: 'M2.5 12h11M3 9.500L2.5 5l3 2L8 3.500l2.5 3.500l3-2L13 9.500z',
  worlds: 'M8 4.500a3.5 3.5 0 1 0 .01 0zM1.5 10.500C4 12 12 8 14.5 5.5', development: 'M3 12.500V9M6.33 12.500V6.500M9.66 12.500V8M13 12.500V3.5', energy: 'M9 1.500L4 9h3.500L7 14.500L12 7H8.500z',
  industry: 'M2.5 13V7l3.5 2.500V7l3.5 2.500V3.500h3V13z', sensing: 'M3 4c0 5 4 9 9 9M8 8l3.5-3.500M11.5 2.500a2 2 0 1 0 .01 0zM5 13l1.5-2.5', propulsion: 'M9 2.500c3 0 4.5 1.5 4.5 4.500L8.5 12L4 7.500zM4.5 8L2 9l2 1M8 11.500L7 14l-1-2M3 13l1.5-1.5', weapons: 'M8 2v3M8 11v3M2 8h3M11 8h3M8 4.500a3.5 3.5 0 1 0 .01 0z', shielding: 'M8 2l5 2v4c0 3-2 5-5 6c-3-1-5-3-5-6V4z', efficiency: 'M13 3C6 3 3 6 3 10c0 2 1 3 3 3c4 0 7-3 7-10zM3 13.500L9 7.5',
  launch: 'M2.5 8h10M9 4.500L12.5 8L9 11.5', settle: 'M8 13V3M4 9l4 4l4-4', strike: 'M8 1.500l1.5 4.500L14.5 8L9.5 10L8 14.500L6.5 10L1.5 8L6.5 6z', extinct: 'M4 4l8 8m0-8l-8 8M8 1.500a6.5 6.5 0 1 0 .01 0z', speak: 'M2.5 3.500h11v7H7l-3 2.500v-2.500H2.500z', dot: 'M8 6a2 2 0 1 0 .01 0z',
}
export type IconName = keyof typeof PATHS
export const Icon = ({ name, label }: { name: IconName; label?: string }) => <svg className={`icon ${name}`} viewBox="0 0 16 16" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}><path d={PATHS[name]} /></svg>
