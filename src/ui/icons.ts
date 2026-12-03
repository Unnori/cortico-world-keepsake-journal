import { MARK_DEFS, type CalendarMarkKind } from './calendar-marks.ts';
import { PHOSPHOR_DUOTONE, type PhosphorIconId } from './phosphor-data.ts';

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Unified UI icon renderer backed by local Phosphor Icons Duotone assets
 * (`assets/icons/phosphor/`, MIT License — see `ASSETS_LICENSE.md`) plus two
 * lightweight handcrafted stationery ornaments (`seal` and `botanical`).
 * Rendered strictly via `document.createElementNS` with zero `innerHTML`.
 */
const PHOSPHOR_MAP = {
  calendar: 'calendar-dots',
  checkSquare: 'check-square',
  todo: 'check-square',
  book: 'book-open-text',
  timetable: 'book-open-text',
  heart: 'heart',
  sparkle: 'sparkle',
  sync: 'arrows-clockwise',
  plus: 'plus',
  edit: 'pencil-simple',
  trash: 'trash',
  chevronLeft: 'caret-left',
  chevronRight: 'caret-right',
  sun: 'sun',
  moon: 'moon-stars',
  moonStar: 'moon-stars',
  qr: 'qr-code',
  fileLink: 'link-simple',
  clip: 'link-simple',
  alert: 'warning',
  close: 'x',
  clock: 'clock',
  trace: 'clock',
  sliders: 'sliders-horizontal',
  swap: 'arrows-left-right',
  hourglass: 'hourglass-medium',
  ticket: 'calendar-heart',
  ribbon: 'repeat',
  image: 'image',
  leaf: 'leaf',
  cake: 'cake',
  exam: 'graduation-cap',
  travel: 'airplane-tilt',
  coffee: 'coffee',
  gift: 'gift',
  music: 'music-notes',
  health: 'heartbeat',
  star: 'star',
  sealCheck: 'seal-check',
} as const satisfies Record<string, PhosphorIconId>;

export type IconName = keyof typeof PHOSPHOR_MAP | 'seal' | 'botanical' | 'check';

export function phosphorSvg(doc: Document, id: PhosphorIconId, size = 18, className = ''): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 256 256');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'currentColor');
  svg.setAttribute('aria-hidden', 'true');
  if (className) svg.setAttribute('class', className);

  for (const entry of PHOSPHOR_DUOTONE[id]) {
    const path = doc.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', entry[0]);
    if (entry.length > 1 && entry[1]) path.setAttribute('opacity', entry[1]);
    svg.appendChild(path);
  }
  return svg;
}

function renderCustomOrnament(doc: Document, name: 'seal' | 'botanical' | 'check', size: number, className: string): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('aria-hidden', 'true');
  if (className) svg.setAttribute('class', className);

  if (name === 'check') {
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    const p = doc.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', 'M5 12.5l4.2 4.2L19 7');
    p.setAttribute('class', 'mtj-check-path');
    p.setAttribute('stroke', 'currentColor');
    p.setAttribute('stroke-width', '2.4');
    p.setAttribute('stroke-linecap', 'round');
    p.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(p);
    return svg;
  }

  if (name === 'botanical') {
    svg.setAttribute('viewBox', '0 0 120 48');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(Math.round(size * 0.4)));
    const paths = [
      { d: 'M8 38C28 36 52 26 84 18c12-3 22-4 30-3', stroke: 'currentColor', sw: '1.2', op: '0.28' },
      { d: 'M36 30c-2-8 3-14 11-14-1 8-5 13-11 14Z', fill: 'currentColor', op: '0.16' },
      { d: 'M62 23c1-8 7-13 15-12-2 7-8 12-15 12Z', fill: 'currentColor', op: '0.16' },
      { d: 'M88 17c4-6 10-9 17-7-4 6-10 8-17 7Z', fill: 'currentColor', op: '0.14' },
      { d: 'M48 28c4 6 10 9 16 7-3-6-9-8-16-7Z', fill: 'currentColor', op: '0.14' },
    ];
    for (const p of paths) {
      const node = doc.createElementNS(SVG_NS, 'path');
      node.setAttribute('d', p.d);
      if (p.stroke) {
        node.setAttribute('stroke', p.stroke);
        node.setAttribute('stroke-width', p.sw);
        node.setAttribute('stroke-linecap', 'round');
      }
      if (p.fill) node.setAttribute('fill', p.fill);
      node.setAttribute('opacity', p.op);
      svg.appendChild(node);
    }
    return svg;
  }

  svg.setAttribute('viewBox', '0 0 44 44');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  const halo = doc.createElementNS(SVG_NS, 'circle');
  halo.setAttribute('cx', '22');
  halo.setAttribute('cy', '22');
  halo.setAttribute('r', '20');
  halo.setAttribute('fill', 'currentColor');
  halo.setAttribute('opacity', '0.12');

  const scallop = doc.createElementNS(SVG_NS, 'path');
  scallop.setAttribute('d', 'M22 4.5c2.2 0 3.7 1.7 5.7 2.2 2 .5 4.2-.2 5.7 1.3s.8 3.7 1.3 5.7c.5 2 2.2 3.5 2.2 5.7s-1.7 3.7-2.2 5.7c-.5 2 .2 4.2-1.3 5.7s-3.7.8-5.7 1.3c-2 .5-3.5 2.2-5.7 2.2s-3.7-1.7-5.7-2.2c-2-.5-4.2.2-5.7-1.3s-.8-3.7-1.3-5.7c-.5-2-2.2-3.5-2.2-5.7s1.7-3.7 2.2-5.7c.5-2-.2-4.2 1.3-5.7s3.7-.8 5.7-1.3c2-.5 3.5-2.2 5.7-2.2Z');
  scallop.setAttribute('fill', 'currentColor');

  const ring = doc.createElementNS(SVG_NS, 'circle');
  ring.setAttribute('cx', '22');
  ring.setAttribute('cy', '22');
  ring.setAttribute('r', '12.6');
  ring.setAttribute('stroke', 'var(--mtj-seal-ink, #FFFDFC)');
  ring.setAttribute('stroke-opacity', '0.52');
  ring.setAttribute('stroke-width', '1.1');
  ring.setAttribute('stroke-dasharray', '2.4 2');

  const heart = doc.createElementNS(SVG_NS, 'path');
  heart.setAttribute('d', 'M22 28.4c-.3 0-.6-.1-.85-.34-3.35-3.05-5.5-5-5.5-7.46 0-1.9 1.48-3.34 3.3-3.34 1.2 0 2.3.65 3.05 1.7.75-1.05 1.85-1.7 3.05-1.7 1.82 0 3.3 1.44 3.3 3.34 0 2.46-2.15 4.41-5.5 7.46-.25.24-.55.34-.85.34Z');
  heart.setAttribute('fill', 'var(--mtj-seal-ink, #FFFDFC)');

  svg.append(halo, scallop, ring, heart);
  return svg;
}

export function svgIcon(doc: Document, name: IconName, size = 18, className = ''): SVGSVGElement {
  if (name === 'seal' || name === 'botanical' || name === 'check') {
    return renderCustomOrnament(doc, name, size, className);
  }
  return phosphorSvg(doc, PHOSPHOR_MAP[name], size, className);
}

export function calendarMarkSvg(doc: Document, kind: CalendarMarkKind, size = 14, className = ''): SVGSVGElement {
  return phosphorSvg(doc, MARK_DEFS[kind].phosphor, size, className);
}
