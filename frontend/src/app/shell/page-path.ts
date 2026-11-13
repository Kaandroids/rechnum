import { ActivatedRouteSnapshot } from '@angular/router';
import type { PathPart } from '../ui';

/**
 * Route data key for the route's part in the page path: a string in `data` for a section, or a
 * resolver for an object such as an invoice number.
 */
export const PATH_LABEL = 'pathLabel';

/** The parts of the current page's path, from the outermost route with a label to the page. */
export function pagePath(root: ActivatedRouteSnapshot): PathPart[] {
  const parts: PathPart[] = [];
  const segments: string[] = [];
  for (let route: ActivatedRouteSnapshot | null = root; route; route = route.firstChild) {
    segments.push(...route.url.map((segment) => segment.path));
    // Only the route's own label: `data` also holds what child routes inherit from their parent.
    const config = route.routeConfig;
    const label: unknown = config?.resolve?.[PATH_LABEL]
      ? route.data[PATH_LABEL]
      : config?.data?.[PATH_LABEL];
    if (typeof label === 'string' && label) {
      parts.push({ label, url: '/' + segments.join('/') });
    }
  }
  return parts;
}
