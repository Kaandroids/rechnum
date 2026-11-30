import { Line } from '../api';

/** A line of business of rechnum's list. */
export type LineCode = Line.CodeEnum;

/** rechnum's list, in the order the design canvas shows it. */
export const CODES: LineCode[] = Object.values(Line.CodeEnum);

/** At most as many as the server takes (LinesOfBusinessSettings.MOST). */
export const MOST_LINES = 30;

/** A line of business as kept: by its code, or in the organization's own words whatever the case. */
export function key(line: Line): string {
  return line.code ?? `own:${(line.own ?? '').toLowerCase()}`;
}

/** A line of business in the user's language: rechnum's name for a listed one, else as written. */
export function lineName(line: Line): string {
  return line.code ? label(line.code) : (line.own ?? '');
}

/** A listed line of business in the user's language. */
export function label(code: LineCode): string {
  switch (code) {
    case 'RETAIL':
      return $localize`:line of business:Retail`;
    case 'WHOLESALE':
      return $localize`:line of business:Wholesale`;
    case 'ONLINE_RETAIL':
      return $localize`:line of business:Online retail`;
    case 'CRAFTS':
      return $localize`:line of business:Crafts`;
    case 'CONSTRUCTION':
      return $localize`:line of business:Construction`;
    case 'HOSPITALITY':
      return $localize`:line of business:Hospitality`;
    case 'IT_AND_SOFTWARE':
      return $localize`:line of business:IT and software`;
    case 'CONSULTING':
      return $localize`:line of business:Consulting`;
    case 'LEGAL_AND_TAX_ADVICE':
      return $localize`:line of business:Legal and tax advice`;
    case 'HEALTH_AND_CARE':
      return $localize`:line of business:Health and care`;
    case 'MANUFACTURING':
      return $localize`:line of business:Manufacturing and industry`;
    case 'TRANSPORT_AND_LOGISTICS':
      return $localize`:line of business:Transport and logistics`;
    case 'REAL_ESTATE':
      return $localize`:line of business:Real estate`;
    case 'MARKETING_AND_MEDIA':
      return $localize`:line of business:Marketing and media`;
    case 'EDUCATION':
      return $localize`:line of business:Education`;
    case 'AGRICULTURE':
      return $localize`:line of business:Agriculture`;
    case 'NON_PROFIT':
      return $localize`:line of business:Association or non-profit`;
  }
}
