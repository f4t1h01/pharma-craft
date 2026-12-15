export function initialFrame(image) {
	return { turn: 0, crop: { x: 0, y: 0, w: image.naturalWidth, h: image.naturalHeight } };
}

// Undo the clockwise preview rotation before mapping normalized corners
// into the source rectangle. Round at the end, including for nested crops.
export function cropFrame({ crop, turn }, start, end) {
	function source([u, v]) {
		for (let i = 0; i < turn; i++) [u, v] = [v, 1 - u];
		return [Math.round(crop.x + crop.w * u), Math.round(crop.y + crop.h * v)];
	}
	const [a, b] = source(start),
		[c, d] = source(end);
	const w = Math.abs(a - c),
		h = Math.abs(b - d);
	if (Math.min(w, h) < 64 || Math.max(w, h) > 8 * Math.min(w, h)) return null;
	return { turn, crop: { x: Math.min(a, c), y: Math.min(b, d), w, h } };
}
