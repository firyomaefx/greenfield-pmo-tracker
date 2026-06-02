@echo off
cd /d "C:\Users\Pedot\OneDrive\Documents"
echo =========================================
echo  OBSIDIAN SYNC - Greenfield Tracker
echo =========================================
echo.
echo Syncing live data from Supabase to Your Obsidian vault TTRG...
echo.
C:\Users\Pedot\AppData\Local\Programs\Python\Python312\python.exe obsidian_sync.py
echo.
echo Done. Open Obsidian and navigate to:
echo   [[Greenfield Tracker/Dashboard]]
echo.
pause
