"""Check that the database has data, then save the companies to projects_data.json."""
import json
import sys

from database.supabase_client import get_all_companies, get_jobs_preview


def main():
    companies = get_all_companies()
    if not companies:
        sys.exit("FAILED: the database has no companies")

    with open("projects_data.json", "w", encoding="utf-8") as f:
        json.dump(companies, f, indent=2, default=str, ensure_ascii=False)

    jobs = get_jobs_preview()
    total = sum(p["count"] for p in jobs.values())
    print(f"VERIFIED: {len(companies)} companies, {total} active jobs")
    for name, info in sorted(jobs.items(), key=lambda x: -x[1]["count"])[:5]:
        print(f"  {name}: {info['count']} jobs")


if __name__ == "__main__":
    main()
