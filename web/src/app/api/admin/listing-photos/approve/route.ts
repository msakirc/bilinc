import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { storagePathFromPublicUrl } from "@/lib/storagePath";
import { putToR2, r2PublicUrl, r2Configured } from "@/lib/r2";

// Admin APPROVE for storefront (listing) photos — Handoff-C Task 5 (approve -> R2).
// R2 credentials are server-only secrets, so approval that rehosts CANNOT run in
// the browser: this route copies the moderated Supabase upload's bytes to R2 and
// atomically flips status=active + repoints url at the R2 public domain (via
// decide_listing_photo's p_new_url). External hotlinks (Panoramax etc.) approve
// as-is with no copy. Reject stays a direct client RPC (no secrets needed).
//
// The (admin) layout is a CLIENT component — not a security boundary — so this
// route re-checks admin server-side (users.user_type) before doing any work.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BUCKET = "listing-photos";

export async function POST(req: Request) {
  try {
    const supabase = await createClient();

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });

    const { data: me } = await supabase.from("users").select("user_type").eq("id", user.id).single();
    if (me?.user_type !== "admin") return NextResponse.json({ error: "forbidden" }, { status: 403 });

    const body = await req.json().catch(() => null);
    const id = body?.id;
    if (!id || typeof id !== "string") return NextResponse.json({ error: "bad request" }, { status: 400 });

    // Admin can SELECT a pending row via the listing_photos_select_author RLS branch.
    const { data: photo, error: loadErr } = await supabase
      .from("listing_photos").select("id, url, source, status").eq("id", id).single();
    if (loadErr || !photo) return NextResponse.json({ error: "not found" }, { status: 404 });

    // Only Supabase-hosted uploads are rehosted; a null path = external hotlink.
    const path = storagePathFromPublicUrl(photo.url, BUCKET);

    if (path) {
      // Fail loud rather than approve a photo whose bytes never reached R2.
      if (!r2Configured()) {
        return NextResponse.json({ error: "r2 not configured" }, { status: 503 });
      }
      // Public bucket → the bytes are fetchable by URL (row is pending, object isn't).
      const src = await fetch(photo.url);
      if (!src.ok) return NextResponse.json({ error: "source fetch failed" }, { status: 502 });
      const contentType = src.headers.get("content-type") || "image/webp";
      const bytes = new Uint8Array(await src.arrayBuffer());

      // If the bytes don't land in R2 the RPC never runs, so the photo stays
      // pending — surface it as a 502 (transient upstream), not a server bug.
      try {
        await putToR2(bytes, path, contentType);
      } catch (e) {
        console.error("[approve] R2 put failed:", e);
        return NextResponse.json({ error: "r2 upload failed" }, { status: 502 });
      }
      const newUrl = r2PublicUrl(path);

      const { error: rpcErr } = await supabase.rpc("decide_listing_photo", {
        p_photo: id,
        p_status: "active",
        p_new_url: newUrl,
      });
      if (rpcErr) throw rpcErr;

      // Best-effort purge of the Supabase original now that R2 serves it (admin
      // storage DELETE policy, listing_photo_rehost.sql). A leftover object is only
      // wasted bytes, never a correctness issue — don't fail the approval on it.
      const { error: rmErr } = await supabase.storage.from(BUCKET).remove([path]);
      if (rmErr) console.warn("[approve] supabase original remove failed:", rmErr.message);

      return NextResponse.json({ ok: true, url: newUrl });
    }

    // External hotlink: approve without rehost (status only).
    const { error: rpcErr } = await supabase.rpc("decide_listing_photo", { p_photo: id, p_status: "active" });
    if (rpcErr) throw rpcErr;
    return NextResponse.json({ ok: true, url: photo.url });
  } catch (err) {
    console.error("[api/admin/listing-photos/approve]", err);
    return NextResponse.json({ error: "approve failed" }, { status: 500 });
  }
}
