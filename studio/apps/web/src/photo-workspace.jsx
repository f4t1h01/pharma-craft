import React, { useState, useRef } from "react";
import {
	Crop,
	RotateCw,
	Undo2,
	ArrowUpRight,
	ScanLine,
	TriangleAlert,
	ScanSearch,
} from "lucide-react";
import { Btn, Formula, Viewport } from "./visual";
import { contributions } from "./photo-match.mjs";
import { cropFrame } from "./photo-frame.mjs";

function CropBox({ src, edit, apply, cancel }) {
	const start = useRef(null);
	const [box, setBox] = useState(null);
	const [invalid, setInvalid] = useState(false);
	function pos(e) {
		const r = e.currentTarget.getBoundingClientRect();
		return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height].map((v) =>
			Math.max(0, Math.min(1, v)),
		);
	}
	function drag(e) {
		if (!start.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
		const [x, y] = start.current,
			[u, v] = pos(e);
		setBox({
			left: Math.min(x, u) * 100 + "%",
			top: Math.min(y, v) * 100 + "%",
			width: Math.abs(x - u) * 100 + "%",
			height: Math.abs(y - v) * 100 + "%",
		});
	}
	return (
		<>
			<div
				className="cv-crop"
				onPointerDown={(e) => {
					if (!e.isPrimary || e.button !== 0) return;
					e.currentTarget.setPointerCapture(e.pointerId);
					setInvalid(false);
					start.current = pos(e);
					setBox(null);
				}}
				onPointerMove={drag}
				onPointerCancel={() => {
					start.current = null;
					setBox(null);
				}}
				onPointerUp={(e) => {
					if (!start.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
					const result = cropFrame(edit, start.current, pos(e));
					start.current = null;
					setBox(null);
					if (result) apply(result);
					else setInvalid(true);
				}}
			>
				<img src={src} alt="Select one drawing" draggable={false} />
				{box && <div style={box} />}
			</div>
			{!box && (
				<button className="cv-instruction" onClick={cancel}>
					{invalid ? "Use a larger area (64 px minimum)" : "Drag around a structure"} · Cancel
				</button>
			)}
		</>
	);
}

export function PhotoStage({ frame, edit, change, undo, canUndo, preview, server }) {
	const [view, setView] = useState("Photo");
	const [crop, setCrop] = useState(false);
	const filtered = view === "Lines" && !!preview;
	const src = filtered ? preview : frame;
	function apply(next) {
		setCrop(false);
		setView("Photo");
		change(next);
	}
	return (
		<section className="cv-source">
			<div className="cv-tools">
				<div className="cv-group">
					{["Photo", "Lines"].map((label) => (
						<button
							key={label}
							disabled={label === "Lines" && !preview}
							aria-pressed={(filtered ? "Lines" : "Photo") === label && !crop}
							onClick={() => {
								setView(label);
								setCrop(false);
							}}
						>
							{label === "Lines" && server ? "Processed" : label}
						</button>
					))}
				</div>
				<div className="cv-group">
					<button
						title="Crop drawing"
						aria-label="Crop drawing"
						aria-pressed={crop}
						onClick={() => {
							setView("Photo");
							setCrop(!crop);
						}}
					>
						<Crop size={16} />
					</button>
					<button
						title="Rotate clockwise"
						aria-label="Rotate clockwise"
						onClick={() => apply({ ...edit, turn: (edit.turn + 1) % 4 })}
					>
						<RotateCw size={16} />
					</button>
					<button
						title="Undo edit"
						aria-label="Undo edit"
						disabled={!canUndo}
						onClick={() => {
							setCrop(false);
							setView("Photo");
							undo();
						}}
					>
						<Undo2 size={16} />
					</button>
				</div>
			</div>
			<div className="cv-paper">
				{crop ? (
					<CropBox src={frame} edit={edit} apply={apply} cancel={() => setCrop(false)} />
				) : (
					<img src={src} alt={filtered ? "Filtered drawing" : "Current photo"} />
				)}
			</div>
			<div className="cv-foot">
				<ScanLine size={15} /> {edit.turn % 2 ? edit.crop.h : edit.crop.w} ×{" "}
				{edit.turn % 2 ? edit.crop.w : edit.crop.h} px
				<span>{crop ? "Crop selection" : filtered ? "Filtered image" : "Source image"}</span>
			</div>
		</section>
	);
}

function DensityGrid({ values, label }) {
	const side = Math.sqrt(values.length);
	const peak = Math.max(...values);
	return (
		<div>
			<svg viewBox={`0 0 ${side} ${side}`} aria-hidden="true">
				{Array.from(
					values,
					(v, i) =>
						v > 0 && (
							<rect
								key={i}
								x={i % side}
								y={Math.floor(i / side)}
								width=".92"
								height=".92"
								opacity={Math.sqrt(v / peak)}
							/>
						),
				)}
			</svg>
			{label}
		</div>
	);
}

function MatchMap({ match }) {
	const [visible, setVisible] = useState(false);
	return (
		<details className="cv-map" onToggle={(e) => setVisible(e.currentTarget.open)}>
			<summary>How the drawings match</summary>
			{visible && (
				<>
					<div className="cv-grids">
						<DensityGrid
							values={match.query}
							label={match.angle ? `Photo (${match.angle}°)` : "Photo"}
						/>
						<DensityGrid values={match.vector} label="Library" />
						<DensityGrid values={contributions(match)} label="Overlap" />
					</div>
					<p>
						Each drawing becomes a 28 × 28 grid. Brighter overlap cells contribute more to the
						similarity score. The library shows scores of 0.90 or higher.
					</p>
				</>
			)}
		</details>
	);
}

export function LibraryResult({ scan, open }) {
	const [choice, setChoice] = useState(0);
	const match = scan.matches[choice];
	const record = match?.record;
	return (
		<section className="cv-result">
			{match ? (
				<>
					<div className="cv-title" aria-live="polite">
						<div>
							<small>Library suggestion</small>
							<h3>{record.name}</h3>
						</div>
						<div className="cv-score">
							<small>Visual similarity</small>
							<strong>{match.score.toFixed(2)} / 1</strong>
						</div>
					</div>
					{scan.matches.length > 1 && (
						<div className="cv-group">
							{scan.matches.map(({ record: r }, i) => (
								<button key={r.id} aria-pressed={i === choice} onClick={() => setChoice(i)}>
									{r.name}
								</button>
							))}
						</div>
					)}
					<Viewport record={record} />
					<div className="cv-stats">
						<div>
							<small>Formula</small>
							<Formula value={record.formula} />
						</div>
						<div>
							<small>Mass · g/mol</small>
							{record.mw.toFixed(2)}
						</div>
						<div>
							<small>Rings</small>
							{record.rings}
						</div>
					</div>
					<MatchMap match={match} />
					<p className={scan.soft ? "photo-warning" : ""}>
						{scan.soft && <TriangleAlert size={16} />}
						{scan.soft
							? "Soft focus. Retake the photo to check faint bonds."
							: "Check labels and bonds in 2D. Similar shapes can belong to different molecules."}
					</p>
					<Btn kind="plain" onClick={() => open(record)}>
						Open in studio <ArrowUpRight size={16} />
					</Btn>
				</>
			) : (
				<div className="cv-empty">
					<ScanSearch size={32} />
					<b>No close match</b>
					<p>
						{scan.soft ? "Try a sharper photo. " : ""}Crop around one structure with clear
						margins. Library search only recognises similar drawings from the collection.
					</p>
				</div>
			)}
		</section>
	);
}
