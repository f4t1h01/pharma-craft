import React, { useEffect, useRef, useState } from "react";
import { Camera, ImageUp, ScanLine } from "lucide-react";
import { Btn } from "./visual";

// Simulated phone captures from the OCSR experiment (studio/research/cv), shipped so the
// demo works without a camera. Same images the paper reports on.
const samples = [
	{ file: "paracetamol-texture.png", name: "Paracetamol", note: "paper texture" },
	{ file: "aspirin-tilt.png", name: "Aspirin", note: "tilted phone" },
	{ file: "caffeine-combined.png", name: "Caffeine", note: "all factors" },
	{ file: "ibuprofen-blur.png", name: "Ibuprofen", note: "blur (known failure)" },
];

const labels = {
	capture: "Capture-aware preprocessing (ours)",
	raw: "Raw photo (baseline)",
};

async function recognize(blob) {
	const response = await fetch("/api/recognize?compare=true", {
		method: "POST",
		credentials: "same-origin",
		headers: { "Content-Type": blob.type || "application/octet-stream" },
		body: blob,
	});
	const json = response.headers
		.get("content-type")
		?.includes("application/json")
		? await response.json()
		: null;
	if (!response.ok || !json)
		throw new Error(
			json?.detail ||
				json?.message ||
				response.status === 429
					? "Too many photos in a row. Wait a minute and try again."
					: response.status === 413
						? "The image is larger than 15 MB."
						: "Photo recognition is not available right now.",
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
						{result.atoms} heavy atoms · model confidence{" "}
						{Math.round(result.confidence * 100)}%
					</small>
					{result.warning && <small className="photo-warning">{result.warning}</small>}
					<Btn kind={best ? "plain" : "pale"} onClick={() => open(result)}>
						Open in studio
					</Btn>
				</>
			) : (
				<p className="error" role="alert">
					No reliable structure was recognised.{" "}
					{result.reason || ""}
				</p>
			)}
		</div>
	);
}

export function FromPhoto({ inspect, done }) {
	const [photo, setPhoto] = useState(null),
		[name, setName] = useState(""),
		[busy, setBusy] = useState(false),
		[error, setError] = useState(""),
		[answer, setAnswer] = useState(null),
		[status, setStatus] = useState(null);
	const fileInput = useRef(null),
		cameraInput = useRef(null);
	useEffect(() => {
		fetch("/api/recognize/status", { credentials: "same-origin" })
			.then((r) => r.json())
			.then(setStatus)
			.catch(() => setStatus({ ready: false }));
	}, []);
	useEffect(() => () => photo && URL.revokeObjectURL(photo.url), [photo]);

	function choose(blob, label = "") {
		if (!blob) return;
		if (!blob.type.startsWith("image/")) {
			setError("Choose a JPEG or PNG image.");
			return;
		}
		setPhoto({ blob, url: URL.createObjectURL(blob) });
		setName(label);
		setAnswer(null);
		setError("");
	}
	async function sample(item) {
		const response = await fetch("data/photo-samples/" + item.file);
		choose(await response.blob(), item.name);
	}
	async function run() {
		setBusy(true);
		setError("");
		setAnswer(null);
		try {
			const json = await recognize(photo.blob);
			setAnswer(json);
			if (!json.results.some((r) => r.valid))
				setError(
					"The model could not read a structure from this photo. Retake it closer, " +
						"flat and in focus; blur is the condition our pipeline handles worst.",
				);
		} catch (e) {
			setError(e.message);
		} finally {
			setBusy(false);
		}
	}
	async function open(result) {
		try {
			await inspect({
				name: name.trim() || "Structure from photo",
				smiles: result.canonicalSmiles,
			});
			done();
		} catch (e) {
			setError(e.message);
		}
	}

	const [ours, raw] = answer?.results || [];
	return (
		<div className="photo-flow">
			<p className="note">
				Photograph a printed or drawn structure. The capture-aware pipeline
				rectifies the sheet, flattens lighting and removes texture before the
				frozen MolScribe model reads it; the raw photo is read too, as a
				baseline.
			</p>
			{status && !status.ready && (
				<p className="error" role="alert">
					Photo recognition is not available right now.
				</p>
			)}
			<div className="buttonrow">
				<Btn onClick={() => fileInput.current.click()}>
					<ImageUp size={15} /> Upload photo
				</Btn>
				<Btn onClick={() => cameraInput.current.click()}>
					<Camera size={15} /> Take photo
				</Btn>
				<input
					ref={fileInput}
					type="file"
					accept="image/*"
					hidden
					onChange={(e) => choose(e.target.files[0])}
				/>
				<input
					ref={cameraInput}
					type="file"
					accept="image/*"
					capture="environment"
					hidden
					onChange={(e) => choose(e.target.files[0])}
				/>
			</div>
			<div className="photo-samples">
				<span>Or try a sample capture:</span>
				{samples.map((item) => (
					<button
						key={item.file}
						type="button"
						className="photo-sample"
						onClick={() => sample(item).catch((e) => setError(e.message))}
					>
						<img src={"data/photo-samples/" + item.file} alt="" />
						{item.name}
						<small>{item.note}</small>
					</button>
				))}
			</div>
			{photo && (
				<>
					<div className="photo-pair">
						<figure>
							<img src={photo.url} alt="Uploaded photo" />
							<figcaption>Photo</figcaption>
						</figure>
						{answer?.preprocessed && (
							<figure>
								<img src={answer.preprocessed} alt="Preprocessed input" />
								<figcaption>After capture-aware preprocessing</figcaption>
							</figure>
						)}
					</div>
					<label>
						Structure name
						<input
							className="formfield"
							value={name}
							maxLength={100}
							onChange={(e) => setName(e.target.value)}
							placeholder="Structure from photo"
						/>
					</label>
					<Btn kind="plain" onClick={run} disabled={busy}>
						<ScanLine size={15} />
						{busy ? "Recognising…" : "Recognise structure"}
					</Btn>
				</>
			)}
			{error && (
				<p className="error" role="alert">
					{error}
				</p>
			)}
			{answer && (
				<>
					<div className="photo-results">
						{ours && <Result result={ours} best open={open} />}
						{raw && <Result result={raw} open={open} />}
					</div>
					<small className="photo-timing">
						Preprocessing {answer.timing.prepMs} ms · MolScribe{" "}
						{answer.timing.modelMs} ms on {answer.device.toUpperCase()}
						{ours?.valid &&
							raw?.valid &&
							(ours.canonicalSmiles === raw.canonicalSmiles
								? " · both inputs agree"
								: " · the two inputs disagree")}
					</small>
				</>
			)}
		</div>
	);
}
