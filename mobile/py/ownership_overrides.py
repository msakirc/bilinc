"""Export admin ownership overrides from Supabase into the edge dicts that
catalog_links.link_ownership_edges(records, overrides=...) unions in. Run before a rebuild:
    python ownership_overrides.py --out data/ownership_overrides.jsonl
Credentials from py/.env (SUPABASE_URL, SUPABASE_SERVICE_KEY)."""
import json
import os


_EDGE_KEYS = ("child_cid", "parent_cid", "edge_kind", "proportion",
              "valid_from", "valid_to", "rank")


def overrides_from_rows(rows):
    """Pure map: active Supabase rows -> pipeline edge dicts. Inactive rows dropped."""
    out = []
    for r in rows or []:
        if not r.get("active", True):
            continue
        out.append({k: r.get(k) for k in _EDGE_KEYS})
    return out


def fetch_overrides(client):
    """Thin wrapper: pull active rows via a supabase-py client (service key)."""
    resp = client.table("ownership_overrides").select(
        "child_cid,parent_cid,edge_kind,proportion,valid_from,valid_to,rank,active"
    ).eq("active", True).execute()
    return overrides_from_rows(resp.data)


def _main():
    import argparse
    from supabase import create_client  # type: ignore
    p = argparse.ArgumentParser()
    p.add_argument("--out", default="data/ownership_overrides.jsonl")
    args = p.parse_args()
    client = create_client(os.environ["SUPABASE_URL"], os.environ["SUPABASE_SERVICE_KEY"])
    edges = fetch_overrides(client)
    with open(args.out, "w", encoding="utf-8") as fh:
        for e in edges:
            fh.write(json.dumps(e) + "\n")
    print(f"wrote {len(edges)} override edges -> {args.out}")


if __name__ == "__main__":
    _main()
