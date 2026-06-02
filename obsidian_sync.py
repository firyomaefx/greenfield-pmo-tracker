"""
Obsidian Sync - Greenfield Factory Tracker
Reads Supabase live data to generate Dataview-compatible Markdown in your vault.
Falls back to local seed data when offline.
"""
import os
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

# Try Supabase, flag if unavailable
USE_SUPABASE = False
try:
    from database.supabase_client import (
        get_all_companies, get_milestones_for_company, get_jobs_for_company,
    )
    comps = get_all_companies()
    if comps:
        USE_SUPABASE = True
except Exception:
    pass

VAULT = r"C:\Users\Pedot\OneDrive\Obsidian\TTRG\Greenfield Tracker"
COMPANIES_DIR = os.path.join(VAULT, "Companies")
ZONES_DIR = os.path.join(VAULT, "Zones")
JOBS_DIR = os.path.join(VAULT, "Jobs")

ZONE_COLORS = {
    "Kulim": "#1b3b2b",
    "Batu Kawan": "#162544",
    "Bayan Lepas": "#3d2a15",
    "Penang": "#555555",
}

def ensure_dirs():
    for d in [VAULT, COMPANIES_DIR, ZONES_DIR, JOBS_DIR]:
        os.makedirs(d, exist_ok=True)

def slugify(name: str) -> str:
    return name.replace("/", "-").replace("&", "and").replace(" ", "_")

def write_company_note(company: dict, online: bool = False):
    name = company.get("name", "Unknown")
    loc = company.get("location", "Penang")
    verified = company.get("location_verified", True)
    slug = slugify(name)

    if online:
        try:
            milestones = get_milestones_for_company(company.get("id", ""))
        except Exception:
            milestones = company.get("milestones", [])
        try:
            jobs = get_jobs_for_company(company.get("id", ""))
        except Exception:
            jobs = []
    else:
        milestones = company.get("milestones", [])
        jobs = []

    ver_str = "true" if verified and loc != "Penang" else "false"
    note = f"""---
company: "{name}"
location: "{loc}"
sector: "{company.get('sector', '')}"
status: "{company.get('status', '')}"
phase: "{company.get('phase', '')}"
investment: "{company.get('investment', '')}"
jobs_estimate: {company.get('jobs_estimate', 0)}
location_verified: {ver_str}
---

# {name}

**Zone:** {loc} {"⚠️ Location unverified — scrapers will auto-correct" if not verified or loc == "Penang" else "✅ Verified"}
**Sector:** {company.get('sector', '')}
**Status:** {company.get('status', '')}
**Phase:** {company.get('phase', '')}
**Investment:** {company.get('investment', '')}
**Est. Jobs:** {company.get('jobs_estimate', 'N/A')}

---

## 📰 Latest News
{company.get('latest_news', 'No news yet.')}

---

## 📋 Milestones

| Milestone | Target | Actual | Status |
|-----------|--------|--------|--------|
"""

    for m in milestones:
        m_name = m.get("name", m.get("milestone", ""))
        m_target = m.get("target_date", m.get("target", ""))
        m_actual = m.get("actual_date", m.get("actual", ""))
        m_status = m.get("status", "Planned")
        status_icon = "✅" if m_status == "Completed" else "⏳" if m_status == "Planned" else "⚠️"
        note += f"| {m_name} | {m_target} | {m_actual} | {status_icon} {m_status} |\n"

    note += "\n---\n\n## 💼 Active Jobs\n\n"
    if jobs:
        for j in jobs[:10]:
            title = j.get("title", "Untitled")
            url = j.get("job_url", "#")
            category = j.get("category", "")
            note += f"- [{title}]({url}) — {category}\n"
    else:
        note += "No active jobs recorded yet. Check back after scraper runs.\n"

    note += f"\n\n*Last synced from Supabase. [[Dashboard|Back to Dashboard]]*\n"

    filepath = os.path.join(COMPANIES_DIR, f"{slug}.md")
    with open(filepath, "w", encoding="utf-8") as f:
        f.write(note)
    print(f"  [OK] {name}")


def write_zone_note(zone_name: str, companies: list):
    note = f"""---
zone: "{zone_name}"
company_count: {len(companies)}
total_jobs_estimate: {sum(c.get('jobs_estimate', 0) for c in companies)}
---

# 🏭 {zone_name}

| Company | Sector | Status | Jobs |
|---------|--------|--------|------|
"""
    for c in companies:
        note += f"| [[{slugify(c['name'])}|{c['name']}]] | {c.get('sector', '')} | {c.get('status', '')} | {c.get('jobs_estimate', 0)} |\n"

    note += "\n---\n*Auto-generated from Supabase. [[Dashboard|Back to Dashboard]]*"
    filepath = os.path.join(ZONES_DIR, f"{zone_name}.md")
    with open(filepath, "w", encoding="utf-8") as f:
        f.write(note)
    print(f"  [Zone] {zone_name} ({len(companies)} companies)")


def write_dashboard(all_companies: list):
    total = len(all_companies)
    kulim = [c for c in all_companies if c.get("location") == "Kulim"]
    batu  = [c for c in all_companies if c.get("location") == "Batu Kawan"]
    bayan = [c for c in all_companies if c.get("location") == "Bayan Lepas"]
    penang = [c for c in all_companies if c.get("location") == "Penang"]
    unverified = [c for c in all_companies if not c.get("location_verified", True)]

    note = f"""---
total_companies: {total}
kulim: {len(kulim)}
batu_kawan: {len(batu)}
bayan_lepas: {len(bayan)}
penang_unverified: {len(penang)}
unverified_total: {len(unverified)}
---

# 🏭 Greenfield Factory Tracker

**Prepared by [Mohamad Firdaus Daud](https://www.linkedin.com/in/mohamad-firdaus-daud-55200264/)**

```
{total} projects | Kulim: {len(kulim)} | Batu Kawan: {len(batu)} | Bayan Lepas: {len(bayan)} | Unverified: {len(penang)}
```

---

## 📊 Company Dashboard (Dataview)

```dataview
TABLE location, sector, status, investment, jobs_estimate
FROM "Greenfield Tracker/Companies"
SORT location ASC, file.name ASC
```

---

## ⚠️ Unverified Locations

```dataview
TABLE location, sector, status
FROM "Greenfield Tracker/Companies"
WHERE location_verified = "false"
```

---

## 🔴 Under Construction

```dataview
TABLE location, sector, investment
FROM "Greenfield Tracker/Companies"
WHERE status = "Under Construction"
```

---

## 📍 Zones

| Zone | Count | Link |
|------|-------|------|
| Kulim | {len(kulim)} | [[Zones/Kulim\|Kulim →]] |
| Batu Kawan | {len(batu)} | [[Zones/Batu Kawan\|Batu Kawan →]] |
| Bayan Lepas | {len(bayan)} | [[Zones/Bayan Lepas\|Bayan Lepas →]] |
| Penang (unverified) | {len(penang)} | Unverified — shown in all zones |

---

## 🏢 All Companies

"""
    for zone_name, zone_companies in [
        ("Kulim", kulim), ("Batu Kawan", batu),
        ("Bayan Lepas", bayan), ("Penang (unverified)", penang)
    ]:
        if zone_companies:
            note += f"### {zone_name}\n"
            for c in zone_companies:
                verified_mark = "⚠️" if not c.get("location_verified", True) else "✅"
                note += f"- {verified_mark} [[Companies/{slugify(c['name'])}|{c['name']}]] — {c.get('sector', '')}\n"
            note += "\n"

    note += "---\n*Live sync from Supabase. Re-run obsidian_sync.py to refresh.*\n"

    with open(os.path.join(VAULT, "Dashboard.md"), "w", encoding="utf-8") as f:
        f.write(note)
    print(f"  [Dashboard] Dashboard ({total} companies)")


def main():
    print("=" * 60)
    print("  OBSIDIAN SYNC - Greenfield Factory Tracker")
    print("  Vault: TTRG")
    print("=" * 60)

    ensure_dirs()

    online = USE_SUPABASE
    companies = []
    source = "local seed"

    if online:
        try:
            companies = get_all_companies()
            source = "Supabase"
        except Exception as e:
            online = False
            print(f"\n  Supabase unavailable: {str(e)[:80]}")

    if not online:
        print("  Using local seed data (offline mode)...")
        try:
            from database.seed_supabase import ALL_PROJECTS
            companies = ALL_PROJECTS
        except Exception as e:
            print(f"\n  Local seed also failed: {e}")
            return

    print(f"\n  Data source: {source} ({len(companies)} companies)")

    print(f"\n  [Companies] Writing {len(companies)} company notes...")
    for c in companies:
        write_company_note(c, online=online)

    print(f"\n  [Zones] Writing zone summaries...")
    for zone, zlist in [
        ("Kulim", [c for c in companies if c.get("location") == "Kulim"]),
        ("Batu Kawan", [c for c in companies if c.get("location") == "Batu Kawan"]),
        ("Bayan Lepas", [c for c in companies if c.get("location") == "Bayan Lepas"]),
    ]:
        write_zone_note(zone, zlist)

    print(f"\n  [Dashboard] Writing Dashboard...")
    write_dashboard(companies)

    print(f"\n{'=' * 60}")
    print(f"  Sync complete! Files written to:")
    print(f"  {VAULT}")
    print(f"  Dashboard: [[Greenfield Tracker/Dashboard]]")
    print(f"{'=' * 60}")


if __name__ == "__main__":
    main()
