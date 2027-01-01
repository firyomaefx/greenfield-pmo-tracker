"""InvestPenang news scraper for new project announcements."""
from typing import List, Dict
from scrapers.base_scraper import BaseScraper

PENANG_FEED_URL = "https://investpenang.gov.my/feed/"

class PenangScraper(BaseScraper):
    def __init__(self):
        super().__init__("Penang")

    def scrape(self) -> List[Dict]:
        return self.fetch_feed(PENANG_FEED_URL, source="InvestPenang", detected_by="penang")
