# NEXUS real-network research protocol

## Purpose

This protocol defines the geographically grounded experiment in the NEXUS research workbench. It is deliberately separate from the synthetic Meridian world. Meridian remains useful for rapid, controlled demonstrations; the network experiment uses an imported OpenStreetMap extract to create trip origins, destinations and routes on actual mapped street geometry.

## Inputs and reproducibility

A study consumes:
- The imported OSM extract, including its directed street nodes and edges.
- A positive integer base seed.
- A replicate count (4–32).
- A traveller population size (8–96 per replicate).

The report stores the study-area label, OSM load time, bounding box, network counts, a fingerprint of the directed nodes and edges, settings, methodology, per-replicate scenario metrics, paired deltas, and sensitivity outputs. The fingerprint identifies the routing graph used by the experiment; it does not replace archiving the associated GeoJSON extract. OpenStreetMap data can change after an import.

## Spatial population and route assignment

Each replicate generates a deterministic heterogeneous population using NEXUS traveller profiles. Each traveller receives an origin and destination selected uniformly from the imported routable street nodes. This is not weighted by census population, housing, employment, amenities, or observed trip demand. The origin is assigned to one of four geographic quadrants relative to the study-area centre.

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

Replicate standard deviations describe variation across deterministic synthetic populations. Counterfactual differences are paired by replicate; the report gives an approximate normal 95% interval for the mean paired difference. These summaries quantify uncertainty within this particular model design. They do not quantify uncertainty about real city outcomes and do not establish policy causality.

## Assumed speeds and critical limitations

The baseline assumed speeds are 4.5 km/h walking, 20 km/h transit and 28 km/h private vehicle. The transit mode uses the motor-accessible street graph and a fixed speed assumption. NEXUS does not currently import GTFS routes, stops, headways, timetables or observed transit travel times. No real GPS traces, traffic counts, household travel surveys, observed speeds, sensor records or municipal outcome measurements are used.

Behavioural coefficients are design assumptions, not empirically estimated elasticities. The experiment should therefore be used to explore how the stated assumptions shape network-level comparisons, not to predict which real-world policy will work.

## Research artifacts

The JSON export is the canonical machine-readable record and contains scenario summaries, replicate-level metric values, paired counterfactual deltas, sensitivity sweeps and methodology. The Markdown export is a human-readable summary. The CSV export contains scenario-level means and sample standard deviations. Export the associated GeoJSON extract alongside the report when archiving a study.
