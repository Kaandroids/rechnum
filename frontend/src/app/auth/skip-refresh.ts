import { HttpContextToken } from '@angular/common/http';

/** Marks an API call whose 401 is expected and must not trigger a refresh and retry. */
export const SKIP_REFRESH = new HttpContextToken(() => false);
