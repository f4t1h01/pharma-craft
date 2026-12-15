import React, { useEffect, useRef, useState } from "react";
import { Camera, ImageUp, ScanLine } from "lucide-react";
import { Btn, Formula } from "./visual";
import { drugs, imageUrl } from "./data";
import { scanPhoto } from "./photo-scan";

// Simulated phone captures from the OCSR experiment (studio/research/cv), shipped so the
// demo works without a camera. Same images the paper reports on.
const samples = [
	{ file: "paracetamol-texture.png", name: "Paracetamol", note: "paper texture" },
	{ file: "aspirin-tilt.png", name: "Aspirin", note: "tilted phone" },
	{ file: "caffeine-combined.png", name: "Caffeine", note: "all factors" },
	{ file: "ibuprofen-blur.png", name: "Ibuprofen", note: "soft focus" },
];

const labels = {
	capture: "Capture-aware preprocessing (ours)",
	raw: "Raw photo (baseline)",
};

function sampleUrl(file) {
	return window.PHARMA_PHOTOS?.[file] || "data/photo-samples/" + file;
}

async function recognize(blob, compare, signal) {
	const response = await fetch("/api/recognize?compare=" + compare, {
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

function Suggestions({ scan, open }) {
	return (
		<div className="scan-results" aria-live="polite">
			{scan.soft && (
				<p className="photo-warning">
					Soft edges detected. Retake in focus to avoid missing thin bonds.
				</p>
			)}
			{scan.matches.length === 0 ? (
				<p>No close library match. Crop around one drawing or enter it manually in Studio.</p>
			) : (
				<>
					<small>
						Compare the drawing before opening. Similarity measures line shapes only. Check
						labels and stereochemistry.
					</small>
					{scan.matches.map(({ record, score }) => (
						<div className="scan-match" key={record.id}>
							<img src={imageUrl(record)} alt={record.name + " reference drawing"} />
							<div>
								<b>{record.name}</b>
								<div>
									<Formula value={record.formula} />
								</div>
								<small>Visual similarity {score.toFixed(2)} / 1</small>
							</div>
							<Btn kind="plain" onClick={() => open(record)}>
								Open in studio
							</Btn>
						</div>
					))}
				</>
			)}
		</div>
	);
}

export function FromPhoto({ inspect, done }) {
	const [photo, setPhoto] = useState(null);
	const [server, setServer] = useState(false);
	const [compare, setCompare] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [answer, setAnswer] = useState(null);
	const [name, setName] = useState("");
	const responseArea = useRef(null);
	useEffect(() => {
		if (answer || error) responseArea.current?.scrollIntoView({ block: "nearest" });
	}, [answer, error]);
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
	useEffect(() => () => current.current?.abort(), []);
	useEffect(
		() => () => {
			if (photo?.blob) URL.revokeObjectURL(photo.url);
		},
		[photo],
	);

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
		setName("");
		if (sample && location.protocol === "file:") {
			setPhoto({ url: sampleUrl(file) });
			return;
		}
		try {
			let blob = file;
			if (sample) {
				const response = await fetch(sampleUrl(file), { signal });
				if (!response.ok) throw new Error("Sample unavailable.");
				blob = await response.blob();
			}
			if (signal.aborted) return;
			if (!["image/jpeg", "image/png", "image/webp"].includes(blob.type))
				throw new Error("Choose a JPEG, PNG or WebP image.");
			if (blob.size > 15 * 1024 * 1024) throw new Error("Choose a photo up to 15 MB.");
			setPhoto({ blob, url: URL.createObjectURL(blob) });
		} catch (e) {
			if (!signal.aborted) setError(e.message);
		}
	}
	async function run() {
		const signal = reset();
		setBusy(true);
		try {
			const result = server
				? await recognize(photo.blob, compare, signal)
				: await scanPhoto(photo.url);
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
		<div className="photo-flow">
			<div className="scan-modes" role="group" aria-label="Recognition method">
				{[false, true].map((value) => (
					<button
						type="button"
						key={String(value)}
						aria-pressed={server === value}
						onClick={() => {
							if (server === value) return;
							reset();
							setServer(value);
							setStatus(null);
						}}
					>
						{value ? "MolScribe · Server" : "Library · On device"}
					</button>
				))}
			</div>
			<p className="note">
				{server
					? "Send one drawing to the server to read its atoms and bonds. Check the result against your photo."
					: "Find a similar drawing among " +
						drugs.length +
						" library structures. Your photo stays on this device. Frame one diagram on light paper."}
			</p>
			{server &&
				(status ? (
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
				) : (
					<p role="status">
						{status === null
							? "Checking MolScribe…"
							: "MolScribe is offline. Use Library to search on this device."}
					</p>
				))}
			<div className="buttonrow">
				<Btn onClick={() => fileInput.current.click()}>
					<ImageUp size={15} /> Upload photo
				</Btn>
				<Btn onClick={() => cameraInput.current.click()}>
					<Camera size={15} /> Take photo
				</Btn>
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
			</div>
			<div className="photo-samples">
				<span>Try a sample</span>
				{samples.map((item) => (
					<button
						key={item.file}
						type="button"
						className="photo-sample"
						onClick={() => choose(item.file, true)}
					>
						<img src={sampleUrl(item.file)} alt="" />
						{item.name}
						<small>{item.note}</small>
					</button>
				))}
			</div>
			{photo && (
				<>
					<div className="photo-pair">
						<figure>
							<img src={photo.url} alt="Uploaded drawing" />
							<figcaption>Photo</figcaption>
						</figure>
						{preview && (
							<figure>
								<img src={preview} alt="Filtered drawing" />
								<figcaption>{server ? "MolScribe input" : "Detected strokes"}</figcaption>
							</figure>
						)}
					</div>
					{server && status && (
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
					)}
					<Btn kind="plain" onClick={run} disabled={busy || (server && !status)}>
						<ScanLine size={15} />
						{busy ? "Reading…" : server ? "Send to MolScribe" : "Search library"}
					</Btn>
				</>
			)}
			<div className="scan-response" ref={responseArea} aria-live="polite">
				{error && (
					<p className="error" role="alert">
						{error}
					</p>
				)}
				{answer?.matches && <Suggestions scan={answer} open={open} />}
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
		</div>
	);
}
