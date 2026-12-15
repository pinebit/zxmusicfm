import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { GeneratedCatalog } from '../content/schemas.ts';
import { PLAYER_STORAGE_KEY } from '../playback/persistence.ts';
import { App } from './App.tsx';

const mobilePortraitQuery =
  '(max-width: 1024px) and (orientation: portrait) and (hover: none) and (pointer: coarse)';
const requestFullscreenDescriptor = Object.getOwnPropertyDescriptor(
  Element.prototype,
  'requestFullscreen',
);

const emptyCatalog: GeneratedCatalog = {
  schemaVersion: 1,
  waveforms: {
    url: `/generated/waveforms.${'a'.repeat(64)}.bin`,
    sha256: 'a'.repeat(64),
    byteLength: 16,
    formatVersion: 1,
    bucketCount: 2048,
    channelCount: 3,
  },
  tracks: [],
};

const digest = '0'.repeat(64);
const catalogWithTrack: GeneratedCatalog = {
  ...emptyCatalog,
  tracks: [
    {
      id: 'solitude',
      order: 1,
      title: 'Solitude',
      author: 'Pator',
      sourceUrl: 'https://example.com/solitude',
      subsong: 1,
      sourceFormat: 'PSG',
      runtimeFormat: 'YM6',
      runtimeUrl: `/generated/tracks/solitude.${digest}.ym`,
      runtimeSha256: digest,
      runtimeByteLength: 1,
      durationSeconds: 2,
      durationSource: 'source',
      chipType: 'AY',
      chipClockHz: 1_773_400,
      frameRateHz: 50,
      channelLayout: 'ABC',
      measuredLoudnessLufs: -9,
      normalizationGainDb: 0,
      waveformByteOffset: 32,
      waveformByteLength: 12_288,
    },
  ],
};

const catalogWithTwoTracks: GeneratedCatalog = {
  ...catalogWithTrack,
  tracks: [
    ...catalogWithTrack.tracks,
    ...catalogWithTrack.tracks.map((track) => ({
      ...track,
      id: 'ramparts',
      order: 2,
      title: 'Ramparts',
    })),
  ],
};

// Places the selected row far below the viewport and records scrolls to it.
function stubOffscreenSelectedRow(): ReturnType<typeof vi.fn> {
  vi.stubGlobal(
    'AudioContext',
    class {
      state = 'running';
      close = () => Promise.resolve();
      resume = () => Promise.resolve();
    },
  );
  vi.stubGlobal('crypto', { subtle: {} });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: HTMLElement) {
      const top = this.classList.contains('selected') ? 2000 : 0;
      return { top, bottom: top + 100 } as DOMRect;
    },
  );
  const scrollIntoView = vi.fn();
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: scrollIntoView,
  });
  return scrollIntoView;
}

function stubMobilePortrait(): void {
  const noop = (): void => undefined;
  vi.stubGlobal('matchMedia', (query: string): MediaQueryList => ({
    matches: query === mobilePortraitQuery,
    media: query,
    onchange: null,
    addEventListener: noop,
    removeEventListener: noop,
    addListener: noop,
    removeListener: noop,
    dispatchEvent: () => false,
  }));
}

afterEach(() => {
  if (requestFullscreenDescriptor === undefined) {
    Reflect.deleteProperty(Element.prototype, 'requestFullscreen');
  } else {
    Object.defineProperty(
      Element.prototype,
      'requestFullscreen',
      requestFullscreenDescriptor,
    );
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
});

describe('App', () => {
  it('shows the empty-state for a valid empty catalog', async () => {
    render(<App catalogLoader={() => Promise.resolve(emptyCatalog)} />);

    expect(await screen.findByText('No tracks available')).toBeInTheDocument();
  });

  it('retries catalog loading without reloading the page', async () => {
    const user = userEvent.setup();
    let attempt = 0;
    const catalogLoader = () => {
      attempt += 1;
      return attempt === 1
        ? Promise.reject(new Error('Catalog unavailable.'))
        : Promise.resolve(emptyCatalog);
    };

    render(<App catalogLoader={catalogLoader} />);

    expect(
      await screen.findByText('The station list could not be loaded.'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry catalog' }));

    expect(await screen.findByText('No tracks available')).toBeInTheDocument();
    expect(attempt).toBe(2);
  });

  it('shows the selected track title and author on the ON AIR sign', async () => {
    localStorage.setItem(
      PLAYER_STORAGE_KEY,
      JSON.stringify({
        schemaVersion: 1,
        selectedTrackId: 'solitude',
        positionSeconds: 0,
        volume: 0.8,
        shuffle: false,
      }),
    );

    try {
      render(<App catalogLoader={() => Promise.resolve(catalogWithTrack)} />);

      expect(await screen.findByText('- Solitude | Pator')).toBeInTheDocument();
    } finally {
      localStorage.removeItem(PLAYER_STORAGE_KEY);
    }
  });

  it('blocks scrolling on held Space but leaves modified shortcuts alone', async () => {
    vi.stubGlobal('AudioContext', vi.fn());
    vi.stubGlobal('crypto', { subtle: {} });
    localStorage.setItem(
      PLAYER_STORAGE_KEY,
      JSON.stringify({
        schemaVersion: 1,
        selectedTrackId: 'solitude',
        positionSeconds: 0,
        volume: 0.8,
        shuffle: false,
      }),
    );
    try {
      render(<App catalogLoader={() => Promise.resolve(catalogWithTrack)} />);
      await screen.findByText('- Solitude | Pator');
      const space = { code: 'Space', key: ' ' };
      expect(fireEvent.keyDown(document.body, { ...space, repeat: true })).toBe(
        false,
      );
      expect(
        fireEvent.keyDown(document.body, { ...space, shiftKey: true }),
      ).toBe(true);
      expect(AudioContext).not.toHaveBeenCalled();
    } finally {
      localStorage.removeItem(PLAYER_STORAGE_KEY);
    }
  });

  it('keeps the main play button enabled before a track is selected', async () => {
    vi.stubGlobal('AudioContext', vi.fn());
    vi.stubGlobal('crypto', { subtle: {} });

    render(<App catalogLoader={() => Promise.resolve(catalogWithTrack)} />);

    expect(
      await screen.findByRole('button', { name: 'Play first track' }),
    ).toBeEnabled();
    expect(screen.getByText('- Pick a track')).toHaveClass('on-air-track');
  });

  it('enters and exits distraction-free mode without fullscreen support', async () => {
    const user = userEvent.setup();

    render(<App catalogLoader={() => Promise.resolve(catalogWithTrack)} />);

    const enterButton = await screen.findByRole('button', {
      name: 'Enter distraction-free mode',
    });
    await user.click(enterButton);

    const exitButton = screen.getByRole('button', {
      name: 'Exit distraction-free mode',
    });
    const layout = exitButton.closest('.player-layout');
    expect(layout).toHaveClass('deck-maximized');
    expect(document.querySelector('.app-shell')).toHaveClass('deck-focus-mode');
    expect(document.body.style.overflow).toBe('hidden');

    await user.keyboard('{Escape}');

    await waitFor(() =>
      expect(
        screen.getByRole('button', {
          name: 'Enter distraction-free mode',
        }),
      ).toHaveFocus(),
    );
    expect(layout).not.toHaveClass('deck-maximized');
    expect(document.body.style.overflow).toBe('');

    await user.click(
      screen.getByRole('button', {
        name: 'Enter distraction-free mode',
      }),
    );
    await user.click(
      screen.getByRole('button', {
        name: 'Exit distraction-free mode',
      }),
    );
    expect(layout).not.toHaveClass('deck-maximized');

    await user.click(
      screen.getByRole('button', {
        name: 'Enter distraction-free mode',
      }),
    );
    if (layout === null) throw new Error('Player layout is missing.');
    await user.click(layout);
    expect(layout).not.toHaveClass('deck-maximized');
  });

  it('requests landscape after entering native fullscreen on mobile', async () => {
    const user = userEvent.setup();
    const requestFullscreen = vi.fn(() => Promise.resolve());
    const lock = vi.fn(() => Promise.resolve());
    stubMobilePortrait();
    vi.stubGlobal('screen', { orientation: { lock } });
    Object.defineProperty(Element.prototype, 'requestFullscreen', {
      configurable: true,
      value: requestFullscreen,
    });

    render(<App catalogLoader={() => Promise.resolve(catalogWithTrack)} />);

    const enterButton = await screen.findByRole('button', {
      name: 'Enter distraction-free mode',
    });
    await user.click(enterButton);

    expect(requestFullscreen).toHaveBeenCalledOnce();
    await waitFor(() => expect(lock).toHaveBeenCalledWith('landscape'));
  });

  it('keeps mobile distraction-free mode available after a rejected landscape lock', async () => {
    const user = userEvent.setup();
    const requestFullscreen = vi.fn(() => Promise.resolve());
    const lock = vi.fn(() => Promise.reject(new Error('Lock rejected.')));
    stubMobilePortrait();
    vi.stubGlobal('screen', { orientation: { lock } });
    Object.defineProperty(Element.prototype, 'requestFullscreen', {
      configurable: true,
      value: requestFullscreen,
    });

    render(<App catalogLoader={() => Promise.resolve(catalogWithTrack)} />);

    const enterButton = await screen.findByRole('button', {
      name: 'Enter distraction-free mode',
    });
    await user.click(enterButton);
    await waitFor(() => expect(lock).toHaveBeenCalledTimes(1));
    expect(enterButton).toBeInTheDocument();

    await user.click(enterButton);
    await waitFor(() => expect(lock).toHaveBeenCalledTimes(2));
    expect(requestFullscreen).toHaveBeenCalledTimes(2);
  });

  it('hides mobile distraction-free mode when landscape locking is unavailable', async () => {
    stubMobilePortrait();

    render(<App catalogLoader={() => Promise.resolve(catalogWithTrack)} />);

    await screen.findByRole('button', { name: 'Play Solitude' });
    expect(
      screen.queryByRole('button', {
        name: 'Enter distraction-free mode',
      }),
    ).not.toBeInTheDocument();
  });

  it('offers a way back to the deck after it scrolls above the viewport', async () => {
    const user = userEvent.setup();
    const observe = vi.fn();
    const disconnect = vi.fn();
    let observerCallback: IntersectionObserverCallback | undefined;
    const observer = {
      root: null,
      rootMargin: '0px',
      scrollMargin: '0px',
      thresholds: [0],
      observe,
      unobserve: vi.fn(),
      disconnect,
      takeRecords: () => [],
    } satisfies IntersectionObserver;

    class StubIntersectionObserver implements IntersectionObserver {
      readonly root = observer.root;
      readonly rootMargin = observer.rootMargin;
      readonly scrollMargin = observer.scrollMargin;
      readonly thresholds = observer.thresholds;
      readonly observe = observer.observe;
      readonly unobserve = observer.unobserve;
      readonly disconnect = observer.disconnect;
      readonly takeRecords = observer.takeRecords;

      constructor(callback: IntersectionObserverCallback) {
        observerCallback = callback;
      }
    }

    vi.stubGlobal('IntersectionObserver', StubIntersectionObserver);
    render(<App catalogLoader={() => Promise.resolve(catalogWithTrack)} />);

    const deck = await screen.findByRole('complementary', {
      name: 'Playback deck',
    });
    await waitFor(() => expect(observe).toHaveBeenCalledWith(deck));
    const bounds = { bottom: -1 } as DOMRectReadOnly;
    act(() => {
      observerCallback?.(
        [
          {
            boundingClientRect: bounds,
            intersectionRatio: 0,
            intersectionRect: bounds,
            isIntersecting: false,
            rootBounds: null,
            target: deck,
            time: 0,
          },
        ],
        observer,
      );
    });

    const scrollIntoView = vi.fn();
    deck.scrollIntoView = scrollIntoView;
    await user.click(
      screen.getByRole('button', {
        name: 'Back to player',
      }),
    );

    expect(scrollIntoView).toHaveBeenCalledWith({
      behavior: 'smooth',
      block: 'start',
    });
    expect(deck).toHaveFocus();
    expect(disconnect).not.toHaveBeenCalled();
  });

  it('scrolls a newly selected track into view beside the sticky deck', async () => {
    const user = userEvent.setup();
    const scrollIntoView = stubOffscreenSelectedRow();
    render(<App catalogLoader={() => Promise.resolve(catalogWithTwoTracks)} />);

    const deck = await screen.findByRole('complementary', {
      name: 'Playback deck',
    });
    deck.style.position = 'sticky';
    await user.click(screen.getByRole('button', { name: 'Play Ramparts' }));

    await waitFor(() =>
      expect(scrollIntoView).toHaveBeenCalledWith({
        behavior: 'smooth',
        block: 'center',
      }),
    );
    expect(scrollIntoView.mock.contexts).toEqual([
      screen.getByRole('button', { name: /Ramparts$/ }).closest('li'),
    ]);
  });

  it('keeps the stacked deck in view when the track changes from it', async () => {
    const user = userEvent.setup();
    const scrollIntoView = stubOffscreenSelectedRow();
    render(<App catalogLoader={() => Promise.resolve(catalogWithTwoTracks)} />);

    await user.click(
      await screen.findByRole('button', { name: 'Play Ramparts' }),
    );

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /Ramparts$/ }).closest('li'),
      ).toHaveClass('selected'),
    );
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it('explains why shuffle is unavailable on a single-track catalog', async () => {
    render(<App catalogLoader={() => Promise.resolve(catalogWithTrack)} />);

    const shuffle = await screen.findByRole('button', { name: 'Shuffle' });
    expect(shuffle).toBeDisabled();
    expect(shuffle).toHaveAttribute(
      'title',
      'Shuffle needs at least two tracks',
    );
  });

  it('renders playback progress beneath the ON AIR text', async () => {
    localStorage.setItem(
      PLAYER_STORAGE_KEY,
      JSON.stringify({
        schemaVersion: 1,
        selectedTrackId: 'solitude',
        positionSeconds: 1,
        volume: 0.8,
        shuffle: false,
      }),
    );

    try {
      render(<App catalogLoader={() => Promise.resolve(catalogWithTrack)} />);

      await screen.findByText('- Solitude | Pator');
      expect(
        document.querySelector<HTMLElement>('.on-air-progress > span'),
      ).toHaveStyle({ width: '50%' });
      expect(document.querySelector('.position-leds')).not.toBeInTheDocument();
    } finally {
      localStorage.removeItem(PLAYER_STORAGE_KEY);
    }
  });
});
