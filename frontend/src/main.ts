/// <reference types="@angular/localize" />

import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { App } from './app/app';
import { startMockMode } from './mock-mode';

// Before the app, so its first call to the API already meets the fake answers in mock mode.
startMockMode()
  .then(() => bootstrapApplication(App, appConfig))
  .catch((err) => console.error(err));
