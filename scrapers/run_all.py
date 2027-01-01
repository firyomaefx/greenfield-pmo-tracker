"""Main scraper orchestrator - runs all scrapers, deduplicates, and updates Supabase."""
import os
import sys
import time
from datetime import datetime
from typing import List, Dict, Optional, Tuple

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from scrapers.rss_scraper import RSSScraper
from scrapers.mida_scraper import MIDAScraper
from scrapers.penang_scraper import PenangScraper
from scrapers.bursa_scraper import BursaScraper
from scrapers.job_scraper import BraveJobScraper
from scrapers.company_scraper import CompanyScraper
from scrapers.nlp_processor import classify_news_item
from utils.company_matcher import match_company
from utils.deduplicator import deduplicate
from database.supabase_client import (
    get_all_companies, upsert_company_by_name,
    insert_news_item, insert_job, log_scrape_run, deactivate_old_jobs,
    update_company_from_scrape, get_jobs_preview
)

SCRAPERS = [
    ("rss", RSSScraper()),
    ("mida", MIDAScraper()),
    ("penang", PenangScraper()),
    ("bursa", BursaScraper()),
    ("brave_jobs", BraveJobScraper()),
    ("company_pages", CompanyScraper()),
]


# These sources cover the whole country or the world, so their news must name a tracked location.
# InvestPenang and the Bursa scraper are already limited to tracked places and companies.
LOCAL_SOURCES = {"penang", "bursa"}
SUB_ZONES = {"Kulim", "Batu Kawan", "Bayan Lepas"}


def _log_run(**kwargs):
    """Log a run. A logging problem must not stop the pipeline."""
    try:
        log_scrape_run(**kwargs)
    except Exception as e:
        print(f"  [{kwargs['source']}] Could not write scrape log: {e}")


def run_all_scrapers() -> Tuple[List[Dict], int]:
    """Run all scrapers. Returns the collected items and the number of failed scrapers."""
    all_items = []
    failed = 0
    for name, scraper in SCRAPERS:
        t0 = time.time()
        try:
            items = scraper.scrape()
            if scraper.fetch_errors and not items:
                raise RuntimeError(f"{scraper.fetch_errors} page(s) could not be loaded")
        except Exception as e:
            failed += 1
            _log_run(source=name, status="failed", errors=str(e),
                     duration=round(time.time() - t0, 2))
            print(f"  [{name}] FAILED: {e}")
            continue

        if scraper.skipped:
            # Not logged: a "success" entry here would restart the cooldown on every run.
            print(f"  [{name}] skipped")
            continue

        elapsed = time.time() - t0
        all_items.extend(items)
        _log_run(source=name, status="success", items_found=len(items),
                 duration=round(elapsed, 2))
        print(f"  [{name}] {len(items)} items in {elapsed:.1f}s")
    return all_items, failed


def find_company_name(item: Dict, known_names: List[str]) -> Optional[str]:
    """Name of the company an item is about, or None if the item is not relevant."""
    if item.get("detected_by") == "brave_jobs":
        return item.get("company")

    if not item.get("extracted_location") and item.get("detected_by") not in LOCAL_SOURCES:
        return None

    # The company that builds or opens the site is the subject, so it comes first.
    extracted = item.get("extracted_company")
    if extracted:
        return match_company(extracted, known_names) or extracted

    text = f"{item.get('title', '')} {item.get('body', '')}"
    if item.get("detected_by") == "company_page":
        text = f"{item.get('source', '')} {text}"
    return match_company(text, known_names)


def store_item(item: Dict, companies: Dict[str, Dict]) -> Dict[str, int]:
    """Store one classified item. Returns the counters to add to the report."""
    counts = {"news": 0, "jobs": 0, "updated": 0, "location_fixes": 0}
    is_job = item.get("detected_by") in ("jobs", "brave_jobs")

    name = find_company_name(item, [c["name"] for c in companies.values()])
    if not name:
        return counts

    company = companies.get(name.lower())
    if not company:
        location = item.get("zone") or item.get("extracted_location") or "Penang"
        company = upsert_company_by_name({
            "name": name,
            "location": location,
            "location_verified": False,
            "sector": "TBD",
            "status": "Discovered",
            "phase": "Verification Pending",
            "is_auto_detected": True,
            "needs_review": True,
            "latest_news": item.get("title", "")[:300],
            "source_url": item.get("source_url", "")
        })
        if not company:
            return counts
        companies[name.lower()] = company
        print(f"  [NEW COMPANY] {name} ({location})")

    if is_job:
        if insert_job({
            "company_id": company["id"],
            "title": item["title"],
            "job_url": item.get("source_url", ""),
            "source": item["source"],
            "location": item.get("zone") or item.get("extracted_location") or "",
            "category": item.get("category", "Uncategorized"),
            "posted_at": item.get("published_at") or datetime.now().isoformat()
        }):
            counts["jobs"] = 1
        return counts  # a job ad is not company news, so the company record stays as it is

    if insert_news_item({
        "company_id": company["id"],
        "title": item["title"],
        "body": item.get("body", ""),
        "source": item["source"],
        "source_url": item.get("source_url", ""),
        "published_at": item.get("published_at", ""),
        "detected_by": item.get("detected_by", "")
    }):
        counts["news"] = 1
        # Only new stories update the record. Old ones would replace newer headlines.
        if update_company_from_scrape(company["id"], item):
            counts["updated"] = 1
            new_location = item.get("extracted_location")
            if (new_location in SUB_ZONES and not company.get("location_verified", True)
                    and company.get("location") != new_location):
                counts["location_fixes"] = 1
                company.update(location=new_location, location_verified=True)
    return counts


def process_and_store(items: List[Dict]) -> Tuple[int, int]:
    """Deduplicate, classify and store items, then print the report (v1.1.0 DMAIC).
    Returns (items stored, items that failed)."""
    print(f"\n  Processing {len(items)} raw items...")
    unique = deduplicate(items)

    companies = {c["name"].lower(): c for c in get_all_companies()}
    totals = {"news": 0, "jobs": 0, "updated": 0, "location_fixes": 0}
    errors = 0

    for item in unique:
        try:
            counts = store_item(classify_news_item(item), companies)
        except Exception as e:
            errors += 1
            print(f"  [STORE ERROR] {item.get('title', '')[:60]}: {e}")
            continue
        for key, value in counts.items():
            totals[key] += value

    # DMAIC Report
    print(f"\n  {'='*50}")
    print(f"  DMAIC REPORT")
    print(f"  {'='*50}")
    print(f"  New news items:   {totals['news']}")
    print(f"  New job listings: {totals['jobs']}")
    print(f"  Companies updated: {totals['updated']}")
    print(f"  Location fixes:    {totals['location_fixes']}")
    print(f"  Items that failed: {errors}")

    all_comps = get_all_companies()
    verified = sum(1 for c in all_comps if c.get("location_verified", True))
    unverified = len(all_comps) - verified
    print(f"  Location verified: {verified}/{len(all_comps)} (unverified: {unverified})")

    try:
        jobs = get_jobs_preview()
    except Exception as e:
        print(f"  Cannot count jobs: {e}")
        print("  Run database/migrations/001_fix_public_functions.sql in Supabase.")
        jobs = {}
    total_jobs = sum(p["count"] for p in jobs.values())
    print(f"  Total jobs in DB:  {total_jobs}")
    if total_jobs > 0:
        for name, info in sorted(jobs.items(), key=lambda x: -x[1]["count"])[:5]:
            print(f"    {name}: {info['count']} jobs ({info['zone']})")
    print(f"  {'='*50}")
    return totals["news"] + totals["jobs"], errors


if __name__ == "__main__":
    print("=" * 60)
    print(f"  GREENFIELD DATA PIPELINE - {datetime.now().strftime('%Y-%m-%d %H:%M')}")
    print("=" * 60)

    print("\n  [PHASE 1] Running scrapers...")
    all_items, failed_scrapers = run_all_scrapers()

    print(f"\n  [PHASE 2] Processing {len(all_items)} items...")
    stored, errors = process_and_store(all_items)

    print("\n  [CLEANUP] Removing old job listings...")
    deactivate_old_jobs()

    if failed_scrapers == len(SCRAPERS) or (errors and not stored):
        sys.exit("  [FAILED] The pipeline stored no data. See the errors above.")

    print("\n  [DONE] Pipeline complete at", datetime.now().strftime("%H:%M:%S"))
