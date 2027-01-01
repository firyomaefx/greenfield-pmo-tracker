"""MIDA (Malaysian Investment Development Authority) news scraper."""
from typing import List, Dict
from scrapers.base_scraper import BaseScraper

MIDA_FEED_URL = "https://www.mida.gov.my/feed/"

class MIDAScraper(BaseScraper):
    def __init__(self):
        super().__init__("MIDA")

    def scrape(self) -> List[Dict]:
        return self.fetch_feed(MIDA_FEED_URL, source="MIDA", detected_by="mida")
