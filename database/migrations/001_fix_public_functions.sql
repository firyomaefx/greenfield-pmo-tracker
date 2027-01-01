-- Run this once in the Supabase SQL Editor. It is safe to run again.
-- It does not change or delete any data.
--
-- Part A turns on row level security (RLS). The old schema.sql turned it on before the
-- tables existed, so a database made with one run of that file has no protection:
-- anyone with the anon key can read donor emails and unlock codes.
--
-- Part B replaces four functions. They use an empty search_path, so each table needs its
-- "public." prefix. Without it they fail with: relation "donation_codes" does not exist.

-- ==================== PART A: ROW LEVEL SECURITY ====================

-- Enable RLS (after the tables exist, so a new database is protected too)
ALTER TABLE companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE milestones ENABLE ROW LEVEL SECURITY;
ALTER TABLE news_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE scrape_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE donation_codes ENABLE ROW LEVEL SECURITY;

-- RLS Policies: Public read for companies, milestones, news
DROP POLICY IF EXISTS "Allow public read companies" ON companies;
CREATE POLICY "Allow public read companies" ON companies
  FOR SELECT USING (true);

DROP POLICY IF EXISTS "Allow public read milestones" ON milestones;
CREATE POLICY "Allow public read milestones" ON milestones
  FOR SELECT USING (true);

DROP POLICY IF EXISTS "Allow public read news" ON news_items;
CREATE POLICY "Allow public read news" ON news_items
  FOR SELECT USING (true);

-- RLS Policies: Jobs only visible via service_role or verified unlock
DROP POLICY IF EXISTS "Hide jobs by default" ON jobs;
CREATE POLICY "Hide jobs by default" ON jobs
  FOR SELECT USING (false);  -- blocked by default; service role bypasses RLS

-- RLS Policies: Donation codes only visible via service_role
DROP POLICY IF EXISTS "Hide donation_codes" ON donation_codes;
CREATE POLICY "Hide donation_codes" ON donation_codes
  FOR SELECT USING (false);

-- RLS Policies: Scrape logs only for service_role
DROP POLICY IF EXISTS "Hide scrape_logs" ON scrape_logs;
CREATE POLICY "Hide scrape_logs" ON scrape_logs
  FOR SELECT USING (false);

-- ==================== PART B: FUNCTIONS ====================

-- 1. Verify donation unlock code without service key
-- A code stays valid after its first use, so a donor can enter it again after a refresh.
-- The email column is always NULL: callers need only is_valid, and the email is private.
CREATE OR REPLACE FUNCTION verify_donation_code(code_input TEXT)
RETURNS TABLE(code TEXT, is_valid BOOLEAN, email TEXT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  RETURN QUERY
  SELECT dc.code, true AS is_valid, NULL::TEXT AS email
  FROM public.donation_codes dc
  WHERE dc.code = UPPER(TRIM(code_input));
END;
$$;
GRANT EXECUTE ON FUNCTION verify_donation_code TO anon, authenticated;

-- 2. Record the first use of an unlock code
CREATE OR REPLACE FUNCTION consume_donation_code(code_input TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  UPDATE public.donation_codes SET is_used = true, used_at = NOW()
  WHERE code = UPPER(TRIM(code_input)) AND is_used = false;
  RETURN FOUND;
END;
$$;
GRANT EXECUTE ON FUNCTION consume_donation_code TO anon, authenticated;

-- 3. Public job listing access (bypasses jobs RLS)
CREATE OR REPLACE FUNCTION get_public_jobs(
  zone_filter TEXT DEFAULT NULL,
  category_filter TEXT DEFAULT NULL,
  company_name_filter TEXT DEFAULT NULL
)
RETURNS TABLE(
  id UUID, company_name TEXT, company_location TEXT,
  title TEXT, job_url TEXT, source TEXT,
  location TEXT, category TEXT, posted_at TEXT,
  last_verified TIMESTAMPTZ, is_active BOOLEAN, created_at TIMESTAMPTZ
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  RETURN QUERY
  SELECT j.id, c.name, c.location,
    j.title, j.job_url, j.source, j.location, j.category,
    j.posted_at, j.last_verified, j.is_active, j.created_at
  FROM public.jobs j JOIN public.companies c ON j.company_id = c.id
  WHERE j.is_active = true
    AND (zone_filter IS NULL OR c.location = zone_filter)
    AND (category_filter IS NULL OR j.category = category_filter)
    AND (company_name_filter IS NULL OR c.name = company_name_filter)
  ORDER BY j.created_at DESC;
END;
$$;
GRANT EXECUTE ON FUNCTION get_public_jobs TO anon, authenticated;

-- 4. Distinct active categories (bypasses jobs RLS)
CREATE OR REPLACE FUNCTION get_public_categories()
RETURNS TABLE(category TEXT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  RETURN QUERY
  SELECT DISTINCT j.category FROM public.jobs j
  WHERE j.is_active = true AND j.category != 'Uncategorized'
  ORDER BY j.category;
END;
$$;
GRANT EXECUTE ON FUNCTION get_public_categories TO anon, authenticated;
