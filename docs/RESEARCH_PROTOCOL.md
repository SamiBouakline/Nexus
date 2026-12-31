# NEXUS real-network research protocol

## Purpose

This protocol defines the geographically grounded experiment in the NEXUS research workbench. It is deliberately separate from the synthetic Meridian world. Meridian remains useful for rapid, controlled demonstrations; the network experiment uses an imported OpenStreetMap extract to create trip origins, destinations and routes on actual mapped street geometry.

## Inputs and reproducibility

A study consumes:
- The imported OSM extract, including its directed street nodes and edges.
- A positive integer base seed.
- A replicate count (4–32).
- A traveller population size (8–96 per replicate).

The report stores the study-area label, OSM load time, bounding box, network counts, a fingerprint of the directed nodes, edges and mapped features, chosen demand sampling mode, settings, methodology, per-replicate scenario metrics, paired deltas and sensitivity outputs. The fingerprint identifies the geography used by the experiment; it does not replace archiving the associated GeoJSON extract. OpenStreetMap data can change after an import.

## Spatial population and route assignment

Each replicate generates a deterministic heterogeneous population using NEXUS traveller profiles. The user can select one of two sampling designs:
- **Uniform baseline:** origins and destinations are sampled equally from eligible routable street nodes.
- **Built-form activity proxy (default):** origin node weights increase with nearby OSM buildings and amenities; destination node weights emphasize nearby mapped amenities and apply a smaller building-context term. Features are counted within 250 m and weights are bounded to avoid excluding poorly mapped areas.

The second design is an exploratory spatial activity proxy, not census population, employment, land-use designation, parcel occupancy, a survey-derived OD matrix, or observed travel demand. Mapped completeness varies across places. When no building/amenity features are available, it falls back to uniform sampling and records that effective mode in the report. Both designs use deterministic seeded sampling; weights are precomputed once and reused across a replicate ensemble. The origin is assigned to one of four geographic quadrants relative to the study-area centre.

Two directed graphs are constructed from OSM highway classes:
- The walking graph excludes motorway and motorway-link edges and applies lower generalized route costs to mapped pedestrian-friendly classes.
- The motor-accessible graph excludes pedestrian-only classes such as footway, pedestrian, path, steps, cycleway and bridleway.

Routes are computed with Dijkstra's algorithm using generalized edge costs. This is a network-based trip experiment, not a continuous traffic microsimulation. It does not model intersections, signal timing, lane capacity, parking, road closures, or time-dependent travel demand.

## Policy portfolios and matched comparison

Five portfolios are evaluated: no new policy, transit priority, people-first streets, green plus mixed use, and an integrated package. The experiment reuses the same origin–destination pairs, traveller profiles and random choice values across all portfolios inside each replicate. This matched design makes the modelled scenario-minus-baseline differences less sensitive to random population composition. Policies perturb illustrative mode-choice utilities only; they do not physically rebuild the street network, modify road capacities, relocate destinations, or simulate parcel-level land-use change.

A simplified route-overlap term increases estimated car and motorized trip time on directed edges used by multiple sampled trips. This is an aggregate overlap proxy, not time-resolved vehicle occupancy, a calibrated traffic-flow or queueing model.

## Metrics

The report includes mean and median modelled trip time, mean network distance, walking / transit / car mode shares, share of trips that could not be routed, and an edge-occupancy congestion index. It also reports trip-time, walking-share and car-share summaries for the four origin quadrants.

Mode shares are calculated over routed trips; unrouted share is calculated over all generated trips. Zone summaries are grouped by trip origin, not by destination or full route exposure.

## Sensitivity and uncertainty

Three assumptions are varied one at a time for the integrated policy package:
- Policy responsiveness: 0.5×, 1.0× and 1.5×.
- Congestion penalty: 0.5×, 1.0× and 1.5×.
- Assumed private-vehicle speed: 20, 28 and 36 km/h.

Replicate standard deviations describe variation across deterministic synthetic populations. Each aggregate mean includes a Student-t 95% interval based on the sample size and replicate-level standard deviation. Counterfactual differences are paired by replicate before the interval is calculated. These summaries quantify uncertainty within this particular model design. They do not quantify uncertainty about real city outcomes and do not establish policy causality.

## Assumed speeds and critical limitations

The baseline assumed speeds are 4.5 km/h walking, 20 km/h transit and 28 km/h private vehicle. The transit mode uses the motor-accessible street graph and a fixed speed assumption. NEXUS does not currently import GTFS routes, stops, headways, timetables or observed transit travel times. No real GPS traces, traffic counts, household travel surveys, observed speeds, sensor records or municipal outcome measurements are used.

Behavioural coefficients are design assumptions, not empirically estimated elasticities. The experiment should therefore be used to explore how the stated assumptions shape network-level comparisons, not to predict which real-world policy will work.

## Research artifacts

The JSON export is the canonical machine-readable record and contains scenario summaries, replicate-level metric values, paired counterfactual deltas, sensitivity sweeps and methodology. The Markdown export is a human-readable summary. The CSV export contains scenario-level means and sample standard deviations. Export the associated GeoJSON extract alongside the report when archiving a study.


## Independent validation and reference geometry

Facility inventory validation accepts independent CSV point records or GeoJSON / zipped Shapefile data containing points, multipoints, polygons or multipolygons. Geographic inputs must be WGS84 (EPSG:4326). The Toronto Parks and Recreation Facilities ArcGIS service can be queried directly when the active study area intersects the municipality. Toronto park polygon Shapefiles can be downloaded from the City's Open Data catalogue and imported separately. The source name, URL, edit/as-of date, licence, filename and import timestamp should travel with the comparison report.

Facility matching is category-aware and one-to-one. The algorithm maximizes valid pairs within the selected distance tolerance. For polygon references, an OSM representative point is considered a match when it falls inside the polygon or within the tolerance of an exterior or interior ring. This is not an area-overlap or boundary-accuracy metric. Park point-in-polygon matching can establish that a mapped OSM representative point falls in a supplied municipal park polygon, but cannot determine whether the two mapped boundaries agree.

The walking-time validator requires independently observed walking-time records. It pairs each observation with a nearby accessibility grid sample and computes error summaries. A grid cell can be reused, so this does not establish route-level validation and should only be used when observed and modelled trips share comparable origin, destination, category, travel mode, temporal conditions and access definition.

A high precision, recall or F1 value means agreement with the selected reference dataset under the selected category and distance rules. It does not prove completeness, positional accuracy, or truth. Source date, feature semantics, public/private scope, asset granularity and extent must be reviewed before drawing conclusions.


## Static transit schedule protocol

1. Record the GTFS ZIP provider URL, licence/terms, filename, import timestamp and SHA-256 fingerprint.
2. Inspect import warnings and the reported agency timezone, route/stop/trip/connection counts before running a query.
3. Choose a service date covered by the calendar/date-exception tables. Treat the input as the GTFS service day, not necessarily the civil date of a post-midnight journey.
4. Record origin and destination stop IDs, departure time, and global transfer buffer. Times beyond 24:00 are valid GTFS service-day values.
5. Export the itinerary JSON with the feed fingerprint, query settings, leg/trip identifiers, warnings and computed result. Preserve this alongside the source feed if the result is to be reproduced.
6. Do not compare scheduled time directly with observed travel time without accounting for walking access/egress, waiting, stop/platform access, service alerts, realtime delay, and time-zone/daylight-saving semantics.

### Limitations to record

The planner expands frequencies.txt into bounded connection instances. exact_times=1 departures are treated as exact, while exact_times=0 uses deterministic headway boundaries as an estimate, not an agency-promised time. Matching transfers.txt types 0–3 are applied; types 4–5 are not. Fresh GTFS-Realtime trip updates can shift/cancel matching schedule connections when the trip ID matches and feed header timestamp is within two minutes. Vehicle positions and service alerts are collected but are not integrated into route choice. The stop-to-OSM connector display is a straight-line proximity snap from stop coordinate to a pedestrian-eligible street node, not a verified platform/entrance pathway or complete first/last-mile/transfer footpath. The model does not implement fares, accessibility pathways/elevators, trip modifications, added trips or a complete agency timezone/DST conversion. The parsed static feed remains included in saved local workspaces and portable packages. Preserve the original static ZIP and the realtime snapshots alongside reports for archival and independent reproduction.


## Environmental data protocol

1. Record the study centre coordinate and the Open-Meteo retrieval timestamp for each API request.
2. Preserve the weather and air-quality provenance response with its provider URL and stated basis. Current 2 m temperature/apparent-temperature fields and CAMS pollutant concentrations/AQI are model products, not direct sensor observations.
3. Import independent point data using the environmental CSV schema: `id,variable,value,unit,latitude,longitude,observed_at,source,basis,source_url,licence`. Supported variables include temperature, apparent temperature, land-surface temperature, PM2.5, PM10, nitrogen dioxide, ozone and tree-canopy percentage.
4. Do not merge `modelled`, `reanalysis`, `satellite-derived` and `instrument-observed` evidence classes without an explicit harmonization protocol. Record spatial resolution, temporal coverage, measurement method and uncertainty in the source documentation.
5. The current panel summarizes point records inside the active study bounds. It does not perform raster reprojection, surface interpolation, sensor bias correction or canopy polygon area estimation.

## Multi-city empirical benchmark protocol

Use the benchmark CSV template and include one row for each independently matched trip or reference record. Required columns: `city,observation_id,mode,predicted_minutes,observed_minutes,source_name,source_url,licence,as_of_date,model_version,dataset_version`. Each city/mode group must use consistent source and model metadata. IDs must be unique and predictions/observations expressed in minutes with observed times greater than zero. The suite computes MAE, RMSE, signed bias, median absolute error, MAPE and seeded percentile-bootstrap intervals for MAE and bias. Keep the matching key, trip-time window, route definition, sampling design, source version and data licence with the exported JSON. Cross-city ranking is not justified unless the reference definitions, modes, time periods and sampling designs are comparable.

## Reproducibility manifest

For every reported experiment, preserve the model name/version, software commit, dataset fingerprint, random seed, model settings, source URLs/licences/as-of dates/retrieval times, and any source content hashes. The provenance module emits a canonical SHA-256 manifest. Compare repeat runs only after verifying data fingerprints, algorithm versions, model settings and seeds; retain the full report rather than only the aggregate deltas.

## PostGIS job service protocol

The optional spatial backend requires a provisioned PostGIS database, migration 001, server-only DATABASE_URL, separate API and worker tokens, and a protected external scheduler. Its first supported job is a geometry summary, not a full migration of all browser-side graph and simulation workloads. The job worker must be invoked through an authenticated scheduler. Deployment-level token authentication is not a substitute for per-user workspace authorization; do not expose tokens to browser code or public client routes.


## Toronto municipal tree inventory interpretation

When the study envelope intersects Toronto, the optional City of Toronto adapter returns counts of treed-area polygons and aerial/LiDAR-derived individual tree-point features intersecting the rectangular study envelope. These are source inventory counts, not area-weighted canopy fractions. Do not convert them into a percentage of canopy cover. The feature count is envelope-based, not clipped to a user-drawn study polygon, and tree-point omissions may occur in shadowed areas or near tall buildings. Outside Toronto, no municipal tree inventory is assumed. Preserve the source metadata and review maintenance dates and licence terms for each study.
