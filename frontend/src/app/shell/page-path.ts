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
    const label = ownLabel(route);
    if (!label) {
      continue;
    }
    // Segments as link commands, not a joined string: a segment may contain an encoded slash.
    const part: PathPart = { label, link: ['/', ...segments], current: false };
    // An empty child path with its own label names the same page more precisely.
    if (parts.at(-1)?.link.length === part.link.length) {
      parts.pop();
    }
    parts.push(part);
  }
  // The page itself only when no unlabelled route lies below the last part, such as an edit form.
  const last = parts.at(-1);
  if (last && last.link.length === segments.length + 1) {
    last.current = true;
  }
  return parts;
}

// Only the route's own label: `data` also holds what child routes inherit from their parent. A
// resolver that yields no text falls back to the label in `data`.
function ownLabel(route: ActivatedRouteSnapshot): string | null {
  const config = route.routeConfig;
  const resolved: unknown = config?.resolve?.[PATH_LABEL] ? route.data[PATH_LABEL] : null;
  const label: unknown = typeof resolved === 'string' ? resolved : config?.data?.[PATH_LABEL];
  return typeof label === 'string' && label ? label : null;
}
