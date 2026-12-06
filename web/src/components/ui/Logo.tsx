import Link from "next/link";

export function Logo({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
  const h = size === "sm" ? "h-8" : size === "lg" ? "h-32" : "h-14";
  return (
    <Link href="/" className="flex items-center" aria-label="Bilinç">
      <img src="/logo.png" alt="Bilinç" className={`${h} w-auto`} />
    </Link>
  );
}
