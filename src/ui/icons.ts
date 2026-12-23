/** Line icons on a 24 unit grid, drawn for this project. */
const P = {
  pause: 'M8.5 6v12M15.5 6v12',
  play: 'M8 5.8v12.4l10-6.2z',
  camera: 'M4 8.2h3.1l1.5-2.2h6.8l1.5 2.2H20v9.8H4zM12 16a3.3 3.3 0 1 0 0-6.6 3.3 3.3 0 0 0 0 6.6z',
  gear: 'M12 3.5v7.2M8.2 3.5h7.6M12 7l-3-3.4M12 20.4a4.9 4.9 0 1 0 0-9.8 4.9 4.9 0 0 0 0 9.8zM12 17a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z',
  brake:
    'M12 17.4a5.4 5.4 0 1 0 0-10.8 5.4 5.4 0 0 0 0 10.8zM5.6 6.4a8.6 8.6 0 0 0 0 11.2M18.4 6.4a8.6 8.6 0 0 1 0 11.2M12 9v3.6M12 14.6v.2',
  airbrake: 'M3 15.5h18M12 15.5L7 7M17.5 15.5L12.5 7',
  systems:
    'M4 7h9M17 7h3M4 12h3M11 12h9M4 17h7M15 17h5M15 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM9 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM13 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  autopilot: 'M12 4v3M12 17v3M4 12h3M17 12h3M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z',
  back: 'M14.5 5.5L8 12l6.5 6.5',
  restart: 'M5.2 12a6.8 6.8 0 1 0 2.3-5.1M7.8 3.4v3.9h3.9',
  replay: 'M11.5 6.5L5 12l6.5 5.5zM19 6.5L12.5 12l6.5 5.5z',
  home: 'M4.5 11.2L12 4.8l7.5 6.4M6.6 9.8V19h10.8V9.8',
  settings:
    'M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM12 3.6v2.2M12 18.2v2.2M3.6 12h2.2M18.2 12h2.2M6.1 6.1l1.5 1.5M16.4 16.4l1.5 1.5M6.1 17.9l1.5-1.5M16.4 7.6l1.5-1.5',
  close: 'M6.5 6.5l11 11M17.5 6.5l-11 11',
  chevron: 'M9.5 5.5L16 12l-6.5 6.5',
  phone:
    'M4 8.2A1.7 1.7 0 0 1 5.7 6.500h12.600A1.700 1.700 0 0 1 20 8.200v7.600a1.700 1.700 0 0 1-1.700 1.700H5.700A1.700 1.700 0 0 1 4 15.800zM6.700 10.700v2.600',
} as const;
export type Icon = keyof typeof P;
export const icon = (n: Icon) => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', 'ic');
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', P[n]);
  s.append(p);
  return s;
};
