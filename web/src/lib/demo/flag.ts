// Demo mode: the public showcase build. Every read is served from the fictional
// in-memory dataset in this folder and every write / sign-in is refused, so the
// site never touches (or exposes) a real backend. Inlined at build time.
export const DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE === "1";
