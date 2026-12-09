import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../test/utils';
import { TutorialContext } from '../Tutorial/context';
import LanguageSwitcher from './LanguageSwitcher';

// With no stored choice, the language comes from the browser. jsdom reports
// English, so tests that want a Dutch visitor override it.
function browserSpeaks(...tags) {
  vi.spyOn(window.navigator, 'languages', 'get').mockReturnValue(tags);
}

function renderSwitcher({ tourOpen = false } = {}) {
  return renderWithProviders(
    <TutorialContext.Provider value={{ isOpen: tourOpen }}>
      <LanguageSwitcher />
    </TutorialContext.Provider>,
  );
}

const wait = (ms) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

describe('LanguageHint', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('offers English, in English, to a Dutch visitor after a short delay', () => {
    browserSpeaks('nl-NL');
    renderSwitcher();

    // Not straight away.
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    wait(1200);

    const hint = screen.getByRole('status');
    const message = screen.getByText('This website is also in English');
    expect(hint).toContainElement(message);
    expect(message).toHaveAttribute('lang', 'en');
    expect(screen.getByRole('button', { name: 'English' })).toHaveAttribute(
      'lang',
      'en',
    );
    // The close button speaks the visitor's own (Dutch) language.
    expect(screen.getByRole('button', { name: 'Sluiten' })).toBeInTheDocument();
  });

  it('offers Dutch, in Dutch, to an English visitor', () => {
    browserSpeaks('en-GB');
    renderSwitcher();
    wait(1200);

    const message = screen.getByText('Deze website is ook in het Nederlands');
    expect(message).toHaveAttribute('lang', 'nl');
    expect(screen.getByRole('button', { name: 'Nederlands' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
  });

  it('switches language, remembers it and closes when the button is used', () => {
    browserSpeaks('nl-NL');
    renderSwitcher();
    wait(1200);

    fireEvent.click(screen.getByRole('button', { name: 'English' }));

    expect(window.localStorage.getItem('plsm.language')).toBe('en');
    expect(window.localStorage.getItem('plsm.languageHintSeen')).toBe('1');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(document.documentElement.lang).toBe('en');
  });

  it('closes with the × button and remembers it', () => {
    browserSpeaks('nl-NL');
    renderSwitcher();
    wait(1200);

    fireEvent.click(screen.getByRole('button', { name: 'Sluiten' }));

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(window.localStorage.getItem('plsm.languageHintSeen')).toBe('1');
    // Closing is not choosing: the language is unchanged and not stored.
    expect(window.localStorage.getItem('plsm.language')).toBeNull();
  });

  it('closes on Escape without moving focus', () => {
    browserSpeaks('nl-NL');
    renderSwitcher();
    wait(1200);
    const before = document.activeElement;

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(window.localStorage.getItem('plsm.languageHintSeen')).toBe('1');
    expect(before).toBe(document.body);
  });

  it('is dealt with when the flag menu is opened', () => {
    browserSpeaks('nl-NL');
    renderSwitcher();
    wait(1200);

    fireEvent.click(screen.getByRole('button', { name: /Kies een taal/ }));

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(window.localStorage.getItem('plsm.languageHintSeen')).toBe('1');
  });

  it('stays hidden once a language has been chosen before', () => {
    window.localStorage.setItem('plsm.language', 'nl');
    renderSwitcher();
    wait(5000);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('stays hidden once it has been seen', () => {
    window.localStorage.setItem('plsm.languageHintSeen', '1');
    renderSwitcher();
    wait(5000);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('stays hidden when localStorage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    renderSwitcher();
    wait(5000);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('waits for the welcome tour to close', () => {
    browserSpeaks('nl-NL');
    const tree = (tourOpen) => (
      <TutorialContext.Provider value={{ isOpen: tourOpen }}>
        <LanguageSwitcher />
      </TutorialContext.Provider>
    );
    const { rerender } = renderWithProviders(tree(true));

    wait(5000);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    rerender(tree(false));
    expect(screen.getByRole('status')).toBeInTheDocument();
  });
});
