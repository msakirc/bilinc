import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, fireEvent } from "@testing-library/react";
import { useDismiss } from "./useDismiss";

let el: HTMLElement;
function refTo(node: HTMLElement) {
  return { current: node };
}

beforeEach(() => {
  el = document.createElement("div");
  document.body.appendChild(el);
});

describe("useDismiss", () => {
  it("calls onDismiss on Escape while open", () => {
    const onDismiss = vi.fn();
    renderHook(() => useDismiss(refTo(el), true, onDismiss));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("calls onDismiss on a pointerdown OUTSIDE the ref, but not inside", () => {
    const onDismiss = vi.fn();
    renderHook(() => useDismiss(refTo(el), true, onDismiss));
    fireEvent.pointerDown(el); // inside
    expect(onDismiss).not.toHaveBeenCalled();
    fireEvent.pointerDown(document.body); // outside
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("does nothing while closed", () => {
    const onDismiss = vi.fn();
    renderHook(() => useDismiss(refTo(el), false, onDismiss));
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.pointerDown(document.body);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("detaches its listeners on unmount", () => {
    const onDismiss = vi.fn();
    const { unmount } = renderHook(() => useDismiss(refTo(el), true, onDismiss));
    unmount();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("uses the latest callback without re-attaching listeners", () => {
    const first = vi.fn();
    const second = vi.fn();
    const ref = refTo(el);
    const { rerender } = renderHook(({ cb }) => useDismiss(ref, true, cb), {
      initialProps: { cb: first },
    });
    rerender({ cb: second });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
  });
});
