export const lateMoveDemoEnabled =
  import.meta.env.DEV &&
  new URLSearchParams(window.location.search).get("demo") ===
    "late-move-response";

let release: (() => void) | undefined;
let heldOneResponse = false;

const released = lateMoveDemoEnabled
  ? new Promise<void>(resolve => {
      release = resolve;
    })
  : undefined;

export function releaseLateMoveResponse() {
  release?.();
}

export async function holdFirstMoveResponse() {
  if (!released || heldOneResponse) {
    return;
  }

  heldOneResponse = true;
  await released;
}
