import { useEffect, useRef } from 'react';

declare global {
  interface Window {
    YT?: {
      Player: new (
        element: HTMLElement | string,
        config: {
          videoId: string;
          playerVars?: Record<string, string | number>;
          events?: {
            onReady?: () => void;
            onStateChange?: (event: { data: number }) => void;
          };
        },
      ) => {
        destroy: () => void;
        loadVideoById: (id: string) => void;
      };
      PlayerState: {
        ENDED: number;
        PLAYING: number;
        PAUSED: number;
        BUFFERING: number;
      };
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApiPromise: Promise<void> | null = null;

function loadYouTubeIframeApi(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.YT?.Player) return Promise.resolve();
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise((resolve) => {
    const prevCallback = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prevCallback?.();
      resolve();
    };
    const existing = document.querySelector('script[src="https://www.youtube.com/iframe_api"]');
    if (!existing) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      document.head.appendChild(script);
    }
  });

  return ytApiPromise;
}

interface YouTubePlayerProps {
  videoId: string;
  autoplay?: boolean;
  onPlay?: () => void;
  onPause?: () => void;
  onEnded?: () => void;
}

export function YouTubePlayer({
  videoId,
  autoplay = true,
  onPlay,
  onPause,
  onEnded,
}: YouTubePlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<{ destroy: () => void } | null>(null);
  const callbacksRef = useRef({ onPlay, onPause, onEnded });

  useEffect(() => {
    callbacksRef.current = { onPlay, onPause, onEnded };
  }, [onPlay, onPause, onEnded]);

  useEffect(() => {
    let disposed = false;

    loadYouTubeIframeApi().then(() => {
      if (disposed || !containerRef.current || !window.YT?.Player) return;
      containerRef.current.innerHTML = '';
      const mountEl = document.createElement('div');
      containerRef.current.appendChild(mountEl);

      playerRef.current = new window.YT.Player(mountEl, {
        videoId,
        playerVars: {
          autoplay: autoplay ? 1 : 0,
          rel: 0,
          modestbranding: 1,
          playsinline: 1,
          origin: window.location.origin,
        },
        events: {
          onStateChange: (event) => {
            const state = event.data;
            if (state === 1) callbacksRef.current.onPlay?.();
            else if (state === 2) callbacksRef.current.onPause?.();
            else if (state === 0) callbacksRef.current.onEnded?.();
          },
        },
      });
    });

    return () => {
      disposed = true;
      try {
        playerRef.current?.destroy();
      } catch {
        // ignore destroy race
      }
      playerRef.current = null;
    };
  }, [videoId, autoplay]);

  return <div ref={containerRef} className="yt-api-mount" />;
}
