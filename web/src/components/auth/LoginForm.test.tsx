import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: vi.fn() }) }));

const store = vi.hoisted(() => ({ state: { signIn: vi.fn(), loading: false } as { signIn: ReturnType<typeof vi.fn>; loading: boolean } }));
vi.mock("@/store/auth", () => ({
  useAuthStore: (sel?: (s: typeof store.state) => unknown) => (sel ? sel(store.state) : store.state),
}));

const { LoginForm } = await import("./LoginForm");

function fill(username: string, password: string) {
  fireEvent.change(screen.getByPlaceholderText("kullanici_adi"), { target: { value: username } });
  fireEvent.change(screen.getByPlaceholderText("********"), { target: { value: password } });
}
// Regex covers both the idle ("auth:login.submit") and in-flight
// ("auth:login.submitting") labels — there is only one button in the form.
const submitBtn = () => screen.getByRole("button", { name: /auth:login\.submit/ });

beforeEach(() => {
  push.mockReset();
  store.state.signIn = vi.fn().mockResolvedValue(undefined);
  store.state.loading = false;
});

describe("LoginForm", () => {
  it("signs in with the entered credentials then routes home", async () => {
    render(<LoginForm />);
    fill("ornek", "secret");
    fireEvent.click(submitBtn());
    await waitFor(() => expect(store.state.signIn).toHaveBeenCalledWith("ornek", "secret"));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/"));
  });

  it("surfaces the auth error in an alert and does not navigate", async () => {
    store.state.signIn = vi.fn().mockRejectedValue(new Error("Geçersiz giriş"));
    render(<LoginForm />);
    fill("ornek", "wrong");
    fireEvent.click(submitBtn());
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Geçersiz giriş");
    expect(push).not.toHaveBeenCalled();
  });

  it("disables the submit button while a sign-in is in flight", () => {
    store.state.loading = true;
    render(<LoginForm />);
    expect(submitBtn()).toBeDisabled();
  });

  it("offers a link to the register page", () => {
    render(<LoginForm />);
    expect(screen.getByRole("link", { name: "common:nav.register" })).toHaveAttribute("href", "/kayit");
  });
});
