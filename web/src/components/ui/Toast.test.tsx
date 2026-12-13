import { test, expect, vi } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { ToastProvider, useToast } from "@/components/ui/Toast";

function Harness() {
  const toast = useToast();
  return (
    <>
      <button onClick={() => toast.success("ok!")}>ok</button>
      <button onClick={() => toast.error("bad!")}>bad</button>
    </>
  );
}

test("renders its children", () => {
  render(<ToastProvider><span>hello</span></ToastProvider>);
  expect(screen.getByText("hello")).toBeInTheDocument();
});

test("success() renders a success toast with the message", () => {
  render(<ToastProvider><Harness /></ToastProvider>);
  fireEvent.click(screen.getByText("ok"));
  expect(screen.getByTestId("toast-success")).toHaveTextContent("ok!");
});

test("error() renders an error toast with the message", () => {
  render(<ToastProvider><Harness /></ToastProvider>);
  fireEvent.click(screen.getByText("bad"));
  expect(screen.getByTestId("toast-error")).toHaveTextContent("bad!");
});

test("toasts stack (multiple visible at once)", () => {
  render(<ToastProvider><Harness /></ToastProvider>);
  fireEvent.click(screen.getByText("ok"));
  fireEvent.click(screen.getByText("bad"));
  expect(screen.getAllByRole("status")).toHaveLength(2);
});

test("a toast auto-dismisses after 4s", () => {
  vi.useFakeTimers();
  try {
    render(<ToastProvider><Harness /></ToastProvider>);
    fireEvent.click(screen.getByText("ok"));
    expect(screen.getByTestId("toast-success")).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(4000); });
    expect(screen.queryByTestId("toast-success")).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

test("useToast throws when used outside a ToastProvider", () => {
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  function Bare() { useToast(); return null; }
  expect(() => render(<Bare />)).toThrow(/ToastProvider/);
  spy.mockRestore();
});
