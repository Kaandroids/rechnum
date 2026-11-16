import { FOCUS_OUTLINE } from '../app/ui/focus';
import { SCENARIOS, signInAs } from './data';
import { current } from './store';

/**
 * The band on every page that says the data is fake (ADR 0032), with whom to sign in as, the
 * scenarios and the emails the real app would have sent. Outside Angular, so no screen knows of it;
 * built from text nodes only, since emails carry what people typed.
 */
export function showBand(): { update(): void } {
  const band = document.createElement('details');
  band.setAttribute('aria-label', 'Mock mode');
  // In English in the German build too: it is about the mock, not part of the app.
  band.lang = 'en';
  band.className =
    'border-b border-attention-line bg-attention-surface px-4 py-2 text-sm wrap-anywhere text-attention-ink';
  // Kept across updates, so focus on it is never lost to <body> when an email arrives.
  const summary = element('summary', `cursor-pointer font-bold ${FOCUS_OUTLINE}`, '');
  const details = document.createElement('div');
  band.append(summary, details);
  document.body.prepend(band);

  const update = () => {
    const data = current();
    summary.textContent =
      `Mock mode: fake data, kept in this tab only · scenario: ${data.scenario}` +
      (data.mails.length ? ` · ${data.mails.length} email(s)` : '');
    const focusWasInside = details.contains(document.activeElement);
    details.replaceChildren(
      element('p', 'mt-2', 'Sign in with any password as:'),
      list(signInAs().map((each) => text(`${each.email} (${each.role})`))),
      element('p', 'mt-2', 'Start over in a scenario, signed out:'),
      list(SCENARIOS.map((scenario) => link(`/?scenario=${scenario}`, scenario))),
      ...(data.mails.length
        ? [
            element('p', 'mt-2', 'Emails the app would have sent, newest first:'),
            list(
              data.mails.map((mail) => {
                const item = text(`To ${mail.to}: ${mail.subject}`);
                if (mail.link) {
                  item.append(' · ', link(mail.link, 'open the link'));
                }
                return item;
              }),
            ),
          ]
        : []),
    );
    if (focusWasInside) {
      summary.focus();
    }
  };
  update();
  return {
    update() {
      update();
      band.open = true;
    },
  };
}

function element(tag: string, className: string, content: string): HTMLElement {
  const created = document.createElement(tag);
  created.className = className;
  created.textContent = content;
  return created;
}

function text(content: string): HTMLSpanElement {
  const span = document.createElement('span');
  span.textContent = content;
  return span;
}

function link(href: string, content: string): HTMLAnchorElement {
  const anchor = document.createElement('a');
  anchor.href = href;
  // At least 24 px high, so neighbouring links in the lists are not tapped by mistake.
  anchor.className = `inline-block py-0.5 underline ${FOCUS_OUTLINE}`;
  anchor.textContent = content;
  return anchor;
}

function list(items: HTMLElement[]): HTMLUListElement {
  const ul = document.createElement('ul');
  ul.className = 'ml-5 list-disc';
  for (const item of items) {
    const li = document.createElement('li');
    li.append(item);
    ul.append(li);
  }
  return ul;
}
