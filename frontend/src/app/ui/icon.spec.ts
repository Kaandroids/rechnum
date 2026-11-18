import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { UiIcon } from './icon';
import { IconName, ICONS } from './icons';

@Component({
  imports: [UiIcon],
  template: '<ui-icon [name]="name()" />',
})
class Host {
  readonly name = signal<IconName>('close');
}

describe('UiIcon', () => {
  it('draws the named icon from the list, hidden from screen readers', () => {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const icon: HTMLElement = fixture.nativeElement.querySelector('ui-icon');

    expect(icon.querySelector('path')?.getAttribute('d')).toBe(ICONS.close);
    expect(icon.getAttribute('aria-hidden')).toBe('true');

    fixture.componentInstance.name.set('upload');
    fixture.detectChanges();
    expect(icon.querySelector('path')?.getAttribute('d')).toBe(ICONS.upload);
  });
});
