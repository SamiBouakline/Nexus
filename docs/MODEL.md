# NEXUS simulation model

## Scope and use

NEXUS runs a small, deterministic, agent-based simulation of **Meridian**, a fictional city. The model exists to demonstrate simulation architecture, controlled interventions, repeatable experiments, and visual analysis. It is not calibrated against a municipality, does not ingest live city data, and must not be interpreted as a planning forecast or evidence of real-world causal effects.

## World representation

The street network is a 12-column by 8-row orthogonal graph (96 nodes). Every node connects to its immediate north, south, east, and west neighbours where those neighbours exist. Trips use breadth-first search to find a minimum-edge route. This grid deliberately abstracts away street geometry, intersections, elevation, accessibility, and travel demand by time of day.

The initial population contains 76 persistent synthetic journeys. Each journey has a mode (car, walking, or transit), purpose, route, edge index, and progress along its current edge. When an agent reaches its destination, a new trip is generated from the world's deterministic pseudo-random state. Twenty-two synthetic businesses are distributed over the grid.

## Agent movement

At each tick, vehicle occupancy is counted on the current edge. Base movement is expressed as a fraction of an edge per tick:

| Mode | Base movement per tick |
|---|---:|
| Walking | 0.16 |
| Car | 0.30 |
| Transit | 0.34 |
| Transit with rapid-transit spine | 0.48 |

Car movement is reduced by a congestion multiplier:

`speed = baseSpeed / (1 + 0.17 × max(0, edgeLoad - 2))`

A completed trip is replaced with a newly generated trip. The model uses a xorshift32 pseudo-random generator whose state is carried inside `CityState`; consequently, an identical initial seed and intervention sequence produce an identical sequence of states.

## Mode choice and interventions

The base car-choice threshold is 0.53. Implemented policy settings reduce that threshold: rapid transit (-0.17), pedestrian-first core (-0.08), mixed-use zoning (-0.06), and congestion pricing (-0.12). The walking-choice interval increases under pedestrian-first (+0.10) and mixed-use (+0.08) policies. Remaining probability is assigned to transit. These are intentionally simple behavioural rules, not empirically estimated elasticities.

Five one-time interventions consume the model's initial $48B budget:

| Intervention | Cost |
|---|---:|
| Rapid transit spine | $18B |
| Pedestrian-first core | $6B |
| Mixed-use zoning | $8B |
| Connected greenways | $9B |
| Congestion pricing | $3B |

A policy can be implemented once. An unaffordable or repeated request leaves the state unchanged. Scenario presets are sequences of these same interventions, so the interface and experiment runner share the same policy logic.

## Local economy

Business revenue changes slowly on each tick in response to the current synthetic demand indicator, sector, and relevant policy multipliers. Revenue is bounded to the interval [30, 150]. There is no external supply chain, labour market, price discovery, business entry, or closure process in this version. The economy is an intentionally modest endogenous layer rather than a complete macroeconomic model.

## Indicators

The user interface displays traffic pressure, an estimated commute duration, air quality, livability, and business activity. They are composite model indicators derived from the synthetic agents and active interventions. Each equation is visible in `src/simulation/engine.ts`; bounds prevent numerical drift and are covered by regression tests. The numbers are model outputs, not physical units unless a unit is explicitly shown as a display convention.

## Multi-seed experiments

The experiment runner evaluates each policy portfolio against multiple deterministic starting populations. It reports the arithmetic mean and sample standard deviation, sample count, min/max, and a two-sided Student-t 95% interval for each replicate-level mean:

`s = sqrt( Σ(xᵢ - x̄)² / (n - 1) )`

The sample standard deviation describes spread across the selected synthetic starting populations. The t interval describes uncertainty in the mean across those replicates under this specific model design. Neither is a confidence interval for the performance of a real city, and no causal inference should be drawn from it. For policy comparisons, replicate-level scenario-minus-baseline differences are paired before their means and intervals are calculated.

## Known simplifications

The current version does not model route choice under heterogeneous travel time, road capacities, actual transit schedules, pedestrian barriers, spatially explicit zoning regulation, household budgets, employment matching, demographic change, pollution dispersion, accessibility for disabled travellers, or calibration against observational data. These are explicit future research directions, not hidden assumptions.


## Open geographic data layer

The research workbench can geocode a user-entered place with Nominatim and request a compact bounding-box extract from the public OpenStreetMap Overpass API. It imports mapped road ways, building footprints, green-space polygons, and amenity points. The street graph is assembled from shared OSM way geometry, with one-way direction preserved where tags specify it. A weighted Dijkstra search can favour walking-oriented, driving-oriented, or balanced streets. These are geometry-based routes, not live traffic ETAs or transit itineraries.

The imported extract is a separate geographic evidence layer. It does not automatically calibrate the synthetic Meridian population or turn its metrics into city forecasts. OpenStreetMap coverage is uneven and public endpoints can be rate-limited or temporarily unavailable. Data is loaded only after the user requests a place.

## Heterogeneous mobility agents

Each synthetic trip now receives a deterministic behavioural profile: commuter, care-related, visitor, or delivery-oriented. Profiles vary in car preference, transit affinity, walking tolerance, cost sensitivity, schedule flexibility, and an accessibility-related constraint. A softmax-style utility choice converts those preferences into a mode. Congestion delay is moderated by schedule flexibility, and walking speed is lower for profiles with an accessibility need. These are designed heterogeneity controls, not demographic estimates or empirically fitted behaviour.

## Environmental morphology and policy-response model

When an OSM extract is loaded, NEXUS calculates a fixed geographic baseline from mapped green and building polygon area, street-network density, amenity density, and mapped pedestrian-way share. The environmental panel then applies explicit policy-response coefficients to that baseline and the live synthetic mobility state. It reports heat exposure, street noise, walkability, canopy, air-quality, and runoff-pressure indices, with deltas against a no-new-policy reference. For example, connected greenways reduce the modeled heat and runoff indices and increase canopy; pedestrian priority and congestion pricing reduce modeled noise pressure; mixed-use and pedestrian policies increase walkability; and transit and pricing policies reduce the modeled car-activity contribution to noise and air quality.

These are transparent, illustrative scenario responses—not spatially resolved tree planting, construction, land-cover change, pollution dispersion, measured temperature, decibel values, canopy inventories, or calibrated environmental forecasts. The imported OSM geometry does not mutate when a policy is selected. The baseline geography is fixed while the policy-response layer changes.

## Reproducibility and local research workspaces

The experiment panel lets the user select independent replicate count and simulation horizon. Experiments execute inside a Web Worker to keep the interface responsive. The runner reports means and sample standard deviations across independent deterministic seeds. Outputs can be exported as CSV. Named workspaces—including the simulation state, imported OSM extract, and latest experiment results—are stored in browser IndexedDB and can be restored or deleted. This is local persistence only; it does not provide server-side accounts, cross-device sync, or multi-user collaboration.

## OSM-grounded network experiment model

The research workbench also offers a distinct network-grounded experiment, separate from the synthetic Meridian engine. It samples heterogeneous origin–destination trips from imported OpenStreetMap street nodes and computes directed, mode-specific paths over the imported street edges. Walking and motor-accessible graphs use different permitted highway classes and generalized edge costs.

Each replicate fixes its generated population, origins, destinations and mode-choice rolls across the five policy portfolios. This matched design supports replicate-level scenario-minus-baseline comparisons. A simplified aggregate route-overlap term adds assumed travel-time penalties to directed motorized edges used by multiple sampled trips. It is not time-resolved vehicle occupancy. Outcomes are summarized overall and by the geographic quadrant of trip origin.

The experiment varies three model assumptions one at a time: policy responsiveness, congestion penalty and assumed car speed. It stores replicate-level metrics, paired differences, sensitivity results, model settings and a fingerprint of the directed street graph. The accompanying research protocol is in docs/RESEARCH_PROTOCOL.md.

The network model remains exploratory. Origins and destinations are sampled uniformly from routable OSM nodes, not weighted by population, jobs, housing or observed trip demand. Walking speed (4.5 km/h), transit speed (20 km/h), and private-vehicle speed (28 km/h) are assumptions. Transit trips reuse the motor-accessible street graph and do not represent actual transit routes, stops, headways or timetables. Policy portfolios perturb assumed mode-choice utilities; they do not rebuild streets, alter capacity, relocate destinations, or model parcel-level land use. The aggregate route-overlap penalty is not a calibrated traffic-flow model. Results are not measured journey times, causal effects, or municipal policy forecasts.


## Street-level environmental allocation

The imported-city map can display relative indices for heat exposure, street noise, walkability, canopy support, air quality and runoff pressure. The spatial layer is separate from the aggregate morphology summary above.

For each mapped OSM road way, NEXUS takes a representative midpoint and computes distance-weighted proximity to:
- green-space way centroids (300 m influence radius),
- building way centroids (150 m influence radius),
- amenity feature centroids (240 m influence radius).

The baseline indices combine those proximity scores with a deterministic road-hierarchy score and, where relevant, pedestrian-oriented OSM highway classes. The model does not infer physical temperature, decibels, pollutant concentration, tree canopy area, rainfall, impervious-surface fraction or measured walkability from those indices.

Policy effects are allocated to different street contexts:
- **Green network:** stronger near mapped green spaces and amenity clusters; it changes the relative heat, canopy-support and runoff indices.
- **Pedestrian core:** stronger on lower-hierarchy streets near amenities; it changes walkability and the relative noise, heat and runoff indices.
- **Transit priority:** allocated as a corridor proxy using road hierarchy and nearby amenity context. It is not based on a real transit line or stop.
- **Mixed use:** allocated by proximity to mapped amenities.
- **Congestion pricing:** allocated by road hierarchy as a broad main-road response proxy.

The dashed candidate corridors on the map indicate street ways to which an active policy has non-trivial model influence. They are not construction plans, selected engineering projects, or proof of implementation. The baseline view holds the mapped geometry fixed and removes the additional policy response; the policy-path view applies the configured coefficients to those same street ways.

These spatial layers are exploratory scenario indices. The source geometry is real OpenStreetMap data, but demand, policy-response coefficients and environmental effects are assumptions. No causal inference or real-world forecast should be drawn from them. A future calibrated version would need authoritative tree-canopy/land-cover data, building footprints with appropriate coverage, population and land-use denominators, transit routes, traffic observations, air/noise monitors and weather/hydrology inputs.


## Reference-data ingestion and independent validation

The Validation Laboratory accepts point reference inventories from CSV and geographic reference inventories from GeoJSON or zipped Shapefile archives. GeoJSON support includes Point, MultiPoint, Polygon and MultiPolygon. Files are expected in WGS84 longitude/latitude (EPSG:4326); declared unsupported coordinate systems, files above 50 MB, or inputs expanding beyond 10,000 reference records are rejected. Shapefile ZIP archives should include the .shp, .shx, .dbf and .prj components. Unrecognized category fields use the selected fallback category and generate a visible warning; users should inspect source attributes and the fallback count before interpreting results.

Facility comparison is category-aware and one-to-one. Candidate matches must fall within the selected distance threshold. The matching routine maximizes the number of valid pairs, then prefers shorter candidate distances during augmentation. A reference polygon is matched to an OSM representative point when that point lies inside the polygon (distance zero) or within the selected distance from any polygon ring. This is a point-to-polygon containment/boundary-distance test, not a full polygon-overlap, intersection-over-union, or cadastral boundary accuracy analysis. False positives and false negatives mean unmatched records only; they are not proof of data errors.

The Toronto adapter queries the City's Parks and Recreation Facilities service and clips the request to the current NEXUS study-area envelope. It is available only where the study extent intersects Toronto. The separate Toronto parks polygon dataset may be downloaded from the official Open Data catalogue as a Shapefile and uploaded as a ZIP. Both are independent reference layers; neither is silently merged into the OpenStreetMap map. The official facilities source has its own feature definitions, coverage, edit date and licence, which must accompany exported validation reports.

Walking-time validation compares independently observed point records with NEXUS accessibility grid samples. Grid samples may be reused by more than one observation, so this is not a one-to-one trip-path validation. Use measurements whose origin/destination, service category, time period, mode and access definition are comparable to the model output. MAE, RMSE, signed bias and correlation describe agreement with the supplied observations, not external validity beyond that dataset.

## Network experiment demand sampling

The OSM-grounded network experiment offers two demand-sampling designs. The uniform baseline selects origins and destinations equally from routable street nodes. The default built-form activity proxy weights origins using the number of OSM building and amenity features within 250 m, and gives destination nodes a stronger weight for nearby mapped amenities plus a smaller building-context term. Weights are bounded so locations with sparse mapped coverage remain sampleable. Sampling weights are precomputed once per run and reused across replicates.

The built-form proxy does not estimate population, jobs, household composition, land-use entitlement, parcel occupancy, trip purpose distribution, attraction rates or observed OD demand. OSM feature coverage varies across neighbourhoods and cities. The proxy is an exploratory alternative to uniform node sampling, not a calibrated demand model. Reports store the chosen sampling mode, feature count, seed, settings and geographic fingerprint. The fingerprint includes routing nodes, edges, mapped feature types, tags and geometry, allowing a report to be tied to the particular imported extract used.

## Workspace portability

A .nexus.json research package stores the project name, simulation state, imported geographic extract, and most recent experiment results in a versioned JSON envelope. A SHA-256 digest is checked before import to detect accidental or malicious modifications to the package contents. Import creates a new local workspace rather than overwriting an existing project. Packages can be transferred between browsers manually. They are not encrypted, and they are not cloud-hosted or access-controlled: do not include confidential or personal data in packages shared publicly.


## GTFS static schedule ingestion and timetable routing

The transit research laboratory accepts a standard GTFS Schedule ZIP archive and reads the agency, stops, routes, trips, stop_times, calendar, calendar_dates, shapes, frequencies and transfers tables when present. ZIP directory structure is resolved by table basename; encrypted entries, multi-disk ZIPs and ZIP64 archives are rejected. Recognised entries are checked against their central-directory uncompressed sizes and CRC-32 checksums. Compressed archive size is limited to 80 MB, recognised expanded tables to 120 MB, and scheduled connections to 900,000. Import and timetable searches run in a dedicated Web Worker.

The importer validates WGS84 stop coordinates, unique identifiers, route/trip references, service-date structures, stop-time sequence order and monotonic times. It skips parent station/entrance records (location_type other than 0) for routing and uses usable stop/platform coordinates. Each adjacent pair of stop times becomes a directed scheduled connection. Pickup and drop-off prohibitions are preserved. Trips with frequencies.txt rules are expanded using their template stop-time offsets and each frequency window's start/end/headway. exact_times=1 boundaries are treated as exact timetable departures; exact_times=0 boundaries are a deterministic approximation for connection scanning and are clearly warned as such. Expansion is guarded at 50,000 instances and the overall scheduled-connection count remains bounded.

For a selected service date, weekly calendar rules are activated by weekday and date range, then calendar_dates exceptions add or remove service. The planner applies an earliest-arrival Connection Scan Algorithm over active connections in departure-time order. A selected global transfer buffer is the fallback between trips; matching transfers.txt type 0, 1, 2 and 3 rules override it for their from/to stop, route and trip criteria. Type 3 prohibits the transfer, type 1 treats it as timed, and type 2 uses min_transfer_time when provided. Riding through on the same trip does not consume a transfer buffer. Extended GTFS times (for example, 25:15:00) are retained as service-day seconds, not coerced to civil-clock times. The query date/time is interpreted in the service-day clock of the feed; the displayed agency timezone is metadata and the browser does not convert between agency time zones.

This is a static-schedule, stop-to-stop analysis, not a full passenger journey planner. Transfer rule types 4 and 5 (in-seat semantics) are not enforced. GTFS-Realtime trip updates are polled through server-configured HTTPS feeds and can adjust matching trip/stop delay values or cancel trips when the feed timestamp is fresh; absolute stop-time replacement, added trips, skipped stops, trip modifications and stale-feed interpolation are not used by the solver. Vehicle positions and alerts are displayed as normalized feed data but do not change route choice. OSM stop diagnostics report straight-line snaps to pedestrian-eligible street nodes, not a connected pathway/entrance graph, nearby-stop footpaths or full first/last-mile walking itineraries. There is no walking transfer graph, fare calculation, capacity/crowding model, or complete agency-time-zone/daylight-saving conversion. Multiple agency time zones and daylight-saving transitions are not modelled as distinct time-zone computations. A journey result is therefore the earliest arrival under the imported scheduled connection table and selected transfer buffer, not a promise of actual service.

Each import records the filename, optional provider URL and licence text, import timestamp, SHA-256 archive fingerprint (where Web Crypto is available), counts, and import warnings. An exported itinerary report carries this provenance and the exact service date, departure request, transfer buffer, stop identifiers and result. The feed is included in saved IndexedDB workspaces and portable `.nexus.json` packages. The package exporter and importer enforce a 100 MB package-size ceiling; a large feed may be retained locally but may exceed the portable export limit. When a saved project is reopened, the in-memory timetable worker is rehydrated from the saved feed.

The implementation follows the official GTFS Schedule reference at https://gtfs.org/documentation/schedule/reference/ and should be tested against current agency feeds before research use. The published reference defines service times beyond 24:00 and service calendars/date exceptions; NEXUS explicitly documents the supported subset and exclusions.


## Environmental observations versus morphology proxies

The existing spatial environment layer remains a comparative OSM morphology proxy generated from street hierarchy, buildings, mapped green features and amenity proximity. It is not measured heat, canopy, pollutant concentration or runoff. The optional Open-Meteo adapter retrieves modelled current 2 m temperature/apparent temperature and CAMS air-quality products at the study-area centre. Those products are provider grid-cell model values, not local regulatory station or street-canyon measurements. Independent canopy, land-surface-temperature and sensor point records can be imported as environmental CSV observations with explicit `basis` values (`instrument-observed`, `satellite-derived`, `modelled` or `reanalysis`), source, URL, licence, units, WGS84 coordinates and timestamp. The panel reports imported values separately and does not replace the existing morphology scores.

## Spatial backend and benchmark methods

The optional PostGIS backend stores versioned geometry, source metadata and a durable spatial job queue. Geometry-summary jobs run with PostGIS validity repair and geography-based area/perimeter operations. The current database integration is an opt-in service foundation; no DB credentials, migration or scheduler are configured by the checked-in client deployment. City benchmark metrics use matched independent records and calculate MAE, RMSE, signed bias, median absolute error and seeded percentile bootstrap intervals. The confidence intervals reflect resampling within the provided observations and do not remove measurement error, sampling bias or cross-city definition differences. Provenance manifests use canonical JSON and SHA-256 to bind the model version, software revision, dataset fingerprint, seed, settings and cited source records.


## Municipal tree inventory integration

For Toronto study envelopes only, the municipal inventory adapter reports counts from the City's treed-area polygon and physical tree-point layers. These are feature counts within a rectangular bounding envelope, not a clipped tree-canopy area fraction. The point layer represents aerial/LiDAR-derived inventory features and may omit trees in shadowed areas or near tall buildings. It is kept separate from satellite-derived canopy percentage and from the OSM morphology proxy. See DATA_INGESTION.md for source references and metadata requirements.
