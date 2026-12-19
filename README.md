# Redwood City Development Projects

A cleaner, faster view of the City of Redwood City's
[development projects gallery](https://webgis.redwoodcity.org/gissvc/pp3/gallery3/),
built as a static site for GitHub Pages. Unofficial; all data and images come from the City.

## How it stays up to date

- **Daily sync.** `.github/workflows/update.yml` runs `scripts/scrape.py` every day, which reads the
  City's project API (`/gissvc/api/PlanningProjects`) and commits any changes to `data/projects.json`,
  then redeploys the site.
- **Live check in the browser.** The page shows the saved copy instantly, then checks the City's API for
  new or removed projects, and refreshes a project from the API each time someone opens it.

## Setup

1. Merge this into `main`.
2. In the repo's **Settings → Pages**, set **Source** to **GitHub Actions**.
3. Run the **Sync projects and deploy** workflow once from the **Actions** tab (it then runs daily and on
   every push to `main`).

## Local preview

```sh
python3 scripts/scrape.py      # optional: refresh data
python3 -m http.server 8000    # open http://localhost:8000
```

Links like `?id=149` open a project directly, matching the City's own project IDs.
