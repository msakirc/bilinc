import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: vi.fn() }) }));

const store = vi.hoisted(() => ({ state: { signUp: vi.fn(), loading: false } as { signUp: ReturnType<typeof vi.fn>; loading: boolean } }));
vi.mock("@/store/auth", () => ({
  useAuthStore: (sel?: (s: typeof store.state) => unknown) => (sel ? sel(store.state) : store.state),
}));

const { RegisterForm } = await import("./RegisterForm");

const submitBtn = () => screen.getByRole("button", { name: "common:nav.register" });

function fill({ username = "ornek", password = "secret", confirm = "secret" }: { username?: string; password?: string; confirm?: string }) {
  fireEvent.change(screen.getByPlaceholderText("kullanici_adi"), { target: { value: username } });
  fireEvent.change(screen.getByPlaceholderText("auth:register.passwordPlaceholderWeb"), { target: { value: password } });
  fireEvent.change(screen.getByPlaceholderText("auth:register.confirmPasswordPlaceholderWeb"), { target: { value: confirm } });
}
function checkBoth() {
  const [terms, kvkk] = screen.getAllByRole("checkbox");
  fireEvent.click(terms);
  fireEvent.click(kvkk);
}
const alertText = () => screen.queryByRole("alert")?.textContent ?? "";

beforeEach(() => {
  push.mockReset();
  store.state.signUp = vi.fn().mockResolvedValue(undefined);
  store.state.loading = false;
});

describe("RegisterForm validation gates", () => {
  it("does NOT pre-check the terms or KVKK consent boxes (açık rıza must be deliberate)", () => {
    render(<RegisterForm />);
    screen.getAllByRole("checkbox").forEach((c) => expect(c).not.toBeChecked());
  });

  it("blocks on mismatched passwords", async () => {
    render(<RegisterForm />);
    fill({ confirm: "different" });
    checkBoth();
    fireEvent.click(submitBtn());
    await waitFor(() => expect(alertText()).toContain("validation:passwordsNoMatch"));
    expect(store.state.signUp).not.toHaveBeenCalled();
  });

  it("blocks on a too-short password", async () => {
    render(<RegisterForm />);
    fill({ password: "sec", confirm: "sec" });
    checkBoth();
    fireEvent.click(submitBtn());
    await waitFor(() => expect(alertText()).toContain("validation:passwordMin"));
  });

  it("blocks on a too-short username", async () => {
    render(<RegisterForm />);
    fill({ username: "ab" });
    checkBoth();
    fireEvent.click(submitBtn());
    await waitFor(() => expect(alertText()).toContain("auth:register.errors.usernameMin"));
  });

  it("blocks until the terms box is checked", async () => {
    render(<RegisterForm />);
    fill({});
    fireEvent.click(screen.getAllByRole("checkbox")[1]); // kvkk only
    fireEvent.click(submitBtn());
    await waitFor(() => expect(alertText()).toContain("validation:mustAcceptTerms"));
  });

  it("blocks until the KVKK consent box is checked", async () => {
    render(<RegisterForm />);
    fill({});
    fireEvent.click(screen.getAllByRole("checkbox")[0]); // terms only
    fireEvent.click(submitBtn());
    await waitFor(() => expect(alertText()).toContain("validation:mustAcceptConsent"));
  });

  it("registers and routes home once every gate passes", async () => {
    render(<RegisterForm />);
    fill({});
    checkBoth();
    fireEvent.click(submitBtn());
    await waitFor(() => expect(store.state.signUp).toHaveBeenCalledWith("ornek", "secret"));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/"));
  });
});
