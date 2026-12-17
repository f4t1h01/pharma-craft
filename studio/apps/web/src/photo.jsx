import React, { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Camera, ImageUp, ScanLine, ScanSearch } from "lucide-react";
import { Btn } from "./visual";
import { drugs } from "./data";
import { scanPhoto, decodePhoto, renderFrame, exportFrame } from "./photo-scan";
import { PhotoStage, LibraryResult } from "./photo-workspace";
import { initialFrame } from "./photo-frame.mjs";

// Structures on squared or ruled notebook paper. The pictures are AI-generated (ChatGPT),
// not drawn by a person; research/cv/pencil.md lists how each one was read. Misread ones
// stay in.
const samples = [
	["hand-lidocaine", "Lidocaine"],
	["hand-sulfamethoxazole", "Sulfamethoxazole"],
	["hand-naproxen", "Naproxen"],
	["hand-ketoprofen", "Ketoprofen"],
	["hand-metformin", "Metformin"],
	["hand-5-fluorouracil", "Fluorouracil"],
	["hand-citalopram", "Citalopram"],
	["hand-omeprazole", "Omeprazole"],
	["hand-propranolol", "Propranolol"],
	["hand-fluconazole", "Fluconazole"],
	["hand-atenolol", "Atenolol"],
	["hand-methyl-salicylate", "Methyl salicylate"],
	["hand-benzoic-acid", "Benzoic acid"],
	["pencil-paracetamol", "Paracetamol"],
	["pencil-aspirin", "Aspirin"],
	["pencil-caffeine", "Caffeine"],
	["pencil-ibuprofen", "Ibuprofen"],
	["pencil-nicotinamide", "Nicotinamide"],
	["pencil-benzocaine", "Benzocaine"],
	["pencil-isoniazid", "Isoniazid"],
	["pencil-phenacetin", "Phenacetin"],
	["pencil-mefenamic-acid", "Mefenamic acid"],
	["pencil-metronidazole", "Metronidazole"],
	["pencil-theophylline", "Theophylline"],
].map(([id, name]) => ({ file: `${id}.jpg`, name }));
const FIRST = 8; // one row; the rest opens on request

function sampleUrl(file) {
	return window.PHARMA_PHOTOS?.[file] || "data/photo-samples/" + file;
}

async function recognize(blob, signal) {
	const response = await fetch("/api/recognize?compare=true&pencil=true", {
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
				if (alive) setSvg(mol.get_svg(230, 135));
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

// The service reads the photo twice: with the notebook lines removed and as it is. The
// more confident valid reading comes first; a different second one is offered as well.
function readings(results) {
	const valid = results.filter((r) => r.valid).sort((a, b) => b.confidence - a.confidence);
	return valid.filter(
		(r, i) => valid.findIndex((v) => v.canonicalSmiles === r.canonicalSmiles) === i,
	);
}

function Reading({ results, name, setName, open, retry }) {
	const [choice, setChoice] = useState(0);
	const result = results[choice];
	if (!result)
		return (
			<>
				<ScanSearch size={32} />
				<b>Could not read this drawing</b>
				<p>Crop closer around one structure, or take a sharper photo in better light.</p>
				<Btn onClick={retry}>Try again</Btn>
			</>
		);
	return (
		<>
			<div className="cv-title">
				<h3>Structure found</h3>
				<div className="cv-score">
					<small>Model confidence</small>
					<strong>{Math.round(result.confidence * 100)}%</strong>
				</div>
			</div>
			{results.length > 1 && (
				<div className="cv-group" role="group" aria-label="Possible readings">
					{results.map((r, i) => (
						<button
							type="button"
							key={r.canonicalSmiles}
							aria-pressed={i === choice}
							onClick={() => setChoice(i)}
						>
							Reading {i + 1}
						</button>
					))}
				</div>
			)}
			<MoleculeSvg smiles={result.canonicalSmiles} />
			<p className={results.length > 1 || result.warning ? "photo-warning" : ""}>
				{results.length > 1
					? "Two readings are possible. Choose the one that matches the photo."
					: result.warning || "Compare the atoms and bonds with the photo before you continue."}
			</p>
			<details className="cv-map">
				<summary>SMILES</summary>
				<code className="photo-smiles">{result.canonicalSmiles}</code>
			</details>
			<label>
				Name
				<input
					className="formfield"
					placeholder="Structure from photo"
					value={name}
					maxLength={100}
					onChange={(e) => setName(e.target.value)}
				/>
			</label>
			<Btn kind="plain" onClick={() => open(result)}>
				Open in studio <ArrowUpRight size={16} />
			</Btn>
		</>
	);
}

export function FromPhoto({ inspect, done }) {
	const [photo, setPhoto] = useState(null);
	const [server, setServer] = useState(true);
	const [all, setAll] = useState(false);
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
		// On a narrow screen the result sits below the photo.
		if (server && answer) responseArea.current?.scrollIntoView({ block: "nearest" });
	}, [answer, server]);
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
		choose(samples[0].file, true);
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
			const result = await recognize(blob, signal);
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
	const found = answer?.results && readings(answer.results);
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
				<div className="buttonrow">
					<Btn kind="plain" onClick={() => fileInput.current.click()}>
						<ImageUp size={15} />
						Upload photo
					</Btn>
					<Btn onClick={() => cameraInput.current.click()}>
						<Camera size={15} />
						Take photo
					</Btn>
				</div>
				<div className="scan-modes" role="group" aria-label="Recognition method">
					{[true, false].map((value) => (
						<button
							type="button"
							key={String(value)}
							aria-pressed={server === value}
							onClick={() => switchMode(value)}
						>
							{value ? "Read any drawing" : "Find in library"}
						</button>
					))}
				</div>
			</div>
			<section aria-label="Example drawings">
				<div className="cv-bar">
					<small>Or pick a notebook drawing (AI-generated examples)</small>
					<button
						type="button"
						className="cv-more"
						aria-expanded={all}
						onClick={() => setAll(!all)}
					>
						{all ? "Show fewer" : `Show all ${samples.length}`}
					</button>
				</div>
				<div className="photo-samples">
					{samples.slice(0, all ? samples.length : FIRST).map((item) => (
						<button
							type="button"
							key={item.file}
							aria-pressed={photo?.sample === item.file}
							className="photo-sample"
							onClick={() => {
								// The library search was not built for ruled paper.
								switchMode(true);
								choose(item.file, true);
							}}
						>
							<img src={sampleUrl(item.file)} alt="" loading="lazy" />
							<span>{item.name}</span>
						</button>
					))}
				</div>
			</section>
			{!window.PHARMA_PHOTOS && (
				<div className="cv-note">
					<ScanLine size={16} />
					<a href="vision-lab.html" target="_blank" rel="noopener noreferrer">
						Open Vision lab
					</a>
					<span>Inspect atom and bond predictions from our local CNN.</span>
				</div>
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
							"Getting ready…"
						) : (
							<>
								<b>Reading is not available right now</b>
								<p>
									You can still search the {drugs.length} library drawings on this device.
								</p>
								<Btn kind="plain" onClick={() => switchMode(false)}>
									Search on device
								</Btn>
							</>
						)}
					</div>
				)}
				{photo && server && status && (
					<div
						className={found?.length ? "cv-result" : "cv-empty"}
						ref={responseArea}
						aria-live="polite"
					>
						{found ? (
							<Reading
								results={found}
								name={name}
								setName={setName}
								open={open}
								retry={run}
							/>
						) : (
							<>
								<ScanLine size={32} />
								<b>{busy ? "Reading the drawing…" : "Ready to read"}</b>
								<p>
									{busy
										? "This usually takes a few seconds."
										: "One structure should fill most of the photo. Crop it if there is anything else on the page."}
								</p>
								<Btn kind="plain" onClick={run} disabled={busy}>
									<ScanLine size={15} />
									{busy ? "Reading…" : "Read structure"}
								</Btn>
								{!busy && <small>The photo is sent to our server only when you press the button.</small>}
							</>
						)}
					</div>
				)}
				{(error || (!photo && busy)) && (
					<div className="cv-empty" role="status">
						{error || "Loading drawing…"}
					</div>
				)}
			</div>
		</div>
	);
}
