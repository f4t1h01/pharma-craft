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

export async function decodePhoto(url) {
	const image = new Image();
	image.src = url;
	try {
		await image.decode();
	} catch {
		throw new Error("Cannot read this image. Try a JPEG or PNG.");
	}
	return image;
}

// Keep coordinates in source pixels. Each edit is drawn from the original
// so successive crops don't accumulate resampling errors.
export function renderFrame(image, { crop, turn }, limit) {
	const { x, y, w, h } = crop;
	const scale = Math.min(1, limit / Math.max(w, h));
	const width = Math.round(w * scale),
		height = Math.round(h * scale);
	if (Math.min(width, height) < 1) throw new Error("Choose a wider crop.");
	const canvas = document.createElement("canvas");
	canvas.width = turn % 2 ? height : width;
	canvas.height = turn % 2 ? width : height;
	const ctx = canvas.getContext("2d");
	ctx.fillStyle = "#fff";
	ctx.fillRect(0, 0, canvas.width, canvas.height);
	ctx.translate(canvas.width / 2, canvas.height / 2);
	ctx.rotate((turn * Math.PI) / 2);
	ctx.imageSmoothingQuality = "high";
	ctx.drawImage(image, x, y, w, h, -width / 2, -height / 2, width, height);
	return canvas;
}

export function exportFrame(photo, edit) {
	if (
		photo.blob &&
		!edit.turn &&
		edit.crop.w === photo.image.naturalWidth &&
		edit.crop.h === photo.image.naturalHeight
	)
		return Promise.resolve(photo.blob);
	const canvas = renderFrame(photo.image, edit, 1400);
	return new Promise((resolve, reject) =>
		canvas.toBlob(
			(blob) => (blob ? resolve(blob) : reject(new Error("Cannot export this crop."))),
			"image/png",
		),
	);
}

export function scanPhoto(canvas) {
	const { width: w, height: h } = canvas;
	const ctx = canvas.getContext("2d");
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
		p[j] = p[j + 1] = p[j + 2] = 255 - Math.min(255, drawing.ink[i] * 2);
	}
	ctx.putImageData(frame, 0, 0);
	const templates = loadIndex();
	const matches = rank(drawing, templates)
		.filter(({ score }) => score >= minimumScore)
		.map((match) => ({ ...match, record: drugs.find((drug) => drug.id === match.id) }));
	return { matches, preview: canvas.toDataURL(), soft: drawing.sharpness < softLimit };
}
