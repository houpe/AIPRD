// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { detectPrototypeDevice } from '../src/oneprd/PrototypePane';

describe('detectPrototypeDevice', () => {
  it('does not mistake a responsive desktop viewport for a phone', () => {
    expect(detectPrototypeDevice(
      '<meta name="viewport" content="width=device-width, initial-scale=1">'
      + '<style>.app { min-width: 1024px; } @media (max-width: 768px) { .app { min-width: 0; } }</style><body></body>',
    )).toBe('desktop');
  });

  it('detects a desktop page without a mobile viewport as desktop', () => {
    expect(detectPrototypeDevice(
      '<style>.shell { width: 1280px; }</style><body><div class="shell"></div></body>',
    )).toBe('desktop');
  });

  it('treats a fixed desktop viewport width as desktop', () => {
    expect(detectPrototypeDevice('<meta name="viewport" content="width=1440">')).toBe('desktop');
  });

  it('falls back to phone layout heuristics when viewport meta is absent', () => {
    expect(detectPrototypeDevice(
      '<style>.phone { width: 375px; } @media (max-width: 480px) { .phone { width: 100%; } }</style>'
      + '<body><div class="phone"></div></body>',
    )).toBe('mobile');
  });

  it('detects a responsive phone shell even when viewport only says device-width', () => {
    expect(detectPrototypeDevice(
      '<meta name="viewport" content="width=device-width, initial-scale=1">'
      + '<style>.phone-shell { width: 390px; }</style><body><div class="phone-shell"></div></body>',
    )).toBe('mobile');
  });

  it('keeps a phone frame mobile even when its styles include a min-width query', () => {
    expect(detectPrototypeDevice(
      '<meta name="viewport" content="width=device-width, initial-scale=1">'
      + '<style>.mobile-frame { width: 390px; } @media (min-width: 768px) { .mobile-frame { margin: 0 auto; } }</style>'
      + '<body><div class="mobile-frame"></div></body>',
    )).toBe('mobile');
  });

  it('detects a desktop page whose responsive layout lives in an external stylesheet', () => {
    expect(detectPrototypeDevice(
      '<meta name="viewport" content="width=device-width, initial-scale=1">'
      + '<link rel="stylesheet" href="assets/app.css"><body><div class="side"></div></body>',
      '.side { width: 220px; } @media (max-width: 1023px) { .side { transform: translateX(-100%); } }',
    )).toBe('desktop');
  });

  it('keeps a phone shell mobile when its width comes from an external stylesheet', () => {
    expect(detectPrototypeDevice(
      '<meta name="viewport" content="width=device-width, initial-scale=1">'
      + '<link rel="stylesheet" href="assets/app.css"><body><div class="phone-shell"></div></body>',
      '.phone-shell { width: 390px; }',
    )).toBe('mobile');
  });

  it('does not treat a desktop page with a mobile menu class as mobile', () => {
    expect(detectPrototypeDevice(
      '<meta name="viewport" content="width=device-width, initial-scale=1">'
      + '<style>.app { width: 1280px; } .mobile-menu { display: none; } @media (max-width: 768px) { .app { width: 100%; } }</style>'
      + '<body><div class="app"><button class="mobile-menu"></button></div></body>',
    )).toBe('desktop');
  });
});
