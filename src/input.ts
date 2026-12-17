export interface InputHandle {
  isDown: (code: string) => boolean;
  consumeLook: () => { x: number; y: number };
  consumeZoom: () => number;
  isPointerLocked: () => boolean;
  setPointerLockEnabled: (enabled: boolean) => void;
}

export function createInput(canvas: HTMLCanvasElement): InputHandle {
  const keys = new Set<string>();
  let lookX = 0;
  let lookY = 0;
  let zoomDelta = 0;
  let pointerLocked = false;
  let pointerLockEnabled = true;

  window.addEventListener('keydown', (event) => {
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
    if (pointerLockEnabled && !pointerLocked) {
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
    if (!pointerLocked) return;
    lookX += event.movementX;
    lookY += event.movementY;
  });

  window.addEventListener(
    'wheel',
    (event) => {
      if (pointerLocked) zoomDelta += event.deltaY;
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
    isPointerLocked() {
      return pointerLocked;
    },
    setPointerLockEnabled(enabled: boolean) {
      pointerLockEnabled = enabled;
    },
  };
}
