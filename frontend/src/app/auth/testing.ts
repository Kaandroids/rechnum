import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideApi } from '../api';
import { Session } from './session';

export const authPageProviders = [
  provideHttpClient(),
  provideHttpClientTesting(),
  provideApi(''),
  provideRouter([]),
];

export function type(fixture: ComponentFixture<unknown>, selector: string, value: string) {
  const input: HTMLInputElement = fixture.nativeElement.querySelector(selector);
  input.value = value;
  input.dispatchEvent(new Event('input'));
  input.dispatchEvent(new Event('blur'));
}

export function clickButton(fixture: ComponentFixture<unknown>, text: string) {
  const buttons: HTMLButtonElement[] = Array.from(fixture.nativeElement.querySelectorAll('button'));
  const button = buttons.find((b) => b.textContent?.trim() === text);
  if (!button) {
    throw new Error(`No button "${text}"`);
  }
  button.click();
}

export function text(fixture: ComponentFixture<unknown>): string {
  return (fixture.nativeElement as HTMLElement).textContent?.replace(/\s+/g, ' ') ?? '';
}

export async function signIn() {
  const login = TestBed.inject(Session).login('anna@example.com', 'correct horse battery');
  TestBed.inject(HttpTestingController)
    .expectOne('/api/auth/login')
    .flush({ accessToken: 'access-1', expiresIn: 900, status: 'AUTHENTICATED' });
  await login;
}

/**
 * Lets awaited calls continue, which `whenStable` does not wait for, and updates the page if one is
 * given.
 */
export async function settle(fixture?: ComponentFixture<unknown>) {
  await new Promise((resolve) => setTimeout(resolve));
  fixture?.detectChanges();
}
