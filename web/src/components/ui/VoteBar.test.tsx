import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { VoteBar } from "./VoteBar";

describe("VoteBar", () => {
  it("splits the bar width by the verify/dispute share", () => {
    const { container } = render(<VoteBar verify={142} dispute={81} />);
    const [yes, no] = container.querySelectorAll("span");
    expect(yes).toHaveStyle({ width: "64%" });
    expect(no).toHaveStyle({ width: "36%" });
  });

  it("renders a neutral 50/50 split with no votes", () => {
    const { container } = render(<VoteBar verify={0} dispute={0} />);
    const [yes, no] = container.querySelectorAll("span");
    expect(yes).toHaveStyle({ width: "50%" });
    expect(no).toHaveStyle({ width: "50%" });
  });
});
