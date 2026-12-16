import { useMemo, useState } from "react";
import type { ChartCandle } from "./CandlestickChart";
import { PAD, buildChartLayout } from "./chart-utils";
import { useChartSize } from "./useChartSize";

interface LineChartProps {
  candles: ChartCandle[];
  showVolume: boolean;
  gradientId?: string;
  onHoverPrice?: (price: number | null) => void;
  onHoverCandle?: (candle: ChartCandle | null) => void;
}

export default function LineChart({ candles, showVolume, gradientId = "areaGradient", onHoverPrice, onHoverCandle }: LineChartProps) {
  const { ref, size } = useChartSize();
  const [hover, setHover] = useState<{ index: number; y: number } | null>(null);
  const [drag, setDrag] = useState<{ startY: number; startOffset: number } | null>(null);
  const [priceOffset, setPriceOffset] = useState(0);

  const layout = useMemo(() => buildChartLayout(candles, size.width, size.height, showVolume), [candles, size.width, size.height, showVolume]);
  if (!Array.isArray(candles) || candles.length === 0) return <div className="muted">No chart data</div>;

  const { visible, x, yTicks, xTicks, innerW, innerH, yMin, yMax, volY, volBottom, volTop, bodyWidth } = layout;
  const range = Math.max(1e-9, yMax - yMin);
  const y = (price: number) => PAD.top + (1 - (price - (yMin + priceOffset)) / range) * innerH;
  const points = visible.map((c, i) => `${x(i)},${y(c.close)}`).join(" ");
  const areaBottom = volBottom;
  const area = `${x(0)},${areaBottom} ${points} ${x(visible.length - 1)},${areaBottom}`;
  const hovered = hover ? visible[hover.index] : undefined;
  const edgePrice = hover ? yMin + priceOffset + (1 - (hover.y - PAD.top) / innerH) * range : null;
  const edgeLabel =
    hover && edgePrice !== null
      ? hover.y <= PAD.top + 18
        ? { text: `Top ${edgePrice.toFixed(2)}`, y: PAD.top + 12 }
        : hover.y >= PAD.top + innerH - 18
          ? { text: `Bottom ${edgePrice.toFixed(2)}`, y: PAD.top + innerH - 4 }
          : null
      : null;

  const updateHover = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * size.width;
    const py = ((e.clientY - rect.top) / rect.height) * size.height;
    const inPlot = px >= PAD.left && px <= PAD.left + innerW && py >= PAD.top && py <= volBottom;
    if (!inPlot) { if (hover) setHover(null); onHoverPrice?.(null); onHoverCandle?.(null); return; }
    let idx = 0; let best = Infinity;
    for (let i = 0; i < visible.length; i += 1) { const d = Math.abs(x(i) - px); if (d < best) { best = d; idx = i; } }
    setHover({ index: idx, y: py });
    onHoverPrice?.(visible[idx]?.close ?? null);
    onHoverCandle?.(visible[idx] ?? null);
  };

  const last = visible[visible.length - 1];
  return (
    <div className="chart-wrap" ref={ref}>
      <svg
        viewBox={`0 0 ${size.width} ${size.height}`}
        className="chart"
        role="img"
        aria-label="Line chart"
        onPointerMove={(e) => {
          if (drag) {
            const rect = e.currentTarget.getBoundingClientRect();
            const py = ((e.clientY - rect.top) / rect.height) * size.height;
            setPriceOffset(drag.startOffset + ((py - drag.startY) / innerH) * range);
          }
          updateHover(e);
        }}
        onPointerLeave={() => { setHover(null); onHoverPrice?.(null); onHoverCandle?.(null); }}
        onPointerDown={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const px = ((e.clientX - rect.left) / rect.width) * size.width;
          const py = ((e.clientY - rect.top) / rect.height) * size.height;
          if (px >= PAD.left + innerW) {
            (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
            setDrag({ startY: py, startOffset: priceOffset });
          }
        }}
        onPointerUp={(e) => { if (drag) { (e.currentTarget as SVGSVGElement).releasePointerCapture(e.pointerId); setDrag(null); } }}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#818cf8" stopOpacity={0.45} />
            <stop offset="100%" stopColor="#818cf8" stopOpacity={0} />
          </linearGradient>
        </defs>

        {yTicks.map((tick) => {
          const yy = y(tick.price + priceOffset);
          return (
            <g key={`y-${tick.price}`}>
              <line x1={PAD.left} y1={yy} x2={PAD.left + innerW} y2={yy} stroke="#2a3557" strokeWidth={1} />
              <text x={PAD.left + innerW + 4} y={yy + 3} fill="#9aa7c7" fontSize={10}>{(tick.price + priceOffset).toFixed(2)}</text>
            </g>
          );
        })}

        {xTicks.map((tick) => (
          <g key={`x-${tick.x}`}>
            <line x1={tick.x} y1={PAD.top} x2={tick.x} y2={volBottom} stroke="#2a3557" strokeWidth={1} opacity={0.45} />
            <text x={tick.x} y={volBottom + 14} fill="#9aa7c7" fontSize={10} textAnchor="middle">{tick.label}</text>
          </g>
        ))}

        {hovered ? (
          <g>
            <line x1={x(hover!.index)} y1={PAD.top} x2={x(hover!.index)} y2={volBottom} stroke="#64748b" strokeDasharray="3 3" />
            <line x1={PAD.left} y1={y(hovered.close)} x2={PAD.left + innerW} y2={y(hovered.close)} stroke="#64748b" strokeDasharray="3 3" />
          </g>
        ) : null}

        <polygon points={area} fill={`url(#${gradientId})`} />
        <polyline points={points} fill="none" stroke="#818cf8" strokeWidth={2} />

        {last ? (
          <g>
            <line x1={PAD.left} y1={y(last.close)} x2={PAD.left + innerW} y2={y(last.close)} stroke="#818cf8" strokeWidth={1} strokeDasharray="4 4" opacity={0.7} />
            <rect x={PAD.left + innerW + 1} y={y(last.close) - 8} width={56} height={16} fill="#818cf8" />
            <text x={PAD.left + innerW + 4} y={y(last.close) + 3} fill="#0b1020" fontSize={10}>{last.close.toFixed(2)}</text>
          </g>
        ) : null}

        {edgeLabel ? (
          <g>
            <rect x={PAD.left + 6} y={edgeLabel.y - 10} width={92} height={16} rx={4} fill="rgba(15,23,42,0.9)" stroke="#475569" />
            <text x={PAD.left + 10} y={edgeLabel.y + 1} fill="#e2e8f0" fontSize={10}>{edgeLabel.text}</text>
          </g>
        ) : null}

        {showVolume ? (
          <>
            <rect x={PAD.left} y={volTop} width={innerW} height={Math.max(1, volBottom - volTop)} fill="rgba(15,23,42,0.35)" />
            {visible.map((c, i) => {
              const cx = x(i);
              const v = c.volume || 0;
              const up = c.close >= c.open;
              const topY = volY(v);
              const vh = Math.max(1, volBottom - topY);
              return (
                <rect
                  key={`vol-${c.time}`}
                  x={cx - bodyWidth / 2}
                  y={topY}
                  width={bodyWidth}
                  height={vh}
                  fill={up ? "rgba(38,166,154,0.45)" : "rgba(239,83,80,0.45)"}
                />
              );
            })}
          </>
        ) : null}

        <rect x={PAD.left + innerW} y={PAD.top} width={PAD.right} height={innerH} fill="transparent" style={{ cursor: "ns-resize" }} />
      </svg>
    </div>
  );
}
