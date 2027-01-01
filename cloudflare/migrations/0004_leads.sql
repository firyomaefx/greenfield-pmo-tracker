-- Personal data. No route reads this table, and the public snapshot never uses it.
CREATE TABLE leads (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  email TEXT NOT NULL,
  experience TEXT NOT NULL,
  sector TEXT NOT NULL,
  sector_other TEXT,
  linkedin_url TEXT,
  phone TEXT,
  resume_key TEXT,
  resume_name TEXT,
  followed INTEGER NOT NULL,
  consent_at TEXT NOT NULL
);
CREATE INDEX leads_created ON leads(created_at);
