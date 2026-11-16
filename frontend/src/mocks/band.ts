import { SCENARIOS, SIGN_IN_AS } from './data';
import { current } from './store';

/**
 * The band on every page that says the data is fake (ADR 0032), with whom to sign in as, the
 * scenarios and the emails the real app would have sent. Outside Angular, so no screen knows of it;
 * built from text nodes only, since emails carry what people typed.
 */
export function showBand(): { update(): void } {
  const band = document.createElement('details');
  band.setAttribute('aria-label', 'Mock mode');
  band.className =
    'border-b border-attention-line bg-attention-surface px-4 py-2 text-sm text-attention-ink';
  document.body.prepend(band);

  const update = () => {
    const data = current();
    band.replaceChildren(
      element(
        'summary',
        'cursor-pointer font-bold',
        `Mock mode: fake data, kept in this tab only · scenario: ${data.scenario}` +
          (data.mails.length ? ` · ${data.mails.length} email(s)` : ''),
      ),
      element('p', 'mt-2', 'Sign in with any password as:'),
      list(SIGN_IN_AS.map((each) => text(`${each.email} (${each.role})`))),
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
  anchor.className = 'underline';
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
