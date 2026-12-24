# Tahfeez Student Tracker

Arabic, right-to-left web app for daily Quran memorization student evaluation.

- Attendance defaults to Saturday through Wednesday and can be configured per circle.
- Recitation defaults to Monday. Recitation days have four default criteria, and other days have three.
- Each criterion is recorded as 0 or 1.
- Weekly totals and rankings are shown in the app; ties share the same rank.
- Excel exports cover daily scores, weekly rankings, and monthly summaries.

See [plan.md](plan.md) for current features and maintenance rules. Frontend assets live in `assets/`, shared Python logic in `tracker/`, and Vercel handlers in `api/`.

## Deploy on Vercel

The Vercel version uses Upstash Redis for persistent data. Connect an Upstash Redis store to the Vercel project and set these environment variables:

| Variable | Purpose |
| --- | --- |
| `KV_REST_API_URL` and `KV_REST_API_TOKEN` | Injected by the Vercel Upstash integration; the app also accepts `UPSTASH_REDIS_REST_*` |
| `TAHFEEZ_PASSWORD` | Password for the app; set this yourself in Vercel |
| `TAHFEEZ_USERNAME` | Optional username; defaults to `qasem` on Vercel |

Redeploy after adding the environment variables. The app is available at `/`; the Excel download is generated from the current database on demand.

## Local use

On Windows, open `تشغيل التطبيق.cmd`. Python 3 is required. The local version stores data in `بيانات_التقييم.json` and updates `تقييم_الطلاب.xlsx` after each edit. These data files are excluded from Git and Vercel uploads.

The local JSON data does not automatically migrate to Upstash Redis.
