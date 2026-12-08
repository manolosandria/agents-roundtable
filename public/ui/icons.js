const PATHS = {
  home: 'M4 11 12 4l8 7v9h-5v-6H9v6H4z',
  code: 'm8 7-5 5 5 5m8-10 5 5-5 5m-2-13-4 16',
  gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zm0-6v3m0 12v3M3 12h3m12 0h3M5.6 5.6l2.1 2.1m8.6 8.6 2.1 2.1m0-12.8-2.1 2.1m-8.6 8.6-2.1 2.1',
  plus: 'M12 7v10M7 12h10M4 4h16v16H4z',
  pin: 'M9 4h6l-1 6 3 3H7l3-3zm3 9v7',
  folder: 'M3 6h6l2 2h10v11H3z',
  folderPlus: 'M3 6h6l2 2h10v4M3 6v13h9m6-4v6m-3-3h6',
  chevron: 'm9 6 6 6-6 6',
  chat: 'M4 5h16v11H9l-5 4zm4 4h8m-8 3h5',
  clip: 'M8 12V7a4 4 0 0 1 8 0v9a2.5 2.5 0 0 1-5 0V8',
  send: 'M4 5l17 7-17 7 3-7zm3 7h7',
  sliders: 'M7 4v16m10-16v16M4 9h6m4 6h6',
  dots: 'M5 12h.01M12 12h.01M19 12h.01',
  user: 'M12 5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM5 20c1-4 4-5 7-5s6 1 7 5',
  check: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm-4 9 3 3 5-6',
  users: 'M9 6a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM3 19c1-3 3-4 6-4s5 1 6 4m1-13a3 3 0 0 1 0 6m2 3c2 0 3 2 3 4',
  log: 'M6 3h12v18H6zm3 5h6m-6 4h6m-6 4h4',
  arrow: 'M5 12h14m-5-5 5 5-5 5',
  stop: 'M7 7h10v10H7z',
  panel: 'M4 4h16v16H4zm5 0v16',
};

const stroke = { fill: 'none', stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };

export const iconNode = (dom, name) => dom.svg('svg', { viewBox: '0 0 24 24', class: 'icon', 'aria-hidden': 'true' }, dom.svg('path', { d: PATHS[name], ...stroke }));

// Versión estática y simplificada de la mascota, para el avatar de cada respuesta.
export function butlerAvatar(dom) {
  const line = d => dom.svg('path', { d, ...stroke });
  return dom.svg('svg', { viewBox: '0 0 40 44', class: 'butler', 'aria-hidden': 'true' },
    dom.svg('circle', { cx: 20, cy: 28, r: 13, ...stroke, 'stroke-dasharray': '0.5 3', 'stroke-width': '2' }),
    line('M13 14V4h14v10M8 15h24M13 11h14'),
    dom.svg('circle', { cx: 15.5, cy: 25, r: 4, ...stroke }),
    line('M12 28c-2 4-2 8-1 11M25 23v4M20 33c-2-3-6-2-8 1 3 1 6 1 8-1 2 2 5 2 8 1-2-3-6-4-8-1'));
}
