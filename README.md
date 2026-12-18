# RazaaiRelay

See the [AWS pickup and mission guide](AWS-PICKUPS.md) for the architecture, local tests,
approval-gated deployment, two-volunteer verification and cleanup instructions.

The dashboard works without AWS configuration. Its 100-blanket plan is a clearly
labelled local demonstration held in React state; the relief missions and volunteer
pickups sections read the authoritative DynamoDB inventory and are never combined
with it.

## Demonstration geography

`src/geography.js` holds the canonical location-first model: two city-level
operational areas (`delhi`, `mumbai`), six fictional relief sites
(`delhi-chandni-chowk`, `delhi-kashmere-gate`, `delhi-sarita-vihar`,
`mumbai-andheri-east`, `mumbai-kurla`, `mumbai-worli`) and four fictional
collection hubs, two per city. Cities, relief sites and collection points are
three distinct entity types; coordinates are approximate to about 1 km and every
fictional place is marked `simulated: true`. Nothing here names a real NGO and
no stock or backend record is changed by it.

`src/forecast.js` adds weather helpers on top of the existing Open-Meteo
integration: city-level forecast sharing per site, `Asia/Kolkata` timestamp
parsing, the 18:00–08:00 overnight minimum across midnight, and freshness that
keeps forecast validity time separate from retrieval time. `src/geography.js`
also provides a straight-line (haversine) distance helper for ranking collection
points — never driving distance or travel time.

**Migration:** `src/locations.js` still drives the existing Delhi/Jaipur/Lucknow
three-site planning demo because `plan.js`, `reports.js`, `missionContext.js` and
four test files depend on those exact IDs. Replacing it would break working
screens, so it is deliberately untouched. New work — relief requests and mission
linkage — must use the identifiers exported from `src/geography.js`; the legacy
module is retired once the planning demo is migrated, at which point
`WEATHER_LOCATIONS` is replaced by `CITY_WEATHER_LOCATIONS` and the Open-Meteo
request simply gains Mumbai.

## React + Vite

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and [`typescript-eslint`](https://typescript-eslint.io) in your project.
