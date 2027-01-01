import os
import sys

# Empty settings, so no test can reach the live database or a paid API.
# load_dotenv() does not replace variables that are already set.
for name in ("SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_KEY", "BRAVE_API_KEY", "ADMIN_CODE"):
    os.environ[name] = ""

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
