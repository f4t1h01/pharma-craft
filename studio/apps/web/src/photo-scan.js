import { extract, rank, minimumScore, softLimit } from "./photo-match.mjs";
import { drugs } from "./data";
import rows from "../../../dist/data/photo-index.json";

let index;
function loadIndex() {
	if (index) return index;
	const ids = new Set(rows.map((row) => row.id));
	if (rows.length !== drugs.length || drugs.some((drug) => !ids.has(drug.id)))
		throw new Error("Drawing index is out of date. Refresh Studio.");
	index = rows.map(({ id, data }) => ({
		id,
		vector: Uint8Array.from(atob(data), (c) => c.charCodeAt(0)),
	}));
	return index;
}

export async function scanPhoto(url) {
	const image = new Image();
	image.src = url;
	try {
		await image.decode();
	} catch {
		throw new Error("Cannot read this image. Try a JPEG or PNG.");
	}
	const scale = Math.min(1, 512 / Math.max(image.naturalWidth, image.naturalHeight));
	const canvas = document.createElement("canvas");
	const w = (canvas.width = Math.round(image.naturalWidth * scale));
	const h = (canvas.height = Math.round(image.naturalHeight * scale));
	if (Math.min(w, h) < 64) throw new Error("Choose a larger image of a single structure.");
	const ctx = canvas.getContext("2d");
	ctx.fillStyle = "#fff";
	ctx.fillRect(0, 0, w, h);
	ctx.imageSmoothingQuality = "high";
	ctx.drawImage(image, 0, 0, w, h);
	const frame = ctx.getImageData(0, 0, w, h);
	const p = frame.data,
		gray = new Uint8Array(w * h);
	for (let i = 0; i < gray.length; i++) {
		const j = i * 4;
		gray[i] = Math.round(0.299 * p[j] + 0.587 * p[j + 1] + 0.114 * p[j + 2]);
	}
	const drawing = extract(gray, w, h);
	for (let i = 0; i < gray.length; i++) {
		const j = i * 4;
		p[j] = p[j + 1] = p[j + 2] = 255 - drawing.ink[i];
	}
	ctx.putImageData(frame, 0, 0);
	const templates = loadIndex();
	const matches = rank(drawing, templates)
		.filter(({ score }) => score >= minimumScore)
		.map(({ id, score }) => ({ record: drugs.find((drug) => drug.id === id), score }));
	return { matches, preview: canvas.toDataURL(), soft: drawing.sharpness < softLimit };
}
