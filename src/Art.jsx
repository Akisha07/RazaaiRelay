const paths = {
  layers: 'M2 7l10-5 10 5-10 5z M2 12l10 5 10-5 M2 17l10 5 10-5',
  snow: 'M12 2v20M3 7l18 10M3 17L21 7M9 4l3 3 3-3M9 20l3-3 3 3M4 10l4-1-1-4M17 19l-1-4 4-1M4 14l4 1-1 4M17 5l-1 4 4 1',
  box: 'M3 7l9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5M12 12v10M7.5 4.5l9 5v4',
  people: 'M15 21v-2a5 5 0 00-5-5H7a5 5 0 00-5 5v2M12.5 7a4 4 0 11-8 0 4 4 0 018 0M16 3.5a4 4 0 010 7.5M17 14a6 6 0 015 6',
  check: 'M21 12a9 9 0 11-5-8M8 11l4 4 10-11',
  truck: 'M3 18H1V5h13v13H8M14 9h5l4 5v4h-2M14 18h3M8 18a2 2 0 11-4 0 2 2 0 014 0M21 18a2 2 0 11-4 0 2 2 0 014 0',
  train: 'M5 15V6Q5 2 12 2T19 6v9q0 3-3 3H8q-3 0-3-3M5 11h14M5 6h14M12 6v5M8 18l-3 4M16 18l3 4M8 14h.5M16 14h-.5',
  hospital: 'M6 21V3h12v18M2 21V9h4M22 21V9h-4M1 21h22M10 21v-5h4v5M12 6v6M9 9h6',
  hat: 'M3 16a9 9 0 016-9M21 16a9 9 0 00-6-9M10 12L9 5h6l-1 7M2 16h20v4H2z',
  edit: 'M4 16L17 3q1-1 2 0l2 2q1 1 0 2L8 20l-5 1zM14 6l4 4',
  guard: 'M12 2l9 4v5q0 7-9 11-9-4-9-11V6zM8 12l3 3 5-6',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 018 0v3M12 15v2',
  thermometer: 'M14 14.8V3.5a2.5 2.5 0 00-5 0v11.3a4.5 4.5 0 105 0z',
  refresh: 'M21 12a9 9 0 11-2.64-6.36M21 3v6h-6',
  alert: 'M12 9v4M12 17h.01M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z',
  mapPin: 'M12 21s-6-5.3-6-11a6 6 0 1112 0c0 5.7-6 11-6 11z M12 13a3 3 0 100-6 3 3 0 000 6z',
  clock: 'M12 22a10 10 0 100-20 10 10 0 000 20z M12 6v6l4 2',
  shield: 'M12 2l8 4v6c0 5.3-3.4 9.7-8 11-4.6-1.3-8-5.7-8-11V6l8-4z M9 12l2 2 4-4',
  arrowRight: 'M5 12h14M13 6l6 6-6 6',
}
export function Icon({ name, size = 20 }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>
}

export function Winter() {
  return <svg className="winter" viewBox="0 0 620 180" aria-hidden="true">
    <defs>
      <path id="fir" d="M0 0l-10 23 5-2-11 21 8-3-14 23 19-3v9h6v-9l19 3-14-23 8 3-11-21 5 2z"/>
    </defs>
    {Array.from({length: 52}, (_, i) => <circle key={i} cx={i*83%610} cy={i*i*19%133} r={i%3*.45+.65} fill="#bce7de"/>)}
    <circle cx="392" cy="58" r="46" fill="#fff" opacity=".07"/>
    <circle cx="392" cy="58" r="34" fill="#ffedbd"/>
    <path fill="#518e91" d="M0 180L128 89l33 14 92-72 101 76 70-36 28 8 84-54 100 79v76"/>
    <path fill="#b6ded8" d="M183 86l70-55 71 53-45-20 6 13-36-24-25 26 5-16zM465 71l71-46 65 52-62-30-16 15 3-13z"/>
    <path fill="#246469" d="M0 180l144-64 75 16 96-55 108 50 124-54 80 24v83"/>
    {Array.from({length: 32}, (_,i) => <use key={i} href="#fir" transform={`translate(${135+i*16} ${126-i*13%39}) scale(.75)`} fill="#104c51"/>)}
    <path fill="#acd7d4" d="M50 180Q320 103 620 147v33"/>
    <path fill="#663f35" d="M345 142v-30l29-24 31 25v30zM405 143v-30h55v31"/>
    <path fill="#123e43" d="M374 88h64l30 28h-64zM426 97V77h10v20"/>
    <path d="M337 116l37-32h64l30 30M374 84l33 31" stroke="#e3f5ef" strokeWidth="7" strokeLinejoin="round" fill="none"/>
    <path stroke="#ffca70" strokeWidth="10" d="M363 119v12m20-12v12m38-10v12m19-12v12"/>
    <path fill="#e3f5ef" d="M112 180Q245 126 403 143T620 120v60"/>
    <path fill="#81bcbf" d="M200 180Q293 155 347 162T620 126v54"/>
    {[[135,121,1],[186,85,1.5],[225,117,1],[304,97,1],[502,72,1.5],[555,21,2.5],[604,64,2]].map(([x,y,s])=><use key={x} href="#fir" transform={`translate(${x} ${y}) scale(${s})`} fill="#07383e"/>)}
  </svg>
}
