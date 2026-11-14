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

/** The button the user reads as `text`, or undefined when there is none. */
export function findButton(
  fixture: ComponentFixture<unknown>,
  text: string,
): HTMLButtonElement | undefined {
  const buttons: HTMLButtonElement[] = Array.from(fixture.nativeElement.querySelectorAll('button'));
  return buttons.find((b) => b.textContent?.replace(/\s+/g, ' ').trim() === text);
}

export function clickButton(fixture: ComponentFixture<unknown>, text: string) {
  const button = findButton(fixture, text);
  if (!button) {
    throw new Error(`No button "${text}"`);
  }
  button.click();
}

export function text(fixture: ComponentFixture<unknown>): string {
  return (fixture.nativeElement as HTMLElement).textContent?.replace(/\s+/g, ' ') ?? '';
}

export async function signIn(userId = 'user-1') {
  const login = TestBed.inject(Session).login('anna@example.com', 'correct horse battery');
  TestBed.inject(HttpTestingController)
    .expectOne('/api/auth/login')
    .flush({ accessToken: accessToken(userId), expiresIn: 900, status: 'AUTHENTICATED' });
  await login;
}

/** An access token shaped like the backend's, unsigned: the frontend only reads its subject. */
export function accessToken(userId: string, organizationId?: string): string {
  const payload = btoa(JSON.stringify({ sub: userId, org: organizationId }))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `header.${payload}.signature`;
}

/**
 * Lets awaited calls continue, which `whenStable` does not wait for, and updates the page if one is
 * given.
 */
export async function settle(fixture?: ComponentFixture<unknown>) {
  await new Promise((resolve) => setTimeout(resolve));
  fixture?.detectChanges();
}
