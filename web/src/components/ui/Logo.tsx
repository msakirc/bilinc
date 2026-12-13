import Link from "next/link";

// Transparent light/dark variants so the mark sits cleanly on any surface (the
// sticky navbar turns translucent on scroll). The theme is the `.dark` class
// toggled by ThemeToggle, which the `dark:` variant follows (see globals.css).
export function Logo({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
  const h = size === "sm" ? "h-8" : size === "lg" ? "h-32" : "h-14";
  return (
    <Link href="/" className="flex items-center" aria-label="Bilinç">
      <img src="/logo-light.png" alt="Bilinç" width={1024} height={576} className={`${h} w-auto dark:hidden`} />
      <img src="/logo-dark.png" alt="" aria-hidden="true" width={1024} height={576} className={`${h} w-auto hidden dark:block`} />
    </Link>
  );
}
