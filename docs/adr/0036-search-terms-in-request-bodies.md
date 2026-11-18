# 0036. Search terms in request bodies, never in URLs

- Status: Accepted
- Date: 2026-11-18

## Context

The inbox gets a search (#317). Its first version sent the search term as a query parameter (`GET …/documents?q=Mustermann`). Search terms are often personal data: the name of a supplier who is a sole trader, of a freelancer, of an employee on a receipt. A URL is kept in more places than the app controls: the request logs of Cloud Run and of any proxy or load balancer in front of it (by default 30 days), the browser's history and address bar suggestions, a `Referer` sent elsewhere. None of these follow the app's retention and deletion rules (ADR 0017), and the app's own rule is to keep personal data out of URLs.

## Decision

- **A search term travels in the body of a `POST`**, never in a URL or query string: `POST …/documents/search` for the list, `POST …/documents/search/counts` for the counts of the views. The term is not logged by the app.
- **Filters that are no personal data may stay in the URL or the query string**, such as a view or a page cursor. Who uploaded a document is filtered by a user id, which goes in the body together with the term.
- **The plain list without a search** stays `GET …/documents?view=…`.
- **Every later search follows this**, such as the audit log's (#319) and a search over extracted values (Review & release).

## Consequences

- Search terms stay out of request logs, proxies and browser history.
- A search is not kept in the address bar: a reload or a shared link shows the view without it. The view itself is kept.
- A read is a `POST`, so it is not cached by HTTP caches, which the app does not rely on for these lists anyway.
