const CIRCLE = 'M14.5 8a6.5 6.5 0 1 1-13 0a6.5 6.5 0 0 1 13 0z';

/**
 * Every icon of the app, as path data of a 16×16 outline drawn by `ui-icon` (or by `ui-alert`, a
 * little bolder). One list, so an icon looks the same wherever it is used and a new screen finds the
 * one it needs; the UI preview shows them all with their names. The brand mark, the password field's
 * eye and the status markers are drawn on their own grids and stay with their components.
 */
export const ICONS = {
  // Pages of the navigation.
  overview: 'M2.5 7.5L8 3l5.5 4.5V13h-11z',
  inbox: 'M2.5 9.5h3l1 1.5h3l1-1.5h3M2.5 9.5L4 3.5h8l1.5 6V13h-11z',
  members:
    'M6 7.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5zM1.5 13.5c.5-2.5 2.3-4 4.5-4s4 1.5 4.5 4M11 2.8a2.5 2.5 0 010 4.5M12.5 9.8c1 .6 1.8 1.9 2 3.7',
  auditLog: 'M4 2.5h6l2.5 2.5v8.5h-8.5zM6.5 7h4M6.5 9.5h4M6.5 12h2.5',

  // Actions.
  close: 'M4 4l8 8M12 4l-8 8',
  menu: 'M2.5 4h11M2.5 8h11M2.5 12h11',
  add: 'M8 3v10M3 8h10',
  search: 'M7 12a5 5 0 100-10 5 5 0 000 10zM14 14l-3.5-3.5',
  filter: 'M2 4h12M4.5 8h7M7 12h2',
  check: 'M3 8.5l3 3 7-7',
  expand: 'M4 6l4 4 4-4',
  previous: 'M10 3L5 8l5 5',
  next: 'M6 3l5 5-5 5',
  choose: 'M5 6l3-3 3 3M5 10l3 3 3-3',
  collapseSidebar: 'M2.5 2.5h11v11h-11zM6 2.5v11M10.5 6L8.5 8l2 2',
  expandSidebar: 'M2.5 2.5h11v11h-11zM6 2.5v11M8.5 6l2 2-2 2',
  upload: 'M8 11V3.5M5 6.5L8 3.5l3 3M3 12.5h10',
  download: 'M8 2.5v8M4.5 7L8 10.5 11.5 7M3 13.5h10',
  undo: 'M5.5 3L2.5 6l3 3M2.5 6h7a3.75 3.75 0 0 1 0 7.5H8',
  edit: 'M10.5 2.5l3 3L6 13H3v-3zM9 4l3 3',
  zoomIn: 'M8 3v10M3 8h10',
  zoomOut: 'M3 8h10',
  fitWidth: 'M2 8h12M4.5 5.5L2 8l2.5 2.5M11.5 5.5L14 8l-2.5 2.5',
  fullScreen: 'M2 6V2h4M14 6V2h-4M2 10v4h4M14 10v4h-4',
  exitFullScreen: 'M6 2v4H2M10 2v4h4M6 14v-4H2M10 14v-4h4',
  more: 'M3.5 8h.01M8 8h.01M12.5 8h.01',

  // Things.
  // Cross hairs: shows where something stands.
  locate: 'M8 4.5a3.5 3.5 0 100 7 3.5 3.5 0 000-7zM8 1v3M8 12v3M1 8h3M12 8h3',
  // A gear: the settings of the organization.
  settings:
    'M8 10a2 2 0 100-4 2 2 0 000 4zM8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4',
  // A receipt with a torn edge: an invoice, not any document.
  invoice: 'M4 1.5h8v13l-2-1.2-2 1.2-2-1.2-2 1.2z M6 5h4M6 7.5h4M6 10h2.5',
  chart: 'M2.5 3.5h11v9h-11z M2.5 6.5h11 M6 6.5v6',
  document: 'M4 1.5h5.5L13 5v9.5H4z M9.5 1.5V5H13 M6 8.5h5 M6 11h3.5',
  folder: 'M2.5 4.5h4l1.5 1.5h5.5v7h-11z',
  // A calendar: what runs over time, such as depreciation over the years.
  calendar: 'M2.5 3.5h11v10h-11z M2.5 6.5h11 M5.5 2v3 M10.5 2v3',

  // Tones, each in its own shape: red and green look alike with deuteranopia.
  info: `${CIRCLE} M8 7.5v4M8 4.5V5`,
  warning: 'M8 1.8l6.6 11.7H1.4z M8 6.2v3.3M8 11.4v.4',
  danger: `${CIRCLE} M5.5 5.5l5 5M10.5 5.5l-5 5`,
  success: `${CIRCLE} M5 8.3l2 2 4-4.3`,
} as const;

export type IconName = keyof typeof ICONS;
