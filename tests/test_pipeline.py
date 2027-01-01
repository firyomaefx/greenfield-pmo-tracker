from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock

import pytest

import database.supabase_client as db
from scrapers import run_all
from scrapers.job_scraper import BraveJobScraper
from scrapers.penang_scraper import PenangScraper


@pytest.fixture
def store(monkeypatch):
    """Replace every database call in run_all. Returns what the pipeline stored."""
    saved = {"companies": [
        {"id": "amd", "name": "AMD", "location": "Bayan Lepas"},
        {"id": "bit", "name": "Bitdeer Technologies", "location": "Bayan Lepas", "location_verified": False},
    ], "news": [], "jobs": [], "logs": [], "updates": []}

    def add(key):
        def insert(data):
            row = {"id": f"{key}{len(saved[key])}", **data}
            saved[key].append(row)
            return row
        return insert

    monkeypatch.setattr(run_all, "get_all_companies", lambda: list(saved["companies"]))
    monkeypatch.setattr(run_all, "upsert_company_by_name", add("companies"))
    monkeypatch.setattr(run_all, "insert_news_item", add("news"))
    monkeypatch.setattr(run_all, "insert_job", add("jobs"))
    monkeypatch.setattr(run_all, "update_company_from_scrape",
                        lambda company_id, item: saved["updates"].append(company_id) or True)
    monkeypatch.setattr(run_all, "get_jobs_preview", dict)
    return saved


def news(title, detected_by="rss"):
    return {"title": title, "body": "", "source": "The Star", "source_url": title, "detected_by": detected_by}


def job(company, title="Process Engineer"):
    return {"title": title, "body": "", "source": "Brave Search", "source_url": title + company,
            "detected_by": "brave_jobs", "company": company, "zone": "Penang", "category": "Engineer"}


def scraper(result=None, error=None, skipped=False):
    return MagicMock(skipped=skipped, fetch_errors=0, scrape=MagicMock(return_value=result, side_effect=error))


def test_runs_are_logged_with_the_real_log_function(monkeypatch):
    client = MagicMock()
    monkeypatch.setattr(db, "get_service_client", lambda: client)
    monkeypatch.setattr(run_all, "SCRAPERS", [
        ("good", scraper([{"title": "x"}])), ("bad", scraper(error=ValueError("no"))),
        ("waiting", scraper([], skipped=True))])

    items, failed = run_all.run_all_scrapers()

    assert (len(items), failed) == (1, 1)
    rows = [c.args[0] for c in client.table.return_value.insert.call_args_list]
    assert [(r["source"], r["status"]) for r in rows] == [("good", "success"), ("bad", "failed")]


def test_source_that_cannot_be_loaded_counts_as_failed(monkeypatch):
    dead = scraper([])
    dead.fetch_errors = 1
    monkeypatch.setattr(run_all, "log_scrape_run", MagicMock())
    monkeypatch.setattr(run_all, "SCRAPERS", [("dead", dead)])
    assert run_all.run_all_scrapers() == ([], 1)


def test_feed_entries_become_news_items(monkeypatch):
    feed = ("<rss version='2.0'><channel><item><title>[Press Release] Eppendorf Breaks Ground in Penang</title>"
            "<link>https://example.com/a</link><description>&lt;p&gt;New &lt;b&gt;site&lt;/b&gt;&lt;/p&gt;</description>"
            "</item></channel></rss>")
    source = PenangScraper()
    monkeypatch.setattr(source, "fetch", lambda url: feed)
    [item] = source.scrape()
    assert (item["body"], item["source_url"]) == ("New site", "https://example.com/a")
    assert run_all.classify_news_item(item)["extracted_company"] == "Eppendorf"


def test_log_error_does_not_stop_the_pipeline(monkeypatch):
    monkeypatch.setattr(run_all, "log_scrape_run", MagicMock(side_effect=RuntimeError("db down")))
    monkeypatch.setattr(run_all, "SCRAPERS", [("a", scraper([{"title": "x"}]))])
    assert run_all.run_all_scrapers() == ([{"title": "x"}], 0)


def test_news_about_a_known_company_is_kept(store):
    run_all.process_and_store([news("AMD adds 200 engineers in Bayan Lepas")])
    assert [n["company_id"] for n in store["news"]] == ["amd"]
    assert len(store["companies"]) == 2


def test_news_without_a_tracked_location_is_ignored(store):
    run_all.process_and_store([news("AMD shares rise"), news("Tesla opens new factory in Texas")])
    assert store["news"] == [] and len(store["companies"]) == 2


def test_new_company_is_added_as_unverified(store):
    run_all.process_and_store([news("Intel opens new factory in Penang")])
    added = store["companies"][-1]
    assert (added["name"], added["location"], added["location_verified"]) == ("Intel", "Penang", False)


def test_builder_is_the_subject_when_two_companies_are_named(store):
    run_all.process_and_store([news("Boustead breaks ground on plant for AMD in Penang")])
    assert store["companies"][-1]["name"] == "Boustead"


def test_job_uses_existing_company_and_does_not_change_its_news(store):
    run_all.process_and_store([job("Bitdeer Technologies")])
    assert [j["company_id"] for j in store["jobs"]] == ["bit"]
    assert len(store["companies"]) == 2 and store["updates"] == []


def test_one_bad_item_does_not_stop_the_others(store, monkeypatch):
    insert = run_all.insert_job
    monkeypatch.setattr(run_all, "insert_job",
                        lambda d: insert(d) if d["title"] == "Good" else (_ for _ in ()).throw(RuntimeError("bad")))
    assert run_all.process_and_store([job("AMD", "Bad"), job("AMD", "Good")]) == (1, 1)


def test_cooldown_skips_without_calling_the_api(monkeypatch):
    recent = (datetime.now(timezone.utc) - timedelta(hours=2)).isoformat()
    monkeypatch.setattr(db, "get_last_successful_scrape", lambda source: recent)
    brave = BraveJobScraper()
    brave.search = MagicMock()
    assert brave.scrape() == [] and brave.skipped
    brave.search.assert_not_called()


def test_brave_runs_after_the_cooldown(monkeypatch):
    old = (datetime.now(timezone.utc) - timedelta(hours=25)).isoformat()
    monkeypatch.setattr(db, "get_last_successful_scrape", lambda source: old)
    brave = BraveJobScraper()
    brave.api_key = "test"
    brave.search = MagicMock(return_value=[{"title": "Mechanical Engineer - Ferrotec", "url": "u"}])
    items = brave.scrape()
    assert not brave.skipped and {i["company"] for i in items} == {"Ferrotec"}


def test_brave_total_failure_is_an_error(monkeypatch):
    monkeypatch.setattr(db, "get_last_successful_scrape", lambda source: None)
    brave = BraveJobScraper()
    brave.api_key = "test"
    brave.session = MagicMock(get=MagicMock(side_effect=ConnectionError("down")))
    with pytest.raises(RuntimeError):
        brave.scrape()


def test_old_jobs_use_a_real_date(monkeypatch):
    client = MagicMock()
    monkeypatch.setattr(db, "get_service_client", lambda: client)
    db.deactivate_old_jobs()
    column, cutoff = client.table.return_value.update.return_value.lt.call_args.args
    age = datetime.now(timezone.utc) - datetime.fromisoformat(cutoff)
    assert column == "created_at" and timedelta(days=29) < age < timedelta(days=31)


def test_pipeline_can_read_with_only_the_service_key(monkeypatch):
    create = MagicMock()
    monkeypatch.setattr(db, "create_client", create)
    monkeypatch.setattr(db, "anon_client", None)
    monkeypatch.setattr(db, "SUPABASE_SERVICE_KEY", "service")
    db.get_anon_client()
    assert create.call_args.args[1] == "service"
