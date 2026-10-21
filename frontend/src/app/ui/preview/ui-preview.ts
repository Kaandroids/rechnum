import { ChangeDetectionStrategy, Component } from '@angular/core';
import { UiAlert, UiButton, UiCard, UiFormField, UiInput } from '..';

/** Shows every ui component in each state, for checking them in the browser while developing. */
@Component({
  selector: 'app-ui-preview',
  imports: [UiAlert, UiButton, UiCard, UiFormField, UiInput],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="mx-auto flex max-w-5xl flex-col gap-12 px-6 py-14">
      <h1 class="font-display text-4xl font-bold tracking-tight">ui components</h1>

      <section class="flex flex-col gap-4">
        <h2 class="font-mono text-xs tracking-widest text-muted uppercase">Button</h2>
        <div class="flex flex-wrap items-center gap-4">
          <button uiButton type="button">Primary</button>
          <button uiButton="accent" type="button">Accent</button>
          <button uiButton="secondary" type="button">Secondary</button>
          <button uiButton="text" type="button">Text</button>
          <button uiButton type="button" disabled>Disabled</button>
          <a uiButton="secondary" href="#">Link</a>
        </div>
      </section>

      <section class="flex flex-col gap-4">
        <h2 class="font-mono text-xs tracking-widest text-muted uppercase">Form field</h2>
        <div class="grid gap-8 sm:grid-cols-2">
          <ui-form-field label="Email" hint="We send the sign-in link here.">
            <input uiInput type="email" placeholder="anna@example.com" />
          </ui-form-field>
          <ui-form-field label="Email" error="Enter a valid email address.">
            <input uiInput type="email" value="anna@example" />
          </ui-form-field>
          <ui-form-field label="Password">
            <a uiFieldAction href="#" class="text-sm font-semibold text-accent">Forgot it?</a>
            <input uiInput type="password" value="correct horse" />
          </ui-form-field>
          <ui-form-field label="Disabled">
            <input uiInput value="Read only" disabled />
          </ui-form-field>
        </div>
      </section>

      <section class="flex flex-col gap-4">
        <h2 class="font-mono text-xs tracking-widest text-muted uppercase">Alert</h2>
        <ui-alert>Email or password is wrong.</ui-alert>
        <ui-alert tone="info">We have sent you an email with a link.</ui-alert>
      </section>

      <section class="flex flex-col gap-4">
        <h2 class="font-mono text-xs tracking-widest text-muted uppercase">Card</h2>
        <ui-card class="max-w-md">
          <form class="flex flex-col gap-6">
            <h3 class="font-display text-3xl font-bold tracking-tight">
              Sign in
              <span class="rounded-sm bg-marker px-1">without the hassle.</span>
            </h3>
            <ui-form-field label="Email">
              <input uiInput type="email" />
            </ui-form-field>
            <button uiButton type="submit">Sign in</button>
          </form>
        </ui-card>
      </section>
    </main>
  `,
})
export class UiPreview {}
