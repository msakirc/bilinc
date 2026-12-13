import type { Metadata } from "next";
import { createAnonClient } from "@/lib/supabase/anon";
import ProfileClient from "./ProfileClient";

// Server segment. Profiles are NO-INDEX by product decision: thin pages, harvest
// surface, and a KVKK-erasure tail if cached by Google (low SEO upside, real
// downside; reversible later). We still set a sensible title/canonical for when
// the URL is shared directly. Only public columns are read (anon column grants).
export async function generateMetadata({
  params,
}: {
  params: Promise<{ username: string }>;
}): Promise<Metadata> {
  const { username } = await params;
  const canonical = `/profil/${username}`;
  const robots = { index: false, follow: true };

  try {
    const supabase = createAnonClient();
    const { data } = await supabase
      .from("users")
      .select("username, display_name")
      .eq("username", username)
      .single();

    if (!data) return { title: "Profil", robots, alternates: { canonical } };

    const name = data.display_name || data.username || username;
    return {
      title: `@${data.username}`,
      description: `${name} kullanıcısının Bilinç profili.`,
      robots,
      alternates: { canonical },
    };
  } catch {
    return { title: "Profil", robots, alternates: { canonical } };
  }
}

export default function PublicProfilePage() {
  return <ProfileClient />;
}
