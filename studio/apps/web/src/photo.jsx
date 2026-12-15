import React, { useEffect, useRef, useState } from "react";
import { Camera, ImageUp, ScanLine, ShieldCheck, CloudUpload } from "lucide-react";
import { Btn } from "./visual";
import { drugs } from "./data";
import { scanPhoto, decodePhoto, renderFrame, exportFrame } from "./photo-scan";
import { PhotoStage, LibraryResult } from "./photo-workspace";
import { initialFrame } from "./photo-frame.mjs";

// Simulated phone captures from the OCSR experiment (studio/research/cv), shipped so the
// demo works without a camera. Same images the paper reports on.
const samples = [
	{ file: "paracetamol-texture.png", name: "Paracetamol", note: "paper texture" },
	{ file: "aspirin-tilt.png", name: "Aspirin", note: "tilted phone" },
	{ file: "caffeine-combined.png", name: "Caffeine", note: "all factors" },
	{ file: "ibuprofen-blur.png", name: "Ibuprofen", note: "soft focus" },
];

// Pencil drawings generated with ChatGPT, not drawn by hand and not part of the paper's
// numbers. All twelve from research/cv/pencil.md are here, including the misread ones.
const pencilSamples = [
	["paracetamol", "Paracetamol"],
	["aspirin", "Aspirin"],
	["caffeine", "Caffeine"],
	["ibuprofen", "Ibuprofen"],
	["nicotinamide", "Nicotinamide"],
	["salicylic-acid", "Salicylic acid"],
	["benzocaine", "Benzocaine"],
	["isoniazid", "Isoniazid"],
	["phenacetin", "Phenacetin"],
	["mefenamic-acid", "Mefenamic acid"],
	["metronidazole", "Metronidazole"],
	["theophylline", "Theophylline"],
].map(([id, name]) => ({ file: `pencil-${id}.jpg`, name, pencil: true }));

const labels = {
	pencil: "Pencil preprocessing (ours)",
	capture: "Capture-aware preprocessing (ours)",
	raw: "Raw photo (baseline)",
};

function sampleUrl(file) {
	return window.PHARMA_PHOTOS?.[file] || "data/photo-samples/" + file;
}

async function recognize(blob, compare, pencil, signal) {
	const response = await fetch(`/api/recognize?compare=${compare}&pencil=${pencil}`, {
		signal,
		method: "POST",
		credentials: "same-origin",
		headers: { "Content-Type": blob.type || "application/octet-stream" },
		body: blob,
	});
	const json = response.headers.get("content-type")?.includes("application/json")
		? await response.json()
		: null;
	if (!response.ok || !json)
		throw new Error(
			response.status === 429
				? "Too many photos in a row. Wait a minute and try again."
				: response.status === 413
					? "The image is larger than 15 MB."
					: json?.detail || json?.message || "Photo recognition is not available right now.",
		);
	return json;
}

function MoleculeSvg({ smiles }) {
	const [svg, setSvg] = useState("");
	useEffect(() => {
		let alive = true;
		setSvg("");
		window.PharmaEditor?.loadEngine().then((rd) => {
			const mol = rd.get_mol(smiles);
			if (!mol) return;
			try {
				if (alive) setSvg(mol.get_svg(220, 160));
			} finally {
				mol.delete();
			}
		});
		return () => {
			alive = false;
		};
	}, [smiles]);
	return svg ? (
		<div
			className="photo-mol"
			aria-label="Recognised structure"
			role="img"
			dangerouslySetInnerHTML={{ __html: svg }}
		/>
	) : (
		<div className="photo-mol" />
	);
}

function Result({ result, best, open }) {
	return (
		<div className={"photo-result" + (best ? " best" : "")}>
			<b>{labels[result.pipeline]}</b>
			{result.valid ? (
				<>
					<MoleculeSvg smiles={result.canonicalSmiles} />
					<code className="photo-smiles">{result.canonicalSmiles}</code>
					<small>
						{result.atoms} heavy atoms · model confidence {Math.round(result.confidence * 100)}
						%
					</small>
					{result.warning && <small className="photo-warning">{result.warning}</small>}
					<Btn kind={best ? "plain" : "pale"} onClick={() => open(result)}>
						Open in studio
					</Btn>
				</>
			) : (
				<p className="error" role="alert">
					No reliable structure was recognised. {result.reason || ""}
				</p>
			)}
		</div>
	);
}

export function FromPhoto({ inspect, done }) {
	const [photo, setPhoto] = useState(null);
	const [server, setServer] = useState(false);
	const [compare, setCompare] = useState(false);
	const [pencil, setPencil] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [answer, setAnswer] = useState(null);
	const [name, setName] = useState("");
	const [history, setHistory] = useState([]);
	const [frame, setFrame] = useState("");
	const [drag, setDrag] = useState(false);
	const edit = history.at(-1);
	const responseArea = useRef(null);
	useEffect(() => {
		if (server && (answer || error))
			responseArea.current?.scrollIntoView({ block: "nearest" });
	}, [answer, error, server]);
	const [status, setStatus] = useState(null);
	const fileInput = useRef(null),
		cameraInput = useRef(null),
		current = useRef(null);
	useEffect(() => {
		if (!server) return;
		if (location.protocol === "file:") {
			setStatus(false);
			return;
		}
		const controller = new AbortController();
		fetch("/api/recognize/status", { signal: controller.signal })
			.then((r) => r.json())
			.then((data) => {
				if (!controller.signal.aborted) setStatus(Boolean(data.ready));
			})
			.catch(() => {
				if (!controller.signal.aborted) setStatus(false);
			});
		return () => controller.abort();
	}, [server]);
	useEffect(() => {
		choose(samples[1].file, true);
		function paste(e) {
			const file = e.clipboardData?.files[0];
			if (file?.type.startsWith("image/")) {
				e.preventDefault();
				choose(file);
			}
		}
		document.addEventListener("paste", paste);
		return () => {
			current.current?.abort();
			document.removeEventListener("paste", paste);
		};
	}, []);
	useEffect(() => {
		if (!photo || !edit) return;
		try {
			const canvas = renderFrame(photo.image, edit, 512);
			setFrame(canvas.toDataURL());
			if (!server) setAnswer(scanPhoto(canvas));
		} catch (e) {
			setError(e.message);
		}
	}, [photo, edit, server]);
	function switchMode(value) {
		if (server === value || (!photo && busy)) return;
		reset();
		setServer(value);
		setStatus(null);
	}
	function updateHistory(next) {
		reset();
		setHistory(next);
	}

	function reset() {
		current.current?.abort();
		current.current = new AbortController();
		setAnswer(null);
		setError("");
		setBusy(false);
		return current.current.signal;
	}
	async function choose(file, sample = false) {
		if (!file) return;
		const signal = reset();
		setPhoto(null);
		setFrame("");
		setHistory([]);
		setName("");
		setBusy(true);
		let localUrl;
		try {
			if (!sample) {
				if (!["image/jpeg", "image/png", "image/webp"].includes(file.type))
					throw new Error("Choose a JPEG, PNG or WebP image.");
				if (file.size > 15 * 1024 * 1024) throw new Error("Choose a photo up to 15 MB.");
				localUrl = URL.createObjectURL(file);
			}
			const url = sample ? sampleUrl(file) : localUrl;
			const image = await decodePhoto(url);
			if (signal.aborted) return;
			setPhoto({ image, blob: sample ? null : file, sample: sample ? file : null });
			setHistory([initialFrame(image)]);
		} catch (e) {
			if (!signal.aborted) setError(e.message);
		} finally {
			if (localUrl) URL.revokeObjectURL(localUrl);
			if (!signal.aborted) setBusy(false);
		}
	}
	async function run() {
		const signal = reset();
		setBusy(true);
		try {
			const blob = await exportFrame(photo, edit);
			if (signal.aborted) return;
			const result = await recognize(blob, compare, pencil, signal);
			if (!signal.aborted) setAnswer(result);
		} catch (e) {
			if (!signal.aborted) setError(e.message);
		} finally {
			if (!signal.aborted) setBusy(false);
		}
	}
	async function open(result) {
		try {
			await inspect(
				server
					? { name: name.trim() || "Structure from photo", smiles: result.canonicalSmiles }
					: result,
			);
			done();
		} catch (e) {
			setError(e.message);
		}
	}
	const [ours, raw] = answer?.results || [];
	const preview = answer?.preview || answer?.preprocessed;
	return (
		<div
			className={"photo-flow" + (drag ? " cv-drop" : "")}
			onDragOver={(e) => {
				e.preventDefault();
				setDrag(true);
			}}
			onDragLeave={(e) => {
				if (!e.currentTarget.contains(e.relatedTarget)) setDrag(false);
			}}
			onDrop={(e) => {
				e.preventDefault();
				setDrag(false);
				choose(e.dataTransfer.files[0]);
			}}
		>
			<div className="cv-bar">
				<div className="scan-modes" role="group" aria-label="Recognition method">
					{[false, true].map((value) => (
						<button
							type="button"
							key={String(value)}
							aria-pressed={server === value}
							onClick={() => switchMode(value)}
						>
							{value ? "MolScribe · Server" : "Library · On device"}
						</button>
					))}
				</div>
				<div className="buttonrow">
					<Btn onClick={() => fileInput.current.click()}>
						<ImageUp size={15} />
						Upload photo
					</Btn>
					<Btn onClick={() => cameraInput.current.click()}>
						<Camera size={15} />
						Take photo
					</Btn>
				</div>
			</div>
			<div className="cv-note">
				{server ? (
					<>
						<CloudUpload size={16} /> Only “Send to MolScribe” uploads the current frame.
					</>
				) : (
					<>
						<ShieldCheck size={16} /> Drop or paste a drawing to search {drugs.length}{" "}
						structures. Photos stay on this device.
					</>
				)}
			</div>
			{server && status && (
				<div className="scan-modes" role="group" aria-label="Drawing type">
					{[false, true].map((value) => (
						<button
							type="button"
							key={String(value)}
							aria-pressed={pencil === value}
							onClick={() => {
								if (pencil === value) return;
								reset();
								setPencil(value);
							}}
						>
							{value ? "Pencil on notebook paper" : "Printed drawing"}
						</button>
					))}
				</div>
			)}
			{server && status && (
				<label className="scan-option">
					<input
						type="checkbox"
						checked={compare}
						disabled={busy}
						onChange={(e) => {
							reset();
							setCompare(e.target.checked);
						}}
					/>
					Compare with raw photo (two model runs)
				</label>
			)}
			{[fileInput, cameraInput].map((ref, i) => (
				<input
					key={i}
					ref={ref}
					type="file"
					accept="image/jpeg,image/png,image/webp"
					capture={i ? "environment" : undefined}
					hidden
					onChange={(e) => {
						choose(e.target.files[0]);
						e.target.value = "";
					}}
				/>
			))}
			<div className="cv-work">
				{photo && frame && (
					<PhotoStage
						key={server}
						server={server}
						frame={frame}
						preview={preview}
						edit={edit}
						canUndo={history.length > 1}
						undo={() => updateHistory(history.slice(0, -1))}
						change={(next) => updateHistory([...history.slice(-19), next])}
					/>
				)}
				{!server && answer?.matches && (
					<LibraryResult key={history.length} scan={answer} open={open} />
				)}
				{photo && server && !status && (
					<div className="cv-empty" role="status">
						{status === null ? (
							"Checking MolScribe…"
						) : (
							<>
								<b>MolScribe is offline</b>
								<p>
									Keep your crop and search the {drugs.length} library drawings on this device.
								</p>
								<Btn kind="plain" onClick={() => switchMode(false)}>
									Search on device
								</Btn>
							</>
						)}
					</div>
				)}
				{photo && server && status && (
					<div className="cv-send">
						<label>
							Structure name
							<input
								className="formfield"
								placeholder="Structure from photo"
								value={name}
								maxLength={100}
								onChange={(e) => setName(e.target.value)}
							/>
						</label>
						<Btn kind="plain" onClick={run} disabled={busy}>
							<ScanLine size={15} />
							{busy ? "Reading…" : "Send to MolScribe"}
						</Btn>
					</div>
				)}
				{(error || (!photo && busy)) && (
					<div className="cv-empty" role="status">
						{error || "Loading drawing…"}
					</div>
				)}
			</div>
			<div className="scan-response" ref={responseArea} aria-live="polite">
				{ours && (
					<>
						<div className="photo-results">
							<Result result={ours} best={ours.valid && !raw?.valid} open={open} />
							{raw && <Result result={raw} open={open} />}
						</div>
						<small className="photo-timing">
							Preprocessing {answer.timing.prepMs} ms · MolScribe {answer.timing.modelMs} ms on{" "}
							{answer.device.toUpperCase()}
							{ours.valid &&
								raw?.valid &&
								(ours.canonicalSmiles === raw.canonicalSmiles
									? " · both inputs agree"
									: " · different structures detected. Check both drawings.")}
						</small>
					</>
				)}
			</div>
			{[
				["Simulated phone photos from the experiment", samples],
				["Pencil drawings, AI-generated. Read with MolScribe", pencilSamples],
			].map(([title, items]) => (
				<section key={title} aria-label={title}>
					<small className="photo-samples-title">{title}</small>
					<div className="photo-samples">
						{items.map((item) => (
							<button
								type="button"
								key={item.file}
								aria-pressed={photo?.sample === item.file}
								className="photo-sample"
								onClick={() => {
									// The library search was not built for ruled paper.
									if (item.pencil) switchMode(true);
									setPencil(Boolean(item.pencil));
									choose(item.file, true);
								}}
							>
								<img src={sampleUrl(item.file)} alt="" loading="lazy" />
								<span>
									{item.name}
									{item.note && <small>{item.note}</small>}
								</span>
							</button>
						))}
					</div>
				</section>
			))}
		</div>
	);
}
