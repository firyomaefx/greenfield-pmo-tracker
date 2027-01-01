"""Brave Search API job scraper for 20+ tracked factory companies.

Searches Kulim, Batu Kawan & Bayan Lepas via Brave Search API.
API key stored ONLY in GitHub/Streamlit secrets — never in source code.
Free tier: 2,000 queries/month. v1.0.5 adds cooldown: skip if last run < 24h ago.
"""

import os
import json
import re
from datetime import datetime, timedelta, timezone
from typing import List, Dict, Optional
import requests as req_lib
from scrapers.base_scraper import BaseScraper
from utils.company_matcher import match_company

ZONES = ["Kulim", "Batu Kawan", "Bayan Lepas"]
COOLDOWN_HOURS = 24  # v1.0.5: skip API call if last successful scrape was within this window

# First match wins, so the seniority words come before the job-type words:
# "Engineering Manager" is Management, "Production Supervisor" is Supervisor.
CATEGORY_RULES = [
    (r"\b(manager|director|head of|president|vp)\b", "Management"),
    (r"\b(supervisor|team lead|team leader|shift lead|line leader|foreman|foreperson)\b", "Supervisor"),
    (r"\b(technician)\b", "Technician"),
    (r"(\b(software|developer|programmer|network|system admin|sap|erp|data analyst|cyber\w*)\b|\b(?-i:IT)\b)", "IT"),
    (r"\b(engineer|engineers|engineering|r&d)\b", "Engineer"),
    (r"\b(logistics|warehouse|forklift|driver|shipping|receiving|inventory|storekeeper|dispatch)\b", "Logistics"),
    (r"\b(admin|hr|human resources?|receptionist|clerk|office|accountant|finance|payroll)\b", "Admin"),
    (r"\b(operators?|assembler|production|packer|general worker|qc inspector)\b", "Operator"),
]

def classify_category(title: str, description: str = "") -> str:
    """Classify a job by its title. Use the description only if the title says nothing."""
    for text in (title, description):
        for pattern, category in CATEGORY_RULES:
            if re.search(pattern, text, re.IGNORECASE):
                return category
    return "Uncategorized"

class BraveJobScraper(BaseScraper):
    def __init__(self):
        super().__init__("BraveJobs", min_delay=1.0, max_delay=2.0)
        self.failed_searches = 0
        self.api_key = os.getenv("BRAVE_API_KEY", "")
        self.api_url = "https://api.search.brave.com/res/v1/web/search"
        self.headers = {
            "Accept": "application/json",
            "Accept-Encoding": "gzip",
            "X-Subscription-Token": self.api_key,
        }

    def search(self, query: str, count: int = 20) -> List[Dict]:
        """Call Brave Search API for a single query."""
        params = {
            "q": query,
            "count": count,
            "search_lang": "en",
            "freshness": "pw",  # past week only
        }
        try:
            resp = self.session.get(
                self.api_url, headers=self.headers, params=params, timeout=30
            )
            resp.raise_for_status()
            data = resp.json()
            return data.get("web", {}).get("results", [])
        except Exception as e:
            print(f"[BraveJobs] API error for '{query[:60]}': {str(e)[:100]}")
            self.failed_searches += 1
            return []

    def should_run(self) -> bool:
        """v1.0.5: Check scrape_logs. Skip if last successful run was within cooldown window."""
        try:
            from database.supabase_client import get_last_successful_scrape
            last_ts = get_last_successful_scrape("brave_jobs")
            if last_ts:
                # Parse timestamp (could be ISO string)
                if isinstance(last_ts, str):
                    last_ts = datetime.fromisoformat(last_ts.replace("Z", "+00:00"))
                if last_ts.tzinfo is None:
                    last_ts = last_ts.replace(tzinfo=timezone.utc)
                elapsed = datetime.now(timezone.utc) - last_ts
                skip = elapsed < timedelta(hours=COOLDOWN_HOURS)
                if skip:
                    print(f"[BraveJobs] Skipping — last successful scrape was {int(elapsed.total_seconds() // 60)} min ago")
                return not skip
        except Exception:
            pass  # Can't check logs → run anyway
        return True

    def scrape(self) -> List[Dict]:
        """Search all 3 zones, match results to tracked companies.
        v1.0.5: Returns empty list if should_run() is False (cooldown active)."""
        self.skipped = not self.should_run()
        if self.skipped:
            return []
        if not self.api_key:
            raise RuntimeError("BRAVE_API_KEY is not set")

        results = []
        self.failed_searches = 0

        # v1.1.0: Search all 3 sub-zones + 1 Penang-wide catch-all
        search_queries = [
            ("hiring Kulim factory Malaysia", "Kulim"),
            ("hiring Batu Kawan factory Malaysia", "Batu Kawan"),
            ("hiring Bayan Lepas factory Malaysia", "Bayan Lepas"),
            ("jobs hiring Penang factory Malaysia manufacturing", "Penang"),
        ]

        for query, zone_label in search_queries:
            items = self.search(query)

            for item in items:
                title = item.get("title", "")
                description = item.get("description", "")
                url = item.get("url", "")
                full_text = (title + " " + description).lower()

                matched_company = match_company(f"{title} {description}")

                if matched_company:
                    category = classify_category(title, description)
                    results.append({
                        "source": "Brave Search",
                        "title": title,
                        "body": description[:500] if description else "",
                        "source_url": url,
                        "published_at": "",
                        "raw_text": full_text,
                        "detected_by": "brave_jobs",
                        "company": matched_company,
                        "zone": zone_label,
                        "category": category,
                    })

        # Raise, so a failed run is not logged as a success and does not start the cooldown.
        if self.failed_searches == len(search_queries):
            raise RuntimeError("All Brave searches failed")

        return results
