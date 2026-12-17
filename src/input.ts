export interface InputHandle {
  isDown: (code: string) => boolean;
  consumeLook: () => { x: number; y: number };
  consumeZoom: () => number;
  setEnabled: (enabled: boolean) => void;
}

export function createInput(canvas: HTMLCanvasElement): InputHandle {
  const keys = new Set<string>();
  let lookX = 0;
  let lookY = 0;
  let zoomDelta = 0;
  let pointerLocked = false;
  let enabled = true;

  window.addEventListener('keydown', (event) => {
    if (!enabled) return;
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.code)) {
      event.preventDefault();
    }
    keys.add(event.code);
  });

  window.addEventListener('keyup', (event) => {
    keys.delete(event.code);
  });

  window.addEventListener('blur', () => {
    keys.clear();
  });

  canvas.addEventListener('click', () => {
    if (!pointerLocked) {
      const result = canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      result?.catch(() => {
        // Pointer lock can be unavailable (e.g. in an inert iframe); keyboard controls still work.
      });
    }
  });

  document.addEventListener('pointerlockchange', () => {
    pointerLocked = document.pointerLockElement === canvas;
    if (!pointerLocked) keys.clear();
  });

  window.addEventListener('mousemove', (event) => {
    if (!enabled || !pointerLocked) return;
    lookX += event.movementX;
    lookY += event.movementY;
  });

  window.addEventListener(
    'wheel',
    (event) => {
      if (enabled && pointerLocked) zoomDelta += event.deltaY;
    },
    { passive: true },
  );

  return {
    isDown(code: string) {
      return keys.has(code);
    },
    consumeLook() {
      const result = { x: lookX, y: lookY };
      lookX = 0;
      lookY = 0;
      return result;
    },
    consumeZoom() {
      const result = zoomDelta;
      zoomDelta = 0;
      return result;
    },
    setEnabled(nextEnabled) {
      enabled = nextEnabled;
      if (!enabled) {
        keys.clear();
        lookX = 0;
        lookY = 0;
        zoomDelta = 0;
      }
    },
  };
}
