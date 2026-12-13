import "@testing-library/jest-dom/vitest";

// jsdom has no canvas: the favicon badge draws nothing in tests (and jsdom would log "Not implemented" each time).
if (typeof HTMLCanvasElement !== "undefined") {
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement["getContext"];
}
