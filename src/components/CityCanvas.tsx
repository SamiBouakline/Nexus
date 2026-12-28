import { useEffect, useRef } from 'react';
import type { MouseEvent } from 'react';
import type { CityState, Layer } from '../simulation/types';
import { getAgentPosition, getRoadLoad, GRID, nodePosition } from '../simulation/engine';

interface Props {
  state: CityState;
  layer: Layer;
  selectedDistrict: string;
  onSelectDistrict: (district: string) => void;
}

const W = 1200;
const H = 650;
const L = 86;
const R = 1110;
const T = 92;
const B = 560;
const sx = (R - L) / (GRID.columns - 1);
const sy = (B - T) / (GRID.rows - 1);

function districtAt(column: number, row: number): string {
  if (row >= 6) return 'Harbour district';
  if (column >= 8 && row <= 4) return 'Innovation quarter';
  if (column >= 4 && column <= 7 && row >= 2 && row <= 5) return 'Central district';
  if (column <= 3 && row <= 3) return 'Old quarter';
  return 'Residential belt';
}

function districtColour(name: string): string {
  const palette: Record<string, string> = {
    'Harbour district': '#294b49',
    'Innovation quarter': '#304455',
    'Central district': '#4c4050',
    'Old quarter': '#41504b',
    'Residential belt': '#35483d',
  };
  return palette[name] ?? '#35483d';
}

function rounded(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function draw(ctx: CanvasRenderingContext2D, state: CityState, layer: Layer, selected: string): void {
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#101a16';
  ctx.fillRect(0, 0, W, H);

  const backdrop = ctx.createLinearGradient(0, 0, W, H);
  backdrop.addColorStop(0, '#1b2b25');
  backdrop.addColorStop(.52, '#14221e');
  backdrop.addColorStop(1, '#101c1b');
  ctx.fillStyle = backdrop;
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  ctx.strokeStyle = 'rgba(183,207,174,.065)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 8; i += 1) {
    ctx.beginPath();
    ctx.ellipse(185 + i * 14, 118 + i * 7, 110 + i * 34, 60 + i * 20, -.22, 0, Math.PI * 2);
    ctx.stroke();
  }
  for (let i = 0; i < 5; i += 1) {
    ctx.beginPath();
    ctx.ellipse(1030 - i * 12, 180 + i * 9, 70 + i * 32, 45 + i * 22, .18, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(700, 650);
  ctx.bezierCurveTo(760, 590, 748, 568, 828, 538);
  ctx.bezierCurveTo(900, 510, 892, 474, 978, 456);
  ctx.bezierCurveTo(1060, 438, 1110, 395, 1200, 382);
  ctx.lineTo(1200, 650);
  ctx.closePath();
  ctx.fillStyle = '#172f31';
  ctx.fill();
  ctx.strokeStyle = 'rgba(122,190,177,.3)';
  ctx.lineWidth = 2;
  ctx.stroke();
  for (let y = 510; y < 650; y += 24) {
    ctx.beginPath();
    ctx.moveTo(830, y);
    ctx.quadraticCurveTo(1000, y - 20, 1210, y - 68);
    ctx.strokeStyle = 'rgba(106,171,163,.11)';
    ctx.stroke();
  }
  ctx.restore();

  // District parcels are deliberately diagrammatic rather than geographic.
  for (let row = 0; row < 7; row += 1) {
    for (let column = 0; column < 11; column += 1) {
      const district = districtAt(column, row);
      const x = L + column * sx + 7;
      const y = T + row * sy + 7;
      const width = sx - 14;
      const height = sy - 14;
      ctx.fillStyle = district === selected ? 'rgba(213,239,121,.23)' : districtColour(district);
      ctx.globalAlpha = district === selected ? .95 : .68;
      rounded(ctx, x, y, width, height, 7);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = district === selected ? 'rgba(220,244,156,.7)' : 'rgba(201,222,185,.09)';
      ctx.lineWidth = district === selected ? 1.5 : 1;
      ctx.stroke();
      if ((row * 11 + column) % 3 === 0) {
        ctx.fillStyle = 'rgba(213,226,206,.24)';
        rounded(ctx, x + 9, y + 9, width - 18, height - 18, 3);
        ctx.fill();
      }
    }
  }

  // Green public space and a small inland reservoir.
  const parks = [[2, 5], [3, 4], [7, 1], [8, 5], [5, 6]];
  parks.forEach(([column, row], index) => {
    const x = L + column * sx - 7;
    const y = T + row * sy - 9;
    ctx.fillStyle = 'rgba(117,167,113,.37)';
    rounded(ctx, x, y, 42 + (index % 2) * 9, 30, 8);
    ctx.fill();
    ctx.strokeStyle = 'rgba(186,219,144,.3)';
    ctx.stroke();
    for (let dot = 0; dot < 4; dot += 1) {
      ctx.beginPath();
      ctx.arc(x + 9 + dot * 8, y + 14 + (dot % 2) * 4, 2.2, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(200,231,159,.6)';
      ctx.fill();
    }
  });

  // Street graph and node markers.
  const loads = getRoadLoad(state);
  for (let row = 0; row < GRID.rows; row += 1) {
    for (let column = 0; column < GRID.columns; column += 1) {
      const x = L + column * sx;
      const y = T + row * sy;
      if (column < GRID.columns - 1) {
        const nextLoad = loads[row * GRID.columns + column];
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + sx, y);
        ctx.strokeStyle = layer === 'traffic' && nextLoad > 2 ? 'rgba(255,153,116,.72)' : 'rgba(202,216,188,.28)';
        ctx.lineWidth = layer === 'traffic' ? 1.5 + Math.min(5, nextLoad * .45) : 2.5;
        ctx.stroke();
      }
      if (row < GRID.rows - 1) {
        const nextLoad = loads[row * GRID.columns + column];
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, y + sy);
        ctx.strokeStyle = layer === 'traffic' && nextLoad > 2 ? 'rgba(255,153,116,.62)' : 'rgba(202,216,188,.23)';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
  }

  // Transit spine: a glowing route across the city.
  if (layer === 'transit' || state.interventions.some((item) => item.id === 'rapid-transit')) {
    ctx.beginPath();
    ctx.moveTo(L, T + sy * 3);
    ctx.lineTo(R, T + sy * 3);
    ctx.strokeStyle = 'rgba(213,239,121,.13)';
    ctx.lineWidth = 13;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(L, T + sy * 3);
    ctx.lineTo(R, T + sy * 3);
    ctx.strokeStyle = '#d5ef79';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([10, 8]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Dynamic population markers.
  state.agents.forEach((agent, index) => {
    const position = getAgentPosition(agent);
    const x = L + position.x * sx;
    const y = T + position.y * sy;
    const colour = agent.mode === 'car' ? '#ff9b73' : agent.mode === 'walk' ? '#d6e5db' : '#d5ef79';
    ctx.beginPath();
    ctx.arc(x, y, agent.mode === 'transit' ? 4.2 : 3.1, 0, Math.PI * 2);
    ctx.fillStyle = colour;
    ctx.shadowColor = colour;
    ctx.shadowBlur = index % 3 === 0 ? 12 : 5;
    ctx.fill();
    ctx.shadowBlur = 0;
  });

  // District labels.
  const labels = [
    ['OLD QUARTER', L + 5, T - 22],
    ['INNOVATION QUARTER', L + sx * 8, T - 22],
    ['CENTRAL DISTRICT', L + sx * 4, T + sy * 2 - 12],
    ['RESIDENTIAL BELT', L + sx * 1, T + sy * 4.7],
    ['HARBOUR DISTRICT', L + sx * 7.2, T + sy * 6.7],
  ] as const;
  ctx.font = '10px "IBM Plex Mono", monospace';
  ctx.fillStyle = 'rgba(223,235,209,.58)';
  labels.forEach(([label, x, y]) => ctx.fillText(label, x, y));

  // Compass rose and a tiny model stamp.
  ctx.fillStyle = 'rgba(220,232,211,.7)';
  ctx.font = '11px "IBM Plex Mono", monospace';
  ctx.fillText('N', 1138, 38);
  ctx.font = '18px sans-serif';
  ctx.fillText('↑', 1135, 59);
  ctx.fillStyle = 'rgba(213,239,121,.7)';
  ctx.font = '9px "IBM Plex Mono", monospace';
  ctx.fillText('MERIDIAN / GRID 12 × 8', 86, 624);
  ctx.fillStyle = 'rgba(191,208,185,.55)';
  ctx.fillText('SYNTHETIC WORLD · NOT TO SCALE', 930, 624);
}

export function CityCanvas({ state, layer, selectedDistrict, onSelectDistrict }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const render = () => {
      const ratio = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
      canvas.width = Math.round(W * ratio);
      canvas.height = Math.round(H * ratio);
      const context = canvas.getContext('2d');
      if (!context) return;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      draw(context, state, layer, selectedDistrict);
    };
    render();
    const observer = new ResizeObserver(render);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [state, layer, selectedDistrict]);

  const handleClick = (event: MouseEvent<HTMLCanvasElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - bounds.left) / bounds.width) * W;
    const y = ((event.clientY - bounds.top) / bounds.height) * H;
    const column = Math.max(0, Math.min(GRID.columns - 2, Math.floor((x - L) / sx)));
    const row = Math.max(0, Math.min(GRID.rows - 2, Math.floor((y - T) / sy)));
    onSelectDistrict(districtAt(column, row));
  };

  return <canvas ref={canvasRef} className="city-canvas" onClick={handleClick} role="img" aria-label="Interactive schematic map of Meridian. Select districts to inspect the synthetic city." />;
}
