import os

import pytest
import streamlit as st
from streamlit.testing.v1 import AppTest

import database.supabase_client as db

DASHBOARD = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "dashboard.py")
JOB = {"company_name": "AMD", "company_location": "Bayan Lepas", "title": "Process Engineer",
       "category": "Engineer", "job_url": "https://example.com/1", "last_verified": None}


@pytest.fixture(autouse=True)
def clear_cache():
    st.cache_data.clear()


@pytest.fixture
def database(monkeypatch):
    """A fake database with one company, one job and the code GOODCODE."""
    monkeypatch.setenv("SUPABASE_URL", "https://example.test")
    monkeypatch.setenv("SUPABASE_ANON_KEY", "anon")
    calls = {"companies": 0}

    def companies():
        calls["companies"] += 1
        return [{"id": "1", "name": "AMD <script>", "location": "Bayan Lepas", "sector": "Chips", "phase": "Ops"}]

    def rpc(name, params=None):
        return {"get_public_jobs": [dict(JOB)],
                "get_public_categories": [{"category": "Engineer"}],
                "verify_donation_code": [{"is_valid": True}] if (params or {}).get("code_input") == "GOODCODE" else [],
                "consume_donation_code": True}[name]

    monkeypatch.setattr(db, "get_all_companies", companies)
    monkeypatch.setattr(db, "get_all_milestones", lambda: {"1": [{"name": "Opening", "status": "Planned"}]})
    monkeypatch.setattr(db, "_rpc", rpc)
    return calls


def run():
    app = AppTest.from_file(DASHBOARD, default_timeout=30).run()
    assert not app.exception
    return app


def test_runs_without_a_secrets_file_or_database():
    app = run()
    assert any("local data" in w.value for w in app.warning)


def test_admin_unlock_without_database_does_not_crash(monkeypatch):
    monkeypatch.setenv("ADMIN_CODE", "admin")
    app = run()
    app.text_input(key="unlock_input").set_value("admin").run()
    assert not app.exception


def test_company_names_are_escaped(database):
    page = "".join(m.value for m in run().markdown)
    assert "AMD &lt;script&gt;" in page and "AMD <script>" not in page


def test_companies_are_loaded_once_for_many_clicks(database):
    app = run()
    app.run()
    app.run()
    assert database["companies"] == 1


def test_code_unlocks_jobs_and_works_again_after_a_refresh(database):
    for _ in range(2):  # each new AppTest is a new browser session
        app = run()
        app.text_input(key="unlock_input").set_value("goodcode").run()
        app.radio(key="job_mode").set_value("All Jobs").run()
        app.button(key="job_search_all").click().run()
        assert not app.exception
        jobs = next(d.value for d in app.dataframe if "Zone" in d.value.columns)
        assert jobs.iloc[0][["Company", "Zone"]].tolist() == ["AMD", "Bayan Lepas"]


def test_wrong_code_is_rejected(database):
    app = run()
    app.text_input(key="unlock_input").set_value("wrong").run()
    assert [e.value for e in app.error] == ["Invalid code"]
