import React, { useEffect, useRef, useState } from "react";
import {
	Box,
	Pause,
	Play,
	Plus,
	Minus,
	RotateCcw,
	CircleDot,
	Orbit,
	Pencil,
	Library,
	ExternalLink,
	UsersRound,
} from "lucide-react";
import { Button } from "./components/ui/button";
import { imageUrl } from "./data";
export const Btn = ({
	children,
	type = "button",
	kind = "pale",
	className = "",
	...props
}) => (
	<Button type={type} className={["btn", kind, className].join(" ")} {...props}>
		{children}
	</Button>
);
export function Formula({ value }) {
	return (
		<span className="chemformula">
			{(value || "")
				.split(/(\d+)/)
				.map((s, i) => (/^\d/.test(s) ? <sub key={i}>{s}</sub> : s))}
		</span>
	);
}
export function Marker({ children }) {
	return (
		<div className="breadcrumb">
			<span className="line" />
			{children}
		</div>
	);
}
export function Header({ page, go, count }) {
	return (
		<header className="top">
			<div className="bar">
				<button
					className="brand"
					onClick={() => go("studio")}
					aria-label="PharmaCraft studio"
				>
					<img className="brandmark" src="icon.svg" alt="" />
					PharmaCraft
				</button>
				<nav className="nav" aria-label="Workspace">
					{["screening", "studio", "library", "notebook"].map((name) => (
						<button
							key={name}
							className={page === name ? "active" : ""}
							aria-current={page === name ? "page" : undefined}
							onClick={() => go(name)}
						>
							{name[0].toUpperCase() + name.slice(1)}
							{name === "notebook" && (
								<span className="nav-count">{count}</span>
							)}
						</button>
					))}
				</nav>
				<div className="byline">
					<span className="group-symbol">
						<UsersRound size={16} />
					</span>
					ChemioSims
				</div>
			</div>
		</header>
	);
}
const colors = {
	C: "#a5a99c",
	H: "#f3e8d2",
	O: "#f27662",
	N: "#94a2ee",
	Cl: "#9cda7a",
	F: "#9adcb0",
	S: "#e1c16a",
	P: "#e5ab85",
	Br: "#c67a58",
	I: "#b48ce3",
};
const captions = {
	paracetamol:
		"Compare the phenolic hydroxyl group with a chlorine substitution and trace the change in polarity.",
	aspirin:
		"Inspect the ester and carboxylic acid groups, then compare their contribution to the molecular profile.",
	caffeine:
		"Explore the fused rings and see how the nitrogen atoms contribute to the hydrogen-bond counts.",
};
function ViewButton({ icon: Icon, label, onClick, pressed }) {
	return (
		<button
			type="button"
			aria-label={label}
			title={label}
			onClick={onClick}
			aria-pressed={pressed}
		>
			<Icon size={15} />
		</button>
	);
}
export function Viewport({ record }) {
	const canvas = useRef(null),
		model = useRef(null);
	const has3D =
		record.dimension !== 2 &&
		record.geometry !== "2D" &&
		record.atoms?.length > 0;
	const [view, setView] = useState(has3D ? "3D" : "2D"),
		[spin, setSpin] = useState(
			!matchMedia("(prefers-reduced-motion:reduce)").matches,
		),
		[space, setSpace] = useState(false);
	useEffect(() => {
		if (!canvas.current || !has3D || view !== "3D") return;
		const v = new window.MoleculeView(canvas.current);
		v.setModel(record);
		model.current = v;
		return () => {
			v.destroy();
			model.current = null;
		};
	}, [record, view, has3D]);
	useEffect(() => {
		model.current?.setSpin(spin);
	}, [spin, view, record]);
	useEffect(() => {
		model.current?.setMode(space ? "space" : "ball");
	}, [space, view, record]);
	const elements = [...new Set(record.atoms?.map((a) => a.e) || [])].sort(
		(a, b) => Object.keys(colors).indexOf(a) - Object.keys(colors).indexOf(b),
	);
	return (
		<div className="viewport">
			<div className="gridlines" aria-hidden="true" />
			<svg className="orbits" viewBox="0 0 700 380" aria-hidden="true">
				<g transform="translate(356 195)" fill="none">
					<ellipse rx="240" ry="119" transform="rotate(-15)" />
					<ellipse
						rx="208"
						ry="150"
						transform="rotate(16)"
						strokeDasharray="2 9"
					/>
					<path d="M-279 0h12m534 0h12M0-165v8m0 314v8" />
				</g>
			</svg>
			<div className="viewtop">
				<span className="viewlabel">
					<Box size={15} />
					{view === "3D" ? "CONFORMER VIEW" : "STRUCTURE VIEW"}
				</span>
				<div className="switch" aria-label="Structure view">
					{["3D", "2D"].map((dim) => (
						<button
							key={dim}
							disabled={dim === "3D" && !has3D}
							aria-pressed={view === dim}
							onClick={() => setView(dim)}
						>
							{dim}
						</button>
					))}
				</div>
			</div>
			{view === "3D" && has3D ? (
				<canvas
					className="molecule-canvas"
					ref={canvas}
					tabIndex="0"
					aria-label="3D molecular model. Drag or use the arrow keys to rotate. Use plus and minus to zoom."
				/>
			) : (
				<div className="structview">
					<img
						alt={"2D structure of " + record.name}
						src={imageUrl(record, false, false)}
					/>
				</div>
			)}
			<div className="viewfoot">
				<div className="elements">
					{elements.map((el) => (
						<span className="element" key={el}>
							<i style={{ "--el": colors[el] || "#bdb5c3" }} />
							{el}
						</span>
					))}
				</div>
				{view === "3D" && (
					<div className="scene-tools">
						<ViewButton
							icon={spin ? Pause : Play}
							label={spin ? "Pause rotation" : "Start rotation"}
							onClick={() => setSpin(!spin)}
						/>
						<ViewButton
							icon={space ? Orbit : CircleDot}
							label={space ? "Ball-and-stick view" : "Space-filling view"}
							onClick={() => setSpace(!space)}
						/>
						<ViewButton
							icon={Minus}
							label="Zoom out"
							onClick={() => model.current?.zoomBy(0.88)}
						/>
						<ViewButton
							icon={Plus}
							label="Zoom in"
							onClick={() => model.current?.zoomBy(1.14)}
						/>
						<ViewButton
							icon={RotateCcw}
							label="Reset view"
							onClick={() => model.current?.reset()}
						/>
					</div>
				)}
			</div>
		</div>
	);
}
export function Stage({ record, base, edit, library, showBase }) {
	const isBase = record.smiles === base.smiles;
	return (
		<div className="stage">
			<div className="stagecopy">
				<div className="eyeline">
					<i />
					{isBase ? "ACTIVE COMPOUND" : "COMPARISON COMPOUND"}
				</div>
				<h2>{record.name}</h2>
				<div className="identity">
					{record.category || "Custom structure"}
					{record.cid && (
						<>
							<span className="dot">/</span>
							<a
								href={"https://pubchem.ncbi.nlm.nih.gov/compound/" + record.cid}
								target="_blank"
								rel="noreferrer"
							>
								PubChem CID {record.cid} <ExternalLink size={11} />
							</a>
						</>
					)}
				</div>
				<div className="formula">
					<Formula value={record.formula} />
				</div>
				<p className="desc">
					{isBase
						? captions[record.id] ||
							"Rotate the conformer, inspect its structure and explore how an edit changes its calculated properties."
						: record.action ||
							"Inspect the modified structure and compare it with the original compound."}
				</p>
				<div className="stageactions">
					<Btn kind="lime" onClick={edit}>
						<Pencil />
						Edit structure
					</Btn>
					{isBase ? (
						<Btn kind="dark" onClick={library}>
							<Library />
							Change compound
						</Btn>
					) : (
						<Btn kind="dark" onClick={showBase}>
							View original
						</Btn>
					)}
				</div>
			</div>
			<Viewport key={record.smiles} record={record} />
		</div>
	);
}
