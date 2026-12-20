"use client";

// Recorded sounds, cut from CC0 Freesound clips
const FILES = {
  "pull-chain": "/sounds/pull-chain.mp3",
} as const;

export type Sound = keyof typeof FILES;

let context: AudioContext | undefined;
const buffers = new Map<Sound, Promise<AudioBuffer>>();

/** Browsers only start audio after a gesture, so the first click or tap opens the context. */
export function unlockSound() {
  if (context) {
    if (context.state === "suspended") void context.resume();
    return;
  }
  const ctx = new AudioContext();
  context = ctx;
  for (const name of Object.keys(FILES) as Sound[]) {
    buffers.set(
      name,
      fetch(FILES[name])
        .then((response) => response.arrayBuffer())
        .then((data) => ctx.decodeAudioData(data)),
    );
  }
}

export function play(name: Sound, { volume = 1, rate = 1, delay = 0 } = {}) {
  const ctx = context;
  const pending = buffers.get(name);
  if (!ctx || !pending) return;
  pending
    .then((buffer) => {
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = rate;
      const gain = ctx.createGain();
      gain.gain.value = volume;
      source.connect(gain).connect(ctx.destination);
      source.start(ctx.currentTime + delay);
    })
    .catch(() => {
      // No sound is fine; the page works without it
    });
}
