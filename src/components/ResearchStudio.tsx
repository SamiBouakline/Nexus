import { useEffect, useMemo, useState } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import { Activity, ArrowDownToLine, BookmarkPlus, Building2, CloudDownload, Database, Footprints, Leaf, MapPinned, Play, Route, Save, Trash2, Trees, Users, X } from 'lucide-react';
import type { CityState, ScenarioResult } from '../simulation/types';
import { analyzeEnvironment } from '../geography/environment-model';
import { buildSpatialEnvironment } from '../geography/spatial-environment';
import type { SpatialEnvironmentView, SpatialLayerId } from '../geography/spatial-environment';
import { fetchCityDataset, nearestStreetNode, representativePoint, shortestStreetRoute } from '../geography/openstreetmap';
import type { GeoDataset, RouteMode } from '../geography/openstreetmap';
import type { TransitFeed } from '../geography/gtfs';
import type { EnvironmentalSourceProvenance } from '../research/provenance';
import { ACCESSIBILITY_CATEGORIES } from '../geography/accessibility';
import { AMENITY_CATEGORIES, AMENITY_STYLE, auditMapDataQuality, classifyAmenity } from '../geography/amenity-taxonomy';
import type { AmenityCategory } from '../geography/amenity-taxonomy';
import type { AccessibilityAnalysis, ServiceCategory } from '../geography/accessibility';
import { deleteProject, listProjects, saveProject } from '../workspace/projects';
import { createWorkspacePackage, readWorkspacePackage } from '../workspace/package';
import type { WorkspaceProject } from '../workspace/projects';
import { NetworkResearchLab } from './NetworkResearchLab';
import { ValidationLaboratory } from './ValidationLaboratory';
import { TransitResearchLab } from './TransitResearchLab';
import { EnvironmentalObservatory } from './EnvironmentalObservatory';
import { ResearchBenchmarkSuite } from './ResearchBenchmarkSuite';
import { RealtimeTransitMonitor } from './RealtimeTransitMonitor';
import { ResearchReproducibility } from './ResearchReproducibility';

interface Props { state: CityState; onRestoreState: (state: CityState) => void; }

function downloadFile(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = name;
  document.body.appendChild(anchor); anchor.click(); anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1200);
}

function MetricTile({ label, value, suffix = '', icon }: { label: string; value: number; suffix?: string; icon: ReactNode }) {
  return <div className="research-metric"><span className="research-metric-icon">{icon}</span><span className="research-metric-label">{label}</span><strong>{value.toFixed(1)}<small>{suffix}</small></strong></div>;
}



type MapLayer = 'streets' | 'accessibility' | SpatialLayerId;

const SPATIAL_LAYER_OPTIONS: { id: MapLayer; label: string; description: string; favorable: boolean }[] = [
  { id: 'streets', label: 'STREETS', description: 'Mapped urban fabric', favorable: true },
  { id: 'accessibility', label: 'ACCESS', description: 'Network walking access to mapped services', favorable: true },
  { id: 'heat', label: 'HEAT', description: 'Relative heat-exposure index', favorable: false },
  { id: 'noise', label: 'NOISE', description: 'Relative street-noise index', favorable: false },
  { id: 'walkability', label: 'WALK', description: 'Street-level walkability index', favorable: true },
  { id: 'canopy', label: 'CANOPY', description: 'Green proximity / canopy-support proxy', favorable: true },
  { id: 'air', label: 'AIR', description: 'Relative air-quality proxy', favorable: true },
  { id: 'runoff', label: 'RUNOFF', description: 'Relative runoff-pressure index', favorable: false },
];

function spatialColor(score: number, favorable: boolean) {
  const value = favorable ? score : 100 - score;
  if (value >= 68) return '#85b49a';
  if (value >= 38) return '#d0b978';
  return '#d47a5d';
}

function CityMap({
  dataset, state, onRouteChange, route, layer, view, amenityFilters, selectedAmenity, onSelectAmenity,
  zoom, focus, onZoomIn, accessibility, accessibilityCategory,
}: {
  dataset: GeoDataset;
  state: CityState;
  onRouteChange: (lat: number, lon: number) => void;
  route: string[];
  layer: MapLayer;
  view: SpatialEnvironmentView;
  amenityFilters: AmenityCategory[];
  selectedAmenity: GeoDataset['features'][number] | null;
  onSelectAmenity: (feature: GeoDataset['features'][number]) => void;
  zoom: number;
  focus: { lat: number; lon: number };
  onZoomIn: (lat: number, lon: number) => void;
  accessibility: AccessibilityAnalysis | null;
  accessibilityCategory: ServiceCategory;
}) {
  const project = useMemo(() => {
    const bounds = dataset.bounds;
    return {
      x: (lon: number) => 400 + ((lon - focus.lon) / (bounds.east - bounds.west)) * 744 * zoom,
      y: (lat: number) => 250 - ((lat - focus.lat) / (bounds.north - bounds.south)) * 444 * zoom,
    };
  }, [dataset.bounds, focus, zoom]);
  const nodeMap = useMemo(() => new Map(dataset.nodes.map((node) => [node.id, node])), [dataset]);
  const spatial = useMemo(
    () => buildSpatialEnvironment(dataset, state),
    [dataset, state.interventions, state.metrics.carShare],
  );
  const routePoints = route.map((id) => nodeMap.get(id)).filter((node): node is NonNullable<typeof node> => Boolean(node));
  const roadFeatures = dataset.features.filter((feature) => feature.kind === 'road').slice(0, 2200);
  const polygons = dataset.features.filter((feature) =>
    (feature.kind === 'green' || feature.kind === 'building') && feature.coordinates.length > 2,
  ).slice(0, 700);
  const layerMeta = SPATIAL_LAYER_OPTIONS.find((option) => option.id === layer);
  const amenities = useMemo(() => {
    const cellSize = Math.max(8, 27 - (zoom - 1) * 4.2);
    const buckets = new Map<string, {
      features: GeoDataset['features'];
      x: number;
      y: number;
      lat: number;
      lon: number;
      counts: Partial<Record<AmenityCategory, number>>;
    }>();
    for (const feature of dataset.features) {
      if (feature.kind !== 'amenity' || !amenityFilters.includes(classifyAmenity(feature.tags))) continue;
      const point = representativePoint(feature);
      if (!point) continue;
      const { lon, lat } = point;
      const x = project.x(lon);
      const y = project.y(lat);
      if (x < -cellSize || x > 800 + cellSize || y < -cellSize || y > 500 + cellSize) continue;
      const key = Math.floor(x / cellSize) + ':' + Math.floor(y / cellSize);
      const bucket = buckets.get(key) ?? {
        features: [], x: 0, y: 0, lat: 0, lon: 0, counts: {},
      };
      bucket.features.push(feature);
      bucket.x += x; bucket.y += y; bucket.lat += lat; bucket.lon += lon;
      const category = classifyAmenity(feature.tags);
      bucket.counts[category] = (bucket.counts[category] ?? 0) + 1;
      buckets.set(key, bucket);
    }
    return [...buckets.values()].map((bucket) => ({
      ...bucket,
      x: bucket.x / bucket.features.length,
      y: bucket.y / bucket.features.length,
      lat: bucket.lat / bucket.features.length,
      lon: bucket.lon / bucket.features.length,
      dominant: (Object.entries(bucket.counts).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))[0]?.[0] ?? 'other') as AmenityCategory,
      distribution: Object.entries(bucket.counts).filter((entry): entry is [AmenityCategory, number] => typeof entry[1] === 'number'),
    }));
  }, [dataset, amenityFilters, project, zoom]);
  const selectPoint = (event: MouseEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const px = ((event.clientX - rect.left) / rect.width) * 800;
    const py = ((event.clientY - rect.top) / rect.height) * 500;
    onRouteChange(
      focus.lat - ((py - 250) / (444 * zoom)) * (dataset.bounds.north - dataset.bounds.south),
      focus.lon + ((px - 400) / (744 * zoom)) * (dataset.bounds.east - dataset.bounds.west),
    );
  };
  const accessColor = (distanceM: number | null) => {
    if (distanceM === null) return '#758278';
    const minutes = distanceM / 1000 / (accessibility?.walkingSpeedKph ?? 4.8) * 60;
    if (minutes <= 5) return '#82c6a1';
    if (minutes <= 10) return '#e2c477';
    if (minutes <= 15) return '#dd9870';
    return '#ba705f';
  };

  return <svg
    className="osm-map"
    viewBox="0 0 800 500"
    role="group"
    aria-label={'OpenStreetMap geometry and ' + (layerMeta?.description ?? 'street fabric') + ' for ' + dataset.place}
    onClick={selectPoint}
  >
    <defs>
      <pattern id="osm-grid" width="38" height="38" patternUnits="userSpaceOnUse">
        <path d="M 38 0 L 0 0 0 38" fill="none" stroke="rgba(198,217,189,.045)" strokeWidth="1" />
      </pattern>
      <clipPath id="osm-viewport"><rect width="800" height="500" /></clipPath>
    </defs>
    <rect width="800" height="500" fill="#101a16" />
    <rect width="800" height="500" fill="url(#osm-grid)" />
    <g clipPath="url(#osm-viewport)">
      {polygons.map((feature) => <polygon
        key={feature.id}
        points={feature.coordinates.map(([lon, lat]) => project.x(lon) + ',' + project.y(lat)).join(' ')}
        fill={feature.kind === 'green' ? 'rgba(125,178,113,.30)' : 'rgba(152,169,153,.13)'}
        stroke={feature.kind === 'green' ? 'rgba(177,219,134,.55)' : 'rgba(200,216,200,.18)'}
        strokeWidth=".8"
      />)}
      {roadFeatures.map((feature) => {
        const highway = feature.tags.highway ?? '';
        const major = ['motorway', 'trunk', 'primary', 'secondary'].includes(highway);
        const reading = spatial.get(feature.id);
        const score = layer === 'streets' || layer === 'accessibility' || !reading
          ? null
          : reading[view][layer];
        const stroke = score === null
          ? (major ? '#d6d2ad' : '#85978b')
          : spatialColor(score, layerMeta?.favorable ?? true);
        const targeted = layer !== 'accessibility' && view === 'scenario' && state.interventions.length > 0 &&
          (reading?.interventionStrength ?? 0) >= 0.4;
        const coordinates = feature.coordinates.map(([lon, lat]) => project.x(lon) + ',' + project.y(lat)).join(' ');
        return <g key={feature.id}>
          <polyline
            points={coordinates}
            fill="none"
            stroke={stroke}
            strokeOpacity={score === null ? (major ? '.82' : '.48') : '.95'}
            strokeWidth={major ? 2.7 : 1.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {targeted && <polyline
            points={coordinates}
            fill="none"
            stroke="#f1d7a7"
            strokeOpacity=".88"
            strokeWidth={major ? 4.3 : 3}
            strokeDasharray="4 5"
            strokeLinecap="round"
            strokeLinejoin="round"
            pointerEvents="none"
          />}
        </g>;
      })}
      {layer === 'accessibility' && accessibility?.samples.map((sample) => {
        const distance = sample.distancesM[accessibilityCategory];
        const minutes = distance === null ? null : distance / 1000 / accessibility.walkingSpeedKph * 60;
        const x = project.x(sample.lon);
        const y = project.y(sample.lat);
        if (x < -15 || x > 815 || y < -15 || y > 515) return null;
        return <g key={sample.id} pointerEvents="none">
          <rect x={x - 8} y={y - 8} width="16" height="16" rx="2" fill={accessColor(distance)} fillOpacity=".72" stroke="#101a16" strokeOpacity=".48" strokeWidth=".7" />
          <title>{minutes === null ? 'No connected mapped walking route to a mapped facility' : minutes.toFixed(1) + ' min estimated walking distance to nearest ' + accessibilityCategory}</title>
        </g>;
      })}
      {amenities.map((cluster, index) => {
        const [dominantStyle] = [AMENITY_STYLE[cluster.dominant]];
        if (cluster.features.length > 1) {
          let offset = -12;
          const total = cluster.features.length;
          const segments = cluster.distribution.map(([category, count]) => {
            const width = 24 * count / total;
            const segment = { category, x: cluster.x + offset, width };
            offset += width;
            return segment;
          });
          return <g key={'cluster-' + index} transform={'translate(' + cluster.x + ' ' + cluster.y + ')'}
            role="button" tabIndex={0} aria-label={total + ' clustered mapped places. Zoom to inspect.'}
            onClick={(event) => { event.stopPropagation(); onZoomIn(cluster.lat, cluster.lon); }}
            onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); onZoomIn(cluster.lat, cluster.lon); } }}
            style={{ cursor: 'zoom-in' }}>
            <circle r="13" fill="#15231b" stroke={dominantStyle.color} strokeWidth="2" />
            <text y="3.5" textAnchor="middle" fontSize="10" fontWeight="800" fill={dominantStyle.color} pointerEvents="none">{dominantStyle.glyph}</text>
            {segments.map((segment) => <rect key={segment.category} x={segment.x - cluster.x} y="15" width={Math.max(1, segment.width)} height="3" fill={AMENITY_STYLE[segment.category].color} pointerEvents="none" />)}
            <title>{total} mapped places · {cluster.distribution.map(([category, count]) => AMENITY_STYLE[category].label + ': ' + count).join(' · ')}. Select to zoom in.</title>
          </g>;
        }
        const feature = cluster.features[0];
        const category = classifyAmenity(feature.tags);
        const style = AMENITY_STYLE[category];
        const selected = selectedAmenity?.id === feature.id;
        return <g key={feature.id} transform={'translate(' + cluster.x + ' ' + cluster.y + ')'}
          role="button" tabIndex={0} aria-label={(feature.name || feature.tags.amenity || feature.tags.shop || 'Unnamed place') + ', ' + style.label}
          onClick={(event) => { event.stopPropagation(); onSelectAmenity(feature); }}
          onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); onSelectAmenity(feature); } }}
          style={{ cursor: 'pointer' }}>
          <circle r={selected ? 9 : 6.2} fill="#101a16" stroke={style.color} strokeWidth={selected ? 2.6 : 1.5} />
          <text y="2.7" textAnchor="middle" fontSize="7.5" fontWeight="800" fill={style.color} pointerEvents="none">{style.glyph}</text>
          <title>{feature.name || 'Unnamed place'} · {style.label} · {feature.tags.amenity || feature.tags.shop || feature.tags.healthcare || feature.tags.public_transport || feature.tags.leisure || 'mapped feature'}</title>
        </g>;
      })}
      {selectedAmenity && (() => {
        const point = representativePoint(selectedAmenity);
        if (!point) return null;
        const { lon, lat } = point;
        const style = AMENITY_STYLE[classifyAmenity(selectedAmenity.tags)];
        const sx = project.x(lon);
        const sy = project.y(lat);
        if (sx < -20 || sx > 820 || sy < -20 || sy > 520) return null;
        const x = Math.min(680, Math.max(120, sx));
        const y = Math.min(475, Math.max(60, sy - 22));
        return <g pointerEvents="none">
          <rect x={x - 112} y={y - 37} width="224" height="31" rx="4" fill="#f1eadb" stroke={style.color} strokeWidth="1.5" />
          <text x={x} y={y - 25} textAnchor="middle" fontSize="9" fontWeight="700" fill="#25352c">{(selectedAmenity.name || 'Unnamed place').slice(0, 34)}</text>
          <text x={x} y={y - 13} textAnchor="middle" fontSize="7.5" fill="#58675c">{style.label.toUpperCase()} · {(selectedAmenity.tags.amenity || selectedAmenity.tags.shop || selectedAmenity.tags.healthcare || selectedAmenity.tags.public_transport || selectedAmenity.tags.leisure || 'OSM').replace(/_/g, ' ').toUpperCase()}</text>
        </g>;
      })()}
      {routePoints.length > 1 && <polyline
        points={routePoints.map((node) => project.x(node.lon) + ',' + project.y(node.lat)).join(' ')}
        fill="none" stroke="#d5ef79" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" strokeOpacity=".92"
      />}
      {routePoints.length > 1 && <>
        <circle cx={project.x(routePoints[0].lon)} cy={project.y(routePoints[0].lat)} r="7" fill="#85d5b6" stroke="#101a16" strokeWidth="3" />
        <circle cx={project.x(routePoints[routePoints.length - 1].lon)} cy={project.y(routePoints[routePoints.length - 1].lat)} r="7" fill="#ff9b73" stroke="#101a16" strokeWidth="3" />
      </>}
    </g>
    <text x="18" y="24" fill="#a6b59f" fontSize="10" letterSpacing="1.5">
      {layer === 'accessibility' ? 'WALKING ACCESS · AREA-GRID ANALYSIS' : layer === 'streets' ? 'OPENSTREETMAP · GEOMETRY VIEW' : 'SPATIAL SCENARIO · ' + layer.toUpperCase() + ' INDEX'}
    </text>
    <text x="782" y="484" textAnchor="end" fill="#899a8c" fontSize="9">
      {zoom.toFixed(1)}× · CLICK MAP TO SET ROUTE ENDPOINTS
    </text>
  </svg>;
}
export function ResearchStudio({ state, onRestoreState }: Props) {
  const [placeQuery, setPlaceQuery] = useState('Toronto, Canada');
  const [dataset, setDataset] = useState<GeoDataset | null>(null);
  const [transitFeed, setTransitFeed] = useState<TransitFeed | null>(null);
  const [environmentalSources, setEnvironmentalSources] = useState<EnvironmentalSourceProvenance[]>([]);
  const dataQuality = useMemo(() => dataset ? auditMapDataQuality(dataset) : null, [dataset]);
  const [loadingMap, setLoadingMap] = useState(false);
  const [mapProgress, setMapProgress] = useState('');
  const [spatialLayer, setSpatialLayer] = useState<MapLayer>('streets');
  const [spatialView, setSpatialView] = useState<SpatialEnvironmentView>('scenario');
  const [amenityFilters, setAmenityFilters] = useState<AmenityCategory[]>(AMENITY_CATEGORIES.slice());
  const [selectedAmenity, setSelectedAmenity] = useState<GeoDataset['features'][number] | null>(null);
  const [mapZoom, setMapZoom] = useState(1);
  const [mapFocus, setMapFocus] = useState<{ lat: number; lon: number } | null>(null);
  const [accessibilityCategory, setAccessibilityCategory] = useState<ServiceCategory>('healthcare');
  const [accessibilityAnalysis, setAccessibilityAnalysis] = useState<AccessibilityAnalysis | null>(null);
  const [accessibilityBusy, setAccessibilityBusy] = useState(false);
  const [accessibilityError, setAccessibilityError] = useState('');
  const [mapError, setMapError] = useState('');
  const [origin, setOrigin] = useState<string | null>(null);
  const [destination, setDestination] = useState<string | null>(null);
  const [routeMode, setRouteMode] = useState<RouteMode>('balanced');
  const [projectName, setProjectName] = useState('Meridian research');
  const [projects, setProjects] = useState<WorkspaceProject[]>([]);
  const [selectedProject, setSelectedProject] = useState('');
  const [storageError, setStorageError] = useState('');
  const [notice, setNotice] = useState('');
  const [replicates, setReplicates] = useState(16);
  const [horizon, setHorizon] = useState(360);
  const [experimentState, setExperimentState] = useState<'idle' | 'running' | 'error'>('idle');
  const [experimentError, setExperimentError] = useState('');
  const [experimentResults, setExperimentResults] = useState<ScenarioResult[] | null>(null);

  useEffect(() => {
    let alive = true;
    listProjects().then((items) => { if (alive) setProjects(items); }).catch((error: unknown) => {
      if (alive) setStorageError(error instanceof Error ? error.message : 'Local project storage is unavailable.');
    });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!dataset) {
      setAccessibilityAnalysis(null);
      setAccessibilityBusy(false);
      setAccessibilityError('');
      return;
    }
    let alive = true;
    const worker = new Worker(new URL('../workers/accessibility.worker.ts', import.meta.url), { type: 'module' });
    setAccessibilityAnalysis(null);
    setAccessibilityBusy(true);
    setAccessibilityError('');
    worker.onmessage = (event: MessageEvent<{ type: string; analysis?: AccessibilityAnalysis; message?: string }>) => {
      if (!alive) return;
      setAccessibilityBusy(false);
      if (event.data.type === 'success' && event.data.analysis) setAccessibilityAnalysis(event.data.analysis);
      else setAccessibilityError(event.data.message ?? 'The accessibility analysis did not return a result.');
      worker.terminate();
    };
    worker.onerror = () => {
      if (!alive) return;
      setAccessibilityBusy(false);
      setAccessibilityError('The accessibility worker stopped unexpectedly. Try importing a smaller area.');
      worker.terminate();
    };
    worker.postMessage({ type: 'analyze-accessibility', dataset });
    return () => { alive = false; worker.terminate(); };
  }, [dataset]);

  const route = useMemo(() => dataset && origin && destination ? shortestStreetRoute(dataset, origin, destination, routeMode) : [], [dataset, origin, destination, routeMode]);
  const routeDistance = useMemo(() => {
    if (!dataset || route.length < 2) return 0;
    const edges = new Map<string, number>();
    dataset.edges.forEach((edge) => edges.set(edge.from + '>' + edge.to, edge.distanceM));
    return route.slice(0, -1).reduce((sum, id, index) => {
      const next = route[index + 1];
      return sum + (edges.get(id + '>' + next) ?? (routeMode === 'walk' ? edges.get(next + '>' + id) : undefined) ?? 0);
    }, 0);
  }, [dataset, route, routeMode]);
  const environment = useMemo(() => dataset ? analyzeEnvironment(dataset, state) : null, [dataset, state.interventions, state.metrics.carShare]);

  const loadMap = async () => {
    setLoadingMap(true); setMapError(''); setNotice('');
    setMapProgress('Preparing the map request…');
    try {
      const loaded = await fetchCityDataset(placeQuery, setMapProgress);
      setDataset(loaded);
      setOrigin(null); setDestination(null); setSelectedAmenity(null); setMapZoom(1); setMapFocus(null);
      setNotice('Imported ' + loaded.stats.roads + ' road ways, ' +
        loaded.stats.networkNodes.toLocaleString() + ' network nodes and ' +
        loaded.stats.greenSpaces + ' green areas from OpenStreetMap.');
    } catch (error) {
      setMapError(error instanceof Error ? error.message : 'Could not load geographic data.');
      setMapProgress('');
    } finally {
      setLoadingMap(false);
    }
  };

  const chooseRoutePoint = (lat: number, lon: number) => {
    if (!dataset) return;
    const nearest = nearestStreetNode(dataset, lat, lon);
    if (!nearest) return;
    if (!origin || destination) { setOrigin(nearest.id); setDestination(null); }
    else setDestination(nearest.id);
  };

  const saveCurrentProject = async () => {
    const name = projectName.trim();
    if (!name) { setStorageError('Give this project a name before saving.'); return; }
    setStorageError('');
    try {
      const existing = projects.find((project) => project.name.toLowerCase() === name.toLowerCase());
      const project: WorkspaceProject = {
        id: existing?.id ?? (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : 'project-' + Date.now()),
        name, updatedAt: new Date().toISOString(), state, dataset, experiments: experimentResults, transitFeed,
      };
      await saveProject(project);
      const items = await listProjects();
      setProjects(items); setSelectedProject(project.id); setNotice('Workspace saved locally on this browser.');
    } catch (error) { setStorageError(error instanceof Error ? error.message : 'Could not save this project.'); }
  };

  const loadProject = () => {
    const project = projects.find((item) => item.id === selectedProject);
    if (!project) return;
    onRestoreState(project.state); setDataset(project.dataset); setExperimentResults(project.experiments); setTransitFeed(project.transitFeed ?? null);
    setOrigin(null); setDestination(null); setSelectedAmenity(null); setMapZoom(1); setMapFocus(null); setProjectName(project.name);
    setNotice('Restored "' + project.name + '" from this browser.');
  };

  const removeProject = async () => {
    if (!selectedProject) return;
    try {
      await deleteProject(selectedProject); setProjects(await listProjects()); setSelectedProject('');
      setNotice('Saved workspace deleted from this browser.');
    } catch (error) { setStorageError(error instanceof Error ? error.message : 'Could not delete this project.'); }
  };

  const exportWorkspace = async () => {
    try {
      const name = projectName.trim() || 'NEXUS research';
      const project: WorkspaceProject = {
        id: 'export-' + (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : Date.now()),
        name,
        updatedAt: new Date().toISOString(),
        state,
        dataset,
        experiments: experimentResults,
        transitFeed,
      };
      const content = await createWorkspacePackage(project);
      downloadFile(name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.nexus.json', content, 'application/json');
      setNotice('Portable workspace package exported with a SHA-256 integrity checksum.');
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : 'Could not export this workspace.');
    }
  };

  const importWorkspace = async (file?: File) => {
    if (!file) return;
    setStorageError('');
    try {
      const project = await readWorkspacePackage(await file.text());
      const importedName = project.name.endsWith('(imported)') ? project.name : project.name + ' (imported)';
      const imported: WorkspaceProject = {
        ...project,
        id: 'import-' + (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : Date.now()),
        name: importedName,
        updatedAt: new Date().toISOString(),
      };
      await saveProject(imported);
      const items = await listProjects();
      setProjects(items);
      setSelectedProject(imported.id);
      setProjectName(imported.name);
      onRestoreState(imported.state);
      setDataset(imported.dataset);
      setExperimentResults(imported.experiments);
       setTransitFeed(imported.transitFeed ?? null);
      setOrigin(null); setDestination(null); setSelectedAmenity(null); setMapZoom(1); setMapFocus(null);
      setNotice('Imported and restored "' + imported.name + '". The original saved workspace was not overwritten.');
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : 'Could not import this workspace package.');
    }
  };

  const runExperiments = () => {
    setExperimentState('running'); setExperimentError('');
    const worker = new Worker(new URL('../workers/experiment.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<{ type: string; results?: ScenarioResult[]; message?: string }>) => {
      worker.terminate();
      if (event.data.type === 'success' && event.data.results) { setExperimentResults(event.data.results); setExperimentState('idle'); }
      else { setExperimentError(event.data.message ?? 'Experiment failed.'); setExperimentState('error'); }
    };
    worker.onerror = () => { worker.terminate(); setExperimentError('The experiment worker stopped unexpectedly.'); setExperimentState('error'); };
    worker.postMessage({ type: 'run', replicates, steps: horizon, baseSeed: 20261227 });
  };

  const exportGeoJson = () => {
    if (!dataset) return;
    const collection = {
      type: 'FeatureCollection',
      name: dataset.place,
      source: 'OpenStreetMap',
      provider: dataset.source ?? 'not recorded',
      dataQuality: dataQuality,
      metadata: {
        schema: 'nexus-geography/1.1',
        provider: dataset.source ?? 'not recorded',
        importedAt: dataset.loadedAt,
        bounds: [dataset.bounds.west, dataset.bounds.south, dataset.bounds.east, dataset.bounds.north],
        featureCounts: dataset.stats,
        caveats: ['Imported geometry reflects the queried OpenStreetMap extract, not a complete inventory.', 'Import time is not an OSM object edit timestamp.', 'Pedestrian screening is rule-based and cannot guarantee access at gates, entrances or crossings.'],
      },
      attribution: '© OpenStreetMap contributors (ODbL).',
      generatedAt: new Date().toISOString(),
      datasetImportedAt: dataset.loadedAt,
      bbox: [dataset.bounds.west, dataset.bounds.south, dataset.bounds.east, dataset.bounds.north],
      features: dataset.features.map((feature) => {
        const coordinates = feature.coordinates;
        const first = coordinates[0];
        const last = coordinates[coordinates.length - 1];
        const closedRing = coordinates.length >= 4 && Boolean(first && last) &&
          Math.abs(first[0] - last[0]) < 1e-8 && Math.abs(first[1] - last[1]) < 1e-8;
        const geometry = coordinates.length === 1
          ? { type: 'Point', coordinates: coordinates[0] }
          : closedRing
            ? { type: 'Polygon', coordinates: [coordinates] }
            : { type: 'LineString', coordinates };
        return {
          type: 'Feature', id: feature.id,
          properties: { kind: feature.kind, name: feature.name, ...feature.tags },
          geometry,
        };
      }),
    };
    downloadFile('nexus-' + dataset.place.replace(/[^a-z0-9]+/gi, '-').toLowerCase() + '.geojson', JSON.stringify(collection, null, 2), 'application/geo+json');
  };

  const exportAccessibilityJson = () => {
    if (!accessibilityAnalysis) return;
    const slug = accessibilityAnalysis.place.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
    downloadFile('nexus-accessibility-' + slug + '.json', JSON.stringify(accessibilityAnalysis, null, 2), 'application/json');
  };

  const exportAccessibilityCsv = () => {
    if (!accessibilityAnalysis) return;
    const csvCell = (value: string | number) => '"' + String(value).replace(/"/g, '""') + '"';
    const columns = ['sample_id', 'latitude', 'longitude', 'network_node_id', 'origin_snap_distance_m', 'service_category', 'network_distance_to_nearest_mapped_facility_m', 'estimated_walk_minutes'];
    const rows = accessibilityAnalysis.samples.flatMap((sample) => ACCESSIBILITY_CATEGORIES.map((category) => {
      const distance = sample.distancesM[category.id];
      const minutes = distance === null ? '' : (distance / 1000 / accessibilityAnalysis.walkingSpeedKph * 60).toFixed(2);
      return [
        sample.id, sample.lat.toFixed(6), sample.lon.toFixed(6), sample.nodeId ?? '',
        sample.snapDistanceM === null ? '' : sample.snapDistanceM.toFixed(1), category.id,
        distance === null ? '' : distance.toFixed(1), minutes,
      ].map(csvCell).join(',');
    }));
    const slug = accessibilityAnalysis.place.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
    downloadFile('nexus-accessibility-' + slug + '.csv', [columns.map(csvCell).join(','), ...rows].join('\n'), 'text/csv;charset=utf-8');
  };

  const exportCsv = () => {
    if (!experimentResults) return;
    const columns = ['scenario', 'replicates', 'traffic_mean', 'traffic_sd', 'commute_mean', 'commute_sd', 'air_quality_mean', 'air_quality_sd', 'livability_mean', 'livability_sd', 'economic_activity_mean', 'economic_activity_sd'];
    const rows = experimentResults.map((item) => [
      '"' + item.scenario.replace(/"/g, '""') + '"', item.replicates ?? replicates,
      item.metrics.traffic, item.uncertainty?.traffic ?? 0, item.metrics.commute, item.uncertainty?.commute ?? 0,
      item.metrics.airQuality, item.uncertainty?.airQuality ?? 0, item.metrics.livability, item.uncertainty?.livability ?? 0,
      item.metrics.economicActivity, item.uncertainty?.economicActivity ?? 0,
    ].join(','));
    downloadFile('nexus-scenario-experiment.csv', [columns.join(','), ...rows].join('\n'), 'text/csv;charset=utf-8');
  };

  return <section className="research-studio">
    <div className="research-heading">
      <div><span className="research-kicker">NEXUS / RESEARCH WORKBENCH</span><h2>From a schematic city to <em>real urban fabric.</em></h2><p>Bring in public street geometry, inspect local environmental proxies, test behavioural differences, and keep research sessions as reusable workspaces.</p></div>
      <span className="research-version"><Database size={13} /> DATA / MODEL / EXPERIMENTS</span>
    </div>
    <div className="research-grid">
      <section className="panel research-panel geo-panel">
        <div className="research-panel-head"><span className="research-head-icon"><MapPinned size={17} /></span><span><b>01 / Geographic ingestion</b><small>OPENSTREETMAP · ON-DEMAND EXTRACT</small></span><span className="research-source-tag">OSM</span></div>
        <div className="geo-search-row"><label className="sr-only" htmlFor="nexus-place">City or neighbourhood</label><input id="nexus-place" value={placeQuery} onChange={(event) => setPlaceQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void loadMap(); }} placeholder="City or neighbourhood" /><button onClick={() => void loadMap()} disabled={loadingMap || placeQuery.trim().length < 2}>{loadingMap ? 'Importing…' : 'Load map'}</button></div>
        {loadingMap && <div className="map-import-progress" role="status" aria-live="polite"><span className="map-import-pulse" /><div><b>GEOGRAPHIC IMPORT</b><small>{mapProgress || 'Connecting to the data gateway…'}</small></div></div>}
        {mapError && <div className="map-import-error" role="alert"><p>{mapError}</p><button onClick={() => void loadMap()} disabled={loadingMap}>Retry import</button></div>}
        {notice && <p className="research-notice" role="status">{notice}</p>}
        {dataset ? <>
          <div className="spatial-map-tools">
            <div className="spatial-layer-control"><span>MAP LAYER</span><div role="group" aria-label="Environmental map layer">
              {SPATIAL_LAYER_OPTIONS.map((option) => <button key={option.id} className={spatialLayer === option.id ? 'active' : ''} aria-pressed={spatialLayer === option.id} onClick={() => setSpatialLayer(option.id)}>{option.label}</button>)}
            </div></div>
            {spatialLayer !== "accessibility" && <div className="spatial-view-control" role="group" aria-label="Environmental scenario comparison">
              <button className={spatialView === 'baseline' ? 'active' : ''} aria-pressed={spatialView === 'baseline'} onClick={() => setSpatialView('baseline')}>BASELINE</button>
              <button className={spatialView === 'scenario' ? 'active' : ''} aria-pressed={spatialView === 'scenario'} onClick={() => setSpatialView('scenario')}>POLICY PATH</button>
            </div>}
          </div>
          <div className="amenity-explorer" aria-label="Amenity category filters">
            <div className="amenity-explorer-heading"><span>PLACE CATEGORIES</span><small>{dataQuality?.placeCount.toLocaleString()} MAPPED PLACES</small></div>
            <div className="amenity-filter-list">
              {AMENITY_CATEGORIES.map((category) => {
                const count = dataQuality?.categoryCounts[category] ?? 0;
                const active = amenityFilters.includes(category);
                const style = AMENITY_STYLE[category];
                return <button key={category} type="button" className={active ? 'amenity-filter is-active' : 'amenity-filter'} aria-pressed={active}
                  onClick={() => setAmenityFilters((current) => active ? current.filter((item) => item !== category) : [...current, category])}>
                  <i style={{ '--amenity-color': style.color } as React.CSSProperties}>{style.glyph}</i><span>{style.label}</span><b>{count}</b>
                </button>;
              })}
              <button type="button" className="amenity-filter amenity-filter-all" onClick={() => setAmenityFilters(amenityFilters.length === AMENITY_CATEGORIES.length ? [] : AMENITY_CATEGORIES.slice())}>{amenityFilters.length === 8 ? 'HIDE ALL' : 'SHOW ALL'}</button>
            </div>
            <p>Choose a category to isolate places on the map. Select a marker to inspect its OpenStreetMap tags.</p>
          </div>
          {dataQuality && <section className="map-data-audit" aria-labelledby="map-data-audit-title">
            <div className="map-data-audit-heading">
              <span><b id="map-data-audit-title">DATA QUALITY / PROVENANCE</b><small>CLASSIFICATION AND SOURCE COVERAGE</small></span>
              <span className="map-data-audit-provider">{dataset.source ?? 'PROVIDER NOT RECORDED'}</span>
            </div>
            <div className="map-data-audit-metrics">
              <div><b>{dataQuality.placeCount.toLocaleString()}</b><small>MAPPED PLACES</small></div>
              <div><b>{dataQuality.classificationCoveragePct === null ? '—' : dataQuality.classificationCoveragePct.toFixed(1) + '%'}</b><small>IN DEFINED CATEGORIES</small></div>
              <div><b>{dataQuality.nameCoveragePct === null ? '—' : dataQuality.nameCoveragePct.toFixed(1) + '%'}</b><small>WITH NAME TAG</small></div>
              <div><b>{dataQuality.networkScreeningCoveragePct === null ? '—' : dataQuality.networkScreeningCoveragePct.toFixed(0) + '%'}</b><small>NETWORK LINKS SCREENED</small></div>
            </div>
            <p className="map-data-audit-summary">
              {dataQuality.unclassifiedPlaceCount.toLocaleString()} place objects remain unclassified. Missing name tags do not imply missing places; unknown tags are retained rather than guessed.
            </p>
            <details className="map-data-audit-details">
              <summary>Inspect source, geometry and coverage notes</summary>
              <div>
                <p><b>Provider:</b> {dataset.source ?? 'Not recorded in this saved extract.'} <span>·</span> <b>Source:</b> OpenStreetMap via Overpass API.</p>
                <p><b>Geometry:</b> {dataQuality.pointGeometryCount.toLocaleString()} points, {dataQuality.areaGeometryCount.toLocaleString()} closed areas and {dataQuality.lineGeometryCount.toLocaleString()} line features.</p>
                <p><b>Street graph:</b> {dataQuality.screenedNetworkEdgeCount.toLocaleString()} of {dataQuality.networkEdgeCount.toLocaleString()} directed links contain NEXUS pedestrian-screening metadata; {dataQuality.unscreenedNetworkEdgeCount.toLocaleString()} are legacy or unscreened links.</p>
                {dataQuality.unclassifiedTagCounts.length > 0 && <p><b>Most frequent unclassified primary tags:</b> {dataQuality.unclassifiedTagCounts.map(item => item.key + '=' + item.value + ' (' + item.count + ')').join(' · ')}.</p>}
                <p>Import time records when NEXUS received the response, not the edit time of each OpenStreetMap object. Provider caching and local tag completeness can vary by area.</p>
              </div>
            </details>
          </section>}
          <div className="osm-map-wrap">
            <div className="map-zoom-controls" role="toolbar" aria-label="Map zoom controls">
              <button type="button" aria-label="Zoom in" onClick={() => { setMapFocus((current) => current ?? dataset.center); setMapZoom((current) => Math.min(6, Number((current + 0.5).toFixed(1)))); }} disabled={mapZoom >= 6}>+</button>
              <button type="button" aria-label="Zoom out" onClick={() => { const next = Math.max(1, Number((mapZoom - 0.5).toFixed(1))); setMapZoom(next); if (next === 1) setMapFocus(null); }} disabled={mapZoom <= 1}>−</button>
              <button type="button" aria-label="Reset map view" onClick={() => { setMapZoom(1); setMapFocus(null); }}>RESET</button>
            </div>
            <CityMap dataset={dataset} state={state} onRouteChange={chooseRoutePoint} route={route} layer={spatialLayer} view={spatialView} amenityFilters={amenityFilters} selectedAmenity={selectedAmenity} onSelectAmenity={setSelectedAmenity} zoom={mapZoom} focus={mapFocus ?? dataset.center} onZoomIn={(lat, lon) => { setMapFocus({ lat, lon }); setMapZoom((current) => Math.min(6, Number((current + 0.75).toFixed(2)))); }} accessibility={accessibilityAnalysis} accessibilityCategory={accessibilityCategory} />
          </div>
          {spatialLayer !== 'streets' && <div className="spatial-map-legend">
            <span><b>{SPATIAL_LAYER_OPTIONS.find((option) => option.id === spatialLayer)?.description}</b><small>{spatialLayer === 'accessibility' ? 'ESTIMATED WALKING MINUTES · OSM PEDESTRIAN NETWORK' : spatialView === 'baseline' ? 'NO-NEW-POLICY REFERENCE' : 'ACTIVE POLICY SCENARIO'}{spatialLayer !== 'accessibility' && ' · RELATIVE INDEX, NOT A PHYSICAL UNIT'}</small></span>
            {spatialLayer === 'accessibility' ? <div className="accessibility-map-key"><span><i className="access-5" />≤5 MIN</span><span><i className="access-10" />5–10</span><span><i className="access-15" />10–15</span><span><i className="access-over" />15+</span><span><i className="access-none" />NO ROUTE</span></div> : <div className="spatial-legend-scale"><i /><span>LOW</span><span>MEDIUM</span><span>HIGH</span></div>}
            {spatialLayer !== 'accessibility' && spatialView === 'scenario' && state.interventions.length > 0 && <small className="spatial-target-note">DASHED STREETS = POLICY-RESPONSIVE CANDIDATE CORRIDORS</small>}
          </div>}
          <section className="accessibility-lab" aria-labelledby="accessibility-title">
            <div className="accessibility-heading">
              <span><b id="accessibility-title">02 / SERVICE ACCESSIBILITY</b><small>NETWORK-BASED WALKING CATCHMENTS</small></span>
              <span className={accessibilityBusy ? 'accessibility-status is-running' : accessibilityAnalysis ? 'accessibility-status' : 'accessibility-status is-idle'}>{accessibilityBusy ? 'ANALYSING' : accessibilityAnalysis ? 'READY' : 'STANDBY'}</span>
            </div>
            <p className="accessibility-intro">Measure walking distance along mapped streets and footways to nearby everyday services. Choose a service to inspect its spatial coverage.</p>
            <div className="accessibility-category-list" role="group" aria-label="Service accessibility category">
              {ACCESSIBILITY_CATEGORIES.map((category) => <button key={category.id} type="button" className={accessibilityCategory === category.id ? 'active' : ''} aria-pressed={accessibilityCategory === category.id}
                onClick={() => { setAccessibilityCategory(category.id); setSpatialLayer('accessibility'); }}>
                <i style={{ background: category.color }} /><span>{category.label}</span>
              </button>)}
            </div>
            {accessibilityBusy && <div className="accessibility-computing" role="status"><span />Running multi-source walking-network searches across the area grid…</div>}
            {accessibilityError && <p className="accessibility-error" role="alert">{accessibilityError}</p>}
            {accessibilityAnalysis && (() => {
              const summary = accessibilityAnalysis.summaries[accessibilityCategory];
              const category = ACCESSIBILITY_CATEGORIES.find((item) => item.id === accessibilityCategory)!;
              const formatCoverage = (value: number | null) => value === null ? '—' : value.toFixed(1) + '%';
              return <>
                <div className="accessibility-summary-head">
                  <span><b>{category.label} access</b><small>{category.description}</small></span>
                  <span><b>{summary.networkMatchedFacilities.toLocaleString()}</b><small>NETWORK-MATCHED / {summary.facilityCount.toLocaleString()} OSM OBJECTS</small></span>
                </div>
                {summary.facilityCount === 0 ? <p className="accessibility-no-data">No facilities in this category were present in the imported OSM extract. This is not proof that the service does not exist.</p> : <>
                  <div className="accessibility-metrics">
                    <div><small>WITHIN 5 MIN</small><b>{formatCoverage(summary.coverageWithin5MinPct)}</b></div>
                    <div><small>WITHIN 10 MIN</small><b>{formatCoverage(summary.coverageWithin10MinPct)}</b></div>
                    <div><small>WITHIN 15 MIN</small><b>{formatCoverage(summary.coverageWithin15MinPct)}</b></div>
                    <div><small>MEDIAN WALK</small><b>{summary.medianWalkMinutes === null ? '—' : summary.medianWalkMinutes.toFixed(1) + ' min'}</b></div>
                  </div>
                  <div className="accessibility-coverage-bar" aria-label={'Ten-minute coverage ' + formatCoverage(summary.coverageWithin10MinPct)}>
                    <span style={{ width: (summary.coverageWithin10MinPct ?? 0) + '%', background: category.color }} />
                  </div>
                </>}
                <div className="accessibility-footnote">
                  <span>{summary.gridSamples.toLocaleString()} area-grid cells · {summary.networkMatchedSamples.toLocaleString()} snapped to streets</span>
                  <span>{accessibilityAnalysis.sampleSpacingM} m spacing · {accessibilityAnalysis.walkingSpeedKph.toFixed(1)} km/h assumed</span>
                </div>
                <div className="accessibility-export-actions">
                  <button type="button" onClick={exportAccessibilityCsv}><CloudDownload size={12} /> GRID DATA CSV</button>
                  <button type="button" onClick={exportAccessibilityJson}><ArrowDownToLine size={12} /> FULL REPORT JSON</button>
                </div>
                {accessibilityAnalysis.legacyPedestrianAccessFallback && <p className="accessibility-caveat">This saved extract predates pedestrian-access flags. Older links are treated as two-way pedestrian links unless they are motorways; re-import the area for current access-tag screening.</p>}
              </>;
            })()}
            <p className="accessibility-method-note">Method: Multi-source Dijkstra on the imported OSM street/footway graph. Facility representative points and grid-cell centres connect to their nearest mapped street nodes using straight-line snap offsets; these are approximations, not mapped entrance paths. Coverage is the share of all regular locally projected grid cells within each threshold, not the share of residents or population. Median walk time uses connected cells only. OSM may omit entrances, sidewalks, crossings, gates, barriers, service hours and capacity; results are exploratory indicators, not a complete pedestrian audit.</p>
          </section>
          <div className="geo-stats">
            <span><b>{dataset.stats.roads.toLocaleString()}</b><small>ROAD WAYS</small></span><span><b>{dataset.stats.buildings.toLocaleString()}</b><small>BUILDINGS</small></span>
            <span><b>{dataset.stats.greenSpaces.toLocaleString()}</b><small>GREEN AREAS</small></span><span><b>{dataset.stats.amenities.toLocaleString()}</b><small>AMENITIES</small></span>
          </div>
          <p className="geo-snapshot-note">NEXUS IMPORTED THIS OSM EXTRACT {new Date(dataset.loadedAt).toLocaleString()} · THIS IS THE IMPORT TIME, NOT THE SOURCE EDIT TIMESTAMP; UPSTREAM RESPONSES MAY BE CACHED.</p>
          <div className="route-controls"><label>ROUTE WEIGHTING<select value={routeMode} onChange={(event) => setRouteMode(event.target.value as RouteMode)}><option value="balanced">Balanced shortest path</option><option value="walk">Walking-oriented</option><option value="drive">Driving-oriented</option></select></label><button className="subtle-action" onClick={() => { setOrigin(null); setDestination(null); }}><X size={12} /> Clear route</button></div>
          <div className="route-status"><Route size={14} /><span>{!origin ? 'Select a start point on the map.' : !destination ? 'Start selected. Select a second point.' : route.length ? route.length + ' network nodes · ' + (routeDistance / 1000).toFixed(2) + ' km model route.' : 'No connected route found for this mode.'}</span></div>
          <div className="geo-actions"><button className="subtle-action" onClick={exportGeoJson}><CloudDownload size={13} /> Export GeoJSON</button><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a></div>
        </> : <div className="geo-empty"><MapPinned size={27} /><b>Load a real neighbourhood</b><span>Searches a compact local window and imports streets, building footprints, parks and amenity points. No API key required.</span></div>}
      </section>

      <section className="panel research-panel env-panel">
        <div className="research-panel-head"><span className="research-head-icon"><Leaf size={17} /></span><span><b>03 / Environmental systems</b><small>POLICY-RESPONSIVE ECOLOGICAL MODEL</small></span></div>
        {environment ? <>
          <div className="env-path-heading"><span><small>ACTIVE POLICY PATH</small><b>{state.interventions.length ? state.interventions.map((item) => item.name).join(' · ') : 'Business as usual'}</b></span><em>{state.interventions.length} / 5 POLICIES</em></div>
          <div className="env-metrics">
            <MetricTile label="HEAT EXPOSURE" value={environment.heatExposure} suffix="/100" icon={<Activity size={14} />} />
            <MetricTile label="STREET NOISE" value={environment.noiseExposure} suffix="/100" icon={<Activity size={14} />} />
            <MetricTile label="WALKABILITY" value={environment.walkability} suffix="/100" icon={<Footprints size={14} />} />
            <MetricTile label="CANOPY PROXY" value={environment.canopyProxy} suffix="/100" icon={<Trees size={14} />} />
            <MetricTile label="AIR QUALITY" value={environment.airQualityProxy} suffix="/100" icon={<Leaf size={14} />} />
            <MetricTile label="RUNOFF PRESSURE" value={environment.runoffPressure} suffix="/100" icon={<Activity size={14} />} />
          </div>
          <div className="env-response-list">
            {([
              { label: 'HEAT EXPOSURE', value: environment.heatExposure, delta: environment.change.heatExposure, inverse: true },
              { label: 'STREET NOISE', value: environment.noiseExposure, delta: environment.change.noiseExposure, inverse: true },
              { label: 'WALKABILITY', value: environment.walkability, delta: environment.change.walkability, inverse: false },
              { label: 'CANOPY', value: environment.canopyProxy, delta: environment.change.canopyProxy, inverse: false },
              { label: 'AIR QUALITY', value: environment.airQualityProxy, delta: environment.change.airQualityProxy, inverse: false },
              { label: 'RUNOFF PRESSURE', value: environment.runoffPressure, delta: environment.change.runoffPressure, inverse: true },
            ] as const).map((item) => {
              const improved = item.inverse ? item.delta < 0 : item.delta > 0;
              const deltaText = (item.delta > 0 ? '+' : '') + item.delta.toFixed(1);
              return <div className="env-response-row" key={item.label}>
                <span>{item.label}<small className={'env-delta ' + (item.delta === 0 ? 'is-neutral' : improved ? 'is-good' : 'is-bad')}>{deltaText} vs BASE</small></span>
                <strong>{item.value.toFixed(1)}<small>/100</small></strong>
                <div className="env-response-track"><i className={item.inverse ? 'is-adverse' : ''} style={{ width: item.value + '%' }} /></div>
              </div>;
            })}
          </div>
          <div className="env-breakdown"><span><small>GREEN COVERAGE · MAPPED</small><b>{environment.greenCoverage}%</b></span><span><small>BUILDING COVERAGE · MAPPED</small><b>{environment.buildingCoverage}%</b></span><span><small>ROAD DENSITY</small><b>{environment.roadDensity} km/km²</b></span><span><small>AMENITY DENSITY</small><b>{environment.amenityDensity}/km²</b></span></div>
          <div className="research-method-note"><Leaf size={14} /><p>Mapped morphology stays fixed; the selected policy path changes modeled heat, noise, walkability, canopy, air-quality and runoff proxies. Coefficients are illustrative scenario assumptions—not simulated construction, measured conditions, or calibrated environmental forecasts.</p></div>
        </> : <div className="geo-empty compact-empty"><Trees size={24} /><b>Awaiting geographic data</b><span>Load an OSM extract to calculate local geometry indicators.</span></div>}
      </section>

      <section className="panel research-panel experiment-panel">
        <div className="research-panel-head"><span className="research-head-icon"><Activity size={17} /></span><span><b>03 / Experiment laboratory</b><small>REPRODUCIBLE MONTE CARLO RUNS</small></span></div>
        <p className="research-description">Replay each of the four policy portfolios against independent seeded populations. Sample spread is shown as standard deviation.</p>
        <div className="experiment-inputs"><label>INDEPENDENT REPLICATES<select value={replicates} onChange={(event) => setReplicates(Number(event.target.value))}><option value={8}>8</option><option value={16}>16</option><option value={32}>32</option><option value={48}>48</option><option value={64}>64</option></select></label><label>SIMULATION HORIZON<select value={horizon} onChange={(event) => setHorizon(Number(event.target.value))}><option value={180}>180 ticks</option><option value={360}>360 ticks</option><option value={720}>720 ticks</option><option value={1200}>1,200 ticks</option></select></label></div>
        <button className="research-primary-action" onClick={runExperiments} disabled={experimentState === 'running'}>{experimentState === 'running' ? <><Activity size={14} className="spinning-icon" /> Running in background worker…</> : <><Play size={14} /> Run {replicates} × 4 experiments</>}</button>
        {experimentError && <p className="research-error">{experimentError}</p>}
        {experimentResults && <>
          <div className="experiment-result-head"><span>RESULTS / MEAN ± SD</span><button className="subtle-action" onClick={exportCsv}><ArrowDownToLine size={13} /> CSV</button></div>
          <div className="experiment-results">{experimentResults.map((item) => <div className="experiment-result" key={item.scenario}><b>{item.scenario}</b><span>Traffic {item.metrics.traffic.toFixed(1)} ± {(item.uncertainty?.traffic ?? 0).toFixed(1)}</span><span>Commute {item.metrics.commute.toFixed(1)} ± {(item.uncertainty?.commute ?? 0).toFixed(1)}m</span><span>Livability {item.metrics.livability.toFixed(1)} ± {(item.uncertainty?.livability ?? 0).toFixed(1)}</span></div>)}</div>
          <p className="experiment-footnote">Replicates: {experimentResults[0]?.replicates ?? replicates} · Horizon: {horizon} ticks · Fixed base seed 20261227.</p>
        </>}
      </section>

      <section className="panel research-panel workspace-panel">
        <div className="research-panel-head"><span className="research-head-icon"><Save size={17} /></span><span><b>04 / Project workspace</b><small>LOCAL-FIRST PERSISTENCE · INDEXEDDB</small></span></div>
        <p className="research-description">Save the live simulation, imported city geometry and experiment output together as a named research project on this browser.</p>
        <label className="workspace-label">PROJECT NAME<input value={projectName} onChange={(event) => setProjectName(event.target.value)} maxLength={70} placeholder="Name this workspace" /></label>
        <div className="workspace-package-actions">
          <button className="research-primary-action" onClick={() => void saveCurrentProject()}><BookmarkPlus size={14} /> Save current workspace</button>
          <button className="workspace-secondary-action" onClick={() => void exportWorkspace()}><CloudDownload size={14} /> Export research package</button>
          <label className="workspace-secondary-action workspace-import-action"><Database size={14} /> Import package<input type="file" accept=".json,application/json" onChange={(event) => { void importWorkspace(event.currentTarget.files?.[0]); event.currentTarget.value = ''; }} /></label>
        </div>
        <div className="saved-project-row"><label>SAVED WORKSPACES<select value={selectedProject} onChange={(event) => setSelectedProject(event.target.value)}><option value="">Choose a saved project</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name} · {new Date(project.updatedAt).toLocaleDateString()}</option>)}</select></label><button onClick={loadProject} disabled={!selectedProject}>Restore</button><button className="delete-project-button" onClick={() => void removeProject()} disabled={!selectedProject} aria-label="Delete selected project"><Trash2 size={14} /></button></div>
        {storageError && <p className="research-error">{storageError}</p>}
        <p className="workspace-footnote"><Users size={13} /> Local IndexedDB remains the working store. Export/import packages let you move a complete project between devices. Multi-user cloud sync requires a provisioned private storage/auth service and is not active yet.</p>
      </section>
    </div>
    <ValidationLaboratory dataset={dataset} accessibility={accessibilityAnalysis} />
    <NetworkResearchLab dataset={dataset} />
    <TransitResearchLab
      dataset={dataset}
      feed={transitFeed}
      onFeedChange={setTransitFeed}
      walkOriginNodeId={origin}
      walkDestinationNodeId={destination}
    />
    <RealtimeTransitMonitor feed={transitFeed} />
    <EnvironmentalObservatory dataset={dataset} onSourcesChange={setEnvironmentalSources} />
    <ResearchBenchmarkSuite dataset={dataset} accessibility={accessibilityAnalysis} />
    <ResearchReproducibility
      state={state}
      dataset={dataset}
      feed={transitFeed}
      experimentResults={experimentResults}
      experimentSettings={{ replicates, horizon }}
      environmentalSources={environmentalSources}
    />
    <div className="research-footer"><span><Building2 size={13} /> REAL GEOGRAPHY + SYNTHETIC POLICY MODEL</span><span>OPEN DATA · EXPLICIT ASSUMPTIONS · REPEATABLE EXPERIMENTS</span></div>
  </section>;
}
