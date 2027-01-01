"""Base scraper with rate limiting, user-agent rotation, and error handling."""
import time
import random
import feedparser
import requests
from abc import ABC, abstractmethod
from typing import Optional, Dict, List
from datetime import datetime
from bs4 import BeautifulSoup

USER_AGENTS = [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:126.0) Gecko/20100101 Firefox/126.0",
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
]

class BaseScraper(ABC):
    def __init__(self, name: str, min_delay: float = 2.0, max_delay: float = 5.0):
        self.name = name
        self.min_delay = min_delay
        self.max_delay = max_delay
        self.last_request = 0.0
        self.skipped = False  # True when scrape() chose not to run (e.g. cooldown)
        self.fetch_errors = 0
        self.session = requests.Session()

    def _random_delay(self):
        elapsed = time.time() - self.last_request
        if elapsed < self.min_delay:
            sleep_time = random.uniform(self.min_delay - elapsed, self.max_delay)
            time.sleep(sleep_time)
        self.last_request = time.time()

    def _headers(self) -> Dict[str, str]:
        return {
            "User-Agent": random.choice(USER_AGENTS),
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "en-US,en;q=0.9,ms;q=0.8",
            "Accept-Encoding": "gzip, deflate",
            "Connection": "keep-alive",
            "DNT": "1",
        }

    def fetch(self, url: str, timeout: int = 30) -> Optional[str]:
        self._random_delay()
        try:
            resp = self.session.get(url, headers=self._headers(), timeout=timeout, allow_redirects=True)
            resp.raise_for_status()
            return resp.text
        except requests.RequestException as e:
            print(f"[{self.name}] Fetch error for {url}: {str(e)[:100]}")
            self.fetch_errors += 1
            return None

    def fetch_feed(self, url: str, source: str, detected_by: str, limit: int = 20) -> List[Dict]:
        """Read an RSS feed and return its entries as news items."""
        xml = self.fetch(url)
        if not xml:
            return []
        items = []
        for entry in feedparser.parse(xml).entries[:limit]:
            title = entry.get("title", "")
            body = BeautifulSoup(entry.get("summary", ""), "html.parser").get_text(" ", strip=True)[:500]
            if title:
                items.append({
                    "source": source,
                    "title": title,
                    "body": body,
                    "source_url": entry.get("link", ""),
                    "published_at": entry.get("published", ""),
                    "raw_text": f"{title} {body}".lower(),
                    "detected_by": detected_by,
                })
        return items

    @abstractmethod
    def scrape(self) -> List[Dict]:
        pass
