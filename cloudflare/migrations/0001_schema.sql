CREATE TABLE projects (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL UNIQUE,
  location TEXT NOT NULL,
  location_verified INTEGER NOT NULL DEFAULT 1,
  sector TEXT NOT NULL,
  status TEXT NOT NULL,
  phase TEXT NOT NULL,
  investment TEXT,
  jobs_estimate INTEGER,
  baseline_news TEXT,
  origin TEXT NOT NULL CHECK (origin IN ('core', 'auto')),
  detected_on TEXT,
  sort_order INTEGER NOT NULL DEFAULT 999,
  hidden INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE milestones (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  name TEXT NOT NULL,
  target_date TEXT,
  actual_date TEXT,
  status TEXT NOT NULL,
  sort_order INTEGER NOT NULL
);

-- Dated progress. The daily run only adds rows here; it never edits a core project.
CREATE TABLE updates (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  origin TEXT NOT NULL CHECK (origin IN ('core', 'auto')),
  headline TEXT NOT NULL,
  summary TEXT,
  evidence TEXT,
  investment TEXT,
  jobs INTEGER,
  source TEXT,
  url TEXT NOT NULL,
  published_at TEXT,
  detected_on TEXT,
  hidden INTEGER NOT NULL DEFAULT 0,
  UNIQUE (project_id, url)
);

-- Every article seen, so no article is read by the AI twice.
CREATE TABLE articles (
  url TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  source TEXT NOT NULL,
  published_at TEXT,
  body TEXT,
  state TEXT NOT NULL CHECK (state IN ('ignored', 'pending', 'used', 'rejected')),
  reason TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  seen_on TEXT NOT NULL
);
CREATE INDEX articles_state ON articles(state, published_at);

CREATE TABLE jobs (
  id INTEGER PRIMARY KEY,
  employer TEXT NOT NULL,
  ext_id TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  location TEXT NOT NULL,
  zone TEXT NOT NULL,
  category TEXT NOT NULL,
  posted_on TEXT,
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  open INTEGER NOT NULL DEFAULT 1,
  detail_checked INTEGER NOT NULL DEFAULT 0,
  advert_zone TEXT,
  UNIQUE (employer, ext_id)
);

CREATE TABLE runs (
  run_key TEXT PRIMARY KEY,
  instance_id TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  new_updates INTEGER NOT NULL DEFAULT 0,
  new_projects INTEGER NOT NULL DEFAULT 0
);

-- Last result for each source. last_ok stays when a source fails.
CREATE TABLE sources (
  name TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('news', 'jobs')),
  last_try TEXT NOT NULL,
  last_ok TEXT,
  items INTEGER NOT NULL DEFAULT 0,
  error TEXT
);

CREATE TABLE snapshot (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  created_at TEXT NOT NULL,
  json TEXT NOT NULL
);
