# Learn ION

The learning section of demo.ion.id, served at `/learn/`. Static files, plain ES modules, no build step, no dependencies, no network calls beyond its own files and web fonts.

## Run it locally
    cd ion-landing-page
    python3 -m http.server 8000
Open http://localhost:8000/learn/. Opening the file directly does not work: browsers block module loading from disk.

## Layout
| Path | Holds |
|---|---|
| `learn/content/` | Lessons, journeys and first screen (`journeys.js`), glossary, troubleshooting, API list, links, coding labs, transaction flows, tasks. Text and data only. |
| `learn/js/` | Interface, validator, signing simulation, progress store |
| `learn/js/skill/` | Builds the downloadable ION Developer Skill from `content/` and `data/` |
| `learn/data/` | Generated from ion-specs. Do not edit. |
| `learn-tools/` | Data and document generators |
| `learn-tests/` | Tests |
| `learn-docs/` | This file, curriculum, source mapping, review notes |

## Update content
- A lesson: edit `learn/content/lessons-*.js`. Tags `{ION}`, `{BKN}`, `{GEN}`, `{REC}`, `{ILL}` mark the status of a statement.
- A coding lab: edit `learn/content/codelabs.js`. Each needs a starter that fails and a solution that passes.
- Then run the tests and `node learn-tools/build_docs.mjs`.

## The downloadable skill
Built in the browser when someone clicks Download, from the same content the pages show, so there is nothing to regenerate. Its version number changes when the guides change. To inspect it: `node learn-tools/build_skill.mjs <folder>`.

## Move to a new specification release or commit
Give the prompt in [`UPDATE_SPEC_RELEASE.md`](UPDATE_SPEC_RELEASE.md) to your coding agent, with the target release and ref. It limits changes to what the specification change affects. The data holds one release at a time.

## AI tool import steps
`learn/content/import-guide.js` holds the steps shown on the Developer Skill page and in the download. Vendors change their menus, so recheck the linked pages now and then and update the date.

## Tests
    node --test learn-tests/codelabs.test.mjs       # solutions pass, starters fail
    node learn-tests/sources.mjs                    # every cited file exists
    python3 learn-tests/crosscheck.py               # validator against Python jsonschema
    python3 learn-tests/e2e.py                      # browser tests
    npm install axe-core@4 --prefix /tmp/axe        # once
    python3 learn-tests/design.py /tmp/axe/node_modules/axe-core/axe.min.js   # accessibility, copy, keyboard, download
Set `ION_SPECS=<ion-specs checkout>` for `sources.mjs` to check API paths too.

## Deploy
Uses the existing setup. On push, `deploy.yml` uploads `index.html` and `learn/` to the landing-page bucket and rebuilds the landing-page image because `nginx.conf.template` changed. By hand: `task deploy-ion-landing-page-files`, and redeploy the image once for the new `/learn/` routes.

The image and the files are deployed by separate jobs. Until the new image is live, `/learn/` shows the demo page.

Files you remove from `learn/` stay in the bucket until deleted there.
