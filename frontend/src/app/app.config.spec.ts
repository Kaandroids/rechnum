import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AuthService } from './api';
import { appConfig } from './app.config';

describe('appConfig', () => {
  it('calls the API on the frontend origin', () => {
    TestBed.configureTestingModule({
      providers: [...appConfig.providers, provideHttpClientTesting()],
    });

    TestBed.inject(AuthService).login({ email: 'a@example.com', password: 'secret' }).subscribe();

    TestBed.inject(HttpTestingController).expectOne('/api/auth/login');
  });
});
